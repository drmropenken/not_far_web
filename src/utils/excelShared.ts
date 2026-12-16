export const ORDER_STATUS_META: Record<string, { label: string; fill: string; font: string }> = {
  paid: { label: '已付款', fill: 'FFD1FAE5', font: 'FF065F46' },
  deposit_paid: { label: '已付定金', fill: 'FFFEF3C7', font: 'FF92400E' },
  pending: { label: '待付款', fill: 'FFFFE4E6', font: 'FF9F1239' },
  checked_in: { label: '已報到', fill: 'FFDBEAFE', font: 'FF1E40AF' },
  cancelled: { label: '已取消', fill: 'FFE2E8F0', font: 'FF475569' },
};

export function formatDateTimeTW(raw?: string): string {
  if (!raw) return '';
  const normalized = raw.endsWith('Z') || raw.includes('+') ? raw : `${raw}Z`;
  const d = new Date(normalized);
  if (isNaN(d.getTime())) return raw;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${hh}:${mm}`;
}

export function formatCustomerNotes(rawNotes?: string | null): string {
  if (!rawNotes) return '';
  const emailMatch = rawNotes.match(/\[Email:\s*(.*?)\]/);
  const peopleMatch = rawNotes.match(/\[人數:\s*(.*?)\]/);
  const parts: string[] = [];
  if (peopleMatch && peopleMatch[1]?.trim()) {
    parts.push(`人數: ${peopleMatch[1].trim()}`);
  }
  if (emailMatch && emailMatch[1]?.trim()) {
    const email = emailMatch[1].trim();
    if (!email.includes('@line.notfar.com') && !email.includes('@dummy-line.com')) {
      parts.push(`Email: ${email}`);
    }
  }
  const rest = rawNotes
    .replace(/\[Email:\s*.*?\]\s*/g, '')
    .replace(/\[人數:\s*.*?\]\s*/g, '')
    .trim();
  if (rest) parts.push(rest);
  return parts.join(' | ');
}

export function calcNights(checkIn?: string, checkOut?: string): number | '' {
  if (!checkIn || !checkOut) return '';
  const diff = Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000);
  return Number.isFinite(diff) && diff > 0 ? diff : '';
}

export function getExcelTimestampStrings() {
  const now = new Date();
  const timestampStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const fileDateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  return { timestampStr, fileDateStr };
}

export async function loadExcelJS() {
  const ExcelJSModule = await import('exceljs');
  return (ExcelJSModule.default || ExcelJSModule) as typeof import('exceljs');
}

export async function downloadWorkbookXlsx(wb: import('exceljs').Workbook, filename: string) {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
