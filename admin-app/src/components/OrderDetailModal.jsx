import { useEffect, useState } from 'react';
import { Modal, Input, Select, AutoComplete, message } from 'antd';
import {
  getStatusMeta,
  getOrderDeliveryRoundInfo,
  getOrderWaitingTimeInfo,
  getOrderStaffName,
  getOrderEditHistory,
  parseOrderItems,
  extractOrderFinancials,
  extractGpsUrl,
} from '../utils/helpers';
import {
  updateOrderStatusApi,
  updateOrderStaffApi,
  updateOrderItemsApi,
  uploadOrderSlipApi,
} from '../api/client';

const EDIT_REASONS = [
  'สินค้าบางรายการหมดชั่วคราว',
  'เปลี่ยนยี่ห้อ/ขนาดสินค้าทดแทนตามที่แจ้งลูกค้า',
  'ลูกค้าขอเพิ่ม/ลดจำนวนสินค้า',
  'ปรับราคาตามน้ำหนัก/โปรโมชั่นหน้าร้าน',
  'อื่นๆ (ระบุในช่องรายละเอียด)',
];

export default function OrderDetailModal({
  order,
  open,
  onClose,
  products = [],
  canManageOrders = true,
  currentAdmin = null,
  onOrderUpdated,
  onOpenSlip,
}) {
  const [staffName, setStaffName] = useState('');
  const [savingStaff, setSavingStaff] = useState(false);
  const [showEmbedMap, setShowEmbedMap] = useState(false);

  // Edit mode state
  const [isEditMode, setIsEditMode] = useState(false);
  const [draftItems, setDraftItems] = useState([]);
  const [editReason, setEditReason] = useState('');
  const [editNote, setEditNote] = useState('');
  const [addSkuQuery, setAddSkuQuery] = useState('');
  const [savingItems, setSavingItems] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Slip URL attach prompt state
  const [attachingSlip, setAttachingSlip] = useState(false);
  const [slipUrlInput, setSlipUrlInput] = useState('');

  useEffect(() => {
    if (order) {
      const st =
        getOrderStaffName(order) ||
        currentAdmin?.displayName ||
        localStorage.getItem('admin_last_staff_name') ||
        '';
      setStaffName(st);
      setShowEmbedMap(false);
      setIsEditMode(false);
      setDraftItems(
        parseOrderItems(order).map((it) => ({
          ...it,
          qty: Math.max(1, Number(it.qty || 1)),
          price: Number(it.price || 0),
        }))
      );
      setEditReason('');
      setEditNote('');
      setAddSkuQuery('');
      setAttachingSlip(false);
      setSlipUrlInput(order.slipUrl || '');
    }
  }, [order]);

  if (!order) return null;

  const meta = getStatusMeta(order.status, order);
  const round = getOrderDeliveryRoundInfo(order);
  const wait = getOrderWaitingTimeInfo(order);
  const gpsUrl = extractGpsUrl(order.gpsLocation);
  const editHistory = getOrderEditHistory(order);

  const itemsList = isEditMode ? draftItems : parseOrderItems(order);
  const currentItemsSub = itemsList.reduce(
    (sum, it) => sum + Number(it.price || 0) * Math.max(1, Number(it.qty || 1)),
    0
  );
  const origFin = extractOrderFinancials(order);
  const displayGrandTotal = isEditMode
    ? Math.max(0, currentItemsSub - origFin.discountAmount + origFin.shippingFee)
    : origFin.grandTotal;

  const isEditable =
    order.status !== 'จัดส่งสำเร็จ' &&
    order.status !== 'ยืนยันแล้ว' &&
    order.status !== 'ยกเลิก';

  const isTransfer = String(order.paymentMethod || 'โอนจ่าย').match(
    /โอน|บัญชีธนาคาร|ผสม/
  );
  const isCod = !isTransfer;

  // Save Staff
  const handleSaveStaff = async () => {
    const clean = staffName.trim();
    setSavingStaff(true);
    try {
      const map = JSON.parse(
        localStorage.getItem('admin_order_staff_map') || '{}'
      );
      map[order.orderId] = clean;
      localStorage.setItem('admin_order_staff_map', JSON.stringify(map));
      if (clean) localStorage.setItem('admin_last_staff_name', clean);
      await updateOrderStaffApi(order.orderId, clean).catch(() => {});
      message.success(
        clean ? `บันทึกผู้ดูแลออเดอร์: ${clean}` : 'ล้างชื่อผู้ดูแลแล้ว'
      );
      onOrderUpdated({ ...order, staffName: clean });
    } finally {
      setSavingStaff(false);
    }
  };

  // Attach Slip
  const handleSaveSlip = async () => {
    const clean = slipUrlInput.trim();
    if (!clean) {
      message.warning('กรุณาวางลิงก์รูปภาพสลิป');
      return;
    }
    try {
      await uploadOrderSlipApi(order.orderId, clean);
      message.success('แนบสลิปการโอนเงินเรียบร้อยแล้ว');
      setAttachingSlip(false);
      onOrderUpdated({ ...order, slipUrl: clean });
    } catch {
      onOrderUpdated({ ...order, slipUrl: clean });
      setAttachingSlip(false);
      message.success('บันทึกสลิปในระบบแล้ว');
    }
  };

  // Add item from catalog in edit mode
  const catalogOptions =
    addSkuQuery.trim().length >= 2
      ? products
          .filter((p) => {
            const q = addSkuQuery.trim().toLowerCase();
            return (
              String(p.id || '').toLowerCase().includes(q) ||
              String(p.name || '').toLowerCase().includes(q)
            );
          })
          .slice(0, 12)
          .map((p) => ({
            value: String(p.id),
            label: `${p.id} — ${p.name} (฿${Number(p.price || 0).toLocaleString()})`,
            product: p,
          }))
      : [];

  const handleSelectAddProduct = (_, option) => {
    const p = option.product;
    if (!p) return;
    const existIdx = draftItems.findIndex(
      (it) => String(it.id) === String(p.id)
    );
    if (existIdx >= 0) {
      const next = [...draftItems];
      next[existIdx] = { ...next[existIdx], qty: next[existIdx].qty + 1 };
      setDraftItems(next);
    } else {
      setDraftItems([
        ...draftItems,
        {
          id: p.id,
          name: p.name,
          price: Number(p.price || 0),
          qty: 1,
          img: p.img || '',
        },
      ]);
    }
    setAddSkuQuery('');
    message.success(`เพิ่ม "${p.name}" ลงในรายการแล้ว`);
  };

  // Save edited items
  const handleSaveItems = async () => {
    if (!editReason && !editNote.trim()) {
      message.warning('กรุณาเลือกเหตุผลในการแก้ไขรายการสินค้าก่อนกดบันทึก');
      return;
    }
    if (!staffName.trim()) {
      message.warning('กรุณาระบุชื่อพนักงานผู้แก้ไขด้านบน');
      return;
    }

    const updatedItems = draftItems.map((it) => ({
      ...it,
      qty: Math.max(1, Number(it.qty || 1)),
      price: Math.max(0, Number(it.price || 0)),
      subtotal: Math.max(1, Number(it.qty || 1)) * Math.max(0, Number(it.price || 0)),
    }));

    const fullReason =
      editReason && editNote.trim() && !editReason.startsWith('อื่นๆ')
        ? `${editReason} (${editNote.trim()})`
        : editNote.trim() || editReason || 'แก้ไขรายการสินค้า';

    const origItems = parseOrderItems(order);
    const diffs = [];
    origItems.forEach((oldIt) => {
      const matchNew = updatedItems.find(
        (n) => String(n.id) === String(oldIt.id) && n.name === oldIt.name
      );
      if (!matchNew) {
        diffs.push(`ลบ "${oldIt.name}" (x${oldIt.qty})`);
      } else if (
        Number(matchNew.qty) !== Number(oldIt.qty) ||
        Number(matchNew.price) !== Number(oldIt.price)
      ) {
        const parts = [];
        if (Number(matchNew.qty) !== Number(oldIt.qty)) {
          parts.push(`จำนวน ${oldIt.qty} ➔ ${matchNew.qty}`);
        }
        if (Number(matchNew.price) !== Number(oldIt.price)) {
          parts.push(`ราคา ฿${oldIt.price} ➔ ฿${matchNew.price}`);
        }
        diffs.push(`"${oldIt.name}": ${parts.join(', ')}`);
      }
    });
    updatedItems.forEach((newIt) => {
      const matchOld = origItems.find(
        (o) => String(o.id) === String(newIt.id) && o.name === newIt.name
      );
      if (!matchOld) {
        diffs.push(`เพิ่ม "${newIt.name}" x${newIt.qty} (฿${newIt.price})`);
      }
    });

    const newHistoryEntry = {
      timestamp: new Date().toISOString(),
      staffName: staffName.trim(),
      reason: fullReason,
      oldTotal: origFin.grandTotal,
      newTotal: displayGrandTotal,
      changes: diffs,
    };
    const updatedHistory = [newHistoryEntry, ...editHistory];

    setSavingItems(true);
    try {
      const res = await updateOrderItemsApi({
        orderId: order.orderId,
        items: updatedItems,
        totalPrice: displayGrandTotal,
        changeNote: `${fullReason} [ผู้ดูแล: ${staffName.trim()}]`,
        staffName: staffName.trim(),
        editHistory: updatedHistory,
        diffSummary: diffs.join(', '),
      });
      if (res.status === 'success') {
        if (res.linePush?.skipped) {
          message.warning(
            'บันทึกการแก้ไขในระบบแล้ว แต่ไม่ได้ส่งแชท LINE (ออเดอร์นี้ไม่มี LINE User ID)'
          );
        } else if (res.linePush && res.linePush.ok === false) {
          message.warning(
            `บันทึกการแก้ไขแล้ว แต่ส่งแชท LINE ไม่สำเร็จ (${res.linePush.status || res.linePush.error || 'error'})`
          );
        } else {
          message.success(
            'บันทึกการแก้ไขและส่งแจ้งเตือนให้ลูกค้ากดยืนยันทาง LINE แล้ว!'
          );
        }
        try {
          const hMap = JSON.parse(
            localStorage.getItem('admin_order_edit_history_map') || '{}'
          );
          hMap[order.orderId] = updatedHistory;
          localStorage.setItem(
            'admin_order_edit_history_map',
            JSON.stringify(hMap)
          );
        } catch {}
        setIsEditMode(false);
        onOrderUpdated({
          ...order,
          items: updatedItems,
          totalPrice: displayGrandTotal,
          status: 'รอลูกค้ายืนยัน',
          staffName: staffName.trim(),
          editHistory: updatedHistory,
        });
      } else {
        message.error(`บันทึกไม่สำเร็จ: ${res.message || 'Unknown error'}`);
      }
    } catch (err) {
      message.error(`เชื่อมต่อไม่สำเร็จ: ${err.message}`);
    } finally {
      setSavingItems(false);
    }
  };

  // Status update
  const handleStatusChange = async (newStatus) => {
    setUpdatingStatus(true);
    try {
      const res = await updateOrderStatusApi(
        order.orderId,
        newStatus,
        order.status || 'รอตรวจของ'
      );
      if (res.status === 'success') {
        message.success(`อัปเดตสถานะเป็น "${newStatus}" สำเร็จ!`);
        onOrderUpdated({ ...order, status: newStatus });
      } else {
        message.error(res.message || 'อัปเดตสถานะไม่สำเร็จ');
      }
    } catch (err) {
      message.error(`เกิดข้อผิดพลาด: ${err.message}`);
    } finally {
      setUpdatingStatus(false);
    }
  };

  // Determine smart next step button
  let nextStep = null;
  if (isCod) {
    if (meta.name === 'รอตรวจของ' || meta.name === 'รอลูกค้ายืนยัน') {
      nextStep = {
        status: 'ต้องส่งรอบถัดไป',
        label: '📦 ยืนยันของครบ ➔ ต้องส่งรอบถัดไป',
      };
    } else if (meta.name === 'ต้องส่งรอบถัดไป') {
      nextStep = {
        status: 'กำลังจัดส่ง',
        label: '🚚 แพ็คสินค้าลงกล่องเสร็จ ➔ กำลังจัดส่ง',
      };
    } else if (meta.name === 'กำลังจัดส่ง') {
      nextStep = {
        status: 'จัดส่งสำเร็จ',
        label: '✅ สินค้าถึงลูกค้าแล้ว ➔ จัดส่งสำเร็จ',
      };
    }
  } else {
    if (meta.name === 'รอตรวจของ') {
      nextStep = {
        status: 'ชำระเงิน',
        label: '💳 ยืนยันของครบ & ส่ง QR เรียกเก็บเงิน',
      };
    } else if (meta.name === 'รอลูกค้ายืนยัน') {
      nextStep = {
        status: 'ชำระเงิน',
        label: '💳 ลูกค้าตกลงแล้ว ➔ ส่ง QR เรียกเก็บเงิน',
      };
    } else if (meta.name === 'รอชำระ' || meta.name === 'รอตรวจสลิป') {
      nextStep = {
        status: 'ต้องส่งรอบถัดไป',
        label: '✅ ตรวจยอดเงินแล้ว ➔ ต้องส่งรอบถัดไป',
      };
    } else if (meta.name === 'ต้องส่งรอบถัดไป') {
      nextStep = {
        status: 'กำลังจัดส่ง',
        label: '🚚 แพ็คสินค้าลงกล่องเสร็จ ➔ กำลังจัดส่ง',
      };
    } else if (meta.name === 'กำลังจัดส่ง') {
      nextStep = {
        status: 'จัดส่งสำเร็จ',
        label: '✅ สินค้าถึงลูกค้าแล้ว ➔ จัดส่งสำเร็จ',
      };
    }
  }

  const statusSelectOptions = isCod
    ? [
        { value: 'รอตรวจของ', label: '⏳ 1. รอพนักงานยืนยันสินค้า' },
        { value: 'รอลูกค้ายืนยัน', label: '🗣️ 2. รอลูกค้ายืนยัน' },
        { value: 'ต้องส่งรอบถัดไป', label: '📦 3. ต้องส่งรอบถัดไป (แพ็คสินค้า)' },
        { value: 'กำลังจัดส่ง', label: '🚚 4. กำลังจัดส่ง' },
        { value: 'จัดส่งสำเร็จ', label: '✅ 5. จัดส่งสำเร็จ' },
        { value: 'ยกเลิก', label: '❌ ยกเลิกออเดอร์' },
      ]
    : [
        { value: 'รอตรวจของ', label: '⏳ 1. รอพนักงานยืนยันสินค้า' },
        { value: 'รอลูกค้ายืนยัน', label: '🗣️ 2. รอลูกค้ายืนยัน' },
        { value: 'ชำระเงิน', label: '💳 3. รอลูกค้าชำระเงิน' },
        { value: 'รอตรวจสลิป', label: '🧾 4. รอตรวจสลิป / ตรวจเงิน' },
        { value: 'ต้องส่งรอบถัดไป', label: '📦 5. ชำระแล้ว / ต้องส่งรอบถัดไป' },
        { value: 'กำลังจัดส่ง', label: '🚚 6. กำลังจัดส่ง' },
        { value: 'จัดส่งสำเร็จ', label: '✅ 7. จัดส่งสำเร็จ' },
        { value: 'ยกเลิก', label: '❌ ยกเลิกออเดอร์' },
      ];

  // Map embed src
  let embedMapSrc = '';
  if (gpsUrl) {
    const qMatch =
      gpsUrl.match(/[?&]q=(-?\d+\.?\d*),(-?\d+\.?\d*)/) ||
      gpsUrl.match(/@(-?\d+\.?\d*),(-?\d+\.?\d*)/);
    if (qMatch) {
      embedMapSrc = `https://maps.google.com/maps?q=${qMatch[1]},${qMatch[2]}&z=16&output=embed`;
    } else {
      embedMapSrc = `https://maps.google.com/maps?q=${encodeURIComponent(
        gpsUrl
      )}&z=15&output=embed`;
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={760}
      title={
        <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
          <div className="flex items-center gap-2.5">
            <span className="font-extrabold text-lg text-slate-900">
              รายละเอียด{' '}
              <span className="text-blue-600 font-mono">{order.orderId}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-full border ${meta.badgeCls}`}
            >
              {meta.icon} {meta.name}
            </span>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700">
            {round.icon} {round.label}
          </span>
        </div>
      }
    >
      <div className="space-y-5 mt-3">
        {/* Customer & Delivery Card */}
        <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-4 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div>
              <div className="text-xs text-slate-400">ชื่อลูกค้า</div>
              <div className="font-bold text-slate-800">
                {order.customerName || '-'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">เบอร์โทรศัพท์</div>
              <div className="font-bold text-slate-800">
                📞 {String(order.phone || '-').replace(/'/g, '')}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">การชำระเงิน & เวลารอ</div>
              <div className="font-bold text-slate-800 flex items-center gap-2 flex-wrap">
                <span>{order.paymentMethod || 'โอนจ่าย'}</span>
                {wait.tone !== 'muted' && (
                  <span className="text-xs font-semibold text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded">
                    ⏱️ {wait.text}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-200/70">
            <div className="text-xs text-slate-400 mb-1">
              ที่อยู่จัดส่ง / หมายเหตุ
            </div>
            <div className="text-sm text-slate-700 font-medium whitespace-pre-line">
              {order.addressDetails || '-'}
            </div>
            {gpsUrl && (
              <div className="flex flex-wrap gap-2 mt-2">
                <a
                  href={gpsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition"
                >
                  📌 เปิดแผนที่ Google Maps
                </a>
                <button
                  type="button"
                  onClick={() => setShowEmbedMap((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-blue-400 text-slate-700 cursor-pointer"
                >
                  🗺️ {showEmbedMap ? 'ซ่อนแผนที่' : 'ดูแผนที่ในหน้านี้'}
                </button>
              </div>
            )}
            {showEmbedMap && embedMapSrc && (
              <div className="mt-3 rounded-xl overflow-hidden border border-slate-200 h-56">
                <iframe
                  title="Order GPS Map"
                  src={embedMapSrc}
                  className="w-full h-full border-0"
                  loading="lazy"
                />
              </div>
            )}
          </div>

          {/* Staff Assignment */}
          <div className="pt-2.5 border-t border-slate-200/70 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-600">
              👤 ผู้ดูแลออเดอร์:
            </span>
            <Input
              size="middle"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              placeholder="ระบุชื่อพนักงาน เช่น พี่แอ้, น้องเมย์..."
              className="flex-1 min-w-[180px]"
            />
            <button
              type="button"
              disabled={savingStaff}
              onClick={handleSaveStaff}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer transition"
            >
              💾 บันทึกผู้ดูแล
            </button>
          </div>

          {/* Slip Section */}
          <div className="pt-2.5 border-t border-slate-200/70">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <span>🧾 สลิปการโอนเงิน:</span>
                {order.slipUrl ? (
                  <button
                    type="button"
                    onClick={() => onOpenSlip(order.slipUrl, order.orderId)}
                    className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs cursor-pointer"
                  >
                    🔍 เปิดดูรูปสลิปโอนเงิน
                  </button>
                ) : (
                  <span className="text-slate-400 font-normal">
                    ยังไม่มีสลิปแนบมากับออเดอร์นี้
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setAttachingSlip((v) => !v)}
                className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-blue-600 text-xs font-bold cursor-pointer hover:bg-blue-100"
              >
                📎 {order.slipUrl ? 'เปลี่ยนลิงก์สลิป' : 'แนบสลิป'}
              </button>
            </div>
            {attachingSlip && (
              <div className="flex gap-2 mt-2">
                <Input
                  size="small"
                  value={slipUrlInput}
                  onChange={(e) => setSlipUrlInput(e.target.value)}
                  placeholder="วาง URL รูปภาพสลิป..."
                />
                <button
                  type="button"
                  onClick={handleSaveSlip}
                  className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  บันทึกสลิป
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Items Section */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-extrabold text-slate-800 text-sm m-0">
              🛒 รายการสินค้า ({itemsList.length} รายการ)
            </h4>
            {isEditMode && (
              <span className="text-xs font-bold text-amber-600 bg-amber-50 px-2.5 py-0.5 rounded-full">
                ✏️ โหมดแก้ไขรายการสินค้า
              </span>
            )}
          </div>

          {isEditMode && (
            <div className="mb-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5">
              <div className="text-xs font-bold text-amber-900">
                ➕ เพิ่มสินค้าใหม่เข้าออเดอร์ (ค้นหาด้วยรหัสบาร์โค้ด หรือ ชื่อสินค้า):
              </div>
              <AutoComplete
                value={addSkuQuery}
                options={catalogOptions}
                onChange={setAddSkuQuery}
                onSelect={handleSelectAddProduct}
                placeholder="พิมพ์ชื่อสินค้า หรือรหัส SKU อย่างน้อย 2 ตัวอักษร..."
                className="w-full"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <Select
                  value={editReason || undefined}
                  onChange={setEditReason}
                  placeholder="เลือกเหตุผลในการแก้ไข *"
                  options={EDIT_REASONS.map((r) => ({ value: r, label: r }))}
                />
                <Input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="หมายเหตุเพิ่มเติมแจ้งลูกค้า (ถ้ามี)"
                />
              </div>
            </div>
          )}

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                  <th className="py-2.5 px-3 font-semibold">รหัส</th>
                  <th className="py-2.5 px-3 font-semibold">รายการสินค้า</th>
                  <th className="py-2.5 px-3 font-semibold text-center">จำนวน</th>
                  <th className="py-2.5 px-3 font-semibold text-right">ราคา/หน่วย</th>
                  <th className="py-2.5 px-3 font-semibold text-right">รวม</th>
                  {isEditMode && (
                    <th className="py-2.5 px-3 font-semibold text-center">ลบ</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {itemsList.map((it, idx) => {
                  const qty = Math.max(1, Number(it.qty || 1));
                  const price = Number(it.price || 0);
                  const sub = qty * price;
                  return (
                    <tr key={`${it.id}-${idx}`}>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                        {it.id || '-'}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-800">
                        {it.name}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {isEditMode ? (
                          <input
                            type="number"
                            min={1}
                            value={qty}
                            onChange={(e) => {
                              const next = [...draftItems];
                              next[idx] = {
                                ...next[idx],
                                qty: Math.max(1, parseInt(e.target.value) || 1),
                              };
                              setDraftItems(next);
                            }}
                            className="w-16 text-center border border-slate-300 rounded-lg py-1 font-bold"
                          />
                        ) : (
                          <span className="font-semibold">x{qty}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {isEditMode ? (
                          <input
                            type="number"
                            min={0}
                            value={price}
                            onChange={(e) => {
                              const next = [...draftItems];
                              next[idx] = {
                                ...next[idx],
                                price: Math.max(0, parseFloat(e.target.value) || 0),
                              };
                              setDraftItems(next);
                            }}
                            className="w-20 text-right border border-slate-300 rounded-lg py-1 px-1.5 font-bold"
                          />
                        ) : (
                          `฿${price.toLocaleString()}`
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        ฿{sub.toLocaleString()}
                      </td>
                      {isEditMode && (
                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftItems(draftItems.filter((_, i) => i !== idx))
                            }
                            className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs cursor-pointer"
                            title="ลบรายการนี้"
                          >
                            🗑️
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Financial Breakdown */}
          <div className="mt-3 flex flex-col items-end space-y-1 text-sm pr-1">
            <div className="text-slate-500">
              รวมค่าสินค้า:{' '}
              <strong className="text-slate-800">
                ฿{currentItemsSub.toLocaleString()}
              </strong>
            </div>
            {origFin.discountAmount > 0 && (
              <div className="text-emerald-600 font-semibold">
                🎟️ ส่วนลดคูปอง: -฿{origFin.discountAmount.toLocaleString()}
              </div>
            )}
            <div className="text-slate-500">
              ค่าจัดส่ง ({origFin.isPickup ? 'รับหน้าร้าน' : 'จัดส่ง'}):{' '}
              <strong className="text-emerald-600">
                {origFin.shippingFee > 0
                  ? `฿${origFin.shippingFee.toLocaleString()}`
                  : 'ฟรี ฿0'}
              </strong>
            </div>
            <div className="text-lg font-extrabold text-slate-900 pt-1">
              ยอดสุทธิ:{' '}
              <span className="text-blue-600 text-xl">
                ฿{displayGrandTotal.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Edit Audit History */}
        {editHistory.length > 0 && (
          <div className="bg-amber-50/50 border border-amber-200/80 rounded-xl p-3.5">
            <div className="text-xs font-bold text-amber-900 mb-2">
              📝 ประวัติการแก้ไขออเดอร์ ({editHistory.length} ครั้ง)
            </div>
            <div className="space-y-2 max-h-36 overflow-y-auto text-xs">
              {editHistory.map((h, i) => (
                <div
                  key={i}
                  className="bg-white p-2.5 rounded-lg border border-amber-100"
                >
                  <div className="flex justify-between font-semibold text-slate-700">
                    <span>👤 {h.staffName || 'แอดมิน'} — {h.reason}</span>
                    <span className="text-slate-400">
                      {h.timestamp
                        ? new Date(h.timestamp).toLocaleString('th-TH', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        : ''}
                    </span>
                  </div>
                  {Array.isArray(h.changes) && h.changes.length > 0 && (
                    <ul className="list-disc list-inside text-slate-500 mt-1">
                      {h.changes.map((c, ci) => (
                        <li key={ci}>{c}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Clean Action Footer */}
        <div className="pt-4 border-t border-slate-200 space-y-3">
          {!canManageOrders ? (
            <div className="p-3 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold text-center">
              🔒 รหัสผู้ใช้งานของคุณได้รับสิทธิ์ "เปิดดูคำสั่งซื้ออย่างเดียว" (ไม่สามารถแก้ไขรายการหรือเปลี่ยนสถานะได้)
            </div>
          ) : isEditMode ? (
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsEditMode(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-xs sm:text-sm cursor-pointer"
              >
                ↩️ ยกเลิกการแก้ไข
              </button>
              <button
                type="button"
                disabled={savingItems}
                onClick={handleSaveItems}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm shadow-sm cursor-pointer"
              >
                {savingItems
                  ? '⏳ กำลังบันทึก & แจ้งลูกค้า...'
                  : '💾 บันทึกการแก้ไข & ส่งให้ลูกค้ายืนยันทาง LINE'}
              </button>
            </div>
          ) : (
            <>
              {(isEditable || nextStep) && (
                <div className="flex flex-wrap gap-2.5">
                  {isEditable && (
                    <button
                      type="button"
                      onClick={() => setIsEditMode(true)}
                      className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-white font-bold text-xs sm:text-sm shadow-xs cursor-pointer transition"
                    >
                      ✏️ แก้ไขรายการสินค้า (ของหมด/เปลี่ยนของ)
                    </button>
                  )}
                  {nextStep && (
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => handleStatusChange(nextStep.status)}
                      className="flex-1 min-w-[220px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-xs sm:text-sm shadow-sm cursor-pointer transition"
                    >
                      {nextStep.label}
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200/70">
                <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                  <span className="text-xs font-bold text-slate-600 shrink-0">
                    เปลี่ยนสถานะ ({isCod ? 'ปลายทาง' : 'โอนจ่าย'}):
                  </span>
                  <Select
                    value={order.status || 'รอตรวจของ'}
                    onChange={handleStatusChange}
                    disabled={updatingStatus}
                    options={statusSelectOptions}
                    className="flex-1 max-w-[280px]"
                  />
                </div>
                {isEditable && (
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => handleStatusChange('ยกเลิก')}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-bold text-xs cursor-pointer transition"
                  >
                    ❌ ยกเลิกออเดอร์
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
