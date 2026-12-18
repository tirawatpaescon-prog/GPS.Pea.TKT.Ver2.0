import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import Papa from 'papaparse';
import { BottomNavBar } from './components/BottomNavBar';
import { HomeTab } from './components/HomeTab';
import { SplashScreen } from './components/SplashScreen';
import { RecloserWorkTab } from './components/RecloserWorkTab';
import { RecloserTab } from './components/RecloserTab';
import { ServiceRequestTab } from './components/ServiceRequestTab';
import {
  ActiveTab,
  ChatMessage,
  CompactFields,
  HouseQueryParams,
  IndexedRecord,
  PeaRecord,
  RecloserLog
} from './types';
import { startBackgroundHeartbeat, stopBackgroundHeartbeat } from './lib/backgroundKeepAlive';
import {
  fetchRecloserLogsFromFirestore,
  saveRecloserLogToFirestore,
  deleteRecloserLogFromFirestore,
  deleteBatchRecloserLogsFromFirestore,
  subscribeToRecloserLogs
} from './lib/firebase';
import {
  User,
  Home,
  Share2,
  WifiOff,
  Map,
  Copy,
  Sun,
  Moon,
  CloudDownload,
  CheckCircle2,
  Send,
  Sparkles,
  Trash2,
  Search,
  History,
  X,
  Mic,
  MicOff,
  MessageCircle,
  Check,
  ExternalLink,
  Filter,
  Zap,
  Wrench,
  FilePlus2
} from 'lucide-react';

import peaBotMascotImg from './assets/images/pea_bot_mascot_1786454271309.jpg';

export type { PeaRecord, CompactFields, IndexedRecord, ChatMessage, HouseQueryParams };

const CSV_URL = '/assets/aistudio/Data_GPS_PEATKT_Update_6.12.69_1d9f4a00.csv';

const VALID_TABS: ReadonlyArray<string> = ['home', 'search', 'service_request', 'patrol_work', 'recloser_work', 'recloser'];

// Convert Thai digits (๐-๙) to Arabic digits (0-9)
export const convertThaiDigitsToArabic = (text: string): string => {
  if (!text) return '';
  return text.replace(/[๐-๙]/g, (d) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d)));
};

// Normalize Thai text for smart address matching
const normalizeThaiAddress = (text: string): string => {
  if (!text) return '';
  let s = convertThaiDigitsToArabic(text).toLowerCase();

  s = s.replace(/(หมู่บ้าน|หมู่ที่|หมู่|ม\.|ม)\s*0*(\d+)/g, 'ม.$2');
  s = s.replace(/ตำบล\s*/g, 'ต.');
  s = s.replace(/อำเภอ\s*/g, 'อ.');
  s = s.replace(/จังหวัด\s*/g, 'จ.');
  s = s.replace(/ถนน\s*/g, 'ถ.');
  s = s.replace(/ซอย\s*/g, 'ซ.');

  return s.replace(/\s+/g, ' ').trim();
};

// Parse house address search query into strictly typed components
export const parseHouseAddressQuery = (queryText: string): HouseQueryParams => {
  let cleaned = convertThaiDigitsToArabic(queryText.trim());
  cleaned = cleaned.replace(/^(บ้านเลขที่|เลขที่บ้าน|เลขที่|บ้าน|ที่อยู่)\s*/gi, '');
  cleaned = normalizeThaiAddress(cleaned);

  let rawMooNumber: string | undefined;
  const mooMatch = cleaned.match(/(?:หมู่บ้าน|หมู่ที่|หมู่|ม\.|ม)\s*0*(\d+)/i);
  if (mooMatch) {
    rawMooNumber = String(parseInt(mooMatch[1], 10));
    cleaned = cleaned.replace(mooMatch[0], ' ');
  }

  let rawHouseNumber: string | undefined;
  const houseNumMatch = cleaned.match(/(?:^|\s|[^\d/])(\d+(?:\/\d+)+|\d+)(?:$|\s|[^\d/])/);
  if (houseNumMatch) {
    rawHouseNumber = houseNumMatch[1];
    cleaned = cleaned.replace(houseNumMatch[1], ' ');
  }

  const textTerms = cleaned
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t && t !== '/' && !/^\d+$/.test(t));

  return {
    rawHouseNumber,
    rawMooNumber,
    textTerms,
    hasAnyCriteria: !!(rawHouseNumber || rawMooNumber || textTerms.length > 0)
  };
};

interface CompiledHouseMatcher {
  parsed: HouseQueryParams;
  houseRegex: RegExp | null;
  mooRegex: RegExp | null;
}

const compileHouseMatcher = (parsed: HouseQueryParams): CompiledHouseMatcher => {
  const houseRegex = parsed.rawHouseNumber
    ? new RegExp(
        `(?<![\\d/])${parsed.rawHouseNumber.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?![\\d/])`,
        'i'
      )
    : null;
  const mooRegex = parsed.rawMooNumber
    ? new RegExp(`(?:ม\\.|หมู่ที่|หมู่|ม)\\s*0*${parsed.rawMooNumber}(?!\\d)`, 'i')
    : null;
  return { parsed, houseRegex, mooRegex };
};

const isExactHouseMatchFast = (item: IndexedRecord, matcher: CompiledHouseMatcher): boolean => {
  const { parsed, houseRegex, mooRegex } = matcher;
  if (!parsed.hasAnyCriteria) return false;

  const normAddr = item.rawAddrNorm;

  if (houseRegex && !houseRegex.test(normAddr)) {
    return false;
  }

  if (mooRegex && !mooRegex.test(normAddr)) {
    return false;
  }

  if (parsed.textTerms.length > 0) {
    for (let i = 0; i < parsed.textTerms.length; i++) {
      const term = parsed.textTerms[i];
      if (!normAddr.includes(term) && !item.rowNameAddrNorm.includes(term)) {
        return false;
      }
    }
  }

  return true;
};

// Public helper kept for API compatibility
export const isExactHouseMatch = (item: IndexedRecord, parsed: HouseQueryParams): boolean => {
  return isExactHouseMatchFast(item, compileHouseMatcher(parsed));
};

const stripThaiNamePrefix = (name: string): string => {
  if (!name) return '';
  return name
    .trim()
    .replace(/^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|พระครู|พระ|คุณ|หจก\.|บริษัท|บจก\.)\s*/i, '')
    .trim();
};

const getThaiPhoneticSkeleton = (text: string): string => {
  if (!text) return '';
  let s = text.toLowerCase();
  s = s.replace(/[\u0E48-\u0E4C]/g, '');
  s = s.replace(/[ิีึื]/g, 'ิ');
  s = s.replace(/[ุู]/g, 'ุ');
  s = s.replace(/[ะาำ]/g, 'ะ');
  s = s.replace(/[เแโใไ]/g, 'เ');
  return s;
};

const calculateThaiSimilarity = (
  qNorm: string,
  qSkel: string,
  qFirstChar: string,
  qTokens: string[],
  qTokenSkels: string[],
  item: IndexedRecord
): number => {
  if (!qNorm) return 0;
  const fNorm = item.fullNameLower;
  const rowNorm = item.rowNameAddrNorm;

  if (fNorm.includes(qNorm) || rowNorm.includes(qNorm)) {
    return 100;
  }

  if (qFirstChar && !fNorm.includes(qFirstChar) && !rowNorm.includes(qFirstChar)) {
    return 0;
  }

  const fSkel = item.fullNameSkel;
  if (qSkel.length >= 3 && fSkel.length >= 3) {
    if (fSkel === qSkel) return 99;
    if (fSkel.includes(qSkel)) {
      const ratio = qSkel.length / Math.max(qSkel.length, fSkel.length);
      return Math.round(95 + ratio * 4);
    }
  }

  const fTokens = item.nameTokens;
  const fTokenSkels = item.nameTokenSkels;
  if (qTokens.length === 0 || fTokens.length === 0) return 0;

  let totalMatchedScore = 0;

  for (let i = 0; i < qTokens.length; i++) {
    const qTok = qTokens[i];
    if (qTok.length < 2) return 0;
    const qTokSkel = qTokenSkels[i];

    let bestTokScore = 0;

    for (let j = 0; j < fTokens.length; j++) {
      const fTok = fTokens[j];
      const fTokSkel = fTokenSkels[j];

      if (fTok === qTok) {
        bestTokScore = 100;
        break;
      }
      if (qTok.length >= 2 && fTok.startsWith(qTok)) {
        if (98 > bestTokScore) bestTokScore = 98;
        continue;
      }
      if (qTok.length >= 3 && fTok.includes(qTok)) {
        if (96 > bestTokScore) bestTokScore = 96;
        continue;
      }
      if (qTokSkel.length >= 3 && fTokSkel.length >= 3) {
        if (fTokSkel === qTokSkel) {
          if (96 > bestTokScore) bestTokScore = 96;
        } else if (fTokSkel.startsWith(qTokSkel)) {
          if (95 > bestTokScore) bestTokScore = 95;
        }
      }
    }

    if (bestTokScore === 0) return 0;
    totalMatchedScore += bestTokScore;
  }

  return Math.round(totalMatchedScore / qTokens.length);
};

interface DetectedSchema {
  allKeys: string[];
  latKeys: string[];
  lonKeys: string[];
  fallbackLatKeys: string[];
  fallbackLonKeys: string[];
  fullNameKeys: string[];
  prefixKeys: string[];
  firstNameKeys: string[];
  lastNameKeys: string[];
  titleKeys: string[];
  addressKeys: string[];
  structuredAddressKeys: string[];
  caKeys: string[];
  meterKeys: string[];
  phoneKeys: string[];
  routeKeys: string[];
  meterSearchKeys: string[];
  caSearchKeys: string[];
  otherNameAddrKeys: string[];
}

const detectCsvSchema = (rows: PeaRecord[]): DetectedSchema => {
  const keySet = new Set<string>();
  const sampleLimit = Math.min(rows.length, 5);
  for (let i = 0; i < sampleLimit; i++) {
    const keys = Object.keys(rows[i]);
    for (let k = 0; k < keys.length; k++) {
      keySet.add(keys[k]);
    }
  }
  const allKeys = Array.from(keySet);

  const latKeys: string[] = [];
  const lonKeys: string[] = [];
  const fallbackLatKeys: string[] = [];
  const fallbackLonKeys: string[] = [];
  const fullNameKeys: string[] = [];
  const prefixKeys: string[] = [];
  const firstNameKeys: string[] = [];
  const lastNameKeys: string[] = [];
  const titleKeys: string[] = [];
  const addressKeys: string[] = [];
  const structuredAddrMap: Record<string, string> = {};
  const caKeys: string[] = [];
  const meterKeys: string[] = [];
  const phoneKeys: string[] = [];
  const routeKeys: string[] = [];
  const meterSearchKeys: string[] = [];
  const caSearchKeys: string[] = [];
  const otherNameAddrKeys: string[] = [];

  const titleCandidates = ['ชื่อ-นามสกุล', 'ชื่อ - นามสกุล ที่อยู่', 'ชื่อ - นามสกุล', 'ผู้ใช้ไฟ', 'customer', 'ชื่อผู้ใช้ไฟ', 'รายละเอียด'];

  for (const key of allKeys) {
    const kNorm = key.toLowerCase().trim();

    const isExactLat =
      kNorm === 'lat' ||
      kNorm === 'latitude' ||
      kNorm.includes('ละติจูด') ||
      kNorm === 'y' ||
      kNorm.includes('พิกัด y') ||
      kNorm.includes('latitude_y');
    const isExactLon =
      kNorm === 'lon' ||
      kNorm === 'lng' ||
      kNorm === 'longitude' ||
      kNorm.includes('ลองจิจูด') ||
      kNorm === 'x' ||
      kNorm.includes('พิกัด x') ||
      kNorm.includes('longitude_x');

    if (isExactLat) latKeys.push(key);
    else if (kNorm.includes('lat') || kNorm.includes('ละติ')) fallbackLatKeys.push(key);

    if (isExactLon) lonKeys.push(key);
    else if (kNorm.includes('lon') || kNorm.includes('lng') || kNorm.includes('ลองจิ')) fallbackLonKeys.push(key);

    const isCoord = isExactLat || isExactLon;

    if (
      kNorm === 'ชื่อ-นามสกุล' ||
      kNorm === 'ชื่อ - นามสกุล' ||
      kNorm.includes('ชื่อนามสกุล') ||
      kNorm.includes('ชื่อผู้ใช้ไฟ') ||
      kNorm === 'name' ||
      kNorm === 'fullname'
    ) {
      fullNameKeys.push(key);
    } else if (kNorm === 'prefix' || kNorm === 'คำนำหน้า') {
      prefixKeys.push(key);
    } else if (kNorm === 'ชื่อ' || kNorm === 'customername' || kNorm.includes('first name') || kNorm === 'fname') {
      firstNameKeys.push(key);
    } else if (kNorm === 'นามสกุล' || kNorm === 'customersirname' || kNorm === 'customersurname' || kNorm.includes('last name') || kNorm === 'lname') {
      lastNameKeys.push(key);
    } else if (
      kNorm === 'addressno' ||
      kNorm === 'moo' ||
      kNorm === 'villagebuilding' ||
      kNorm === 'tumbol' ||
      kNorm === 'amphoe' ||
      kNorm === 'changwat'
    ) {
      structuredAddrMap[kNorm] = key;
    } else if (
      kNorm !== 'ชื่อ - นามสกุล ที่อยู่' &&
      (kNorm.includes('ที่อยู่') ||
        kNorm.includes('บ้านเลขที่') ||
        kNorm.includes('หมู่') ||
        kNorm.includes('ตำบล') ||
        kNorm.includes('อำเภอ') ||
        kNorm.includes('address'))
    ) {
      addressKeys.push(key);
    } else if (
      kNorm.includes('ca') ||
      kNorm.includes('บัญชี') ||
      kNorm.includes('contract') ||
      kNorm.includes('เลขผู้ใช้ไฟ') ||
      kNorm.includes('รหัสคู่ค้า') ||
      kNorm === 'bp' ||
      kNorm === 'account'
    ) {
      caKeys.push(key);
    } else if (
      kNorm.includes('meter') ||
      kNorm.includes('เครื่องวัด') ||
      kNorm.includes('มิเตอร์') ||
      kNorm === 'pea meter'
    ) {
      meterKeys.push(key);
    } else if (
      kNorm.includes('เบอร์') ||
      kNorm.includes('โทร') ||
      kNorm.includes('phone') ||
      kNorm.includes('tel') ||
      kNorm.includes('mobile')
    ) {
      phoneKeys.push(key);
    } else if (
      kNorm.includes('สาย') ||
      kNorm.includes('เส้นทาง') ||
      kNorm.includes('route') ||
      kNorm.includes('สายการอ่าน') ||
      kNorm.includes('mr')
    ) {
      routeKeys.push(key);
    }

    if (!isCoord) {
      if (
        kNorm.includes('meter') ||
        kNorm.includes('เครื่องวัด') ||
        kNorm.includes('มิเตอร์') ||
        kNorm.includes('amp') ||
        kNorm.includes('แอมป์') ||
        kNorm.includes('serial') ||
        kNorm.includes('มต') ||
        kNorm === 'pea meter' ||
        kNorm.includes('pea')
      ) {
        meterSearchKeys.push(key);
      } else if (
        kNorm.includes('ca') ||
        kNorm.includes('บัญชี') ||
        kNorm.includes('contract') ||
        kNorm.includes('เลขผู้ใช้ไฟ') ||
        kNorm.includes('รหัสคู่ค้า') ||
        kNorm.includes('เลขคู่ค้า') ||
        kNorm === 'bp' ||
        kNorm === 'account'
      ) {
        caSearchKeys.push(key);
      } else {
        otherNameAddrKeys.push(key);
      }
    }
  }

  const structuredAddressKeys = ['addressno', 'moo', 'villagebuilding', 'tumbol', 'amphoe', 'changwat']
    .map((k) => structuredAddrMap[k])
    .filter(Boolean);

  for (const tc of titleCandidates) {
    const match = allKeys.find((k) => k.toLowerCase().trim().includes(tc));
    if (match && !titleKeys.includes(match)) titleKeys.push(match);
  }

  return {
    allKeys,
    latKeys,
    lonKeys,
    fallbackLatKeys,
    fallbackLonKeys,
    fullNameKeys,
    prefixKeys,
    firstNameKeys,
    lastNameKeys,
    titleKeys,
    addressKeys,
    structuredAddressKeys,
    caKeys,
    meterKeys,
    phoneKeys,
    routeKeys,
    meterSearchKeys,
    caSearchKeys,
    otherNameAddrKeys
  };
};

// ----------------------------------------------------------------------
// SUB-COMPONENTS (ISOLATED & MEMOIZED FOR MAXIMUM PERFORMANCE)
// ----------------------------------------------------------------------

const HeaderSection = React.memo(({
  loading,
  isSyncing,
  isDarkMode,
  activeTab,
  onTabChange,
  onForceSync,
  onClearChat,
  onShowSplash,
  onToggleTheme
}: {
  loading: boolean;
  isSyncing: boolean;
  isDarkMode: boolean;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onForceSync: () => void;
  onClearChat: () => void;
  onShowSplash: () => void;
  onToggleTheme: () => void;
}) => {
  return (
    <header className="w-full max-w-md mx-auto mb-1.5 flex flex-col gap-1.5 shrink-0">
      <div className="bg-slate-900/95 border border-slate-800 rounded-2xl sm:rounded-3xl p-2.5 sm:p-3 shadow-xl flex items-center justify-between gap-2">
        <div
          onClick={() => onTabChange('home')}
          className="flex items-center gap-2 sm:gap-2.5 min-w-0 cursor-pointer group"
          title="แตะเพื่อกลับหน้าหลัก"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl border-2 border-sky-400 overflow-hidden shrink-0 shadow-md bg-slate-950 transform group-hover:scale-105 transition-all">
            <img src={peaBotMascotImg} alt="PEA Bot 3D" className="w-full h-full object-cover" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm sm:text-base font-black text-white tracking-tight font-display truncate">
                GPS.Pea.TKT
              </h1>
              <span className="text-[9px] bg-sky-500/20 text-sky-300 border border-sky-400/30 px-1.5 py-0.2 rounded-full font-mono font-bold">
                PEA Smart
              </span>
            </div>
            <p className="text-[10px] font-bold text-slate-400 truncate">
              {activeTab === 'home' && 'ระบบงานภาคสนาม PEA.TKT'}
              {activeTab === 'search' && 'ค้นหาพิกัดผู้ใช้ไฟ'}
              {activeTab === 'service_request' && 'คำร้องขอใช้ไฟ • ส่งออก / Google Drive'}
              {activeTab === 'patrol_work' && 'Patrol Work • ค้นหาตาม PEA หม้อแปลง'}
              {activeTab === 'recloser' && 'บันทึกค่า Recloser (7 จุดหลัก)'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={loading || isSyncing}
            onClick={onForceSync}
            className="p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-sky-300 rounded-xl border border-slate-700 transition-all cursor-pointer active:scale-95 shadow-sm"
            title="ซิงก์ข้อมูลสดจากเซิร์ฟเวอร์ PEA"
          >
            <CloudDownload className={`w-4 h-4 ${isSyncing ? 'animate-bounce text-yellow-300' : ''}`} />
          </button>
          {activeTab === 'search' && (
            <button
              type="button"
              onClick={onClearChat}
              className="p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-rose-400 rounded-xl border border-slate-700 transition-all cursor-pointer active:scale-95 shadow-sm"
              title="ล้างประวัติการค้นหา"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onShowSplash}
            className="p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 text-purple-300 rounded-xl border border-slate-700 transition-all cursor-pointer active:scale-95 shadow-sm"
            title="ดูอนิเมชั่นต้อนรับ"
          >
            <Sparkles className="w-4 h-4 text-purple-300" />
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-xl border border-slate-700 transition-all cursor-pointer active:scale-95 shadow-sm"
            title="สลับธีม สว่าง/มืด"
          >
            {isDarkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-sky-300" />}
          </button>
        </div>
      </div>

      {/* TOP TAB SWITCHER PILLS (5 TABS) */}
      <div className="grid grid-cols-5 gap-0.5 bg-slate-900/95 p-1 rounded-2xl border border-slate-800 text-[10px] font-bold shadow-inner">
        <button
          type="button"
          onClick={() => onTabChange('home')}
          className={`flex items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl transition-all cursor-pointer select-none min-w-0 ${
            activeTab === 'home'
              ? 'bg-purple-600 text-white font-black shadow-md shadow-purple-600/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Home className="w-3 h-3 shrink-0" />
          <span className="truncate">หน้าหลัก</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('search')}
          className={`flex items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl transition-all cursor-pointer select-none min-w-0 ${
            activeTab === 'search'
              ? 'bg-cyan-500 text-slate-950 font-black shadow-md shadow-cyan-500/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Search className="w-3 h-3 shrink-0" />
          <span className="truncate">ค้นหา</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('service_request')}
          className={`flex items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl transition-all cursor-pointer select-none min-w-0 ${
            activeTab === 'service_request'
              ? 'bg-emerald-500 text-slate-950 font-black shadow-md shadow-emerald-500/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <FilePlus2 className="w-3 h-3 shrink-0" />
          <span className="truncate">ขอใช้ไฟ</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('patrol_work')}
          className={`flex items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl transition-all cursor-pointer select-none min-w-0 ${
            activeTab === 'patrol_work'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md shadow-amber-500/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Wrench className="w-3 h-3 shrink-0" />
          <span className="truncate">Patrol</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('recloser')}
          className={`flex items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl transition-all cursor-pointer select-none min-w-0 ${
            activeTab === 'recloser'
              ? 'bg-orange-500 text-slate-950 font-black shadow-md shadow-orange-500/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Zap className="w-3 h-3 shrink-0" />
          <span className="truncate">Recloser</span>
        </button>
      </div>
    </header>
  );
});

const SyncStatusBar = React.memo(({
  lastSyncFullDate,
  lastUpdated,
  syncStatus,
  isOffline
}: {
  lastSyncFullDate: string | null;
  lastUpdated: string | null;
  syncStatus: 'live' | 'cached' | 'error';
  isOffline: boolean;
}) => {
  return (
    <section className="w-full max-w-md mx-auto mb-1.5 shrink-0">
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-1 flex items-center justify-between text-[10px] font-bold text-slate-400">
        <div className="flex items-center gap-1.5 truncate">
          <span className={`w-2 h-2 rounded-full ${syncStatus === 'live' ? 'bg-emerald-400 animate-ping' : 'bg-amber-400'}`}></span>
          <span className="text-slate-300">ซิงก์ล่าสุด: {lastSyncFullDate || lastUpdated || 'ยังไม่อัปเดต'}</span>
        </div>
        {isOffline ? (
          <span className="text-amber-400 flex items-center gap-1 shrink-0 font-black">
            <WifiOff className="w-3 h-3" /> Offline
          </span>
        ) : (
          <span className="text-emerald-400 flex items-center gap-1 shrink-0 font-black">
            <CheckCircle2 className="w-3 h-3" /> Online
          </span>
        )}
      </div>
    </section>
  );
});

const PeaBot3DMascot = React.memo(({ isThinking, onClearChat }: { isThinking: boolean; onClearChat?: () => void }) => {
  return (
    <div className="bg-gradient-to-r from-purple-950/40 via-slate-900 to-indigo-950/40 border border-purple-500/20 rounded-xl p-2 mb-1 flex items-center gap-2 relative overflow-hidden shadow-xs backdrop-blur-sm group shrink-0">
      <div className={`absolute -right-6 -bottom-6 w-20 h-20 rounded-full blur-xl transition-all duration-500 ${isThinking ? 'bg-amber-500/30 animate-pulse scale-125' : 'bg-sky-500/10'}`} />

      <div className="relative shrink-0">
        <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg overflow-hidden border transition-all duration-300 shadow-xs ${isThinking ? 'border-amber-400 animate-bounce' : 'border-sky-400/80 group-hover:scale-105'}`}>
          <img
            src={peaBotMascotImg}
            alt="3D PEA Bot Mascot"
            className={`w-full h-full object-cover transition-all duration-300 ${isThinking ? 'brightness-110 contrast-125' : ''}`}
          />
        </div>
        <div className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full flex items-center justify-center border text-[7px] shadow-xs ${isThinking ? 'bg-amber-400 border-yellow-200 text-slate-950 animate-spin' : 'bg-emerald-400 border-emerald-200 text-slate-950'}`}>
          ⚡
        </div>
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-black text-amber-300 font-display">PEA Bot 3D</span>
          <span className={`text-[8px] px-1.5 py-0.2 rounded-full font-bold ${isThinking ? 'bg-amber-400/30 text-amber-300 animate-pulse border border-amber-400/50' : 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/30'}`}>
            {isThinking ? 'ค้นหา...' : 'พร้อมใช้งาน'}
          </span>
        </div>
        <p className="text-[10px] text-slate-300 truncate leading-tight">
          {isThinking ? 'กำลังสแกนหาพิกัดให้อยู่คร้าบ แป๊บเดียว...' : 'พิมพ์ CA, Meter หรือชื่อบ้านเลขที่ส่งมาได้เลยครับ'}
        </p>
      </div>

      {onClearChat && (
        <button
          type="button"
          onClick={onClearChat}
          className="relative z-10 p-1.5 bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-rose-400 rounded-lg border border-slate-700/80 transition-all cursor-pointer active:scale-95 shrink-0"
          title="ล้างหน้าจอแชท"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
});

export const formatPeaShareText = (fields: CompactFields, lat: string | null, lon: string | null): string => {
  const mapsUrl = lat && lon ? `https://www.google.com/maps?q=${lat},${lon}` : '-';
  return [
    `ชื่อ นามสกุล: ${fields.fullName || '-'}`,
    `ที่อยู่: ${fields.address || '-'}`,
    `Pea meter: ${fields.meter || '-'}`,
    `CA: ${fields.ca || '-'}`,
    `Google map: ${mapsUrl}`
  ].join('\n');
};

const copyTextToClipboard = (text: string, onDone: () => void) => {
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onDone).catch(() => {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      onDone();
    });
  } else {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    document.body.appendChild(textArea);
    textArea.select();
    document.execCommand('copy');
    document.body.removeChild(textArea);
    onDone();
  }
};

interface ShareModalProps {
  item: { fields: CompactFields; lat: string | null; lon: string | null } | null;
  onClose: () => void;
}

const ShareModal = React.memo(({ item, onClose }: ShareModalProps) => {
  const [copied, setCopied] = useState(false);

  if (!item) return null;

  const { fields, lat, lon } = item;
  const shareText = formatPeaShareText(fields, lat, lon);
  const mapsUrl = lat && lon ? `https://www.google.com/maps?q=${lat},${lon}` : null;

  const handleShareLine = () => {
    const lineUrl = `https://line.me/R/msg/text/?${encodeURIComponent(shareText)}`;
    window.open(lineUrl, '_blank', 'noopener,noreferrer');
  };

  const handleCopy = () => {
    copyTextToClipboard(shareText, () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleNativeShare = () => {
    if (navigator.share) {
      navigator
        .share({
          title: `พิกัด PEA - ${fields.fullName || 'ผู้ใช้ไฟ'}`,
          text: shareText
        })
        .catch(() => {});
    } else {
      handleCopy();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-md p-4 text-slate-100 shadow-2xl space-y-3.5 relative">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 font-bold">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-white font-display">แชร์ข้อมูลและพิกัดผู้ใช้ไฟ</h3>
              <p className="text-[11px] text-slate-400">เลือกช่องทางที่ต้องการส่งต่อข้อมูล</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 text-xs font-mono text-slate-300 space-y-1.5 select-text">
          <div className="text-[11px] font-bold text-amber-400 mb-1 flex items-center justify-between">
            <span>📄 รายละเอียดที่จะถูกส่ง:</span>
            <span className="text-[10px] text-emerald-400 font-sans font-bold">✓ ตรงกับปุ่มคัดลอก</span>
          </div>
          <div className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap font-sans">
            {shareText}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={handleShareLine}
            className="w-full min-h-[44px] bg-[#06C755] hover:bg-[#05b34c] text-white font-black py-2.5 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all shadow-md"
          >
            <MessageCircle className="w-4 h-4 fill-white" />
            <span>แชร์เข้า Line ทันที</span>
          </button>

          <button
            type="button"
            onClick={handleNativeShare}
            className="w-full min-h-[44px] bg-indigo-600 hover:bg-indigo-500 text-white font-black py-2.5 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all shadow-md"
          >
            <Share2 className="w-4 h-4" />
            <span>แชร์แอปอื่นๆ (Share)</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="w-full min-h-[42px] bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 font-bold py-2 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'คัดลอกเรียบร้อยแล้ว!' : 'คัดลอกข้อความทั้งหมด'}</span>
          </button>

          {mapsUrl && (
            <button
              type="button"
              onClick={() => window.open(mapsUrl, '_blank', 'noopener,noreferrer')}
              className="w-full min-h-[42px] bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 font-bold py-2 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all"
            >
              <ExternalLink className="w-4 h-4" />
              <span>เปิด Google Maps</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

interface ResultCardProps {
  item: IndexedRecord;
  onOpenMap: (lat: string, lon: string) => void;
  onShare: (fields: CompactFields, lat: string | null, lon: string | null) => void;
}

const ResultCard = React.memo(({ item, onOpenMap, onShare }: ResultCardProps) => {
  const [copiedField, setCopiedField] = useState<'meter' | 'ca' | null>(null);
  const { compactFields, lat, lon, matchScore } = item;

  const textToShareLine = useMemo(() => {
    return formatPeaShareText(compactFields, lat, lon);
  }, [compactFields, lat, lon]);

  const handleCopyMeter = useCallback(() => {
    if (!compactFields.meter) return;
    copyTextToClipboard(compactFields.meter, () => {
      setCopiedField('meter');
      setTimeout(() => setCopiedField((prev) => (prev === 'meter' ? null : prev)), 2000);
    });
  }, [compactFields.meter]);

  const handleCopyCa = useCallback(() => {
    if (!compactFields.ca) return;
    copyTextToClipboard(compactFields.ca, () => {
      setCopiedField('ca');
      setTimeout(() => setCopiedField((prev) => (prev === 'ca' ? null : prev)), 2000);
    });
  }, [compactFields.ca]);

  const handleShareLineDirect = useCallback(() => {
    const lineUrl = `https://line.me/R/msg/text/?${encodeURIComponent(textToShareLine)}`;
    window.open(lineUrl, '_blank', 'noopener,noreferrer');
  }, [textToShareLine]);

  return (
    <div className="perf-card w-full min-w-0 max-w-full bg-slate-900/95 hover:bg-slate-850 border border-slate-700/80 rounded-xl p-2 text-slate-100 shadow-xs space-y-1.5 transition-all text-xs overflow-hidden box-border">
      <div className="flex items-center justify-between gap-1 min-w-0 w-full">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
          <h4 className="font-bold text-sky-200 text-xs sm:text-[13px] font-display truncate leading-tight">
            {compactFields.fullName}
          </h4>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {matchScore !== undefined && (
            <span className={`text-[8.5px] font-bold px-1.5 py-0.2 rounded border font-mono shrink-0 ${
              matchScore === 100
                ? 'bg-emerald-950 text-emerald-300 border-emerald-700/60'
                : matchScore >= 85
                ? 'bg-sky-950 text-sky-300 border-sky-700/60'
                : 'bg-amber-950 text-amber-300 border-amber-700/60'
            }`}>
              {matchScore === 100 ? '🎯 100%' : `${matchScore}%`}
            </span>
          )}
          {lat && lon ? (
            <span className="text-[8.5px] bg-emerald-950 text-emerald-300 border border-emerald-800/70 font-bold px-1.5 py-0.2 rounded shrink-0">
              📍 มีพิกัด
            </span>
          ) : (
            <span className="text-[8.5px] bg-amber-950 text-amber-300 border border-amber-800/70 font-bold px-1 py-0.2 rounded shrink-0">
              ⚠️ ไม่มีพิกัด
            </span>
          )}
        </div>
      </div>

      {compactFields.address && (
        <div className="flex items-center gap-1 text-[11px] text-slate-300 leading-tight min-w-0 w-full">
          <Home className="w-3 h-3 text-cyan-400 shrink-0" />
          <span className="truncate flex-1 min-w-0">{compactFields.address}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 bg-slate-950/80 px-2 py-1 rounded-lg border border-slate-800/80 text-[10.5px] font-mono w-full min-w-0">
        {compactFields.ca && (
          <div className="flex items-center gap-1 min-w-0 truncate">
            <span className="text-[9px] text-slate-400 font-bold uppercase shrink-0">CA:</span>
            <span className="text-pink-300 font-bold truncate">{compactFields.ca}</span>
          </div>
        )}
        {compactFields.meter && (
          <div className="flex items-center gap-1 min-w-0 truncate">
            <span className="text-[9px] text-slate-400 font-bold uppercase shrink-0">PEA:</span>
            <span className="text-yellow-300 font-bold truncate">{compactFields.meter}</span>
          </div>
        )}
        {compactFields.route && (
          <div className="flex items-center gap-1 min-w-0 truncate">
            <span className="text-[9px] text-slate-400 font-bold uppercase shrink-0">สาย:</span>
            <span className="text-sky-300 font-bold truncate">{compactFields.route}</span>
          </div>
        )}
        {compactFields.phone && (
          <div className="flex items-center gap-1 min-w-0 truncate">
            <span className="text-[9px] text-slate-400 font-bold uppercase shrink-0">โทร:</span>
            <a
              href={`tel:${compactFields.phone}`}
              className="text-emerald-300 font-bold truncate hover:underline"
              title="กดเพื่อโทรออก"
            >
              {compactFields.phone}
            </a>
          </div>
        )}
      </div>

      <div className="grid grid-cols-12 gap-1.5 pt-0.5 w-full min-w-0">
        <button
          type="button"
          disabled={!lat || !lon}
          onClick={() => lat && lon && onOpenMap(lat, lon)}
          className="col-span-6 h-7 px-2 bg-sky-500 hover:bg-sky-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all shadow-xs min-w-0"
          title="นำทางผ่าน Google Maps"
        >
          <Map className="w-3 h-3 shrink-0" />
          <span className="truncate">นำทาง</span>
        </button>

        <button
          type="button"
          disabled={!compactFields.meter}
          onClick={handleCopyMeter}
          className="col-span-6 h-7 px-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-amber-300 border border-slate-700/80 font-bold rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all min-w-0"
          title="คัดลอกเลข Pea meter"
        >
          {copiedField === 'meter' ? (
            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
          ) : (
            <Copy className="w-3 h-3 shrink-0" />
          )}
          <span className="truncate">{copiedField === 'meter' ? 'คัดลอกแล้ว' : 'คัดลอก Pea meter'}</span>
        </button>

        <button
          type="button"
          disabled={!compactFields.ca}
          onClick={handleCopyCa}
          className="col-span-6 h-7 px-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-pink-300 border border-slate-700/80 font-bold rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all min-w-0"
          title="คัดลอกเลข CA"
        >
          {copiedField === 'ca' ? (
            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
          ) : (
            <Copy className="w-3 h-3 shrink-0" />
          )}
          <span className="truncate">{copiedField === 'ca' ? 'คัดลอกแล้ว' : 'คัดลอก CA'}</span>
        </button>

        <button
          type="button"
          onClick={handleShareLineDirect}
          className="col-span-3 h-7 px-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white font-bold rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all shadow-xs min-w-0"
          title="แชร์รายละเอียดเข้า Line ทันที"
        >
          <MessageCircle className="w-3 h-3 fill-white shrink-0" />
          <span className="truncate">Line</span>
        </button>

        <button
          type="button"
          onClick={() => onShare(compactFields, lat, lon)}
          className="col-span-3 h-7 px-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all shadow-xs min-w-0"
          title="แชร์ข้อมูลและพิกัด"
        >
          <Share2 className="w-3 h-3 shrink-0" />
          <span className="truncate">แชร์</span>
        </button>
      </div>
    </div>
  );
});

interface ChatMessageBubbleProps {
  msg: ChatMessage;
  onOpenMap: (lat: string, lon: string) => void;
  onShare: (fields: CompactFields, lat: string | null, lon: string | null) => void;
}

const ChatMessageBubble = React.memo(({ msg, onOpenMap, onShare }: ChatMessageBubbleProps) => {
  const [displayCount, setDisplayCount] = useState(25);

  const results = msg.results || [];
  const visibleResults = useMemo(() => results.slice(0, displayCount), [results, displayCount]);
  const hasMore = results.length > displayCount;

  return (
    <div className={`w-full min-w-0 max-w-full flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'} animate-fadeIn overflow-hidden`}>
      <div className={`flex items-start gap-1.5 w-full min-w-0 max-w-full ${msg.sender === 'user' ? 'justify-end max-w-[88%] ml-auto flex-row-reverse' : ''}`}>
        {msg.sender === 'user' ? (
          <div className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border bg-indigo-600 border-indigo-400 text-white mt-0.5">
            <User className="w-3 h-3" />
          </div>
        ) : (
          <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg overflow-hidden shrink-0 border border-sky-400/80 shadow-xs bg-slate-950 mt-0.5">
            <img src={peaBotMascotImg} alt="3D Mascot" className="w-full h-full object-cover" />
          </div>
        )}

        <div className={`flex-1 min-w-0 max-w-full overflow-hidden px-2.5 py-2 rounded-2xl text-xs font-medium leading-relaxed ${
          msg.sender === 'user'
            ? 'bg-indigo-600 text-white border border-indigo-500 rounded-tr-none shadow-xs'
            : 'bg-slate-800/90 text-slate-100 border border-slate-700/80 rounded-tl-none shadow-xs'
        }`}>
          <div className="whitespace-pre-line break-words text-xs">
            {msg.text}
          </div>

          {msg.extractedSummary && (
            <div className="mt-1 pt-1 border-t border-slate-700/60 flex items-center gap-1 text-[10px] font-black text-sky-300 truncate">
              <Sparkles className="w-2.5 h-2.5 text-yellow-400 shrink-0" />
              <span className="truncate">{msg.extractedSummary}</span>
            </div>
          )}

          {results.length > 0 && (
            <div className="mt-2 pt-1.5 border-t border-slate-700 space-y-1.5 w-full min-w-0 max-w-full overflow-hidden">
              <div className="text-[10px] font-bold text-amber-300 uppercase tracking-wider flex items-center justify-between">
                <span>📍 พิกัดผู้ใช้ไฟ ({results.length} รายการ)</span>
                {results.length > displayCount && (
                  <span className="text-[9px] text-slate-400 font-normal font-sans">
                    แสดง {visibleResults.length}/{results.length}
                  </span>
                )}
              </div>

              <div className="space-y-1.5 max-h-[440px] sm:max-h-[500px] overflow-y-auto overflow-x-hidden pr-0.5 w-full min-w-0 max-w-full">
                {visibleResults.map((item, idx) => (
                  <ResultCard
                    key={`${msg.id}-${idx}`}
                    item={item}
                    onOpenMap={onOpenMap}
                    onShare={onShare}
                  />
                ))}

                {hasMore && (
                  <button
                    type="button"
                    onClick={() => setDisplayCount((prev) => prev + 25)}
                    className="w-full py-1.5 bg-slate-900 hover:bg-slate-800 text-sky-300 border border-sky-500/40 rounded-lg font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all active:scale-95 shadow-xs"
                  >
                    <span>แสดงผลลัพธ์เพิ่มเติม (+{Math.min(25, results.length - displayCount)} รายการ)</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

interface SearchHistoryProps {
  history: string[];
  onSelectQuery: (query: string) => void;
  onClearHistory: () => void;
  onRemoveItem: (item: string, e: React.MouseEvent) => void;
}

const SearchHistorySection = React.memo(({ history, onSelectQuery, onClearHistory, onRemoveItem }: SearchHistoryProps) => {
  if (history.length === 0) return null;

  return (
    <div className="bg-slate-900/95 border-t border-slate-800 px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-1 mb-1.5">
        <div className="flex items-center gap-1.5 text-slate-300 font-bold text-xs">
          <History className="w-3.5 h-3.5 text-sky-400" />
          <span>ประวัติการค้นหาล่าสุด</span>
        </div>
        <button
          type="button"
          onClick={onClearHistory}
          className="text-[11px] text-slate-400 hover:text-rose-400 flex items-center gap-1 transition-colors px-1.5 py-0.5 cursor-pointer active:scale-95"
        >
          <Trash2 className="w-3 h-3" />
          <span>ล้างประวัติ</span>
        </button>
      </div>
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
        {history.map((queryItem, idx) => (
          <div
            key={idx}
            onClick={() => onSelectQuery(queryItem)}
            className="shrink-0 bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-700/80 hover:border-sky-400/60 rounded-full px-3 py-1 flex items-center gap-1.5 cursor-pointer text-xs font-medium transition-all group active:scale-95 shadow-sm"
          >
            <Search className="w-3 h-3 text-sky-400/70 group-hover:text-sky-300 shrink-0" />
            <span className="max-w-[120px] sm:max-w-[150px] truncate leading-normal">{queryItem}</span>
            <button
              type="button"
              onClick={(e) => onRemoveItem(queryItem, e)}
              className="text-slate-400 hover:text-rose-400 p-0.5 rounded-full hover:bg-slate-700 transition-colors shrink-0"
              title="ลบรายการนี้"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
});

interface SearchInputBarProps {
  onSend: (text: string, isHouseOnly?: boolean) => void;
  isAiThinking: boolean;
  isHouseFilterActive: boolean;
  onToggleHouseFilter: () => void;
  chatInputText: string;
  setChatInputText: React.Dispatch<React.SetStateAction<string>>;
  inputRef: React.RefObject<HTMLInputElement>;
}

const SearchInputBar = React.memo(({
  onSend,
  isAiThinking,
  isHouseFilterActive,
  onToggleHouseFilter,
  chatInputText,
  setChatInputText,
  inputRef
}: SearchInputBarProps) => {
  const [isListening, setIsListening] = useState(false);
  const [speechFeedback, setSpeechFeedback] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
      }
    };
  }, []);

  const handleToggleVoice = useCallback(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert('เบราว์เซอร์นี้ยังไม่รองรับระบบสั่งการด้วยเสียงโดยตรง แนะนำให้เปิดผ่าน Google Chrome หรือแตะที่ไอคอนไมค์บนแป้นพิมพ์ของโทรศัพท์มือถือครับ');
      return;
    }

    if (isListening) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      setIsListening(false);
      setSpeechFeedback(null);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.lang = 'th-TH';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        setSpeechFeedback(
          isHouseFilterActive
            ? 'กำลังฟังเสียง... พูดบ้านเลขที่หรือหมู่ได้เลย เช่น "12/3 หมู่ 1" 🎙️'
            : 'กำลังฟังเสียงพูดภาษาไทย... พูดชื่อ, บ้านเลขที่ หรือเลข CA/Meter ได้เลยครับ 🎙️'
        );
      };

      recognition.onresult = (event: any) => {
        let interimTranscript = '';
        let finalTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const item = event.results[i];
          if (item.isFinal) {
            finalTranscript += item[0].transcript;
          } else {
            interimTranscript += item[0].transcript;
          }
        }

        const spoken = (finalTranscript || interimTranscript).trim();
        if (spoken) {
          if (isHouseFilterActive && !spoken.startsWith('บ้านเลขที่')) {
            setChatInputText(`บ้านเลขที่ ${spoken}`);
          } else {
            setChatInputText(spoken);
          }
          setSpeechFeedback(`ได้ยิน: "${spoken}"`);
        }
      };

      recognition.onerror = (event: any) => {
        console.warn('Speech recognition error:', event.error);
        if (event.error === 'not-allowed') {
          setSpeechFeedback('กรุณากดอนุญาตการใช้งานไมโครโฟนในเบราว์เซอร์');
          alert('กรุณากดอนุญาต (Allow) การใช้งานไมโครโฟนในเบราว์เซอร์เพื่อใช้เสียงพูดครับ');
        } else if (event.error === 'no-speech') {
          setSpeechFeedback('ไม่พบเสียงพูด ลองกดใหม่อีกครั้งครับ');
        } else {
          setSpeechFeedback(`เกิดข้อผิดพลาด (${event.error})`);
        }
        setIsListening(false);
        setTimeout(() => setSpeechFeedback(null), 3000);
      };

      recognition.onend = () => {
        setIsListening(false);
        setTimeout(() => setSpeechFeedback(null), 2500);
      };

      recognition.start();
    } catch (err: any) {
      console.error('Error starting speech recognition:', err);
      setIsListening(false);
      setSpeechFeedback('ไม่สามารถเปิดใช้งานไมโครโฟนได้');
    }
  }, [isHouseFilterActive, isListening, setChatInputText]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      setIsListening(false);
    }
    const trimmed = chatInputText.trim();
    if (!trimmed || isAiThinking) return;
    setChatInputText(isHouseFilterActive ? 'บ้านเลขที่ ' : '');
    setSpeechFeedback(null);
    onSend(trimmed, isHouseFilterActive);
  };

  const handleQuickMoo = (mooText: string) => {
    let current = chatInputText.trim();
    if (!current.startsWith('บ้านเลขที่')) {
      current = `บ้านเลขที่ ${current}`.trim();
    }
    setChatInputText(`${current} ${mooText}`.trim());
    inputRef.current?.focus();
  };

  return (
    <div className="bg-slate-900 border-t border-slate-800 flex flex-col">
      <div className="px-2.5 pt-1.5 pb-1.5 bg-slate-950/90 border-b border-slate-800/80 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            id="btn-filter-house-moo"
            onClick={onToggleHouseFilter}
            className={`flex-1 min-h-[34px] py-1 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-200 shadow-xs active:scale-95 border ${
              isHouseFilterActive
                ? 'bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 text-slate-950 border-amber-300 font-black ring-1 ring-amber-400/40 shadow-amber-500/20'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-200 hover:text-white border-slate-700/80'
            }`}
            title={isHouseFilterActive ? 'กำลังกรอง: ค้นหาเฉพาะบ้านเลขที่/หมู่ (แตะเพื่อปิด)' : 'แตะเพื่อเปิดโหมดค้นหาเฉพาะบ้านเลขที่/หมู่'}
          >
            <div className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
              isHouseFilterActive ? 'bg-slate-950 text-amber-300' : 'bg-slate-800 text-amber-400'
            }`}>
              <Home className="w-3 h-3" />
            </div>

            <span className="truncate leading-tight">ค้นหาจากบ้านเลขที่ / หมู่</span>

            <span className={`text-[9px] px-1.5 py-0.2 rounded font-mono font-bold shrink-0 ${
              isHouseFilterActive
                ? 'bg-slate-950/80 text-amber-300 border border-amber-400/50'
                : 'bg-slate-800 text-slate-400'
            }`}>
              {isHouseFilterActive ? '✓ เปิดใช้งาน' : 'แตะเปิด'}
            </span>
          </button>

          {isHouseFilterActive && (
            <button
              type="button"
              onClick={onToggleHouseFilter}
              className="min-h-[34px] py-1 px-2 bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-300 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
              title="ปิดโหมดกรองบ้านเลขที่"
            >
              <X className="w-3 h-3" />
              <span>ปิด</span>
            </button>
          )}
        </div>

        {isHouseFilterActive && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 pt-0.5 scrollbar-none animate-fadeIn">
            <span className="text-[11px] font-bold text-amber-400 shrink-0 flex items-center gap-1 mr-0.5">
              <Filter className="w-2.5 h-2.5" /> หมู่:
            </span>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((mooNum) => (
              <button
                key={mooNum}
                type="button"
                onClick={() => handleQuickMoo(`ม.${mooNum}`)}
                className="shrink-0 bg-slate-900 hover:bg-amber-500 hover:text-slate-950 text-amber-300 border border-amber-500/30 hover:border-amber-400 px-2 py-0.5 rounded-lg text-[11px] font-bold font-mono transition-all cursor-pointer active:scale-90"
              >
                ม.{mooNum}
              </button>
            ))}
          </div>
        )}
      </div>

      {isListening && (
        <div className="bg-gradient-to-r from-rose-950 via-red-900 to-amber-950 px-2.5 py-1.5 border-b border-rose-600/40 flex items-center justify-between text-xs text-rose-200 animate-pulse">
          <div className="flex items-center gap-1.5 font-medium overflow-hidden">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
            </span>
            <span className="truncate text-xs leading-relaxed">{speechFeedback || 'กำลังฟังเสียงพูด... พูดเลข CA หรือบ้านเลขที่ได้เลย'}</span>
          </div>
          <button
            type="button"
            onClick={handleToggleVoice}
            className="text-[11px] bg-rose-800 hover:bg-rose-700 text-white font-bold px-2 py-0.5 rounded-md cursor-pointer shrink-0 ml-1.5 active:scale-95 transition-all"
          >
            หยุด
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="p-2 flex items-center gap-1.5">
        <div className="relative flex-1">
          {isHouseFilterActive && (
            <div className="absolute left-2 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none z-10 bg-amber-400/20 border border-amber-400/40 text-amber-300 text-[10px] font-bold px-1.5 py-0.5 rounded">
              <Home className="w-2.5 h-2.5 text-amber-400" />
              <span>บ้านเลขที่/หมู่</span>
            </div>
          )}

          <input
            ref={inputRef}
            type="text"
            value={chatInputText}
            onChange={(e) => setChatInputText(e.target.value)}
            placeholder={
              isHouseFilterActive
                ? 'ระบุบ้านเลขที่ เช่น 12/3 ม.1...'
                : 'พิมพ์หรือกดไมค์พูด CA, Meter, ชื่อ...'
            }
            className={`w-full bg-slate-950 text-white placeholder-slate-500 text-xs font-medium py-2 rounded-xl border focus:outline-none transition-all shadow-inner ${
              isHouseFilterActive
                ? 'pl-28 pr-7 border-amber-400/60 focus:border-amber-400 focus:ring-1 focus:ring-amber-400/30 text-amber-200'
                : 'pl-3 pr-7 border-slate-700 focus:border-sky-400'
            }`}
          />
          {chatInputText && (
            <button
              type="button"
              onClick={() => setChatInputText(isHouseFilterActive ? 'บ้านเลขที่ ' : '')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-0.5 cursor-pointer"
              title="ล้างข้อความ"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleToggleVoice}
          className={`h-9 w-9 min-h-[36px] min-w-[36px] p-2 rounded-xl font-bold transition-all cursor-pointer flex items-center justify-center shrink-0 active:scale-95 border ${
            isListening
              ? 'bg-rose-600 border-rose-400 text-white animate-pulse shadow-md shadow-rose-600/50'
              : 'bg-slate-800 hover:bg-slate-700 text-amber-300 hover:text-amber-200 border-slate-700'
          }`}
          title={isListening ? 'แตะเพื่อหยุดบันทึกเสียง' : 'แตะเพื่อพูดแทนการพิมพ์'}
        >
          {isListening ? <MicOff className="w-3.5 h-3.5 text-white" /> : <Mic className="w-3.5 h-3.5 text-amber-300" />}
        </button>

        <button
          type="submit"
          disabled={!chatInputText.trim() || isAiThinking}
          className={`h-9 w-9 min-h-[36px] min-w-[36px] p-2 rounded-xl font-bold transition-all cursor-pointer flex items-center justify-center shrink-0 active:scale-95 ${
            isHouseFilterActive
              ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-black shadow-xs shadow-amber-500/20'
              : 'bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white'
          }`}
          title="ส่งค้นหา"
        >
          {isAiThinking ? (
            <div className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
        </button>
      </form>
    </div>
  );
});

// ----------------------------------------------------------------------
// MAIN APPLICATION COMPONENT
// ----------------------------------------------------------------------
export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const saved = localStorage.getItem('pea_active_tab');
      if (saved && VALID_TABS.includes(saved)) {
        return (saved === 'recloser_work' ? 'patrol_work' : saved) as ActiveTab;
      }
    } catch {}
    return 'home';
  });

  const handleTabChange = useCallback((newTab: ActiveTab) => {
    setActiveTab(newTab);
    try {
      localStorage.setItem('pea_active_tab', newTab);
    } catch {}
  }, []);

  useEffect(() => {
    startBackgroundHeartbeat();
    return () => {
      stopBackgroundHeartbeat();
    };
  }, []);

  const [isAiThinking, setIsAiThinking] = useState(false);
  const WELCOME_MSG_TEXT =
    'ระบบค้นหาพิกัดผู้ใช้ไฟ PEA.TKT ⚡\nพิมพ์เลข CA (ขึ้นต้น 200...), เลขมิเตอร์, ชื่อ หรือบ้านเลขที่ เพื่อค้นหาพิกัด';

  const [recloserLogs, setRecloserLogs] = useState<RecloserLog[]>(() => {
    try {
      const saved = localStorage.getItem('pea_recloser_logs');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Could not load recloser logs from localStorage', e);
    }
    return [];
  });

  const [isRecloserSyncing, setIsRecloserSyncing] = useState<boolean>(false);
  const [recloserLastSync, setRecloserLastSync] = useState<Date | null>(null);
  const [recloserCloudConnected, setRecloserCloudConnected] = useState<boolean>(true);

  useEffect(() => {
    setIsRecloserSyncing(true);
    const unsubscribe = subscribeToRecloserLogs(
      (cloudLogs) => {
        setIsRecloserSyncing(false);
        setRecloserCloudConnected(true);
        setRecloserLastSync(new Date());
        setRecloserLogs(cloudLogs);
        try {
          localStorage.setItem('pea_recloser_logs', JSON.stringify(cloudLogs));
        } catch (e) {
          console.warn('Could not save recloser logs to localStorage', e);
        }
      },
      (err) => {
        console.warn('[Recloser] Real-time sync operating offline/cache:', err);
        setIsRecloserSyncing(false);
        setRecloserCloudConnected(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, []);

  const handleManualRecloserRefresh = useCallback(async () => {
    setIsRecloserSyncing(true);
    try {
      const freshLogs = await fetchRecloserLogsFromFirestore();
      setRecloserLogs(freshLogs);
      try {
        localStorage.setItem('pea_recloser_logs', JSON.stringify(freshLogs));
      } catch (e) {
        console.warn(e);
      }
      setRecloserLastSync(new Date());
      setRecloserCloudConnected(true);
    } catch (err) {
      console.warn('[Recloser] Manual refresh error:', err);
      setRecloserCloudConnected(false);
    } finally {
      setIsRecloserSyncing(false);
    }
  }, []);

  const handleSaveRecloserLog = useCallback(async (newLog: RecloserLog) => {
    setRecloserLogs((prev) => {
      const filtered = prev.filter((item) => item.id !== newLog.id);
      const updated = [newLog, ...filtered];
      try {
        localStorage.setItem('pea_recloser_logs', JSON.stringify(updated));
      } catch (err) {
        console.error(err);
      }
      return updated;
    });

    setIsRecloserSyncing(true);
    try {
      await saveRecloserLogToFirestore(newLog);
      setRecloserLastSync(new Date());
      setRecloserCloudConnected(true);
    } catch (err) {
      console.error('[Recloser] Error saving to Cloud Firestore:', err);
      setRecloserCloudConnected(false);
      throw err;
    } finally {
      setIsRecloserSyncing(false);
    }
  }, []);

  const handleDeleteRecloserLog = useCallback(async (id: string) => {
    setRecloserLogs((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      try {
        localStorage.setItem('pea_recloser_logs', JSON.stringify(updated));
      } catch (err) {
        console.error(err);
      }
      return updated;
    });

    setIsRecloserSyncing(true);
    try {
      await deleteRecloserLogFromFirestore(id);
      setRecloserLastSync(new Date());
      setRecloserCloudConnected(true);
    } catch (err) {
      console.error('[Recloser] Error deleting from Cloud Firestore:', err);
      setRecloserCloudConnected(false);
      throw err;
    } finally {
      setIsRecloserSyncing(false);
    }
  }, []);

  const handleDeleteBatchRecloserLogs = useCallback(async (ids: string[]) => {
    if (!ids || ids.length === 0) return;
    const idSet = new Set(ids);
    setRecloserLogs((prev) => {
      const updated = prev.filter((item) => !idSet.has(item.id));
      try {
        localStorage.setItem('pea_recloser_logs', JSON.stringify(updated));
      } catch (err) {
        console.error(err);
      }
      return updated;
    });

    setIsRecloserSyncing(true);
    try {
      await deleteBatchRecloserLogsFromFirestore(ids);
      setRecloserLastSync(new Date());
      setRecloserCloudConnected(true);
    } catch (err) {
      console.error('[Recloser] Error batch deleting from Cloud Firestore:', err);
      setRecloserCloudConnected(false);
      throw err;
    } finally {
      setIsRecloserSyncing(false);
    }
  }, []);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem('pea_search_chat_messages');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [
      {
        id: 'welcome-msg',
        sender: 'ai',
        text: WELCOME_MSG_TEXT,
        timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      }
    ];
  });

  useEffect(() => {
    try {
      if (chatMessages && chatMessages.length > 0) {
        sessionStorage.setItem('pea_search_chat_messages', JSON.stringify(chatMessages));
      }
    } catch {}
  }, [chatMessages]);

  // Clean up any legacy Google Sheets cache from localStorage
  const [allRecords, setAllRecords] = useState<PeaRecord[]>([]);
  const allRecordsCountRef = useRef<number>(0);
  allRecordsCountRef.current = allRecords.length;

  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<'live' | 'cached' | 'error'>('live');
  const [lastSyncFullDate, setLastSyncFullDate] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  const [showSplash, setShowSplash] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('pea_splash_completed');
    } catch {
      return false;
    }
  });

  const [isHouseFilterActive, setIsHouseFilterActive] = useState<boolean>(false);
  const [chatInputText, setChatInputText] = useState<string>('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const handleToggleHouseFilter = useCallback(() => {
    setIsHouseFilterActive((prev) => {
      const nextState = !prev;
      if (nextState) {
        setChatInputText((curr) => {
          const trimmed = curr.trim();
          if (!trimmed) return 'บ้านเลขที่ ';
          if (!trimmed.startsWith('บ้านเลขที่')) return `บ้านเลขที่ ${trimmed}`;
          return curr;
        });
        setTimeout(() => {
          if (searchInputRef.current) {
            searchInputRef.current.focus();
            const len = searchInputRef.current.value.length;
            searchInputRef.current.setSelectionRange(len, len);
          }
        }, 50);
      } else {
        setChatInputText((curr) => {
          if (curr.trim() === 'บ้านเลขที่') return '';
          return curr;
        });
      }
      return nextState;
    });
  }, []);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pea_theme') === 'dark';
    } catch {
      return true;
    }
  });

  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('pea_search_history');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const addToSearchHistory = useCallback((query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearchHistory((prev) => {
      const filtered = prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase());
      const updated = [trimmed, ...filtered].slice(0, 10);
      try {
        localStorage.setItem('pea_search_history', JSON.stringify(updated));
      } catch (err) {
        console.error(err);
      }
      return updated;
    });
  }, []);

  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    try {
      localStorage.removeItem('pea_search_history');
    } catch (err) {
      console.error(err);
    }
  }, []);

  const removeSearchHistoryItem = useCallback((itemToRemove: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSearchHistory((prev) => {
      const updated = prev.filter((item) => item !== itemToRemove);
      try {
        localStorage.setItem('pea_search_history', JSON.stringify(updated));
      } catch (err) {
        console.error(err);
      }
      return updated;
    });
  }, []);

  const chatContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      try {
        localStorage.setItem('pea_theme', 'dark');
      } catch {}
    } else {
      document.documentElement.classList.remove('dark');
      try {
        localStorage.setItem('pea_theme', 'light');
      } catch {}
    }
  }, [isDarkMode]);

  const toggleTheme = useCallback(() => setIsDarkMode((prev) => !prev), []);

  // Single-pass pre-indexed records using pre-detected CSV column schema
  const indexedRecords = useMemo<IndexedRecord[]>(() => {
    if (allRecords.length === 0) return [];

    const schema = detectCsvSchema(allRecords);
    const out: IndexedRecord[] = new Array(allRecords.length);

    for (let i = 0; i < allRecords.length; i++) {
      const row = allRecords[i];

      // 1. Coordinates
      let lat: string | null = null;
      let lon: string | null = null;
      for (let k = 0; k < schema.latKeys.length; k++) {
        const v = row[schema.latKeys[k]]?.toString().trim();
        if (v && !isNaN(parseFloat(v))) lat = v;
      }
      for (let k = 0; k < schema.lonKeys.length; k++) {
        const v = row[schema.lonKeys[k]]?.toString().trim();
        if (v && !isNaN(parseFloat(v))) lon = v;
      }
      if (!lat) {
        for (let k = 0; k < schema.fallbackLatKeys.length; k++) {
          const v = row[schema.fallbackLatKeys[k]]?.toString().trim();
          if (v && !isNaN(parseFloat(v))) {
            lat = v;
            break;
          }
        }
      }
      if (!lon) {
        for (let k = 0; k < schema.fallbackLonKeys.length; k++) {
          const v = row[schema.fallbackLonKeys[k]]?.toString().trim();
          if (v && !isNaN(parseFloat(v))) {
            lon = v;
            break;
          }
        }
      }

      // 2. Compact display fields
      let ca = '';
      for (let k = 0; k < schema.caKeys.length; k++) {
        const v = row[schema.caKeys[k]]?.toString().trim();
        if (v) {
          ca = v;
          break;
        }
      }

      let meter = '';
      for (let k = 0; k < schema.meterKeys.length; k++) {
        const v = row[schema.meterKeys[k]]?.toString().trim();
        if (v) {
          meter = v;
          break;
        }
      }

      let phone = '';
      for (let k = 0; k < schema.phoneKeys.length; k++) {
        const v = row[schema.phoneKeys[k]]?.toString().trim();
        if (v) {
          phone = v;
          break;
        }
      }

      let route = '';
      for (let k = 0; k < schema.routeKeys.length; k++) {
        const v = row[schema.routeKeys[k]]?.toString().trim();
        if (v) {
          route = v;
          break;
        }
      }

      let fullName = '';
      for (let k = 0; k < schema.fullNameKeys.length; k++) {
        const v = row[schema.fullNameKeys[k]]?.toString().trim();
        if (v) fullName = v;
      }
      let prefix = '';
      if (!fullName) {
        for (let k = 0; k < schema.prefixKeys.length; k++) {
          const v = row[schema.prefixKeys[k]]?.toString().trim();
          if (v) prefix = v;
        }
      }
      let firstName = '';
      if (!fullName) {
        for (let k = 0; k < schema.firstNameKeys.length; k++) {
          const v = row[schema.firstNameKeys[k]]?.toString().trim();
          if (v) firstName = v;
        }
      }
      let lastName = '';
      if (!fullName) {
        for (let k = 0; k < schema.lastNameKeys.length; k++) {
          const v = row[schema.lastNameKeys[k]]?.toString().trim();
          if (v) lastName = v;
        }
      }
      if (!fullName && (firstName || lastName)) {
        const prefixWithName = prefix
          ? `${prefix}${prefix.endsWith('.') ? ' ' : ''}${firstName}`
          : firstName;
        fullName = lastName ? `${prefixWithName} ${lastName}`.trim() : prefixWithName.trim();
      }
      if (!fullName) {
        for (let k = 0; k < schema.titleKeys.length; k++) {
          const v = row[schema.titleKeys[k]]?.toString().trim();
          if (v) {
            fullName = v;
            break;
          }
        }
      }
      if (!fullName) {
        fullName = meter ? `มิเตอร์ PEA ${meter}` : 'ข้อมูลผู้ใช้ไฟฟ้า PEA';
      }

      let address = '';
      if (schema.structuredAddressKeys.length > 0) {
        const sParts: string[] = [];
        for (let k = 0; k < schema.structuredAddressKeys.length; k++) {
          const v = row[schema.structuredAddressKeys[k]]?.toString().trim();
          if (v) sParts.push(v);
        }
        address = sParts.join(' ');
      } else {
        const addressParts: string[] = [];
        for (let k = 0; k < schema.addressKeys.length; k++) {
          const v = row[schema.addressKeys[k]]?.toString().trim();
          if (v && !addressParts.includes(v)) addressParts.push(v);
        }
        if (addressParts.length === 1) {
          address = addressParts[0];
        } else if (addressParts.length > 1) {
          const cleanedParts = addressParts.filter(
            (part) => !addressParts.some((other) => other !== part && other.length > part.length && other.includes(part))
          );
          address = cleanedParts.join(' ');
        }
        if (address && /จ\.|จังหวัด|อ\.|อำเภอ/.test(address)) {
          address = address.replace(/(จ\.[^\s\d]+|จังหวัด[^\s\d]+)(\s+[\d/.\-\w]+)+$/, '$1');
        }
      }

      const compactFields: CompactFields = { fullName, address, ca, meter, phone, route };

      // 3. Search Index Strings
      let rowMeterStr = '';
      for (let k = 0; k < schema.meterSearchKeys.length; k++) {
        const v = row[schema.meterSearchKeys[k]]?.toString().trim();
        if (v) rowMeterStr += ` ${v}`;
      }
      if (meter) rowMeterStr += ` ${meter}`;

      let rowCaStr = '';
      for (let k = 0; k < schema.caSearchKeys.length; k++) {
        const v = row[schema.caSearchKeys[k]]?.toString().trim();
        if (v) rowCaStr += ` ${v}`;
      }
      if (ca) rowCaStr += ` ${ca}`;

      let rowNameAddrStr = '';
      for (let k = 0; k < schema.otherNameAddrKeys.length; k++) {
        const v = row[schema.otherNameAddrKeys[k]]?.toString().trim();
        if (v) rowNameAddrStr += ` ${v}`;
      }

      let rawSearchStr = '';
      for (let k = 0; k < schema.allKeys.length; k++) {
        const v = row[schema.allKeys[k]]?.toString().trim();
        if (v) rawSearchStr += (rawSearchStr ? ' ' : '') + v.toLowerCase();
      }

      const rowNameAddrNorm = normalizeThaiAddress(rowNameAddrStr);
      const rowAddressNorm = normalizeThaiAddress(address || rowNameAddrStr);
      const rawAddrNorm = normalizeThaiAddress(address || rowNameAddrNorm || row['ที่อยู่'] || rawSearchStr);
      const fullNameLower = fullName.toLowerCase().trim();
      const cleanFullName = stripThaiNamePrefix(fullNameLower);
      const nameTokens = cleanFullName.split(/\s+/).filter(Boolean);
      const nameTokenSkels = nameTokens.map(getThaiPhoneticSkeleton);
      const addrTokens = rowAddressNorm.split(/\s+/).filter(Boolean);

      out[i] = {
        record: row,
        rowMeterLower: rowMeterStr.toLowerCase(),
        rowCaLower: rowCaStr.toLowerCase(),
        rowNameAddrNorm,
        rowAddressNorm,
        rowAddressSkel: getThaiPhoneticSkeleton(rowAddressNorm),
        rawAddrNorm,
        rawSearchStr,
        pureMeterDigits: rowMeterStr.replace(/[^0-9a-zA-Z]/g, '').toLowerCase(),
        pureCaDigits: rowCaStr.replace(/[^0-9a-zA-Z]/g, '').toLowerCase(),
        fullNameSkel: getThaiPhoneticSkeleton(fullNameLower),
        rowNameAddrSkel: getThaiPhoneticSkeleton(rowNameAddrNorm),
        cleanFullName,
        fullNameLower,
        nameTokens,
        nameTokenSkels,
        addrTokens,
        lat,
        lon,
        compactFields
      };
    }

    return out;
  }, [allRecords]);

  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [chatMessages.length, isAiThinking]);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const fetchDatabase = useCallback(async (forceRefresh = false): Promise<PeaRecord[]> => {
    try {
      // Remove legacy Google Sheets cache keys so old dataset never persists
      try {
        localStorage.removeItem('pea_records_cache');
        localStorage.removeItem('pea_records_csv_sig');
        localStorage.removeItem('pea_records_cache_time');
        localStorage.removeItem('pea_records_cache_fulldate');
      } catch {}

      const response = await fetch(CSV_URL, { cache: forceRefresh ? 'reload' : 'default' });
      if (!response.ok) throw new Error(`HTTP Error ${response.status}`);
      const csvText = await response.text();

      const nowShort = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
      const nowFull = new Date().toLocaleDateString('th-TH', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });

      return new Promise<PeaRecord[]>((resolve, reject) => {
        Papa.parse(csvText, {
          header: true,
          skipEmptyLines: true,
          complete: (results) => {
            const data = (results.data as PeaRecord[]).filter(
              (r) => r && Object.values(r).some((v) => v && String(v).trim() !== '')
            );

            if (data && data.length > 0) {
              setAllRecords(data);
              setLastUpdated(nowShort);
              setLastSyncFullDate(nowFull);
              setSyncStatus('live');
              resolve(data);
            } else {
              reject(new Error('ข้อมูล CSV ว่างเปล่า'));
            }
          },
          error: () => reject(new Error('อ่านไฟล์ CSV ล้มเหลว'))
        });
      });
    } catch (err: any) {
      if (allRecordsCountRef.current > 0) {
        setSyncStatus('cached');
        return [];
      }
      setSyncStatus('error');
      throw err;
    }
  }, []);

  const handleForceSync = useCallback(async () => {
    setIsSyncing(true);
    setLoading(true);
    try {
      await fetchDatabase(true);
    } catch {
    } finally {
      setIsSyncing(false);
      setLoading(false);
    }
  }, [fetchDatabase]);

  // Initial load from local CSV dataset
  useEffect(() => {
    setLoading(true);
    fetchDatabase(false)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [fetchDatabase]);

  // Fast Smart Filtering Engine with precomputed skeletons & compiled house matchers
  const smartFilterRecords = useCallback(
    (
      queryText: string,
      isHouseOnlyFilter = false
    ): { matched: IndexedRecord[]; summaryLabel: string; detectedType: string } => {
      const raw = queryText.trim().toLowerCase();
      if (!raw) {
        return { matched: [], summaryLabel: '', detectedType: 'text' };
      }

      const pureDigits = raw.replace(/[^0-9a-zA-Z]/g, '');
      const hasThaiChars = /[ก-ฮ]/.test(raw);
      const hasSlash = raw.includes('/');
      const isSingleTokenNoSlash = !raw.includes(' ') && !hasSlash;
      const canMatchMeter =
        !hasThaiChars &&
        isSingleTokenNoSlash &&
        ((pureDigits.length >= 4 && /\d{3,}/.test(pureDigits)) || raw.startsWith('*'));

      const strippedQuery = stripThaiNamePrefix(raw);
      const qTerms = strippedQuery.split(/\s+/).filter(Boolean);
      const rawTerms = raw.split(/\s+/).filter(Boolean);
      const activeTerms = qTerms.length > 0 ? qTerms : rawTerms;
      const activeTermSkels = activeTerms.map(getThaiPhoneticSkeleton);

      const isHouseOnlyMode =
        isHouseOnlyFilter ||
        raw.startsWith('บ้านเลขที่') ||
        raw.startsWith('บ้าน') ||
        raw.startsWith('ที่อยู่') ||
        raw.startsWith('หมู่ที่') ||
        raw.startsWith('หมู่') ||
        raw.startsWith('ม.');

      let detectedType = 'text';
      if (isHouseOnlyMode) {
        detectedType = 'house_only';
      } else if (pureDigits.startsWith('200') || (pureDigits.length >= 10 && /^\d+$/.test(pureDigits))) {
        detectedType = 'ca';
      } else if (canMatchMeter) {
        detectedType = 'meter';
      } else if (hasSlash || /\d+/.test(raw)) {
        detectedType = 'address';
      } else {
        detectedType = 'name';
      }

      const matched: IndexedRecord[] = [];

      if (isHouseOnlyMode) {
        const matcher = compileHouseMatcher(parseHouseAddressQuery(raw));
        for (let i = 0; i < indexedRecords.length; i++) {
          const item = indexedRecords[i];
          if (isExactHouseMatchFast(item, matcher)) {
            matched.push({ ...item, matchScore: 100 });
          }
        }
      } else {
        const houseMatcher =
          detectedType === 'address' || hasSlash ? compileHouseMatcher(parseHouseAddressQuery(raw)) : null;
        const canMatchCa =
          !hasThaiChars &&
          isSingleTokenNoSlash &&
          pureDigits.length >= 4 &&
          (pureDigits.startsWith('200') || pureDigits.length >= 10 || /^\d+$/.test(pureDigits));
        const rawSkel = getThaiPhoneticSkeleton(raw);
        const rawFirstChar = raw.charAt(0);
        const isSingleLongTerm = activeTerms.length === 1 && activeTerms[0].length >= 3;

        for (let i = 0; i < indexedRecords.length; i++) {
          const item = indexedRecords[i];
          let score = 0;

          // A. Check PEA Meter Match (supports numeric, *0009829, Z10227785, C576014, etc.)
          if (
            canMatchMeter &&
            (item.rowMeterLower.includes(raw) ||
              (pureDigits && item.pureMeterDigits.includes(pureDigits)) ||
              (item.compactFields.meter && item.compactFields.meter.toLowerCase().includes(raw)))
          ) {
            score = 100;
          }

          // B. Check CA Match
          if (
            score < 100 &&
            canMatchCa &&
            (item.rowCaLower.includes(raw) ||
              (pureDigits && item.pureCaDigits.includes(pureDigits)) ||
              (item.compactFields.ca && item.compactFields.ca.toLowerCase().includes(raw)))
          ) {
            score = 100;
          }

          // C. Check Exact House Match if address-like query
          if (score < 100 && houseMatcher && houseMatcher.parsed.hasAnyCriteria) {
            if (isExactHouseMatchFast(item, houseMatcher)) {
              score = 100;
            }
          }

          // D. Precision Name / Multi-Token Match
          if (score < 100) {
            const { nameTokens, nameTokenSkels, cleanFullName, fullNameLower, addrTokens, rowAddressNorm } = item;

            if (fullNameLower.includes(raw) || (strippedQuery && cleanFullName.includes(strippedQuery))) {
              score = 110;
            } else if (activeTerms.length > 1) {
              let allTermsMatched = true;
              let totalTermScore = 0;
              let nameMatchesCount = 0;

              for (let tIdx = 0; tIdx < activeTerms.length; tIdx++) {
                const tNorm = activeTerms[tIdx];
                const tLen = tNorm.length;
                const tSkel = activeTermSkels[tIdx];

                let termMatched = false;
                let termScore = 0;
                let inName = false;

                if (nameTokens.includes(tNorm)) {
                  termMatched = true;
                  termScore = 100;
                  inName = true;
                } else if (tLen >= 2 && nameTokens.some((nt) => nt.startsWith(tNorm))) {
                  termMatched = true;
                  termScore = 98;
                  inName = true;
                } else if (tLen >= 3 && cleanFullName.includes(tNorm)) {
                  termMatched = true;
                  termScore = 96;
                  inName = true;
                } else if (tLen >= 3 && tSkel.length >= 3) {
                  for (let nIdx = 0; nIdx < nameTokenSkels.length; nIdx++) {
                    const ntSkel = nameTokenSkels[nIdx];
                    if (ntSkel === tSkel || (ntSkel.length >= 4 && ntSkel.startsWith(tSkel))) {
                      termMatched = true;
                      termScore = 95;
                      inName = true;
                      break;
                    }
                  }
                }

                if (!termMatched) {
                  if (tLen <= 2) {
                    const validAddr = addrTokens.some((at) => {
                      if (at === 'ถนน' || at === 'ถ.' || at.startsWith('ถนน') || at.startsWith('ถ.')) {
                        return false;
                      }
                      return at === tNorm || at.startsWith(tNorm);
                    });
                    if (validAddr) {
                      termMatched = true;
                      termScore = 90;
                    }
                  } else if (addrTokens.some((at) => at === tNorm || at.includes(tNorm))) {
                    termMatched = true;
                    termScore = 92;
                  } else if (rowAddressNorm.includes(tNorm)) {
                    termMatched = true;
                    termScore = 90;
                  }
                }

                if (!termMatched) {
                  allTermsMatched = false;
                  break;
                }

                totalTermScore += termScore;
                if (inName) nameMatchesCount++;
              }

              if (allTermsMatched) {
                const avg = totalTermScore / activeTerms.length;
                if (nameMatchesCount === activeTerms.length) {
                  score = Math.round(avg + 10);
                } else if (nameMatchesCount > 0) {
                  score = Math.round(avg);
                } else {
                  score = Math.round(avg - 5);
                }
              }
            } else if (activeTerms.length === 1) {
              const singleTerm = activeTerms[0];
              const tLen = singleTerm.length;
              const tSkel = activeTermSkels[0];

              if (nameTokens.includes(singleTerm)) {
                score = 100;
              } else if (tLen >= 2 && nameTokens.some((nt) => nt.startsWith(singleTerm))) {
                score = 98;
              } else if (tLen >= 3 && cleanFullName.includes(singleTerm)) {
                score = 97;
              } else if (tLen >= 3 && tSkel.length >= 3) {
                for (let nIdx = 0; nIdx < nameTokenSkels.length; nIdx++) {
                  const ntSkel = nameTokenSkels[nIdx];
                  if (ntSkel === tSkel || (ntSkel.length >= 4 && ntSkel.startsWith(tSkel))) {
                    score = 95;
                    break;
                  }
                }
              }
              if (
                score < 92 &&
                tLen >= 3 &&
                (addrTokens.some((at) => at === singleTerm || at.includes(singleTerm)) ||
                  rowAddressNorm.includes(singleTerm))
              ) {
                score = 92;
              }
            }
          }

          // E. Fallback: Thai phonetic similarity on name ONLY for single-word queries of length >= 3
          if (score < 95 && isSingleLongTerm) {
            const thaiScore = calculateThaiSimilarity(
              raw,
              rawSkel,
              rawFirstChar,
              activeTerms,
              activeTermSkels,
              item
            );
            if (thaiScore >= 95) {
              score = thaiScore;
            }
          }

          if (score >= 95) {
            matched.push({ ...item, matchScore: score });
          }
        }
      }

      matched.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));

      let summaryLabel = '';
      if (detectedType === 'house_only') {
        summaryLabel = `บ้านเลขที่: ${raw}`;
      } else if (detectedType === 'ca') {
        summaryLabel = `เลข CA: ${pureDigits}`;
      } else if (detectedType === 'meter') {
        summaryLabel = `มิเตอร์: ${pureDigits}`;
      } else if (detectedType === 'address') {
        summaryLabel = `ที่อยู่: ${raw}`;
      } else {
        summaryLabel = `ค้นหา: ${raw}`;
      }

      return { matched, summaryLabel, detectedType };
    },
    [indexedRecords]
  );

  const handleSendChatMessage = useCallback(
    (textToSend: string, isHouseOnlyFilter = isHouseFilterActive) => {
      const query = textToSend.trim();
      if (!query || isAiThinking) return;

      addToSearchHistory(query);

      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        sender: 'user',
        text: query,
        timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      };

      setIsAiThinking(true);
      setChatMessages((prev) => [...prev, userMsg]);

      requestAnimationFrame(() => {
        const { matched: matchedResults, summaryLabel, detectedType } = smartFilterRecords(
          query,
          isHouseOnlyFilter
        );

        const topMatch = matchedResults[0];
        let replyText = '';
        if (matchedResults.length > 0) {
          replyText =
            detectedType === 'house_only'
              ? `พบข้อมูลบ้านเลขที่ ${matchedResults.length} รายการ`
              : `พบข้อมูลผู้ใช้ไฟ ${matchedResults.length} รายการ`;
          if (topMatch && topMatch.matchScore && topMatch.matchScore < 100 && topMatch.matchScore >= 95) {
            replyText += ` (ความแม่นยำ ~${topMatch.matchScore}%)`;
          }
        } else if (detectedType === 'house_only') {
          replyText = `ไม่พบข้อมูลบ้านเลขที่ "${query}"`;
        } else if (detectedType === 'ca') {
          replyText = `ไม่พบข้อมูลเลข CA "${query}"`;
        } else if (detectedType === 'meter') {
          replyText = `ไม่พบข้อมูลเลขมิเตอร์ "${query}"`;
        } else {
          replyText = `ไม่พบข้อมูลที่ตรงกับ "${query}"`;
        }

        const aiMsg: ChatMessage = {
          id: (Date.now() + 1).toString(),
          sender: 'ai',
          text: replyText,
          timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
          results: matchedResults,
          extractedSummary: summaryLabel
        };

        setChatMessages((prev) => [...prev, aiMsg]);
        setIsAiThinking(false);
      });
    },
    [addToSearchHistory, isAiThinking, isHouseFilterActive, smartFilterRecords]
  );

  const clearChatHistory = useCallback(() => {
    try {
      sessionStorage.removeItem('pea_search_chat_messages');
    } catch {}
    setChatMessages([
      {
        id: 'welcome-msg',
        sender: 'ai',
        text: WELCOME_MSG_TEXT,
        timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      }
    ]);
  }, [WELCOME_MSG_TEXT]);

  const [shareModalItem, setShareModalItem] = useState<{
    fields: CompactFields;
    lat: string | null;
    lon: string | null;
  } | null>(null);

  const handleOpenMap = useCallback((lat: string, lon: string) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  const handleShare = useCallback((fields: CompactFields, lat: string | null, lon: string | null) => {
    setShareModalItem({ fields, lat, lon });
  }, []);

  const handleShowSplash = useCallback(() => setShowSplash(true), []);

  return (
    <>
      {showSplash && <SplashScreen onComplete={() => setShowSplash(false)} />}
      <ShareModal item={shareModalItem} onClose={() => setShareModalItem(null)} />
      <div
        className={`w-full bg-[#0B0F19] dark:bg-[#070A12] text-slate-100 font-sans flex flex-col items-center select-none transition-colors duration-300 ${
          activeTab === 'search'
            ? 'h-[100dvh] max-h-[100dvh] overflow-hidden p-2 pb-[66px]'
            : 'min-h-screen p-2 sm:p-4 pb-28 justify-between'
        }`}
      >
        {activeTab === 'home' && (
          <>
            <HeaderSection
              loading={loading}
              isSyncing={isSyncing}
              isDarkMode={isDarkMode}
              activeTab={activeTab}
              onTabChange={handleTabChange}
              onForceSync={handleForceSync}
              onClearChat={clearChatHistory}
              onShowSplash={handleShowSplash}
              onToggleTheme={toggleTheme}
            />

            <SyncStatusBar
              lastSyncFullDate={lastSyncFullDate}
              lastUpdated={lastUpdated}
              syncStatus={syncStatus}
              isOffline={isOffline}
            />

            <HomeTab
              totalRecordsCount={allRecords.length}
              recloserLogs={recloserLogs}
              isOffline={isOffline}
              lastSyncFullDate={lastSyncFullDate}
              onNavigateTab={handleTabChange}
            />
          </>
        )}

        {activeTab === 'search' && (
          <main className="w-full max-w-md mx-auto flex-1 min-h-0 bg-slate-900/90 dark:bg-slate-950/90 border border-slate-800 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-xl flex flex-col overflow-hidden relative">
            <div
              ref={chatContainerRef}
              className="flex-1 min-h-0 p-1.5 sm:p-2.5 overflow-y-auto overflow-x-hidden space-y-2 scroll-smooth w-full max-w-full"
            >
              <PeaBot3DMascot isThinking={isAiThinking} onClearChat={clearChatHistory} />

              {chatMessages.map((msg) => (
                <ChatMessageBubble
                  key={msg.id}
                  msg={msg}
                  onOpenMap={handleOpenMap}
                  onShare={handleShare}
                />
              ))}

              {isAiThinking && (
                <div className="flex items-center gap-2.5 text-xs font-bold text-amber-300 animate-pulse p-2 bg-slate-900/90 rounded-2xl border border-amber-500/40 w-fit shadow-md">
                  <div className="w-6 h-6 rounded-lg overflow-hidden shrink-0 border border-amber-400 animate-bounce">
                    <img src={peaBotMascotImg} alt="PEA Bot 3D" className="w-full h-full object-cover" />
                  </div>
                  <span className="flex items-center gap-1">
                    <span>กำลังค้นหาพิกัด...</span>
                    <span className="text-yellow-400 animate-spin">⚡</span>
                  </span>
                </div>
              )}
            </div>

            <SearchHistorySection
              history={searchHistory}
              onSelectQuery={handleSendChatMessage}
              onClearHistory={clearSearchHistory}
              onRemoveItem={removeSearchHistoryItem}
            />

            <SearchInputBar
              onSend={handleSendChatMessage}
              isAiThinking={isAiThinking}
              isHouseFilterActive={isHouseFilterActive}
              onToggleHouseFilter={handleToggleHouseFilter}
              chatInputText={chatInputText}
              setChatInputText={setChatInputText}
              inputRef={searchInputRef}
            />
          </main>
        )}

        {activeTab === 'service_request' && (
          <ServiceRequestTab
            totalRecordsCount={indexedRecords.length}
            isDatabaseLoading={loading}
            onSearchRecords={smartFilterRecords}
          />
        )}

        {activeTab === 'patrol_work' && <RecloserWorkTab />}

        {activeTab === 'recloser' && (
          <RecloserTab
            recloserLogs={recloserLogs}
            onSaveLog={handleSaveRecloserLog}
            onDeleteLog={handleDeleteRecloserLog}
            onDeleteBatchLogs={handleDeleteBatchRecloserLogs}
            isSyncing={isRecloserSyncing}
            lastSyncTime={recloserLastSync}
            cloudConnected={recloserCloudConnected}
            onRefresh={handleManualRecloserRefresh}
          />
        )}

        {activeTab !== 'search' && (
          <footer className="text-[10px] font-bold text-slate-500 text-center py-1 mb-2">
            PEA Smart Field Operations • การไฟฟ้าส่วนภูมิภาค สาขาอำเภอ ท่าคันโท
          </footer>
        )}

        <BottomNavBar
          activeTab={activeTab}
          onTabChange={handleTabChange}
          recloserCount={recloserLogs.length}
        />
      </div>
    </>
  );
}
