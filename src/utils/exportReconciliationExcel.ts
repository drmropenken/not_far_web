import type { ParsedTransaction } from '../components/admin/BankReconciliationModal';

type ExportOptions = {
  items: ParsedTransaction[];
  filterLabel: string;
  paymentLogsMap: Record<string, any[]>;
};

const STATUS_META: Record<ParsedTransaction['status'], { label: string; fill: string; font: string; rowFill?: string }> = {
  matched: { label: '🟢 待入帳', fill: 'FFD1FAE5', font: 'FF065F46' },
  already_logged: { label: '🟡 已入帳', fill: 'FFFEF3C7', font: 'FF92400E' },
  unmatched: { label: '🔴 查無訂單', fill: 'FFFFE4E6', font: 'FF9F1239', rowFill: 'FFFFF5F6' },
  ignored: { label: '⚪ 系統項目', fill: 'FFE2E8F0', font: 'FF475569', rowFill: 'FFF8FAFC' },
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  paid: '已付款',
  deposit_paid: '已付定金',
  pending: '待付款',
  checked_in: '已報到',
  cancelled: '已取消',
};

function formatDateTimeTW(raw?: string): string {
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

function formatCustomerNotes(rawNotes?: string | null): string {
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

function calcNights(checkIn?: string, checkOut?: string): number | '' {
  if (!checkIn || !checkOut) return '';
  const diff = Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000);
  return Number.isFinite(diff) && diff > 0 ? diff : '';
}

export async function exportReconciliationExcel({ items, filterLabel, paymentLogsMap }: ExportOptions) {
  const ExcelJSModule = await import('exceljs');
  const ExcelJS = (ExcelJSModule.default || ExcelJSModule) as typeof import('exceljs');

  const wb = new ExcelJS.Workbook();
  wb.creator = '不遠露營管理系統';
  wb.created = new Date();

  const now = new Date();
  const timestampStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const fileDateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

  // =========================================================================
  // Sheet 1: 銀行對帳與訂單明細
  // =========================================================================
  const ws = wb.addWorksheet('銀行對帳與訂單明細', {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 4, activeCell: 'A5' }],
  });

  const COLUMNS: { key: string; header: string; width: number; zone: 'bank' | 'order' | 'finance'; align?: 'left' | 'center' | 'right'; numFmt?: string; wrap?: boolean }[] = [
    // Zone 1: 銀行匯款明細 (Cols 1-10)
    { key: 'seq', header: '項次', width: 7, zone: 'bank', align: 'center' },
    { key: 'matchStatus', header: '比對狀態', width: 15, zone: 'bank', align: 'center' },
    { key: 'txTime', header: '交易時間', width: 20, zone: 'bank', align: 'center' },
    { key: 'accDate', header: '入帳日', width: 13, zone: 'bank', align: 'center' },
    { key: 'txAmount', header: '入帳金額(元)', width: 15, zone: 'bank', align: 'right', numFmt: '#,##0' },
    { key: 'txType', header: '交易別', width: 13, zone: 'bank', align: 'center' },
    { key: 'va', header: '虛擬帳號', width: 18, zone: 'bank', align: 'center', numFmt: '@' },
    { key: 'srcBank', header: '轉出銀行', width: 16, zone: 'bank', align: 'center' },
    { key: 'srcSeq', header: '轉出帳號 / 序號', width: 23, zone: 'bank', align: 'left', numFmt: '@' },
    { key: 'bankNote', header: '銀行匯款備註', width: 24, zone: 'bank', align: 'left', wrap: true },

    // Zone 2: 對應訂單資訊 (Cols 11-19)
    { key: 'orderNo', header: '訂單編號', width: 20, zone: 'order', align: 'center', numFmt: '@' },
    { key: 'orderStatus', header: '訂單狀態', width: 13, zone: 'order', align: 'center' },
    { key: 'custName', header: '訂購人姓名', width: 14, zone: 'order', align: 'center' },
    { key: 'custPhone', header: '聯絡電話', width: 15, zone: 'order', align: 'center', numFmt: '@' },
    { key: 'plate', header: '車牌號碼', width: 13, zone: 'order', align: 'center' },
    { key: 'checkIn', header: '到營日期(入住)', width: 15, zone: 'order', align: 'center' },
    { key: 'checkOut', header: '離營日期(退房)', width: 15, zone: 'order', align: 'center' },
    { key: 'nights', header: '晚數', width: 8, zone: 'order', align: 'center' },
    { key: 'orderItems', header: '訂購營位與項目明細', width: 32, zone: 'order', align: 'left', wrap: true },

    // Zone 3: 帳務核對與備註 (Cols 20-30)
    { key: 'orderTotal', header: '訂單總金額(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'orderPaid', header: '已收總額(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'orderBalance', header: '未付尾款(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'paidCC', header: '實收-信用卡(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'paidBank', header: '實收-匯款(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'paidOnsite', header: '實收-現場(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'discount', header: '折扣碼 / 折抵', width: 18, zone: 'finance', align: 'center' },
    { key: 'logsDetail', header: '訂單金流交易紀錄', width: 38, zone: 'finance', align: 'left', wrap: true },
    { key: 'custNotes', header: '客人備註', width: 30, zone: 'finance', align: 'left', wrap: true },
    { key: 'adminNotes', header: '營主內部備註(Note)', width: 28, zone: 'finance', align: 'left', wrap: true },
    { key: 'createdAt', header: '下單時間', width: 19, zone: 'finance', align: 'center' },
  ];

  const totalCols = COLUMNS.length;
  ws.columns = COLUMNS.map(c => ({ key: c.key, width: c.width }));

  // Row 1: 主標題列
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = '🏕️ 不遠露營 ｜ 銀行自動對帳與訂單金流整合表';
  titleCell.font = { name: 'Microsoft JhengHei', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 34;

  // Row 2: 篩選與統計資訊列
  const totalTxAmount = items.reduce((sum, it) => sum + (it.amount || 0), 0);
  ws.mergeCells(2, 1, 2, totalCols);
  const infoCell = ws.getCell(2, 1);
  infoCell.value = `匯出範圍：${filterLabel}   ｜   共 ${items.length} 筆明細   ｜   匯出金額加總：NT$ ${totalTxAmount.toLocaleString()} 元   ｜   產表時間：${timestampStr}`;
  infoCell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FF334155' } };
  infoCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  infoCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 24;

  // Row 3: 三大區塊群組標題 (藍=銀行明細 / 綠=訂單資訊 / 橘=帳務與備註)
  ws.mergeCells(3, 1, 3, 10);
  const zBank = ws.getCell(3, 1);
  zBank.value = '🏦 銀行匯款原始明細區';
  zBank.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  zBank.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E40AF' } };
  zBank.alignment = { vertical: 'middle', horizontal: 'center' };

  ws.mergeCells(3, 11, 3, 19);
  const zOrder = ws.getCell(3, 11);
  zOrder.value = '🏕️ 對應訂單與露營資訊區';
  zOrder.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  zOrder.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
  zOrder.alignment = { vertical: 'middle', horizontal: 'center' };

  ws.mergeCells(3, 20, 3, totalCols);
  const zFinance = ws.getCell(3, 20);
  zFinance.value = '💰 帳務核對、金流紀錄與備註區';
  zFinance.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  zFinance.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
  zFinance.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(3).height = 25;

  // 區塊分隔線樣式 helper
  const ZONE_SUBHEADER_BG: Record<'bank' | 'order' | 'finance', string> = {
    bank: 'FFDBEAFE',
    order: 'FFD1FAE5',
    finance: 'FFFEF3C7',
  };
  const ZONE_SUBHEADER_FONT: Record<'bank' | 'order' | 'finance', string> = {
    bank: 'FF1E3A8A',
    order: 'FF064E3B',
    finance: 'FF78350F',
  };

  // Row 4: 欄位細標題列
  const headerRow = ws.getRow(4);
  headerRow.height = 26;
  COLUMNS.forEach((col, idx) => {
    const colNum = idx + 1;
    const cell = headerRow.getCell(colNum);
    cell.value = col.header;
    cell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: ZONE_SUBHEADER_FONT[col.zone] } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZONE_SUBHEADER_BG[col.zone] } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF64748B' } },
      left: { style: colNum === 11 || colNum === 20 ? 'medium' : 'thin', color: { argb: colNum === 11 || colNum === 20 ? 'FF475569' : 'FFCBD5E1' } },
      right: { style: colNum === totalCols ? 'medium' : 'thin', color: { argb: colNum === totalCols ? 'FF475569' : 'FFCBD5E1' } },
    };
  });

  // 自動篩選功能
  ws.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: totalCols },
  };

  // 寫入資料列
  items.forEach((item, idx) => {
    const rowIdx = 5 + idx;
    const order = item.matchedOrder;
    const statusMeta = STATUS_META[item.status] || STATUS_META.ignored;
    const logs = order ? (item.existingLogs && item.existingLogs.length > 0 ? item.existingLogs : (paymentLogsMap[order.id] || [])) : [];

    let paidCC = 0;
    let paidBank = 0;
    let paidOnsite = 0;
    logs.forEach((log: any) => {
      if (log.payment_type === 'credit_card') paidCC += Number(log.amount || 0);
      else if (log.payment_type === 'bank_transfer') paidBank += Number(log.amount || 0);
      else paidOnsite += Number(log.amount || 0);
    });

    const totalAmt = order ? Number(order.total_amount || 0) : 0;
    const paidTotal = order ? Math.max(Number(order.deposit_amount || 0), paidCC + paidBank + paidOnsite) : 0;
    const balance = order ? (order.status === 'cancelled' ? 0 : totalAmt - paidTotal) : 0;

    const orderItemsStr = order
      ? (order.nf_order_items || [])
          .map((oi: any) => `${oi.nf_items?.name || '未知品項'} x ${oi.quantity}`)
          .join('、') || '無明細'
      : '';

    const logsDetailStr = logs.length > 0
      ? logs.map((l: any, lIdx: number) => {
          const tStr = l.payment_type === 'onsite' ? '現場' : l.payment_type === 'credit_card' ? '信用卡' : '匯款';
          return `#${lIdx + 1} ${formatDateTimeTW(l.collected_at)} ${tStr} $${Number(l.amount || 0).toLocaleString()}${l.collected_by ? ` (${l.collected_by})` : ''}`;
        }).join('\n')
      : '';

    const discountStr = order && order.discount_code
      ? `${order.discount_code}${order.discount_amount ? ` (-$${Number(order.discount_amount).toLocaleString()})` : ''}`
      : '';

    const isPinned = Boolean(order && (order.is_pinned || (order.admin_notes && (order.admin_notes.includes('[📌特約保留]') || order.admin_notes.includes('特約保留')))));
    const orderStatusText = order
      ? `${ORDER_STATUS_LABELS[order.status] || order.status}${isPinned ? ' (📌特約)' : ''}`
      : '';

    const rowData: Record<string, any> = {
      seq: idx + 1,
      matchStatus: statusMeta.label,
      txTime: item.transactionTime || '',
      accDate: item.accountingDate || '',
      txAmount: Number(item.amount || 0),
      txType: item.txType || '',
      va: item.virtualAccount ? String(item.virtualAccount) : '',
      srcBank: item.sourceBankName || (item.sourceBankCode ? `代碼 ${item.sourceBankCode}` : ''),
      srcSeq: item.sourceAccountOrSeq ? String(item.sourceAccountOrSeq) : '',
      bankNote: item.rawRemarks || '',

      orderNo: order?.order_no ? String(order.order_no) : '',
      orderStatus: orderStatusText,
      custName: order?.customer_name || '',
      custPhone: order?.customer_phone ? String(order.customer_phone) : '',
      plate: order?.license_plate || '',
      checkIn: order?.check_in_date || '',
      checkOut: order?.check_out_date || '',
      nights: order ? calcNights(order.check_in_date, order.check_out_date) : '',
      orderItems: orderItemsStr,

      orderTotal: order ? totalAmt : '',
      orderPaid: order ? paidTotal : '',
      orderBalance: order ? balance : '',
      paidCC: order ? paidCC : '',
      paidBank: order ? paidBank : '',
      paidOnsite: order ? paidOnsite : '',
      discount: discountStr,
      logsDetail: logsDetailStr,
      custNotes: order ? formatCustomerNotes(order.notes) : '',
      adminNotes: order?.admin_notes || '',
      createdAt: order ? formatDateTimeTW(order.created_at) : '',
    };

    const row = ws.getRow(rowIdx);
    const defaultRowBg = statusMeta.rowFill || (idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF');
    const lineCount = Math.max(
      1,
      logs.length || 1,
      orderItemsStr.length > 28 ? Math.ceil(orderItemsStr.length / 26) : 1
    );
    row.height = Math.min(90, Math.max(22, lineCount * 16 + 6));

    COLUMNS.forEach((col, cIdx) => {
      const colNum = cIdx + 1;
      const cell = row.getCell(colNum);
      cell.value = rowData[col.key];

      let bgArgb = defaultRowBg;
      let fontColor = item.status === 'ignored' ? 'FF64748B' : 'FF1E293B';
      let isBold = false;

      if (col.key === 'matchStatus') {
        bgArgb = statusMeta.fill;
        fontColor = statusMeta.font;
        isBold = true;
      } else if (col.key === 'txAmount') {
        isBold = true;
        fontColor = item.amount < 0 ? 'FFBE123C' : 'FF0F172A';
      } else if (col.key === 'va' && rowData.va) {
        fontColor = 'FF3730A3';
        isBold = true;
      } else if (col.key === 'orderNo' && rowData.orderNo) {
        isBold = true;
      } else if (col.key === 'orderBalance' && order) {
        isBold = true;
        if (balance > 0) fontColor = 'FFBE123C';
        else if (balance < 0) fontColor = 'FF7C2D12';
        else fontColor = 'FF047857';
      }

      cell.font = { name: 'Microsoft JhengHei', size: 10, bold: isBold, color: { argb: fontColor } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col.align || 'left',
        wrapText: Boolean(col.wrap),
      };
      if (col.numFmt && cell.value !== '' && cell.value !== null && cell.value !== undefined) {
        cell.numFmt = col.numFmt;
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: colNum === 11 || colNum === 20 ? 'medium' : 'thin', color: { argb: colNum === 11 || colNum === 20 ? 'FF94A3B8' : 'FFE2E8F0' } },
        right: { style: colNum === totalCols ? 'medium' : 'thin', color: { argb: colNum === totalCols ? 'FF94A3B8' : 'FFE2E8F0' } },
      };
    });
  });

  // 底部合計列
  const totalRowIdx = 5 + items.length;
  const totalRow = ws.getRow(totalRowIdx);
  totalRow.height = 28;
  for (let c = 1; c <= totalCols; c++) {
    const cell = totalRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.font = { name: 'Microsoft JhengHei', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: c === 5 ? 'right' : 'center' };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF475569' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: c === 11 || c === 20 ? 'medium' : 'thin', color: { argb: c === 11 || c === 20 ? 'FF94A3B8' : 'FFCBD5E1' } },
      right: { style: c === totalCols ? 'medium' : 'thin', color: { argb: c === totalCols ? 'FF94A3B8' : 'FFCBD5E1' } },
    };
  }
  totalRow.getCell(1).value = '合計';
  totalRow.getCell(2).value = `共 ${items.length} 筆`;
  const sumCell = totalRow.getCell(5);
  sumCell.value = items.length > 0 ? { formula: `SUM(E5:E${totalRowIdx - 1})`, result: totalTxAmount } : 0;
  sumCell.numFmt = '#,##0';
  sumCell.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FF047857' } };

  // =========================================================================
  // Sheet 2: 分類彙總統計
  // =========================================================================
  const wsSum = wb.addWorksheet('分類彙總統計');
  wsSum.columns = [
    { width: 24 },
    { width: 14 },
    { width: 20 },
    { width: 32 },
  ];

  wsSum.mergeCells('A1:D1');
  const sTitle = wsSum.getCell('A1');
  sTitle.value = '📊 銀行對帳分類彙總統計';
  sTitle.font = { name: 'Microsoft JhengHei', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  sTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  sTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsSum.getRow(1).height = 32;

  wsSum.mergeCells('A2:D2');
  const sSub = wsSum.getCell('A2');
  sSub.value = `篩選範圍：${filterLabel} ｜ 產表時間：${timestampStr}`;
  sSub.font = { name: 'Microsoft JhengHei', size: 10, color: { argb: 'FF475569' } };
  sSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  sSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsSum.getRow(2).height = 22;

  const sHeader = wsSum.getRow(4);
  sHeader.height = 24;
  ['對帳狀態分類', '筆數', '匯款金額小計(元)', '說明'].forEach((h, i) => {
    const cell = sHeader.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    cell.alignment = { vertical: 'middle', horizontal: i === 2 ? 'right' : 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF475569' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const statusOrder: { key: ParsedTransaction['status']; desc: string }[] = [
    { key: 'matched', desc: '比對成功且訂單尚未全額付清，可入帳項目' },
    { key: 'already_logged', desc: '系統已入過帳或訂單已結清之款項' },
    { key: 'unmatched', desc: '無對應虛擬帳號或找不到訂單，需人工查核' },
    { key: 'ignored', desc: '存款利息或非訂單款項' },
  ];

  statusOrder.forEach((st, i) => {
    const matchedList = items.filter(x => x.status === st.key);
    const subAmt = matchedList.reduce((s, x) => s + (x.amount || 0), 0);
    const meta = STATUS_META[st.key];
    const r = wsSum.getRow(5 + i);
    r.height = 22;
    const vals = [meta.label, matchedList.length, subAmt, st.desc];
    vals.forEach((v, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      cell.value = v;
      cell.font = {
        name: 'Microsoft JhengHei',
        size: 10,
        bold: cIdx === 0 || cIdx === 2,
        color: { argb: cIdx === 0 ? meta.font : 'FF1E293B' },
      };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cIdx === 0 ? meta.fill : 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', horizontal: cIdx === 2 ? 'right' : cIdx === 1 ? 'center' : 'left' };
      if (cIdx === 2) cell.numFmt = '#,##0';
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  const sTotal = wsSum.getRow(9);
  sTotal.height = 24;
  ['總計', items.length, totalTxAmount, '本次匯出所有交易合計'].forEach((v, cIdx) => {
    const cell = sTotal.getCell(cIdx + 1);
    cell.value = v;
    cell.font = { name: 'Microsoft JhengHei', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.alignment = { vertical: 'middle', horizontal: cIdx === 2 ? 'right' : cIdx === 1 ? 'center' : 'left' };
    if (cIdx === 2) cell.numFmt = '#,##0';
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF475569' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `不遠露營_銀行對帳明細_${filterLabel}_${fileDateStr}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
