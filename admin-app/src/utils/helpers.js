import { API_BASE_URL } from '../api/client';

export function cleanPhoneNumber(p) {
  if (!p) return '';
  let s = String(p).replace(/'/g, '').replace(/\D/g, '');
  if (s.startsWith('66') && s.length === 11) {
    s = '0' + s.slice(2);
  }
  return s;
}

export function isValidThaiPhone(p) {
  const c = cleanPhoneNumber(p);
  return /^0[689]\d{8}$/.test(c) || /^0[23457]\d{7,8}$/.test(c);
}

export function formatThaiPhoneNumber(raw) {
  const c = cleanPhoneNumber(raw);
  if (c.length === 10) {
    return `${c.slice(0, 3)}-${c.slice(3, 6)}-${c.slice(6)}`;
  }
  return raw || '-';
}

export function isPointRedemptionProduct(p) {
  if (!p) return false;
  const price = Number(p.price || 0);
  const name = String(p.name || '');
  const cat = String(p.category || '');
  const tag = String(p.tag || '');
  if (price >= 50000) return true;
  if (/แลกแต้ม|สะสมแต้ม|ของรางวัลแลกแต้ม|ใช้แต้มแลก/.test(`${name} ${cat} ${tag}`)) {
    return true;
  }
  return false;
}

export function getProductUnitInfo(productOrName) {
  const name =
    typeof productOrName === 'string'
      ? productOrName
      : String(productOrName?.name || '');
  if (/ลัง|1[xX]\d+/.test(name)) return { unit: 'ลัง' };
  if (/แพ็ค|แพค/.test(name)) return { unit: 'แพ็ค' };
  if (/ถุง/.test(name)) return { unit: 'ถุง' };
  if (/ขวด/.test(name)) return { unit: 'ขวด' };
  if (/กระป๋อง/.test(name)) return { unit: 'กระป๋อง' };
  if (/กล่อง/.test(name)) return { unit: 'กล่อง' };
  if (/กิโล|กก\./.test(name)) return { unit: 'กก.' };
  return { unit: 'ชิ้น' };
}

export function hasValidProductImage(p) {
  const raw = String(p?.img || p?.image || '').trim();
  if (!raw || raw === '-' || raw === 'null' || raw === 'undefined') return false;
  if (/placehold\.co|placeholder\.com|no-image|no_image/i.test(raw)) return false;
  return true;
}

export function getOptimizedImageUrl(url) {
  if (!url) return 'https://placehold.co/200x200/f1f5f9/94a3b8?text=No+Image';
  const s = String(url).trim();
  if (!s || s === '-') {
    return 'https://placehold.co/200x200/f1f5f9/94a3b8?text=No+Image';
  }
  const driveMatch =
    s.match(/\/d\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (driveMatch && s.includes('google')) {
    return `https://lh3.googleusercontent.com/d/${driveMatch[1]}=w400`;
  }
  return s;
}

export function getStatusMeta(status, order) {
  const s = String(status || '').trim();
  const hasSlip = !!(order && order.slipUrl && String(order.slipUrl).trim() !== '');

  if (
    s === 'กำลังตรวจสอบออเดอร์' ||
    s === 'รอตรวจสอบ' ||
    s === 'รอตรวจของ' ||
    s === 'รอพนักงานยืนยันสินค้า'
  ) {
    return {
      name: 'รอตรวจของ',
      icon: '⏳',
      badgeCls: 'bg-amber-50 text-amber-700 border-amber-200',
      dotCls: 'bg-amber-500',
    };
  }
  if (s === 'รอการยืนยัน' || s === 'รอลูกค้ายืนยัน') {
    return {
      name: 'รอลูกค้ายืนยัน',
      icon: '🗣️',
      badgeCls: 'bg-purple-50 text-purple-700 border-purple-200',
      dotCls: 'bg-purple-500',
    };
  }
  if (s === 'รอตรวจสลิป' || s === 'รอตรวจเงิน') {
    return {
      name: 'รอตรวจสลิป',
      icon: '🧾',
      badgeCls: 'bg-teal-50 text-teal-700 border-teal-200',
      dotCls: 'bg-teal-500',
    };
  }
  if (s === 'ชำระเงิน' || s === 'รอชำระเงิน' || s === 'รอชำระ') {
    if (hasSlip) {
      return {
        name: 'รอตรวจสลิป',
        icon: '🧾',
        badgeCls: 'bg-teal-50 text-teal-700 border-teal-200',
        dotCls: 'bg-teal-500',
      };
    }
    return {
      name: 'รอชำระ',
      icon: '💳',
      badgeCls: 'bg-sky-50 text-sky-700 border-sky-200',
      dotCls: 'bg-sky-500',
    };
  }
  if (
    s === 'กำลังจัดเตรียมสินค้า' ||
    s === 'เตรียมออเดอร์' ||
    s === 'จัดเตรียมสินค้าพร้อมส่ง' ||
    s === 'ต้องส่งรอบถัดไป' ||
    s === 'ชำระแล้ว'
  ) {
    return {
      name: 'ต้องส่งรอบถัดไป',
      icon: '📦',
      badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
      dotCls: 'bg-blue-500',
    };
  }
  if (s === 'กำลังจัดส่ง') {
    return {
      name: 'กำลังจัดส่ง',
      icon: '🚚',
      badgeCls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      dotCls: 'bg-indigo-500',
    };
  }
  if (s === 'จัดส่งสำเร็จ' || s === 'ยืนยันแล้ว') {
    return {
      name: 'จัดส่งสำเร็จ',
      icon: '✅',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dotCls: 'bg-emerald-500',
    };
  }
  if (s === 'ยกเลิก') {
    return {
      name: 'ยกเลิก',
      icon: '❌',
      badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
      dotCls: 'bg-rose-500',
    };
  }
  return {
    name: s || 'รอตรวจของ',
    icon: '⏳',
    badgeCls: 'bg-amber-50 text-amber-700 border-amber-200',
    dotCls: 'bg-amber-500',
  };
}

export function parseDbTimestamp(ts) {
  if (!ts) return null;
  if (ts instanceof Date) return isNaN(ts.getTime()) ? null : ts;
  const s = String(ts).trim();
  // D1 CURRENT_TIMESTAMP formats as "YYYY-MM-DD HH:MM:SS" in UTC without Z
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
    const d = new Date(s.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export function getOrderWaitingTimeInfo(order) {
  if (!order || !order.timestamp) return { text: '-', tone: 'muted' };
  const meta = getStatusMeta(order.status, order);
  if (meta.name === 'จัดส่งสำเร็จ' || meta.name === 'ยกเลิก') {
    return { text: 'เสร็จสิ้นแล้ว', tone: 'done' };
  }
  const parsed = parseDbTimestamp(order.timestamp);
  if (!parsed) return { text: '-', tone: 'muted' };
  const created = parsed.getTime();
  const diffMins = Math.max(0, Math.floor((Date.now() - created) / 60000));
  let label = '';
  if (diffMins < 1) label = 'เพิ่งสั่งเมื่อสักครู่';
  else if (diffMins < 60) label = `รอ ${diffMins} นาที`;
  else {
    const hrs = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    label =
      hrs < 24
        ? `รอ ${hrs} ชม.${mins > 0 ? ` ${mins} น.` : ''}`
        : `รอ ${Math.floor(hrs / 24)} วัน`;
  }
  let tone = 'green';
  if (diffMins >= 60) tone = 'red';
  else if (diffMins >= 20) tone = 'amber';
  return { text: label, diffMins, tone };
}

export function getOrderDeliveryRoundInfo(order) {
  if (!order) return { label: '-', icon: '🚚', tone: 'blue' };
  if (order.shippingOption === 'รับหน้าร้าน') {
    const pt = order.preorderTime ? ` (${order.preorderTime} น.)` : '';
    return { label: `รับหน้าร้าน${pt}`, icon: '🏪', tone: 'amber' };
  }
  if (order.deliveryType === 'ล่วงหน้า' && order.preorderTime) {
    return { label: `รอบส่ง ${order.preorderTime} น.`, icon: '🕒', tone: 'indigo' };
  }
  let roundLabel = 'ส่งด่วน / รอบถัดไป';
  if (order.timestamp) {
    const d = parseDbTimestamp(order.timestamp);
    if (d) {
      const hm = d.getHours() * 60 + d.getMinutes();
      if (hm <= 9 * 60) roundLabel = 'รอบ 09:00 น.';
      else if (hm <= 13 * 60) roundLabel = 'รอบ 13:00 น.';
      else if (hm <= 16 * 60 + 30) roundLabel = 'รอบ 16:30 น.';
      else roundLabel = 'รอบ 09:00 น. (พรุ่งนี้)';
    }
  }
  return { label: roundLabel, icon: '🚚', tone: 'sky' };
}

export function getOrderStaffName(order) {
  if (!order) return '';
  if (order.staffName && String(order.staffName).trim()) {
    return String(order.staffName).trim();
  }
  try {
    const map = JSON.parse(localStorage.getItem('admin_order_staff_map') || '{}');
    if (order.orderId && map[order.orderId]) return map[order.orderId];
  } catch {}
  return '';
}

export function getOrderEditHistory(order) {
  if (!order) return [];
  if (Array.isArray(order.editHistory) && order.editHistory.length > 0) {
    return order.editHistory;
  }
  if (order.editHistoryJson) {
    try {
      const parsed = JSON.parse(order.editHistoryJson);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  try {
    const map = JSON.parse(
      localStorage.getItem('admin_order_edit_history_map') || '{}'
    );
    if (order.orderId && Array.isArray(map[order.orderId])) {
      return map[order.orderId];
    }
  } catch {}
  return [];
}

export function parseOrderItems(order) {
  if (!order) return [];
  if (Array.isArray(order.items)) return order.items;
  const raw = order.items || order.itemsJson || order.items_json;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

export function extractOrderFinancials(order, currentItemsSubtotal) {
  const items = parseOrderItems(order);
  const itemsSub =
    currentItemsSubtotal !== undefined
      ? currentItemsSubtotal
      : items.reduce(
          (s, i) =>
            s + Number(i.subtotal || Number(i.price || 0) * Number(i.qty || 1)),
          0
        );
  const grandTotal = Number(order?.totalPrice ?? order?.totalAmount ?? 0);
  const isPickup = order?.shippingOption === 'รับหน้าร้าน';
  const explicitShipping =
    order?.shippingFee !== undefined && order?.shippingFee !== null
      ? Number(order.shippingFee)
      : null;
  const explicitDiscount =
    order?.discountAmount !== undefined && order?.discountAmount !== null
      ? Number(order.discountAmount)
      : null;

  let shippingFee = 0;
  let discountAmount = 0;

  if (isPickup) {
    shippingFee = 0;
    discountAmount =
      explicitDiscount !== null
        ? explicitDiscount
        : Math.max(0, itemsSub - grandTotal);
  } else if (explicitShipping !== null || explicitDiscount !== null) {
    shippingFee =
      explicitShipping !== null
        ? explicitShipping
        : Math.max(0, grandTotal - itemsSub + (explicitDiscount || 0));
    discountAmount =
      explicitDiscount !== null
        ? explicitDiscount
        : Math.max(0, itemsSub + shippingFee - grandTotal);
  } else if (grandTotal >= itemsSub) {
    shippingFee = grandTotal - itemsSub;
    discountAmount = 0;
  } else {
    shippingFee = 0;
    discountAmount = itemsSub - grandTotal;
  }

  return {
    itemsSubtotal: itemsSub,
    shippingFee,
    discountAmount,
    grandTotal,
    isPickup,
  };
}

export function extractGpsUrl(gpsRaw) {
  const str = String(gpsRaw || '').trim();
  if (!str) return '';
  const hyperMatch = str.match(/HYPERLINK\(\s*"([^"]+)"/i);
  if (hyperMatch) return hyperMatch[1];
  const coordMatch = str.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (coordMatch) {
    return `https://www.google.com/maps?q=${coordMatch[1]},${coordMatch[2]}`;
  }
  if (str.startsWith('http://') || str.startsWith('https://')) return str;
  return '';
}

export function normalizeGpsCoordinate(rawGps) {
  if (!rawGps) return { coords: '', url: '', key: '' };
  const str = String(rawGps).trim();
  const match = str.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (match) {
    const lat = parseFloat(match[1]);
    const lng = parseFloat(match[2]);
    if (!isNaN(lat) && !isNaN(lng)) {
      const roundedKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
      const cleanCoords = `${lat.toFixed(6).replace(/\.?0+$/, '')},${lng
        .toFixed(6)
        .replace(/\.?0+$/, '')}`;
      return {
        coords: cleanCoords,
        url: `https://www.google.com/maps?q=${cleanCoords}`,
        key: roundedKey,
      };
    }
  }
  const hyperMatch = str.match(/HYPERLINK\(\s*"([^"]+)"/i);
  if (hyperMatch) {
    return { coords: hyperMatch[1], url: hyperMatch[1], key: hyperMatch[1].toLowerCase() };
  }
  if (str.startsWith('http://') || str.startsWith('https://')) {
    return { coords: str, url: str, key: str.toLowerCase() };
  }
  return { coords: '', url: '', key: '' };
}

export function cleanPhysicalAddressText(rawDetails) {
  if (!rawDetails) return '';
  let text = String(rawDetails)
    .replace(/🏪\s*\[รับหน้าร้าน\][^\n]*/g, '')
    .replace(/🕒\s*\[สั่งล่วงหน้า:[^\]]*\]/g, '')
    .replace(/🎟️\s*โค้ดส่วนลด:[^\n]*/g, '')
    .replace(/📝\s*หมายเหตุ:[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text === 'รับทันที' || text === '-') text = '';
  return text;
}

export function getMemberShopName(m, allOrders = []) {
  if (!m) return '';
  if (m.shopName && String(m.shopName).trim()) return String(m.shopName).trim();
  if (
    m.addressLabel &&
    String(m.addressLabel).trim() &&
    m.addressLabel !== 'ที่อยู่ของฉัน'
  ) {
    return String(m.addressLabel).trim();
  }
  if (
    m.address_label &&
    String(m.address_label).trim() &&
    m.address_label !== 'ที่อยู่ของฉัน'
  ) {
    return String(m.address_label).trim();
  }
  try {
    const shopMap = JSON.parse(
      localStorage.getItem('admin_member_shop_map') || '{}'
    );
    if (m.userId && shopMap[m.userId]) return shopMap[m.userId];
  } catch {}
  const cleanMemPhone = cleanPhoneNumber(m.phone);
  const matchedOrder = allOrders.find(
    (o) =>
      (m.userId && o.userId && o.userId === m.userId) ||
      (cleanMemPhone &&
        cleanMemPhone.length >= 9 &&
        cleanPhoneNumber(o.phone) === cleanMemPhone)
  );
  if (matchedOrder?.addressDetails) {
    const shopMatch = String(matchedOrder.addressDetails).trim().match(/(ร้าน[^\s,]+)/);
    if (shopMatch) return shopMatch[1];
  }
  return '';
}

function isRealLineUserId(uid) {
  const s = String(uid || '').trim();
  return /^U[0-9a-f]{16,}$/i.test(s);
}

function isMockUserId(uid) {
  const s = String(uid || '').trim();
  if (!s) return true;
  if (/^(web-user|web-test-user|guest|member-line|unknown)$/i.test(s)) return true;
  if (s.startsWith('PHONE_') || s.startsWith('WEB_')) return true;
  return false;
}

function mergeSavedAddressesJson(aRaw, bRaw) {
  const parseArr = (raw) => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const p = JSON.parse(raw);
        if (Array.isArray(p)) return p;
      } catch {}
    }
    return [];
  };
  const combined = [...parseArr(aRaw), ...parseArr(bRaw)];
  if (combined.length === 0) return '[]';
  const seen = new Set();
  const unique = [];
  combined.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const key = `${String(item.addressDetails || item.details || '').trim()}|${String(
      item.gpsLocation || item.gps || ''
    ).trim()}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  });
  return JSON.stringify(unique);
}

export function getUnifiedMembersList(allMembers = [], allOrders = []) {
  const unifiedMap = new Map();
  const phoneToKeyMap = new Map();

  // ใช้เบอร์โทรศัพท์เป็นรหัสหลักในการรวมบัญชี (กรณีลูกค้าเข้าทั้งจากคอมพิวเตอร์และมือถือ LINE)
  (allMembers || []).forEach((m) => {
    const rawUid = String(m.userId || m.user_id || '').trim();
    const cleanP = cleanPhoneNumber(m.phone);
    const hasValidPhone = cleanP && isValidThaiPhone(cleanP);

    if (!rawUid && !hasValidPhone) return;
    if (isMockUserId(rawUid) && !hasValidPhone) return;

    const existingKeyByPhone = hasValidPhone ? phoneToKeyMap.get(cleanP) : null;

    if (existingKeyByPhone && unifiedMap.has(existingKeyByPhone)) {
      const existing = unifiedMap.get(existingKeyByPhone);
      const preferIncomingId =
        isRealLineUserId(rawUid) && !isRealLineUserId(existing.userId);
      const finalUid = preferIncomingId ? rawUid : existing.userId;

      const merged = {
        ...existing,
        userId: finalUid,
        displayName: existing.displayName || m.displayName || m.display_name || '',
        statusMessage:
          existing.statusMessage || m.statusMessage || m.status_message || '',
        email: existing.email || m.email || '',
        pictureUrl: existing.pictureUrl || m.pictureUrl || m.picture_url || '',
        phone: existing.phone || cleanP || m.phone || '',
        shopName: existing.shopName || m.shopName || '',
        addressLabel:
          existing.addressLabel || m.addressLabel || m.address_label || '',
        addressDetails:
          existing.addressDetails || m.addressDetails || m.address_details || '',
        gpsLocation:
          existing.gpsLocation || m.gpsLocation || m.gps_location || '',
        savedAddresses: mergeSavedAddressesJson(
          existing.savedAddresses,
          m.savedAddresses || m.saved_addresses_json
        ),
        registeredAt:
          existing.registeredAt || m.registeredAt || m.registered_at || '',
      };

      if (finalUid !== existingKeyByPhone) {
        unifiedMap.delete(existingKeyByPhone);
        unifiedMap.set(finalUid, merged);
        phoneToKeyMap.set(cleanP, finalUid);
      } else {
        unifiedMap.set(existingKeyByPhone, merged);
      }
      return;
    }

    const canonicalKey =
      !isMockUserId(rawUid) ? rawUid : `PHONE_${cleanP}`;

    if (unifiedMap.has(canonicalKey)) {
      const existing = unifiedMap.get(canonicalKey);
      unifiedMap.set(canonicalKey, {
        ...existing,
        displayName: existing.displayName || m.displayName || m.display_name || '',
        pictureUrl: existing.pictureUrl || m.pictureUrl || m.picture_url || '',
        phone: existing.phone || cleanP || m.phone || '',
        addressLabel:
          existing.addressLabel || m.addressLabel || m.address_label || '',
        addressDetails:
          existing.addressDetails || m.addressDetails || m.address_details || '',
        gpsLocation:
          existing.gpsLocation || m.gpsLocation || m.gps_location || '',
        savedAddresses: mergeSavedAddressesJson(
          existing.savedAddresses,
          m.savedAddresses || m.saved_addresses_json
        ),
      });
    } else {
      unifiedMap.set(canonicalKey, {
        ...m,
        userId: canonicalKey,
        phone: hasValidPhone ? cleanP : m.phone || '',
      });
    }

    if (hasValidPhone) {
      phoneToKeyMap.set(cleanP, canonicalKey);
    }
  });

  // ผูกข้อมูลเพิ่มเติมจากตาราง orders (รวมถึงดึงชื่อลูกค้ามาเติมกรณีเข้าผ่านเว็บแล้วชื่อว่าง)
  (allOrders || []).forEach((o) => {
    if (o.status === 'ยกเลิก') return;
    const oUid = String(o.userId || o.user_id || '').trim();
    const cleanP = cleanPhoneNumber(o.phone);
    const hasValidPhone = cleanP && cleanP.length >= 9;
    const orderCustName = String(o.customerName || o.customer_name || '').trim();

    let targetKey = null;
    if (hasValidPhone && phoneToKeyMap.has(cleanP)) {
      targetKey = phoneToKeyMap.get(cleanP);
    } else if (!isMockUserId(oUid) && unifiedMap.has(oUid)) {
      targetKey = oUid;
    }

    if (targetKey && unifiedMap.has(targetKey)) {
      const existing = unifiedMap.get(targetKey);
      if (!existing.displayName && orderCustName) {
        existing.displayName = orderCustName;
      }
      if (!existing.phone && hasValidPhone) existing.phone = cleanP;
      if (!existing.addressDetails && o.addressDetails) {
        existing.addressDetails = o.addressDetails;
      }
      if (!existing.gpsLocation && o.gpsLocation) {
        existing.gpsLocation = o.gpsLocation;
      }
      if (isRealLineUserId(oUid) && !isRealLineUserId(existing.userId)) {
        unifiedMap.delete(targetKey);
        existing.userId = oUid;
        unifiedMap.set(oUid, existing);
        if (hasValidPhone) phoneToKeyMap.set(cleanP, oUid);
      }
    } else if (!isMockUserId(oUid) || hasValidPhone) {
      const newKey = !isMockUserId(oUid) ? oUid : `PHONE_${cleanP}`;
      if (!unifiedMap.has(newKey)) {
        unifiedMap.set(newKey, {
          userId: newKey,
          displayName: orderCustName || 'ลูกค้าสั่งซื้อ',
          phone: cleanP,
          addressDetails: o.addressDetails || o.address_details || '',
          gpsLocation: o.gpsLocation || o.gps_location || '',
          registeredAt: o.timestamp || '',
          fromOrdersTable: true,
        });
        if (hasValidPhone) {
          phoneToKeyMap.set(cleanP, newKey);
        }
      }
    }
  });

  return Array.from(unifiedMap.values());
}

export function getMemberOrdersList(m, allOrders = []) {
  if (!m) return [];
  const cleanMemPhone = cleanPhoneNumber(m.phone);
  const memName = String(m.displayName || m.display_name || '')
    .trim()
    .toLowerCase();
  return (allOrders || [])
    .filter((o) => {
      if (o.status === 'ยกเลิก') return false;
      const mUid = m.userId || m.user_id || '';
      const oUid = o.userId || o.user_id || '';
      if (mUid && oUid && oUid === mUid) return true;
      const oPhone = cleanPhoneNumber(o.phone);
      if (cleanMemPhone && cleanMemPhone.length >= 9 && oPhone === cleanMemPhone) {
        return true;
      }
      const oName = String(o.customerName || o.customer_name || '')
        .trim()
        .toLowerCase();
      if (memName && memName.length >= 2 && oName === memName) return true;
      return false;
    })
    .sort((a, b) => {
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });
}

export function getMemberOrderStats(m, allOrders = []) {
  const memberOrders = getMemberOrdersList(m, allOrders);
  if (memberOrders.length === 0) {
    return { count: 0, lastOrderDate: null, lastOrderTotal: 0, totalSpent: 0 };
  }
  let latestTs = 0;
  let latestTotal = 0;
  let totalSpent = 0;
  memberOrders.forEach((o) => {
    const p = Number(o.totalPrice || 0);
    totalSpent += p;
    const ts = o.timestamp ? new Date(o.timestamp).getTime() : 0;
    if (ts >= latestTs) {
      latestTs = ts;
      latestTotal = p;
    }
  });
  return {
    count: memberOrders.length,
    lastOrderDate: latestTs > 0 ? new Date(latestTs) : null,
    lastOrderTotal: latestTotal,
    totalSpent,
  };
}

export function analyzeMemberInsights(m, memberOrders = [], allProducts = [], allOrders = []) {
  const addresses = [];
  const addrMap = new Map();

  const addAddr = (label, details, gps, source, isOrder = false) => {
    const cleanDetails = cleanPhysicalAddressText(details);
    const gpsInfo = normalizeGpsCoordinate(gps);
    if (!cleanDetails && !gpsInfo.coords) return;

    const normTextKey = cleanDetails.toLowerCase().replace(/[\s,.\-/]/g, '');
    let dedupKey = '';
    if (normTextKey && gpsInfo.key) dedupKey = `${normTextKey}|${gpsInfo.key}`;
    else if (normTextKey) dedupKey = `txt:${normTextKey}`;
    else dedupKey = `gps:${gpsInfo.key}`;

    let existingEntry = addrMap.get(dedupKey);
    if (!existingEntry && normTextKey) {
      for (const item of addresses) {
        if (
          item.rawTextKey === normTextKey &&
          (!item.gpsKey || !gpsInfo.key || item.gpsKey === gpsInfo.key)
        ) {
          existingEntry = item;
          break;
        }
      }
    }
    if (!existingEntry && gpsInfo.key) {
      for (const item of addresses) {
        if (
          item.gpsKey === gpsInfo.key &&
          (!item.rawTextKey || !normTextKey || item.rawTextKey === normTextKey)
        ) {
          existingEntry = item;
          break;
        }
      }
    }

    if (existingEntry) {
      if (isOrder) existingEntry.usedCount = (existingEntry.usedCount || 1) + 1;
      if (!existingEntry.gps && gpsInfo.coords) {
        existingEntry.gps = gpsInfo.coords;
        existingEntry.gpsUrl = gpsInfo.url;
        existingEntry.gpsKey = gpsInfo.key;
      }
      if (
        (!existingEntry.details ||
          existingEntry.details.includes('ไม่ได้ระบุบ้านเลขที่')) &&
        cleanDetails
      ) {
        existingEntry.details = cleanDetails;
        existingEntry.rawTextKey = normTextKey;
      }
      return;
    }

    const newEntry = {
      label: label || 'ที่อยู่จัดส่ง',
      details: cleanDetails || 'ปักหมุดพิกัด GPS (ไม่ได้ระบุบ้านเลขที่)',
      gps: gpsInfo.coords,
      gpsUrl: gpsInfo.url,
      gpsKey: gpsInfo.key,
      rawTextKey: normTextKey,
      source: source || 'ที่อยู่หลัก',
      usedCount: isOrder ? 1 : 0,
    };
    addrMap.set(dedupKey, newEntry);
    addresses.push(newEntry);
  };

  addAddr(
    m?.addressLabel ||
      m?.address_label ||
      getMemberShopName(m, allOrders) ||
      'ที่อยู่หลักของลูกค้า',
    m?.addressDetails || m?.address_details,
    m?.gpsLocation || m?.gps_location,
    'ที่อยู่หลัก',
    false
  );

  try {
    const rawSaved = m?.savedAddresses || m?.saved_addresses_json;
    const savedArr =
      typeof rawSaved === 'string'
        ? JSON.parse(rawSaved)
        : Array.isArray(rawSaved)
        ? rawSaved
        : [];
    if (Array.isArray(savedArr)) {
      savedArr.forEach((sa, idx) => {
        addAddr(
          sa.label || sa.name || `ที่อยู่ที่บันทึกไว้ #${idx + 1}`,
          sa.addressDetails || sa.details || sa.address,
          sa.gpsLocation || sa.gps,
          'สมุดที่อยู่',
          false
        );
      });
    }
  } catch {}

  memberOrders.forEach((o) => {
    const dStr = o.timestamp
      ? new Date(o.timestamp).toLocaleDateString('th-TH', {
          day: 'numeric',
          month: 'short',
        })
      : '';
    addAddr(
      'ที่อยู่จัดส่งของลูกค้า',
      o.addressDetails || o.address_details,
      o.gpsLocation || o.gps_location,
      dStr ? `ใช้ล่าสุด ${dStr}` : 'ประวัติจัดส่ง',
      true
    );
  });

  const timeSlots = {
    morning: { label: '🌅 ช่วงเช้า (05:00 - 11:59 น.)', short: 'ช่วงเช้า', count: 0 },
    afternoon: { label: '☀️ ช่วงบ่าย (12:00 - 16:59 น.)', short: 'ช่วงบ่าย', count: 0 },
    evening: { label: '🌆 ช่วงเย็น/ค่ำ (17:00 - 20:59 น.)', short: 'ช่วงเย็น/ค่ำ', count: 0 },
    night: { label: '🌙 ช่วงดึก (21:00 - 04:59 น.)', short: 'ช่วงดึก', count: 0 },
  };
  const dayNames = [
    'วันอาทิตย์',
    'วันจันทร์',
    'วันอังคาร',
    'วันพุธ',
    'วันพฤหัสบดี',
    'วันศุกร์',
    'วันเสาร์',
  ];
  const dayCounts = [0, 0, 0, 0, 0, 0, 0];
  const roundCounts = {};
  const orderTimestamps = [];
  const productStatsMap = {};

  memberOrders.forEach((o) => {
    const ts = o.timestamp ? new Date(o.timestamp).getTime() : 0;
    if (ts > 0 && !isNaN(ts)) {
      orderTimestamps.push(ts);
      const d = new Date(ts);
      const hr = d.getHours();
      if (hr >= 5 && hr < 12) timeSlots.morning.count++;
      else if (hr >= 12 && hr < 17) timeSlots.afternoon.count++;
      else if (hr >= 17 && hr < 21) timeSlots.evening.count++;
      else timeSlots.night.count++;
      dayCounts[d.getDay()]++;
    }

    const rTxt = String(
      o.preorderTime || o.preorder_time || o.deliveryType || o.shippingOption || ''
    ).trim();
    if (rTxt) roundCounts[rTxt] = (roundCounts[rTxt] || 0) + 1;

    const items = parseOrderItems(o);
    items.forEach((it) => {
      const pid = String(it.id || it.name || '').trim();
      if (!pid) return;
      const qty = Math.max(1, Number(it.qty || 1));
      const price = Number(it.price || 0);
      const matchedProd = (allProducts || []).find(
        (p) => String(p.id) === pid || p.name === it.name
      );
      if (
        isPointRedemptionProduct({
          price: price || (matchedProd ? Number(matchedProd.price || 0) : 0),
          name: it.name || matchedProd?.name || '',
          category: matchedProd?.category || '',
          tag: matchedProd?.tag || '',
        })
      ) {
        return;
      }
      if (!productStatsMap[pid]) {
        productStatsMap[pid] = {
          id: pid,
          name: it.name || matchedProd?.name || pid,
          category: matchedProd?.category || 'สินค้าทั่วไป',
          img: it.img || matchedProd?.img || '',
          totalQty: 0,
          orderCount: 0,
          totalSpent: 0,
          purchaseEvents: [],
        };
      }
      const ps = productStatsMap[pid];
      ps.totalQty += qty;
      ps.orderCount += 1;
      ps.totalSpent += qty * price;
      if (ts > 0 && !isNaN(ts)) ps.purchaseEvents.push({ ts, qty });
    });
  });

  const sortedOrderTs = [...orderTimestamps].sort((a, b) => a - b);
  const distinctVisitTs = [];
  sortedOrderTs.forEach((ts) => {
    if (
      distinctVisitTs.length === 0 ||
      ts - distinctVisitTs[distinctVisitTs.length - 1] >= 12 * 3600 * 1000
    ) {
      distinctVisitTs.push(ts);
    }
  });

  let avgOverallIntervalDays = null;
  if (distinctVisitTs.length >= 2) {
    const totalSpanDays =
      (distinctVisitTs[distinctVisitTs.length - 1] - distinctVisitTs[0]) /
      (1000 * 3600 * 24);
    avgOverallIntervalDays = Math.max(
      1,
      Math.round(totalSpanDays / (distinctVisitTs.length - 1))
    );
  }

  let favTimeSlot = null;
  Object.values(timeSlots).forEach((slot) => {
    if (slot.count > 0 && (!favTimeSlot || slot.count > favTimeSlot.count)) {
      favTimeSlot = slot;
    }
  });

  let favDayName = null;
  let maxDayCount = 0;
  dayCounts.forEach((cnt, idx) => {
    if (cnt > maxDayCount) {
      maxDayCount = cnt;
      favDayName = dayNames[idx];
    }
  });

  let favRound = null;
  let maxRoundCount = 0;
  Object.entries(roundCounts).forEach(([rName, cnt]) => {
    if (cnt > maxRoundCount) {
      maxRoundCount = cnt;
      favRound = rName;
    }
  });

  const nowMs = Date.now();
  const favoriteProducts = Object.values(productStatsMap)
    .map((ps) => {
      ps.purchaseEvents.sort((a, b) => a.ts - b.ts);
      const lastEvent =
        ps.purchaseEvents.length > 0
          ? ps.purchaseEvents[ps.purchaseEvents.length - 1]
          : null;
      const unitInfo = getProductUnitInfo(ps.name);
      ps.unit = unitInfo.unit || 'ชิ้น';

      let estimatedDaysPerUnit = 7;
      const nameLower = String(ps.name || '').toLowerCase();
      if (
        nameLower.includes('ไข่') ||
        nameLower.includes('นม') ||
        nameLower.includes('ขนมปัง') ||
        nameLower.includes('น้ำดื่ม')
      ) {
        estimatedDaysPerUnit = 5;
      } else if (
        nameLower.includes('1x') ||
        nameLower.includes('ลัง') ||
        nameLower.includes('แพ็ค') ||
        nameLower.includes('ถุง') ||
        nameLower.includes('กิโล') ||
        nameLower.includes('กก.')
      ) {
        estimatedDaysPerUnit = 10;
      }

      let cycleDays = null;
      let predictionMethod = 'ประเมินจากปริมาณและประเภทสินค้า';

      const distinctProdEvents = [];
      ps.purchaseEvents.forEach((ev) => {
        if (
          distinctProdEvents.length === 0 ||
          ev.ts - distinctProdEvents[distinctProdEvents.length - 1].ts >=
            12 * 3600 * 1000
        ) {
          distinctProdEvents.push({ ...ev });
        } else {
          distinctProdEvents[distinctProdEvents.length - 1].qty += ev.qty;
        }
      });

      if (distinctProdEvents.length >= 2) {
        const spanDays =
          (distinctProdEvents[distinctProdEvents.length - 1].ts -
            distinctProdEvents[0].ts) /
          (1000 * 3600 * 24);
        let priorUnits = 0;
        for (let i = 0; i < distinctProdEvents.length - 1; i++) {
          priorUnits += distinctProdEvents[i].qty;
        }
        const daysPerUnitActual = Math.max(1, spanDays / Math.max(1, priorUnits));
        const lastQty = distinctProdEvents[distinctProdEvents.length - 1].qty;
        cycleDays = Math.max(
          2,
          Math.min(90, Math.round(daysPerUnitActual * lastQty))
        );
        predictionMethod = `คำนวณจากความถี่การซื้อซ้ำจริง (${distinctProdEvents.length} รอบ)`;
      } else if (avgOverallIntervalDays !== null) {
        const lastQty = lastEvent ? lastEvent.qty : 1;
        cycleDays = Math.max(
          3,
          Math.min(
            60,
            Math.round(avgOverallIntervalDays * Math.min(2.5, 0.7 + 0.3 * lastQty))
          )
        );
        predictionMethod = `อ้างอิงรอบการสั่งซื้อเฉลี่ยของลูกค้า (${avgOverallIntervalDays} วัน/รอบ)`;
      } else if (lastEvent) {
        cycleDays = Math.max(
          5,
          Math.min(
            45,
            Math.round(estimatedDaysPerUnit * Math.min(3, 0.7 + 0.3 * lastEvent.qty))
          )
        );
        predictionMethod = `ประเมินจากปริมาณที่ซื้อล่าสุด (${lastEvent.qty} ${ps.unit})`;
      }

      let expectedDepletionDate = null;
      let daysRemaining = null;
      let depletionStatus = 'unknown';
      if (lastEvent && cycleDays !== null) {
        const targetMs = lastEvent.ts + cycleDays * 24 * 3600 * 1000;
        expectedDepletionDate = new Date(targetMs);
        daysRemaining = Math.ceil((targetMs - nowMs) / (1000 * 3600 * 24));
        if (daysRemaining <= 0) depletionStatus = 'overdue';
        else if (daysRemaining <= 3) depletionStatus = 'soon';
        else depletionStatus = 'normal';
      }

      return {
        ...ps,
        lastPurchaseDate: lastEvent ? new Date(lastEvent.ts) : null,
        lastPurchaseQty: lastEvent ? lastEvent.qty : ps.totalQty,
        cycleDays,
        expectedDepletionDate,
        daysRemaining,
        depletionStatus,
        predictionMethod,
      };
    })
    .sort((a, b) => {
      if (b.orderCount !== a.orderCount) return b.orderCount - a.orderCount;
      return b.totalQty - a.totalQty;
    });

  return {
    addresses,
    timeSlots,
    favTimeSlot,
    favDayName,
    maxDayCount,
    favRound,
    avgOverallIntervalDays,
    favoriteProducts,
  };
}

export function getPromoStatusInfo(p) {
  const today = new Date().toISOString().slice(0, 10);
  const isActive = Number(p.is_active ?? (p.active ? 1 : 0)) === 1;
  if (!isActive) {
    return { status: 'inactive', label: '⚪ ปิดใช้งาน', badgeCls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  if (p.start_date && p.start_date.trim() !== '' && today < p.start_date.trim()) {
    return { status: 'scheduled', label: `⏳ รอเริ่ม (${p.start_date})`, badgeCls: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  if (p.end_date && p.end_date.trim() !== '' && today > p.end_date.trim()) {
    return { status: 'expired', label: '🔴 หมดอายุแล้ว', badgeCls: 'bg-rose-50 text-rose-700 border-rose-200' };
  }
  return { status: 'active', label: '🟢 เปิดใช้งานอยู่', badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
}

let cachedOrderVoiceAudio = null;

export function playNotificationChime() {
  // 1. เล่นเสียงติ๊งหน่องนำเบาๆ 0.25 วินาทีเพื่อดึงความสนใจ
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const notes = [659.25, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.11);
        gain.gain.setValueAtTime(0.12, ctx.currentTime + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(
          0.001,
          ctx.currentTime + idx * 0.11 + 0.24
        );
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.11);
        osc.stop(ctx.currentTime + idx * 0.11 + 0.25);
      });
    }
  } catch {}

  // 2. เล่นเสียงผู้หญิง AI พูดว่า "ออเดอร์เข้าแล้วค่ะ"
  setTimeout(() => {
    try {
      const baseUrl = import.meta.env?.BASE_URL || '/';
      const audioSrc = `${baseUrl}order-alert.mp3`;
      if (!cachedOrderVoiceAudio) {
        cachedOrderVoiceAudio = new Audio(audioSrc);
      }
      cachedOrderVoiceAudio.pause();
      cachedOrderVoiceAudio.currentTime = 0;
      cachedOrderVoiceAudio.volume = 1.0;
      cachedOrderVoiceAudio.play().catch(() => {
        // Fallback กรณีเบราว์เซอร์บล็อกไฟล์เสียง ให้ใช้ Web Speech API ภาษาไทยแทน
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance('ออเดอร์เข้าแล้วค่ะ');
          utter.lang = 'th-TH';
          utter.rate = 1.0;
          utter.pitch = 1.1;
          window.speechSynthesis.speak(utter);
        }
      });
    } catch {}
  }, 240);
}
