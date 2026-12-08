export const API_BASE_URL = 'https://kuekoonkan-api.noperfecf.workers.dev';

export const DEFAULT_PERMISSIONS_BY_ROLE = {
  owner: {
    dashboard: true,
    orders_view: true,
    orders_manage: true,
    products_view: true,
    products_manage: true,
    members: true,
    promos: true,
    export_db: true,
    staff_logs: true,
  },
  manager: {
    dashboard: true,
    orders_view: true,
    orders_manage: true,
    products_view: true,
    products_manage: true,
    members: true,
    promos: true,
    export_db: true,
    staff_logs: false,
  },
  order_staff: {
    dashboard: false,
    orders_view: true,
    orders_manage: true,
    products_view: true,
    products_manage: false,
    members: true,
    promos: false,
    export_db: false,
    staff_logs: false,
  },
  stock_staff: {
    dashboard: false,
    orders_view: false,
    orders_manage: false,
    products_view: true,
    products_manage: true,
    members: false,
    promos: false,
    export_db: false,
    staff_logs: false,
  },
};

export function getCurrentAdminSession() {
  try {
    const raw =
      sessionStorage.getItem('kuekoonkan_admin_session') ||
      localStorage.getItem('kuekoonkan_admin_session');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.username) return parsed;
    }
  } catch {}
  return null;
}

export function saveCurrentAdminSession(userObj, remember = true) {
  const str = JSON.stringify(userObj);
  try {
    sessionStorage.setItem('kuekoonkan_admin_session', str);
  } catch {}
  if (remember) {
    localStorage.setItem('kuekoonkan_admin_session', str);
  } else {
    localStorage.removeItem('kuekoonkan_admin_session');
  }
  if (userObj?.displayName) {
    localStorage.setItem('admin_last_staff_name', userObj.displayName);
  }
}

export function clearCurrentAdminSession() {
  try {
    sessionStorage.removeItem('kuekoonkan_admin_session');
    sessionStorage.removeItem('admin_logged_in');
  } catch {}
  localStorage.removeItem('kuekoonkan_admin_session');
  localStorage.removeItem('admin_remember_token');
}

export function hasPermission(user, permKey) {
  if (!user) return false;
  if (user.role === 'owner' || user.username === 'admin') return true;
  return !!user.permissions?.[permKey];
}

function buildAudit(actionType, actionLabel, targetId = '', details = '') {
  const actor = getCurrentAdminSession();
  return {
    username: actor?.username || 'admin',
    staffName: actor?.displayName || 'เจ้าของร้าน (Super Admin)',
    role: actor?.role || 'owner',
    actionType,
    actionLabel,
    targetId: String(targetId || ''),
    details: String(details || ''),
  };
}

async function request(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || `API Error ${res.status}: ${res.statusText}`);
  }
  return data;
}

// ==========================================
// ADMIN AUTH, STAFF ACCOUNTS & AUDIT LOGS
// ==========================================
export async function fetchAdminLoginProfilesApi() {
  const data = await request(
    `${API_BASE_URL}?action=getAdminLoginProfiles&_t=${Date.now()}`
  );
  return data.profiles || [];
}

export async function adminLoginApi(username, password) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'adminLogin',
      username,
      password,
    }),
  });
}

export async function fetchAdminUsersApi() {
  const data = await request(
    `${API_BASE_URL}?action=getAdminUsers&_t=${Date.now()}`
  );
  return data.users || [];
}

export async function saveAdminUserApi(payload, isNew = false) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'saveAdminUser',
      ...payload,
      _audit: buildAudit(
        'STAFF',
        isNew ? 'เพิ่มรหัสพนักงานใหม่' : 'แก้ไขข้อมูล/สิทธิ์พนักงาน',
        payload.username,
        `${isNew ? 'สร้าง' : 'แก้ไข'}บัญชี "${payload.displayName}" (รหัส: ${
          payload.username
        }, ตำแหน่ง: ${payload.role}, สถานะ: ${
          payload.isActive !== false ? 'เปิดใช้งาน' : 'ระงับชั่วคราว'
        })`
      ),
    }),
  });
}

export async function deleteAdminUserApi(username, displayName = '') {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'deleteAdminUser',
      username,
      _audit: buildAudit(
        'STAFF',
        'ลบรหัสพนักงาน',
        username,
        `ลบบัญชีผู้ใช้งาน "${displayName || username}" (${username}) ออกจากระบบ`
      ),
    }),
  });
}

export async function changeMyAdminPasswordApi({
  username,
  currentPassword,
  newPassword,
}) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'changeMyAdminPassword',
      username,
      currentPassword,
      newPassword,
    }),
  });
}

export async function fetchAdminLogsApi(limit = 400) {
  const data = await request(
    `${API_BASE_URL}?action=getAdminLogs&limit=${limit}&_t=${Date.now()}`
  );
  return data.logs || [];
}

export async function logAdminActionApi({
  actionType,
  actionLabel,
  targetId = '',
  details = '',
}) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'logAdminAction',
      log: buildAudit(actionType, actionLabel, targetId, details),
    }),
  }).catch(() => {});
}

// ==========================================
// DATA FETCHING
// ==========================================
export async function fetchOrders() {
  const data = await request(
    `${API_BASE_URL}?action=getAllOrders&_t=${Date.now()}`
  );
  return data.orders || data.data || [];
}

export async function fetchProducts() {
  try {
    const data = await request(
      `${API_BASE_URL}?action=getProducts&all=true&_t=${Date.now()}`
    );
    const list = data?.products || data?.data || [];
    if (Array.isArray(list) && list.length > 0) {
      return list;
    }
  } catch {}

  // Fallback ดึงจากไฟล์สำรอง /products.json อัตโนมัติกรณีโควตา D1 เต็ม
  try {
    const staticRes = await fetch(`/products.json?v=${Date.now()}`);
    if (staticRes.ok) {
      const staticData = await staticRes.json();
      return Array.isArray(staticData) ? staticData : (staticData?.products || []);
    }
  } catch {}
  return [];
}

export async function fetchMembers() {
  const data = await request(
    `${API_BASE_URL}?action=getAllMembers&_t=${Date.now()}`
  );
  return data.members || data.data || [];
}

export async function fetchPromos() {
  const data = await request(
    `${API_BASE_URL}?action=getPromoCodes&_t=${Date.now()}`
  );
  return data.promos || data.data || [];
}

export async function fetchExportSnapshotApi() {
  return request(`${API_BASE_URL}?action=exportDatabase&_t=${Date.now()}`);
}

// ==========================================
// MUTATIONS (WITH AUTOMATIC STAFF AUDIT LOG)
// ==========================================
export async function updateOrderStatusApi(orderId, status, prevStatus = '') {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'updateOrderStatus',
      orderId,
      status,
      _audit: buildAudit(
        'ORDER',
        'เปลี่ยนสถานะออเดอร์',
        orderId,
        `เปลี่ยนสถานะบิล ${orderId}${
          prevStatus ? ` จาก "${prevStatus}"` : ''
        } ➔ เป็น "${status}"`
      ),
    }),
  });
}

export async function updateOrderStaffApi(orderId, staffName) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'updateOrderStaff',
      orderId,
      staffName,
      _audit: buildAudit(
        'ORDER',
        'ระบุผู้ดูแลออเดอร์',
        orderId,
        `กำหนดผู้ดูแลบิล ${orderId} เป็น "${staffName || 'ล้างชื่อผู้ดูแล'}"`
      ),
    }),
  });
}

export async function updateOrderItemsApi({
  orderId,
  items,
  totalPrice,
  changeNote,
  staffName,
  editHistory,
  diffSummary = '',
}) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'updateOrderItems',
      orderId,
      items,
      totalPrice,
      changeNote,
      staffName,
      editHistory,
      diffSummary,
      _audit: buildAudit(
        'ORDER',
        'แก้ไขรายการสินค้าในบิล',
        orderId,
        `แก้ไขบิล ${orderId} ยอดสุทธิใหม่ ฿${Number(
          totalPrice || 0
        ).toLocaleString()} | เหตุผล: ${changeNote || '-'}${
          diffSummary ? ` | รายการที่แก้: ${diffSummary}` : ''
        }`
      ),
    }),
  });
}

export async function uploadOrderSlipApi(orderId, slipUrl) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'uploadSlip',
      orderId,
      slipUrl,
      _audit: buildAudit(
        'ORDER',
        'แนบ/แก้ไขสลิปโอนเงิน',
        orderId,
        `แนบลิงก์สลิปการโอนเงินให้บิล ${orderId}`
      ),
    }),
  });
}

export async function updateProductStatusApi(id, status, productName = '') {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'updateProductStatus',
      id,
      status,
      _audit: buildAudit(
        'PRODUCT',
        'เปิด/ปิดแสดงสินค้าหน้าร้าน',
        id,
        `${
          status === 'active' ? '🟢 เปิดแสดงหน้าร้าน' : '⚪ ปิดซ่อนสินค้า'
        } "${productName || id}" (SKU: ${id})`
      ),
    }),
  });
}

export async function updateProductDetailsApi({
  id,
  name,
  price,
  stock,
  desc,
  status,
  prevPrice,
  prevStock,
}) {
  const changes = [];
  if (prevPrice !== undefined && Number(prevPrice) !== Number(price)) {
    changes.push(`ราคา ฿${prevPrice} ➔ ฿${price}`);
  } else {
    changes.push(`ราคา ฿${price}`);
  }
  if (prevStock !== undefined && Number(prevStock) !== Number(stock)) {
    changes.push(`สต็อก ${prevStock} ➔ ${stock}`);
  } else {
    changes.push(`สต็อก ${stock}`);
  }

  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'updateProductDetails',
      id,
      name,
      price,
      stock,
      desc,
      status,
      _audit: buildAudit(
        'PRODUCT',
        'แก้ไขข้อมูล/ราคา/สต็อกสินค้า',
        id,
        `สินค้า "${name}" (${id}): ${changes.join(', ')} (สถานะ: ${status})`
      ),
    }),
  });
}

export async function uploadProductImageApi({
  productId,
  productName = '',
  base64,
  mimeType = 'image/jpeg',
}) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'uploadProductImage',
      productId,
      base64,
      mimeType,
      _audit: buildAudit(
        'PRODUCT',
        'อัปโหลดรูปภาพสินค้าใหม่',
        productId,
        `อัปโหลดรูปภาพใหม่ให้สินค้า "${productName || productId}" (${productId})`
      ),
    }),
  });
}

export async function deleteProductImageApi({
  productId,
  productName = '',
  originalUrl = '',
}) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'deleteProductImage',
      productId,
      originalUrl,
      _audit: buildAudit(
        'PRODUCT',
        'คืนค่ารูปภาพสินค้าเดิม',
        productId,
        `ลบรูปที่ปรับแต่งและคืนรูปเดิมให้สินค้า "${productName || productId}"`
      ),
    }),
  });
}

export async function aiRemoveBgApi({ productId, productName = '', sourceUrl }) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'aiRemoveBg',
      productId,
      sourceUrl,
      _audit: buildAudit(
        'PRODUCT',
        'ตัดพื้นหลังรูปสินค้าด้วย AI',
        productId,
        `สั่งตัดพื้นหลัง AI รูปสินค้า "${productName || productId}" (${productId})`
      ),
    }),
  });
}

export async function syncPosposApi(allProducts = []) {
  const payload =
    Array.isArray(allProducts) && allProducts.length > 0
      ? {
          productIds: allProducts.map((p) => ({
            id: String(p.id || '').trim(),
            price: Number(p.price || 0),
            stock: Number(p.stock ?? 0),
            status: String(p.status || 'active'),
          })),
          _audit: buildAudit(
            'PRODUCT',
            'ซิงค์สต็อกและราคา POSPOS',
            'POSPOS',
            `กดซิงค์สต็อกและราคาสินค้าจากระบบ POSPOS (${allProducts.length.toLocaleString()} รายการ)`
          ),
        }
      : null;

  return request(`${API_BASE_URL}?action=syncPospos&_t=${Date.now()}`, {
    method: payload ? 'POST' : 'GET',
    headers: payload ? { 'Content-Type': 'application/json' } : {},
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

export async function updateMemberShopNameApi(
  userId,
  shopName,
  customerName = ''
) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'updateMemberProfile',
      userId,
      addressLabel: shopName,
      shopName,
      _audit: buildAudit(
        'MEMBER',
        'บันทึกชื่อร้านลูกค้า',
        userId,
        `ตั้งชื่อร้านของลูกค้า "${customerName || userId}" เป็น "${shopName || '-'}"`
      ),
    }),
  });
}

export async function updateMemberPhoneApi(userId, phone, customerName = '') {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'register',
      userId,
      phone,
      _audit: buildAudit(
        'MEMBER',
        'แก้ไขเบอร์โทรศัพท์ลูกค้า',
        userId,
        `อัปเดตเบอร์โทรลูกค้า "${customerName || userId}" เป็น "${phone || '-'}"`
      ),
    }),
  });
}

export async function sendRestockReminderApi({ userId, customerName, items }) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'sendRestockReminder',
      userId,
      customerName,
      items,
      _audit: buildAudit(
        'MEMBER',
        'ส่ง LINE แจ้งเตือนของใกล้หมด',
        userId,
        `ส่งข้อความ LINE เตือนสั่งซ้ำให้คุณ "${customerName}" (${
          items?.length || 0
        } รายการ)`
      ),
    }),
  });
}

export async function savePromoCodeApi({
  code,
  type,
  amount,
  percent,
  minSpend,
  maxDiscount,
  description,
  startDate,
  endDate,
  isActive,
}) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'savePromoCode',
      code,
      type,
      amount,
      percent,
      minSpend,
      maxDiscount,
      description,
      startDate,
      endDate,
      isActive,
      _audit: buildAudit(
        'PROMO',
        'สร้าง/แก้ไขโค้ดส่วนลด',
        code,
        `บันทึกคูปอง "${code}" (${
          type === 'percent'
            ? `ลด ${percent}%`
            : type === 'shipping'
            ? 'ส่งฟรี'
            : `ลด ฿${amount}`
        }, ขั้นต่ำ ฿${minSpend})`
      ),
    }),
  });
}

export async function togglePromoCodeApi(code, isActive) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'togglePromoCode',
      code,
      isActive,
      _audit: buildAudit(
        'PROMO',
        'เปิด/ปิดโค้ดส่วนลด',
        code,
        `${isActive ? '🟢 เปิดใช้งาน' : '⚪ ปิดใช้งาน'} โค้ดส่วนลด "${code}"`
      ),
    }),
  });
}

export async function deletePromoCodeApi(code) {
  return request(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'deletePromoCode',
      code,
      _audit: buildAudit(
        'PROMO',
        'ลบโค้ดส่วนลด',
        code,
        `ลบโค้ดส่วนลด "${code}" ออกจากระบบ`
      ),
    }),
  });
}
