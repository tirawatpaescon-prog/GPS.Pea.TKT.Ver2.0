export interface PeaRecord {
  [key: string]: string;
}

export interface CompactFields {
  fullName: string;
  address: string;
  ca: string;
  meter: string;
  phone: string;
  route: string;
}

export interface IndexedRecord {
  record: PeaRecord;
  rowMeterLower: string;
  rowCaLower: string;
  rowNameAddrNorm: string;
  rowAddressNorm: string;
  rowAddressSkel: string;
  rawAddrNorm: string;
  rawSearchStr: string;
  pureMeterDigits: string;
  pureCaDigits: string;
  fullNameSkel: string;
  rowNameAddrSkel: string;
  cleanFullName: string;
  fullNameLower: string;
  nameTokens: string[];
  nameTokenSkels: string[];
  addrTokens: string[];
  lat: string | null;
  lon: string | null;
  compactFields: CompactFields;
  matchScore?: number;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  timestamp: string;
  results?: IndexedRecord[];
  extractedSummary?: string;
}

export interface HouseQueryParams {
  rawHouseNumber?: string;
  rawMooNumber?: string;
  textTerms: string[];
  hasAnyCriteria: boolean;
}

export interface PresetRecloser {
  id: string;
  name: string;
  substation?: string;
}

export interface RecloserLog {
  id: string;
  recloserId: string;        // เช่น "STT6R-31", "STT2R-31", ...
  recloserName: string;      // เช่น "ปั้มน้ำมัน ตัว 2", "4 แยกนาหมู", ...
  recordDate: string;        // "YYYY-MM-DD"
  recordTime: string;        // "HH:MM"
  
  // 1. Counter
  counterBR?: number;        // B/R
  counterA?: number;         // A
  counterB?: number;         // B
  counterC?: number;         // C
  counterG?: number;         // G
  
  // 2. Current (Ampere)
  currentA?: number;         // A (Ia)
  currentB?: number;         // B (Ib)
  currentC?: number;         // C (Ic)
  currentG?: number;         // G (Ig)
  
  notes?: string;
  recorderName?: string;
  createdAt: number;
}

export type ActiveTab = 'home' | 'search' | 'service_request' | 'patrol_work' | 'recloser';

export type PatrolWorkStatusType = 'ยังไม่ดำเนินการ' | 'กำลังดำเนินการ' | 'รอนำเข้าระบบ' | 'ดำเนินการเสร็จสิ้น';
export type RecloserWorkStatusType = PatrolWorkStatusType;

export interface ServiceRequestPhoto {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  size: number;
}

export type ServiceRequestType = 'ขอใช้ไฟใหม่' | 'เพิ่มขนาดมิเตอร์' | 'ไฟชั่วคราวก่อสร้าง';

export type ServiceRequestFolderStatusType =
  | 'รอเข้าตรวจระบบไฟ'
  | 'แก้ไข รอเข้าตรวจสอบใหม่'
  | 'เรียบร้อย';

export interface ServiceRequestFolderStatusRecord {
  folderId: string;
  folderName: string;
  status: ServiceRequestFolderStatusType;
  note?: string;
  updatedAt: number;
}

export interface ServiceRequestFormData {
  requestType: ServiceRequestType;
  fullName: string;
  phone: string;
  requestDate: string;
  nearbyPeaMeter: string;
  nearbyCa: string;
  nearbyName: string;
  nearbyAddress: string;
  nearbyRoute: string;
  latitude: string;
  longitude: string;
  nearbyMapsUrl?: string;
  notes: string;
}

export interface DriveFolderItem {
  id: string;
  name: string;
  webViewLink?: string;
  modifiedTime?: string;
}

export interface DriveUploadProgress {
  step: number;
  totalSteps: number;
  label: string;
}

export interface DriveUploadResult {
  folder: DriveFolderItem;
  documentFile: {
    id: string;
    name: string;
    webViewLink?: string;
  };
  uploadedPhotos: Array<{
    id: string;
    name: string;
    webViewLink?: string;
  }>;
  usedHtmlFallback: boolean;
}

