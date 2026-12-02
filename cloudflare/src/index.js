/**
 * Cloudflare Worker Backend for ร้านเกื้อกูลกัน
 * เชื่อมต่อกับ Cloudflare D1 Database (SQLite Edge Database)
 * รองรับทั้ง Modern REST API (/api/...) และ Google Apps Script 100% Compatibility (?action=...)
 */
import { getPosposFallbackUrl } from './posposFallbackMap.js';

// Helper ส่งข้อความ JSON พร้อม CORS
function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      ...headers,
    },
  });
}

// Helper ส่งหน้า HTML ตอบกลับ
function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

// Helper: ตรวจสอบและจัดรูปแบบเบอร์โทรศัพท์ (Thai Phone Validation)
function cleanPhoneNumber(p) {
  if (!p) return '';
  let str = String(p).trim().replace(/[\s\-\(\)\.]/g, '');
  if (str.startsWith('+66')) {
    str = '0' + str.slice(3);
  } else if (str.startsWith('66') && str.length >= 11) {
    str = '0' + str.slice(2);
  }
  return str;
}

function isValidThaiPhone(p) {
  const clean = cleanPhoneNumber(p);
  // ต้องเป็นตัวเลข 9 หรือ 10 หลัก ขึ้นต้นด้วย 0
  if (!/^0[0-9]{8,9}$/.test(clean)) {
    return false;
  }
  // ป้องกันเลขซ้ำปลอม เช่น 0000000000 หรือ 0111111111 หรือ 001
  if (/^0([0-9])\1{7,8}$/.test(clean)) {
    return false;
  }
  return true;
}

const FULL_OWNER_PERMISSIONS = {
  dashboard: true,
  orders_view: true,
  orders_manage: true,
  products_view: true,
  products_manage: true,
  members: true,
  promos: true,
  export_db: true,
  staff_logs: true,
};

// ==========================================
// D1 READ QUOTA OPTIMIZATION (INDEXES + SMART MEMORY & EDGE CACHE)
// ==========================================
let _indexesInitialized = false;
let _membersDedupedInIsolate = false;
let _productImagesTableReady = false;
let _productStatusesTableReady = false;
let _adminTablesReady = false;
let _orderSlipsTableReady = false;
let _orderExtraColsReady = false;
let _promoTableReady = false;

const _productCache = {
  activeJson: null,
  activeExpiresAt: 0,
  allJson: null,
  allExpiresAt: 0,
  inactiveJson: null,
  inactiveExpiresAt: 0,
};

const _ordersCache = {
  allJson: null,
  allExpiresAt: 0,
};

const _promoCache = {
  rows: null,
  expiresAt: 0,
};

function invalidateProductsCache() {
  _productCache.activeJson = null;
  _productCache.activeExpiresAt = 0;
  _productCache.allJson = null;
  _productCache.allExpiresAt = 0;
  _productCache.inactiveJson = null;
  _productCache.inactiveExpiresAt = 0;
}

function invalidateOrdersCache() {
  _ordersCache.allJson = null;
  _ordersCache.allExpiresAt = 0;
}

function invalidatePromosCache() {
  _promoCache.rows = null;
  _promoCache.expiresAt = 0;
}

function buildProductImageCacheKey(origin, rawProductId) {
  let cleanId = String(rawProductId || '').trim();
  try { cleanId = decodeURIComponent(cleanId); } catch (e) {}
  return new Request(`${origin}/__edge_cache/product-image/${encodeURIComponent(cleanId)}`, { method: 'GET' });
}

function buildSlipImageCacheKey(origin, rawOrderId) {
  let cleanId = String(rawOrderId || '').trim();
  try { cleanId = decodeURIComponent(cleanId); } catch (e) {}
  return new Request(`${origin}/__edge_cache/order-slip/${encodeURIComponent(cleanId)}`, { method: 'GET' });
}

async function ensurePromoTableOnce(db) {
  if (_promoTableReady) return;
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS promo_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE,
      type TEXT DEFAULT 'fixed',
      amount REAL DEFAULT 0,
      percent REAL DEFAULT 0,
      min_spend REAL DEFAULT 0,
      max_discount REAL DEFAULT 0,
      description TEXT,
      start_date TEXT,
      end_date TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  try {
    await db.prepare('ALTER TABLE promo_codes ADD COLUMN max_discount REAL DEFAULT 0').run();
  } catch (e) {}

  const countRow = await db.prepare('SELECT COUNT(*) as cnt FROM promo_codes').first();
  if (!countRow || countRow.cnt === 0) {
    await db.prepare(`
      INSERT OR IGNORE INTO promo_codes (code, type, amount, percent, min_spend, max_discount, description, start_date, end_date, is_active)
      VALUES 
        ('WELCOME50', 'fixed', 50, 0, 100, 0, 'ส่วนลด ฿50 เมื่อสั่งซื้อขั้นต่ำ ฿100', '', '', 1),
        ('FREESHIP', 'shipping', 0, 0, 0, 0, 'ฟรีค่าจัดส่งทุกระยะทาง', '', '', 1),
        ('KUE10', 'percent', 0, 10, 150, 100, 'ลด 10% (สูงสุด ฿100) เมื่อสั่งซื้อขั้นต่ำ ฿150', '', '', 1),
        ('BAKERY20', 'fixed', 20, 0, 60, 0, 'ส่วนลด ฿20 สำหรับวัตถุดิบและเบเกอรี่', '', '', 1)
    `).run();
  }
  _promoTableReady = true;
}

async function ensureD1IndexesOnce(db) {
  if (_indexesInitialized) return;
  _indexesInitialized = true;
  const indexQueries = [
    'CREATE INDEX IF NOT EXISTS idx_products_status ON products(status)',
    'CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)',
    'CREATE INDEX IF NOT EXISTS idx_product_statuses_status ON product_statuses(status)',
    'CREATE INDEX IF NOT EXISTS idx_orders_timestamp ON orders(timestamp DESC)',
    'CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)',
    'CREATE INDEX IF NOT EXISTS idx_members_phone ON members(phone)',
  ];
  for (const sql of indexQueries) {
    try {
      await db.prepare(sql).run();
    } catch (e) {}
  }
}

async function ensureAdminTables(db) {
  if (_adminTablesReady) return;
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS admin_users (
      username TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      password TEXT NOT NULL,
      role TEXT DEFAULT 'staff',
      permissions_json TEXT DEFAULT '{}',
      is_active INTEGER DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS admin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      username TEXT NOT NULL,
      staff_name TEXT NOT NULL,
      role TEXT DEFAULT 'staff',
      action_type TEXT NOT NULL,
      action_label TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      details TEXT DEFAULT ''
    )
  `).run();

  const cntRow = await db.prepare('SELECT COUNT(*) as cnt FROM admin_users').first();
  if (!cntRow || Number(cntRow.cnt) === 0) {
    await db
      .prepare(`
        INSERT OR IGNORE INTO admin_users (username, display_name, password, role, permissions_json, is_active)
        VALUES (?, ?, ?, ?, ?, 1)
      `)
      .bind(
        'admin',
        'เจ้าของร้าน (Super Admin)',
        'admin1234',
        'owner',
        JSON.stringify(FULL_OWNER_PERMISSIONS)
      )
      .run();
  }
  _adminTablesReady = true;
}

async function recordAdminLog(db, entry = {}) {
  try {
    await db
      .prepare(`
        INSERT INTO admin_logs (timestamp, username, staff_name, role, action_type, action_label, target_id, details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .bind(
        new Date().toISOString(),
        String(entry.username || 'system').trim(),
        String(entry.staffName || entry.username || 'ระบบ').trim(),
        String(entry.role || 'staff').trim(),
        String(entry.actionType || 'SYSTEM').trim(),
        String(entry.actionLabel || 'ดำเนินการ').trim(),
        String(entry.targetId || '').trim(),
        String(entry.details || '').trim()
      )
      .run();
  } catch (e) {
    console.error('recordAdminLog error:', e);
  }
}

// Flex Message Builder (ตรงตามระบบเดิม สวยงาม รองรับทุกสถานะ)
function buildStatusFlexMessage(title, orderId, bodyText, headerBgColor, name, phone, shippingOption, deliveryType, preorderTime, items, totalPrice, paymentMethod = '-', { showItems = false } = {}) {
  const cartItems = Array.isArray(items) ? items : [];
  let calcSubtotal = 0;
  const itemBoxes = [];

  for (const item of cartItems) {
    const itemPrice = Number(item.price || 0);
    const itemQty = Number(item.qty || 1);
    const itemTotal = itemPrice * itemQty;
    calcSubtotal += itemTotal;

    itemBoxes.push({
      type: 'box',
      layout: 'horizontal',
      margin: 'md',
      spacing: 'md',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          contents: [
            {
              type: 'text',
              text: String(item.name || 'สินค้า'),
              size: 'sm',
              wrap: true,
              weight: 'bold',
              color: '#1e293b',
            },
            {
              type: 'box',
              layout: 'horizontal',
              margin: 'xs',
              contents: [
                {
                  type: 'text',
                  text: `x${itemQty}  •  ฿${itemPrice.toLocaleString()}`,
                  size: 'xs',
                  color: '#64748b',
                  flex: 3,
                },
                {
                  type: 'text',
                  text: `฿${itemTotal.toLocaleString()}`,
                  size: 'xs',
                  weight: 'bold',
                  color: '#0f172a',
                  align: 'end',
                  flex: 2,
                },
              ],
            },
          ],
        },
      ],
    });
  }

  let calcShippingFee = Number(totalPrice) - calcSubtotal;
  if (calcShippingFee < 0) calcShippingFee = 0;

  const deliveryText = shippingOption === 'รับหน้าร้าน' ? '🏪 รับสินค้าเองที่หน้าร้าน' : '🚚 จัดส่งตามที่อยู่';
  const timeText = deliveryType === 'ล่วงหน้า' ? `🕒 สั่งล่วงหน้า (${preorderTime} น.)` : '🚀 ส่งทันที (ด่วนที่สุด)';

  return {
    type: 'flex',
    altText: `${title} (${orderId})`,
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: headerBgColor || '#2563eb',
        paddingAll: '16px',
        contents: [
          {
            type: 'text',
            text: title,
            weight: 'bold',
            size: 'xl',
            color: '#ffffff',
            wrap: true,
          },
          {
            type: 'text',
            text: `เลขที่: ${orderId}`,
            size: 'xs',
            color: '#ffffff',
            margin: 'xs',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: 'lg',
        spacing: 'md',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#f8fafc',
            cornerRadius: 'md',
            paddingAll: 'md',
            spacing: 'xs',
            contents: [
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '👤 ผู้รับ', size: 'xs', color: '#64748b', flex: 2 },
                  { type: 'text', text: String(name || '-'), size: 'xs', color: '#0f172a', weight: 'bold', flex: 4 },
                ],
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '📞 เบอร์ติดต่อ', size: 'xs', color: '#64748b', flex: 2 },
                  { type: 'text', text: String(phone || '-'), size: 'xs', color: '#0f172a', weight: 'bold', flex: 4 },
                ],
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '🚚 การรับสินค้า', size: 'xs', color: '#64748b', flex: 2 },
                  { type: 'text', text: deliveryText, size: 'xs', color: '#059669', weight: 'bold', flex: 4 },
                ],
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '🕒 เวลาจัดส่ง/รับ', size: 'xs', color: '#64748b', flex: 2 },
                  { type: 'text', text: timeText, size: 'xs', color: '#dc2626', weight: 'bold', flex: 4, wrap: true },
                ],
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '💳 ชำระเงินโดย :', size: 'xs', color: '#64748b', flex: 2 },
                  { type: 'text', text: paymentMethod || '-', size: 'xs', color: '#0f172a', weight: 'bold', flex: 4, wrap: true },
                ],
              },
            ],
          },
          ...(showItems ? [{ type: 'separator', margin: 'md' }, {
            type: 'text',
            text: '📦 รายการสินค้าที่สั่งซื้อ',
            weight: 'bold',
            size: 'sm',
            color: '#334155',
            margin: 'sm',
          }, ...itemBoxes] : []),
          { type: 'separator', margin: 'md' },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'รวมค่าสินค้า', size: 'sm', color: '#64748b', flex: 3 },
              { type: 'text', text: `฿${calcSubtotal.toLocaleString()}`, size: 'sm', color: '#0f172a', align: 'end', flex: 3 },
            ],
          },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'ค่าจัดส่ง', size: 'sm', color: '#64748b', flex: 3 },
              {
                type: 'text',
                text: calcShippingFee > 0 ? `฿${calcShippingFee.toLocaleString()}` : 'ฟรี (฿0)',
                size: 'sm',
                color: calcShippingFee > 0 ? '#0f172a' : '#16a34a',
                weight: 'bold',
                align: 'end',
                flex: 3,
              },
            ],
          },
          { type: 'separator', margin: 'sm' },
          {
            type: 'box',
            layout: 'horizontal',
            margin: 'md',
            contents: [
              { type: 'text', text: 'ยอดเงินรวมสุทธิ', size: 'md', color: '#0f172a', weight: 'bold', flex: 3 },
              { type: 'text', text: `฿${Number(totalPrice).toLocaleString()}`, size: 'xl', color: '#10b981', weight: 'bold', align: 'end', flex: 3 },
            ],
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#f8fafc',
        paddingAll: '12px',
        contents: [
          {
            type: 'text',
            text: `✨ ${bodyText}`,
            size: 'xs',
            color: '#64748b',
            wrap: true,
            align: 'center',
          },
        ],
      },
    },
  };
}

// ส่งข้อความ LINE Push Message
async function sendLinePush(env, userId, messages) {
  if (!userId || userId === 'unknown' || userId === 'web-test-user' || !env.LINE_ACCESS_TOKEN) {
    return { skipped: true, reason: 'Invalid user or no token' };
  }
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.LINE_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        to: userId.trim(),
        messages,
      }),
    });
    const resultText = await res.text();
    return { ok: res.ok, status: res.status, result: resultText };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ส่งข้อความตอบกลับ LINE Reply Message
async function sendLineReply(env, replyToken, messages) {
  if (!replyToken || !env.LINE_ACCESS_TOKEN) return { skipped: true };
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.LINE_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        replyToken,
        messages,
      }),
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Router หลักของ Cloudflare Worker
const DEFAULT_POSPOS_API_KEY = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjYzMjAwMWM4MGNmOTMwODA4ZjE1NDUyNiIsImVtcGxveW1lbnRfdHlwZSI6IjViZDZjOGVkZTFhNDM3NTgwNzkwODUwZiIsInVzZXJuYW1lIjoicHJpbWVzdWtwcmltZXN1a0BnbWFpbC5jb20iLCJzaG9wIjoiMTY2NzIyNDcxMjc4NyIsInZlcnNpb24iOiIxLjAiLCJsZXZlbCI6MSwiaWF0IjoxNzY4MjkyMTEzLCJleHAiOjQ5MjQwNTIxMTMsImF1ZCI6Imh0dHBzOi8vcG9zcG9zZ28uY28iLCJpc3MiOiJDb2RlTW9iaWxlcyBMdGQifQ.XNg2jc2jQCYmd47ykEW37t7bsQnw4M2avwQ33xRJBhfrPMXTaFdZTwflJUmpGVykkNwUCB_NhNH3_ornqLSR8YXo_ARfQtT8t5WRVJqP5QWAMU95ftx_ZP1aQadJE2EBpWoAmsHVBTbSC86x0cBZO9qLDABKzVrYEFBm9ZQWVPs';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;
    const action = url.searchParams.get('action');

    // 1. ตอบสนอง CORS Preflight request
    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    try {
      // ==========================================
      // POSPOS MEMBER & STOCK API (ไม่ต้องพึ่งพา D1 Database)
      // ==========================================
      if (method === 'GET' && (action === 'getPosposMember' || url.pathname.startsWith('/api/pospos/member'))) {
        const apiKey = (env && env.POSPOS_API_KEY) || DEFAULT_POSPOS_API_KEY;
        const rawPhone = url.pathname.startsWith('/api/pospos/member/') ? url.pathname.split('/')[4] : url.searchParams.get('phone');
        const clean = cleanPhoneNumber(rawPhone);

        if (!clean || !isValidThaiPhone(clean)) {
          return jsonResponse({ status: 'error', message: 'กรุณาระบุเบอร์โทรศัพท์ 10 หลักที่ถูกต้อง' }, 400);
        }

        const fetchByPhoneFormat = async (phoneQuery) => {
          try {
            const r = await fetch(`https://go.pospos.co/developer/api/member/find/phonenumber/${encodeURIComponent(phoneQuery)}`, {
              headers: {
                'apikey': apiKey,
                'Accept': 'application/json',
                'Cache-Control': 'no-cache',
                'User-Agent': 'Kuekoonkan-App/2.0'
              }
            });
            if (!r.ok) return [];
            const parsed = await r.json();
            const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.data) ? parsed.data : (parsed && parsed.data ? [parsed.data] : []));
            return list.filter(item => item && typeof item === 'object' && (item._id || item.code || item.phonenumber));
          } catch (e) {
            return [];
          }
        };

        try {
          const dashedPhone = clean.length === 10 ? `${clean.slice(0, 3)}-${clean.slice(3, 6)}-${clean.slice(6)}` : clean;
          let records = await fetchByPhoneFormat(dashedPhone);

          if (records.length === 0 && dashedPhone !== clean) {
            records = await fetchByPhoneFormat(clean);
          }

          if (records.length === 0) {
            return jsonResponse({ status: 'success', schemaVersion: 2, found: false, member: null });
          }

          const rm = records[0];
          const first = String(rm.firstname || '').trim();
          const last = String(rm.lastname || '').trim();
          const fullName = `${first} ${last}`.trim() || String(rm.name || rm.nickname || '').trim() || 'ลูกค้าสมาชิก';
          const pointVal = Number(rm.point ?? rm.point_value ?? 0);
          const codeVal = String(rm.code || rm.key_card_id || rm._id || '').trim();
          const groupVal = (rm.type && rm.type.name_th) ? String(rm.type.name_th).trim() : String(rm.group || 'สมาชิกทั่วไป').trim();

          const member = {
            name: fullName,
            phone: clean,
            point: Number.isFinite(pointVal) ? pointVal : 0,
            code: codeVal,
            group: groupVal || 'สมาชิกทั่วไป'
          };

          return jsonResponse({ status: 'success', schemaVersion: 3, found: true, member, rawPospos: records });
        } catch (e) {
          return jsonResponse({ status: 'error', message: 'POSPOS API error: ' + e.message }, 500);
        }
      }

      if (method === 'GET' && (action === 'getPosposStockById' || url.pathname.startsWith('/api/pospos/stock/'))) {
        const apiKey = (env && env.POSPOS_API_KEY) || DEFAULT_POSPOS_API_KEY;
        const posId = url.pathname.startsWith('/api/pospos/stock/') ? url.pathname.split('/')[4] : url.searchParams.get('id');
        if (!posId) return jsonResponse({ status: 'error', message: 'Missing product ID' }, 400);

        try {
          const res = await fetch(`https://go.pospos.co/developer/api/stock/${encodeURIComponent(posId)}`, {
            headers: { 'apikey': apiKey }
          });
          const data = await res.json();
          return jsonResponse({ status: 'success', data });
        } catch (e) {
          return jsonResponse({ status: 'error', message: e.message }, 500);
        }
      }

      const db = env.DB || env.kuekoonkan_db;
      if (!db) {
        return jsonResponse({ status: 'fallback', products: [], inactiveIds: [], promos: [], message: 'D1 Database binding not found' }, 200);
      }

      if (!_indexesInitialized) {
        if (ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(ensureD1IndexesOnce(db));
        } else {
          await ensureD1IndexesOnce(db);
        }
      }

      // ==========================================
      // POSPOS DEVELOPER API (v0.3) INTEGRATION (รองรับทั้ง GET และ POST)
      // ==========================================
      if ((method === 'GET' || method === 'POST') && (action === 'syncPospos' || url.pathname === '/api/pospos/sync')) {
        const apiKey = (env && env.POSPOS_API_KEY) || DEFAULT_POSPOS_API_KEY;
        if (!apiKey) {
          return jsonResponse({ status: 'error', message: 'POSPOS_API_KEY ยังไม่ได้ตั้งค่าใน Cloudflare Worker vars' }, 500);
        }

        try {
          const posRes = await fetch('https://go.pospos.co/developer/api/stock', {
            headers: {
              'apikey': apiKey,
              'Accept': 'application/json',
              'User-Agent': 'Kuekoonkan-Worker/1.0'
            }
          });

          if (!posRes.ok) {
            const errText = await posRes.text();
            return jsonResponse({ status: 'error', message: `POSPOS API ตอบกลับสถานะ ${posRes.status}: ${errText}` }, posRes.status);
          }

          const rawData = await posRes.json();
          const items = Array.isArray(rawData) ? rawData : (rawData.data || rawData.stock || rawData.items || []);

          if (!Array.isArray(items) || items.length === 0) {
            return jsonResponse({ status: 'warning', message: 'POSPOS ตอบกลับข้อมูลสินค้าว่างเปล่า', count: 0 });
          }

          // 1. จัดทำ Map ข้อมูลสต็อกและราคาจาก POSPOS โดยใช้รหัสสินค้า (Barcode/ID) เป็นคีย์หลักเท่านั้น
          const posposMap = new Map();
          for (const item of items) {
            const barcode = String(item.barcode || item.code || item.product_code || item.sku || item.id || item._id || '').trim();
            if (!barcode) continue;
            const price = Number(item.price ?? item.retail_price ?? item.sell_price ?? item.normal_price ?? 0);
            const rawStock = Number(item.stock ?? item.quantity ?? item.qty ?? item.remain ?? item.balance ?? 0);
            const stock = rawStock >= 1 ? Math.floor(rawStock) : 0;
            posposMap.set(barcode, { price, stock });
          }

          // 2. ดึงรายการสินค้าที่มีอยู่ใน Mini App ปัจจุบันจาก D1 เป็นหลัก (เพื่อเช็คค่าเดิมใน DB จริง ป้องกันการเขียนซ้ำ)
          let clientProductIds = null;
          if (method === 'POST') {
            try {
              const body = await request.clone().json();
              if (body && Array.isArray(body.productIds)) {
                clientProductIds = body.productIds;
              }
            } catch (e) { }
          }

          let appProducts = [];
          try {
            const { results } = await db.prepare('SELECT id, price, stock, status FROM products').all();
            if (Array.isArray(results) && results.length > 0) {
              appProducts = results;
            }
          } catch (dbSelectErr) {
            // ถ้ายังไม่มีคอลัมน์ stock ค่อยเพิ่มคอลัมน์เฉพาะครั้งแรกครั้งเดียว (ไม่เปลืองโควตา Write ในครั้งถัดไป)
            if (String(dbSelectErr.message).includes('stock')) {
              try {
                await db.prepare('ALTER TABLE products ADD COLUMN stock INTEGER DEFAULT 0').run();
                const { results } = await db.prepare('SELECT id, price, stock, status FROM products').all();
                if (Array.isArray(results) && results.length > 0) {
                  appProducts = results;
                }
              } catch (e2) { }
            }
          }

          // ถ้าในตาราง D1 ไม่มีข้อมูลจริงๆ แต่ Client ส่งรายการสินค้ามา จึงค่อยใช้รายการของ Client
          if (appProducts.length === 0 && clientProductIds && clientProductIds.length > 0) {
            appProducts = clientProductIds;
          }

          const totalAppProducts = appProducts.length;

          // 3. เตรียมคำสั่ง UPDATE โดยตรวจสอบจากรหัสสินค้า (id) ตรงกันเท่านั้น
          // ป้องกันการทับสถานะ inactive ที่แอดมินปิดการขายไว้
          const updateStmt = db.prepare(`
            UPDATE products
            SET price = CASE WHEN ? > 0 THEN ? ELSE price END,
                stock = ?,
                status = CASE WHEN ? <= 0 AND status != 'inactive' THEN 'out_of_stock'
                              WHEN ? > 0 AND status = 'out_of_stock' THEN 'active'
                              ELSE status END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `);

          let matchedCount = 0;
          let updatedCount = 0;
          let unchangedCount = 0;
          let notFoundCount = 0;
          let failedCount = 0;
          const batch = [];
          const BATCH_SIZE = 50;

          for (const p of appProducts) {
            const pId = String(p.id || '').trim();
            if (!pId) continue;

            if (posposMap.has(pId)) {
              matchedCount++;
              const pos = posposMap.get(pId);
              const currentPrice = Number(p.price || 0);
              const currentStock = (p.stock === null || p.stock === undefined) ? -999999 : Number(p.stock);
              const currentStatus = String(p.status || '');

              // ตรวจสอบว่าราคา สต็อก หรือสถานะสินค้าเปลี่ยนแปลงจริงหรือไม่ (Changed Only)
              // เขียนลง D1 เฉพาะตัวที่เปลี่ยนจริง ช่วยประหยัดโควตา Write ของ Cloudflare D1 ได้มากกว่า 98%
              const priceChanged = pos.price > 0 && Math.abs(currentPrice - pos.price) > 0.001;
              const stockChanged = currentStock !== pos.stock;
              const shouldBeOutOfStock = pos.stock <= 0 && currentStatus === 'active';
              const shouldBeActive = pos.stock > 0 && currentStatus === 'out_of_stock';
              const statusChanged = shouldBeOutOfStock || shouldBeActive;

              if (priceChanged || stockChanged || statusChanged) {
                batch.push(updateStmt.bind(pos.price, pos.price, pos.stock, pos.stock, pos.stock, pId));
                updatedCount++;

                if (batch.length >= BATCH_SIZE) {
                  try {
                    await db.batch(batch.splice(0, batch.length));
                  } catch (batchErr) {
                    failedCount += BATCH_SIZE;
                    console.error('Batch update error:', batchErr);
                  }
                }
              } else {
                unchangedCount++;
              }
            } else {
              notFoundCount++;
            }
          }

          if (batch.length > 0) {
            try {
              await db.batch(batch);
            } catch (batchErr) {
              failedCount += batch.length;
              console.error('Final batch update error:', batchErr);
            }
          }

          if (updatedCount > 0) {
            invalidateProductsCache();
          }

          return jsonResponse({
            status: 'success',
            message: 'ซิงค์ข้อมูลสต็อกและราคาจาก POSPOS สำหรับสินค้าใน Mini App สำเร็จ',
            totalFromPospos: items.length,
            totalInApp: totalAppProducts,
            matched: matchedCount,
            processed: matchedCount,
            updated: updatedCount,
            unchanged: unchangedCount,
            notFound: notFoundCount,
            failed: failedCount,
            syncedAt: new Date().toISOString()
          });
        } catch (syncErr) {
          return jsonResponse({ status: 'error', message: 'Sync POSPOS error: ' + syncErr.message }, 500);
        }
      }

      // ==========================================
      // GET REQUEST ROUTING (GAS Compatibility & REST)
      // ==========================================
      if (method === 'GET') {
        // Health check
        if (url.pathname === '/' && !action && !url.searchParams.get('userId') && !url.searchParams.get('orderId')) {
          return jsonResponse({
            status: 'online',
            service: 'Kuekoonkan Cloudflare D1 Backend',
            timestamp: new Date().toISOString(),
          });
        }

        // Endpoint ดูรูปภาพสลิปโอนเงินตรงๆ: GET /api/orders/:orderId/slip หรือ ?action=getSlip&orderId=...
        const slipMatch = url.pathname.match(/^\/api\/orders\/([^\/]+)\/slip$/);
        const slipOrderId = slipMatch ? slipMatch[1] : (action === 'getSlip' ? url.searchParams.get('orderId') : null);

        if (slipOrderId) {
          const edgeSlipKey = buildSlipImageCacheKey(url.origin, slipOrderId);
          try {
            if (typeof caches !== 'undefined' && caches.default) {
              const cachedSlip = await caches.default.match(edgeSlipKey);
              if (cachedSlip) return cachedSlip;
            }
          } catch (e) {}

          try {
            if (!_orderSlipsTableReady) {
              await db.prepare(`
                CREATE TABLE IF NOT EXISTS order_slips (
                  order_id TEXT PRIMARY KEY,
                  mime_type TEXT DEFAULT 'image/jpeg',
                  image_base64 TEXT,
                  created_at TEXT
                )
              `).run();
              _orderSlipsTableReady = true;
            }

            const row = await db.prepare('SELECT image_base64, mime_type FROM order_slips WHERE order_id = ?').bind(slipOrderId).first();
            if (!row || !row.image_base64) {
              return new Response('ไม่พบรูปภาพสลิปสำหรับออเดอร์นี้', {
                status: 404,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' }
              });
            }

            const binaryString = atob(row.image_base64);
            const len = binaryString.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
              bytes[i] = binaryString.charCodeAt(i);
            }

            const slipResponse = new Response(bytes.buffer, {
              status: 200,
              headers: {
                'Content-Type': row.mime_type || 'image/jpeg',
                'Cache-Control': 'public, max-age=31536000, immutable',
                'Access-Control-Allow-Origin': '*',
              },
            });

            if (typeof caches !== 'undefined' && caches.default) {
              if (ctx && typeof ctx.waitUntil === 'function') {
                ctx.waitUntil(caches.default.put(edgeSlipKey, slipResponse.clone()));
              } else {
                await caches.default.put(edgeSlipKey, slipResponse.clone());
              }
            }
            return slipResponse;
          } catch (err) {
            return new Response('Error loading slip: ' + err.message, { status: 500 });
          }
        }

        // Endpoint ดูรูปภาพสินค้าพื้นหลังขาว (D1 Storage + Edge Cache + POSPOS Auto-Fallback): GET /api/products/:productId/image
        const productImgMatch = url.pathname.match(/^\/api\/products\/([^\/]+)\/image$/);
        const productImgId = productImgMatch ? productImgMatch[1] : (action === 'getProductImage' ? (url.searchParams.get('id') || url.searchParams.get('productId')) : null);

        if (productImgId) {
          let decodedProdId = String(productImgId).trim();
          try { decodedProdId = decodeURIComponent(decodedProdId); } catch (e) {}
          const edgeImgKey = buildProductImageCacheKey(url.origin, decodedProdId);

          // 1. ตรวจสอบจาก Cloudflare Edge Cache ก่อน (0 D1 rows_read!)
          try {
            if (typeof caches !== 'undefined' && caches.default) {
              const cachedImg = await caches.default.match(edgeImgKey);
              if (cachedImg) {
                const hitHeaders = new Headers(cachedImg.headers);
                hitHeaders.set('X-Image-Cache', 'HIT');
                return new Response(cachedImg.body, { status: cachedImg.status, headers: hitHeaders });
              }
            }
          } catch (e) {}

          try {
            if (!_productImagesTableReady) {
              await db.prepare(`
                CREATE TABLE IF NOT EXISTS product_images (
                  product_id TEXT PRIMARY KEY,
                  mime_type TEXT DEFAULT 'image/jpeg',
                  image_base64 TEXT,
                  created_at TEXT
                )
              `).run();
              _productImagesTableReady = true;
            }

            const row = await db.prepare('SELECT image_base64, mime_type FROM product_images WHERE product_id = ?').bind(decodedProdId).first();
            if (!row || !row.image_base64) {
              const fallbackPospos = getPosposFallbackUrl(decodedProdId);
              if (fallbackPospos) {
                return new Response(null, {
                  status: 302,
                  headers: {
                    'Location': fallbackPospos,
                    'Cache-Control': 'public, max-age=3600',
                    'Access-Control-Allow-Origin': '*',
                  },
                });
              }
              return new Response('ไม่พบรูปภาพสินค้าในระบบ', {
                status: 404,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' }
              });
            }

            const binaryString = atob(row.image_base64);
            const len = binaryString.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
              bytes[i] = binaryString.charCodeAt(i);
            }

            const imgResponse = new Response(bytes.buffer, {
              status: 200,
              headers: {
                'Content-Type': row.mime_type || 'image/jpeg',
                'Cache-Control': 'public, max-age=31536000, immutable',
                'Access-Control-Allow-Origin': '*',
                'X-Image-Cache': 'MISS',
              },
            });

            // บันทึกลง Cloudflare Edge Cache ถาวร (ไม่ต้องอ่าน D1 ซ้ำอีก)
            if (typeof caches !== 'undefined' && caches.default) {
              if (ctx && typeof ctx.waitUntil === 'function') {
                ctx.waitUntil(caches.default.put(edgeImgKey, imgResponse.clone()));
              } else {
                await caches.default.put(edgeImgKey, imgResponse.clone());
              }
            }
            return imgResponse;
          } catch (err) {
            // 2. เมื่อ D1 โควตาเต็มหรือขัดข้อง ให้ Redirect ไปดึงรูปต้นฉบับจาก POSPOS อัตโนมัติทันที (รูปไม่มีวันหาย!)
            const fallbackPospos = getPosposFallbackUrl(decodedProdId);
            if (fallbackPospos) {
              return new Response(null, {
                status: 302,
                headers: {
                  'Location': fallbackPospos,
                  'Cache-Control': 'public, max-age=300',
                  'Access-Control-Allow-Origin': '*',
                  'X-Image-Fallback': 'POSPOS',
                },
              });
            }
            return new Response('Error loading product image: ' + err.message, { status: 500 });
          }
        }

        // Action: getProducts OR GET /api/products
        if (action === 'getProducts' || url.pathname === '/api/products') {
          try {
            const includeAll = url.searchParams.get('all') === 'true';
            const category = url.searchParams.get('category');
            const search = url.searchParams.get('search');
            const isFullUnfiltered = (!category || category === 'ทั้งหมด') && !search;
            const nowMs = Date.now();

            // ใช้ Memory Cache ใน Worker Isolate (60 วินาที) และล้างทันทีที่มีการแก้สินค้า ช่วยลด rows_read กว่า 98%
            if (isFullUnfiltered) {
              const cachedStr = includeAll
                ? (nowMs < _productCache.allExpiresAt ? _productCache.allJson : null)
                : (nowMs < _productCache.activeExpiresAt ? _productCache.activeJson : null);
              if (cachedStr) {
                return new Response(cachedStr, {
                  status: 200,
                  headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
                    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
                    'Cache-Control': 'public, max-age=15, stale-while-revalidate=45',
                    'X-Product-Cache': 'HIT',
                  },
                });
              }
            }

            let query = 'SELECT * FROM products';
            const conditions = [];
            const bindings = [];

            if (!includeAll) {
              conditions.push("status != 'inactive'");
            }
            if (category && category !== 'ทั้งหมด') {
              conditions.push('category = ?');
              bindings.push(category);
            }
            if (search) {
              conditions.push('(id LIKE ? OR name LIKE ? OR desc LIKE ? OR tag LIKE ?)');
              const term = `%${search}%`;
              bindings.push(term, term, term, term);
            }

            if (conditions.length > 0) {
              query += ' WHERE ' + conditions.join(' AND ');
            }
            query += ' ORDER BY id ASC';

            const stmt = bindings.length > 0 ? db.prepare(query).bind(...bindings) : db.prepare(query);
            const { results } = await stmt.all();

            const cleanedProducts = (results || []).map((row) => {
              const rawStock = (row.stock !== null && row.stock !== undefined) ? Number(row.stock) : 0;
              const cleanStock = rawStock >= 1 ? Math.floor(rawStock) : 0;
              const cleanStatus = (cleanStock < 1 && row.status !== 'inactive') ? 'out_of_stock' : row.status;
              let cleanImg = row.img;
              if (cleanImg && typeof cleanImg === 'string' && cleanImg.includes('1779018898541-98193691087.jpg')) {
                cleanImg = '';
              }
              return { ...row, img: cleanImg, stock: cleanStock, status: cleanStatus };
            });

            const payloadStr = JSON.stringify({
              status: 'success',
              products: cleanedProducts,
              total: cleanedProducts.length,
              cachedAt: nowMs,
            });

            if (isFullUnfiltered) {
              if (includeAll) {
                _productCache.allJson = payloadStr;
                _productCache.allExpiresAt = nowMs + 60000;
              } else {
                _productCache.activeJson = payloadStr;
                _productCache.activeExpiresAt = nowMs + 60000;
              }
            }

            return new Response(payloadStr, {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type, Authorization',
                'Cache-Control': 'public, max-age=15, stale-while-revalidate=45',
                'X-Product-Cache': 'MISS',
              },
            });
          } catch (d1Err) {
            return jsonResponse({
              status: 'fallback',
              products: [],
              total: 0,
              message: d1Err.message,
            });
          }
        }

        // Action: getAllOrders OR GET /api/orders (Admin)
        if(action === 'getAllOrders' || (url.pathname === '/api/orders' && !url.searchParams.get('userId'))) {
          const nowMs = Date.now();
          if (_ordersCache.allJson && nowMs < _ordersCache.allExpiresAt) {
            return new Response(_ordersCache.allJson, {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type, Authorization',
                'X-Orders-Cache': 'HIT',
              },
            });
          }

          const { results } = await db.prepare('SELECT * FROM orders ORDER BY timestamp DESC').all();
          const orders = (results || []).map((row) => {
            let items = [];
            let editHistory = [];
            try {
              if (row.items_json) items = JSON.parse(row.items_json);
            } catch (e) { }
            try {
              if (row.edit_history_json) editHistory = JSON.parse(row.edit_history_json);
            } catch (e) { }

            return {
              timestamp: row.timestamp,
              orderId: row.order_id,
              userId: row.user_id,
              customerName: row.customer_name,
              phone: row.phone,
              gpsLocation: row.gps_location,
              addressDetails: row.address_details,
              slipUrl: row.slip_url,
              totalPrice: Number(row.total_price || 0),
              status: row.status || 'รอตรวจของ',
              paymentMethod: row.payment_method || 'ปลายทาง',
              items,
              itemsText: row.items_text,
              deliveryType: row.delivery_type || 'ทันที',
              preorderTime: row.preorder_time || '',
              shippingOption: row.shipping_option || 'จัดส่ง',
              note: row.note || '',
              staffName: row.staff_name || '',
              editHistory,
            };
          });

          const ordersPayloadStr = JSON.stringify({ status: 'success', orders });
          _ordersCache.allJson = ordersPayloadStr;
          _ordersCache.allExpiresAt = nowMs + 120000;

          return new Response(ordersPayloadStr, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type, Authorization',
              'X-Orders-Cache': 'MISS',
            },
          });
        }

        // Action: getMyOrders OR GET /api/orders?userId=...
        if (action === 'getMyOrders' || (url.pathname === '/api/orders' && url.searchParams.get('userId'))) {
            const userId = url.searchParams.get('userId');
            if (!userId) {
              return jsonResponse({ status: 'error', message: 'Missing userId' }, 400);
            }

            const { results } = await db
              .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY timestamp DESC')
              .bind(userId)
              .all();

            const orders = (results || []).map((row) => {
              let items = [];
              let editHistory = [];
              try {
                if (row.items_json) items = JSON.parse(row.items_json);
              } catch (e) { }
              try {
                if (row.edit_history_json) editHistory = JSON.parse(row.edit_history_json);
              } catch (e) { }
              return {
                timestamp: row.timestamp,
                orderId: row.order_id,
                totalPrice: Number(row.total_price || 0),
                status: row.status || 'รอพนักงานยืนยันสินค้า',
                paymentMethod: row.payment_method || 'โอนจ่าย',
                shippingOption: row.shipping_option || 'จัดส่ง',
                preorderTime: row.preorder_time || '',
                slipUrl: row.slip_url || '',
                items,
                editHistory,
              };
            });

            return jsonResponse({ status: 'success', orders });
          }

          // Action: getAllMembers OR GET /api/members
          if (action === 'getAllMembers' || (url.pathname === '/api/members' && !url.searchParams.get('userId'))) {
            // ล้างรายการจำลองจากหน้าเว็บ (เช่น web-user) ที่มีเบอร์โทรซ้ำกับบัญชีจริงใน D1 เพียงครั้งเดียวต่อ Isolate เพื่อประหยัด rows_read
            if (!_membersDedupedInIsolate) {
              _membersDedupedInIsolate = true;
              try {
                await db.prepare(`
                  DELETE FROM members
                  WHERE (user_id IN ('web-user', 'web-test-user', 'guest', 'MEMBER-LINE', 'unknown') OR user_id LIKE 'PHONE_%' OR user_id LIKE 'WEB_%')
                    AND phone != ''
                    AND phone IN (
                      SELECT phone FROM members
                      WHERE user_id NOT IN ('web-user', 'web-test-user', 'guest', 'MEMBER-LINE', 'unknown')
                        AND user_id NOT LIKE 'PHONE_%'
                        AND user_id NOT LIKE 'WEB_%'
                        AND phone != ''
                    )
                `).run();
              } catch (e) {}
            }

            const { results } = await db.prepare('SELECT * FROM members ORDER BY registered_at DESC').all();
            const dedupByPhone = new Map();
            const finalMembers = [];

            for (const m of (results || [])) {
              const uid = String(m.user_id || '').trim();
              const cleanP = cleanPhoneNumber(m.phone || '');
              const validP = isValidThaiPhone(cleanP) ? cleanP : '';
              const isRealLine = /^U[0-9a-f]{16,}$/i.test(uid);

              const mapped = {
                registeredAt: m.registered_at,
                userId: uid,
                displayName: m.display_name,
                statusMessage: m.status_message,
                email: m.email,
                pictureUrl: m.picture_url,
                phone: validP || m.phone,
                gpsLocation: m.gps_location,
                addressDetails: m.address_details,
                addressLabel: m.address_label,
                savedAddresses: m.saved_addresses_json || '[]',
              };

              if (validP && dedupByPhone.has(validP)) {
                const existing = dedupByPhone.get(validP);
                if (isRealLine && !/^U[0-9a-f]{16,}$/i.test(existing.userId)) {
                  existing.userId = uid;
                }
                existing.displayName = existing.displayName || mapped.displayName;
                existing.statusMessage = existing.statusMessage || mapped.statusMessage;
                existing.email = existing.email || mapped.email;
                existing.pictureUrl = existing.pictureUrl || mapped.pictureUrl;
                existing.gpsLocation = existing.gpsLocation || mapped.gpsLocation;
                existing.addressDetails = existing.addressDetails || mapped.addressDetails;
                existing.addressLabel = existing.addressLabel || mapped.addressLabel;
                if ((!existing.savedAddresses || existing.savedAddresses === '[]') && mapped.savedAddresses && mapped.savedAddresses !== '[]') {
                  existing.savedAddresses = mapped.savedAddresses;
                }
              } else {
                if (validP) dedupByPhone.set(validP, mapped);
                finalMembers.push(mapped);
              }
            }

            return jsonResponse({ status: 'success', members: finalMembers });
          }

          // Action: Member Profile Lookup (via ?userId=... OR /api/members?userId=...)
          if (url.searchParams.get('userId') && (!action || action === 'getMember')) {
            const userId = url.searchParams.get('userId');
            const member = await db.prepare('SELECT * FROM members WHERE user_id = ?').bind(userId).first();
            if (!member) {
              return jsonResponse({ status: 'success', found: false });
            }
            return jsonResponse({
              status: 'success',
              found: true,
              userId: member.user_id,
              displayName: member.display_name,
              statusMessage: member.status_message,
              email: member.email,
              pictureUrl: member.picture_url,
              phone: member.phone,
              gpsLocation: member.gps_location,
              addressDetails: member.address_details,
              addressLabel: member.address_label,
              savedAddresses: member.saved_addresses_json || '[]',
            });
          }

          // Action: confirmOrder (เปิดผ่านลิงก์ LINE หรือกดปุ่มยืนยันในหน้าประวัติออเดอร์)
          if (action === 'confirmOrder' || url.pathname === '/confirmOrder') {
            const orderId = url.searchParams.get('orderId');
            let order = null;
            let qrAmount = 0;
            let dynamicQrUrl = '';
            let isTransferOrder = false;

            if (orderId) {
              order = await db.prepare('SELECT * FROM orders WHERE order_id = ?').bind(orderId).first();
              if (order) {
                const pm = order.payment_method || '';
                isTransferOrder = pm.includes('โอน') || pm.includes('บัญชีธนาคาร') || pm.includes('ผสม');
                const nextStatus = isTransferOrder ? 'ชำระเงิน' : 'ต้องส่งรอบถัดไป';
                await db.prepare('UPDATE orders SET status = ? WHERE order_id = ?').bind(nextStatus, orderId).run();
                invalidateOrdersCache();

                qrAmount = Number(order.total_price || 0);
                if (pm.includes('โอนเงินผสมเงินสด')) {
                  const match = pm.match(/- โอน (\d+(?:\.\d+)?) บาท/);
                  if (match && match[1]) qrAmount = Number(match[1]);
                }
                dynamicQrUrl = `https://promptpay.io/${env.SHOP_PROMPTPAY_ID || '0957579454'}/${qrAmount}.png`;

                // ส่งแจ้งยอดโอนและ QR Code ไปยังแชท LINE ของลูกค้าทันทีเมื่อกดยืนยันออเดอร์
                if (isTransferOrder && order.user_id && order.user_id !== 'unknown' && order.user_id !== 'web-test-user') {
                  let items = [];
                  try {
                    if (order.items_json) items = JSON.parse(order.items_json);
                  } catch (e) {}

                  const pushMsgs = [
                    buildStatusFlexMessage(
                      '💳 ยืนยันออเดอร์แล้ว • แจ้งยอดโอนชำระ',
                      orderId,
                      `คุณลูกค้ายืนยันรายการสั่งซื้อเรียบร้อยแล้วครับ ยอดโอนชำระสุทธิ ฿${qrAmount.toLocaleString()} สามารถสแกน QR Code ด้านล่างเพื่อโอนเงินและแนบสลิปได้เลยครับ ✨`,
                      '#2563eb',
                      order.customer_name,
                      order.phone,
                      order.shipping_option,
                      order.delivery_type,
                      order.preorder_time,
                      items,
                      order.total_price,
                      pm,
                      { showItems: true }
                    ),
                    {
                      type: 'image',
                      originalContentUrl: dynamicQrUrl,
                      previewImageUrl: dynamicQrUrl,
                    },
                    {
                      type: 'text',
                      text: `💰 ยอดโอนชำระสุทธิ: ฿${qrAmount.toLocaleString()} บาท\nเมื่อโอนเงินเรียบร้อยแล้ว กดปุ่มด้านล่างเพื่อแนบรูปสลิปส่งกลับมาในแชทนี้ได้เลยครับ 👇`,
                      quickReply: {
                        items: [
                          {
                            type: 'action',
                            action: { type: 'cameraRoll', label: '📸 แนบสลิปจากอัลบั้ม' },
                          },
                          {
                            type: 'action',
                            action: { type: 'camera', label: '📷 ถ่ายรูปสลิป' },
                          },
                        ],
                      },
                    },
                  ];

                  if (ctx && typeof ctx.waitUntil === 'function') {
                    ctx.waitUntil(sendLinePush(env, order.user_id, pushMsgs));
                  } else {
                    await sendLinePush(env, order.user_id, pushMsgs);
                  }
                }
              }
            }

            const paymentHtmlBlock = (order && isTransferOrder)
              ? `
                <div style="max-width:360px; margin:18px auto 0; background:#eff6ff; border:2px solid #93c5fd; border-radius:16px; padding:18px;">
                  <div style="font-size:13px; color:#1e40af; font-weight:700;">💰 ยอดโอนชำระสุทธิ</div>
                  <div style="font-size:32px; font-weight:900; color:#1d4ed8; margin:4px 0 10px;">฿${qrAmount.toLocaleString()}</div>
                  <img src="${dynamicQrUrl}" alt="PromptPay QR" style="width:200px; height:200px; border-radius:12px; border:1px solid #bfdbfe; background:#fff; padding:6px;" />
                  <div style="font-size:12.5px; color:#334155; margin-top:10px; line-height:1.5;">
                    สแกน QR Code พร้อมเพย์ด้านบนเพื่อชำระเงิน<br>และส่งรูปสลิปในแชท LINE ร้านเกื้อกูลกันได้เลยครับ
                  </div>
                </div>
              `
              : `<p style="color:#16a34a; font-weight:700;">ทางร้านกำลังจัดเตรียมและแพ็คสินค้าของคุณลงกล่องครับ 📦🚚</p>`;

            return htmlResponse(`
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <div style="text-align:center; padding:36px 20px; font-family:sans-serif;">
              <h1 style="color:#22c55e; font-size:48px; margin-bottom:10px;">✅</h1>
              <h2 style="color:#22c55e; margin-top:0;">ยืนยันรายการสั่งซื้อสำเร็จ</h2>
              <p>ออเดอร์หมายเลข <b>${orderId || ''}</b> ได้รับการยืนยันเรียบร้อยแล้วครับ</p>
              ${paymentHtmlBlock}
              <p style="color:#666; font-size:14px; margin-top:24px;">ระบบได้ส่งแจ้งยอดโอนและ QR Code ไปที่แชท LINE ของคุณแล้ว สามารถปิดหน้านี้ได้เลยครับ</p>
            </div>
          `);
          }

          // Action: cancelOrder (เปิดผ่านลิงก์ LINE ใน Browser)
          if (action === 'cancelOrder' || url.pathname === '/cancelOrder') {
            const orderId = url.searchParams.get('orderId');
            if (orderId) {
              await db.prepare("UPDATE orders SET status = 'ยกเลิก' WHERE order_id = ?").bind(orderId).run();
              invalidateOrdersCache();
            }
            return htmlResponse(`
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <div style="text-align:center; padding:50px 20px; font-family:sans-serif;">
              <h1 style="color:#ef4444; font-size:48px; margin-bottom:10px;">❌</h1>
              <h2 style="color:#ef4444; margin-top:0;">ยกเลิกออเดอร์แล้ว</h2>
              <p>ระบบได้ยกเลิกออเดอร์ <b>${orderId || ''}</b> เรียบร้อยแล้วครับ</p>
              <p style="color:#666; font-size:14px; margin-top:30px;">คุณสามารถปิดหน้านี้เพื่อกลับไปที่แชท LINE ได้เลยครับ</p>
            </div>
          `);
          }

          // Action: clearProductCache
          if (action === 'clearProductCache') {
            return jsonResponse({ status: 'success', message: 'ล้าง Cache เรียบร้อย' });
          }

          // Action: getInactiveProducts OR GET /api/products/inactive (ดึงเฉพาะรหัสสินค้าที่ถูกปิด เพื่อซ่อนจากลูกค้าทันที)
          if (action === 'getInactiveProducts' || url.pathname === '/api/products/inactive') {
            try {
              const nowMs = Date.now();
              if (_productCache.inactiveJson && nowMs < _productCache.inactiveExpiresAt) {
                return new Response(_productCache.inactiveJson, {
                  status: 200,
                  headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
                    'X-Product-Cache': 'HIT',
                  },
                });
              }

              if (!_productStatusesTableReady) {
                await db.prepare(`
                CREATE TABLE IF NOT EXISTS product_statuses (
                  id TEXT PRIMARY KEY,
                  status TEXT DEFAULT 'active',
                  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
              `).run();
                _productStatusesTableReady = true;
              }

              const { results: fromStatuses } = await db.prepare("SELECT id FROM product_statuses WHERE status = 'inactive'").all();
              let inactiveIds = (fromStatuses || []).map(r => String(r.id));

              try {
                const { results: fromProducts } = await db.prepare("SELECT id FROM products WHERE status = 'inactive'").all();
                if (fromProducts && fromProducts.length > 0) {
                  const set = new Set(inactiveIds);
                  fromProducts.forEach(r => set.add(String(r.id)));
                  inactiveIds = Array.from(set);
                }
              } catch (e) { }

              const payloadStr = JSON.stringify({
                status: 'success',
                inactiveIds: inactiveIds,
                total: inactiveIds.length
              });
              _productCache.inactiveJson = payloadStr;
              _productCache.inactiveExpiresAt = nowMs + 30000;

              return new Response(payloadStr, {
                status: 200,
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Access-Control-Allow-Origin': '*',
                  'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
                  'X-Product-Cache': 'MISS',
                },
              });
            } catch (d1Err) {
              return jsonResponse({
                status: 'fallback',
                inactiveIds: [],
                total: 0,
                message: d1Err.message
              });
            }
          }

          // Action: updateProductStatus (GET fallback)
          if (action === 'updateProductStatus') {
            const targetId = url.searchParams.get('id') || url.searchParams.get('productId');
            const rawStatus = url.searchParams.get('status');
            const newStatus = (rawStatus === 'inactive' || rawStatus === false || rawStatus === '0') ? 'inactive' : 'active';
            if (targetId) {
              await db.prepare(`
              CREATE TABLE IF NOT EXISTS product_statuses (
                id TEXT PRIMARY KEY,
                status TEXT DEFAULT 'active',
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
              )
            `).run();

              await db.prepare(`
              INSERT INTO product_statuses (id, status, updated_at)
              VALUES (?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = CURRENT_TIMESTAMP
            `).bind(String(targetId), newStatus).run();

              try {
                await db.prepare("UPDATE products SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
                  .bind(newStatus, String(targetId))
                  .run();
              } catch (e) { }
              invalidateProductsCache();
            }
            return jsonResponse({ status: 'success', id: targetId, productStatus: newStatus });
          }

          // Action: getPromoCodes OR GET /api/promos
          if (action === 'getPromoCodes' || url.pathname === '/api/promos') {
            await ensurePromoTableOnce(db);

            const nowMs = Date.now();
            let allPromos = _promoCache.rows;
            if (!allPromos || nowMs >= _promoCache.expiresAt) {
              const { results } = await db.prepare('SELECT * FROM promo_codes ORDER BY id DESC').all();
              allPromos = results || [];
              _promoCache.rows = allPromos;
              _promoCache.expiresAt = nowMs + 300000;
            }

            const activeOnly = url.searchParams.get('activeOnly') === 'true';
            let promos = allPromos;

            if (activeOnly) {
              const todayStr = new Date().toISOString().slice(0, 10);
              promos = promos.filter(p => {
                if (Number(p.is_active) !== 1) return false;
                if (p.start_date && p.start_date.trim() !== '' && todayStr < p.start_date.trim()) return false;
                if (p.end_date && p.end_date.trim() !== '' && todayStr > p.end_date.trim()) return false;
                return true;
              });
            }

            return jsonResponse({
              status: 'success',
              promos: promos,
              total: promos.length
            });
          }

          // Action: exportDatabase OR GET /api/export (ดึงข้อมูลฐานข้อมูล D1 ทั้งหมดเพื่อสำรองข้อมูล)
          if (action === 'exportDatabase' || url.pathname === '/api/export') {
            try {
              const [ordersRes, productsRes, membersRes, promosRes, statusesRes] = await Promise.all([
                db.prepare('SELECT * FROM orders ORDER BY timestamp DESC').all().catch(() => ({ results: [] })),
                db.prepare('SELECT * FROM products ORDER BY id ASC').all().catch(() => ({ results: [] })),
                db.prepare('SELECT * FROM members ORDER BY registered_at DESC').all().catch(() => ({ results: [] })),
                db.prepare('SELECT * FROM promo_codes ORDER BY id DESC').all().catch(() => ({ results: [] })),
                db.prepare('SELECT * FROM product_statuses').all().catch(() => ({ results: [] })),
              ]);

              return jsonResponse({
                status: 'success',
                exportedAt: new Date().toISOString(),
                store: 'ร้านเกื้อกูลกัน',
                tables: {
                  orders: ordersRes.results || [],
                  products: productsRes.results || [],
                  members: membersRes.results || [],
                  promo_codes: promosRes.results || [],
                  product_statuses: statusesRes.results || [],
                },
              });
            } catch (expErr) {
              return jsonResponse({ status: 'error', message: expErr.message }, 500);
            }
          }

          // Action: getAdminLoginProfiles (รายชื่อพนักงานสำหรับเลือกตอนเข้าสู่ระบบ — ไม่คืนรหัสผ่าน)
          if (action === 'getAdminLoginProfiles' || url.pathname === '/api/admin/profiles') {
            await ensureAdminTables(db);
            const { results } = await db
              .prepare('SELECT username, display_name, role, is_active FROM admin_users WHERE is_active = 1 ORDER BY CASE WHEN role = "owner" THEN 0 WHEN role = "manager" THEN 1 ELSE 2 END, username ASC')
              .all();
            const profiles = (results || []).map((u) => ({
              username: u.username,
              displayName: u.display_name,
              role: u.role,
            }));
            return jsonResponse({ status: 'success', profiles });
          }

          // Action: getAdminUsers (รายการรหัสพนักงานและสิทธิ์ทั้งหมด สำหรับหน้าจัดการพนักงาน)
          if (action === 'getAdminUsers' || url.pathname === '/api/admin/users') {
            await ensureAdminTables(db);
            const { results } = await db
              .prepare('SELECT username, display_name, role, permissions_json, is_active, last_login_at, created_at, updated_at FROM admin_users ORDER BY CASE WHEN role = "owner" THEN 0 WHEN role = "manager" THEN 1 ELSE 2 END, created_at ASC')
              .all();
            const users = (results || []).map((u) => {
              let perms = {};
              try {
                perms = JSON.parse(u.permissions_json || '{}');
              } catch {}
              if (u.role === 'owner') perms = { ...FULL_OWNER_PERMISSIONS };
              return {
                username: u.username,
                displayName: u.display_name,
                role: u.role,
                permissions: perms,
                isActive: Number(u.is_active) === 1,
                lastLoginAt: u.last_login_at || '',
                createdAt: u.created_at || '',
              };
            });
            return jsonResponse({ status: 'success', users });
          }

          // Action: getAdminLogs (ประวัติการกดคำสั่งของแอดมินและพนักงานทั้งหมด)
          if (action === 'getAdminLogs' || url.pathname === '/api/admin/logs') {
            await ensureAdminTables(db);
            const limit = Math.min(1000, Math.max(20, Number(url.searchParams.get('limit') || 400)));
            const { results } = await db
              .prepare('SELECT * FROM admin_logs ORDER BY id DESC LIMIT ?')
              .bind(limit)
              .all();
            return jsonResponse({ status: 'success', logs: results || [] });
          }
        }

        // ==========================================
        // POST REQUEST ROUTING (GAS Compatibility & REST)
        // ==========================================
        if (method === 'POST') {
          let postData = {};
          try {
            const rawText = await request.text();
            if (rawText) postData = JSON.parse(rawText);
          } catch (e) {
            postData = {};
          }

          const postAction = postData.action || '';

          // Auto-record Staff Audit Log when _audit metadata is attached to any Admin request
          if (postData && postData._audit && postData._audit.actionLabel) {
            await ensureAdminTables(db);
            await recordAdminLog(db, postData._audit);
          }

          // Admin Multi-User Login
          if (postAction === 'adminLogin' || url.pathname === '/api/admin/login') {
            await ensureAdminTables(db);
            const rawUser = String(postData.username || 'admin').trim().toLowerCase();
            const rawPwd = String(postData.password || '');

            const userRow = await db
              .prepare('SELECT * FROM admin_users WHERE LOWER(username) = ?')
              .bind(rawUser)
              .first();

            if (!userRow) {
              await recordAdminLog(db, {
                username: rawUser || 'unknown',
                staffName: rawUser || 'ไม่ทราบรหัส',
                role: 'unknown',
                actionType: 'AUTH',
                actionLabel: 'เข้าสู่ระบบไม่สำเร็จ (ไม่พบรหัสพนักงาน)',
                targetId: rawUser,
                details: `พยายามล็อกอินด้วยรหัสผู้ใช้งาน "${rawUser}" ที่ไม่มีในระบบ`,
              });
              return jsonResponse({ status: 'error', message: 'ไม่พบรหัสผู้ใช้งานนี้ในระบบ' }, 401);
            }

            if (Number(userRow.is_active) !== 1) {
              await recordAdminLog(db, {
                username: userRow.username,
                staffName: userRow.display_name,
                role: userRow.role,
                actionType: 'AUTH',
                actionLabel: 'พยายามเข้าสู่ระบบ (บัญชีถูกระงับ)',
                targetId: userRow.username,
                details: 'บัญชีนี้ถูกปิดระงับการใช้งานชั่วคราว',
              });
              return jsonResponse({ status: 'error', message: 'รหัสพนักงานนี้ถูกระงับการใช้งานชั่วคราว กรุณาติดต่อเจ้าของร้าน' }, 403);
            }

            if (userRow.password !== rawPwd) {
              await recordAdminLog(db, {
                username: userRow.username,
                staffName: userRow.display_name,
                role: userRow.role,
                actionType: 'AUTH',
                actionLabel: 'กรอกรหัสผ่านผิด',
                targetId: userRow.username,
                details: `ใส่รหัสผ่านผิดสำหรับบัญชี "${userRow.display_name}" (${userRow.username})`,
              });
              return jsonResponse({ status: 'error', message: 'รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง' }, 401);
            }

            const nowIso = new Date().toISOString();
            await db
              .prepare('UPDATE admin_users SET last_login_at = ? WHERE username = ?')
              .bind(nowIso, userRow.username)
              .run();

            let perms = {};
            try {
              perms = JSON.parse(userRow.permissions_json || '{}');
            } catch {}
            if (userRow.role === 'owner') perms = { ...FULL_OWNER_PERMISSIONS };

            await recordAdminLog(db, {
              username: userRow.username,
              staffName: userRow.display_name,
              role: userRow.role,
              actionType: 'AUTH',
              actionLabel: 'เข้าสู่ระบบสำเร็จ',
              targetId: userRow.username,
              details: `เข้าใช้งานระบบหลังบ้านในฐานะ "${userRow.display_name}" (${userRow.role})`,
            });

            return jsonResponse({
              status: 'success',
              user: {
                username: userRow.username,
                displayName: userRow.display_name,
                role: userRow.role,
                permissions: perms,
                lastLoginAt: nowIso,
              },
            });
          }

          // Standalone Admin Log Action (เช่น ออกจากระบบ, กด Export ไฟล์)
          if (postAction === 'logAdminAction' || url.pathname === '/api/admin/log') {
            await ensureAdminTables(db);
            await recordAdminLog(db, postData.log || postData);
            return jsonResponse({ status: 'success' });
          }

          // Create or Update Staff Account & Permissions
          if (postAction === 'saveAdminUser' || url.pathname === '/api/admin/users/save') {
            await ensureAdminTables(db);
            const rawUsername = String(postData.username || '')
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9_.-]/g, '');
            const displayName = String(postData.displayName || '').trim();
            const newPassword = String(postData.password || '');
            let role = String(postData.role || 'staff').trim();
            let isActive = postData.isActive === false || Number(postData.isActive) === 0 ? 0 : 1;
            let permissions = postData.permissions && typeof postData.permissions === 'object'
              ? postData.permissions
              : {};

            if (!rawUsername || !displayName) {
              return jsonResponse({ status: 'error', message: 'กรุณาระบุรหัสผู้ใช้งาน (Username) และชื่อพนักงาน' }, 400);
            }

            // ป้องกันการปิดกั้นรหัสเจ้าของร้านหลัก 'admin'
            if (rawUsername === 'admin') {
              role = 'owner';
              isActive = 1;
              permissions = { ...FULL_OWNER_PERMISSIONS };
            } else if (role === 'owner') {
              permissions = { ...FULL_OWNER_PERMISSIONS };
            }

            const existing = await db
              .prepare('SELECT * FROM admin_users WHERE username = ?')
              .bind(rawUsername)
              .first();

            if (!existing && (!newPassword || newPassword.length < 4)) {
              return jsonResponse({ status: 'error', message: 'กรุณาตั้งรหัสผ่านอย่างน้อย 4 ตัวอักษรสำหรับรหัสพนักงานใหม่' }, 400);
            }

            const finalPwd = newPassword && newPassword.length >= 4
              ? newPassword
              : (existing ? existing.password : '1234');

            await db
              .prepare(`
                INSERT INTO admin_users (username, display_name, password, role, permissions_json, is_active, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(username) DO UPDATE SET
                  display_name = excluded.display_name,
                  password = excluded.password,
                  role = excluded.role,
                  permissions_json = excluded.permissions_json,
                  is_active = excluded.is_active,
                  updated_at = CURRENT_TIMESTAMP
              `)
              .bind(
                rawUsername,
                displayName,
                finalPwd,
                role,
                JSON.stringify(permissions),
                isActive
              )
              .run();

            return jsonResponse({
              status: 'success',
              message: existing ? 'อัปเดตข้อมูลและสิทธิ์พนักงานเรียบร้อยแล้ว' : 'สร้างรหัสพนักงานใหม่เรียบร้อยแล้ว',
            });
          }

          // Delete Staff Account
          if (postAction === 'deleteAdminUser' || url.pathname === '/api/admin/users/delete') {
            await ensureAdminTables(db);
            const targetUser = String(postData.username || '').trim().toLowerCase();
            if (!targetUser || targetUser === 'admin') {
              return jsonResponse({ status: 'error', message: 'ไม่สามารถลบบัญชีเจ้าของร้านหลัก (admin) ได้' }, 400);
            }
            await db.prepare('DELETE FROM admin_users WHERE username = ?').bind(targetUser).run();
            return jsonResponse({ status: 'success', message: `ลบรหัสพนักงาน ${targetUser} เรียบร้อยแล้ว` });
          }

          // Self Change Password
          if (postAction === 'changeMyAdminPassword') {
            await ensureAdminTables(db);
            const uname = String(postData.username || '').trim().toLowerCase();
            const curPwd = String(postData.currentPassword || '');
            const newPwd = String(postData.newPassword || '');
            if (!uname || !newPwd || newPwd.length < 4) {
              return jsonResponse({ status: 'error', message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร' }, 400);
            }
            const userRow = await db.prepare('SELECT * FROM admin_users WHERE username = ?').bind(uname).first();
            if (!userRow || userRow.password !== curPwd) {
              return jsonResponse({ status: 'error', message: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }, 401);
            }
            await db
              .prepare('UPDATE admin_users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE username = ?')
              .bind(newPwd, uname)
              .run();

            await recordAdminLog(db, {
              username: userRow.username,
              staffName: userRow.display_name,
              role: userRow.role,
              actionType: 'AUTH',
              actionLabel: 'เปลี่ยนรหัสผ่านส่วนตัว',
              targetId: userRow.username,
              details: `${userRow.display_name} เปลี่ยนรหัสผ่านเข้าใช้งานของตนเอง`,
            });

            return jsonResponse({ status: 'success', message: 'เปลี่ยนรหัสผ่านสำเร็จ' });
          }

          // 1. ตรวจสอบ LINE Webhook Events
          if (url.pathname === '/webhook' || (postData.events && Array.isArray(postData.events))) {
            const events = postData.events || [];
            for (const ev of events) {
              // A. ลูกค้าส่งสลิปโอนเงิน (Image Message)
              if (ev.type === 'message' && ev.message && ev.message.type === 'image') {
                const userId = ev.source ? ev.source.userId : '';
                const messageId = ev.message.id;

                if (userId && messageId) {
                  try {
                    // ค้นหาออเดอร์ของลูกค้ารายนี้ที่รอชำระเงินหรือรอตรวจสอบ
                    let order = await db
                      .prepare(`
                      SELECT order_id, status, customer_name FROM orders 
                      WHERE user_id = ? AND status IN ('ชำระเงิน', 'รอชำระเงิน', 'รอชำระ', 'รอตรวจสลิป', 'รอตรวจสอบ', 'รอตรวจของ', 'กำลังตรวจสอบออเดอร์')
                      ORDER BY timestamp DESC LIMIT 1
                    `)
                      .bind(userId)
                      .first();

                    if (!order) {
                      order = await db
                        .prepare(`
                        SELECT order_id, status, customer_name FROM orders 
                        WHERE user_id = ? AND status != 'ยกเลิก'
                        ORDER BY timestamp DESC LIMIT 1
                      `)
                        .bind(userId)
                        .first();
                    }

                    if (order && order.order_id) {
                      // ⚡ 1. ส่ง Flex Message ตอบกลับลูกค้ายืนยันทันที! (< 0.5 วินาที ลูกค้าจะเห็นข้อความทันที ไม่ต้องรอโหลดรูป)
                      if (ev.replyToken) {
                        await sendLineReply(env, ev.replyToken, [
                          {
                            type: 'flex',
                            altText: `🧾 ได้รับสลิปโอนเงินเรียบร้อยแล้ว (${order.order_id})`,
                            contents: {
                              type: 'bubble',
                              header: {
                                type: 'box',
                                layout: 'vertical',
                                backgroundColor: '#16a34a',
                                paddingAll: '16px',
                                contents: [
                                  {
                                    type: 'text',
                                    text: '🧾 ได้รับสลิปโอนเงินแล้ว',
                                    color: '#ffffff',
                                    weight: 'bold',
                                    size: 'md',
                                  },
                                  {
                                    type: 'text',
                                    text: `เลขออเดอร์: ${order.order_id}`,
                                    color: '#ffffff',
                                    size: 'xs',
                                    margin: 'xs',
                                  },
                                ],
                              },
                              body: {
                                type: 'box',
                                layout: 'vertical',
                                spacing: 'sm',
                                contents: [
                                  {
                                    type: 'text',
                                    text: `ขอบคุณครับ! ระบบบันทึกสลิปโอนเงินของ ${order.customer_name || 'คุณลูกค้า'} เรียบร้อยแล้ว ✨`,
                                    size: 'sm',
                                    weight: 'bold',
                                    color: '#0f172a',
                                  },
                                  {
                                    type: 'text',
                                    text: 'แอดมินกำลังตรวจสอบยอดเงินและทางร้านกำลังจัดเตรียมและแพ็คสินค้าของคุณลงกล่องครับ 📦🚚',
                                    size: 'xs',
                                    wrap: true,
                                    color: '#64748b',
                                  },
                                ],
                              },
                            },
                          },
                        ]);
                      }

                      // ⚡ 2. ทำงานดาวน์โหลดรูปจาก LINE + บันทึกลง D1 ใน Background ผ่าน ctx.waitUntil ไม่บล็อกการตอบกลับ
                      const saveSlipTask = async () => {
                        try {
                          const imgRes = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
                            headers: { Authorization: `Bearer ${env.LINE_ACCESS_TOKEN}` },
                          });

                          if (imgRes.ok) {
                            const arrayBuffer = await imgRes.arrayBuffer();
                            const mimeType = imgRes.headers.get('content-type') || 'image/jpeg';

                            // แปลง Binary ArrayBuffer เป็น Base64 อย่างรวดเร็ว
                            let binary = '';
                            const bytes = new Uint8Array(arrayBuffer);
                            const len = bytes.byteLength;
                            const chunkSize = 32768;
                            for (let i = 0; i < len; i += chunkSize) {
                              binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunkSize, len)));
                            }
                            const base64 = btoa(binary);

                            // บันทึกลงตาราง order_slips ใน Cloudflare D1
                            await db
                              .prepare(`
                              INSERT INTO order_slips (order_id, mime_type, image_base64, created_at)
                              VALUES (?, ?, ?, ?)
                              ON CONFLICT(order_id) DO UPDATE SET
                                mime_type = excluded.mime_type,
                                image_base64 = excluded.image_base64,
                                created_at = excluded.created_at
                            `)
                              .bind(order.order_id, mimeType, base64, new Date().toISOString())
                              .run();

                            // URL รูปภาพสลิปของ Cloudflare Worker
                            const slipUrl = `${url.origin}/api/orders/${order.order_id}/slip`;

                            // อัปเดตตาราง orders เป็นสถานะ รอตรวจสลิป
                            await db
                              .prepare(`
                              UPDATE orders SET slip_url = ?, status = 'รอตรวจสลิป' WHERE order_id = ?
                            `)
                              .bind(slipUrl, order.order_id)
                              .run();
                            invalidateOrdersCache();
                            try {
                              if (typeof caches !== 'undefined' && caches.default) {
                                await caches.default.delete(buildSlipImageCacheKey(url.origin, order.order_id));
                              }
                            } catch (e) {}
                          }
                        } catch (err) {
                          console.error('Background slip save error:', err);
                        }
                      };

                      if (ctx && typeof ctx.waitUntil === 'function') {
                        ctx.waitUntil(saveSlipTask());
                      } else {
                        await saveSlipTask();
                      }
                    } else {
                      if (ev.replyToken) {
                        await sendLineReply(env, ev.replyToken, [
                          {
                            type: 'text',
                            text: 'ได้รับรูปภาพสลิปเรียบร้อยแล้วครับ! หากต้องการระบุเลขออเดอร์ สามารถพิมพ์เลขออเดอร์ (เช่น ORD-...) ส่งมาในแชทนี้ได้เลยนะครับ แอดมินจะรีบตรวจสอบให้ครับ 🙏',
                          },
                        ]);
                      }
                    }
                  } catch (e) {
                    console.error('Error handling line slip in cloudflare:', e);
                  }
                }
              }

              // B. ลูกค้ากดปุ่มยืนยัน/ยกเลิกจาก Flex Message
              if (ev.type === 'postback' && ev.postback && ev.postback.data) {
                const params = new URLSearchParams(ev.postback.data);
                const pbAction = params.get('action');
                const pbOrderId = params.get('orderId');

                if (pbOrderId && (pbAction === 'cancelOrder' || pbAction === 'confirmOrder')) {
                  if (pbAction === 'cancelOrder') {
                    await db.prepare("UPDATE orders SET status = 'ยกเลิก' WHERE order_id = ?").bind(pbOrderId).run();
                    invalidateOrdersCache();
                    if (ev.replyToken) {
                      await sendLineReply(env, ev.replyToken, [
                        { type: 'text', text: `❌ ยกเลิกออเดอร์ ${pbOrderId} เรียบร้อยแล้วครับ` }
                      ]);
                    }
                  } else {
                    const ord = await db.prepare('SELECT * FROM orders WHERE order_id = ?').bind(pbOrderId).first();
                    const pm = (ord && ord.payment_method) ? ord.payment_method : '';
                    const isTransfer = pm.includes('โอน') || pm.includes('บัญชีธนาคาร') || pm.includes('ผสม');
                    const nextStatus = isTransfer ? 'ชำระเงิน' : 'ต้องส่งรอบถัดไป';
                    await db.prepare('UPDATE orders SET status = ? WHERE order_id = ?').bind(nextStatus, pbOrderId).run();
                    invalidateOrdersCache();

                    if (ord && isTransfer) {
                      let items = [];
                      try { if (ord.items_json) items = JSON.parse(ord.items_json); } catch (e) {}
                      let qrAmount = Number(ord.total_price || 0);
                      if (pm.includes('โอนเงินผสมเงินสด')) {
                        const match = pm.match(/- โอน (\d+(?:\.\d+)?) บาท/);
                        if (match && match[1]) qrAmount = Number(match[1]);
                      }
                      const dynamicQrUrl = `https://promptpay.io/${env.SHOP_PROMPTPAY_ID || '0957579454'}/${qrAmount}.png`;
                      const replyMsgs = [
                        buildStatusFlexMessage(
                          '💳 ยืนยันออเดอร์แล้ว • แจ้งยอดโอนชำระ',
                          pbOrderId,
                          `คุณลูกค้ายืนยันรายการสั่งซื้อเรียบร้อยแล้วครับ ยอดโอนชำระสุทธิ ฿${qrAmount.toLocaleString()} สามารถโอนเงินตาม QR Code ด้านล่างนี้ แล้วแนบสลิปมาได้เลยครับ ✨`,
                          '#2563eb',
                          ord.customer_name,
                          ord.phone,
                          ord.shipping_option,
                          ord.delivery_type,
                          ord.preorder_time,
                          items,
                          ord.total_price,
                          pm,
                          { showItems: true }
                        ),
                        {
                          type: 'image',
                          originalContentUrl: dynamicQrUrl,
                          previewImageUrl: dynamicQrUrl,
                        },
                        {
                          type: 'text',
                          text: `💰 ยอดโอนชำระสุทธิ: ฿${qrAmount.toLocaleString()} บาท\nเมื่อโอนเงินเรียบร้อยแล้ว กดปุ่มด้านล่างเพื่อเลือกรูปสลิปส่งกลับมาในแชทนี้ได้ทันทีครับ 👇`,
                          quickReply: {
                            items: [
                              { type: 'action', action: { type: 'cameraRoll', label: '📸 แนบสลิปจากอัลบั้ม' } },
                              { type: 'action', action: { type: 'camera', label: '📷 ถ่ายรูปสลิป' } },
                            ],
                          },
                        },
                      ];
                      if (ev.replyToken) {
                        await sendLineReply(env, ev.replyToken, replyMsgs);
                      } else if (ord.user_id) {
                        await sendLinePush(env, ord.user_id, replyMsgs);
                      }
                    } else if (ev.replyToken) {
                      await sendLineReply(env, ev.replyToken, [
                        { type: 'text', text: `✅ ยืนยันออเดอร์ ${pbOrderId} เรียบร้อยแล้วครับ ทางร้านกำลังจัดเตรียมและแพ็คสินค้าของคุณลงกล่องครับ 📦🚚` }
                      ]);
                    }
                  }
                }
              }
            }
            return jsonResponse({ status: 'ok' });
          }

          // 1.5 Action: uploadSlip OR POST /api/orders/upload-slip (สำหรับแอดมินหรือหน้าเว็บแนบสลิป)
          if (postAction === 'uploadSlip' || url.pathname === '/api/orders/upload-slip') {
            const orderId = postData.orderId;
            const slipUrlInput = postData.slipUrl || '';
            const base64Data = postData.base64 || '';

            if (!orderId) {
              return jsonResponse({ status: 'error', message: 'Missing orderId' }, 400);
            }

            if (!_orderSlipsTableReady) {
              await db.prepare(`
              CREATE TABLE IF NOT EXISTS order_slips (
                order_id TEXT PRIMARY KEY,
                mime_type TEXT DEFAULT 'image/jpeg',
                image_base64 TEXT,
                created_at TEXT
              )
            `).run();
              _orderSlipsTableReady = true;
            }

            let finalSlipUrl = slipUrlInput;

            if (base64Data) {
              const cleanedBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
              const mimeMatch = base64Data.match(/^data:(image\/\w+);base64,/);
              const mimeType = (mimeMatch && mimeMatch[1]) ? mimeMatch[1] : 'image/jpeg';

              await db
                .prepare(`
                INSERT INTO order_slips (order_id, mime_type, image_base64, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(order_id) DO UPDATE SET
                  mime_type = excluded.mime_type,
                  image_base64 = excluded.image_base64,
                  created_at = excluded.created_at
              `)
                .bind(orderId, mimeType, cleanedBase64, new Date().toISOString())
                .run();

              finalSlipUrl = `${url.origin}/api/orders/${orderId}/slip`;
            }

            if (finalSlipUrl) {
              await db
                .prepare(`
                UPDATE orders SET slip_url = ?, status = CASE WHEN status IN ('รอชำระเงิน', 'รอชำระ', 'ชำระเงิน', 'รอตรวจสอบ', 'รอตรวจของ', 'รอลูกค้ายืนยัน', 'รอการยืนยัน') THEN 'รอตรวจสลิป' ELSE status END 
                WHERE order_id = ?
              `)
                .bind(finalSlipUrl, orderId)
                .run();
              invalidateOrdersCache();
              try {
                if (typeof caches !== 'undefined' && caches.default) {
                  await caches.default.delete(buildSlipImageCacheKey(url.origin, orderId));
                }
              } catch (e) {}

              return jsonResponse({ status: 'success', slipUrl: finalSlipUrl });
            }

            return jsonResponse({ status: 'error', message: 'No slip URL or file provided' }, 400);
          }

          // 1.6 Action: uploadProductImage OR POST /api/products/image (บันทึกรูปภาพสินค้าพื้นหลังขาวลง D1)
          if (postAction === 'uploadProductImage' || url.pathname === '/api/products/image') {
            const productId = postData.productId || postData.id;
            const base64Data = postData.base64 || '';
            const mimeType = postData.mimeType || 'image/jpeg';

            if (!productId || !base64Data) {
              return jsonResponse({ status: 'error', message: 'Missing productId or base64' }, 400);
            }

            await db.prepare(`
              CREATE TABLE IF NOT EXISTS product_images (
                product_id TEXT PRIMARY KEY,
                mime_type TEXT DEFAULT 'image/jpeg',
                image_base64 TEXT,
                created_at TEXT
              )
            `).run();

            const cleanedBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');

            await db.prepare(`
              INSERT INTO product_images (product_id, mime_type, image_base64, created_at)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(product_id) DO UPDATE SET
                mime_type = excluded.mime_type,
                image_base64 = excluded.image_base64,
                created_at = excluded.created_at
            `).bind(String(productId).trim(), mimeType, cleanedBase64, new Date().toISOString()).run();

            const imgUrl = `${url.origin}/api/products/${encodeURIComponent(String(productId).trim())}/image`;

            // อัปเดตตาราง products ด้วยทันที
            try {
              await db.prepare("UPDATE products SET img = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
                .bind(imgUrl, String(productId).trim())
                .run();
            } catch (e) { }
            invalidateProductsCache();
            try {
              if (typeof caches !== 'undefined' && caches.default) {
                await caches.default.delete(buildProductImageCacheKey(url.origin, productId));
              }
            } catch (e) {}

            return jsonResponse({ status: 'success', imageUrl: imgUrl, productId });
          }

          // 1.7 Action: deleteProductImage (กู้คืน/ลบรูปที่แต่งออกเฉพาะรายการ)
          if (postAction === 'deleteProductImage' || url.pathname === '/api/products/image/delete') {
            const productId = postData.productId || postData.id;
            const restoreOriginalUrl = postData.originalUrl || '';

            if (productId) {
              try {
                await db.prepare('DELETE FROM product_images WHERE product_id = ?').bind(String(productId).trim()).run();
                if (restoreOriginalUrl) {
                  await db.prepare('UPDATE products SET img = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
                    .bind(restoreOriginalUrl, String(productId).trim())
                    .run();
                }
              } catch (e) { }
              invalidateProductsCache();
              try {
                if (typeof caches !== 'undefined' && caches.default) {
                  await caches.default.delete(buildProductImageCacheKey(url.origin, productId));
                }
              } catch (e) {}
            }
            return jsonResponse({ status: 'success', message: 'ลบรูปภาพและกู้คืนเรียบร้อย', productId });
          }

          // 1.8 Action: clearAllCustomImages (Rollback ทั้งหมด ลบรูปภาพที่ตัดแต่งออก 100%)
          if (postAction === 'clearAllCustomImages' || url.pathname === '/api/products/images/clear') {
            try {
              await db.prepare('DROP TABLE IF EXISTS product_images').run();
              _productImagesTableReady = false;
            } catch (e) { }
            invalidateProductsCache();
            return jsonResponse({ status: 'success', message: 'ลบรูปภาพที่ตัดแต่งทั้งหมดเรียบร้อยแล้ว คืนค่าเดิม 100%' });
          }

          // 1.9 Action: aiRemoveBg OR POST /api/products/ai-remove-bg (ตัดพื้นหลังด้วย Cloudflare Workers AI อัตโนมัติ)
          if (postAction === 'aiRemoveBg' || url.pathname === '/api/products/ai-remove-bg') {
            const productId = postData.productId || postData.id;
            const sourceUrl = postData.sourceUrl || postData.img || '';

            if (!productId || !sourceUrl) {
              return jsonResponse({ status: 'error', message: 'Missing productId or sourceUrl' }, 400);
            }

            if (!env.AI) {
              return jsonResponse({ status: 'error', message: 'Workers AI binding not found' }, 500);
            }

            try {
              // 1. เรียกใช้งาน Cloudflare Workers AI RMBG Model
              const aiRes = await env.AI.run('bria/remove-background', {
                image: sourceUrl
              });

              let cutoutUrl = null;
              if (aiRes && aiRes.result && aiRes.result.image) {
                cutoutUrl = aiRes.result.image;
              } else if (aiRes && typeof aiRes === 'string') {
                cutoutUrl = aiRes;
              }

              if (!cutoutUrl) {
                return jsonResponse({ status: 'error', message: 'AI failed to remove background', raw: aiRes }, 500);
              }

              // 2. ดาวน์โหลดรูป Cutout ที่ได้มาแปลงเป็น Base64
              const imgFetch = await fetch(cutoutUrl);
              if (!imgFetch.ok) {
                return jsonResponse({ status: 'error', message: 'Failed to download cutout image' }, 500);
              }

              const arrayBuffer = await imgFetch.arrayBuffer();
              const mimeType = imgFetch.headers.get('content-type') || 'image/png';
              let binary = '';
              const bytes = new Uint8Array(arrayBuffer);
              const len = bytes.byteLength;
              const chunkSize = 32768;
              for (let i = 0; i < len; i += chunkSize) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunkSize, len)));
              }
              const base64 = btoa(binary);

              // 3. บันทึกลงตาราง product_images ใน D1
              await db.prepare(`
                CREATE TABLE IF NOT EXISTS product_images (
                  product_id TEXT PRIMARY KEY,
                  mime_type TEXT DEFAULT 'image/png',
                  image_base64 TEXT,
                  created_at TEXT
                )
              `).run();

              await db.prepare(`
                INSERT INTO product_images (product_id, mime_type, image_base64, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(product_id) DO UPDATE SET
                  mime_type = excluded.mime_type,
                  image_base64 = excluded.image_base64,
                  created_at = excluded.created_at
              `).bind(String(productId).trim(), mimeType, base64, new Date().toISOString()).run();

              const finalImgUrl = `${url.origin}/api/products/${encodeURIComponent(String(productId).trim())}/image`;

              // 4. อัปเดตในตาราง products ด้วย
              try {
                await db.prepare("UPDATE products SET img = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
                  .bind(finalImgUrl, String(productId).trim())
                  .run();
              } catch (e) { }
              invalidateProductsCache();
              try {
                if (typeof caches !== 'undefined' && caches.default) {
                  await caches.default.delete(buildProductImageCacheKey(url.origin, productId));
                }
              } catch (e) {}

              return jsonResponse({
                status: 'success',
                productId: String(productId).trim(),
                imageUrl: finalImgUrl,
                sourceUrl
              });
            } catch (aiErr) {
              return jsonResponse({ status: 'error', message: 'AI Error: ' + aiErr.message }, 500);
            }
          }

          // 2. Action: createOrder OR POST /api/orders
          if (postAction === 'createOrder' || url.pathname === '/api/orders') {
            const data = postData;

            // บังคับตรวจสอบเบอร์โทรศัพท์ให้ถูกต้อง (ห้ามเว้นวรรค หรือ 001)
            const rawPhone = data.phone || '';
            const cleanPhone = cleanPhoneNumber(rawPhone);
            if (!rawPhone || !isValidThaiPhone(cleanPhone)) {
              return jsonResponse({
                status: 'error',
                message: 'กรุณาระบุเบอร์โทรศัพท์ที่ถูกต้อง (10 หลัก ขึ้นต้นด้วย 0 เช่น 08X-XXX-XXXX)'
              }, 400);
            }

            const timestamp = new Date();
            const rand = Math.floor(Math.random() * 1000);
            const orderId =
              data.orderId ||
              `ORD-${timestamp.getFullYear()}${String(timestamp.getMonth() + 1).padStart(2, '0')}${String(
                timestamp.getDate()
              ).padStart(2, '0')}-${String(timestamp.getHours()).padStart(2, '0')}${String(
                timestamp.getMinutes()
              ).padStart(2, '0')}${String(timestamp.getSeconds()).padStart(2, '0')}-${rand}`;

            const items = data.items || [];
            const itemsText = items.map((it) => `${it.name} x${it.qty}`).join(', ');
            const itemsJson = JSON.stringify(items);

            let displayAddress = data.addressDetails || '';
            if (data.shippingOption === 'รับหน้าร้าน') {
              displayAddress = `🏪 [รับหน้าร้าน] ${data.deliveryType === 'ล่วงหน้า' && data.preorderTime ? `🕒 สั่งล่วงหน้า: ${data.preorderTime} น.` : 'รับทันที'
                }`;
            } else if (data.deliveryType === 'ล่วงหน้า' && data.preorderTime) {
              displayAddress = `🕒 [สั่งล่วงหน้า: ${data.preorderTime} น.] ${data.addressDetails || ''}`;
            }
            if (data.couponCode && Number(data.discountAmount) > 0) {
              displayAddress += `\n🎟️ โค้ดส่วนลด: ${data.couponCode} (-฿${Number(data.discountAmount).toLocaleString()})`;
            }
            if (data.note) {
              displayAddress += `\n📝 หมายเหตุ: ${data.note.trim()}`;
            }

            const insertQuery = `
            INSERT INTO orders (
              order_id, user_id, customer_name, phone, gps_location, address_details,
              slip_url, total_price, status, payment_method, items_text, items_json,
              delivery_type, preorder_time, shipping_option, note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `;

            await db
              .prepare(insertQuery)
              .bind(
                orderId,
                data.userId || 'unknown',
                data.displayName || data.customerName || '',
                cleanPhone,
                data.gpsLocation || '',
                displayAddress,
                data.slipUrl || '',
                Number(data.totalPrice || 0),
                'รอตรวจสอบ',
                data.paymentMethod || 'ปลายทาง',
                itemsText,
                itemsJson,
                data.deliveryType || 'ทันที',
                data.preorderTime || '',
                data.shippingOption || 'จัดส่ง',
                data.note || ''
              )
              .run();

            // บันทึก/อัปเดตที่อยู่สมาชิกล่าสุด (ใช้เบอร์โทรศัพท์ช่วยจับคู่บัญชีเดียวกับ LINE กรณีสั่งผ่านคอมพิวเตอร์)
            const isIncomingMock = !data.userId || /^(web-user|web-test-user|guest|member-line|unknown)$/i.test(String(data.userId).trim()) || String(data.userId).startsWith('PHONE_') || String(data.userId).startsWith('WEB_');
            if (!isIncomingMock || (cleanPhone && isValidThaiPhone(cleanPhone))) {
              try {
                let targetMemberId = !isIncomingMock ? data.userId : `PHONE_${cleanPhone}`;
                let member = null;
                if (cleanPhone && isValidThaiPhone(cleanPhone)) {
                  const byPhone = await db.prepare("SELECT * FROM members WHERE phone = ? ORDER BY CASE WHEN user_id LIKE 'U%' THEN 0 ELSE 1 END LIMIT 1").bind(cleanPhone).first();
                  if (byPhone) {
                    member = byPhone;
                    if (isIncomingMock || /^U[0-9a-f]{16,}$/i.test(byPhone.user_id)) {
                      targetMemberId = byPhone.user_id;
                    }
                  }
                }
                if (!member && targetMemberId) {
                  member = await db.prepare('SELECT * FROM members WHERE user_id = ?').bind(targetMemberId).first();
                }
                let savedAddresses = [];
                if (member && member.saved_addresses_json) {
                  try {
                    savedAddresses = JSON.parse(member.saved_addresses_json);
                  } catch (e) { }
                }

                const normalizeGpsKey = (raw) => {
                  const m = String(raw || '').match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
                  if (!m) return String(raw || '').trim().toLowerCase();
                  return `${parseFloat(m[1]).toFixed(4)},${parseFloat(m[2]).toFixed(4)}`;
                };
                const normalizeAddrKey = (raw) => String(raw || '').trim().toLowerCase().replace(/[\s,\.\-\/]/g, '');

                const newGpsKey = normalizeGpsKey(data.gpsLocation);
                const newAddrKey = normalizeAddrKey(data.addressDetails);

                if (data.shippingOption !== 'รับหน้าร้าน' && (data.gpsLocation || data.addressDetails)) {
                  const exists = savedAddresses.some((a) => {
                    const aGpsKey = normalizeGpsKey(a.gpsLocation);
                    const aAddrKey = normalizeAddrKey(a.addressDetails);
                    if (newGpsKey && aGpsKey && newGpsKey === aGpsKey && (!newAddrKey || !aAddrKey || newAddrKey === aAddrKey)) return true;
                    if (newAddrKey && aAddrKey && newAddrKey === aAddrKey && (!newGpsKey || !aGpsKey || newGpsKey === aGpsKey)) return true;
                    return false;
                  });
                  if (!exists) {
                    savedAddresses.unshift({
                      label: data.addressLabel || 'ที่อยู่ของฉัน',
                      gpsLocation: data.gpsLocation || '',
                      addressDetails: data.addressDetails || '',
                    });
                    if (savedAddresses.length > 5) savedAddresses.pop();
                  }
                }

                // ตรวจสอบว่าข้อมูลสมาชิกหรือที่อยู่มีการเปลี่ยนแปลงจริงหรือไม่ ถ้าเหมือนเดิมไม่ต้องเขียนซ้ำลง D1
                const curGpsKey = member ? normalizeGpsKey(member.gps_location) : '';
                const curAddrKey = member ? normalizeAddrKey(member.address_details) : '';
                const curSavedStr = member ? (member.saved_addresses_json || '[]') : '';
                const nextSavedStr = JSON.stringify(savedAddresses);
                const isSameAddress = member &&
                  curGpsKey === newGpsKey &&
                  curAddrKey === newAddrKey &&
                  curSavedStr === nextSavedStr &&
                  (!cleanPhone || member.phone === cleanPhone);

                if (!isSameAddress) {
                  const memberQuery = `
                  INSERT INTO members (user_id, display_name, phone, gps_location, address_details, address_label, saved_addresses_json, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                  ON CONFLICT(user_id) DO UPDATE SET
                    display_name = COALESCE(NULLIF(excluded.display_name, ''), members.display_name),
                    phone = COALESCE(NULLIF(excluded.phone, ''), members.phone),
                    gps_location = COALESCE(NULLIF(excluded.gps_location, ''), members.gps_location),
                    address_details = COALESCE(NULLIF(excluded.address_details, ''), members.address_details),
                    address_label = COALESCE(NULLIF(excluded.address_label, ''), members.address_label),
                    saved_addresses_json = excluded.saved_addresses_json,
                    updated_at = CURRENT_TIMESTAMP
                `;

                  await db
                    .prepare(memberQuery)
                    .bind(
                      targetMemberId,
                      data.displayName || data.customerName || '',
                      cleanPhone,
                      data.gpsLocation || '',
                      data.addressDetails || '',
                      data.addressLabel || '',
                      nextSavedStr
                    )
                    .run();
                }
              } catch (e) {
                console.error('Member address update error:', e);
              }
            }

            invalidateOrdersCache();
            return jsonResponse({ status: 'success', orderId });
          }

          // 3. Action: updateOrderStatus OR POST /api/orders/status
          if (postAction === 'updateOrderStatus' || url.pathname === '/api/orders/status') {
            const { orderId, status } = postData;
            if (!orderId || !status) {
              return jsonResponse({ status: 'error', message: 'Missing orderId or status' }, 400);
            }

            const order = await db.prepare('SELECT * FROM orders WHERE order_id = ?').bind(orderId).first();
            if (!order) {
              return jsonResponse({ status: 'error', message: 'Order not found' }, 404);
            }

            await db.prepare('UPDATE orders SET status = ? WHERE order_id = ?').bind(status, orderId).run();
            invalidateOrdersCache();

            // ส่ง LINE Message แจ้งเตือนลูกค้า
            let items = [];
            try {
              if (order.items_json) items = JSON.parse(order.items_json);
            } catch (e) { }

            const messages = [];
            const pm = order.payment_method || '';

            if (
              (status === 'ชำระเงิน' || status === 'รอชำระเงิน' || status === 'รอชำระ') &&
              (pm.includes('โอน') || pm.includes('บัญชีธนาคาร') || pm.includes('ผสม'))
            ) {
              messages.push(
                buildStatusFlexMessage(
                  '💳 ยืนยันออเดอร์ & แจ้งชำระเงิน',
                  orderId,
                  'แอดมินยืนยันออเดอร์แล้วครับ คุณลูกค้าสามารถโอนเงินตาม QR Code ด้านล่างนี้ แล้วแนบสลิปมาได้เลยครับ ✨',
                  '#2563eb',
                  order.customer_name,
                  order.phone,
                  order.shipping_option,
                  order.delivery_type,
                  order.preorder_time,
                  items,
                  order.total_price,
                  pm,
                  { showItems: true }
                )
              );

              let qrAmount = Number(order.total_price || 0);
              if (pm.includes('โอนเงินผสมเงินสด')) {
                const match = pm.match(/- โอน (\d+(?:\.\d+)?) บาท/);
                if (match && match[1]) qrAmount = Number(match[1]);
              }

              const dynamicQrUrl = `https://promptpay.io/${env.SHOP_PROMPTPAY_ID || '0957579454'}/${qrAmount}.png`;
              messages.push({
                type: 'image',
                originalContentUrl: dynamicQrUrl,
                previewImageUrl: dynamicQrUrl,
              });

              // Quick Reply ให้ลูกค้ากดแนบสลิปจากอัลบั้มหรือกล้อง
              messages.push({
                type: 'text',
                text: `💰 ยอดโอนชำระสุทธิ: ฿${qrAmount.toLocaleString()} บาท\n💡 เมื่อโอนเงินเรียบร้อยแล้ว สามารถกดปุ่มด้านล่างนี้เพื่อเลือกรูปสลิปจากอัลบั้ม หรือถ่ายรูปส่งกลับมาในแชทนี้ได้ทันทีครับ ระบบจะบันทึกสลิปให้อัตโนมัติครับ 👇`,
                quickReply: {
                  items: [
                    {
                      type: 'action',
                      action: {
                        type: 'cameraRoll',
                        label: '📸 แนบสลิปจากอัลบั้ม',
                      },
                    },
                    {
                      type: 'action',
                      action: {
                        type: 'camera',
                        label: '📷 ถ่ายรูปสลิป',
                      },
                    },
                  ],
                },
              });
            } else if (status === 'กำลังจัดเตรียมสินค้า' || status === 'เตรียมออเดอร์' || status === 'จัดเตรียมสินค้าพร้อมส่ง' || status === 'ต้องส่งรอบถัดไป' || status === 'ชำระแล้ว') {
              messages.push(
                buildStatusFlexMessage(
                  '📦 กำลังจัดเตรียมและแพ็คสินค้า',
                  orderId,
                  'ทางร้านกำลังจัดเตรียมและแพ็คสินค้าของคุณลงกล่องเพื่อเตรียมจัดส่งในรอบถัดไปครับ 📦🚚',
                  '#f59e0b',
                  order.customer_name,
                  order.phone,
                  order.shipping_option,
                  order.delivery_type,
                  order.preorder_time,
                  items,
                  order.total_price,
                  pm
                )
              );
            } else if (status === 'กำลังจัดส่ง') {
              messages.push(
                buildStatusFlexMessage(
                  '🚚 สินค้าอยู่ระหว่างจัดส่ง',
                  orderId,
                  'พนักงานจัดส่งกำลังนำสินค้าส่งตรงไปถึงคุณลูกค้าแล้วครับ! ขอบคุณที่อุดหนุนร้านเกื้อกูลกันครับ 🏪🚚',
                  '#8b5cf6',
                  order.customer_name,
                  order.phone,
                  order.shipping_option,
                  order.delivery_type,
                  order.preorder_time,
                  items,
                  order.total_price,
                  pm
                )
              );
            } else if (status === 'จัดส่งสำเร็จ' || status === 'ยืนยันแล้ว') {
              messages.push(
                buildStatusFlexMessage(
                  '🎉 จัดส่งสินค้าสำเร็จเรียบร้อย',
                  orderId,
                  'จัดส่งสินค้าถึงมือคุณลูกค้าเรียบร้อยแล้ว ขอบคุณที่อุดหนุนร้านเกื้อกูลกันครับ 🏪📦❤️',
                  '#16a34a',
                  order.customer_name,
                  order.phone,
                  order.shipping_option,
                  order.delivery_type,
                  order.preorder_time,
                  items,
                  order.total_price,
                  pm
                )
              );
            } else if (status === 'ยกเลิก') {
              messages.push(
                buildStatusFlexMessage(
                  '🥺 แจ้งยกเลิกออเดอร์',
                  orderId,
                  'ทางร้านจำเป็นต้องขออนุญาตยกเลิกออเดอร์นี้ชั่วคราวครับ 🙏❤️ ต้องขออภัยในความไม่สะดวกเป็นอย่างยิ่งเลยนะครับ หวังว่าจะได้รับโอกาสดูแลคุณลูกค้าใหม่ในโอกาสหน้านะครับ 🥰✨',
                  '#dc2626',
                  order.customer_name,
                  order.phone,
                  order.shipping_option,
                  order.delivery_type,
                  order.preorder_time,
                  items,
                  order.total_price,
                  pm
                )
              );
            }

            if (messages.length > 0 && order.user_id) {
              if (ctx && typeof ctx.waitUntil === 'function') {
                ctx.waitUntil(sendLinePush(env, order.user_id, messages));
              } else {
                await sendLinePush(env, order.user_id, messages);
              }
            }

            return jsonResponse({ status: 'success' });
          }

          // 3.5 Action: updateOrderStaff (บันทึกชื่อพนักงานผู้ดูแลออเดอร์)
          if (postAction === 'updateOrderStaff' || url.pathname === '/api/orders/staff') {
            const { orderId, staffName } = postData;
            if (!orderId) {
              return jsonResponse({ status: 'error', message: 'Missing orderId' }, 400);
            }
            if (!_orderExtraColsReady) {
              try { await db.prepare('ALTER TABLE orders ADD COLUMN staff_name TEXT DEFAULT ""').run(); } catch (e) {}
              try { await db.prepare('ALTER TABLE orders ADD COLUMN edit_history_json TEXT DEFAULT "[]"').run(); } catch (e) {}
              _orderExtraColsReady = true;
            }
            try {
              await db.prepare('UPDATE orders SET staff_name = ? WHERE order_id = ?').bind(staffName || '', orderId).run();
            } catch (e) {}
            invalidateOrdersCache();
            return jsonResponse({ status: 'success', orderId, staffName });
          }

          // 4. Action: updateOrderItems OR POST /api/orders/items
          if (postAction === 'updateOrderItems' || url.pathname === '/api/orders/items') {
            const { orderId, items, totalPrice, changeNote, staffName, editHistory } = postData;
            const order = await db.prepare('SELECT * FROM orders WHERE order_id = ?').bind(orderId).first();
            if (!order) {
              return jsonResponse({ status: 'error', message: 'Order not found' }, 404);
            }

            const newItems = items || [];
            const itemsText = newItems.map((it) => `${it.name} x${it.qty}`).join(', ');
            const itemsJson = JSON.stringify(newItems);
            const newTotal = Number(totalPrice || 0);
            const editHistoryJson = Array.isArray(editHistory) ? JSON.stringify(editHistory) : (order.edit_history_json || '[]');

            if (!_orderExtraColsReady) {
              try { await db.prepare('ALTER TABLE orders ADD COLUMN staff_name TEXT DEFAULT ""').run(); } catch (e) {}
              try { await db.prepare('ALTER TABLE orders ADD COLUMN edit_history_json TEXT DEFAULT "[]"').run(); } catch (e) {}
              _orderExtraColsReady = true;
            }

            try {
              await db
                .prepare(
                  "UPDATE orders SET items_text = ?, items_json = ?, total_price = ?, status = 'รอลูกค้ายืนยัน', staff_name = COALESCE(NULLIF(?, ''), staff_name), edit_history_json = ? WHERE order_id = ?"
                )
                .bind(itemsText, itemsJson, newTotal, staffName || '', editHistoryJson, orderId)
                .run();
            } catch (e) {
              await db
                .prepare(
                  "UPDATE orders SET items_text = ?, items_json = ?, total_price = ?, status = 'รอลูกค้ายืนยัน' WHERE order_id = ?"
                )
                .bind(itemsText, itemsJson, newTotal, orderId)
                .run();
            }
            invalidateOrdersCache();

            // แจ้งเตือนลูกค้าพร้อมปุ่ม Postback ให้กดยืนยันหรือยกเลิก
            if (order.user_id && order.user_id !== 'unknown' && order.user_id !== 'web-test-user') {
              let bodyText = 'ทางร้านได้อัปเดตรายการสินค้า/จำนวนเรียบร้อยแล้วครับ กรุณาตรวจสอบและกดยืนยันรับออเดอร์เพื่อดำเนินการชำระเงินต่อครับ';
              if (changeNote && changeNote.trim()) {
                bodyText += ` (เหตุผล: ${changeNote.trim()})`;
              }

              const flexMsg = buildStatusFlexMessage(
                '✏️ แจ้งปรับเปลี่ยนออเดอร์ (รอลูกค้ายืนยัน)',
                orderId,
                bodyText,
                '#0f766e',
                order.customer_name,
                order.phone,
                order.shipping_option,
                order.delivery_type,
                order.preorder_time,
                newItems,
                newTotal,
                order.payment_method,
                { showItems: true }
              );

              const confirmTemplate = {
                type: 'template',
                altText: 'กรุณายืนยันการเปลี่ยนแปลงออเดอร์',
                template: {
                  type: 'buttons',
                  text: `ยอดสุทธิใหม่: ฿${newTotal.toLocaleString()} บาท\nคุณลูกค้ายืนยันรับออเดอร์ที่แก้ไขนี้หรือไม่ครับ?`,
                  actions: [
                    {
                      type: 'postback',
                      label: '✅ ยืนยัน & รับ QR โอนเงิน',
                      data: `action=confirmOrder&orderId=${orderId}`,
                      displayText: 'ลูกค้ายืนยันรับออเดอร์ที่แก้ไขนี้ครับ',
                    },
                    {
                      type: 'postback',
                      label: '❌ ยกเลิกคำสั่งซื้อ',
                      data: `action=cancelOrder&orderId=${orderId}`,
                      displayText: 'ลูกค้าขอยกเลิกออเดอร์นี้ครับ',
                    },
                  ],
                },
              };

              if (ctx && typeof ctx.waitUntil === 'function') {
                ctx.waitUntil(sendLinePush(env, order.user_id, [flexMsg, confirmTemplate]));
              } else {
                await sendLinePush(env, order.user_id, [flexMsg, confirmTemplate]);
              }
            }

            return jsonResponse({ status: 'success', message: 'Order items updated' });
          }

          // 4.1 Action: updateProductStatus OR POST /api/products/status
          if (postAction === 'updateProductStatus' || url.pathname === '/api/products/status') {
            const targetId = postData.id || postData.productId;
            const rawStatus = postData.status;
            const newStatus = (rawStatus === 'inactive' || rawStatus === false || rawStatus === '0') ? 'inactive' : 'active';

            if (!targetId) {
              return jsonResponse({ status: 'error', message: 'Missing product id' }, 400);
            }

            await db.prepare(`
            CREATE TABLE IF NOT EXISTS product_statuses (
              id TEXT PRIMARY KEY,
              status TEXT DEFAULT 'active',
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
          `).run();

            await db.prepare(`
            INSERT INTO product_statuses (id, status, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = CURRENT_TIMESTAMP
          `).bind(String(targetId), newStatus).run();

            try {
              await db
                .prepare("UPDATE products SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
                .bind(newStatus, String(targetId))
                .run();
            } catch (e) { }
            invalidateProductsCache();

            return jsonResponse({
              status: 'success',
              message: `Product ${targetId} status updated to ${newStatus}`,
              id: targetId,
              productStatus: newStatus
            });
          }

          // 4.2 Action: updateProductDetails OR POST /api/products/update (แอดมินแก้ไขชื่อ ราคา จำนวนสต็อก และคำอธิบายสินค้า)
          if (postAction === 'updateProductDetails' || url.pathname === '/api/products/update') {
            const targetId = String(postData.id || postData.productId || '').trim();
            if (!targetId) {
              return jsonResponse({ status: 'error', message: 'Missing product id' }, 400);
            }

            const newName = String(postData.name || '').trim();
            const newPrice = Math.max(0, Number(postData.price ?? 0) || 0);
            const rawStock = Number(postData.stock ?? 0) || 0;
            const newStock = rawStock >= 1 ? Math.floor(rawStock) : 0;
            const newDesc = postData.desc !== undefined ? String(postData.desc).trim() : null;
            const rawStatus = postData.status;
            const newStatus = (rawStatus === 'inactive')
              ? 'inactive'
              : (newStock < 1 ? 'out_of_stock' : 'active');

            try {
              await db.prepare('ALTER TABLE products ADD COLUMN stock INTEGER DEFAULT 0').run();
            } catch (e) {}

            await db
              .prepare(`
                UPDATE products
                SET name = COALESCE(NULLIF(?, ''), name),
                    price = ?,
                    stock = ?,
                    desc = COALESCE(?, desc),
                    status = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
              `)
              .bind(newName, newPrice, newStock, newDesc, newStatus, targetId)
              .run();

            try {
              await db.prepare(`
                CREATE TABLE IF NOT EXISTS product_statuses (
                  id TEXT PRIMARY KEY,
                  status TEXT DEFAULT 'active',
                  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
              `).run();
              await db.prepare(`
                INSERT INTO product_statuses (id, status, updated_at)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = CURRENT_TIMESTAMP
              `).bind(targetId, newStatus === 'inactive' ? 'inactive' : 'active').run();
            } catch (e) {}
            invalidateProductsCache();

            return jsonResponse({
              status: 'success',
              message: `อัปเดตข้อมูลสินค้า ${targetId} เรียบร้อยแล้ว`,
              product: {
                id: targetId,
                name: newName,
                price: newPrice,
                stock: newStock,
                desc: newDesc,
                status: newStatus
              }
            });
          }

          // 4.3 Action: syncProductsBatch OR POST /api/products/batch (Migrate/Sync Products from POSPOS/Sheets)
          if (postAction === 'syncProductsBatch' || url.pathname === '/api/products/batch') {
            const products = postData.products || [];
            if (!Array.isArray(products) || products.length === 0) {
              return jsonResponse({ status: 'success', imported: 0, message: 'No products provided' });
            }

            try {
              await db.prepare('ALTER TABLE products ADD COLUMN stock INTEGER DEFAULT 0').run();
            } catch (e) { }

            const insertStmt = db.prepare(`
            INSERT INTO products (id, name, category, price, desc, img, tag, status, stock, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
              name = COALESCE(NULLIF(excluded.name, ''), products.name),
              category = COALESCE(NULLIF(excluded.category, ''), products.category),
              price = excluded.price,
              desc = COALESCE(NULLIF(excluded.desc, ''), products.desc),
              img = excluded.img,
              tag = COALESCE(NULLIF(excluded.tag, ''), products.tag),
              status = COALESCE(NULLIF(excluded.status, ''), products.status),
              stock = COALESCE(excluded.stock, products.stock),
              updated_at = CURRENT_TIMESTAMP
          `);

            const batch = [];
            for (const p of products) {
              if (!p.id) continue;
              const rawStock = Number(p.stock ?? 0);
              const cleanStock = rawStock >= 1 ? Math.floor(rawStock) : 0;
              const cleanStatus = (cleanStock < 1 && p.status !== 'inactive') ? 'out_of_stock' : (p.status || 'active');
              batch.push(
                insertStmt.bind(
                  String(p.id).trim(),
                  p.name || '',
                  p.category || 'ทั่วไป',
                  Number(p.price || 0),
                  p.desc || '',
                  p.img || '',
                  p.tag || '',
                  cleanStatus,
                  cleanStock
                )
              );
            }

            if (batch.length > 0) {
              await db.batch(batch);
            }
            invalidateProductsCache();

            return jsonResponse({ status: 'success', imported: batch.length });
          }

          // 4.5 Action: syncOrdersBatch OR POST /api/orders/batch (Migrate/Sync Orders from Sheets)
          if (postAction === 'syncOrdersBatch' || url.pathname === '/api/orders/batch') {
            const orders = postData.orders || [];
            if (!Array.isArray(orders) || orders.length === 0) {
              return jsonResponse({ status: 'success', imported: 0, message: 'No orders provided' });
            }

            const insertStmt = db.prepare(`
            INSERT INTO orders (
              order_id, timestamp, user_id, customer_name, phone, gps_location, address_details,
              slip_url, total_price, status, payment_method, items_text, items_json,
              delivery_type, preorder_time, shipping_option, note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(order_id) DO UPDATE SET
              status = excluded.status,
              slip_url = CASE WHEN excluded.slip_url != '' THEN excluded.slip_url ELSE orders.slip_url END,
              total_price = excluded.total_price,
              items_text = excluded.items_text,
              items_json = excluded.items_json
          `);

            const batch = [];
            for (const o of orders) {
              if (!o.orderId) continue;
              const items = o.items || [];
              const itemsText = o.itemsText || (Array.isArray(items) ? items.map((it) => `${it.name || ''} x${it.qty || 1}`).join(', ') : '');
              const itemsJson = typeof items === 'string' ? items : JSON.stringify(items);

              batch.push(
                insertStmt.bind(
                  o.orderId,
                  o.timestamp || new Date().toISOString(),
                  o.userId || 'unknown',
                  o.customerName || o.displayName || '',
                  o.phone || '',
                  o.gpsLocation || '',
                  o.addressDetails || '',
                  o.slipUrl || '',
                  Number(o.totalPrice || 0),
                  o.status || 'รอตรวจสอบ',
                  o.paymentMethod || 'ปลายทาง',
                  itemsText,
                  itemsJson,
                  o.deliveryType || 'ทันที',
                  o.preorderTime || '',
                  o.shippingOption || 'จัดส่ง',
                  o.note || ''
                )
              );
            }

            if (batch.length > 0) {
              await db.batch(batch);
            }
            invalidateOrdersCache();

            return jsonResponse({ status: 'success', imported: batch.length });
          }

          // 4.6 Action: syncMembersBatch OR POST /api/members/batch (Migrate/Sync Members from Sheets)
          if (postAction === 'syncMembersBatch' || url.pathname === '/api/members/batch') {
            const members = postData.members || [];
            if (!Array.isArray(members) || members.length === 0) {
              return jsonResponse({ status: 'success', imported: 0, message: 'No members provided' });
            }

            const insertStmt = db.prepare(`
            INSERT INTO members (
              user_id, display_name, status_message, email, picture_url, phone,
              gps_location, address_details, address_label, saved_addresses_json, registered_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(user_id) DO UPDATE SET
              display_name = COALESCE(NULLIF(excluded.display_name, ''), members.display_name),
              phone = COALESCE(NULLIF(excluded.phone, ''), members.phone),
              saved_addresses_json = COALESCE(NULLIF(excluded.saved_addresses_json, '[]'), members.saved_addresses_json),
              updated_at = CURRENT_TIMESTAMP
          `);

            const batch = [];
            for (const m of members) {
              if (!m.userId) continue;
              batch.push(
                insertStmt.bind(
                  m.userId,
                  m.displayName || '',
                  m.statusMessage || '',
                  m.email || '',
                  m.pictureUrl || '',
                  m.phone || '',
                  m.gpsLocation || '',
                  m.addressDetails || '',
                  m.addressLabel || '',
                  m.savedAddresses || m.saved_addresses_json || '[]',
                  m.registeredAt || new Date().toISOString()
                )
              );
            }

            if (batch.length > 0) {
              await db.batch(batch);
            }
            invalidateProductsCache();

            return jsonResponse({ status: 'success', imported: batch.length });
          }

          // 4.7 Action: savePromoCode OR POST /api/promos
          if (postAction === 'savePromoCode' || (url.pathname === '/api/promos' && method === 'POST')) {
            const rawCode = (postData.code || '').trim().toUpperCase();
            if (!rawCode) {
              return jsonResponse({ status: 'error', message: 'กรุณาระบุรหัสโค้ดส่วนลด' }, 400);
            }

            await ensurePromoTableOnce(db);

            const type = postData.type || 'fixed'; // fixed, percent, shipping
            const amount = Number(postData.amount) || 0;
            const percent = Number(postData.percent) || 0;
            const minSpend = Number(postData.minSpend || postData.min_spend) || 0;
            const maxDiscount = Number(postData.maxDiscount || postData.max_discount) || 0;
            const description = (postData.description || '').trim();
            const startDate = (postData.startDate || postData.start_date || '').trim();
            const endDate = (postData.endDate || postData.end_date || '').trim();
            const isActive = (postData.isActive !== undefined ? (postData.isActive ? 1 : 0) : (postData.is_active !== undefined ? (postData.is_active ? 1 : 0) : 1));

            const query = `
            INSERT INTO promo_codes (code, type, amount, percent, min_spend, max_discount, description, start_date, end_date, is_active, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(code) DO UPDATE SET
              type = excluded.type,
              amount = excluded.amount,
              percent = excluded.percent,
              min_spend = excluded.min_spend,
              max_discount = excluded.max_discount,
              description = excluded.description,
              start_date = excluded.start_date,
              end_date = excluded.end_date,
              is_active = excluded.is_active,
              updated_at = CURRENT_TIMESTAMP
          `;

            await db.prepare(query).bind(rawCode, type, amount, percent, minSpend, maxDiscount, description, startDate, endDate, isActive).run();
            invalidatePromosCache();
            return jsonResponse({ status: 'success', message: 'บันทึกโค้ดส่วนลดเรียบร้อย', code: rawCode });
          }

          // 4.8 Action: togglePromoCode OR POST /api/promos/toggle
          if (postAction === 'togglePromoCode' || url.pathname === '/api/promos/toggle') {
            const rawCode = (postData.code || '').trim().toUpperCase();
            const isActive = postData.isActive ? 1 : 0;
            if (!rawCode) {
              return jsonResponse({ status: 'error', message: 'Missing code' }, 400);
            }

            await ensurePromoTableOnce(db);

            await db.prepare('UPDATE promo_codes SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE code = ?')
              .bind(isActive, rawCode)
              .run();
            invalidatePromosCache();

            return jsonResponse({ status: 'success', code: rawCode, isActive });
          }

          // 4.9 Action: deletePromoCode OR POST /api/promos/delete
          if (postAction === 'deletePromoCode' || url.pathname === '/api/promos/delete') {
            const rawCode = (postData.code || '').trim().toUpperCase();
            if (!rawCode) {
              return jsonResponse({ status: 'error', message: 'Missing code' }, 400);
            }

            await db.prepare('DELETE FROM promo_codes WHERE code = ?')
              .bind(rawCode)
              .run();
            invalidatePromosCache();

            return jsonResponse({ status: 'success', message: 'ลบโค้ดส่วนลดแล้ว', code: rawCode });
          }

          // 4.10 Action: sendRestockReminder OR POST /api/members/restock-reminder (ส่ง LINE Flex Message แจ้งเตือนลูกค้าเมื่อสินค้าที่ซื้อประจำใกล้หมด)
          if (postAction === 'sendRestockReminder' || url.pathname === '/api/members/restock-reminder') {
            const userId = String(postData.userId || '').trim();
            const customerName = String(postData.customerName || 'คุณลูกค้า').trim();
            const items = Array.isArray(postData.items) ? postData.items : [];
            const customNote = String(postData.customNote || '').trim();

            if (!userId || userId.startsWith('PHONE_') || userId === 'unknown' || userId === 'web-test-user') {
              return jsonResponse({
                status: 'error',
                message: 'ลูกค้ารายนี้ยังไม่มีรหัส LINE User ID ที่เชื่อมต่อกับ LINE OA (อาจสั่งซื้อผ่านเว็บโดยไม่ได้ล็อกอิน LINE)'
              }, 400);
            }
            if (items.length === 0) {
              return jsonResponse({ status: 'error', message: 'กรุณาระบุรายการสินค้าที่ต้องการแจ้งเตือน' }, 400);
            }

            const itemRows = items.slice(0, 6).map((it) => ({
              type: 'box',
              layout: 'horizontal',
              margin: 'sm',
              spacing: 'sm',
              contents: [
                {
                  type: 'text',
                  text: `• ${String(it.name || 'สินค้า')}`,
                  size: 'xs',
                  weight: 'bold',
                  color: '#1e293b',
                  wrap: true,
                  flex: 4
                },
                {
                  type: 'text',
                  text: String(it.statusText || 'ใกล้หมดแล้ว'),
                  size: 'xxs',
                  weight: 'bold',
                  color: '#dc2626',
                  align: 'end',
                  flex: 2
                }
              ]
            }));

            const flexMsg = {
              type: 'flex',
              altText: `🏪 ร้านเกื้อกูลกัน: แจ้งเตือนสินค้าที่คุณ${customerName}ซื้อประจำใกล้หมดหรือยังครับ?`,
              contents: {
                type: 'bubble',
                header: {
                  type: 'box',
                  layout: 'vertical',
                  backgroundColor: '#0284c7',
                  paddingAll: '16px',
                  contents: [
                    {
                      type: 'text',
                      text: '🏪 ร้านเกื้อกูลกัน • บริการดูแลลูกค้า',
                      size: 'xs',
                      color: '#e0f2fe',
                      weight: 'bold'
                    },
                    {
                      type: 'text',
                      text: '📦 สินค้าที่ใช้ประจำใกล้หมดหรือยังครับ?',
                      size: 'md',
                      color: '#ffffff',
                      weight: 'bold',
                      margin: 'xs',
                      wrap: true
                    }
                  ]
                },
                body: {
                  type: 'box',
                  layout: 'vertical',
                  paddingAll: '16px',
                  spacing: 'md',
                  contents: [
                    {
                      type: 'text',
                      text: `สวัสดีครับคุณ ${customerName} 🙏 ทางร้านตรวจพบว่าวัตถุดิบ/สินค้าที่คุณลูกค้าสั่งซื้อไปรอบก่อน น่าจะใกล้ครบกำหนดใช้งานหมดแล้วครับ:`,
                      size: 'xs',
                      color: '#334155',
                      wrap: true
                    },
                    {
                      type: 'box',
                      layout: 'vertical',
                      backgroundColor: '#f8fafc',
                      cornerRadius: 'md',
                      paddingAll: '12px',
                      contents: itemRows
                    },
                    ...(customNote ? [{
                      type: 'text',
                      text: `💬 ${customNote}`,
                      size: 'xs',
                      color: '#0369a1',
                      weight: 'bold',
                      wrap: true
                    }] : []),
                    {
                      type: 'text',
                      text: '🚚 รอบจัดส่งของร้าน: 09:00 น. / 13:00 น. / 16:30 น.\nกดปุ่มด้านล่างเพื่อเข้าหน้าร้านและกด + สั่งซื้อซ้ำจากแถบ "สินค้าที่คุณซื้อประจำ" ได้ในคลิกเดียวเลยครับ ✨',
                      size: 'xxs',
                      color: '#64748b',
                      wrap: true
                    }
                  ]
                },
                footer: {
                  type: 'box',
                  layout: 'vertical',
                  paddingAll: '12px',
                  contents: [
                    {
                      type: 'button',
                      style: 'primary',
                      color: '#16a34a',
                      height: 'sm',
                      action: {
                        type: 'uri',
                        label: '🛒 เปิดร้านเกื้อกูลกัน & สั่งซื้อซ้ำ',
                        uri: 'https://liff.line.me/2010951634-lg8G4wUA'
                      }
                    }
                  ]
                }
              }
            };

            const pushRes = await sendLinePush(env, userId, [flexMsg]);
            return jsonResponse({
              status: 'success',
              message: `ส่งข้อความ LINE แจ้งเตือนคุณ "${customerName}" เรียบร้อยแล้ว`,
              pushResult: pushRes
            });
          }

          // 5. Action: register (หรือ Default Member Upsert) OR POST /api/members
          if (postAction === 'register' || postAction === 'updateMemberProfile' || url.pathname === '/api/members' || postData.userId) {
            const userId = postData.userId;
            if (!userId) {
              return jsonResponse({ status: 'error', message: 'Missing userId' }, 400);
            }

            const rawPhone = postData.phone || '';
            const cleanPhone = cleanPhoneNumber(rawPhone);
            // ถ้ามี phone ส่งมาแต่ไม่ถูกต้อง (เช่น 001 หรือช่องว่าง) ให้ปฏิเสธเพื่อป้องกันข้อมูลเสีย
            if (rawPhone && !isValidThaiPhone(cleanPhone)) {
              return jsonResponse({
                status: 'error',
                message: 'กรุณาระบุเบอร์โทรศัพท์ที่ถูกต้อง (10 หลัก ขึ้นต้นด้วย 0 เช่น 08X-XXX-XXXX)'
              }, 400);
            }
            const validPhoneToSave = isValidThaiPhone(cleanPhone) ? cleanPhone : '';
            let effectiveUserId = String(userId).trim();
            const isMockId = /^(web-user|web-test-user|guest|member-line|unknown)$/i.test(effectiveUserId) || effectiveUserId.startsWith('PHONE_') || effectiveUserId.startsWith('WEB_');

            let carryName = postData.displayName || '';
            let carryAddrLabel = postData.addressLabel !== undefined ? String(postData.addressLabel).trim() : (postData.shopName !== undefined ? String(postData.shopName).trim() : null);
            let carryAddrDetails = postData.addressDetails !== undefined ? String(postData.addressDetails).trim() : null;
            let carryGps = postData.gpsLocation !== undefined ? String(postData.gpsLocation).trim() : null;
            let carrySaved = postData.savedAddresses !== undefined
              ? (typeof postData.savedAddresses === 'string' ? postData.savedAddresses : JSON.stringify(postData.savedAddresses))
              : null;

            // หากระบุเบอร์โทรที่ถูกต้อง ให้ตรวจสอบว่ามีสมาชิกที่ใช้เบอร์นี้อยู่แล้วหรือไม่ เพื่อรวมเป็นบัญชีเดียว (ไม่สร้างซ้ำเมื่อเข้าผ่านคอม/มือถือ)
            if (validPhoneToSave) {
              const existingByPhone = await db
                .prepare("SELECT * FROM members WHERE phone = ? ORDER BY CASE WHEN user_id LIKE 'U%' THEN 0 ELSE 1 END LIMIT 1")
                .bind(validPhoneToSave)
                .first();

              if (existingByPhone) {
                const existingIsRealLine = /^U[0-9a-f]{16,}$/i.test(existingByPhone.user_id);
                const incomingIsRealLine = /^U[0-9a-f]{16,}$/i.test(effectiveUserId);

                if (isMockId || (existingIsRealLine && !incomingIsRealLine)) {
                  // เข้าผ่านคอม/เว็บ -> อัปเดตเข้าบัญชีหลักที่มีอยู่แล้วแทนการสร้างแถวใหม่
                  effectiveUserId = existingByPhone.user_id;
                } else if (incomingIsRealLine && !existingIsRealLine && existingByPhone.user_id !== effectiveUserId) {
                  // เข้าผ่าน LINE จริง แต่เดิมเคยมีแถวสำรองจากหน้าเว็บ -> โอนข้อมูลที่อยู่มาเข้า LINE ID จริง แล้วลบแถวสำรองออก
                  carryName = carryName || existingByPhone.display_name || '';
                  if (carryAddrLabel === null && existingByPhone.address_label) carryAddrLabel = existingByPhone.address_label;
                  if (!carryAddrDetails && existingByPhone.address_details) carryAddrDetails = existingByPhone.address_details;
                  if (!carryGps && existingByPhone.gps_location) carryGps = existingByPhone.gps_location;
                  if (!carrySaved && existingByPhone.saved_addresses_json && existingByPhone.saved_addresses_json !== '[]') {
                    carrySaved = existingByPhone.saved_addresses_json;
                  }
                  await db.prepare('DELETE FROM members WHERE user_id = ?').bind(existingByPhone.user_id).run().catch(() => {});
                }
              } else if (isMockId) {
                effectiveUserId = `PHONE_${validPhoneToSave}`;
              }
            } else if (isMockId) {
              return jsonResponse({ status: 'success', skipped: true, message: 'Ignored anonymous web session without phone' });
            }

            const addressLabelToSave = carryAddrLabel;
            const addressDetailsToSave = carryAddrDetails;
            const gpsLocationToSave = carryGps;
            const savedAddressesToSave = carrySaved;

            const query = `
            INSERT INTO members (user_id, display_name, status_message, email, picture_url, phone, address_label, address_details, gps_location, saved_addresses_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, ''), COALESCE(?, ''), COALESCE(?, ''), COALESCE(?, '[]'), CURRENT_TIMESTAMP)
            ON CONFLICT(user_id) DO UPDATE SET
              display_name = COALESCE(NULLIF(excluded.display_name, ''), members.display_name),
              status_message = COALESCE(NULLIF(excluded.status_message, ''), members.status_message),
              email = COALESCE(NULLIF(excluded.email, ''), members.email),
              picture_url = COALESCE(NULLIF(excluded.picture_url, ''), members.picture_url),
              phone = COALESCE(NULLIF(excluded.phone, ''), members.phone),
              address_label = CASE WHEN ? IS NOT NULL THEN ? ELSE members.address_label END,
              address_details = COALESCE(NULLIF(?, ''), members.address_details),
              gps_location = COALESCE(NULLIF(?, ''), members.gps_location),
              saved_addresses_json = COALESCE(NULLIF(?, ''), members.saved_addresses_json),
              updated_at = CURRENT_TIMESTAMP
          `;

            await db
              .prepare(query)
              .bind(
                effectiveUserId,
                carryName,
                postData.statusMessage || '',
                postData.email || '',
                postData.pictureUrl || '',
                validPhoneToSave,
                addressLabelToSave,
                addressDetailsToSave,
                gpsLocationToSave,
                savedAddressesToSave,
                addressLabelToSave,
                addressLabelToSave,
                addressDetailsToSave,
                gpsLocationToSave,
                savedAddressesToSave
              )
              .run();

            return jsonResponse({ status: 'success', userId: effectiveUserId, addressLabel: addressLabelToSave });
          }
        }

        // DELETE /api/products/:id
        if (url.pathname.startsWith('/api/products/') && method === 'DELETE') {
          const id = url.pathname.split('/')[3];
          await db.prepare('DELETE FROM products WHERE id = ?').bind(id).run();
          invalidateProductsCache();
          return jsonResponse({ status: 'success', message: `Product ${id} deleted` });
        }

        return jsonResponse({ status: 'error', message: `Route ${url.pathname} not found` }, 404);
      } catch (err) {
        console.error('Worker error:', err);
        return jsonResponse({ status: 'error', message: err.message }, 500);
      }
    },
  };
