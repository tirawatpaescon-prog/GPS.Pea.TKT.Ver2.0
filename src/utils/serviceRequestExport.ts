import { ServiceRequestFormData } from '../types';

export const escapeHtml = (value: string): string => {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const isValidCoordinate = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const num = Number(trimmed);
  return Number.isFinite(num) && Math.abs(num) <= 180;
};

export const buildGoogleMapsUrl = (lat?: string, lon?: string): string => {
  const cleanLat = (lat || '').trim();
  const cleanLon = (lon || '').trim();
  if (!isValidCoordinate(cleanLat) || !isValidCoordinate(cleanLon)) return '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${cleanLat},${cleanLon}`)}`;
};

export const formatThaiDateFromIso = (isoDate: string): string => {
  if (!isoDate) return '-';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
};

export const formatThaiDateTimeStamp = (date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const buddhistYear = date.getFullYear() + 543;
  return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${buddhistYear}_${pad(date.getHours())}${pad(date.getMinutes())}`;
};

export const formatThaiModifiedTime = (isoString?: string): string => {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const readFileAsDataUrl = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('อ่านไฟล์รูปภาพไม่สำเร็จ'));
    reader.readAsDataURL(file);
  });
};

export async function compressImageToDataUrl(
  file: File,
  maxDim = 1000,
  quality = 0.78
): Promise<string> {
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('โหลดรูปภาพไม่สำเร็จ'));
        el.src = objectUrl;
      });

      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return await readFileAsDataUrl(file);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', quality);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return await readFileAsDataUrl(file);
  }
}

export interface EmbeddedPhoto {
  name: string;
  dataUrl: string;
}

export function buildServiceRequestHtml(
  data: ServiceRequestFormData,
  embeddedPhotos: EmbeddedPhoto[],
  options?: { forWord?: boolean }
): string {
  const fullName = escapeHtml(data.fullName.trim() || '-');
  const phone = escapeHtml(data.phone.trim() || '-');
  const requestDateText = escapeHtml(formatThaiDateFromIso(data.requestDate));
  const exportedTimeText = escapeHtml(
    new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  );
  const nearbyPeaMeter = escapeHtml(data.nearbyPeaMeter.trim() || '-');
  const nearbyCa = escapeHtml(data.nearbyCa.trim() || '-');
  const nearbyName = escapeHtml(data.nearbyName.trim() || '-');
  const nearbyAddress = escapeHtml(data.nearbyAddress.trim() || '-');
  const nearbyRoute = escapeHtml(data.nearbyRoute.trim() || '-');
  const lat = data.latitude.trim();
  const lon = data.longitude.trim();
  const coordText = lat && lon ? escapeHtml(`${lat}, ${lon}`) : '-';
  const mapsUrl = buildGoogleMapsUrl(lat, lon);
  const notes = data.notes.trim() ? escapeHtml(data.notes.trim()).replace(/\n/g, '<br />') : '-';

  const photoRowsHtml = (() => {
    if (embeddedPhotos.length === 0) {
      return `<tr><td colspan="2" style="padding:14px;text-align:center;color:#64748b;border:1px solid #cbd5e1;">ไม่มีรูปภาพแนบ</td></tr>`;
    }
    const rows: string[] = [];
    for (let i = 0; i < embeddedPhotos.length; i += 2) {
      const left = embeddedPhotos[i];
      const right = embeddedPhotos[i + 1];
      const renderCell = (photo: EmbeddedPhoto | undefined, idx: number) => {
        if (!photo) return `<td style="width:50%;border:1px solid #e2e8f0;padding:8px;vertical-align:top;"></td>`;
        const safeSrc = photo.dataUrl.startsWith('data:image/') ? photo.dataUrl : '';
        return `<td style="width:50%;border:1px solid #cbd5e1;padding:8px;text-align:center;vertical-align:top;background:#f8fafc;">
          ${safeSrc ? `<img src="${safeSrc}" alt="รูปที่ ${idx}" style="max-width:100%;max-height:220px;width:auto;height:auto;border:1px solid #cbd5e1;border-radius:4px;" />` : ''}
          <div style="font-size:11pt;color:#334155;margin-top:6px;font-weight:bold;">รูปที่ ${idx}</div>
        </td>`;
      };
      rows.push(`<tr>${renderCell(left, i + 1)}${renderCell(right, i + 2)}</tr>`);
    }
    return rows.join('\n');
  })();

  const htmlOpen = options?.forWord
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" lang="th">`
    : `<html lang="th">`;

  return `<!DOCTYPE html>
${htmlOpen}
<head>
  <meta charset="UTF-8" />
  <title>คำร้องขอใช้ไฟ - ${fullName}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 14mm 16mm 14mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      font-family: 'Sarabun', 'TH SarabunPSK', 'Prompt', 'Tahoma', sans-serif;
      font-size: 13.5pt;
      line-height: 1.5;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 18px;
    }
    .doc-wrap { max-width: 760px; margin: 0 auto; }
    .header-table { width: 100%; border-collapse: collapse; border-bottom: 3px solid #6d28d9; margin-bottom: 14px; }
    .header-table td { padding: 6px 4px 10px 4px; vertical-align: middle; }
    .badge {
      display: inline-block;
      background: #6d28d9;
      color: #ffffff;
      font-weight: bold;
      font-size: 15pt;
      padding: 6px 14px;
      border-radius: 6px;
      letter-spacing: 1px;
    }
    .section-title {
      background: #f3e8ff;
      color: #4c1d95;
      font-weight: bold;
      font-size: 13.5pt;
      padding: 6px 10px;
      border-left: 4px solid #6d28d9;
      margin: 14px 0 6px 0;
    }
    .info-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    .info-table th, .info-table td {
      border: 1px solid #cbd5e1;
      padding: 7px 10px;
      text-align: left;
      vertical-align: top;
      font-size: 12.5pt;
    }
    .info-table th { width: 32%; background: #f8fafc; color: #334155; font-weight: bold; }
    .photo-table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    .sig-table { width: 100%; border-collapse: collapse; margin-top: 28px; }
    .sig-table td { width: 50%; text-align: center; padding: 10px 14px; font-size: 12pt; color: #334155; }
    .map-link { color: #0369a1; word-break: break-all; }
    .footer { margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 6px; font-size: 10pt; color: #64748b; text-align: right; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="doc-wrap">
    <table class="header-table">
      <tr>
        <td style="width:92px;"><span class="badge">PEA</span></td>
        <td>
          <div style="font-size:17pt;font-weight:bold;color:#1e1b4b;line-height:1.25;">แบบฟอร์มคำร้องขอใช้ไฟฟ้า</div>
          <div style="font-size:11.5pt;color:#475569;">การไฟฟ้าส่วนภูมิภาค สาขาอำเภอท่าคันโท (PEA.TKT)</div>
        </td>
        <td style="text-align:right;font-size:11pt;color:#334155;white-space:nowrap;">
          <div><strong>วันที่:</strong> ${requestDateText}</div>
          <div><strong>เวลา:</strong> ${exportedTimeText} น.</div>
        </td>
      </tr>
    </table>

    <div class="section-title">1. ข้อมูลผู้ยื่นคำร้อง</div>
    <table class="info-table">
      <tr>
        <th>ชื่อ - นามสกุล</th>
        <td style="font-weight:bold;font-size:13.5pt;">${fullName}</td>
      </tr>
      <tr>
        <th>เบอร์โทรศัพท์ติดต่อ</th>
        <td>${phone}</td>
      </tr>
    </table>

    <div class="section-title">2. ข้อมูล PEA ใกล้เคียง และพิกัดตำแหน่ง (GPS)</div>
    <table class="info-table">
      <tr>
        <th>เลข PEA Meter ใกล้เคียง</th>
        <td style="font-weight:bold;">${nearbyPeaMeter}</td>
      </tr>
      <tr>
        <th>เลข CA อ้างอิง</th>
        <td>${nearbyCa}</td>
      </tr>
      <tr>
        <th>ชื่อผู้ใช้ไฟอ้างอิง</th>
        <td>${nearbyName}</td>
      </tr>
      <tr>
        <th>ที่อยู่อ้างอิง</th>
        <td>${nearbyAddress}</td>
      </tr>
      <tr>
        <th>เส้นทางจดหน่วย</th>
        <td>${nearbyRoute}</td>
      </tr>
      <tr>
        <th>พิกัด (Latitude, Longitude)</th>
        <td style="font-weight:bold;">${coordText}</td>
      </tr>
      <tr>
        <th>ลิงก์ Google Maps</th>
        <td>${mapsUrl ? `<a class="map-link" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(mapsUrl)}</a>` : '-'}</td>
      </tr>
    </table>

    <div class="section-title">3. หมายเหตุ / รายละเอียดเพิ่มเติม</div>
    <table class="info-table">
      <tr>
        <td style="min-height:48px;">${notes}</td>
      </tr>
    </table>

    <div class="section-title">4. รูปภาพประกอบคำร้อง (${embeddedPhotos.length} รูป)</div>
    <table class="photo-table">
      ${photoRowsHtml}
    </table>

    <table class="sig-table">
      <tr>
        <td>
          <div>ลงชื่อ ......................................................</div>
          <div style="margin-top:4px;">( ${fullName} )</div>
          <div>ผู้ยื่นคำร้อง / ผู้ติดต่อ</div>
        </td>
        <td>
          <div>ลงชื่อ ......................................................</div>
          <div style="margin-top:4px;">( ...................................................... )</div>
          <div>เจ้าหน้าที่รับเรื่อง / ผู้สำรวจหน้างาน</div>
        </td>
      </tr>
    </table>

    <div class="footer">สร้างเอกสารจากระบบ GPS.Pea.TKT • ${requestDateText} เวลา ${exportedTimeText} น.</div>
  </div>
</body>
</html>`;
}

const escapeCsvCell = (raw: string): string => {
  const str = String(raw ?? '').trim();
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function buildServiceRequestCsv(data: ServiceRequestFormData, photoCount: number): string {
  const mapsUrl = buildGoogleMapsUrl(data.latitude, data.longitude);
  const headers = [
    'วันที่ยื่นคำร้อง',
    'ชื่อ-นามสกุล',
    'เบอร์โทรศัพท์',
    'PEA Meter ใกล้เคียง',
    'CA อ้างอิง',
    'ชื่อผู้ใช้ไฟอ้างอิง',
    'ที่อยู่อ้างอิง',
    'เส้นทางจดหน่วย',
    'Latitude',
    'Longitude',
    'Google Maps',
    'จำนวนรูปแนบ',
    'หมายเหตุ'
  ];
  const values = [
    data.requestDate,
    data.fullName,
    data.phone,
    data.nearbyPeaMeter,
    data.nearbyCa,
    data.nearbyName,
    data.nearbyAddress,
    data.nearbyRoute,
    data.latitude,
    data.longitude,
    mapsUrl,
    String(photoCount),
    data.notes
  ];
  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\n${values.map(escapeCsvCell).join(',')}`;
}

export function buildServiceRequestSummaryText(
  data: ServiceRequestFormData,
  photoCount: number,
  folderUrl?: string
): string {
  const mapsUrl = buildGoogleMapsUrl(data.latitude, data.longitude);
  const lines = [
    'คำร้องขอใช้ไฟฟ้า (PEA.TKT)',
    `วันที่: ${formatThaiDateFromIso(data.requestDate)}`,
    `ชื่อ-นามสกุล: ${data.fullName.trim() || '-'}`,
    `เบอร์โทร: ${data.phone.trim() || '-'}`,
    `PEA ใกล้เคียง: ${data.nearbyPeaMeter.trim() || '-'}`,
    `CA อ้างอิง: ${data.nearbyCa.trim() || '-'}`,
    `ที่อยู่อ้างอิง: ${data.nearbyAddress.trim() || '-'}`,
    `พิกัด: ${data.latitude.trim() && data.longitude.trim() ? `${data.latitude.trim()}, ${data.longitude.trim()}` : '-'}`,
    `Google Maps: ${mapsUrl || '-'}`,
    `รูปภาพแนบ: ${photoCount} รูป`
  ];
  if (data.notes.trim()) {
    lines.push(`หมายเหตุ: ${data.notes.trim()}`);
  }
  if (folderUrl) {
    lines.push(`โฟลเดอร์ Google Drive: ${folderUrl}`);
  }
  return lines.join('\n');
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
