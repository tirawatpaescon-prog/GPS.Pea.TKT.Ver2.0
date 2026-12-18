import { DriveFolderItem, DriveUploadProgress, DriveUploadResult } from '../types';
import { compressImageToDataUrl } from '../utils/serviceRequestExport';

export const TARGET_DRIVE_PARENT_FOLDER_ID = '1khw7hESKVNg2qzEMEknknArzAd63yHAg';
export const TARGET_DRIVE_PARENT_FOLDER_URL = `https://drive.google.com/drive/folders/${TARGET_DRIVE_PARENT_FOLDER_ID}?usp=sharing`;

export class DriveApiError extends Error {
  status: number;
  isNotConfigured: boolean;

  constructor(status: number, message: string, isNotConfigured = false) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.isNotConfigured = isNotConfigured;
  }
}

export const sanitizeDriveName = (raw: string, fallback = 'คำร้องขอใช้ไฟ'): string => {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 120)
    .trim();
  return cleaned || fallback;
};

export const safeGoogleDriveUrl = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'drive.google.com' || parsed.hostname === 'docs.google.com')
    ) {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
};

async function parseApiJson(res: Response): Promise<Record<string, unknown>> {
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }
  if (!res.ok) {
    const message =
      typeof json.error === 'string' && json.error
        ? json.error
        : `เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์ (${res.status})`;
    throw new DriveApiError(res.status, message, json.configured === false);
  }
  return json;
}

export async function listSavedRequestFolders(pageSize = 20): Promise<DriveFolderItem[]> {
  const params = new URLSearchParams({ pageSize: String(pageSize) });
  const res = await fetch(`/api/service-request/folders?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' }
  });
  const data = await parseApiJson(res);
  return Array.isArray(data.files) ? (data.files as DriveFolderItem[]) : [];
}

export async function findExistingSubfolder(folderName: string): Promise<DriveFolderItem | null> {
  const safeName = sanitizeDriveName(folderName);
  const res = await fetch('/api/service-request/check-folder', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ folderName: safeName })
  });
  const data = await parseApiJson(res);
  return data.folder && typeof data.folder === 'object' ? (data.folder as DriveFolderItem) : null;
}

const getExtensionForMime = (mime: string, fallbackName: string): string => {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/gif') return '.gif';
  const match = fallbackName.match(/\.([a-zA-Z0-9]{2,5})$/);
  return match ? `.${match[1].toLowerCase()}` : '.jpg';
};

async function fileToCompressedBase64(file: File): Promise<{ mimeType: string; base64: string }> {
  // Resize to Full-HD JPEG so 5 photos stay crisp yet comfortably under mobile & server upload limits
  const dataUrl = await compressImageToDataUrl(file, 1920, 0.84);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error(`แปลงไฟล์รูปภาพ ${file.name} ไม่สำเร็จ`);
  }
  const header = dataUrl.slice(0, commaIdx);
  const mimeMatch = header.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64$/i);
  const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : file.type || 'image/jpeg';
  const base64 = dataUrl.slice(commaIdx + 1);
  return { mimeType, base64 };
}

export interface SaveToDriveParams {
  folderName: string;
  reuseExisting: boolean;
  documentBaseName: string;
  documentHtml: string;
  photos: File[];
  onProgress?: (progress: DriveUploadProgress) => void;
}

export async function saveServiceRequestToDrive(params: SaveToDriveParams): Promise<DriveUploadResult> {
  const { folderName, reuseExisting, documentBaseName, documentHtml, photos, onProgress } = params;
  const totalSteps = photos.length + 2;

  const encodedPhotos: Array<{ name: string; mimeType: string; base64: string }> = [];
  for (let i = 0; i < photos.length; i++) {
    const file = photos[i];
    onProgress?.({
      step: i + 1,
      totalSteps,
      label: `กำลังเตรียมรูปภาพ (${i + 1}/${photos.length})...`
    });
    const { mimeType, base64 } = await fileToCompressedBase64(file);
    const indexLabel = String(i + 1).padStart(2, '0');
    const ext = getExtensionForMime(mimeType, file.name);
    encodedPhotos.push({
      name: `${indexLabel}_รูปประกอบ_${sanitizeDriveName(folderName, 'รูปภาพ')}${ext}`,
      mimeType,
      base64
    });
  }

  onProgress?.({
    step: photos.length + 1,
    totalSteps,
    label: `กำลังส่งเอกสารและรูปภาพ ${photos.length} รูปไปยัง Google Drive...`
  });

  const res = await fetch('/api/service-request/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      folderName: sanitizeDriveName(folderName),
      documentBaseName: sanitizeDriveName(documentBaseName),
      reuseExisting,
      documentHtml,
      photos: encodedPhotos
    })
  });

  const data = await parseApiJson(res);
  onProgress?.({
    step: totalSteps,
    totalSteps,
    label: 'บันทึกเสร็จสมบูรณ์'
  });

  return data.result as DriveUploadResult;
}
