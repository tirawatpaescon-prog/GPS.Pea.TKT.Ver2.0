import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';

import {
  FilePlus2,
  User,
  Phone,
  Search,
  MapPin,
  Map,
  Camera,
  ImagePlus,
  X,
  UploadCloud,
  Download,
  FolderPlus,
  FolderOpen,
  Folder,
  FileText,
  FileSpreadsheet,
  Printer,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,

  ExternalLink,
  Crosshair,
  RotateCcw,
  Calendar,
  Zap,
  Home,
  StickyNote
} from 'lucide-react';
import {
  DriveFolderItem,
  DriveUploadProgress,
  DriveUploadResult,
  IndexedRecord,
  ServiceRequestFormData,
  ServiceRequestPhoto
} from '../types';
import {
  DriveApiError,
  TARGET_DRIVE_PARENT_FOLDER_URL,
  findExistingSubfolder,
  listSavedRequestFolders,
  safeGoogleDriveUrl,
  sanitizeDriveName,
  saveServiceRequestToDrive
} from '../lib/googleDrive';
import {
  buildGoogleMapsUrl,
  buildServiceRequestCsv,
  buildServiceRequestHtml,
  buildServiceRequestSummaryText,
  compressImageToDataUrl,
  formatFileSize,
  formatThaiDateTimeStamp,
  formatThaiModifiedTime,
  triggerFileDownload
} from '../utils/serviceRequestExport';

const MAX_PHOTOS = 5;
const MAX_SINGLE_PHOTO_BYTES = 20 * 1024 * 1024; // 20 MB guard per image

const getTodayIsoDate = (): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const createInitialFormData = (): ServiceRequestFormData => ({
  fullName: '',
  phone: '',
  requestDate: getTodayIsoDate(),
  nearbyPeaMeter: '',
  nearbyCa: '',
  nearbyName: '',
  nearbyAddress: '',
  nearbyRoute: '',
  latitude: '',
  longitude: '',
  notes: ''
});

const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
};



export interface ServiceRequestTabProps {
  totalRecordsCount: number;
  isDatabaseLoading: boolean;
  onSearchRecords: (
    queryText: string,
    isHouseOnlyFilter?: boolean
  ) => { matched: IndexedRecord[]; summaryLabel: string; detectedType: string };
}

export const ServiceRequestTab: React.FC<ServiceRequestTabProps> = ({
  totalRecordsCount,
  isDatabaseLoading,
  onSearchRecords
}) => {
  // Saved Folders in Google Drive (via server-side Apps Script proxy)
  const [savedFolders, setSavedFolders] = useState<DriveFolderItem[]>([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(true);
  const [foldersError, setFoldersError] = useState<string | null>(null);
  const [notConfiguredMessage, setNotConfiguredMessage] = useState<string | null>(null);

  // Form State
  const [formData, setFormData] = useState<ServiceRequestFormData>(createInitialFormData);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Nearby PEA Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchingNearby, setIsSearchingNearby] = useState(false);
  const [hasSearchedNearby, setHasSearchedNearby] = useState(false);
  const [nearbyResults, setNearbyResults] = useState<IndexedRecord[]>([]);
  const [nearbyVisibleCount, setNearbyVisibleCount] = useState(12);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  // Photos State (max 5)
  const [photos, setPhotos] = useState<ServiceRequestPhoto[]>([]);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<ServiceRequestPhoto | null>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<ServiceRequestPhoto[]>([]);
  photosRef.current = photos;

  // Save & Confirm Modal State
  const [isPreparingSave, setIsPreparingSave] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    baseFolderName: string;
    existingFolder: DriveFolderItem | null;
    conflictMode: 'reuse' | 'new_stamped';
    stampedFolderName: string;
  } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<DriveUploadProgress | null>(null);
  const [uploadResult, setUploadResult] = useState<DriveUploadResult | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  // Export Preview Modal State
  const [isPreparingExport, setIsPreparingExport] = useState(false);
  const [exportModalHtml, setExportModalHtml] = useState<string | null>(null);
  const [exportModalWordHtml, setExportModalWordHtml] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const printIframeRef = useRef<HTMLIFrameElement>(null);


  // Cleanup preview object URLs on unmount
  useEffect(() => {
    return () => {
      photosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, []);

  const fetchSavedFolders = useCallback(async () => {
    setIsLoadingFolders(true);
    setFoldersError(null);
    try {
      const items = await listSavedRequestFolders(20);
      setNotConfiguredMessage(null);
      setSavedFolders(items);
    } catch (err) {
      if (err instanceof DriveApiError && err.isNotConfigured) {
        setNotConfiguredMessage(err.message);
        setFoldersError(null);
        setSavedFolders([]);
      } else {
        setNotConfiguredMessage(null);
        setFoldersError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการโฟลเดอร์จาก Google Drive ได้');
      }
    } finally {
      setIsLoadingFolders(false);
    }
  }, []);

  // Load saved request folders from Google Drive on mount
  useEffect(() => {
    fetchSavedFolders();
  }, [fetchSavedFolders]);

  const updateField = useCallback(<K extends keyof ServiceRequestFormData>(key: K, value: ServiceRequestFormData[K]) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
    setFormError(null);
  }, []);

  // Nearby PEA Search using shared smartFilterRecords (1 click = 1 request)
  const handleSearchNearby = useCallback(() => {
    const q = searchQuery.trim();
    if (!q || isSearchingNearby || isDatabaseLoading) return;
    setIsSearchingNearby(true);
    setGpsNotice(null);
    requestAnimationFrame(() => {
      try {
        const { matched } = onSearchRecords(q, false);
        setNearbyResults(matched);
        setNearbyVisibleCount(12);
        setHasSearchedNearby(true);
      } finally {
        setIsSearchingNearby(false);
      }
    });
  }, [searchQuery, isSearchingNearby, isDatabaseLoading, onSearchRecords]);

  const handleSelectNearbyRecord = useCallback((item: IndexedRecord) => {
    const { compactFields, lat, lon } = item;
    setFormData((prev) => ({
      ...prev,
      nearbyPeaMeter: compactFields.meter || '',
      nearbyCa: compactFields.ca || '',
      nearbyName: compactFields.fullName || '',
      nearbyAddress: compactFields.address || '',
      nearbyRoute: compactFields.route || '',
      latitude: lat || '',
      longitude: lon || ''
    }));
    setFormError(null);
    setHasSearchedNearby(false);
    setNearbyResults([]);
    setSearchQuery(compactFields.meter || compactFields.ca || compactFields.fullName || '');
    if (!lat || !lon) {
      setGpsNotice('รายการนี้ยังไม่มีพิกัดในฐานข้อมูล สามารถกด "ดึง GPS ปัจจุบัน" หรือกรอกพิกัดเองได้');
    } else {
      setGpsNotice(null);
    }
  }, []);

  const handleClearNearby = useCallback(() => {
    setFormData((prev) => ({
      ...prev,
      nearbyPeaMeter: '',
      nearbyCa: '',
      nearbyName: '',
      nearbyAddress: '',
      nearbyRoute: '',
      latitude: '',
      longitude: ''
    }));
    setSearchQuery('');
    setNearbyResults([]);
    setHasSearchedNearby(false);
    setGpsNotice(null);
  }, []);

  const handleUseCurrentGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsNotice('อุปกรณ์นี้ไม่รองรับการดึงพิกัด GPS');
      return;
    }
    setIsLocatingGps(true);
    setGpsNotice(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFormData((prev) => ({
          ...prev,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6)
        }));
        setIsLocatingGps(false);
        setGpsNotice(`ดึงพิกัดปัจจุบันแล้ว (ความแม่นยำ ±${Math.round(pos.coords.accuracy)} ม.)`);
      },
      (err) => {
        setIsLocatingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsNotice('ไม่ได้รับอนุญาตให้เข้าถึงตำแหน่ง GPS กรุณาเปิดสิทธิ์ตำแหน่ง');
        } else {
          setGpsNotice('ไม่สามารถดึงพิกัด GPS ได้ในขณะนี้ กรุณาลองใหม่');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }, []);

  // Photo Attachment Handlers (max 5)
  const handleAddPhotos = useCallback((fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPhotoNotice(null);

    const incoming = Array.from(fileList);
    const validImages = incoming.filter((f) => f.type.startsWith('image/'));
    const skippedNonImage = incoming.length - validImages.length;

    const withinSize = validImages.filter((f) => f.size <= MAX_SINGLE_PHOTO_BYTES);
    const skippedTooBig = validImages.length - withinSize.length;

    setPhotos((prev) => {
      const remaining = Math.max(0, MAX_PHOTOS - prev.length);
      const accepted = withinSize.slice(0, remaining);
      const skippedOverflow = withinSize.length - accepted.length;

      const notices: string[] = [];
      if (skippedOverflow > 0) {
        notices.push(`แนบรูปได้สูงสุด ${MAX_PHOTOS} รูป ระบบเพิ่มให้เฉพาะ ${accepted.length} รูปแรก`);
      }
      if (skippedNonImage > 0) {
        notices.push(`ข้าม ${skippedNonImage} ไฟล์ที่ไม่ใช่รูปภาพ`);
      }
      if (skippedTooBig > 0) {
        notices.push(`ข้าม ${skippedTooBig} รูปที่มีขนาดเกิน 20 MB`);
      }
      if (notices.length > 0) {
        setPhotoNotice(notices.join(' • '));
      }

      const nextItems: ServiceRequestPhoto[] = accepted.map((file, idx) => ({
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        name: file.name || `photo_${prev.length + idx + 1}.jpg`,
        size: file.size
      }));
      return [...prev, ...nextItems];
    });
  }, []);

  const handleRemovePhoto = useCallback((id: string) => {
    setPhotoNotice(null);
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
    setLightboxPhoto((curr) => (curr?.id === id ? null : curr));
  }, []);

  const mapsUrl = useMemo(
    () => buildGoogleMapsUrl(formData.latitude, formData.longitude),
    [formData.latitude, formData.longitude]
  );

  const sanitizedFolderPreview = useMemo(() => {
    if (!formData.fullName.trim()) return '';
    return sanitizeDriveName(formData.fullName);
  }, [formData.fullName]);

  const totalPhotoBytes = useMemo(
    () => photos.reduce((sum, p) => sum + p.size, 0),
    [photos]
  );

  const hasSelectedNearby = !!(
    formData.nearbyPeaMeter ||
    formData.nearbyCa ||
    formData.nearbyName ||
    formData.nearbyAddress
  );

  const hasAnyFormContent = !!(
    formData.fullName.trim() ||
    formData.phone.trim() ||
    hasSelectedNearby ||
    formData.latitude.trim() ||
    formData.longitude.trim() ||
    formData.notes.trim() ||
    photos.length > 0
  );

  const validateForSave = useCallback((): string | null => {
    if (!formData.fullName.trim()) {
      return 'กรุณากรอกชื่อ-นามสกุลผู้ยื่นคำร้อง (ใช้สำหรับตั้งชื่อโฟลเดอร์)';
    }
    if (!formData.phone.trim()) {
      return 'กรุณากรอกเบอร์โทรศัพท์ติดต่อ';
    }
    return null;
  }, [formData.fullName, formData.phone]);

  // Build embedded-photo HTML once for export or Drive upload
  const buildDocumentArtifacts = useCallback(
    async (maxDimension = 1000, quality = 0.78) => {
      const embedded = await Promise.all(
        photos.map(async (p) => ({
          name: p.name,
          dataUrl: await compressImageToDataUrl(p.file, maxDimension, quality)
        }))
      );
      const html = buildServiceRequestHtml(formData, embedded);
      const wordHtml = buildServiceRequestHtml(formData, embedded, { forWord: true });
      return { html, wordHtml };
    },
    [formData, photos]
  );

  // Open Export Preview Modal
  const handleOpenExport = useCallback(async () => {
    setFormError(null);
    if (!formData.fullName.trim() && !formData.phone.trim() && !hasSelectedNearby && photos.length === 0) {
      setFormError('กรุณากรอกข้อมูลคำร้องอย่างน้อยชื่อ-นามสกุลก่อน Export เอกสาร');
      return;
    }
    setIsPreparingExport(true);
    setExportNotice(null);
    try {
      const { html, wordHtml } = await buildDocumentArtifacts();
      setExportModalHtml(html);
      setExportModalWordHtml(wordHtml);
    } catch {
      setFormError('เตรียมเอกสารสำหรับ Export ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsPreparingExport(false);
    }
  }, [buildDocumentArtifacts, formData.fullName, formData.phone, hasSelectedNearby, photos.length]);

  const handlePrintFromModal = useCallback(() => {
    try {
      const win = printIframeRef.current?.contentWindow;
      if (win) {
        win.focus();
        win.print();
        setExportNotice('เปิดหน้าต่างสั่งพิมพ์ / บันทึก PDF แล้ว');
      } else {
        setExportNotice('ไม่สามารถสั่งพิมพ์โดยตรงได้ กรุณาเลือกดาวน์โหลดไฟล์ HTML หรือ Word แทน');
      }
    } catch {
      setExportNotice('เบราว์เซอร์จำกัดการสั่งพิมพ์ กรุณาดาวน์โหลดไฟล์ HTML หรือ Word แล้วพิมพ์จากไฟล์');
    }
  }, []);

  const handleDownloadHtml = useCallback(() => {
    if (!exportModalHtml) return;
    const base = sanitizeDriveName(formData.fullName || 'คำร้องขอใช้ไฟ');
    triggerFileDownload(
      new Blob([exportModalHtml], { type: 'text/html;charset=utf-8' }),
      `คำร้องขอใช้ไฟ_${base}.html`
    );
    setExportNotice('ดาวน์โหลดเอกสาร (.html) เรียบร้อยแล้ว');
  }, [exportModalHtml, formData.fullName]);

  const handleDownloadWord = useCallback(() => {
    if (!exportModalWordHtml) return;
    const base = sanitizeDriveName(formData.fullName || 'คำร้องขอใช้ไฟ');
    triggerFileDownload(
      new Blob([`\uFEFF${exportModalWordHtml}`], { type: 'application/msword;charset=utf-8' }),
      `คำร้องขอใช้ไฟ_${base}.doc`
    );
    setExportNotice('ดาวน์โหลดเอกสาร Word (.doc) เรียบร้อยแล้ว');
  }, [exportModalWordHtml, formData.fullName]);

  const handleDownloadCsv = useCallback(() => {
    const csv = buildServiceRequestCsv(formData, photos.length);
    const base = sanitizeDriveName(formData.fullName || 'คำร้องขอใช้ไฟ');
    triggerFileDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
      `คำร้องขอใช้ไฟ_${base}.csv`
    );
    setExportNotice('ดาวน์โหลดไฟล์ Excel (.csv) เรียบร้อยแล้ว');
  }, [formData, photos.length]);

  const handleCopySummary = useCallback(
    async (folderUrl?: string) => {
      const text = buildServiceRequestSummaryText(formData, photos.length, folderUrl);
      const ok = await copyToClipboard(text);
      if (ok) {
        setCopiedSummary(true);
        setExportNotice('คัดลอกข้อความสรุปเรียบร้อยแล้ว');
        setTimeout(() => setCopiedSummary(false), 2000);
      }
    },
    [formData, photos.length]
  );

  // Step 1 of Save: validate, check existing folder, then open confirmation modal
  const handleRequestSaveToDrive = useCallback(async () => {
    setFormError(null);
    setUploadError(null);
    setUploadResult(null);

    const validationError = validateForSave();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const baseFolderName = sanitizeDriveName(formData.fullName);
    setIsPreparingSave(true);
    try {
      const existingFolder = await findExistingSubfolder(baseFolderName);
      setNotConfiguredMessage(null);
      setPendingConfirm({
        baseFolderName,
        existingFolder,
        conflictMode: existingFolder ? 'reuse' : 'new_stamped',
        stampedFolderName: sanitizeDriveName(`${baseFolderName}_${formatThaiDateTimeStamp()}`)
      });
    } catch (err) {
      if (err instanceof DriveApiError && err.isNotConfigured) {
        setNotConfiguredMessage(err.message);
      }
      setUploadError(err instanceof Error ? err.message : 'ตรวจสอบโฟลเดอร์ Google Drive ไม่สำเร็จ');
    } finally {
      setIsPreparingSave(false);
    }
  }, [formData.fullName, validateForSave]);

  // Step 2 of Save: Execute upload after explicit user confirmation
  const handleConfirmUpload = useCallback(async () => {
    if (!pendingConfirm) return;

    const { baseFolderName, existingFolder, conflictMode, stampedFolderName } = pendingConfirm;
    const reuseExisting = Boolean(existingFolder && conflictMode === 'reuse');
    const targetFolderName = reuseExisting && existingFolder
      ? existingFolder.name
      : existingFolder && conflictMode === 'new_stamped'
        ? stampedFolderName
        : baseFolderName;
    const docBaseName = reuseExisting
      ? sanitizeDriveName(`คำร้องขอใช้ไฟ_${baseFolderName}_${formatThaiDateTimeStamp()}`)
      : sanitizeDriveName(`คำร้องขอใช้ไฟ_${baseFolderName}`);

    setPendingConfirm(null);
    setIsUploading(true);
    setUploadError(null);
    setUploadResult(null);
    setUploadProgress({
      step: 0,
      totalSteps: photos.length + 2,
      label: 'กำลังเตรียมเอกสารและรูปภาพ...'
    });

    try {
      // Standalone photo files are uploaded separately into the same folder, so keep embedded doc previews lighter for fast mobile & serverless uploads
      const embedMaxDim = photos.length >= 3 ? 720 : 840;
      const embedQuality = photos.length >= 3 ? 0.6 : 0.68;
      const { html } = await buildDocumentArtifacts(embedMaxDim, embedQuality);
      const result = await saveServiceRequestToDrive({
        folderName: targetFolderName,
        reuseExisting,
        documentBaseName: docBaseName,
        documentHtml: html,
        photos: photos.map((p) => p.file),
        onProgress: (progress) => setUploadProgress(progress)
      });

      setNotConfiguredMessage(null);
      setUploadResult(result);
      await fetchSavedFolders();
    } catch (err) {
      if (err instanceof DriveApiError && err.isNotConfigured) {
        setNotConfiguredMessage(err.message);
      }
      setUploadError(err instanceof Error ? err.message : 'บันทึกลง Google Drive ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  }, [buildDocumentArtifacts, fetchSavedFolders, pendingConfirm, photos]);

  const handleResetForm = useCallback(() => {
    photosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setFormData(createInitialFormData());
    setPhotos([]);
    setSearchQuery('');
    setNearbyResults([]);
    setHasSearchedNearby(false);
    setFormError(null);
    setPhotoNotice(null);
    setGpsNotice(null);
    setUploadResult(null);
    setUploadError(null);
    setConfirmReset(false);
  }, []);

  const progressPercent = uploadProgress
    ? Math.min(100, Math.round((uploadProgress.step / Math.max(1, uploadProgress.totalSteps)) * 100))
    : 0;

  const safeResultFolderUrl = uploadResult ? safeGoogleDriveUrl(uploadResult.folder.webViewLink) : undefined;
  const safeResultDocUrl = uploadResult ? safeGoogleDriveUrl(uploadResult.documentFile.webViewLink) : undefined;

  return (
    <div className="w-full max-w-md mx-auto flex flex-col gap-3 pb-4 animate-fadeIn">
      {/* 1. COMPACT PAGE HEADER */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-950/90 via-slate-900 to-teal-950/80 border border-emerald-500/30 p-3.5 shadow-lg">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shrink-0 shadow-inner">
              <FilePlus2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-white tracking-tight truncate">
                คำร้องขอใช้ไฟ
              </h2>
              <p className="text-[11px] text-emerald-200/80 font-medium truncate">
                กรอกข้อมูล • ค้นหา PEA ใกล้เคียง • แนบรูป • ส่งออก / Drive
              </p>
            </div>
          </div>
          <a
            href={TARGET_DRIVE_PARENT_FOLDER_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 p-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-emerald-500/30 text-emerald-300 transition-all active:scale-95"
            title="เปิดโฟลเดอร์ปลายทางใน Google Drive"
          >
            <FolderOpen className="w-4 h-4" />
          </a>
        </div>
      </div>

      {/* 2. CONFIGURATION NOTICE (SHOWN ONLY WHEN APPS SCRIPT SECRETS ARE MISSING) */}
      {notConfiguredMessage && (
        <div className="rounded-2xl bg-amber-950/50 border border-amber-500/40 p-3 shadow-md flex items-start gap-2.5 text-amber-100 animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="text-xs font-black text-amber-200">ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Drive</h3>
            <p className="text-[11px] text-amber-100/90 leading-snug">{notConfiguredMessage}</p>
            <p className="text-[10.5px] text-amber-200/80 leading-snug">
              กรุณาตรวจสอบค่า <span className="font-mono font-bold">APPS_SCRIPT_URL</span> และ{' '}
              <span className="font-mono font-bold">APPS_SCRIPT_SECRET</span> ใน Settings → Environment Variables / Secrets (Vercel หรือ AI Studio) แล้วรีสตาร์ตแอป (ระหว่างนี้ยังกรอกฟอร์มและกด Export เอกสารได้ตามปกติ)
            </p>
          </div>
        </div>
      )}

      {/* 3. FORM SECTIONS */}
      <section className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3.5 shadow-md space-y-4">
        {/* SECTION 1: ชื่อ-นามสกุล + เบอร์ */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center text-[11px] font-mono">
                1
              </span>
              <span>ชื่อ-นามสกุล และเบอร์โทรศัพท์</span>
            </h3>
            <span className="text-[10px] text-rose-400 font-bold">* จำเป็น</span>
          </div>

          <div className="space-y-2">
            <div>
              <label htmlFor="sr-fullname" className="text-[11px] font-bold text-slate-300 mb-1 flex items-center gap-1">
                <User className="w-3 h-3 text-emerald-400" />
                <span>ชื่อ - นามสกุล</span>
              </label>
              <input
                id="sr-fullname"
                type="text"
                value={formData.fullName}
                onChange={(e) => updateField('fullName', e.target.value)}
                placeholder="เช่น นายสมชาย ใจดี"
                className="w-full bg-slate-950 text-white placeholder-slate-500 text-xs font-medium px-3 py-2.5 rounded-xl border border-slate-700 focus:border-emerald-400 focus:outline-none transition-colors"
              />
              {sanitizedFolderPreview && (
                <p className="mt-1 text-[10px] text-slate-400 flex items-center gap-1 truncate">
                  <FolderPlus className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    ชื่อโฟลเดอร์ใน Drive: <strong className="text-emerald-300">{sanitizedFolderPreview}</strong>
                  </span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-7">
                <label htmlFor="sr-phone" className="text-[11px] font-bold text-slate-300 mb-1 flex items-center gap-1">
                  <Phone className="w-3 h-3 text-emerald-400" />
                  <span>เบอร์โทรศัพท์</span>
                </label>
                <input
                  id="sr-phone"
                  type="tel"
                  inputMode="tel"
                  value={formData.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  placeholder="08x-xxx-xxxx"
                  className="w-full bg-slate-950 text-white placeholder-slate-500 text-xs font-mono px-3 py-2.5 rounded-xl border border-slate-700 focus:border-emerald-400 focus:outline-none transition-colors"
                />
              </div>
              <div className="col-span-5">
                <label htmlFor="sr-date" className="text-[11px] font-bold text-slate-300 mb-1 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-emerald-400" />
                  <span>วันที่ยื่น</span>
                </label>
                <input
                  id="sr-date"
                  type="date"
                  value={formData.requestDate}
                  onChange={(e) => updateField('requestDate', e.target.value)}
                  className="w-full bg-slate-950 text-white text-xs font-mono px-2 py-2.5 rounded-xl border border-slate-700 focus:border-emerald-400 focus:outline-none transition-colors"
                />
              </div>
            </div>
          </div>
        </div>

        <hr className="border-slate-800" />

        {/* SECTION 2: PEA ใกล้เคียง + ปุ่มค้น */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-black text-cyan-300 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 flex items-center justify-center text-[11px] font-mono">
                2
              </span>
              <span>PEA ใกล้เคียง (ดึงพิกัดโลเคชั่น)</span>
            </h3>
            <span className="text-[10px] text-slate-400 font-mono">
              {isDatabaseLoading ? 'กำลังโหลดข้อมูล...' : `${totalRecordsCount.toLocaleString()} รายการ`}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <input
                id="sr-nearby-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSearchNearby();
                  }
                }}
                placeholder="เลข PEA Meter, CA, ชื่อ หรือบ้านเลขที่..."
                className="w-full bg-slate-950 text-white placeholder-slate-500 text-xs font-medium pl-3 pr-7 py-2.5 rounded-xl border border-slate-700 focus:border-cyan-400 focus:outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setNearbyResults([]);
                    setHasSearchedNearby(false);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5 cursor-pointer"
                  title="ล้างคำค้น"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              id="btn-sr-search-nearby"
              type="button"
              disabled={!searchQuery.trim() || isSearchingNearby || isDatabaseLoading}
              onClick={handleSearchNearby}
              className="h-[38px] px-3.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black text-xs rounded-xl flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all shadow-sm"
            >
              {isSearchingNearby || isDatabaseLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>ค้น</span>
            </button>
          </div>

          {/* Search Results Dropdown */}
          {hasSearchedNearby && (
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2 space-y-1.5 animate-fadeIn">
              <div className="flex items-center justify-between text-[10.5px] px-1">
                <span className="font-bold text-cyan-300">
                  {nearbyResults.length > 0
                    ? `พบ ${nearbyResults.length} รายการ (แตะเพื่อเลือกดึงพิกัด)`
                    : `ไม่พบข้อมูล "${searchQuery.trim()}"`}
                </span>
                <button
                  type="button"
                  onClick={() => setHasSearchedNearby(false)}
                  className="text-slate-400 hover:text-white text-[10px] cursor-pointer"
                >
                  ปิด
                </button>
              </div>

              {nearbyResults.length > 0 && (
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5">
                  {nearbyResults.slice(0, nearbyVisibleCount).map((item, idx) => (
                    <button
                      key={`${item.compactFields.ca}-${item.compactFields.meter}-${idx}`}
                      type="button"
                      onClick={() => handleSelectNearbyRecord(item)}
                      className="w-full text-left bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/50 rounded-xl p-2 transition-all cursor-pointer active:scale-[0.99] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-sky-200 truncate">
                          {item.compactFields.fullName}
                        </span>
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.2 rounded shrink-0 ${
                            item.lat && item.lon
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/50'
                              : 'bg-amber-950 text-amber-300 border border-amber-700/50'
                          }`}
                        >
                          {item.lat && item.lon ? 'มีพิกัด' : 'ไม่มีพิกัด'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10.5px] font-mono text-slate-300">
                        {item.compactFields.meter && (
                          <span className="text-amber-300">PEA: {item.compactFields.meter}</span>
                        )}
                        {item.compactFields.ca && (
                          <span className="text-pink-300 truncate">CA: {item.compactFields.ca}</span>
                        )}
                      </div>
                      {item.compactFields.address && (
                        <p className="text-[10px] text-slate-400 truncate">{item.compactFields.address}</p>
                      )}
                    </button>
                  ))}
                  {nearbyResults.length > nearbyVisibleCount && (
                    <button
                      type="button"
                      onClick={() => setNearbyVisibleCount((prev) => prev + 15)}
                      className="w-full py-1.5 text-[11px] font-bold text-cyan-300 bg-slate-900 hover:bg-slate-800 border border-cyan-500/30 rounded-lg cursor-pointer"
                    >
                      แสดงเพิ่ม (+{Math.min(15, nearbyResults.length - nearbyVisibleCount)} รายการ)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Selected Nearby PEA Card */}
          {hasSelectedNearby && (
            <div className="bg-cyan-950/30 border border-cyan-500/40 rounded-xl p-2.5 space-y-1.5 animate-fadeIn">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold text-cyan-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>จุด PEA อ้างอิงที่เลือก</span>
                  </div>
                  <div className="text-xs font-black text-white truncate mt-0.5">
                    {formData.nearbyName || 'ไม่ระบุชื่อ'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleClearNearby}
                  className="text-[10px] font-bold text-slate-400 hover:text-rose-300 bg-slate-900 border border-slate-700 px-2 py-1 rounded-lg cursor-pointer shrink-0"
                >
                  ล้าง
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px] font-mono bg-slate-950/80 border border-slate-800 rounded-lg px-2 py-1.5">
                <div className="truncate flex items-center gap-1">
                  <Zap className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="text-amber-300 font-bold truncate">{formData.nearbyPeaMeter || '-'}</span>
                </div>
                <div className="truncate text-pink-300 font-bold">CA: {formData.nearbyCa || '-'}</div>
              </div>
              {formData.nearbyAddress && (
                <div className="flex items-start gap-1 text-[10.5px] text-slate-300 leading-snug">
                  <Home className="w-3 h-3 text-cyan-400 shrink-0 mt-0.5" />
                  <span>{formData.nearbyAddress}</span>
                </div>
              )}
            </div>
          )}

          {/* Coordinates + Current GPS + Maps Link */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-cyan-400" />
                <span>พิกัดตำแหน่ง (Latitude / Longitude)</span>
              </span>
              <button
                type="button"
                onClick={handleUseCurrentGps}
                disabled={isLocatingGps}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-cyan-500/30 px-2 py-1 rounded-lg cursor-pointer active:scale-95 transition-all disabled:opacity-50"
              >
                {isLocatingGps ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Crosshair className="w-3 h-3" />
                )}
                <span>GPS ปัจจุบัน</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                inputMode="decimal"
                value={formData.latitude}
                onChange={(e) => updateField('latitude', e.target.value)}
                placeholder="Latitude"
                className="w-full bg-slate-900 text-white placeholder-slate-500 text-[11px] font-mono px-2.5 py-1.5 rounded-lg border border-slate-700 focus:border-cyan-400 focus:outline-none"
              />
              <input
                type="text"
                inputMode="decimal"
                value={formData.longitude}
                onChange={(e) => updateField('longitude', e.target.value)}
                placeholder="Longitude"
                className="w-full bg-slate-900 text-white placeholder-slate-500 text-[11px] font-mono px-2.5 py-1.5 rounded-lg border border-slate-700 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            {gpsNotice && <p className="text-[10px] text-amber-300">{gpsNotice}</p>}
            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-8 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-lg flex items-center justify-center gap-1.5 transition-all active:scale-[0.98]"
              >
                <Map className="w-3.5 h-3.5" />
                <span>เปิดดูพิกัดใน Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        <hr className="border-slate-800" />

        {/* SECTION 3: แนบรูป (สูงสุด 5 รูป) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-black text-purple-300 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-lg bg-purple-500/20 border border-purple-400/40 text-purple-300 flex items-center justify-center text-[11px] font-mono">
                3
              </span>
              <span>แนบรูปภาพประกอบ</span>
            </h3>
            <span
              className={`text-[10.5px] font-mono font-bold px-2 py-0.5 rounded-lg border ${
                photos.length >= MAX_PHOTOS
                  ? 'bg-emerald-950 text-emerald-300 border-emerald-600/40'
                  : 'bg-slate-950 text-slate-300 border-slate-700'
              }`}
            >
              {photos.length} / {MAX_PHOTOS} รูป
            </span>
          </div>

          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              handleAddPhotos(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              handleAddPhotos(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={photos.length >= MAX_PHOTOS || isUploading}
              onClick={() => galleryInputRef.current?.click()}
              className="h-10 px-3 bg-slate-950 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-purple-200 border border-dashed border-purple-500/50 hover:border-purple-400 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            >
              <ImagePlus className="w-4 h-4 text-purple-400 shrink-0" />
              <span>เลือกจากคลังรูป</span>
            </button>
            <button
              type="button"
              disabled={photos.length >= MAX_PHOTOS || isUploading}
              onClick={() => cameraInputRef.current?.click()}
              className="h-10 px-3 bg-slate-950 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-sky-200 border border-dashed border-sky-500/50 hover:border-sky-400 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            >
              <Camera className="w-4 h-4 text-sky-400 shrink-0" />
              <span>ถ่ายรูปหน้างาน</span>
            </button>
          </div>

          {photoNotice && (
            <div className="flex items-start gap-1.5 text-[10.5px] text-amber-200 bg-amber-950/40 border border-amber-500/30 rounded-xl px-2.5 py-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{photoNotice}</span>
            </div>
          )}

          {photos.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {photos.map((photo, index) => (
                <div
                  key={photo.id}
                  className="relative group aspect-square rounded-xl overflow-hidden border border-slate-700 bg-slate-950"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxPhoto(photo)}
                    className="w-full h-full block cursor-pointer"
                    title="แตะเพื่อดูรูปใหญ่"
                  >
                    <img
                      src={photo.previewUrl}
                      alt={`รูปที่ ${index + 1}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <span className="absolute top-1 left-1 bg-slate-950/85 text-white text-[9.5px] font-mono font-bold px-1.5 py-0.2 rounded">
                    {index + 1}
                  </span>
                  <span className="absolute bottom-1 left-1 right-1 bg-slate-950/75 text-slate-200 text-[8.5px] font-mono text-center rounded truncate px-1">
                    {formatFileSize(photo.size)}
                  </span>
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => handleRemovePhoto(photo.id)}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-rose-600/95 hover:bg-rose-500 text-white flex items-center justify-center shadow cursor-pointer"
                    title="ลบรูปนี้"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <hr className="border-slate-800" />

        {/* OPTIONAL NOTES */}
        <div>
          <label htmlFor="sr-notes" className="text-[11px] font-bold text-slate-300 mb-1 flex items-center gap-1">
            <StickyNote className="w-3 h-3 text-slate-400" />
            <span>หมายเหตุ / รายละเอียดเพิ่มเติม (ไม่บังคับ)</span>
          </label>
          <textarea
            id="sr-notes"
            rows={2}
            value={formData.notes}
            onChange={(e) => updateField('notes', e.target.value)}
            placeholder="เช่น ขนาดมิเตอร์ที่ขอ 5(15)A, ระยะห่างจากเสา..."
            className="w-full bg-slate-950 text-white placeholder-slate-500 text-xs px-3 py-2 rounded-xl border border-slate-700 focus:border-emerald-400 focus:outline-none resize-none"
          />
        </div>

        {/* VALIDATION / UPLOAD ERRORS */}
        {(formError || uploadError) && (
          <div className="flex items-start gap-2 text-xs text-rose-200 bg-rose-950/50 border border-rose-500/40 rounded-xl p-2.5 animate-fadeIn">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="leading-snug">{formError || uploadError}</span>
          </div>
        )}

        {/* UPLOAD PROGRESS */}
        {isUploading && uploadProgress && (
          <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-3 space-y-2 animate-fadeIn">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-emerald-200">
              <span className="flex items-center gap-1.5 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
                <span className="truncate">{uploadProgress.label}</span>
              </span>
              <span className="font-mono text-emerald-300 shrink-0">{progressPercent}%</span>
            </div>
            <progress
              value={progressPercent}
              max={100}
              className="w-full h-2 rounded-full overflow-hidden appearance-none [&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:bg-emerald-400 [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:bg-emerald-400"
            />
          </div>
        )}

        {/* UPLOAD SUCCESS RESULT */}
        {uploadResult && (
          <div className="bg-emerald-950/50 border border-emerald-500/50 rounded-2xl p-3 space-y-2.5 animate-fadeIn">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <h4 className="text-xs font-black text-emerald-200">บันทึกลง Google Drive สำเร็จ!</h4>
                <p className="text-[11px] text-slate-300 mt-0.5 break-words">
                  โฟลเดอร์: <strong className="text-white">{uploadResult.folder.name}</strong>
                  <br />
                  อัปโหลดเอกสาร 1 ไฟล์ และรูปภาพ {uploadResult.uploadedPhotos.length} รูปเรียบร้อย
                  {uploadResult.usedHtmlFallback ? ' (บันทึกเอกสารเป็นไฟล์ HTML)' : ''}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {safeResultFolderUrl && (
                <a
                  href={safeResultFolderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-8 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[11px] rounded-xl flex items-center justify-center gap-1 active:scale-95 transition-all"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>เปิดโฟลเดอร์</span>
                </a>
              )}
              {safeResultDocUrl && (
                <a
                  href={safeResultDocUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-8 bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 active:scale-95 transition-all"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>เปิดเอกสาร</span>
                </a>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleCopySummary(safeResultFolderUrl)}
                className="flex-1 h-8 bg-slate-900 hover:bg-slate-800 text-amber-300 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 cursor-pointer"
              >
                {copiedSummary ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedSummary ? 'คัดลอกแล้ว' : 'คัดลอกสรุปส่งต่อ'}</span>
              </button>
              <button
                type="button"
                onClick={handleResetForm}
                className="h-8 px-3 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>กรอกใหม่</span>
              </button>
            </div>
          </div>
        )}

        {/* ACTION BUTTONS */}
        <div className="space-y-2 pt-1">
          <div className="grid grid-cols-12 gap-2">
            <button
              id="btn-sr-export"
              type="button"
              disabled={isPreparingExport || isUploading}
              onClick={handleOpenExport}
              className="col-span-5 h-11 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-amber-300 border border-amber-500/40 font-black text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            >
              {isPreparingExport ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Export</span>
            </button>
            <button
              id="btn-sr-save-drive"
              type="button"
              disabled={isPreparingSave || isUploading}
              onClick={handleRequestSaveToDrive}
              className="col-span-7 h-11 bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 disabled:opacity-40 text-slate-950 font-black text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-lg shadow-emerald-900/40"
            >
              {isPreparingSave || isUploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UploadCloud className="w-4 h-4" />
              )}
              <span>{isPreparingSave ? 'กำลังตรวจสอบ...' : 'บันทึกลง Google Drive'}</span>
            </button>
          </div>

          {hasAnyFormContent && !isUploading && (
            <div className="flex justify-end">
              {confirmReset ? (
                <div className="flex items-center gap-2 text-[11px] bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5">
                  <span className="text-slate-300">ล้างข้อมูลทั้งหมดในฟอร์ม?</span>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="text-slate-400 hover:text-white font-bold cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={handleResetForm}
                    className="text-rose-400 hover:text-rose-300 font-black cursor-pointer"
                  >
                    ยืนยันล้าง
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="text-[11px] text-slate-400 hover:text-rose-300 inline-flex items-center gap-1 px-2 py-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>ล้างข้อมูลฟอร์ม</span>
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 4. LIVE SAVED FOLDERS IN GOOGLE DRIVE */}
      <section className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3.5 shadow-md space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-black text-slate-200 flex items-center gap-1.5">
            <Folder className="w-4 h-4 text-emerald-400" />
            <span>โฟลเดอร์ที่บันทึกใน Google Drive</span>
          </h3>
          <button
            type="button"
            disabled={isLoadingFolders}
            onClick={() => fetchSavedFolders()}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer disabled:opacity-50"
            title="รีเฟรชรายการโฟลเดอร์"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingFolders ? 'animate-spin text-emerald-300' : ''}`} />
          </button>
        </div>

        {isLoadingFolders ? (
          <div className="space-y-1.5 animate-pulse">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-11 rounded-xl bg-slate-800/70" />
            ))}
          </div>
        ) : notConfiguredMessage ? (
          <div className="rounded-xl bg-amber-950/35 border border-amber-500/30 p-3 space-y-2 text-amber-100">
            <div className="flex items-start gap-1.5">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span className="text-[11px] leading-snug">
                รอการตั้งค่า <span className="font-mono font-bold">APPS_SCRIPT_URL</span> และ{' '}
                <span className="font-mono font-bold">APPS_SCRIPT_SECRET</span> ใน Settings → Environment Variables / Secrets (Vercel หรือ AI Studio) เพื่อโหลดรายการโฟลเดอร์
              </span>
            </div>
            <button
              type="button"
              onClick={() => fetchSavedFolders()}
              className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-white cursor-pointer"
            >
              ตรวจสอบอีกครั้ง
            </button>
          </div>
        ) : foldersError ? (
          <div className="rounded-xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-2 text-xs text-rose-200">
            <div className="flex items-start gap-1.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="text-[11px]">{foldersError}</span>
            </div>
            <button
              type="button"
              onClick={() => fetchSavedFolders()}
              className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-white cursor-pointer"
            >
              ลองใหม่อีกครั้ง
            </button>
          </div>
        ) : savedFolders.length === 0 ? (
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 text-center text-[11px] text-slate-400">
            ยังไม่มีโฟลเดอร์คำร้องในโฟลเดอร์ Google Drive ปลายทาง
          </div>
        ) : (
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
            {savedFolders.map((folder) => {
              const safeFolderHref =
                safeGoogleDriveUrl(folder.webViewLink) ||
                safeGoogleDriveUrl(`https://drive.google.com/drive/folders/${encodeURIComponent(folder.id)}`) ||
                TARGET_DRIVE_PARENT_FOLDER_URL;
              return (
                <a
                  key={folder.id}
                  href={safeFolderHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 bg-slate-950/80 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/40 rounded-xl px-2.5 py-2 transition-all"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 truncate">{folder.name}</div>
                      {folder.modifiedTime && (
                        <div className="text-[10px] text-slate-400 font-mono">
                          {formatThaiModifiedTime(folder.modifiedTime)}
                        </div>
                      )}
                    </div>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </a>
              );
            })}
          </div>
        )}
      </section>

      {/* MODAL 1: EXPLICIT CONFIRMATION BEFORE SAVING TO GOOGLE DRIVE */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm animate-fadeIn"
          onClick={() => setPendingConfirm(null)}
        >
          <div
            className="w-full max-w-md bg-slate-900 border border-emerald-500/40 rounded-3xl p-4 shadow-2xl space-y-3 text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
                  <UploadCloud className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">ยืนยันการบันทึกลง Google Drive</h3>
                  <p className="text-[10.5px] text-slate-400">ตรวจสอบชื่อโฟลเดอร์และรายการไฟล์ก่อนอัปโหลด</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pendingConfirm.existingFolder ? (
              <div className="bg-amber-950/40 border border-amber-500/40 rounded-2xl p-3 space-y-2">
                <div className="flex items-start gap-1.5 text-[11px] text-amber-200 font-bold">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    พบโฟลเดอร์ชื่อ &ldquo;{pendingConfirm.existingFolder.name}&rdquo; อยู่แล้วใน Google Drive กรุณาเลือกวิธีบันทึก:
                  </span>
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-start gap-2 text-[11px] bg-slate-950/80 border border-slate-700 rounded-xl p-2 cursor-pointer">
                    <input
                      type="radio"
                      name="folder-conflict-mode"
                      checked={pendingConfirm.conflictMode === 'reuse'}
                      onChange={() => setPendingConfirm((prev) => (prev ? { ...prev, conflictMode: 'reuse' } : null))}
                      className="mt-0.5 accent-emerald-400"
                    />
                    <span className="text-slate-200">
                      <strong className="text-white block">เพิ่มไฟล์ลงในโฟลเดอร์เดิม</strong>
                      <span>เก็บใน &ldquo;{pendingConfirm.existingFolder.name}&rdquo; โดยไม่ลบไฟล์เก่า</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-[11px] bg-slate-950/80 border border-slate-700 rounded-xl p-2 cursor-pointer">
                    <input
                      type="radio"
                      name="folder-conflict-mode"
                      checked={pendingConfirm.conflictMode === 'new_stamped'}
                      onChange={() =>
                        setPendingConfirm((prev) => (prev ? { ...prev, conflictMode: 'new_stamped' } : null))
                      }
                      className="mt-0.5 accent-emerald-400"
                    />
                    <span className="text-slate-200">
                      <strong className="text-white block">สร้างโฟลเดอร์ใหม่</strong>
                      <span className="break-all">ชื่อ &ldquo;{pendingConfirm.stampedFolderName}&rdquo;</span>
                    </span>
                  </label>
                </div>
              </div>
            ) : (
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 text-xs space-y-1">
                <div className="text-[10.5px] text-slate-400">จะสร้างโฟลเดอร์ใหม่ใน Google Drive:</div>
                <div className="flex items-center gap-1.5 font-black text-emerald-300 break-words">
                  <FolderPlus className="w-4 h-4 shrink-0" />
                  <span>{pendingConfirm.baseFolderName}</span>
                </div>
              </div>
            )}

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between font-bold text-slate-300">
                <span>ไฟล์ที่จะอัปโหลด ({1 + photos.length} ไฟล์)</span>
                {photos.length > 0 && (
                  <span className="font-mono text-[10px] text-slate-400">รูป {formatFileSize(totalPhotoBytes)}</span>
                )}
              </div>
              <ul className="space-y-1 text-slate-300 max-h-36 overflow-y-auto">
                <li className="flex items-center gap-1.5 truncate">
                  <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">
                    คำร้องขอใช้ไฟ_{pendingConfirm.baseFolderName} (เอกสาร)
                  </span>
                </li>
                {photos.map((p, idx) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 text-slate-400">
                    <span className="flex items-center gap-1.5 truncate">
                      <ImagePlus className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                      <span className="truncate">
                        {String(idx + 1).padStart(2, '0')}_รูปประกอบ_{pendingConfirm.baseFolderName}
                      </span>
                    </span>
                    <span className="font-mono text-[10px] shrink-0">{formatFileSize(p.size)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmUpload}
                className="h-10 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs cursor-pointer active:scale-95 transition-all"
              >
                ยืนยันบันทึก
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: EXPORT & PRINT PREVIEW */}
      {exportModalHtml && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-sm animate-fadeIn"
          onClick={() => setExportModalHtml(null)}
        >
          <div
            className="w-full max-w-lg max-h-[92dvh] bg-slate-900 border border-amber-500/40 rounded-3xl overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-white truncate">Export แบบฟอร์มคำร้องขอใช้ไฟ</h3>
                  <p className="text-[10.5px] text-slate-400 truncate">
                    {formData.fullName.trim() || 'ตัวอย่างเอกสาร'} • แนบรูป {photos.length} รูป
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExportModalHtml(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {exportNotice && (
              <div className="px-3.5 py-2 bg-emerald-950 border-b border-emerald-500/40 text-[11px] font-bold text-emerald-200 flex items-center gap-1.5 shrink-0">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{exportNotice}</span>
              </div>
            )}

            <div className="flex-1 min-h-[300px] bg-white overflow-hidden">
              <iframe
                ref={printIframeRef}
                srcDoc={exportModalHtml}
                title="ตัวอย่างแบบฟอร์มคำร้องขอใช้ไฟ"
                sandbox="allow-same-origin allow-modals allow-popups"
                className="w-full h-full min-h-[340px] border-0 bg-white"
              />
            </div>

            <div className="p-3 bg-slate-950 border-t border-slate-800 space-y-2 shrink-0">
              <button
                type="button"
                onClick={handlePrintFromModal}
                className="w-full h-10 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-all"
              >
                <Printer className="w-4 h-4" />
                <span>พิมพ์ / บันทึกเป็น PDF</span>
              </button>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={handleDownloadWord}
                  className="h-9 px-2 bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span>Word (.doc)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadHtml}
                  className="h-9 px-2 bg-slate-800 hover:bg-slate-700 text-purple-300 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>HTML</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="h-9 px-2 bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                  <span>Excel (.csv)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopySummary()}
                  className="h-9 px-2 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>คัดลอก</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: PHOTO LIGHTBOX */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/90 backdrop-blur-sm animate-fadeIn"
          onClick={() => setLightboxPhoto(null)}
        >
          <div className="relative max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              className="absolute -top-10 right-0 p-2 rounded-full bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
              title="ปิด"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={lightboxPhoto.previewUrl}
              alt={lightboxPhoto.name}
              className="w-full max-h-[80dvh] object-contain rounded-2xl border border-slate-700 bg-slate-950"
            />
            <p className="text-center text-[11px] text-slate-300 mt-2 truncate">
              {lightboxPhoto.name} ({formatFileSize(lightboxPhoto.size)})
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
