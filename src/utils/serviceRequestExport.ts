import { ServiceRequestFormData } from '../types';

export const escapeHtml = (value: string): string => {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const cleanCoordToken = (value: string): string => value.replace(/,/g, '').trim();

export const isValidLatitude = (value: string): boolean => {
  const trimmed = cleanCoordToken(value);
  if (!trimmed) return false;
  const num = Number(trimmed);
  return Number.isFinite(num) && Math.abs(num) <= 90;
};

export const isValidLongitude = (value: string): boolean => {
  const trimmed = cleanCoordToken(value);
  if (!trimmed) return false;
  const num = Number(trimmed);
  return Number.isFinite(num) && Math.abs(num) <= 180;
};

export const isValidCoordinate = (value: string): boolean => isValidLongitude(value);

export const buildGoogleMapsUrl = (lat?: string, lon?: string): string => {
  const cleanLat = cleanCoordToken(lat || '');
  const cleanLon = cleanCoordToken(lon || '');
  if (!isValidLatitude(cleanLat) || !isValidLongitude(cleanLon)) return '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${cleanLat},${cleanLon}`)}`;
};

export const safeMapsUrl = (raw?: string): string => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
      host === 'www.google.com' ||
      host === 'google.com' ||
      host === 'maps.google.com' ||
      host === 'maps.app.goo.gl' ||
      host === 'goo.gl';
    if (parsed.protocol === 'https:' && isAllowedHost) {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
};

export const resolveServiceRequestMapsUrl = (data: ServiceRequestFormData): string => {
  return buildGoogleMapsUrl(data.latitude, data.longitude) || safeMapsUrl(data.nearbyMapsUrl);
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
  const requestType = escapeHtml(data.requestType || 'ขอใช้ไฟใหม่');
  const requestDateText = escapeHtml(formatThaiDateFromIso(data.requestDate));
  const exportedTimeText = escapeHtml(
    new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  );
  const nearbyPeaMeterRaw = data.nearbyPeaMeter.trim();
  const nearbyPeaMeter = escapeHtml(nearbyPeaMeterRaw || '-');
  const nearbyCa = escapeHtml(data.nearbyCa.trim() || '-');
  const nearbyName = escapeHtml(data.nearbyName.trim() || '-');
  const nearbyAddress = escapeHtml(data.nearbyAddress.trim() || '-');
  const nearbyRoute = escapeHtml(data.nearbyRoute.trim() || '-');
  const lat = cleanCoordToken(data.latitude);
  const lon = cleanCoordToken(data.longitude);
  const coordText = lat && lon ? escapeHtml(`${lat}, ${lon}`) : '-';
  const mapsUrl = resolveServiceRequestMapsUrl(data);
  const safeNotes = data.notes.trim()
    ? escapeHtml(data.notes.trim()).replace(/\n/g, '<br />')
    : '<span style="color:#94a3b8;">- ไม่มีหมายเหตุเพิ่มเติม -</span>';

  const hasPhotos = embeddedPhotos.length > 0;
  const totalPages = hasPhotos ? 2 : 1;

  // Dynamic max image height so 1-5 photos fit harmoniously on Page 2 without clipping or orphan breaks
  const photoMaxHeightPx =
    embeddedPhotos.length <= 2 ? 320 : embeddedPhotos.length <= 4 ? 265 : 195;

  const photoRowsHtml = (() => {
    if (!hasPhotos) return '';
    const rows: string[] = [];
    for (let i = 0; i < embeddedPhotos.length; i += 2) {
      const left = embeddedPhotos[i];
      const right = embeddedPhotos[i + 1];
      const isSingleLast = !right && embeddedPhotos.length % 2 === 1;

      const renderCard = (photo: EmbeddedPhoto, idx: number, colSpan = 1) => {
        const safeSrc = photo.dataUrl.startsWith('data:image/') ? photo.dataUrl : '';
        const widthAttr = colSpan === 2 ? '100%' : '50%';
        const maxH = colSpan === 2 && embeddedPhotos.length === 5 ? 210 : photoMaxHeightPx;
        return `<td${colSpan === 2 ? ' colspan="2"' : ''} style="width:${widthAttr};padding:6px;vertical-align:top;">
          <table style="width:100%;border-collapse:collapse;border:1px solid #cbd5e1;background:#f8fafc;">
            <tr>
              <td style="padding:8px;text-align:center;vertical-align:middle;background:#ffffff;border-bottom:1px solid #e2e8f0;">
                ${safeSrc ? `<img src="${safeSrc}" alt="รูปที่ ${idx}" style="max-width:100%;max-height:${maxH}px;width:auto;height:auto;display:block;margin:0 auto;border:1px solid #e2e8f0;" />` : '<div style="color:#94a3b8;font-size:10.5pt;padding:24px 0;">ไม่สามารถแสดงรูปภาพได้</div>'}
              </td>
            </tr>
            <tr>
              <td style="padding:5px 10px;background:#f3e8ff;color:#4c1d95;font-size:10.5pt;font-weight:bold;text-align:left;">
                รูปประกอบที่ ${idx}
              </td>
            </tr>
          </table>
        </td>`;
      };

      if (isSingleLast) {
        rows.push(`<tr style="page-break-inside:avoid;break-inside:avoid;">${renderCard(left, i + 1, 2)}</tr>`);
      } else {
        rows.push(
          `<tr style="page-break-inside:avoid;break-inside:avoid;">${renderCard(left, i + 1)}${renderCard(right, i + 2)}</tr>`
        );
      }
    }
    return rows.join('\n');
  })();

  const isWord = Boolean(options?.forWord);
  const htmlOpen = isWord
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" lang="th">`
    : `<html lang="th">`;

  const pageBreakHtml = isWord
    ? `<br clear="all" style="page-break-before:always;mso-break-type:section-break;" />`
    : `<div class="page-break"></div>`;

  const refCode = escapeHtml(nearbyPeaMeterRaw || data.nearbyCa.trim() || '-');

  return `<!DOCTYPE html>
${htmlOpen}
<head>
  <meta charset="UTF-8" />
  <title>คำร้องขอใช้ไฟ - ${fullName}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 13mm 12mm 13mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      font-family: 'Sarabun', 'TH SarabunPSK', 'Prompt', 'Tahoma', sans-serif;
      font-size: 11.5pt;
      line-height: 1.42;
      color: #0f172a;
      background: ${isWord ? '#ffffff' : '#e2e8f0'};
      margin: 0;
      padding: ${isWord ? '0' : '16px 12px'};
    }
    .sheet {
      width: 100%;
      max-width: 780px;
      margin: 0 auto ${isWord ? '0' : '16px'} auto;
      background: #ffffff;
      padding: ${isWord ? '0' : '22px 24px 18px 24px'};
      border: ${isWord ? 'none' : '1px solid #cbd5e1'};
      box-shadow: ${isWord ? 'none' : '0 4px 14px rgba(15, 23, 42, 0.12)'};
      position: relative;
    }
    .page-break {
      page-break-before: always;
      break-before: page;
      height: 0;
      margin: 0;
      border: 0;
    }
    .header-bar {
      width: 100%;
      border-collapse: collapse;
      border-bottom: 3px solid #6d28d9;
      margin-bottom: 14px;
    }
    .header-bar td { padding: 4px 4px 10px 4px; vertical-align: middle; }
    .pea-badge {
      display: inline-block;
      background: #6d28d9;
      color: #ffffff;
      font-weight: bold;
      font-size: 15pt;
      padding: 6px 13px;
      border-bottom: 3px solid #eab308;
      letter-spacing: 1px;
    }
    .meta-box {
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      padding: 5px 10px;
      font-size: 9.8pt;
      color: #334155;
      line-height: 1.45;
      white-space: nowrap;
    }
    .section-head {
      width: 100%;
      border-collapse: collapse;
      margin: 11px 0 5px 0;
      page-break-after: avoid;
      break-after: avoid;
    }
    .section-head td {
      background: #f3e8ff;
      color: #4c1d95;
      font-weight: bold;
      font-size: 11.5pt;
      padding: 5px 10px;
      border-left: 4px solid #6d28d9;
      border-top: 1px solid #e9d5ff;
      border-right: 1px solid #e9d5ff;
      border-bottom: 1px solid #e9d5ff;
    }
    .info-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 4px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .info-table th, .info-table td {
      border: 1px solid #cbd5e1;
      padding: 6px 10px;
      text-align: left;
      vertical-align: top;
      font-size: 11pt;
    }
    .info-table th {
      width: 28%;
      background: #f8fafc;
      color: #334155;
      font-weight: bold;
    }
    .highlight-meter {
      background: #fffbeb !important;
      color: #92400e !important;
      font-weight: bold;
      font-size: 12.5pt !important;
      letter-spacing: 0.4px;
    }
    .maps-box {
      width: 100%;
      border-collapse: collapse;
      margin-top: 2px;
      border: 1px solid #bae6fd;
      background: #f0f9ff;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .maps-box td { padding: 8px 10px; vertical-align: middle; font-size: 10.5pt; }
    .map-btn {
      display: inline-block;
      background: #0284c7;
      color: #ffffff !important;
      text-decoration: none;
      font-weight: bold;
      font-size: 10pt;
      padding: 5px 11px;
      border-radius: 4px;
    }
    .map-url {
      display: block;
      color: #0369a1;
      font-size: 9.2pt;
      word-break: break-all;
      margin-top: 4px;
      text-decoration: underline;
    }
    .notes-cell {
      height: 54px;
      vertical-align: top;
      background: #ffffff;
    }
    .sig-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 22px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .sig-table td {
      width: 50%;
      text-align: center;
      padding: 12px 14px 6px 14px;
      font-size: 10.5pt;
      color: #334155;
      border: 1px solid #e2e8f0;
      background: #fafafa;
      vertical-align: top;
    }
    .sig-line {
      margin-top: 24px;
      color: #475569;
      font-size: 10.5pt;
    }
    .doc-footer {
      width: 100%;
      border-collapse: collapse;
      margin-top: 14px;
      border-top: 1px solid #cbd5e1;
    }
    .doc-footer td {
      padding-top: 5px;
      font-size: 9pt;
      color: #64748b;
    }
    .photo-grid {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
    }
    .running-header {
      width: 100%;
      border-collapse: collapse;
      border-bottom: 2px solid #6d28d9;
      margin-bottom: 10px;
    }
    .running-header td { padding: 4px 4px 7px 4px; vertical-align: bottom; }
    @media print {
      body { background: #ffffff; padding: 0; margin: 0; }
      .sheet {
        max-width: none;
        margin: 0;
        padding: 0;
        border: none;
        box-shadow: none;
      }
      .page-break { height: 0; }
    }
  </style>
</head>
<body>
  <!-- PAGE 1: APPLICATION DETAILS & SIGNATURES -->
  <div class="sheet">
    <table class="header-bar">
      <tr>
        <td style="width:76px;"><span class="pea-badge">PEA</span></td>
        <td>
          <div style="font-size:16.5pt;font-weight:bold;color:#1e1b4b;line-height:1.2;">แบบฟอร์มคำร้องขอใช้ไฟฟ้า</div>
          <div style="font-size:10.5pt;color:#475569;margin-top:2px;">การไฟฟ้าส่วนภูมิภาค สาขาอำเภอท่าคันโท (PEA.TKT)</div>
        </td>
        <td style="width:180px;text-align:right;">
          <div class="meta-box">
            <div><strong>วันที่ยื่น:</strong> ${requestDateText}</div>
            <div><strong>เวลาบันทึก:</strong> ${exportedTimeText} น.</div>
          </div>
        </td>
      </tr>
    </table>

    <table class="section-head"><tr><td>1. ข้อมูลผู้ยื่นคำร้อง</td></tr></table>
    <table class="info-table">
      <tr>
        <th>ประเภทคำร้อง</th>
        <td colspan="3" style="font-weight:bold;color:#4c1d95;background:#faf5ff;font-size:12pt;">${requestType}</td>
      </tr>
      <tr>
        <th>ชื่อ - นามสกุล</th>
        <td colspan="3" style="font-weight:bold;font-size:12.5pt;color:#0f172a;">${fullName}</td>
      </tr>
      <tr>
        <th>เบอร์โทรศัพท์ติดต่อ</th>
        <td style="width:32%;font-weight:bold;">${phone}</td>
        <th style="width:18%;">วันที่ยื่นคำร้อง</th>
        <td style="width:22%;">${requestDateText}</td>
      </tr>
    </table>

    <table class="section-head"><tr><td>2. ข้อมูล PEA มิเตอร์ใกล้เคียง (จุดอ้างอิง)</td></tr></table>
    <table class="info-table">
      <tr>
        <th>เลข PEA Meter ใกล้เคียง</th>
        <td colspan="3" class="highlight-meter">${nearbyPeaMeter}</td>
      </tr>
      <tr>
        <th>เลข CA อ้างอิง</th>
        <td style="width:32%;font-weight:bold;">${nearbyCa}</td>
        <th style="width:18%;">เส้นทางจดหน่วย</th>
        <td style="width:22%;">${nearbyRoute}</td>
      </tr>
      <tr>
        <th>ชื่อผู้ใช้ไฟอ้างอิง</th>
        <td colspan="3">${nearbyName}</td>
      </tr>
      <tr>
        <th>ที่อยู่อ้างอิง</th>
        <td colspan="3">${nearbyAddress}</td>
      </tr>
    </table>

    <table class="section-head"><tr><td>3. พิกัดตำแหน่ง (GPS) และลิงก์ Google Maps</td></tr></table>
    <table class="info-table">
      <tr>
        <th>พิกัด (Lat, Lon)</th>
        <td colspan="3" style="font-weight:bold;">${coordText}</td>
      </tr>
      <tr>
        <th>ลิงก์ Google Maps</th>
        <td colspan="3" style="padding:8px 10px;background:#f0f9ff;">
          ${mapsUrl
            ? `<a class="map-btn" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">เปิดตำแหน่งบน Google Maps</a>
               <a class="map-url" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(mapsUrl)}</a>`
            : '<span style="color:#64748b;">- ยังไม่ได้ระบุพิกัด / ลิงก์แผนที่ -</span>'}
        </td>
      </tr>
    </table>

    <table class="section-head"><tr><td>4. หมายเหตุ / รายละเอียดเพิ่มเติม</td></tr></table>
    <table class="info-table">
      <tr>
        <td class="notes-cell">${safeNotes}</td>
      </tr>
    </table>

    <table class="info-table" style="margin-top:8px;">
      <tr>
        <th>เอกสารแนบประกอบ</th>
        <td style="width:72%;">รูปภาพประกอบหน้างาน จำนวน <strong>${embeddedPhotos.length}</strong> รูป${hasPhotos ? ' (แสดงในหน้าถัดไป)' : ''}</td>
      </tr>
    </table>

    <table class="sig-table">
      <tr>
        <td>
          <div style="font-weight:bold;color:#1e1b4b;">ผู้ยื่นคำร้อง / ผู้ติดต่อ</div>
          <div class="sig-line">ลงชื่อ ....................................................</div>
          <div style="margin-top:5px;">( ${fullName} )</div>
          <div style="margin-top:4px;color:#64748b;font-size:9.8pt;">วันที่ ........ / ........ / ............</div>
        </td>
        <td>
          <div style="font-weight:bold;color:#1e1b4b;">เจ้าหน้าที่รับเรื่อง / ผู้สำรวจหน้างาน</div>
          <div class="sig-line">ลงชื่อ ....................................................</div>
          <div style="margin-top:5px;">( .................................................... )</div>
          <div style="margin-top:4px;color:#64748b;font-size:9.8pt;">วันที่ ........ / ........ / ............</div>
        </td>
      </tr>
    </table>

    <table class="doc-footer">
      <tr>
        <td style="text-align:left;">เอกสารคำร้องขอใช้ไฟฟ้า • ระบบ GPS.Pea.TKT</td>
        <td style="text-align:right;font-weight:bold;">หน้า 1 / ${totalPages}</td>
      </tr>
    </table>
  </div>

  ${hasPhotos ? `${pageBreakHtml}
  <!-- PAGE 2: ATTACHED PHOTOS -->
  <div class="sheet">
    <table class="running-header">
      <tr>
        <td>
          <div style="font-size:13.5pt;font-weight:bold;color:#4c1d95;">ภาคผนวก: รูปภาพประกอบคำร้องขอใช้ไฟฟ้า (${embeddedPhotos.length} รูป)</div>
          <div style="font-size:9.8pt;color:#475569;margin-top:2px;">
            <strong>ประเภท:</strong> ${requestType} &nbsp;|&nbsp;
            <strong>ผู้ยื่น:</strong> ${fullName} &nbsp;|&nbsp;
            <strong>PEA ใกล้เคียง:</strong> ${refCode} &nbsp;|&nbsp;
            <strong>วันที่:</strong> ${requestDateText}
          </div>
        </td>
        <td style="text-align:right;width:110px;">
          <span style="display:inline-block;background:#6d28d9;color:#ffffff;font-size:9.5pt;font-weight:bold;padding:3px 9px;border-radius:3px;">PEA.TKT</span>
        </td>
      </tr>
    </table>

    <table class="photo-grid">
      ${photoRowsHtml}
    </table>

    ${mapsUrl ? `
    <table class="maps-box" style="margin-top:10px;">
      <tr>
        <td>
          <strong style="color:#0c4a6e;">พิกัด GPS อ้างอิง (PEA ใกล้เคียง: ${nearbyPeaMeter}):</strong> ${coordText}
          <a class="map-url" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(mapsUrl)}</a>
        </td>
      </tr>
    </table>` : ''}

    <table class="doc-footer">
      <tr>
        <td style="text-align:left;">เอกสารแนบคำร้องขอใช้ไฟฟ้า • ${fullName}</td>
        <td style="text-align:right;font-weight:bold;">หน้า 2 / ${totalPages}</td>
      </tr>
    </table>
  </div>` : ''}
</body>
</html>`;
}

const escapeCsvCell = (raw: string): string => {
  const str = String(raw ?? '').trim();
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function buildServiceRequestCsv(data: ServiceRequestFormData, photoCount: number): string {
  const mapsUrl = resolveServiceRequestMapsUrl(data);
  const headers = [
    'วันที่ยื่นคำร้อง',
    'ประเภทคำร้อง',
    'ชื่อ-นามสกุล',
    'เบอร์โทรศัพท์',
    'PEA Meter ใกล้เคียง',
    'CA อ้างอิง',
    'ชื่อผู้ใช้ไฟอ้างอิง',
    'ที่อยู่อ้างอิง',
    'เส้นทางจดหน่วย',
    'Latitude',
    'Longitude',
    'Google Maps Link',
    'จำนวนรูปแนบ',
    'หมายเหตุ'
  ];
  const values = [
    data.requestDate,
    data.requestType || 'ขอใช้ไฟใหม่',
    data.fullName,
    data.phone,
    data.nearbyPeaMeter,
    data.nearbyCa,
    data.nearbyName,
    data.nearbyAddress,
    data.nearbyRoute,
    cleanCoordToken(data.latitude),
    cleanCoordToken(data.longitude),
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
  const mapsUrl = resolveServiceRequestMapsUrl(data);
  const lat = cleanCoordToken(data.latitude);
  const lon = cleanCoordToken(data.longitude);
  const lines = [
    'คำร้องขอใช้ไฟฟ้า (PEA.TKT)',
    `ประเภทคำร้อง: ${data.requestType || 'ขอใช้ไฟใหม่'}`,
    `วันที่: ${formatThaiDateFromIso(data.requestDate)}`,
    `ชื่อ-นามสกุล: ${data.fullName.trim() || '-'}`,
    `เบอร์โทร: ${data.phone.trim() || '-'}`,
    `PEA Meter ใกล้เคียง: ${data.nearbyPeaMeter.trim() || '-'}`,
    `CA อ้างอิง: ${data.nearbyCa.trim() || '-'}`,
    `ที่อยู่อ้างอิง: ${data.nearbyAddress.trim() || '-'}`,
    `พิกัด: ${lat && lon ? `${lat}, ${lon}` : '-'}`,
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
