import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../lib/supabase';
import OrderModal from './OrderModal';
import EditOrderItemsModal from './EditOrderItemsModal';
import BankReconciliationModal from './BankReconciliationModal';
import { exportOrdersExcel } from '../../utils/exportOrdersExcel';

type Item = {
  id: string;
  name: string;
  category: 'campsite' | 'equipment' | 'service';
  total_quantity?: number;
  price_weekday: number;
  price_holiday: number;
  price_original: number;
  image_url?: string | null;
};

type OrderItem = {
  id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  nf_items: Item;
};

type Order = {
  id: string;
  order_no: string;
  customer_name: string;
  customer_phone: string;
  license_plate: string | null;
  check_in_date: string;
  check_out_date: string;
  total_amount: number;
  status: 'pending' | 'deposit_paid' | 'paid' | 'checked_in' | 'cancelled';
  deposit_amount?: number;
  created_at: string;
  notes: string | null;
  admin_notes: string | null;
  discount_code: string | null;
  discount_amount: number;
  ecpay_trade_no: string | null;
  payment_method: string | null;
  virtual_account: string | null;
  camp_id?: string;
  nf_order_items: OrderItem[];
};

type PaymentLog = {
  id: string;
  order_id: string;
  amount: number;
  payment_type: 'bank_transfer' | 'onsite' | 'credit_card';
  collected_by: string;
  collected_at: string;
  notes: string | null;
};

const parseOrderNotes = (notesStr: string | null) => {
  if (!notesStr) return { email: '', people: '', notes: '' };
  const emailMatch = notesStr.match(/\[Email:\s*(.*?)\]/);
  const peopleMatch = notesStr.match(/\[人數:\s*(.*?)\]/);
  let email = emailMatch ? emailMatch[1] : '';
  if (email.includes('@line.notfar.com') || email.includes('@dummy-line.com')) {
    email = '';
  }
  const people = peopleMatch ? peopleMatch[1] : '';
  const notes = notesStr.replace(/\[Email:\s*.*?\]\s*/, '').replace(/\[人數:\s*.*?\]\s*/, '').trim();
  return { email, people, notes };
};

const formatOrderCompactTime = (raw?: string, orderNo?: string) => {
  if (raw) {
    const d = new Date(raw.endsWith('Z') || raw.includes('+') ? raw : raw + 'Z');
    if (!isNaN(d.getTime())) {
      const currentYear = new Date().getFullYear();
      const year = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      if (year !== currentYear) {
        return `${year.toString().slice(-2)}/${m}/${day} ${hh}:${mm}`;
      }
      return `${m}/${day} ${hh}:${mm}`;
    }
  }
  if (orderNo && orderNo.startsWith('N') && orderNo.length >= 13) {
    const s = orderNo;
    const y = '20' + s.slice(1, 3);
    const m = s.slice(3, 5);
    const d = s.slice(5, 7);
    const hh = s.slice(7, 9);
    const mm = s.slice(9, 11);
    const ss = s.slice(11, 13);
    const date = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
    if (!isNaN(date.getTime())) {
      const currentYear = new Date().getFullYear();
      const year = date.getFullYear();
      const mStr = String(date.getMonth() + 1).padStart(2, '0');
      const dayStr = String(date.getDate()).padStart(2, '0');
      const hhStr = String(date.getHours()).padStart(2, '0');
      const mmStr = String(date.getMinutes()).padStart(2, '0');
      if (year !== currentYear) {
        return `${year.toString().slice(-2)}/${mStr}/${dayStr} ${hhStr}:${mmStr}`;
      }
      return `${mStr}/${dayStr} ${hhStr}:${mmStr}`;
    }
  }
  return '';
};

const formatOrderFullTime = (raw?: string, orderNo?: string) => {
  if (raw) {
    const d = new Date(raw.endsWith('Z') || raw.includes('+') ? raw : raw + 'Z');
    if (!isNaN(d.getTime())) {
      return d.toLocaleString('zh-TW', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: false
      });
    }
  }
  if (orderNo && orderNo.startsWith('N') && orderNo.length >= 13) {
    const s = orderNo;
    const y = '20' + s.slice(1, 3);
    const m = s.slice(3, 5);
    const d = s.slice(5, 7);
    const hh = s.slice(7, 9);
    const mm = s.slice(9, 11);
    const ss = s.slice(11, 13);
    const date = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
    if (!isNaN(date.getTime())) {
      return date.toLocaleString('zh-TW', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: false
      });
    }
  }
  return '';
};

export default function OrdersManager() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'all' | 'pending' | 'overdue' | 'deposit_paid' | 'paid' | 'checked_in' | 'cancelled'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBankReconcileOpen, setIsBankReconcileOpen] = useState(false);
  const [editingFinancialsId, setEditingFinancialsId] = useState<string | null>(null);
  const [financialsForm, setFinancialsForm] = useState({ total_amount: '', deposit_amount: '' });
  const [editingOrderItemsOrder, setEditingOrderItemsOrder] = useState<Order | null>(null);
  const [replyingToOrderId, setReplyingToOrderId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [editingAdminNoteOrderId, setEditingAdminNoteOrderId] = useState<string | null>(null);
  const [adminNoteText, setAdminNoteText] = useState('');
  const [adminRole, setAdminRole] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [paymentLogs, setPaymentLogs] = useState<Record<string, PaymentLog[]>>({});
  const [viewingLogsOrder, setViewingLogsOrder] = useState<Order | null>(null);
  const [onsitePaymentOrderId, setOnsitePaymentOrderId] = useState<string | null>(null);
  const [editingCustomerOrderId, setEditingCustomerOrderId] = useState<string | null>(null);
  const [customerEditForm, setCustomerEditForm] = useState({
    customer_name: '',
    customer_phone: '',
    email: '',
    adults: '2',
    children: '0',
    notes: ''
  });
  const getLocalDateTimeString = () => {
    const now = new Date();
    const tzOffset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - tzOffset).toISOString().slice(0, 16);
  };

  const [onsiteAmount, setOnsiteAmount] = useState('');
  const [onsiteNotes, setOnsiteNotes] = useState('');
  const [onsiteCollectedAt, setOnsiteCollectedAt] = useState('');
  const [isSubmittingOnsite, setIsSubmittingOnsite] = useState(false);
  const [onlinePaymentOrderId, setOnlinePaymentOrderId] = useState<string | null>(null);
  const [onlinePaymentType, setOnlinePaymentType] = useState<'credit_card' | 'bank_transfer'>('bank_transfer');
  const [onlinePaymentAmount, setOnlinePaymentAmount] = useState('');
  const [onlinePaymentCollectedAt, setOnlinePaymentCollectedAt] = useState('');
  const [isSubmittingOnline, setIsSubmittingOnline] = useState(false);

  // 📥 匯出設定 Modal 狀態
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportScope, setExportScope] = useState<'future' | 'past' | 'filtered' | 'custom_range' | 'all'>('future');
  const [exportRangeStart, setExportRangeStart] = useState<string>('');
  const [exportRangeEnd, setExportRangeEnd] = useState<string>('');
  const [exportExcludeCancelled, setExportExcludeCancelled] = useState(true);
  const [exportMultiRow, setExportMultiRow] = useState(true);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // 卡片更多功能選單 (⋯)
  const [activeMenuOrderId, setActiveMenuOrderId] = useState<string | null>(null);

  const getInitialTodayStr = () => new Date(new Date().getTime() + 8 * 3600000).toISOString().split('T')[0];

  const [selectedMonth, setSelectedMonth] = useState<string>('future');
  const [startDate, setStartDate] = useState<string>(getInitialTodayStr());
  const [endDate, setEndDate] = useState<string>('');

  const getMonthsList = () => {
    const list = [];
    const date = new Date(new Date().getTime() + 8 * 3600000);
    // 包含未來 6 個月至過去 12 個月
    date.setMonth(date.getMonth() + 6);
    for (let i = 0; i < 19; i++) {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      list.push(`${year}-${month}`);
      date.setMonth(date.getMonth() - 1);
    }
    return list;
  };

  const handleMonthChange = (monthVal: string) => {
    setSelectedMonth(monthVal);
    const now = new Date(new Date().getTime() + 8 * 3600000);
    const todayStr = now.toISOString().split('T')[0];
    const yesterday = new Date(new Date().getTime() + 8 * 3600000);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0];

    if (monthVal === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (monthVal === 'future') {
      // 未來：今日及未來所有訂單（接待、備料、排房）
      setStartDate(todayStr);
      setEndDate('');
    } else if (monthVal === 'past') {
      // 過去：昨天以前的所有歷史訂單（查帳、對帳）
      setStartDate('');
      setEndDate(yesterdayStr);
    } else {
      const [yearStr, monthStr] = monthVal.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      const firstDay = `${year}-${String(month).padStart(2, '0')}-01`;
      const lastDayNum = new Date(year, month, 0).getDate();
      const lastDay = `${year}-${String(month).padStart(2, '0')}-${String(lastDayNum).padStart(2, '0')}`;
      setStartDate(firstDay);
      setEndDate(lastDay);
    }
  };

  const fetchOrders = async () => {
    setLoading(true);
    const campId = localStorage.getItem('camp_id');

    const { data, error } = await supabase
      .from('nf_orders')
      .select(`
        *,
        nf_order_items (
          *,
          nf_items (*)
        )
      `)
      .eq('camp_id', campId)
      .order('check_in_date', { ascending: true });

    if (error) {
      console.error('Error fetching orders:', error);
    } else {
      setOrders(data || []);

      // 撈金流明細（只撈此營區的訂單）
      if (data && data.length > 0) {
        const orderIds = data.map(o => o.id);
        const { data: logs } = await supabase
          .from('nf_payment_logs')
          .select('*')
          .in('order_id', orderIds)
          .order('collected_at', { ascending: true });

        if (logs) {
          const grouped: Record<string, PaymentLog[]> = {};
          logs.forEach((log: PaymentLog) => {
            if (!grouped[log.order_id]) grouped[log.order_id] = [];
            grouped[log.order_id].push(log);
          });
          setPaymentLogs(grouped);
        }
      }
    }

    setLoading(false);
  };

  useEffect(() => {
    fetchOrders();
    setAdminRole(localStorage.getItem('admin_role') || 'viewer');
    setAdminEmail(localStorage.getItem('admin_email') || '');

    // 解析 URL search 參數（方便從庫存行事曆一鍵跳轉過來）
    const urlParams = new URLSearchParams(window.location.search);
    const searchParam = urlParams.get('search');
    const dateParam = urlParams.get('date');

    if (searchParam) {
      setSearchTerm(searchParam);
      setSelectedMonth('all');
      setStartDate('');
      setEndDate('');
    }
    if (dateParam) {
      setStartDate(dateParam);
      setEndDate(dateParam);
      setSelectedMonth('custom');
    }
  }, []);

  const updateOrderStatus = async (orderId: string, newStatus: 'pending' | 'deposit_paid' | 'paid' | 'checked_in' | 'cancelled') => {
    if (!confirm(`確定要將此訂單標記為「${newStatus === 'paid' ? '已付款' : newStatus === 'cancelled' ? '已取消' : newStatus === 'checked_in' ? '已報到' : '狀態變更'}」嗎？`)) return;

    const orderToUpdate = orders.find(o => o.id === orderId);

    // 如果是取消訂單，退還庫存
    if (newStatus === 'cancelled') {
      if (orderToUpdate && orderToUpdate.status !== 'cancelled') {
        const start = new Date(orderToUpdate.check_in_date);
        const end = new Date(orderToUpdate.check_out_date);
        
        for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
          const dateStr = d.toISOString().split('T')[0];
          const isFirstNight = d.getTime() === start.getTime();
          
          for (const oi of orderToUpdate.nf_order_items) {
            const isSingleTime = oi.nf_items?.category === 'service' && (oi.nf_items?.name.includes('單次') || oi.nf_items?.name.includes('次計費'));
            if (isSingleTime && !isFirstNight) continue;

            const { data: inv } = await supabase
              .from('nf_inventory')
              .select('id, booked_quantity')
              .eq('date', dateStr)
              .eq('item_id', oi.item_id)
              .single();
              
            if (inv && inv.booked_quantity > 0) {
              await supabase
                .from('nf_inventory')
                .update({ booked_quantity: Math.max(0, inv.booked_quantity - oi.quantity) })
                .eq('id', inv.id);
            }
          }
        }
      }
    } else if (orderToUpdate && orderToUpdate.status === 'cancelled') {
      // 從「已取消」恢復成有效訂單前，先檢查庫存是否足夠
      const start = new Date(orderToUpdate.check_in_date);
      const end = new Date(orderToUpdate.check_out_date);
      const campId = localStorage.getItem('camp_id');

      const { data: campItems } = await supabase
        .from('nf_items')
        .select('id, name, total_quantity')
        .eq('camp_id', campId);
      const itemTotalMap = new Map((campItems || []).map(i => [i.id, i]));

      const shortageWarnings: string[] = [];
      const restorePlan: { dateStr: string; itemId: string; quantity: number; existingInvId: string | null; existingBooked: number }[] = [];

      for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
        const dateStr = d.toISOString().split('T')[0];
        const isFirstNight = d.getTime() === start.getTime();
        
        for (const oi of orderToUpdate.nf_order_items) {
          const isSingleTime = oi.nf_items?.category === 'service' && (oi.nf_items?.name.includes('單次') || oi.nf_items?.name.includes('次計費'));
          if (isSingleTime && !isFirstNight) continue;

          const { data: inv } = await supabase
            .from('nf_inventory')
            .select('id, booked_quantity, override_quantity')
            .eq('date', dateStr)
            .eq('item_id', oi.item_id)
            .maybeSingle();

          const itemInfo = itemTotalMap.get(oi.item_id);
          const capacity = (inv?.override_quantity !== null && inv?.override_quantity !== undefined)
            ? inv.override_quantity
            : (itemInfo?.total_quantity ?? oi.nf_items?.total_quantity ?? 0);
          const currentBooked = inv?.booked_quantity || 0;
          const remaining = capacity - currentBooked;

          if (oi.quantity > remaining) {
            shortageWarnings.push(`・${dateStr}「${oi.nf_items?.name || itemInfo?.name || '項目'}」剩餘 ${Math.max(0, remaining)}，需恢復 ${oi.quantity}`);
          }

          restorePlan.push({
            dateStr,
            itemId: oi.item_id,
            quantity: oi.quantity,
            existingInvId: inv?.id || null,
            existingBooked: currentBooked,
          });
        }
      }

      if (shortageWarnings.length > 0) {
        const forceRestore = confirm(
          `⚠️ 庫存不足警告！以下日期恢復此訂單將會超賣：\n\n${shortageWarnings.join('\n')}\n\n確定仍要強制恢復訂單並扣回庫存嗎？`
        );
        if (!forceRestore) return;
      }

      // 重新扣回庫存（若當日尚無紀錄則新建）
      for (const step of restorePlan) {
        if (step.existingInvId) {
          await supabase
            .from('nf_inventory')
            .update({ booked_quantity: step.existingBooked + step.quantity })
            .eq('id', step.existingInvId);
        } else {
          await supabase
            .from('nf_inventory')
            .insert([{
              date: step.dateStr,
              item_id: step.itemId,
              booked_quantity: step.quantity,
            }]);
        }
      }
    }
    let updateData: any = { status: newStatus };
    // 如果手動標記為「已付款」，我們順便把「已收定金」直接填滿為「總金額」，確保資料的一致性
    if (newStatus === 'paid' && orderToUpdate) {
      updateData.deposit_amount = orderToUpdate.total_amount;
    }

    const { error } = await supabase
      .from('nf_orders')
      .update(updateData)
      .eq('id', orderId);

    if (error) {
      alert('更新失敗: ' + error.message);
    } else {
      fetchOrders();
      try {
        const actionType = newStatus === 'cancelled' ? 'cancelled' : 'status_update';
        const updatedOrder = { ...orderToUpdate, ...updateData };
        fetch('/api/send-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actionType, orderData: updatedOrder, updateReason: '已更改訂單狀態' })
        });
      } catch (e) { console.error('Email error', e); }
    }
  };

  const deleteOrder = async (orderId: string) => {
    if (!confirm('警告：確定要刪除這筆訂單嗎？此動作無法復原！(通常建議使用「取消訂單」保留紀錄)')) return;
    
    // 找出這筆訂單
    const order = orders.find(o => o.id === orderId);
    if (!order) return;

    // 如果訂單尚未取消，強制退還庫存
    if (order.status !== 'cancelled') {
      const start = new Date(order.check_in_date);
      const end = new Date(order.check_out_date);
      
      for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
        const dateStr = d.toISOString().split('T')[0];
        const isFirstNight = d.getTime() === start.getTime();

        for (const oi of order.nf_order_items) {
          const isSingleTime = oi.nf_items?.category === 'service' && (oi.nf_items?.name.includes('單次') || oi.nf_items?.name.includes('次計費'));
          if (isSingleTime && !isFirstNight) continue;

          const { data: inv } = await supabase
            .from('nf_inventory')
            .select('id, booked_quantity')
            .eq('date', dateStr)
            .eq('item_id', oi.item_id)
            .single();
            
          if (inv && inv.booked_quantity > 0) {
            await supabase
              .from('nf_inventory')
              .update({ booked_quantity: Math.max(0, inv.booked_quantity - oi.quantity) })
              .eq('id', inv.id);
          }
        }
      }
    }

    // 先刪除關聯的訂單明細 (避免 Foreign Key 阻擋)
    await supabase.from('nf_order_items').delete().eq('order_id', orderId);

    // 最後刪除主訂單
    const { error } = await supabase
      .from('nf_orders')
      .delete()
      .eq('id', orderId);

    if (error) {
      alert('刪除失敗: ' + error.message);
    } else {
      fetchOrders();
    }
  };

  const submitReply = async (orderId: string, currentNote: string | null) => {
    if (!replyText.trim()) return;
    setIsSubmittingReply(true);
    const newNote = (currentNote || '') + (currentNote ? '\n\n' : '') + '[店家回覆]：' + replyText.trim();
    const { error } = await supabase.from('nf_orders').update({ notes: newNote }).eq('id', orderId);
    setIsSubmittingReply(false);
    
    if (error) {
      alert('更新失敗');
    } else {
      setReplyingToOrderId(null);
      setReplyText('');
      fetchOrders();
      try {
        const currentOrder = orders.find(o => o.id === orderId);
        if (currentOrder) {
          const updatedOrder = { ...currentOrder, notes: newNote };
          fetch('/api/send-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ actionType: 'status_update', orderData: updatedOrder, updateReason: '已新增店家回覆' })
          });
        }
      } catch (e) { console.error('Email error', e); }
    }
  };

  const submitAdminNote = async (orderId: string) => {
    setIsSubmittingReply(true);
    const { error } = await supabase.from('nf_orders').update({ admin_notes: adminNoteText }).eq('id', orderId);
    setIsSubmittingReply(false);
    
    if (error) {
      alert('更新失敗');
    } else {
      setEditingAdminNoteOrderId(null);
      setAdminNoteText('');
      fetchOrders();
    }
  };

  const openFinancialsModal = (order: Order) => {
    // 如果是已付款狀態且沒有設定定金，代表他付了全額，我們把原本的總額當作已付定金帶入
    let paidAmount = order.deposit_amount || 0;
    if (paidAmount === 0 && (order.status === 'paid' || order.status === 'checked_in')) {
      paidAmount = order.total_amount;
    }

    setFinancialsForm({
      total_amount: order.total_amount?.toString() || '0',
      deposit_amount: paidAmount.toString()
    });
    setEditingFinancialsId(order.id);
  };

  const saveFinancials = async () => {
    if (!editingFinancialsId) return;
    const total = parseInt(financialsForm.total_amount) || 0;
    const deposit = parseInt(financialsForm.deposit_amount) || 0;
    const newStatus = deposit > 0 && deposit < total ? 'deposit_paid' : (deposit >= total ? 'paid' : 'pending');

    const currentOrder = orders.find(o => o.id === editingFinancialsId);
    let finalStatus = currentOrder?.status;
    // 如果原本是已取消或已報到，我們不改他的狀態，只改金額
    if (finalStatus !== 'cancelled' && finalStatus !== 'checked_in') {
      finalStatus = newStatus as any;
    }

    const { error } = await supabase
      .from('nf_orders')
      .update({ total_amount: total, deposit_amount: deposit, status: finalStatus })
      .eq('id', editingFinancialsId);

    if (error) {
      alert('更新金額失敗：' + error.message);
    } else {
      fetchOrders();
      setEditingFinancialsId(null);
      try {
        const updatedOrder = { ...currentOrder, total_amount: total, deposit_amount: deposit, status: finalStatus };
        fetch('/api/send-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actionType: 'status_update', orderData: updatedOrder, updateReason: '已更新訂單金額' })
        });
      } catch (e) { console.error('Email error', e); }
    }
  };

  // 現場收款處理
  const submitOnsitePayment = async () => {
    if (!onsitePaymentOrderId) return;
    const amount = parseInt(onsiteAmount);
    if (!amount || amount === 0) {
      alert('請輸入有效的金額（正數收款、負數沖正）');
      return;
    }

    const order = orders.find(o => o.id === onsitePaymentOrderId);
    if (order) {
      const totalPaid = getOrderOnlineAmount(order.id) + getOrderOnsiteAmount(order.id) + (order.deposit_amount || 0);
      const newTotalPaid = totalPaid + amount;

      // 退款（負數）時檢查會不會退超過已收總額
      if (amount < 0 && newTotalPaid < 0) {
        alert(`⚠️ 退款不能超過已收總額 NT$ ${totalPaid.toLocaleString()}`);
        return;
      }
    }

    setIsSubmittingOnsite(true);

    const insertPayload: any = {
      order_id: onsitePaymentOrderId,
      amount,
      payment_type: 'onsite',
      collected_by: adminEmail,
      notes: onsiteNotes.trim() || null
    };
    if (onsiteCollectedAt) {
      insertPayload.collected_at = new Date(onsiteCollectedAt).toISOString();
    }

    const { error } = await supabase
      .from('nf_payment_logs')
      .insert(insertPayload);

    setIsSubmittingOnsite(false);
    if (error) {
      alert('現場收款紀錄失敗：' + error.message);
      return;
    }

    // DB Trigger 會自動更新 deposit_amount & status
    setOnsitePaymentOrderId(null);
    setOnsiteAmount('');
    setOnsiteNotes('');
    setOnsiteCollectedAt('');
    fetchOrders();
  };

  const getPaymentLogs = (orderId: string): PaymentLog[] => {
    return paymentLogs[orderId] || [];
  };

  // 所有線上付款（信用卡 + 匯款）
  const getOrderOnlineAmount = (orderId: string): number => {
    return getPaymentLogs(orderId)
      .filter(l => l.payment_type === 'bank_transfer' || l.payment_type === 'credit_card')
      .reduce((sum, l) => sum + l.amount, 0);
  };

  // 現場收款
  const getOrderOnsiteAmount = (orderId: string): number => {
    return getPaymentLogs(orderId)
      .filter(l => l.payment_type === 'onsite')
      .reduce((sum, l) => sum + l.amount, 0);
  };

  // 線上付款（信用卡／匯款）
  const submitOnlinePayment = async () => {
    if (!onlinePaymentOrderId) return;
    const amount = parseInt(onlinePaymentAmount);
    if (!amount || amount === 0) {
      alert('請輸入有效的金額（正數收款、負數沖正）');
      return;
    }

    const order = orders.find(o => o.id === onlinePaymentOrderId);
    if (!order) return;

    let totalFromLogs = getOrderOnlineAmount(order.id) + getOrderOnsiteAmount(order.id);
    const deposit = order.deposit_amount || 0;
    const effectiveTotal = Math.max(deposit, totalFromLogs);
    const newTotalPaid = effectiveTotal + amount;

    // 退款時檢查
    if (amount < 0 && newTotalPaid < 0) {
      alert(`⚠️ 退款不能超過已收總額 NT$ ${effectiveTotal.toLocaleString()}`);
      return;
    }

    setIsSubmittingOnline(true);

    const insertPayload: any = {
      order_id: onlinePaymentOrderId,
      amount,
      payment_type: onlinePaymentType,
      collected_by: adminEmail,
      notes: null
    };
    if (onlinePaymentCollectedAt) {
      insertPayload.collected_at = new Date(onlinePaymentCollectedAt).toISOString();
    }

    const { error: logError } = await supabase.from('nf_payment_logs').insert(insertPayload);

    if (logError) {
      alert('線上付款紀錄失敗：' + logError.message);
      setIsSubmittingOnline(false);
      return;
    }

    // DB Trigger 會自動更新 deposit_amount & status
    setIsSubmittingOnline(false);
    setOnlinePaymentOrderId(null);
    setOnlinePaymentAmount('');
    setOnlinePaymentCollectedAt('');
    fetchOrders();
  };

  const isOrderPinned = (order: Order) => {
    return Boolean(
      (order as any).is_pinned || 
      (order.admin_notes && (order.admin_notes.includes('[📌特約保留]') || order.admin_notes.includes('特約保留') || order.admin_notes.includes('包場保留'))) ||
      (order.notes && (order.notes.includes('[📌特約保留]') || order.notes.includes('包場保留')))
    );
  };

  const togglePinOrder = async (order: Order) => {
    const currentPinned = isOrderPinned(order);
    const newPinned = !currentPinned;
    let newAdminNotes = order.admin_notes || '';

    if (newPinned) {
      newAdminNotes = `[📌特約保留] ${newAdminNotes}`.trim();
    } else {
      newAdminNotes = newAdminNotes.replace(/\[📌特約保留\]\s*/g, '').replace(/特約保留\s*/g, '').trim();
    }

    const { error } = await supabase
      .from('nf_orders')
      .update({ admin_notes: newAdminNotes })
      .eq('id', order.id);

    if (error) {
      alert('切換特約保留失敗: ' + error.message);
    } else {
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, admin_notes: newAdminNotes } : o));
    }
  };

  const filteredOrders = orders.filter(order => {
    // 1. 日期範圍篩選
    if (startDate && order.check_in_date < startDate) return false;
    if (endDate && order.check_in_date > endDate) return false;

    // 2. 狀態篩選
    const todayStr = new Date(new Date().getTime() + 8 * 3600000).toISOString().split('T')[0];
    
    let matchesStatus = false;
    if (activeTab === 'all') {
      matchesStatus = true;
    } else if (activeTab === 'pending') {
      // 待付款：入住日期在今天或未來
      matchesStatus = order.status === 'pending' && (order.check_in_date >= todayStr || isOrderPinned(order));
    } else if (activeTab === 'overdue') {
      // 已逾期：入住日期在今天之前且非特約保留
      matchesStatus = order.status === 'pending' && order.check_in_date < todayStr && !isOrderPinned(order);
    } else {
      matchesStatus = order.status === activeTab;
    }

    // 3. 關鍵字搜尋 (支援：訂單編號、姓名、電話、入住/退房日期、虛擬帳號、車牌、備註)
    const term = searchTerm.trim().toLowerCase();
    const cleanTerm = term.replace(/[\s-]/g, '');
    const cleanVa = (order.virtual_account || '').replace(/[\s-]/g, '').toLowerCase();

    const matchesSearch = term === '' || 
      order.order_no.toLowerCase().includes(term) || 
      order.customer_name.toLowerCase().includes(term) ||
      order.customer_phone.includes(term) ||
      order.check_in_date.includes(term) ||
      order.check_out_date.includes(term) ||
      (cleanTerm !== '' && cleanVa.includes(cleanTerm)) ||
      (order.license_plate && order.license_plate.toLowerCase().includes(term)) ||
      (order.notes && order.notes.toLowerCase().includes(term)) ||
      (order.admin_notes && order.admin_notes.toLowerCase().includes(term));
      
    return matchesStatus && matchesSearch;
  });

  const stats = useMemo(() => {
    let creditCardTotal = 0;
    let bankTransferTotal = 0;
    let onsiteTotal = 0;
    let receivableTotal = 0;
    let totalAmountSum = 0;

    filteredOrders.forEach(order => {
      // 只有非取消的訂單計算總金額與應收
      if (order.status !== 'cancelled') {
        totalAmountSum += order.total_amount;
        receivableTotal += Math.max(0, order.total_amount - (order.deposit_amount || 0));
      }

      // 金流加總
      const logs = paymentLogs[order.id] || [];
      logs.forEach(log => {
        if (log.payment_type === 'credit_card') {
          creditCardTotal += log.amount;
        } else if (log.payment_type === 'bank_transfer') {
          bankTransferTotal += log.amount;
        } else if (log.payment_type === 'onsite') {
          onsiteTotal += log.amount;
        } else {
          onsiteTotal += log.amount;
        }
      });
    });

    const receivedTotal = creditCardTotal + bankTransferTotal + onsiteTotal;

    return {
      totalAmountSum,
      creditCardTotal,
      bankTransferTotal,
      onsiteTotal,
      receivedTotal,
      receivableTotal
    };
  }, [filteredOrders, paymentLogs]);

  const sortedOrders = useMemo(() => {
    const todayStr = new Date(new Date().getTime() + 8 * 3600000).toISOString().split('T')[0];
    return [...filteredOrders].sort((a, b) => {
      // 若是在「過去/歷史訂單」檢視模式，由新到舊 (DESC) 排序，最靠近昨天的在最上方
      if (selectedMonth === 'past') {
        return b.check_in_date.localeCompare(a.check_in_date);
      }

      const aIsOverdue = a.status === 'pending' && a.check_in_date < todayStr;
      const bIsOverdue = b.status === 'pending' && b.check_in_date < todayStr;
      const aIsCancelled = a.status === 'cancelled';
      const bIsCancelled = b.status === 'cancelled';

      const aIsEnd = aIsOverdue || aIsCancelled;
      const bIsEnd = bIsOverdue || bIsCancelled;

      if (aIsEnd && !bIsEnd) return 1;
      if (!aIsEnd && bIsEnd) return -1;
      
      return a.check_in_date.localeCompare(b.check_in_date);
    });
  }, [filteredOrders, selectedMonth]);

  const getStatusBadge = (status: string, checkInDate: string, order?: Order) => {
    const todayStr = new Date(new Date().getTime() + 8 * 3600000).toISOString().split('T')[0];
    const isPinned = order ? isOrderPinned(order) : false;

    switch (status) {
      case 'paid': return <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-emerald-100 text-emerald-700 rounded-full text-xs font-bold border border-emerald-200">已付款</span>;
      case 'deposit_paid': return <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-teal-100 text-teal-700 rounded-full text-xs font-bold border border-teal-200 shadow-sm">🪙 已付定金</span>;
      case 'checked_in': return <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-xs font-bold border border-blue-200">✅ 已報到</span>;
      case 'pending': {
        const isOverdue = checkInDate < todayStr && !isPinned;
        return isOverdue ? (
          <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-rose-100 text-rose-700 rounded-full text-xs font-bold border border-rose-200">已逾期</span>
        ) : (
          <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-amber-100 text-amber-700 rounded-full text-xs font-bold border border-amber-200">待付款</span>
        );
      }
      case 'cancelled': return <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-rose-100 text-rose-700 rounded-full text-xs font-bold border border-rose-200">已取消</span>;
      default: return null;
    }
  };

  const escapeCsvCell = (val: any): string => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  // 預估即時筆數與品項行數
  const currentExportOrders = useMemo(() => {
    const now = new Date(new Date().getTime() + 8 * 3600000);
    const todayStr = now.toISOString().split('T')[0];
    let list: Order[] = [];

    if (exportScope === 'future') {
      list = orders.filter(o => o.check_in_date >= todayStr);
    } else if (exportScope === 'past') {
      list = orders.filter(o => o.check_in_date < todayStr);
    } else if (exportScope === 'filtered') {
      list = filteredOrders;
    } else if (exportScope === 'custom_range') {
      list = orders.filter(o => {
        if (exportRangeStart && o.check_in_date < exportRangeStart) return false;
        if (exportRangeEnd && o.check_in_date > exportRangeEnd) return false;
        return true;
      });
    } else {
      list = orders;
    }

    if (exportExcludeCancelled) {
      list = list.filter(o => o.status !== 'cancelled');
    }
    return list;
  }, [orders, filteredOrders, exportScope, exportRangeStart, exportRangeEnd, exportExcludeCancelled]);

  const estimatedExportRows = useMemo(() => {
    if (!exportMultiRow) return currentExportOrders.length;
    return currentExportOrders.reduce((sum, o) => sum + Math.max(1, (o.nf_order_items?.length || 0)), 0);
  }, [currentExportOrders, exportMultiRow]);

  const exportCounts = useMemo(() => {
    const now = new Date(new Date().getTime() + 8 * 3600000);
    const todayStr = now.toISOString().split('T')[0];
    const filterFn = (o: Order) => !exportExcludeCancelled || o.status !== 'cancelled';
    return {
      future: orders.filter(o => o.check_in_date >= todayStr && filterFn(o)).length,
      past: orders.filter(o => o.check_in_date < todayStr && filterFn(o)).length,
      filtered: filteredOrders.filter(filterFn).length,
      custom_range: orders.filter(o => {
        if (!filterFn(o)) return false;
        if (exportRangeStart && o.check_in_date < exportRangeStart) return false;
        if (exportRangeEnd && o.check_in_date > exportRangeEnd) return false;
        return true;
      }).length,
      all: orders.filter(filterFn).length,
    };
  }, [orders, filteredOrders, exportRangeStart, exportRangeEnd, exportExcludeCancelled]);

  const getExportScopeLabel = () => {
    if (exportScope === 'past') return '歷史過往訂單';
    if (exportScope === 'filtered') return '畫面篩選訂單';
    if (exportScope === 'custom_range') {
      const s = exportRangeStart || '起初';
      const e = exportRangeEnd || '最新';
      return `${s}~${e}`;
    }
    if (exportScope === 'all') return '全時段所有訂單';
    return '未來預訂訂單';
  };

  const executeExportExcel = async () => {
    if (currentExportOrders.length === 0) return;
    setIsExportingExcel(true);
    try {
      await exportOrdersExcel({
        orders: currentExportOrders,
        paymentLogsMap: paymentLogs,
        scopeLabel: getExportScopeLabel(),
        multiRow: exportMultiRow,
      });
      setShowExportModal(false);
    } catch (err: any) {
      console.error('匯出訂單 Excel 失敗:', err);
      alert('匯出 Excel 失敗：' + (err?.message || '未知錯誤'));
    } finally {
      setIsExportingExcel(false);
    }
  };

  const executeExportCSV = () => {
    const now = new Date(new Date().getTime() + 8 * 3600000);
    const todayStr = now.toISOString().split('T')[0];

    const scopeLabel = getExportScopeLabel();

    const headers = [
      '訂單編號', '訂購人姓名', '聯絡電話', '車牌號碼', '入住日期', '退房日期', '訂單狀態', 
      '訂購明細',
      '總金額(元)', '已收金額(元)', '未付尾款(元)', 
      '實收-信用卡(元)', '實收-匯款(元)', '實收-現場(元)',
      '金流筆數', '金流交易明細與經手人',
      '虛擬匯款帳號', '客人備註', '營主內部備註', '折扣碼', '折扣金額', '下單時間'
    ];

    let totalAmountSum = 0;
    let receivedTotal = 0;
    let receivableTotal = 0;
    let creditCardTotal = 0;
    let bankTransferTotal = 0;
    let onsiteTotal = 0;

    const rows: (string | number)[][] = [];

    currentExportOrders.forEach(order => {
      let creditCard = 0;
      let bankTransfer = 0;
      let onsite = 0;
      
      const logs = paymentLogs[order.id] || [];
      logs.forEach(log => {
        if (log.payment_type === 'credit_card') {
          creditCard += log.amount;
        } else if (log.payment_type === 'bank_transfer') {
          bankTransfer += log.amount;
        } else if (log.payment_type === 'onsite') {
          onsite += log.amount;
        } else {
          onsite += log.amount;
        }
      });
      
      const received = creditCard + bankTransfer + onsite;
      const receivable = order.status === 'cancelled' ? 0 : Math.max(0, order.total_amount - received);

      if (order.status !== 'cancelled') {
        totalAmountSum += order.total_amount;
        receivedTotal += received;
        receivableTotal += receivable;
        creditCardTotal += creditCard;
        bankTransferTotal += bankTransfer;
        onsiteTotal += onsite;
      }
      
      const statusText = order.status === 'paid' ? '已付款' : order.status === 'deposit_paid' ? '已付定金' : order.status === 'pending' ? (order.check_in_date < todayStr ? '已逾期' : '待付款') : order.status === 'checked_in' ? '已報到' : '已取消';

      const logsCountStr = `${logs.length} 筆`;
      const logsDetailStr = logs.length === 0 ? '無收款紀錄' : logs.map((log, idx) => {
        const typeStr = log.payment_type === 'onsite' ? '現場' : log.payment_type === 'credit_card' ? '信用卡' : '轉帳';
        const timeStr = log.collected_at ? new Date(log.collected_at).toLocaleString('zh-TW') : '';
        const collector = log.collected_by || '系統';
        const noteStr = log.notes ? ` (備註:${log.notes})` : '';
        return `[#${idx + 1}] ${timeStr} ${typeStr} NT$${log.amount} (經手:${collector})${noteStr}`;
      }).join(' | ');

      const orderItems = order.nf_order_items || [];

      if (!exportMultiRow || orderItems.length <= 1) {
        const itemStr = orderItems.map(it => `${it.nf_items?.name || '未知品項'} x ${it.quantity}`).join('、') || '無明細';
        rows.push([
          order.order_no,
          order.customer_name,
          order.customer_phone,
          order.license_plate || '',
          order.check_in_date,
          order.check_out_date,
          statusText,
          itemStr,
          order.total_amount,
          received,
          receivable,
          creditCard,
          bankTransfer,
          onsite,
          logsCountStr,
          logsDetailStr,
          order.virtual_account || '',
          order.notes || '',
          order.admin_notes || '',
          order.discount_code || '',
          order.discount_amount || 0,
          new Date(order.created_at).toLocaleString('zh-TW')
        ]);
      } else {
        // 多列呈現：同一訂單多個品項分別成行
        orderItems.forEach((it, idx) => {
          const itemStr = `${it.nf_items?.name || '未知品項'} x ${it.quantity}`;
          if (idx === 0) {
            rows.push([
              order.order_no,
              order.customer_name,
              order.customer_phone,
              order.license_plate || '',
              order.check_in_date,
              order.check_out_date,
              statusText,
              itemStr,
              order.total_amount,
              received,
              receivable,
              creditCard,
              bankTransfer,
              onsite,
              logsCountStr,
              logsDetailStr,
              order.virtual_account || '',
              order.notes || '',
              order.admin_notes || '',
              order.discount_code || '',
              order.discount_amount || 0,
              new Date(order.created_at).toLocaleString('zh-TW')
            ]);
          } else {
            // 後續項目列：保留訂單基本資料以便 Excel 排序/篩選，金額為空避免在 Excel 加總時重複計算
            rows.push([
              order.order_no,
              order.customer_name,
              order.customer_phone,
              order.license_plate || '',
              order.check_in_date,
              order.check_out_date,
              statusText,
              itemStr,
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              ''
            ]);
          }
        });
      }
    });

    // 加上財務匯總報表資訊於底部
    const summaryRows = [
      [`【${scopeLabel} 財務加總報表】`],
      ['匯出訂單筆數', `${currentExportOrders.length} 筆`],
      ['總營業額 (訂單總額)', `${totalAmountSum} 元`],
      ['已收總額 (實收營收)', `${receivedTotal} 元`],
      ['未付尾款 (應收帳款)', `${receivableTotal} 元`],
      ['實收：信用卡 (綠界)', `${creditCardTotal} 元`],
      ['實收：虛擬匯款', `${bankTransferTotal} 元`],
      ['實收：現場/現金', `${onsiteTotal} 元`]
    ];

    const allCsvLines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map(row => row.map(escapeCsvCell).join(',')),
      '',
      ...summaryRows.map(row => row.map(escapeCsvCell).join(','))
    ];

    const csvContent = '\uFEFF' + allCsvLines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `不遠露營_${scopeLabel}_${todayStr.replace(/-/g, '')}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setShowExportModal(false);
  };

  return (
    <div className="bg-white md:rounded-2xl shadow-sm border border-stone-200 flex flex-col w-full min-h-full">
      
      {/* 整個列表、搜尋、時間篩選及統計放入主容器，由外層版面統一平滑滾動 */}
      <div className="flex-1 bg-stone-50 md:rounded-2xl flex flex-col">
        
        {/* Row 1: 搜尋、時間篩選、手動接單與匯出 */}
        <div className="p-3.5 md:p-6 pb-3 md:pb-3.5 bg-white md:rounded-t-2xl border-b border-stone-100 flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-3 shrink-0">
          {/* 左側：搜尋 + 時間篩選 */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 md:gap-2.5 flex-1 min-w-0">
            {/* 搜尋框 */}
            <div className="relative w-full sm:w-52 lg:w-60 shrink-0">
              <input 
                type="text" 
                placeholder="搜尋姓名、電話、帳號、車牌..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-7 py-1.5 bg-stone-50 border border-stone-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 transition-all h-[36px] md:h-[34px]"
              />
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50 text-xs">🔍</span>
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 text-xs font-bold"
                  title="清除搜尋"
                >
                  ✕
                </button>
              )}
            </div>

            {/* 快速時間區間 / 選月 與 自訂日期範圍 */}
            <div className="flex items-center gap-2 w-full sm:w-auto flex-1 min-w-0">
              <select
                value={selectedMonth}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="flex-1 sm:flex-initial bg-stone-50 border border-stone-200 rounded-lg text-xs px-2.5 py-1.5 font-bold text-stone-700 focus:outline-none focus:ring-2 focus:ring-amber-500/50 h-[36px] md:h-[34px] cursor-pointer min-w-0 truncate"
              >
                <option value="future">🔮 未來訂單 (包括今天)</option>
                <option value="all">🌐 全部訂單 (所有月份)</option>
                <option value="past">📜 過去訂單 (昨天以前)</option>
                <option value="custom" disabled hidden>自訂區間</option>
                <optgroup label="── 📅 指定月份 ──">
                  {getMonthsList().map(m => (
                    <option key={m} value={m}>{m.replace('-', '年 ')}月</option>
                  ))}
                </optgroup>
              </select>

              {/* 自訂日期範圍 (使用單一框與 border-none 設計以節省空間) */}
              <div className="flex items-center gap-1 bg-stone-50 border border-stone-200 rounded-lg px-2 h-[36px] md:h-[34px] focus-within:ring-2 focus-within:ring-amber-500/50 focus-within:border-amber-500 transition-all shrink-0">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setSelectedMonth('custom');
                  }}
                  className="bg-transparent border-none text-xs p-0 focus:ring-0 outline-none w-[96px] sm:w-[112px] text-stone-700 cursor-pointer"
                />
                <span className="text-stone-400 text-xs px-0.5">~</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setSelectedMonth('custom');
                  }}
                  className="bg-transparent border-none text-xs p-0 focus:ring-0 outline-none w-[96px] sm:w-[112px] text-stone-700 cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* 右側：銀行對帳、匯出與手動接單按鈕 (手機上 3 等分整齊滿版，電腦維持靠右 flex 排列) */}
          <div className="grid grid-cols-3 gap-2 w-full md:w-auto md:flex md:items-center md:gap-2.5 shrink-0 pt-0.5 md:pt-0">
            <button 
              onClick={() => setIsBankReconcileOpen(true)}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-2 sm:px-4 py-2 rounded-lg font-bold text-xs sm:text-sm tracking-tight sm:tracking-wider transition-all shadow-sm flex items-center justify-center gap-1 sm:gap-2 whitespace-nowrap cursor-pointer hover:shadow"
            >
              <span>🏦</span> <span className="hidden sm:inline">銀行自動</span>對帳
            </button>
            <button 
              onClick={() => {
                setExportRangeStart(startDate);
                setExportRangeEnd(endDate);
                if (selectedMonth === 'custom' && (startDate || endDate)) {
                  setExportScope('custom_range');
                }
                setShowExportModal(true);
              }}
              className="bg-white text-emerald-700 hover:bg-emerald-50 px-2 sm:px-4 py-2 rounded-lg font-bold text-xs sm:text-sm tracking-tight sm:tracking-wider transition-colors shadow-sm border border-emerald-200 flex items-center justify-center gap-1 sm:gap-2 whitespace-nowrap cursor-pointer"
              title="匯出彩色分區 Excel (.xlsx) 或 CSV"
            >
              <span>📥</span> 匯出<span className="hidden sm:inline"> Excel</span>
            </button>
            <button 
              onClick={() => setIsModalOpen(true)}
              className="bg-emerald-700 text-white hover:bg-emerald-800 px-2 sm:px-5 py-2 rounded-lg font-bold text-xs sm:text-sm tracking-tight sm:tracking-wider transition-colors shadow-sm border border-emerald-800 flex items-center justify-center gap-1 sm:gap-2 whitespace-nowrap cursor-pointer"
            >
              <span className="text-base leading-none mb-0.5 font-black text-white">+</span> 手動接單
            </button>
          </div>
        </div>

        {/* Row 2: 狀態分頁標籤 */}
        <div className="px-3 md:px-6 pt-1.5 md:pt-2 border-b border-stone-200 bg-white shrink-0">
          <div className="flex gap-1.5 md:gap-4 overflow-x-auto hide-scrollbar w-full md:w-auto pb-1 md:pb-0" style={{ WebkitOverflowScrolling: 'touch' }}>
            {[
              { id: 'all', label: '全部訂單' },
              { id: 'pending', label: '待付款' },
              { id: 'deposit_paid', label: '已付定金' },
              { id: 'paid', label: '已付款' },
              { id: 'checked_in', label: '已報到' },
              { id: 'overdue', label: '已逾期' },
              { id: 'cancelled', label: '已取消' }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`px-3 py-1.5 md:px-5 md:py-2.5 rounded-t-lg font-bold text-xs md:text-sm transition-all border-b-2 whitespace-nowrap shrink-0 ${
                  activeTab === tab.id 
                    ? 'border-amber-500 text-amber-600 bg-amber-50/50' 
                    : 'border-transparent text-stone-500 hover:text-stone-700 hover:bg-stone-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 3: 區間財務看板 */}
        <div className="p-3 md:p-6 pb-2 shrink-0">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <h3 className="text-xs md:text-sm font-bold text-stone-700">📊 區間財務明細加總</h3>
            <div className="text-[11px] md:text-xs font-medium text-stone-500 bg-stone-200/50 px-2 md:px-2.5 py-0.5 md:py-1 rounded-md border border-stone-200/50">
              篩選區間內共有 <span className="font-bold text-amber-600">{filteredOrders.length}</span> 筆訂單
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2 md:gap-3">
            <div className="bg-white p-2.5 md:p-3 rounded-xl border border-stone-200 shadow-sm flex flex-col justify-between">
              <span className="text-[10px] md:text-[11px] font-bold text-stone-400 truncate">總營業額 (訂單總額)</span>
              <span className="text-sm sm:text-base md:text-lg font-black text-stone-700 mt-1 truncate">NT$ {stats.totalAmountSum.toLocaleString()}</span>
            </div>
            <div className="bg-white p-2.5 md:p-3 rounded-xl border border-stone-200 shadow-sm flex flex-col justify-between border-l-4 border-l-emerald-500">
              <span className="text-[10px] md:text-[11px] font-bold text-stone-400 truncate">已收總額 (實收月營收)</span>
              <span className="text-sm sm:text-base md:text-lg font-black text-emerald-600 mt-1 truncate">NT$ {stats.receivedTotal.toLocaleString()}</span>
            </div>
            <div className="bg-white p-2.5 md:p-3 rounded-xl border border-stone-200 shadow-sm flex flex-col justify-between border-l-4 border-l-rose-500">
              <span className="text-[10px] md:text-[11px] font-bold text-stone-400 truncate">未付尾款 (應收帳款)</span>
              <span className="text-sm sm:text-base md:text-lg font-black text-rose-600 mt-1 truncate">NT$ {stats.receivableTotal.toLocaleString()}</span>
            </div>
            <div className="bg-white p-2.5 md:p-3 rounded-xl border border-stone-200 shadow-sm flex flex-col justify-between">
              <span className="text-[10px] md:text-[11px] font-bold text-stone-400 truncate">實收：信用卡 (綠界)</span>
              <span className="text-sm sm:text-base md:text-lg font-bold text-blue-600 mt-1 truncate">NT$ {stats.creditCardTotal.toLocaleString()}</span>
            </div>
            <div className="bg-white p-2.5 md:p-3 rounded-xl border border-stone-200 shadow-sm flex flex-col justify-between">
              <span className="text-[10px] md:text-[11px] font-bold text-stone-400 truncate">實收：虛擬匯款</span>
              <span className="text-sm sm:text-base md:text-lg font-bold text-stone-600 mt-1 truncate">NT$ {stats.bankTransferTotal.toLocaleString()}</span>
            </div>
            <div className="bg-white p-2.5 md:p-3 rounded-xl border border-stone-200 shadow-sm flex flex-col justify-between">
              <span className="text-[10px] md:text-[11px] font-bold text-stone-400 truncate">實收：現場/現金</span>
              <span className="text-sm sm:text-base md:text-lg font-bold text-teal-600 mt-1 truncate">NT$ {stats.onsiteTotal.toLocaleString()}</span>
            </div>
          </div>
        </div>

        {/* Row 4: 訂單列表區域 */}
        <div className="flex-1 p-3 md:p-6 pb-24 md:pb-32 bg-stone-50 min-h-0">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-full text-amber-600/60 space-y-4 min-h-[300px]">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-amber-500"></div>
              <p className="font-medium tracking-widest text-sm">載入訂單資料中...</p>
            </div>
          ) : sortedOrders.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-stone-400 space-y-4 bg-white rounded-xl border border-stone-200/50 border-dashed min-h-[300px]">
              <span className="text-5xl opacity-50">🏕️</span>
              <p className="font-medium tracking-wider">目前沒有符合條件的訂單</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 md:gap-6 items-stretch">
              {sortedOrders.map(order => {
              const parsed = parseOrderNotes(order.notes);
              return (
              <div key={order.id} className={`bg-white rounded-xl border ${order.status === 'cancelled' ? 'border-rose-100 opacity-75' : 'border-stone-200'} shadow-sm overflow-hidden flex flex-col group transition-all hover:shadow-md`}>
                {/* 訂單表頭 */}
                <div className={`bg-stone-100/70 border-b ${order.status === 'cancelled' ? 'border-rose-100' : 'border-stone-200'} px-3.5 sm:px-5 py-2 sm:py-2.5 flex flex-wrap sm:flex-nowrap justify-between items-center gap-2`}>
                  {/* 左側：訂單編號 + 狀態標籤 */}
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="font-mono text-xs text-stone-600 bg-stone-200/80 px-2 py-0.5 rounded font-medium">
                      {order.order_no}
                    </span>
                    {getStatusBadge(order.status, order.check_in_date, order)}
                  </div>

                  {/* 右側：特約保留切換按鈕 + 下單時間膠囊標籤 */}
                  <div className="flex items-center gap-2 shrink-0">
                    {order.status !== 'cancelled' && (
                      <button
                        onClick={() => togglePinOrder(order)}
                        title={isOrderPinned(order) ? "目前為保留單（永久免逾期），點擊可取消保留" : "點擊設為保留單（永久免逾期）"}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-xs ${
                          isOrderPinned(order)
                            ? 'bg-purple-100 text-purple-800 border border-purple-300 hover:bg-purple-200 shadow-sm'
                            : 'bg-white hover:bg-purple-50 text-stone-500 hover:text-purple-700 border border-stone-300 hover:border-purple-300'
                        }`}
                      >
                        <span>📌</span>
                        <span>{isOrderPinned(order) ? '保留' : '設為保留'}</span>
                      </button>
                    )}
                    {formatOrderCompactTime(order.created_at, order.order_no) && (
                      <span
                        title={`下單時間：${formatOrderFullTime(order.created_at, order.order_no)}`}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-stone-500 bg-white/90 hover:bg-white px-2 py-1 rounded-lg border border-stone-200 shadow-2xs whitespace-nowrap cursor-default transition-all"
                      >
                        <span className="opacity-60 text-[10px]">🕒</span>
                        <span>{formatOrderCompactTime(order.created_at, order.order_no)}</span>
                      </span>
                    )}
                  </div>
                </div>
                
                {/* 訂單內容 */}
                <div className="p-5 flex flex-col md:flex-row gap-6 flex-1">
                  {/* 客戶資訊 */}
                  <div className="w-full md:w-1/2 space-y-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-full ${order.status === 'cancelled' ? 'bg-rose-50 text-rose-500 border-rose-200' : 'bg-amber-50 text-amber-600 border-amber-200'} flex items-center justify-center font-bold text-lg border shrink-0`}>
                        {order.customer_name.charAt(0)}
                      </div>
                      <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <h3 className={`font-bold text-lg truncate ${order.status === 'cancelled' ? 'text-stone-500 line-through' : 'text-stone-800'}`}>{order.customer_name}</h3>
                        {adminRole !== 'viewer' && (
                          <button onClick={() => {
                            setCustomerEditForm({
                              customer_name: order.customer_name,
                              customer_phone: order.customer_phone,
                              email: parsed.email,
                              adults: parsed.people?.match(/(\d+)大/)?.[1] || '2',
                              children: parsed.people?.match(/(\d+)小/)?.[1] || '0',
                              notes: parsed.notes
                            });
                            setEditingCustomerOrderId(order.id);
                          }} className="opacity-100 md:opacity-0 md:group-hover:opacity-100 text-stone-400 hover:text-amber-600 transition-all p-1 shrink-0 cursor-pointer" title="編輯客戶資訊">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                          </button>
                        )}
                      </div>
                        <div className="text-sm text-stone-500 font-mono mt-1 flex flex-col gap-1">
                          <div className="flex items-center gap-4">
                            <a href={`tel:${order.customer_phone}`} className="flex items-center gap-1.5 hover:text-emerald-600 transition-colors" title="撥打電話">
                              <span className="opacity-70">📞</span> {order.customer_phone}
                            </a>
                            {parsed.people && (
                              <span className="flex items-center gap-1.5 whitespace-nowrap" title="入住人數">
                                <span className="opacity-70">👥</span> {parsed.people.replace(/[\n\r]+/g, ' ')}
                              </span>
                            )}
                          </div>
                          {parsed.email && (
                            <a href={`mailto:${parsed.email}`} className="flex items-center gap-1.5 w-full max-w-[220px] hover:text-emerald-600 transition-colors group/email" title={`寄信給 ${parsed.email}`}>
                              <span className="opacity-70 shrink-0">✉️</span> 
                              <span className="truncate">{parsed.email}</span>
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="bg-stone-50 rounded-lg p-3 text-sm space-y-1.5 border border-stone-100">
                      <div className="flex justify-between">
                        <span className="text-stone-500">入住日期</span>
                        <span className="font-bold text-stone-700">{order.check_in_date}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-stone-500">退營日期</span>
                        <span className="font-bold text-stone-700">{order.check_out_date}</span>
                      </div>
                      <div className="flex justify-between border-t border-stone-200/60 pt-1.5 mt-1.5">
                        <span className="text-stone-500">車牌號碼</span>
                        <span className={`font-mono ${order.license_plate ? 'text-stone-700' : 'text-stone-400 italic'}`}>{order.license_plate || '無'}</span>
                      </div>
                    </div>

                    {order.payment_method === 'bank_transfer' && order.virtual_account && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex flex-col gap-1.5 mt-2 shadow-sm">
                        <div className="text-amber-800 font-bold text-xs flex items-center gap-1.5">
                          <span>🏦</span> 虛擬帳號匯款
                        </div>
                        <div className="text-amber-700 text-xs">
                          台新銀行 (812)<br/>
                          <span className="font-black text-[15px] text-emerald-700 tracking-widest bg-white px-2 py-0.5 rounded border border-amber-200 mt-1 inline-block">{order.virtual_account}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 項目與金額 */}
                  <div className="w-full md:w-1/2 flex flex-col justify-between">
                    <div className="space-y-2 mb-4">
                      <div className="flex items-center gap-2 mb-2 pb-2 border-b border-stone-100">
                        <h4 className="font-bold text-sm text-stone-800 tracking-wide">預訂明細</h4>
                        {adminRole !== 'viewer' && order.status !== 'cancelled' && (
                          <button onClick={() => setEditingOrderItemsOrder(order)} className="text-xs flex items-center gap-1 text-indigo-500 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2 py-0.5 rounded transition-colors font-medium border border-indigo-200 shadow-sm opacity-100 md:opacity-0 md:group-hover:opacity-100">
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor"><path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" /></svg>
                            修改明細
                          </button>
                        )}
                      </div>
                      <ul className="space-y-1.5">
                        {order.nf_order_items?.map(item => (
                          <li key={item.id} className="text-sm flex justify-between items-start">
                            <span className="text-stone-700 line-clamp-1">{item.nf_items?.name}</span>
                            <span className="text-stone-500 font-mono ml-2 shrink-0">x {item.quantity}</span>
                          </li>
                        ))}
                      </ul>
                      {adminRole !== 'viewer' && (
                        replyingToOrderId === order.id ? (
                          <div className="mt-2 p-2 bg-stone-50 rounded border border-stone-300 shadow-inner" onClick={e => e.stopPropagation()}>
                            <div className="text-xs text-stone-600 mb-2 whitespace-pre-wrap max-h-32 overflow-y-auto">💬 客人備註紀錄：<br/>{parsed.notes || <span className="opacity-50 italic">無</span>}</div>
                            <textarea 
                              className="w-full text-xs p-2 border border-stone-300 rounded focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none resize-y min-h-[60px] bg-white"
                              placeholder="輸入要回覆給客人的內容..."
                              value={replyText}
                              onChange={e => setReplyText(e.target.value)}
                              autoFocus
                            />
                            <div className="flex justify-end gap-1 mt-1">
                              <button className="text-[11px] px-2 py-1 bg-stone-200 rounded text-stone-600 hover:bg-stone-300 transition-colors font-bold" onClick={(e) => { e.stopPropagation(); setReplyingToOrderId(null); }}>取消</button>
                              <button className="text-[11px] px-3 py-1 bg-amber-500 text-white rounded hover:bg-amber-600 transition-colors font-bold shadow-sm disabled:opacity-50" disabled={isSubmittingReply || !replyText.trim()} onClick={(e) => { e.stopPropagation(); submitReply(order.id, order.notes); }}>
                                {isSubmittingReply ? '送出中...' : '送出回覆'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2 p-2 bg-stone-100/50 hover:bg-stone-100 rounded text-xs text-stone-600 border border-stone-200 cursor-pointer transition-colors group/note relative flex flex-col justify-center min-h-[36px]" onClick={() => { setReplyingToOrderId(order.id); setReplyText(''); }}>
                            {!parsed.notes ? (
                              <div className="flex items-center justify-center gap-1 opacity-60 group-hover/note:opacity-100 font-medium">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10c0 3.866-3.582 7-8 7a8.841 8.841 0 01-4.083-.98L2 17l1.338-3.123C2.493 12.767 2 11.434 2 10c0-3.866 3.582-7 8-7s8 3.134 8 7zM7 9H5v2h2V9zm8 0h-2v2h2V9zM9 9h2v2H9V9z" clipRule="evenodd" /></svg>
                                新增店家回覆
                              </div>
                            ) : (
                              <>
                                <div className="whitespace-pre-wrap break-words leading-relaxed max-h-32 overflow-y-auto pr-16">
                                  <span className="font-bold opacity-80">💬 客人備註與對話：</span>
                                  <div className="mt-1.5 space-y-1.5">
                                    {parsed.notes.split('\n\n').map((paragraph, i) => {
                                      if (paragraph.startsWith('[店家回覆]')) {
                                        return <div key={i} className="p-1.5 bg-white rounded border border-amber-200 text-amber-800 shadow-sm font-medium">{paragraph}</div>;
                                      }
                                      if (paragraph.startsWith('[顧客補充]')) {
                                        return <div key={i} className="p-1.5 bg-emerald-50 rounded border border-emerald-200 text-emerald-800 shadow-sm font-medium">{paragraph}</div>;
                                      }
                                      return <div key={i} className={i > 0 ? "mt-1.5" : ""}>{paragraph}</div>;
                                    })}
                                  </div>
                                </div>
                                <div className="flex items-center justify-center gap-1 opacity-0 group-hover/note:opacity-100 font-medium text-stone-500 bg-white border border-stone-200 rounded py-1 px-2 shadow-sm absolute top-2 right-2">
                                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10c0 3.866-3.582 7-8 7a8.841 8.841 0 01-4.083-.98L2 17l1.338-3.123C2.493 12.767 2 11.434 2 10c0-3.866 3.582-7 8-7s8 3.134 8 7zM7 9H5v2h2V9zm8 0h-2v2h2V9zM9 9h2v2H9V9z" clipRule="evenodd" /></svg>
                                  回覆
                                </div>
                              </>
                            )}
                          </div>
                        )
                      )}
                      
                      {adminRole !== 'viewer' && (
                        editingAdminNoteOrderId === order.id ? (
                          <div className="mt-2" onClick={e => e.stopPropagation()}>
                            <textarea 
                              className="w-full text-xs p-2 border border-amber-300 rounded bg-amber-50 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none resize-y min-h-[60px]"
                              placeholder="輸入僅管理員可見的備註..."
                              value={adminNoteText}
                              onChange={e => setAdminNoteText(e.target.value)}
                              autoFocus
                            />
                            <div className="flex justify-end gap-1 mt-1">
                              <button className="text-[11px] px-2 py-1 bg-amber-200/50 rounded text-amber-700 hover:bg-amber-300/50 transition-colors font-bold" onClick={(e) => { e.stopPropagation(); setEditingAdminNoteOrderId(null); }}>取消</button>
                              <button className="text-[11px] px-3 py-1 bg-amber-600 text-white rounded hover:bg-amber-700 transition-colors font-bold shadow-sm disabled:opacity-50" disabled={isSubmittingReply} onClick={(e) => { e.stopPropagation(); submitAdminNote(order.id); }}>
                                {isSubmittingReply ? '儲存中...' : '儲存備註'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2 p-2 bg-amber-50 hover:bg-amber-100/80 rounded text-xs text-amber-800 border border-amber-200 cursor-pointer transition-colors group/note relative" onClick={() => { setEditingAdminNoteOrderId(order.id); setAdminNoteText(order.admin_notes || ''); }}>
                            <div className="flex items-center justify-center gap-1 opacity-60 group-hover/note:opacity-100 font-medium">
                              <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" /></svg>
                              {order.admin_notes ? '編輯營主備註' : '新增營主備註'}
                            </div>
                          </div>
                        )
                      )}
                    </div>
                    <div className="mt-auto">
                      <div className="text-right">
                        {order.discount_code && (
                          <div className="text-xs text-emerald-600 font-bold mb-1">
                            🎟️ {order.discount_code} (-NT$ {order.discount_amount?.toLocaleString()})
                          </div>
                        )}
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center justify-end gap-2">
                            <span className="text-xs text-stone-500 whitespace-nowrap">總金額</span>
                            <span className={`text-xl font-bold tracking-tight ${order.status === 'cancelled' ? 'text-stone-400 line-through' : 'text-stone-700'}`}>
                              NT$ {order.total_amount?.toLocaleString()}
                            </span>
                            {order.status !== 'cancelled' && (
                              <button onClick={() => openFinancialsModal(order)} className="opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity text-stone-400 hover:text-amber-600" title="微調訂單金額">
                                ✏️
                              </button>
                            )}
                          </div>
                          {/* 線上付款（信用卡 + 匯款，從 payment_logs 算） */}
                          {getOrderOnlineAmount(order.id) > 0 && (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-indigo-600">💳 線上付款</span>
                                <span className="text-sm font-bold text-indigo-600 tracking-tight">
                                  - NT$ {getOrderOnlineAmount(order.id).toLocaleString()}
                                </span>
                              </div>
                          )}
                          {/* 現場收款（從 payment_logs 算） */}
                          {getOrderOnsiteAmount(order.id) > 0 && (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-emerald-600">💵 現場收款</span>
                                <span className="text-sm font-bold text-emerald-600 tracking-tight">
                                  - NT$ {getOrderOnsiteAmount(order.id).toLocaleString()}
                                </span>
                              </div>
                            )}


                            {(() => {
                              if (order.status === 'cancelled') {
                                return (
                                  <div className="flex justify-end items-end gap-2 mt-1 pt-1 border-t border-stone-200 border-dashed">
                                    <span className="text-xl font-bold tracking-tight text-stone-400">已取消</span>
                                  </div>
                                );
                              }

                              const deposit = order.deposit_amount || 0;

                              if (deposit > order.total_amount) {
                                return (
                                  <div className="flex justify-end items-end gap-2 mt-1 pt-1 border-t border-stone-200 border-dashed">
                                    <span className="text-xs text-rose-500 font-bold mb-1">🚨 需退款</span>
                                    <span className="text-2xl font-black tracking-tight text-rose-600">
                                      NT$ {(deposit - order.total_amount).toLocaleString()}
                                    </span>
                                  </div>
                                );
                              }

                              if (deposit >= order.total_amount) {
                                return (
                                  <div className="flex justify-end items-end gap-2 mt-1 pt-1 border-t border-stone-200 border-dashed">
                                    <span className="text-xs text-emerald-600 font-bold mb-1">✅ 已結清</span>
                                    <span className="text-2xl font-black tracking-tight text-emerald-600">
                                      NT$ {deposit.toLocaleString()}
                                    </span>
                                  </div>
                                );
                              }

                              return (
                                <div className="flex justify-end items-end gap-2 mt-1 pt-1 border-t border-stone-200 border-dashed">
                                  <span className="text-xs text-rose-500 font-bold mb-1">待收</span>
                                  <span className="text-2xl font-black tracking-tight text-rose-600">
                                    NT$ {Math.max(0, order.total_amount - deposit).toLocaleString()}
                                  </span>
                                </div>
                              );
                            })()}

                            {/* 查看金流交易明細按鈕（開啟 Modal） */}
                            {(() => {
                              const logs = paymentLogs[order.id] || [];
                              if (logs.length === 0) return null;

                              return (
                                <div className="mt-1.5 text-right w-full flex justify-end">
                                  <button
                                    onClick={() => setViewingLogsOrder(order)}
                                    className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200/80 transition-all flex items-center gap-1 shadow-2xs"
                                  >
                                    <span>📜 查看金流明細 ({logs.length} 筆)</span>
                                  </button>
                                </div>
                              );
                            })()}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>


                {/* 操作按鈕 */}
                {adminRole !== 'viewer' && (
                  <div className="px-3.5 sm:px-5 py-2.5 sm:py-3 bg-stone-50 border-t border-stone-100 flex items-center justify-between gap-1.5 sm:gap-2">
                    {/* 左側：更多操作 (⋯) 選單 */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuOrderId(activeMenuOrderId === order.id ? null : order.id);
                        }}
                        className={`w-8 h-8 rounded-lg border text-sm flex items-center justify-center font-black transition-all cursor-pointer ${
                          activeMenuOrderId === order.id
                            ? 'bg-stone-200 border-stone-300 text-stone-800'
                            : 'bg-white border-stone-200 text-stone-500 hover:text-stone-700 hover:bg-stone-100'
                        }`}
                        title="更多訂單操作"
                      >
                        ⋯
                      </button>

                      {/* 更多功能彈出選單 */}
                      {activeMenuOrderId === order.id && (
                        <>
                          <div 
                            className="fixed inset-0 z-30" 
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuOrderId(null);
                            }} 
                          />
                          <div 
                            className="absolute bottom-full left-0 mb-1.5 w-40 bg-white rounded-xl shadow-xl border border-stone-200 py-1.5 z-40 animate-in fade-in zoom-in-95 duration-150"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {order.status !== 'cancelled' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveMenuOrderId(null);
                                  updateOrderStatus(order.id, 'cancelled');
                                }}
                                className="w-full text-left px-3.5 py-2 text-xs font-bold text-stone-700 hover:bg-rose-50 hover:text-rose-600 transition-colors flex items-center gap-2 cursor-pointer"
                              >
                                <span>❌</span> 取消訂單
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuOrderId(null);
                                    updateOrderStatus(order.id, 'paid');
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 transition-colors flex items-center gap-2 cursor-pointer"
                                >
                                  <span>🔄</span> 恢復為已付款
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuOrderId(null);
                                    updateOrderStatus(order.id, 'pending');
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-bold text-amber-700 hover:bg-amber-50 transition-colors flex items-center gap-2 cursor-pointer"
                                >
                                  <span>↩️</span> 轉為待付款
                                </button>
                              </>
                            )}

                            {/* 僅超級管理員可見的永久刪除 */}
                            {adminEmail === 'dr.mr.openken@gmail.com' && (
                              <>
                                <div className="border-t border-stone-100 my-1" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuOrderId(null);
                                    deleteOrder(order.id);
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 transition-colors flex items-center gap-2 cursor-pointer"
                                >
                                  <span>🗑️</span> 永久刪除
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {/* 右側：主要業務操作（報到、線上付款、現場收款） */}
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      {order.status === 'paid' && (
                        <button 
                          onClick={() => updateOrderStatus(order.id, 'checked_in')} 
                          className="whitespace-nowrap px-2.5 sm:px-3 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors shadow-2xs cursor-pointer"
                        >
                          ✅ 報到
                        </button>
                      )}

                      {/* 線上付款（信用卡／匯款） */}
                      {order.status !== 'cancelled' && (
                        <button
                          onClick={() => { 
                            setOnlinePaymentOrderId(order.id); 
                            setOnlinePaymentAmount(''); 
                            setOnlinePaymentType('bank_transfer'); 
                            setOnlinePaymentCollectedAt(getLocalDateTimeString()); 
                          }}
                          className="whitespace-nowrap px-2.5 sm:px-3 py-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors cursor-pointer"
                        >
                          💳 線上付款
                        </button>
                      )}

                      {/* 現場收款 */}
                      {order.status !== 'cancelled' && (
                        <button 
                          onClick={() => { 
                            setOnsitePaymentOrderId(order.id); 
                            setOnsiteAmount(''); 
                            setOnsiteNotes(''); 
                            setOnsiteCollectedAt(getLocalDateTimeString()); 
                          }} 
                          className="whitespace-nowrap px-2.5 sm:px-3 py-1.5 text-xs font-bold text-emerald-600 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer"
                        >
                          💵 現場收款
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>
      </div>

      {/* 線上付款 Modal */}
      {onlinePaymentOrderId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm" onClick={() => setOnlinePaymentOrderId(null)}>
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-sm w-full p-5 space-y-4" onClick={e => e.stopPropagation()}>
            {/* 標題欄 */}
            <div className="flex items-center justify-between pb-3 border-b border-stone-100">
              <h3 className="font-bold text-base text-stone-800 flex items-center gap-2">
                <span>💳</span> 線上付款 / 匯款紀錄
              </h3>
              <button 
                type="button"
                onClick={() => setOnlinePaymentOrderId(null)}
                className="w-7 h-7 rounded-full text-stone-400 hover:text-stone-600 hover:bg-stone-100 flex items-center justify-center text-sm transition-colors cursor-pointer"
                title="關閉"
              >
                ✕
              </button>
            </div>

            {/* 付款方式 */}
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1.5">付款方式</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOnlinePaymentType('credit_card')}
                  className={`py-2 text-xs font-bold rounded-xl border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    onlinePaymentType === 'credit_card' 
                      ? 'bg-indigo-50 border-indigo-500 text-indigo-700 shadow-2xs' 
                      : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                  }`}
                >
                  💳 信用卡
                </button>
                <button
                  type="button"
                  onClick={() => setOnlinePaymentType('bank_transfer')}
                  className={`py-2 text-xs font-bold rounded-xl border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    onlinePaymentType === 'bank_transfer' 
                      ? 'bg-indigo-50 border-indigo-500 text-indigo-700 shadow-2xs' 
                      : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                  }`}
                >
                  🏦 匯款
                </button>
              </div>
            </div>

            {/* 收款金額 */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-stone-700">收款金額 <span className="text-rose-500">*</span></label>
                <span className="text-[11px] text-stone-400">退款沖正請輸入負數</span>
              </div>
              <div className="relative flex items-center">
                <span className="absolute left-3 text-stone-400 font-bold text-sm select-none">NT$</span>
                <input
                  type="number"
                  value={onlinePaymentAmount}
                  onChange={e => setOnlinePaymentAmount(e.target.value)}
                  placeholder="0"
                  className="w-full pl-11 pr-3 py-2 bg-stone-50/50 hover:bg-white focus:bg-white border border-stone-200 rounded-xl text-base font-bold text-stone-800 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all placeholder:text-stone-300 placeholder:font-normal"
                  autoFocus
                />
              </div>
            </div>

            {/* 入帳時間 */}
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1.5">入帳時間</label>
              <input
                type="datetime-local"
                value={onlinePaymentCollectedAt}
                onChange={e => setOnlinePaymentCollectedAt(e.target.value)}
                className="w-full px-3 py-2 bg-stone-50/50 hover:bg-white focus:bg-white border border-stone-200 rounded-xl text-xs font-medium text-stone-700 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all"
              />
            </div>

            {/* 經手人資訊 */}
            <div className="flex items-center justify-between text-xs text-stone-500 px-1 pt-1">
              <span>經手人員</span>
              <span className="font-mono text-stone-700 font-medium">{adminEmail || '—'}</span>
            </div>

            {/* 按鈕區 */}
            <div className="flex gap-2 pt-2 border-t border-stone-100">
              <button 
                type="button"
                onClick={() => setOnlinePaymentOrderId(null)} 
                disabled={isSubmittingOnline} 
                className="flex-1 py-2.5 text-xs font-bold text-stone-600 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors cursor-pointer"
              >
                取消
              </button>
              <button 
                type="button"
                onClick={submitOnlinePayment} 
                disabled={isSubmittingOnline || !onlinePaymentAmount || parseInt(onlinePaymentAmount) === 0} 
                className="flex-1 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-colors shadow-sm cursor-pointer"
              >
                {isSubmittingOnline ? '送出中...' : '確認收款'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 現場收款 Modal */}
      {onsitePaymentOrderId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm" onClick={() => setOnsitePaymentOrderId(null)}>
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-sm w-full p-5 space-y-4" onClick={e => e.stopPropagation()}>
            {/* 標題欄 */}
            <div className="flex items-center justify-between pb-3 border-b border-stone-100">
              <h3 className="font-bold text-base text-stone-800 flex items-center gap-2">
                <span>💵</span> 現場收款紀錄
              </h3>
              <button 
                type="button"
                onClick={() => setOnsitePaymentOrderId(null)}
                className="w-7 h-7 rounded-full text-stone-400 hover:text-stone-600 hover:bg-stone-100 flex items-center justify-center text-sm transition-colors cursor-pointer"
                title="關閉"
              >
                ✕
              </button>
            </div>

            {/* 收款金額 */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-stone-700">收款金額 <span className="text-rose-500">*</span></label>
                <span className="text-[11px] text-stone-400">退款沖正請輸入負數</span>
              </div>
              <div className="relative flex items-center">
                <span className="absolute left-3 text-stone-400 font-bold text-sm select-none">NT$</span>
                <input
                  type="number"
                  value={onsiteAmount}
                  onChange={e => setOnsiteAmount(e.target.value)}
                  placeholder="0"
                  className="w-full pl-11 pr-3 py-2 bg-stone-50/50 hover:bg-white focus:bg-white border border-stone-200 rounded-xl text-base font-bold text-stone-800 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none transition-all placeholder:text-stone-300 placeholder:font-normal"
                  autoFocus
                />
              </div>
            </div>

            {/* 備註 */}
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1.5">備註說明（選填）</label>
              <input
                type="text"
                value={onsiteNotes}
                onChange={e => setOnsiteNotes(e.target.value)}
                placeholder="例如：現金、街口、LINE Pay、尾款結清"
                className="w-full px-3 py-2 bg-stone-50/50 hover:bg-white focus:bg-white border border-stone-200 rounded-xl text-xs text-stone-700 placeholder:text-stone-400 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none transition-all"
              />
            </div>

            {/* 收款時間 */}
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1.5">收款時間</label>
              <input
                type="datetime-local"
                value={onsiteCollectedAt}
                onChange={e => setOnsiteCollectedAt(e.target.value)}
                className="w-full px-3 py-2 bg-stone-50/50 hover:bg-white focus:bg-white border border-stone-200 rounded-xl text-xs font-medium text-stone-700 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none transition-all"
              />
            </div>

            {/* 經手人資訊 */}
            <div className="flex items-center justify-between text-xs text-stone-500 px-1 pt-1">
              <span>經手人員</span>
              <span className="font-mono text-stone-700 font-medium">{adminEmail || '—'}</span>
            </div>

            {/* 按鈕區 */}
            <div className="flex gap-2 pt-2 border-t border-stone-100">
              <button 
                type="button"
                onClick={() => setOnsitePaymentOrderId(null)} 
                disabled={isSubmittingOnsite} 
                className="flex-1 py-2.5 text-xs font-bold text-stone-600 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors cursor-pointer"
              >
                取消
              </button>
              <button 
                type="button"
                onClick={submitOnsitePayment} 
                disabled={isSubmittingOnsite || !onsiteAmount || parseInt(onsiteAmount) === 0} 
                className="flex-1 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-colors shadow-sm cursor-pointer"
              >
                {isSubmittingOnsite ? '送出中...' : '確認收款'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 編輯訂單金額 Modal */}
      {editingFinancialsId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm flex flex-col overflow-hidden border border-stone-200">
            <div className="p-5 border-b border-stone-100 flex justify-between items-center bg-stone-50">
              <h3 className="font-bold text-stone-800 flex items-center gap-2">
                <span>💰</span> 訂單金額微調
              </h3>
              <button onClick={() => setEditingFinancialsId(null)} className="text-stone-400 hover:text-rose-500 transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-stone-600 mb-1.5">訂單金額</label>
                <div className="flex items-center gap-2 bg-stone-50 p-2 rounded-lg border border-stone-200">
                  <span className="text-stone-500">NT$</span>
                  <input 
                    type="number" 
                    min="0"
                    value={financialsForm.total_amount}
                    onChange={e => setFinancialsForm({...financialsForm, total_amount: e.target.value})}
                    className="flex-1 bg-transparent border-none p-0 text-right font-bold focus:ring-0 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-stone-600 mb-1.5">已收金額 <span className="text-[11px] font-normal text-stone-400">（自動計算，不可修改）</span></label>
                <div className="flex items-center gap-2 bg-emerald-50 p-2 rounded-lg border border-emerald-200">
                  <span className="text-emerald-600">NT$</span>
                  <span className="flex-1 text-right font-bold text-emerald-700 text-lg">
                    {(parseInt(financialsForm.deposit_amount) || 0).toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="pt-3 border-t border-stone-100 flex justify-between items-end">
                <span className="text-sm font-bold text-stone-500">
                  {parseInt(financialsForm.deposit_amount) > 0 ? '試算尾款' : '總金額'}
                </span>
                <span className="text-xl font-black text-amber-600">
                  NT$ {Math.max(0, (parseInt(financialsForm.total_amount) || 0) - (parseInt(financialsForm.deposit_amount) || 0)).toLocaleString()}
                </span>
              </div>
              <div className="text-xs text-stone-400 text-center leading-relaxed pt-1">
                儲存後系統將自動依據訂單金額與金流紀錄重新計算尾款
              </div>
            </div>
            <div className="p-4 border-t border-stone-100 flex justify-end gap-2 bg-stone-50">
              <button onClick={() => setEditingFinancialsId(null)} className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-200 rounded-lg font-bold transition-colors">
                取消
              </button>
              <button onClick={saveFinancials} className="px-4 py-2 text-sm bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold shadow-sm transition-colors">
                儲存變更
              </button>
            </div>
          </div>
        </div>
      )}

      <OrderModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        onSuccess={fetchOrders} 
      />

      <EditOrderItemsModal
        isOpen={!!editingOrderItemsOrder}
        onClose={() => setEditingOrderItemsOrder(null)}
        onSuccess={() => {
          fetchOrders();
          setEditingOrderItemsOrder(null);
        }}
        order={editingOrderItemsOrder}
      />

      {/* 編輯客戶資訊 Modal */}
      {editingCustomerOrderId && (() => {
        const order = orders.find(o => o.id === editingCustomerOrderId);
        if (!order) return null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm" onClick={() => setEditingCustomerOrderId(null)}>
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg border border-stone-200 overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="p-5 border-b border-stone-100 flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">✏️</span>
                  <h3 className="text-xl font-bold text-stone-800">編輯客戶資訊</h3>
                </div>
                <button onClick={() => setEditingCustomerOrderId(null)} className="text-stone-400 hover:text-rose-500 transition-colors p-2 rounded-full hover:bg-rose-50">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <label className="block text-sm font-bold text-stone-700 mb-1">姓名 *</label>
                    <input type="text" value={customerEditForm.customer_name} onChange={e => setCustomerEditForm({...customerEditForm, customer_name: e.target.value})} className="w-full border border-stone-300 rounded-lg p-2.5 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none" placeholder="客戶姓名" />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-stone-700 mb-1">電話 *</label>
                    <input type="tel" inputMode="tel" pattern="[0-9+]*" value={customerEditForm.customer_phone} onChange={e => {
                      const val = e.target.value.replace(/[^0-9+]/g, '');
                      setCustomerEditForm({...customerEditForm, customer_phone: val});
                    }} className="w-full border border-stone-300 rounded-lg p-2.5 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none" placeholder="0912345678" />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-stone-700 mb-1">Email</label>
                    <input type="email" value={customerEditForm.email} onChange={e => setCustomerEditForm({...customerEditForm, email: e.target.value})} className="w-full border border-stone-300 rounded-lg p-2.5 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none" placeholder="test@example.com" />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-stone-700 mb-1">大人</label>
                    <input type="number" min="1" max="20" value={customerEditForm.adults} onChange={e => setCustomerEditForm({...customerEditForm, adults: e.target.value})} className="w-full border border-stone-300 rounded-lg p-2.5 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none" />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-stone-700 mb-1">小孩</label>
                    <input type="number" min="0" max="20" value={customerEditForm.children} onChange={e => setCustomerEditForm({...customerEditForm, children: e.target.value})} className="w-full border border-stone-300 rounded-lg p-2.5 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-bold text-stone-700 mb-1">備註</label>
                    <textarea value={customerEditForm.notes} onChange={e => setCustomerEditForm({...customerEditForm, notes: e.target.value})} className="w-full border border-stone-300 rounded-lg p-2.5 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none resize-y min-h-[60px]" placeholder="其他備註..." />
                  </div>
                </div>
              </div>
              <div className="p-4 border-t border-stone-100 flex justify-end gap-2 bg-stone-50">
                <button onClick={() => setEditingCustomerOrderId(null)} className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-200 rounded-lg font-bold transition-colors">取消</button>
                <button onClick={async () => {
                  if (!customerEditForm.customer_name.trim() || !customerEditForm.customer_phone.trim()) {
                    alert('姓名與電話為必填');
                    return;
                  }
                  const newNotes = `[Email: ${customerEditForm.email}] [人數: ${customerEditForm.adults}大 ${customerEditForm.children}小] ${customerEditForm.notes}`.trim();
                  const { error } = await supabase.from('nf_orders').update({
                    customer_name: customerEditForm.customer_name.trim(),
                    customer_phone: customerEditForm.customer_phone.trim(),
                    notes: newNotes
                  }).eq('id', editingCustomerOrderId);
                  if (error) {
                    alert('更新失敗: ' + error.message);
                  } else {
                    setEditingCustomerOrderId(null);
                    fetchOrders();
                  }
                }} className="px-4 py-2 text-sm bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold shadow-sm transition-colors">儲存變更</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 檢視金流交易歷史 Modal */}
      {viewingLogsOrder && (() => {
        const logs = paymentLogs[viewingLogsOrder.id] || [];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setViewingLogsOrder(null)}>
            <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-lg w-full overflow-hidden animate-in zoom-in-95 duration-200" onClick={e => e.stopPropagation()}>
              {/* Header */}
              <div className="p-5 border-b border-stone-100 bg-stone-50/50 flex items-center justify-between">
                <div>
                  <h3 className="font-black text-stone-800 text-lg flex items-center gap-2">
                    <span>📜 金流交易歷史紀錄</span>
                    <span className="text-xs font-mono text-stone-500 bg-stone-200/70 px-2 py-0.5 rounded-md">
                      {viewingLogsOrder.order_no}
                    </span>
                  </h3>
                  <p className="text-xs text-stone-500 mt-1 font-medium">
                    訂購人：<strong className="text-stone-700">{viewingLogsOrder.customer_name}</strong> ({viewingLogsOrder.customer_phone})
                  </p>
                </div>
                <button 
                  onClick={() => setViewingLogsOrder(null)} 
                  className="w-8 h-8 rounded-full bg-stone-200/70 hover:bg-stone-200 text-stone-600 font-bold text-sm flex items-center justify-center transition-colors"
                >
                  ✕
                </button>
              </div>

              {/* Financial Summary */}
              <div className="p-4 bg-stone-100/60 border-b border-stone-200/80 grid grid-cols-3 gap-3 text-center text-xs">
                <div className="bg-white p-2.5 rounded-xl border border-stone-200 shadow-2xs">
                  <span className="text-stone-500 text-[11px] block">訂單總金額</span>
                  <span className="font-black text-stone-800 text-sm font-mono">NT$ {(viewingLogsOrder.total_amount || 0).toLocaleString()}</span>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-stone-200 shadow-2xs">
                  <span className="text-stone-500 text-[11px] block">累計已收金額</span>
                  <span className="font-black text-emerald-600 text-sm font-mono">NT$ {(viewingLogsOrder.deposit_amount || 0).toLocaleString()}</span>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-stone-200 shadow-2xs">
                  <span className="text-stone-500 text-[11px] block">目前狀態</span>
                  <span className="font-bold text-sm">
                    {(() => {
                      const deposit = viewingLogsOrder.deposit_amount || 0;
                      if (deposit > viewingLogsOrder.total_amount) {
                        return <span className="text-rose-600">🚨 溢繳 {(deposit - viewingLogsOrder.total_amount).toLocaleString()}</span>;
                      } else if (deposit >= viewingLogsOrder.total_amount) {
                        return <span className="text-emerald-600">✅ 已結清</span>;
                      } else {
                        return <span className="text-amber-600">待收 {(viewingLogsOrder.total_amount - deposit).toLocaleString()}</span>;
                      }
                    })()}
                  </span>
                </div>
              </div>

              {/* Logs List */}
              <div className="p-5 space-y-3 max-h-[60vh] overflow-y-auto">
                <div className="flex justify-between items-center text-xs font-bold text-stone-700 pb-1">
                  <span>分次交易紀錄明細</span>
                  <span className="text-stone-400 font-mono">共 {logs.length} 筆</span>
                </div>

                {logs.length === 0 ? (
                  <div className="text-center py-8 text-stone-400 text-xs bg-stone-50 rounded-xl border border-dashed border-stone-200">
                    尚無交易紀錄
                  </div>
                ) : (
                  logs.map((log, idx) => (
                    <div key={log.id || idx} className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl space-y-2 hover:border-emerald-300 transition-all shadow-2xs">
                      <div className="flex justify-between items-center font-bold">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="text-xs font-mono text-stone-400 bg-white px-1.5 py-0.5 rounded border border-stone-200">
                            #{idx + 1}
                          </span>
                          <span className="text-stone-800">
                            {log.payment_type === 'onsite' ? '💵 現場現金' : log.payment_type === 'credit_card' ? '💳 信用卡' : '🏦 銀行轉帳'}
                          </span>
                        </div>
                        <span className={`font-mono text-base font-black ${log.amount < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {log.amount < 0 ? `- NT$ ${Math.abs(log.amount).toLocaleString()}` : `+ NT$ ${log.amount.toLocaleString()}`}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs text-stone-500 pt-1.5 border-t border-stone-200/60 font-mono">
                        <span>👤 經手人：<strong className="text-stone-700 font-bold">{log.collected_by || '系統自動'}</strong></span>
                        <span>🕒 {log.collected_at ? new Date(log.collected_at).toLocaleString('zh-TW') : '-'}</span>
                      </div>

                      {log.notes && (
                        <div className="text-xs text-stone-600 bg-amber-50/80 p-2 rounded-lg border border-amber-200/60 mt-1 break-words">
                          💬 備註：{log.notes
                            .replace(/[\ufffd\u06e4]+/g, '')
                            .replace(/\?{2,}/g, '')
                            .replace(/@{2,}/g, ' ')
                            .replace(/\s+/g, ' ')
                            .trim()}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Footer */}
              <div className="p-4 border-t border-stone-100 flex justify-end bg-stone-50/50">
                <button
                  onClick={() => setViewingLogsOrder(null)}
                  className="px-6 py-2 bg-stone-200 hover:bg-stone-300 text-stone-700 font-bold rounded-xl transition-colors text-sm"
                >
                  關閉
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* 🏦 銀行自動對帳 Modal */}
      <BankReconciliationModal
        isOpen={isBankReconcileOpen}
        onClose={() => setIsBankReconcileOpen(false)}
        onSuccess={() => {
          fetchOrders();
        }}
        orders={orders}
        paymentLogs={paymentLogs}
        adminEmail={adminEmail}
        campId={typeof window !== 'undefined' ? localStorage.getItem('camp_id') : null}
      />

      {/* 📥 匯出設定 Modal */}
      {showExportModal && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm animate-in fade-in duration-200" 
          onClick={() => setShowExportModal(false)}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl border border-stone-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-200" 
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-5 border-b border-stone-100 flex justify-between items-center bg-stone-50/70">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-lg font-black shadow-2xs">
                  📥
                </span>
                <div>
                  <h3 className="font-black text-stone-800 text-base leading-tight">匯出區間訂單與金流 Excel</h3>
                  <p className="text-xs text-stone-500 font-medium mt-0.5">含彩色分區訂單總表、銀行匯款＋手Key流水帳與財務彙總</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="w-8 h-8 rounded-full bg-stone-200/60 hover:bg-stone-200 text-stone-500 font-bold text-sm flex items-center justify-center transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
              {/* 範圍選擇 */}
              <div>
                <label className="block text-xs font-black text-stone-700 uppercase tracking-wider mb-2">
                  1. 選擇匯出時段範圍
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {/* 未來訂單 */}
                  <div
                    onClick={() => setExportScope('future')}
                    className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      exportScope === 'future'
                        ? 'border-emerald-500 bg-emerald-50/50 shadow-sm ring-1 ring-emerald-500'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-black text-stone-800 flex items-center gap-1.5">
                        <span>🔮</span> 未來預訂訂單
                      </span>
                      <span className="text-[11px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                        {exportCounts.future} 筆
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">今日及未來入住（接待排房備料）</p>
                  </div>

                  {/* 歷史訂單 */}
                  <div
                    onClick={() => setExportScope('past')}
                    className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      exportScope === 'past'
                        ? 'border-emerald-500 bg-emerald-50/50 shadow-sm ring-1 ring-emerald-500'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-black text-stone-800 flex items-center gap-1.5">
                        <span>📜</span> 歷史過往訂單
                      </span>
                      <span className="text-[11px] font-black px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">
                        {exportCounts.past} 筆
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">今日前已入住（帳務營收核對）</p>
                  </div>

                  {/* 畫面篩選結果 */}
                  <div
                    onClick={() => setExportScope('filtered')}
                    className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      exportScope === 'filtered'
                        ? 'border-emerald-500 bg-emerald-50/50 shadow-sm ring-1 ring-emerald-500'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-black text-stone-800 flex items-center gap-1.5">
                        <span>🎯</span> 目前畫面篩選
                      </span>
                      <span className="text-[11px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                        {exportCounts.filtered} 筆
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">依當前月份、關鍵字與分頁</p>
                  </div>

                  {/* 全時段所有訂單 */}
                  <div
                    onClick={() => setExportScope('all')}
                    className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      exportScope === 'all'
                        ? 'border-emerald-500 bg-emerald-50/50 shadow-sm ring-1 ring-emerald-500'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-black text-stone-800 flex items-center gap-1.5">
                        <span>🌐</span> 全時段所有訂單
                      </span>
                      <span className="text-[11px] font-black px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">
                        {exportCounts.all} 筆
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">營區全部完整訂單資料</p>
                  </div>

                  {/* 指定日期區間 */}
                  <div
                    onClick={() => setExportScope('custom_range')}
                    className={`sm:col-span-2 p-3 rounded-xl border-2 transition-all cursor-pointer space-y-2 ${
                      exportScope === 'custom_range'
                        ? 'border-indigo-500 bg-indigo-50/40 shadow-sm ring-1 ring-indigo-500'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-stone-800 flex items-center gap-1.5">
                        <span>📅</span> 指定入住日期區間（如連假、單月對帳）
                      </span>
                      <span className="text-[11px] font-black px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                        {exportCounts.custom_range} 筆
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="date"
                        value={exportRangeStart}
                        onChange={(e) => { setExportRangeStart(e.target.value); setExportScope('custom_range'); }}
                        className="bg-white border border-stone-300 rounded-lg px-2.5 py-1 text-xs font-bold text-stone-700 focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                      <span className="text-stone-400 font-bold">~</span>
                      <input
                        type="date"
                        value={exportRangeEnd}
                        onChange={(e) => { setExportRangeEnd(e.target.value); setExportScope('custom_range'); }}
                        className="bg-white border border-stone-300 rounded-lg px-2.5 py-1 text-xs font-bold text-stone-700 focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                      <span className="text-[11px] text-stone-500">依入住日篩選（會連帶匯出所有匯款與手Key明細）</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 明細格式與進階勾選 */}
              <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 space-y-3">
                <label className="block text-xs font-black text-stone-700 uppercase tracking-wider">
                  2. 明細呈現與資料篩選
                </label>

                {/* 勾選多列呈現 */}
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={exportMultiRow}
                    onChange={(e) => setExportMultiRow(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 mt-0.5 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-black text-stone-800">
                      訂單品項展開為多列（同一訂單多 row 呈現）
                    </span>
                    <p className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                      若一張訂單同時訂購多個營位或加購品項，將分別成列，方便現場備料與點交（金額不重複計算）。
                    </p>
                  </div>
                </label>

                {/* 勾選排除取消單 */}
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={exportExcludeCancelled}
                    onChange={(e) => setExportExcludeCancelled(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 mt-0.5 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-black text-stone-800">
                      排除已取消訂單
                    </span>
                    <p className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                      略過 status 為 cancelled 的已取消訂單，保持報表乾淨。
                    </p>
                  </div>
                </label>
              </div>

              {/* 預覽即時筆數卡片 */}
              <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-xl p-3 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-base">📊</span>
                  <span className="font-bold text-emerald-900">
                    預計匯出：<strong className="text-emerald-700 text-sm font-black">{currentExportOrders.length}</strong> 筆訂單
                    {exportMultiRow && (
                      <span className="text-stone-500 ml-1">
                        （展開共 <strong className="text-stone-700">{estimatedExportRows}</strong> 列品項）
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-stone-50 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={executeExportCSV}
                disabled={currentExportOrders.length === 0 || isExportingExcel}
                className="px-3 py-2 bg-white border border-stone-300 text-stone-600 text-[11px] font-bold rounded-xl hover:bg-stone-100 transition-colors disabled:opacity-40 cursor-pointer"
                title="舊版純文字 CSV 格式"
              >
                純文字 CSV
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExportModal(false)}
                  className="px-4 py-2 bg-white border border-stone-300 text-stone-700 text-xs font-bold rounded-xl hover:bg-stone-100 transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={executeExportExcel}
                  disabled={currentExportOrders.length === 0 || isExportingExcel}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl transition-colors shadow-sm shadow-emerald-600/30 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>{isExportingExcel ? '⏳' : '📊'}</span> {isExportingExcel ? '產生 Excel 中...' : '下載彩色 Excel (.xlsx)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
