import {
  ORDER_STATUS_META,
  formatDateTimeTW,
  formatCustomerNotes,
  calcNights,
  getExcelTimestampStrings,
  loadExcelJS,
  downloadWorkbookXlsx,
} from './excelShared';

type ExportOrdersExcelOptions = {
  orders: any[];
  paymentLogsMap: Record<string, any[]>;
  scopeLabel: string;
  multiRow: boolean;
};

type ParsedPaymentLogNote = {
  sourceTag: string;
  txType: string;
  bankSource: string;
  accountSeq: string;
  memo: string;
  txTime: string;
};

function parsePaymentLogNote(log: any): ParsedPaymentLogNote {
  const rawNote = String(log.notes || '').trim();
  const isAutoBank = rawNote.includes('[銀行自動對帳]');
  const paymentType = log.payment_type || 'bank_transfer';

  let sourceTag = '✍️ 手Key (匯款)';
  if (isAutoBank) sourceTag = '🏦 銀行自動對帳';
  else if (paymentType === 'onsite') sourceTag = '💵 手Key (現場收款)';
  else if (paymentType === 'credit_card') sourceTag = '💳 信用卡線上';

  if (isAutoBank) {
    const typeMatch = rawNote.match(/類型:\s*([^|]+)/);
    const bankMatch = rawNote.match(/來源銀行:\s*([^|]+?)(?=\s*轉出帳號\/序號:|\s*\||$)/);
    const seqMatch = rawNote.match(/轉出帳號\/序號:\s*([^|]+)/);
    const memoMatch = rawNote.match(/備註:\s*([^|]+)/);
    const timeMatch = rawNote.match(/交易時間:\s*([^|]+)/);

    return {
      sourceTag,
      txType: typeMatch ? typeMatch[1].trim() : '銀行轉帳',
      bankSource: bankMatch ? bankMatch[1].trim() : '',
      accountSeq: seqMatch ? seqMatch[1].trim() : '',
      memo: memoMatch ? memoMatch[1].trim() : '',
      txTime: timeMatch ? timeMatch[1].trim() : formatDateTimeTW(log.collected_at),
    };
  }

  return {
    sourceTag,
    txType: paymentType === 'onsite' ? '現場收款' : paymentType === 'credit_card' ? '信用卡' : '銀行匯款',
    bankSource: log.collected_by || '',
    accountSeq: '',
    memo: rawNote,
    txTime: formatDateTimeTW(log.collected_at),
  };
}

function getOrderFinance(order: any, paymentLogsMap: Record<string, any[]>) {
  const logs = paymentLogsMap[order.id] || [];
  let paidCC = 0;
  let paidBank = 0;
  let paidOnsite = 0;
  logs.forEach((log: any) => {
    const amt = Number(log.amount || 0);
    if (log.payment_type === 'credit_card') paidCC += amt;
    else if (log.payment_type === 'bank_transfer') paidBank += amt;
    else paidOnsite += amt;
  });

  const logsSum = paidCC + paidBank + paidOnsite;
  const paidTotal = Math.max(Number(order.deposit_amount || 0), logsSum);
  const totalAmt = Number(order.total_amount || 0);
  const balance = order.status === 'cancelled' ? 0 : totalAmt - paidTotal;
  return { logs, paidCC, paidBank, paidOnsite, paidTotal, totalAmt, balance };
}

export async function exportOrdersExcel({ orders, paymentLogsMap, scopeLabel, multiRow }: ExportOrdersExcelOptions) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = '不遠露營管理系統';
  wb.created = new Date();

  const { timestampStr, fileDateStr } = getExcelTimestampStrings();

  const nowTW = new Date(Date.now() + 8 * 3600000);
  const todayStr = nowTW.toISOString().split('T')[0];

  // 先彙算所有非取消訂單統計
  let totalOrderAmountSum = 0;
  let totalPaidSum = 0;
  let totalBalanceSum = 0;
  let totalCCSum = 0;
  let totalBankSum = 0;
  let totalOnsiteSum = 0;

  orders.forEach(o => {
    if (o.status === 'cancelled') return;
    const fin = getOrderFinance(o, paymentLogsMap);
    totalOrderAmountSum += fin.totalAmt;
    totalPaidSum += fin.paidTotal;
    totalBalanceSum += fin.balance;
    totalCCSum += fin.paidCC;
    totalBankSum += fin.paidBank;
    totalOnsiteSum += fin.paidOnsite;
  });

  // =========================================================================
  // 工作表 1：區間訂單與金流總表
  // =========================================================================
  const ws1 = wb.addWorksheet('訂單與帳務總表', {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 4, activeCell: 'A5' }],
  });

  const COLS1: { key: string; header: string; width: number; zone: 'order' | 'finance' | 'payment'; align?: 'left' | 'center' | 'right'; numFmt?: string; wrap?: boolean }[] = [
    // Zone 1: 訂單與露營資訊 (Cols 1-11)
    { key: 'seq', header: '項次', width: 7, zone: 'order', align: 'center' },
    { key: 'orderNo', header: '訂單編號', width: 20, zone: 'order', align: 'center', numFmt: '@' },
    { key: 'status', header: '訂單狀態', width: 14, zone: 'order', align: 'center' },
    { key: 'custName', header: '訂購人姓名', width: 14, zone: 'order', align: 'center' },
    { key: 'custPhone', header: '聯絡電話', width: 15, zone: 'order', align: 'center', numFmt: '@' },
    { key: 'plate', header: '車牌號碼', width: 13, zone: 'order', align: 'center' },
    { key: 'checkIn', header: '到營日期(入住)', width: 15, zone: 'order', align: 'center' },
    { key: 'checkOut', header: '離營日期(退房)', width: 15, zone: 'order', align: 'center' },
    { key: 'nights', header: '晚數', width: 8, zone: 'order', align: 'center' },
    { key: 'itemDetail', header: '訂購營位與項目明細', width: 32, zone: 'order', align: 'left', wrap: true },
    { key: 'createdAt', header: '下單時間', width: 18, zone: 'order', align: 'center' },

    // Zone 2: 帳務與應收應付 (Cols 12-18)
    { key: 'orderTotal', header: '訂單總金額(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'orderPaid', header: '已收總額(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'orderBalance', header: '未付尾款(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'paidCC', header: '實收-信用卡(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'paidBank', header: '實收-匯款(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'paidOnsite', header: '實收-現場(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'discount', header: '折扣碼 / 折抵', width: 18, zone: 'finance', align: 'center' },

    // Zone 3: 匯款 / 手Key 與備註 (Cols 19-24)
    { key: 'va', header: '虛擬匯款帳號', width: 18, zone: 'payment', align: 'center', numFmt: '@' },
    { key: 'logsCount', header: '收款筆數', width: 10, zone: 'payment', align: 'center' },
    { key: 'paySources', header: '銀行匯款 / 手Key來源摘要', width: 28, zone: 'payment', align: 'left', wrap: true },
    { key: 'logsDetail', header: '完整金流收款明細(含時間/經手人/銀行備註)', width: 44, zone: 'payment', align: 'left', wrap: true },
    { key: 'custNotes', header: '客人備註', width: 30, zone: 'payment', align: 'left', wrap: true },
    { key: 'adminNotes', header: '營主內部備註(Note)', width: 28, zone: 'payment', align: 'left', wrap: true },
  ];

  const cols1Len = COLS1.length;
  ws1.columns = COLS1.map(c => ({ key: c.key, width: c.width }));

  ws1.mergeCells(1, 1, 1, cols1Len);
  const t1 = ws1.getCell(1, 1);
  t1.value = '🏕️ 不遠露營 ｜ 區間訂單、匯款與手Key金流整合報表';
  t1.font = { name: 'Microsoft JhengHei', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  t1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  t1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws1.getRow(1).height = 34;

  ws1.mergeCells(2, 1, 2, cols1Len);
  const i1 = ws1.getCell(2, 1);
  i1.value = `匯出範圍：${scopeLabel}   ｜   訂單數：${orders.length} 筆   ｜   總金額：NT$ ${totalOrderAmountSum.toLocaleString()}   ｜   已收：NT$ ${totalPaidSum.toLocaleString()}   ｜   未付尾款：NT$ ${totalBalanceSum.toLocaleString()}   ｜   產表時間：${timestampStr}`;
  i1.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FF334155' } };
  i1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  i1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws1.getRow(2).height = 24;

  ws1.mergeCells(3, 1, 3, 11);
  const z1 = ws1.getCell(3, 1);
  z1.value = '🏕️ 訂單與露營基本資料區';
  z1.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  z1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
  z1.alignment = { vertical: 'middle', horizontal: 'center' };

  ws1.mergeCells(3, 12, 3, 18);
  const z2 = ws1.getCell(3, 12);
  z2.value = '💰 帳務金額與實收統計區';
  z2.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  z2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
  z2.alignment = { vertical: 'middle', horizontal: 'center' };

  ws1.mergeCells(3, 19, 3, cols1Len);
  const z3 = ws1.getCell(3, 19);
  z3.value = '🏦 匯款帳號、手Key金流明細與備註區';
  z3.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  z3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E40AF' } };
  z3.alignment = { vertical: 'middle', horizontal: 'center' };
  ws1.getRow(3).height = 25;

  const Z1_SUB_BG: Record<'order' | 'finance' | 'payment', string> = {
    order: 'FFD1FAE5',
    finance: 'FFFEF3C7',
    payment: 'FFDBEAFE',
  };
  const Z1_SUB_FG: Record<'order' | 'finance' | 'payment', string> = {
    order: 'FF064E3B',
    finance: 'FF78350F',
    payment: 'FF1E3A8A',
  };

  const hr1 = ws1.getRow(4);
  hr1.height = 26;
  COLS1.forEach((col, idx) => {
    const colNum = idx + 1;
    const cell = hr1.getCell(colNum);
    cell.value = col.header;
    cell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: Z1_SUB_FG[col.zone] } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: Z1_SUB_BG[col.zone] } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF64748B' } },
      left: { style: colNum === 12 || colNum === 19 ? 'medium' : 'thin', color: { argb: colNum === 12 || colNum === 19 ? 'FF475569' : 'FFCBD5E1' } },
      right: { style: colNum === cols1Len ? 'medium' : 'thin', color: { argb: colNum === cols1Len ? 'FF475569' : 'FFCBD5E1' } },
    };
  });

  ws1.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols1Len } };

  let currentRowIdx1 = 5;
  orders.forEach((order, oIdx) => {
    const fin = getOrderFinance(order, paymentLogsMap);
    const isOverdue = order.status === 'pending' && order.check_in_date < todayStr;
    const isPinned = Boolean(order.is_pinned || (order.admin_notes && (order.admin_notes.includes('[📌特約保留]') || order.admin_notes.includes('特約保留'))));
    const statusMeta = ORDER_STATUS_META[order.status] || { label: order.status, fill: 'FFE2E8F0', font: 'FF475569' };
    const statusLabel = `${isOverdue ? '已逾期' : statusMeta.label}${isPinned ? ' (📌特約)' : ''}`;

    const parsedLogs = fin.logs.map((l: any, idx: number) => {
      const parsed = parsePaymentLogNote(l);
      const bankExtra = parsed.bankSource ? ` · ${parsed.bankSource}` : '';
      const seqExtra = parsed.accountSeq ? ` (序號:${parsed.accountSeq})` : '';
      const memoExtra = parsed.memo ? ` | 備註:${parsed.memo}` : '';
      return {
        sourceShort: `${parsed.sourceTag} $${Number(l.amount || 0).toLocaleString()}${parsed.bankSource ? ` (${parsed.bankSource})` : ''}`,
        detailLine: `#${idx + 1} [${parsed.sourceTag}] ${parsed.txTime} $${Number(l.amount || 0).toLocaleString()}${bankExtra}${seqExtra}${memoExtra}`,
      };
    });

    const paySourcesStr = parsedLogs.length > 0
      ? parsedLogs.map(p => p.sourceShort).join('\n')
      : (fin.paidTotal > 0 ? '手動已收(無細項紀錄)' : '尚無收款紀錄');
    const logsDetailStr = parsedLogs.length > 0
      ? parsedLogs.map(p => p.detailLine).join('\n')
      : '';

    const discountStr = order.discount_code
      ? `${order.discount_code}${order.discount_amount ? ` (-$${Number(order.discount_amount).toLocaleString()})` : ''}`
      : '';

    const orderItems = order.nf_order_items || [];
    const subRows: { itemStr: string; isFirst: boolean }[] = (!multiRow || orderItems.length <= 1)
      ? [{ itemStr: orderItems.map((it: any) => `${it.nf_items?.name || '未知品項'} x ${it.quantity}`).join('、') || '無明細', isFirst: true }]
      : orderItems.map((it: any, idx: number) => ({ itemStr: `${it.nf_items?.name || '未知品項'} x ${it.quantity}`, isFirst: idx === 0 }));

    const baseBg = order.status === 'cancelled' ? 'FFF8FAFC' : (oIdx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF');

    subRows.forEach(sub => {
      const rowData: Record<string, any> = sub.isFirst
        ? {
            seq: oIdx + 1,
            orderNo: String(order.order_no || ''),
            status: statusLabel,
            custName: order.customer_name || '',
            custPhone: String(order.customer_phone || ''),
            plate: order.license_plate || '',
            checkIn: order.check_in_date || '',
            checkOut: order.check_out_date || '',
            nights: calcNights(order.check_in_date, order.check_out_date),
            itemDetail: sub.itemStr,
            createdAt: formatDateTimeTW(order.created_at),

            orderTotal: order.status === 'cancelled' ? 0 : fin.totalAmt,
            orderPaid: order.status === 'cancelled' ? 0 : fin.paidTotal,
            orderBalance: fin.balance,
            paidCC: order.status === 'cancelled' ? 0 : fin.paidCC,
            paidBank: order.status === 'cancelled' ? 0 : fin.paidBank,
            paidOnsite: order.status === 'cancelled' ? 0 : fin.paidOnsite,
            discount: discountStr,

            va: order.virtual_account ? String(order.virtual_account) : '',
            logsCount: fin.logs.length > 0 ? `${fin.logs.length} 筆` : (fin.paidTotal > 0 ? '手動' : '0 筆'),
            paySources: paySourcesStr,
            logsDetail: logsDetailStr,
            custNotes: formatCustomerNotes(order.notes),
            adminNotes: order.admin_notes || '',
          }
        : {
            seq: '',
            orderNo: String(order.order_no || ''),
            status: '↳ 同筆續列',
            custName: order.customer_name || '',
            custPhone: '',
            plate: '',
            checkIn: order.check_in_date || '',
            checkOut: order.check_out_date || '',
            nights: '',
            itemDetail: sub.itemStr,
            createdAt: '',
            orderTotal: '',
            orderPaid: '',
            orderBalance: '',
            paidCC: '',
            paidBank: '',
            paidOnsite: '',
            discount: '',
            va: '',
            logsCount: '',
            paySources: '',
            logsDetail: '',
            custNotes: '',
            adminNotes: '',
          };

      const row = ws1.getRow(currentRowIdx1);
      const linesEst = sub.isFirst
        ? Math.max(1, parsedLogs.length || 1, sub.itemStr.length > 28 ? Math.ceil(sub.itemStr.length / 26) : 1)
        : 1;
      row.height = Math.min(96, Math.max(22, linesEst * 16 + 6));

      COLS1.forEach((col, cIdx) => {
        const colNum = cIdx + 1;
        const cell = row.getCell(colNum);
        cell.value = rowData[col.key];

        let bg = baseBg;
        let fg = order.status === 'cancelled' || !sub.isFirst ? 'FF64748B' : 'FF1E293B';
        let bold = false;

        if (sub.isFirst) {
          if (col.key === 'status') {
            bg = isOverdue ? 'FFFFE4E6' : statusMeta.fill;
            fg = isOverdue ? 'FF9F1239' : statusMeta.font;
            bold = true;
          } else if (col.key === 'orderNo') {
            bold = true;
          } else if (col.key === 'va' && rowData.va) {
            fg = 'FF3730A3';
            bold = true;
          } else if (col.key === 'orderBalance') {
            bold = true;
            if (fin.balance > 0) fg = 'FFBE123C';
            else if (fin.balance < 0) fg = 'FF7C2D12';
            else fg = 'FF047857';
          }
        }

        cell.font = { name: 'Microsoft JhengHei', size: 10, bold, color: { argb: fg } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.alignment = { vertical: 'middle', horizontal: col.align || 'left', wrapText: Boolean(col.wrap) };
        if (col.numFmt && cell.value !== '' && cell.value !== null && cell.value !== undefined) {
          cell.numFmt = col.numFmt;
        }
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: colNum === 12 || colNum === 19 ? 'medium' : 'thin', color: { argb: colNum === 12 || colNum === 19 ? 'FF94A3B8' : 'FFE2E8F0' } },
          right: { style: colNum === cols1Len ? 'medium' : 'thin', color: { argb: colNum === cols1Len ? 'FF94A3B8' : 'FFE2E8F0' } },
        };
      });

      currentRowIdx1++;
    });
  });

  // Sheet 1 底部合計列
  const lastDataRow1 = currentRowIdx1 - 1;
  const tr1 = ws1.getRow(currentRowIdx1);
  tr1.height = 28;
  for (let c = 1; c <= cols1Len; c++) {
    const cell = tr1.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.font = { name: 'Microsoft JhengHei', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: c >= 12 && c <= 17 ? 'right' : 'center' };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF475569' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: c === 12 || c === 19 ? 'medium' : 'thin', color: { argb: c === 12 || c === 19 ? 'FF94A3B8' : 'FFCBD5E1' } },
      right: { style: c === cols1Len ? 'medium' : 'thin', color: { argb: c === cols1Len ? 'FF94A3B8' : 'FFCBD5E1' } },
    };
  }
  tr1.getCell(1).value = '合計';
  tr1.getCell(2).value = `共 ${orders.length} 筆訂單`;
  if (lastDataRow1 >= 5) {
    [
      { col: 12, letter: 'L', result: totalOrderAmountSum, color: 'FF0F172A' },
      { col: 13, letter: 'M', result: totalPaidSum, color: 'FF047857' },
      { col: 14, letter: 'N', result: totalBalanceSum, color: totalBalanceSum > 0 ? 'FFBE123C' : 'FF047857' },
      { col: 15, letter: 'O', result: totalCCSum, color: 'FF1E293B' },
      { col: 16, letter: 'P', result: totalBankSum, color: 'FF1E293B' },
      { col: 17, letter: 'Q', result: totalOnsiteSum, color: 'FF1E293B' },
    ].forEach(s => {
      const cell = tr1.getCell(s.col);
      cell.value = { formula: `SUM(${s.letter}5:${s.letter}${lastDataRow1})`, result: s.result };
      cell.numFmt = '#,##0';
      cell.font = { name: 'Microsoft JhengHei', size: 10.5, bold: true, color: { argb: s.color } };
    });
  }

  // =========================================================================
  // 工作表 2：金流收款明細(匯款+手Key) — 每 1 筆收款紀錄 = 1 列，橫向對照訂單
  // =========================================================================
  const ws2 = wb.addWorksheet('金流收款明細(匯款+手Key)', {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 4, activeCell: 'A5' }],
  });

  const COLS2: { key: string; header: string; width: number; zone: 'payment' | 'order' | 'finance'; align?: 'left' | 'center' | 'right'; numFmt?: string; wrap?: boolean }[] = [
    // Zone 1: 金流明細區 (Cols 1-9)
    { key: 'seq', header: '項次', width: 7, zone: 'payment', align: 'center' },
    { key: 'sourceTag', header: '金流來源 / 方式', width: 18, zone: 'payment', align: 'center' },
    { key: 'txTime', header: '入帳 / 收款時間', width: 20, zone: 'payment', align: 'center' },
    { key: 'payAmt', header: '本筆收款金額(元)', width: 16, zone: 'payment', align: 'right', numFmt: '#,##0' },
    { key: 'txType', header: '交易類型', width: 12, zone: 'payment', align: 'center' },
    { key: 'va', header: '虛擬帳號', width: 18, zone: 'payment', align: 'center', numFmt: '@' },
    { key: 'bankOrCollector', header: '轉出銀行 / 經手人', width: 20, zone: 'payment', align: 'center' },
    { key: 'accountSeq', header: '轉出帳號 / 序號', width: 23, zone: 'payment', align: 'left', numFmt: '@' },
    { key: 'payMemo', header: '銀行備註 / 手寫備註', width: 28, zone: 'payment', align: 'left', wrap: true },

    // Zone 2: 對應訂單資訊 (Cols 10-18)
    { key: 'orderNo', header: '訂單編號', width: 20, zone: 'order', align: 'center', numFmt: '@' },
    { key: 'orderStatus', header: '訂單狀態', width: 13, zone: 'order', align: 'center' },
    { key: 'custName', header: '訂購人姓名', width: 14, zone: 'order', align: 'center' },
    { key: 'custPhone', header: '聯絡電話', width: 15, zone: 'order', align: 'center', numFmt: '@' },
    { key: 'plate', header: '車牌號碼', width: 13, zone: 'order', align: 'center' },
    { key: 'checkIn', header: '到營日期(入住)', width: 15, zone: 'order', align: 'center' },
    { key: 'checkOut', header: '離營日期(退房)', width: 15, zone: 'order', align: 'center' },
    { key: 'nights', header: '晚數', width: 8, zone: 'order', align: 'center' },
    { key: 'orderItems', header: '訂購營位與項目明細', width: 32, zone: 'order', align: 'left', wrap: true },

    // Zone 3: 訂單帳務與備註 (Cols 19-24)
    { key: 'orderTotal', header: '訂單總金額(元)', width: 15, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'orderPaid', header: '訂單累計已收(元)', width: 16, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'orderBalance', header: '訂單未付尾款(元)', width: 16, zone: 'finance', align: 'right', numFmt: '#,##0' },
    { key: 'custNotes', header: '客人備註', width: 28, zone: 'finance', align: 'left', wrap: true },
    { key: 'adminNotes', header: '營主內部備註(Note)', width: 28, zone: 'finance', align: 'left', wrap: true },
    { key: 'createdAt', header: '下單時間', width: 18, zone: 'finance', align: 'center' },
  ];

  const cols2Len = COLS2.length;
  ws2.columns = COLS2.map(c => ({ key: c.key, width: c.width }));

  // 攤平該區間所有訂單的金流收款明細
  type FlatPaymentRow = {
    sourceTag: string;
    sourceKind: 'auto_bank' | 'manual_bank' | 'onsite' | 'cc' | 'legacy';
    txTime: string;
    payAmt: number;
    txType: string;
    va: string;
    bankOrCollector: string;
    accountSeq: string;
    payMemo: string;
    order: any;
    fin: ReturnType<typeof getOrderFinance>;
  };

  const flatPayments: FlatPaymentRow[] = [];
  orders.forEach(order => {
    const fin = getOrderFinance(order, paymentLogsMap);
    if (fin.logs.length > 0) {
      fin.logs.forEach((log: any) => {
        const parsed = parsePaymentLogNote(log);
        const isAuto = parsed.sourceTag.includes('銀行自動對帳');
        let sourceKind: FlatPaymentRow['sourceKind'] = 'manual_bank';
        if (isAuto) sourceKind = 'auto_bank';
        else if (log.payment_type === 'onsite') sourceKind = 'onsite';
        else if (log.payment_type === 'credit_card') sourceKind = 'cc';

        flatPayments.push({
          sourceTag: parsed.sourceTag,
          sourceKind,
          txTime: parsed.txTime,
          payAmt: Number(log.amount || 0),
          txType: parsed.txType,
          va: order.virtual_account ? String(order.virtual_account) : '',
          bankOrCollector: parsed.bankSource,
          accountSeq: parsed.accountSeq,
          payMemo: parsed.memo,
          order,
          fin,
        });
      });
    } else if (fin.paidTotal > 0) {
      // 舊單手動標記已付款但無 nf_payment_logs 紀錄時補一筆對應紀錄
      flatPayments.push({
        sourceTag: '✍️ 手動已收(無細項)',
        sourceKind: 'legacy',
        txTime: formatDateTimeTW(order.created_at),
        payAmt: fin.paidTotal,
        txType: order.payment_method === 'credit_card' ? '信用卡' : '匯款/手動',
        va: order.virtual_account ? String(order.virtual_account) : '',
        bankOrCollector: '後台手動標記',
        accountSeq: '',
        payMemo: '無獨立金流紀錄（依訂單已收金額顯示）',
        order,
        fin,
      });
    }
  });

  const flatPaySum = flatPayments.reduce((s, p) => s + p.payAmt, 0);

  ws2.mergeCells(1, 1, 1, cols2Len);
  const t2 = ws2.getCell(1, 1);
  t2.value = '🏦 不遠露營 ｜ 區間金流收款流水帳（銀行自動對帳 ＋ 手Key收款 ＋ 信用卡）';
  t2.font = { name: 'Microsoft JhengHei', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  t2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  t2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws2.getRow(1).height = 34;

  ws2.mergeCells(2, 1, 2, cols2Len);
  const i2 = ws2.getCell(2, 1);
  i2.value = `匯出範圍：${scopeLabel}   ｜   共 ${flatPayments.length} 筆收款紀錄   ｜   收款金額加總：NT$ ${flatPaySum.toLocaleString()} 元   ｜   產表時間：${timestampStr}`;
  i2.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FF334155' } };
  i2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  i2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws2.getRow(2).height = 24;

  ws2.mergeCells(3, 1, 3, 9);
  const s2z1 = ws2.getCell(3, 1);
  s2z1.value = '🏦 銀行匯款 / 手Key收款明細區';
  s2z1.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  s2z1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E40AF' } };
  s2z1.alignment = { vertical: 'middle', horizontal: 'center' };

  ws2.mergeCells(3, 10, 3, 18);
  const s2z2 = ws2.getCell(3, 10);
  s2z2.value = '🏕️ 對應訂單與露營資訊區';
  s2z2.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  s2z2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
  s2z2.alignment = { vertical: 'middle', horizontal: 'center' };

  ws2.mergeCells(3, 19, 3, cols2Len);
  const s2z3 = ws2.getCell(3, 19);
  s2z3.value = '💰 訂單帳務核對與備註區';
  s2z3.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  s2z3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
  s2z3.alignment = { vertical: 'middle', horizontal: 'center' };
  ws2.getRow(3).height = 25;

  const Z2_SUB_BG: Record<'payment' | 'order' | 'finance', string> = {
    payment: 'FFDBEAFE',
    order: 'FFD1FAE5',
    finance: 'FFFEF3C7',
  };
  const Z2_SUB_FG: Record<'payment' | 'order' | 'finance', string> = {
    payment: 'FF1E3A8A',
    order: 'FF064E3B',
    finance: 'FF78350F',
  };

  const hr2 = ws2.getRow(4);
  hr2.height = 26;
  COLS2.forEach((col, idx) => {
    const colNum = idx + 1;
    const cell = hr2.getCell(colNum);
    cell.value = col.header;
    cell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: Z2_SUB_FG[col.zone] } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: Z2_SUB_BG[col.zone] } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF64748B' } },
      left: { style: colNum === 10 || colNum === 19 ? 'medium' : 'thin', color: { argb: colNum === 10 || colNum === 19 ? 'FF475569' : 'FFCBD5E1' } },
      right: { style: colNum === cols2Len ? 'medium' : 'thin', color: { argb: colNum === cols2Len ? 'FF475569' : 'FFCBD5E1' } },
    };
  });

  ws2.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols2Len } };

  const KIND_BADGE: Record<FlatPaymentRow['sourceKind'], { fill: string; font: string }> = {
    auto_bank: { fill: 'FFDBEAFE', font: 'FF1E40AF' },
    manual_bank: { fill: 'FFFEF3C7', font: 'FF92400E' },
    onsite: { fill: 'FFD1FAE5', font: 'FF065F46' },
    cc: { fill: 'FFEDE9FE', font: 'FF5B21B6' },
    legacy: { fill: 'FFE2E8F0', font: 'FF475569' },
  };

  flatPayments.forEach((fp, idx) => {
    const o = fp.order;
    const fin = fp.fin;
    const statusMeta = ORDER_STATUS_META[o.status] || { label: o.status, fill: 'FFE2E8F0', font: 'FF475569' };
    const orderItemsStr = (o.nf_order_items || [])
      .map((oi: any) => `${oi.nf_items?.name || '未知品項'} x ${oi.quantity}`)
      .join('、') || '無明細';

    const rowData: Record<string, any> = {
      seq: idx + 1,
      sourceTag: fp.sourceTag,
      txTime: fp.txTime,
      payAmt: fp.payAmt,
      txType: fp.txType,
      va: fp.va,
      bankOrCollector: fp.bankOrCollector,
      accountSeq: fp.accountSeq,
      payMemo: fp.payMemo,

      orderNo: String(o.order_no || ''),
      orderStatus: statusMeta.label,
      custName: o.customer_name || '',
      custPhone: String(o.customer_phone || ''),
      plate: o.license_plate || '',
      checkIn: o.check_in_date || '',
      checkOut: o.check_out_date || '',
      nights: calcNights(o.check_in_date, o.check_out_date),
      orderItems: orderItemsStr,

      orderTotal: fin.totalAmt,
      orderPaid: fin.paidTotal,
      orderBalance: fin.balance,
      custNotes: formatCustomerNotes(o.notes),
      adminNotes: o.admin_notes || '',
      createdAt: formatDateTimeTW(o.created_at),
    };

    const row = ws2.getRow(5 + idx);
    const defaultBg = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    row.height = Math.min(80, Math.max(22, (orderItemsStr.length > 28 ? Math.ceil(orderItemsStr.length / 26) : 1) * 16 + 6));

    COLS2.forEach((col, cIdx) => {
      const colNum = cIdx + 1;
      const cell = row.getCell(colNum);
      cell.value = rowData[col.key];

      let bg = defaultBg;
      let fg = 'FF1E293B';
      let bold = false;

      if (col.key === 'sourceTag') {
        bg = KIND_BADGE[fp.sourceKind].fill;
        fg = KIND_BADGE[fp.sourceKind].font;
        bold = true;
      } else if (col.key === 'payAmt') {
        bold = true;
      } else if (col.key === 'va' && fp.va) {
        fg = 'FF3730A3';
        bold = true;
      } else if (col.key === 'orderNo') {
        bold = true;
      } else if (col.key === 'orderBalance') {
        bold = true;
        if (fin.balance > 0) fg = 'FFBE123C';
        else if (fin.balance < 0) fg = 'FF7C2D12';
        else fg = 'FF047857';
      }

      cell.font = { name: 'Microsoft JhengHei', size: 10, bold, color: { argb: fg } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'left', wrapText: Boolean(col.wrap) };
      if (col.numFmt && cell.value !== '' && cell.value !== null && cell.value !== undefined) {
        cell.numFmt = col.numFmt;
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: colNum === 10 || colNum === 19 ? 'medium' : 'thin', color: { argb: colNum === 10 || colNum === 19 ? 'FF94A3B8' : 'FFE2E8F0' } },
        right: { style: colNum === cols2Len ? 'medium' : 'thin', color: { argb: colNum === cols2Len ? 'FF94A3B8' : 'FFE2E8F0' } },
      };
    });
  });

  const tr2Idx = 5 + flatPayments.length;
  const tr2 = ws2.getRow(tr2Idx);
  tr2.height = 28;
  for (let c = 1; c <= cols2Len; c++) {
    const cell = tr2.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.font = { name: 'Microsoft JhengHei', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: c === 4 ? 'right' : 'center' };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF475569' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: c === 10 || c === 19 ? 'medium' : 'thin', color: { argb: c === 10 || c === 19 ? 'FF94A3B8' : 'FFCBD5E1' } },
      right: { style: c === cols2Len ? 'medium' : 'thin', color: { argb: c === cols2Len ? 'FF94A3B8' : 'FFCBD5E1' } },
    };
  }
  tr2.getCell(1).value = '合計';
  tr2.getCell(2).value = `共 ${flatPayments.length} 筆收款`;
  const sum2Cell = tr2.getCell(4);
  sum2Cell.value = flatPayments.length > 0 ? { formula: `SUM(D5:D${tr2Idx - 1})`, result: flatPaySum } : 0;
  sum2Cell.numFmt = '#,##0';
  sum2Cell.font = { name: 'Microsoft JhengHei', size: 11, bold: true, color: { argb: 'FF047857' } };

  // =========================================================================
  // 工作表 3：區間財務彙總
  // =========================================================================
  const ws3 = wb.addWorksheet('區間財務彙總');
  ws3.columns = [{ width: 26 }, { width: 14 }, { width: 20 }, { width: 34 }];

  ws3.mergeCells('A1:D1');
  const sTitle = ws3.getCell('A1');
  sTitle.value = '📊 區間財務與收款彙總表';
  sTitle.font = { name: 'Microsoft JhengHei', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  sTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  sTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws3.getRow(1).height = 32;

  ws3.mergeCells('A2:D2');
  const sSub = ws3.getCell('A2');
  sSub.value = `匯出範圍：${scopeLabel} ｜ 產表時間：${timestampStr}`;
  sSub.font = { name: 'Microsoft JhengHei', size: 10, color: { argb: 'FF475569' } };
  sSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  sSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws3.getRow(2).height = 22;

  const sHdr = ws3.getRow(4);
  sHdr.height = 24;
  ['財務統計項目', '筆數', '金額(元)', '備註說明'].forEach((h, idx) => {
    const cell = sHdr.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FF064E3B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
    cell.alignment = { vertical: 'middle', horizontal: idx === 2 ? 'right' : 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF475569' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const activeOrders = orders.filter(o => o.status !== 'cancelled');
  const summaryLines = [
    { label: '有效訂單總營業額', count: activeOrders.length, amount: totalOrderAmountSum, desc: '不含已取消訂單之應收總額', bg: 'FFFFFFFF', fg: 'FF0F172A' },
    { label: '已收總額（實收）', count: activeOrders.length, amount: totalPaidSum, desc: '含信用卡、匯款與現場實收總和', bg: 'FFD1FAE5', fg: 'FF065F46' },
    { label: '未付尾款（應收帳款）', count: activeOrders.filter(o => getOrderFinance(o, paymentLogsMap).balance > 0).length, amount: totalBalanceSum, desc: '尚未結清之待收餘額', bg: totalBalanceSum > 0 ? 'FFFFE4E6' : 'FFFFFFFF', fg: totalBalanceSum > 0 ? 'FF9F1239' : 'FF047857' },
    { label: '實收：信用卡（綠界）', count: flatPayments.filter(p => p.sourceKind === 'cc').length, amount: totalCCSum, desc: '線上刷卡金流紀錄合計', bg: 'FFEDE9FE', fg: 'FF5B21B6' },
    { label: '實收：銀行匯款（對帳+手Key）', count: flatPayments.filter(p => p.sourceKind === 'auto_bank' || p.sourceKind === 'manual_bank').length, amount: totalBankSum, desc: '銀行轉帳對帳匯入與手Key匯款合計', bg: 'FFDBEAFE', fg: 'FF1E40AF' },
    { label: '實收：現場現金（手Key）', count: flatPayments.filter(p => p.sourceKind === 'onsite').length, amount: totalOnsiteSum, desc: '營區現場手Key收款合計', bg: 'FFFEF3C7', fg: 'FF92400E' },
  ];

  summaryLines.forEach((line, i) => {
    const r = ws3.getRow(5 + i);
    r.height = 24;
    [line.label, line.count, line.amount, line.desc].forEach((val, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      cell.value = val;
      cell.font = { name: 'Microsoft JhengHei', size: 10, bold: cIdx === 0 || cIdx === 2, color: { argb: cIdx === 0 || cIdx === 2 ? line.fg : 'FF334155' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cIdx === 0 ? line.bg : 'FFFFFFFF' } };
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

  await downloadWorkbookXlsx(wb, `不遠露營_區間訂單與金流_${scopeLabel}_${fileDateStr}.xlsx`);
}
