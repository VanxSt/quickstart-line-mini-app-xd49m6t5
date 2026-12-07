import { useState } from 'react';
import { Modal, message } from 'antd';
import { DownloadOutlined, DatabaseOutlined } from '@ant-design/icons';
import { fetchExportSnapshotApi, logAdminActionApi } from '../api/client';
import {
  getUnifiedMembersList,
  getMemberOrdersList,
  getMemberOrderStats,
  analyzeMemberInsights,
  getMemberShopName,
  formatThaiPhoneNumber,
  parseOrderItems,
  hasValidProductImage,
} from '../utils/helpers';

export function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeSqlVal(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '0';
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function toCsv(rows, columns) {
  const esc = (v) => {
    const s =
      v === null || v === undefined
        ? ''
        : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = columns.map((c) => esc(c.label)).join(',');
  const body = rows
    .map((r) =>
      columns.map((c) => esc(c.get ? c.get(r) : r[c.key])).join(',')
    )
    .join('\n');
  return '\uFEFF' + header + '\n' + body;
}

export function exportProductsWithoutImagesCsv(products) {
  const missingImages = products.filter((product) => !hasValidProductImage(product));
  if (missingImages.length === 0) {
    message.info('ไม่มีสินค้าที่ยังไม่มีรูปภาพ');
    return;
  }
  const csv = toCsv(missingImages, [
    { label: 'รหัสสินค้า (SKU)', key: 'id' },
    { label: 'ชื่อสินค้า', key: 'name' },
    { label: 'หมวดหมู่', key: 'category' },
    { label: 'ราคาขาย (บาท)', key: 'price' },
    { label: 'สต็อกคงเหลือ', get: (r) => r.stock ?? 0 },
    { label: 'สถานะ', key: 'status' },
    { label: 'ป้ายกำกับ (Tag)', key: 'tag' },
    { label: 'คำอธิบาย', key: 'desc' },
  ]);
  const dateStamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  triggerDownload(csv, `kuekoonkan-products-no-image-${dateStamp}.csv`, 'text/csv;charset=utf-8');
  message.success(`Export สินค้าที่ยังไม่มีรูปภาพ ${missingImages.length.toLocaleString()} รายการสำเร็จ`);
}

function formatOrderSummaryLine(o, idx) {
  const oid = o.orderId || o.order_id || '-';
  const dt = o.timestamp
    ? new Date(o.timestamp).toLocaleString('th-TH', {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '-';
  const itemsTxt =
    o.itemsText ||
    o.items_text ||
    parseOrderItems(o)
      .map((i) => `${i.name} x${i.qty}`)
      .join(', ');
  const tot = Number(o.totalPrice ?? o.total_price ?? 0).toLocaleString();
  const st = o.status || '-';
  return `${idx + 1}) [${dt}] ${oid} — ฿${tot} (${st}) : ${itemsTxt}`;
}

export function exportFullMembersCrmCsv(members, orders, products, filenamePrefix = 'kuekoonkan-members-crm-full') {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const unified = getUnifiedMembersList(members, orders);

  const enriched = unified.map((m) => {
    const mOrders = getMemberOrdersList(m, orders);
    const stats = getMemberOrderStats(m, orders);
    const ins = analyzeMemberInsights(m, mOrders, products, orders);
    const shopName = getMemberShopName(m, orders);
    return { m, mOrders, stats, ins, shopName };
  });

  const csv = toCsv(enriched, [
    { label: 'LINE User ID', get: (x) => x.m.userId || x.m.user_id || '' },
    { label: 'ชื่อลูกค้า', get: (x) => x.m.displayName || x.m.display_name || '' },
    { label: 'ชื่อร้าน / ประเภทลูกค้า', get: (x) => x.shopName || '' },
    {
      label: 'เบอร์โทรศัพท์',
      get: (x) => (x.m.phone ? formatThaiPhoneNumber(x.m.phone) : ''),
    },
    { label: 'อีเมล', get: (x) => x.m.email || '' },
    { label: 'จำนวนออเดอร์สะสม (บิล)', get: (x) => x.stats.count },
    { label: 'ยอดซื้อสะสมรวม (บาท)', get: (x) => x.stats.totalSpent },
    {
      label: 'วันที่สั่งซื้อล่าสุด',
      get: (x) =>
        x.stats.lastOrderDate
          ? x.stats.lastOrderDate.toLocaleString('th-TH', {
              dateStyle: 'short',
              timeStyle: 'short',
            })
          : 'ยังไม่เคยสั่งซื้อ',
    },
    { label: 'ยอดบิลล่าสุด (บาท)', get: (x) => x.stats.lastOrderTotal },
    {
      label: 'ช่วงเวลาที่ชอบสั่งซื้อ',
      get: (x) => (x.ins.favTimeSlot ? x.ins.favTimeSlot.label : '-'),
    },
    { label: 'วันที่สั่งบ่อยที่สุด', get: (x) => x.ins.favDayName || '-' },
    {
      label: 'รอบการสั่งซื้อเฉลี่ย',
      get: (x) =>
        x.ins.avgOverallIntervalDays
          ? `เฉลี่ยทุก ${x.ins.avgOverallIntervalDays} วัน`
          : '-',
    },
    {
      label: 'ที่อยู่จัดส่งทั้งหมด',
      get: (x) => x.ins.addresses.map((a) => a.details).join(' | '),
    },
    {
      label: 'ลิงก์แผนที่ GPS',
      get: (x) =>
        x.ins.addresses
          .map((a) => a.gpsUrl || a.gps)
          .filter(Boolean)
          .join(' | '),
    },
    {
      label: 'สินค้าที่ชอบซื้อประจำ & คาดการณ์วันของหมด',
      get: (x) =>
        x.ins.favoriteProducts
          .slice(0, 8)
          .map((fp) => {
            const expTxt = fp.expectedDepletionDate
              ? fp.expectedDepletionDate.toLocaleDateString('th-TH', {
                  day: 'numeric',
                  month: 'short',
                  year: '2-digit',
                })
              : '-';
            return `${fp.name} (รวม ${fp.totalQty} ${fp.unit}, ${fp.orderCount} บิล, คาดว่าหมด: ${expTxt})`;
          })
          .join('\n'),
    },
    {
      label: 'ประวัติคำสั่งซื้อทั้งหมดของลูกค้ารายนี้ (ทุกบิล)',
      get: (x) =>
        x.mOrders.length > 0
          ? x.mOrders.map((o, idx) => formatOrderSummaryLine(o, idx)).join('\n')
          : 'ยังไม่มีประวัติคำสั่งซื้อ',
    },
  ]);

  triggerDownload(
    csv,
    `${filenamePrefix}-${dateStamp}.csv`,
    'text/csv;charset=utf-8'
  );
}

export function exportMemberOrderHistoryDetailCsv(members, orders, filenamePrefix = 'kuekoonkan-customer-order-history') {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const unified = getUnifiedMembersList(members, orders);

  const detailRows = [];
  unified.forEach((m) => {
    const mOrders = getMemberOrdersList(m, orders);
    const stats = getMemberOrderStats(m, orders);
    const shopName = getMemberShopName(m, orders);
    const phoneFmt = m.phone ? formatThaiPhoneNumber(m.phone) : '-';
    const custName = m.displayName || m.display_name || 'ไม่ระบุชื่อ';

    if (mOrders.length === 0) {
      detailRows.push({
        custName,
        shopName: shopName || 'ลูกค้าทั่วไป',
        phone: phoneFmt,
        userId: m.userId || '',
        totalOrders: 0,
        totalSpent: 0,
        billNo: '-',
        orderId: 'ยังไม่เคยสั่งซื้อ',
        orderDate: '-',
        itemsText: '-',
        billTotal: 0,
        paymentMethod: '-',
        shippingOption: '-',
        status: '-',
        address: m.addressDetails || '-',
        gps: m.gpsLocation || '',
      });
    } else {
      mOrders.forEach((o, idx) => {
        const itemsTxt =
          o.itemsText ||
          o.items_text ||
          parseOrderItems(o)
            .map((i) => `${i.name} x${i.qty} (฿${i.price})`)
            .join(', ');
        detailRows.push({
          custName,
          shopName: shopName || 'ลูกค้าทั่วไป',
          phone: phoneFmt,
          userId: m.userId || '',
          totalOrders: stats.count,
          totalSpent: stats.totalSpent,
          billNo: `${idx + 1}/${stats.count}`,
          orderId: o.orderId || o.order_id || '-',
          orderDate: o.timestamp
            ? new Date(o.timestamp).toLocaleString('th-TH', {
                dateStyle: 'short',
                timeStyle: 'short',
              })
            : '-',
          itemsText: itemsTxt,
          billTotal: Number(o.totalPrice ?? o.total_price ?? 0),
          paymentMethod: o.paymentMethod || o.payment_method || '-',
          shippingOption: o.shippingOption || o.shipping_option || '-',
          status: o.status || '-',
          address: o.addressDetails || o.address_details || '-',
          gps: o.gpsLocation || o.gps_location || '',
        });
      });
    }
  });

  const csv = toCsv(detailRows, [
    { label: 'ชื่อลูกค้า', key: 'custName' },
    { label: 'ชื่อร้าน / ประเภท', key: 'shopName' },
    { label: 'เบอร์โทรศัพท์', key: 'phone' },
    { label: 'จำนวนบิลสะสม', key: 'totalOrders' },
    { label: 'ยอดซื้อสะสมรวม (บาท)', key: 'totalSpent' },
    { label: 'บิลที่', key: 'billNo' },
    { label: 'รหัสออเดอร์', key: 'orderId' },
    { label: 'วันเวลาที่สั่งซื้อ', key: 'orderDate' },
    { label: 'รายการสินค้าและจำนวนที่ซื้อ', key: 'itemsText' },
    { label: 'ยอดสุทธิบิลนี้ (บาท)', key: 'billTotal' },
    { label: 'วิธีชำระเงิน', key: 'paymentMethod' },
    { label: 'การรับสินค้า', key: 'shippingOption' },
    { label: 'สถานะออเดอร์', key: 'status' },
    { label: 'ที่อยู่จัดส่ง', key: 'address' },
    { label: 'พิกัด GPS', key: 'gps' },
    { label: 'LINE User ID', key: 'userId' },
  ]);

  triggerDownload(
    csv,
    `${filenamePrefix}-${dateStamp}.csv`,
    'text/csv;charset=utf-8'
  );
}

export default function ExportModal({
  open,
  onClose,
  orders,
  products,
  members,
  promos,
}) {
  const [exporting, setExporting] = useState(false);

  const dateStamp = new Date().toISOString().slice(0, 10);

  const getTablesSnapshot = async () => {
    try {
      const snap = await fetchExportSnapshotApi();
      if (snap && snap.tables) {
        return {
          exportedAt: snap.exportedAt || new Date().toISOString(),
          tables: {
            orders: snap.tables.orders || orders,
            products: snap.tables.products || products,
            members: snap.tables.members || members,
            promo_codes: snap.tables.promo_codes || promos,
          },
        };
      }
    } catch {}
    return {
      exportedAt: new Date().toISOString(),
      tables: {
        orders,
        products,
        members,
        promo_codes: promos,
      },
    };
  };

  const handleExport = async (mode) => {
    setExporting(true);
    try {
      logAdminActionApi({
        actionType: 'EXPORT',
        actionLabel: 'ดาวน์โหลดสำรองฐานข้อมูล (Export)',
        targetId: mode,
        details: `กดดาวน์โหลดไฟล์ฐานข้อมูลโหมด "${mode}"`,
      });
      if (mode === 'csv_members') {
        exportFullMembersCrmCsv(members, orders, products);
        message.success('ดาวน์โหลดข้อมูลลูกค้าพร้อมประวัติคำสั่งซื้อครบถ้วนสำเร็จ!');
        return;
      }

      if (mode === 'csv_member_orders') {
        exportMemberOrderHistoryDetailCsv(members, orders);
        message.success('ดาวน์โหลดรายงานประวัติสั่งซื้อแยกรายบิลของลูกค้าแต่ละคนสำเร็จ!');
        return;
      }

      const snapshot = await getTablesSnapshot();
      const t = snapshot.tables;

      if (mode === 'products_json') {
        const cleanProductsPayload = {
          status: 'success',
          total: (t.products || []).length,
          lastUpdated: snapshot.exportedAt || new Date().toISOString(),
          products: t.products || [],
        };
        triggerDownload(
          JSON.stringify(cleanProductsPayload, null, 2),
          'products.json',
          'application/json;charset=utf-8'
        );
        message.success('ดาวน์โหลดไฟล์ products.json (สำหรับวางในโปรเจกต์) สำเร็จ!');
        return;
      }

      if (mode === 'full_json') {
        const unified = getUnifiedMembersList(members, orders);
        const customerProfilesWithHistory = unified.map((m) => {
          const mOrders = getMemberOrdersList(m, orders);
          const stats = getMemberOrderStats(m, orders);
          const ins = analyzeMemberInsights(m, mOrders, products, orders);
          return {
            ...m,
            shopName: getMemberShopName(m, orders),
            orderStats: stats,
            favoriteProducts: ins.favoriteProducts,
            addresses: ins.addresses,
            orderHistory: mOrders,
          };
        });

        triggerDownload(
          JSON.stringify(
            {
              ...snapshot,
              customer_crm_profiles: customerProfilesWithHistory,
            },
            null,
            2
          ),
          `kuekoonkan-database-backup-${dateStamp}.json`,
          'application/json;charset=utf-8'
        );
        message.success('ดาวน์โหลดไฟล์ฐานข้อมูล JSON (พร้อมประวัติลูกค้าครบ) สำเร็จ! 📦');
        return;
      }

      if (mode === 'full_sql') {
        let sql = `-- ====================================================\n`;
        sql += `-- Database Backup: ร้านเกื้อกูลกัน (Cloudflare D1 / SQLite)\n`;
        sql += `-- Exported At: ${snapshot.exportedAt}\n`;
        sql += `-- ====================================================\n\n`;

        // 1. products
        sql += `CREATE TABLE IF NOT EXISTS products (\n  id TEXT PRIMARY KEY,\n  name TEXT,\n  category TEXT,\n  price REAL DEFAULT 0,\n  desc TEXT,\n  img TEXT,\n  tag TEXT,\n  status TEXT DEFAULT 'active',\n  stock INTEGER DEFAULT 0,\n  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP\n);\n`;
        (t.products || []).forEach((p) => {
          sql += `INSERT OR REPLACE INTO products (id, name, category, price, desc, img, tag, status, stock) VALUES (${escapeSqlVal(
            p.id
          )}, ${escapeSqlVal(p.name)}, ${escapeSqlVal(p.category)}, ${escapeSqlVal(
            Number(p.price || 0)
          )}, ${escapeSqlVal(p.desc || '')}, ${escapeSqlVal(
            p.img || ''
          )}, ${escapeSqlVal(p.tag || '')}, ${escapeSqlVal(
            p.status || 'active'
          )}, ${escapeSqlVal(Number(p.stock || 0))});\n`;
        });

        // 2. orders
        sql += `\nCREATE TABLE IF NOT EXISTS orders (\n  order_id TEXT PRIMARY KEY,\n  timestamp TEXT,\n  user_id TEXT,\n  customer_name TEXT,\n  phone TEXT,\n  gps_location TEXT,\n  address_details TEXT,\n  slip_url TEXT,\n  total_price REAL DEFAULT 0,\n  status TEXT,\n  payment_method TEXT,\n  items_text TEXT,\n  items_json TEXT,\n  delivery_type TEXT,\n  preorder_time TEXT,\n  shipping_option TEXT,\n  note TEXT,\n  staff_name TEXT,\n  edit_history_json TEXT\n);\n`;
        (t.orders || []).forEach((o) => {
          const oid = o.order_id || o.orderId || '';
          const uid = o.user_id || o.userId || '';
          const cname = o.customer_name || o.customerName || '';
          const gps = o.gps_location || o.gpsLocation || '';
          const addr = o.address_details || o.addressDetails || '';
          const slip = o.slip_url || o.slipUrl || '';
          const tot = Number(o.total_price ?? o.totalPrice ?? 0);
          const pm = o.payment_method || o.paymentMethod || '';
          const itxt = o.items_text || o.itemsText || '';
          const ijson =
            o.items_json || (o.items ? JSON.stringify(o.items) : '[]');
          const dtype = o.delivery_type || o.deliveryType || '';
          const ptime = o.preorder_time || o.preorderTime || '';
          const sopt = o.shipping_option || o.shippingOption || '';
          const staff = o.staff_name || o.staffName || '';
          const ehist =
            o.edit_history_json ||
            (o.editHistory ? JSON.stringify(o.editHistory) : '[]');
          sql += `INSERT OR REPLACE INTO orders (order_id, timestamp, user_id, customer_name, phone, gps_location, address_details, slip_url, total_price, status, payment_method, items_text, items_json, delivery_type, preorder_time, shipping_option, note, staff_name, edit_history_json) VALUES (${escapeSqlVal(
            oid
          )}, ${escapeSqlVal(o.timestamp || '')}, ${escapeSqlVal(
            uid
          )}, ${escapeSqlVal(cname)}, ${escapeSqlVal(
            o.phone || ''
          )}, ${escapeSqlVal(gps)}, ${escapeSqlVal(addr)}, ${escapeSqlVal(
            slip
          )}, ${escapeSqlVal(tot)}, ${escapeSqlVal(
            o.status || ''
          )}, ${escapeSqlVal(pm)}, ${escapeSqlVal(itxt)}, ${escapeSqlVal(
            ijson
          )}, ${escapeSqlVal(dtype)}, ${escapeSqlVal(ptime)}, ${escapeSqlVal(
            sopt
          )}, ${escapeSqlVal(o.note || '')}, ${escapeSqlVal(
            staff
          )}, ${escapeSqlVal(ehist)});\n`;
        });

        // 3. members
        sql += `\nCREATE TABLE IF NOT EXISTS members (\n  user_id TEXT PRIMARY KEY,\n  display_name TEXT,\n  status_message TEXT,\n  email TEXT,\n  picture_url TEXT,\n  phone TEXT,\n  gps_location TEXT,\n  address_details TEXT,\n  address_label TEXT,\n  saved_addresses_json TEXT,\n  registered_at TEXT\n);\n`;
        (t.members || []).forEach((m) => {
          const uid = m.user_id || m.userId || '';
          const dname = m.display_name || m.displayName || '';
          const smsg = m.status_message || m.statusMessage || '';
          const pic = m.picture_url || m.pictureUrl || '';
          const gps = m.gps_location || m.gpsLocation || '';
          const addr = m.address_details || m.addressDetails || '';
          const alabel = m.address_label || m.addressLabel || '';
          const saved =
            typeof m.savedAddresses === 'object'
              ? JSON.stringify(m.savedAddresses)
              : m.saved_addresses_json || m.savedAddresses || '[]';
          const reg = m.registered_at || m.registeredAt || '';
          sql += `INSERT OR REPLACE INTO members (user_id, display_name, status_message, email, picture_url, phone, gps_location, address_details, address_label, saved_addresses_json, registered_at) VALUES (${escapeSqlVal(
            uid
          )}, ${escapeSqlVal(dname)}, ${escapeSqlVal(smsg)}, ${escapeSqlVal(
            m.email || ''
          )}, ${escapeSqlVal(pic)}, ${escapeSqlVal(
            m.phone || ''
          )}, ${escapeSqlVal(gps)}, ${escapeSqlVal(addr)}, ${escapeSqlVal(
            alabel
          )}, ${escapeSqlVal(saved)}, ${escapeSqlVal(reg)});\n`;
        });

        // 4. promo_codes
        sql += `\nCREATE TABLE IF NOT EXISTS promo_codes (\n  code TEXT UNIQUE,\n  type TEXT,\n  amount REAL DEFAULT 0,\n  percent REAL DEFAULT 0,\n  min_spend REAL DEFAULT 0,\n  max_discount REAL DEFAULT 0,\n  description TEXT,\n  start_date TEXT,\n  end_date TEXT,\n  is_active INTEGER DEFAULT 1\n);\n`;
        (t.promo_codes || []).forEach((c) => {
          sql += `INSERT OR REPLACE INTO promo_codes (code, type, amount, percent, min_spend, max_discount, description, start_date, end_date, is_active) VALUES (${escapeSqlVal(
            c.code
          )}, ${escapeSqlVal(c.type || 'fixed')}, ${escapeSqlVal(
            Number(c.amount || 0)
          )}, ${escapeSqlVal(Number(c.percent || 0))}, ${escapeSqlVal(
            Number(c.min_spend || 0)
          )}, ${escapeSqlVal(Number(c.max_discount || 0))}, ${escapeSqlVal(
            c.description || ''
          )}, ${escapeSqlVal(c.start_date || '')}, ${escapeSqlVal(
            c.end_date || ''
          )}, ${escapeSqlVal(Number(c.is_active ?? 1))});\n`;
        });

        triggerDownload(
          sql,
          `kuekoonkan-database-dump-${dateStamp}.sql`,
          'application/sql;charset=utf-8'
        );
        message.success('ดาวน์โหลดไฟล์ SQL Dump (.sql) สำเร็จ! 🗄️');
        return;
      }

      if (mode === 'csv_orders') {
        const csv = toCsv(t.orders || orders, [
          { label: 'รหัสออเดอร์', get: (r) => r.order_id || r.orderId },
          { label: 'วันเวลาที่สั่ง', get: (r) => r.timestamp },
          { label: 'ชื่อลูกค้า', get: (r) => r.customer_name || r.customerName },
          { label: 'เบอร์โทรศัพท์', get: (r) => r.phone },
          { label: 'ยอดรวมสุทธิ (บาท)', get: (r) => r.total_price ?? r.totalPrice ?? 0 },
          { label: 'สถานะ', get: (r) => r.status },
          { label: 'วิธีชำระเงิน', get: (r) => r.payment_method || r.paymentMethod },
          { label: 'การรับสินค้า', get: (r) => r.shipping_option || r.shippingOption },
          {
            label: 'รายการสินค้า',
            get: (r) =>
              r.items_text ||
              r.itemsText ||
              parseOrderItems(r)
                .map((i) => `${i.name} x${i.qty}`)
                .join(', '),
          },
          { label: 'ที่อยู่จัดส่ง', get: (r) => r.address_details || r.addressDetails },
          { label: 'พิกัด GPS', get: (r) => r.gps_location || r.gpsLocation },
          { label: 'พนักงานผู้ดูแล', get: (r) => r.staff_name || r.staffName || '' },
        ]);
        triggerDownload(csv, `kuekoonkan-orders-${dateStamp}.csv`, 'text/csv;charset=utf-8');
        message.success('ดาวน์โหลด orders.csv สำเร็จ!');
      } else if (mode === 'csv_products_no_image') {
        exportProductsWithoutImagesCsv(t.products || products);
      } else if (mode === 'csv_products') {
        const csv = toCsv(t.products || products, [
          { label: 'รหัสสินค้า (SKU)', get: (r) => r.id },
          { label: 'ชื่อสินค้า', get: (r) => r.name },
          { label: 'หมวดหมู่', get: (r) => r.category },
          { label: 'ราคาขาย (บาท)', get: (r) => r.price },
          { label: 'สต็อกคงเหลือ', get: (r) => r.stock ?? 0 },
          { label: 'สถานะ', get: (r) => r.status },
          { label: 'ป้ายกำกับ (Tag)', get: (r) => r.tag || '' },
          { label: 'ลิงก์รูปภาพ', get: (r) => r.img || '' },
          { label: 'คำอธิบาย', get: (r) => r.desc || '' },
        ]);
        triggerDownload(csv, `kuekoonkan-products-${dateStamp}.csv`, 'text/csv;charset=utf-8');
        message.success('ดาวน์โหลด products.csv สำเร็จ!');
      } else if (mode === 'csv_promos') {
        const csv = toCsv(t.promo_codes || promos, [
          { label: 'รหัสคูปอง', get: (r) => r.code },
          { label: 'ประเภท', get: (r) => r.type },
          { label: 'ส่วนลด (บาท)', get: (r) => r.amount || 0 },
          { label: 'ส่วนลด (%)', get: (r) => r.percent || 0 },
          { label: 'ซื้อขั้นต่ำ (บาท)', get: (r) => r.min_spend || 0 },
          { label: 'ลดสูงสุด (บาท)', get: (r) => r.max_discount || 0 },
          { label: 'คำอธิบาย', get: (r) => r.description || '' },
          { label: 'วันเริ่ม', get: (r) => r.start_date || '' },
          { label: 'วันสิ้นสุด', get: (r) => r.end_date || '' },
          { label: 'เปิดใช้งาน (1=เปิด, 0=ปิด)', get: (r) => r.is_active ?? 1 },
        ]);
        triggerDownload(csv, `kuekoonkan-promos-${dateStamp}.csv`, 'text/csv;charset=utf-8');
        message.success('ดาวน์โหลด promos.csv สำเร็จ!');
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={600}
      title={
        <div className="flex items-center gap-2.5 text-slate-800">
          <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-lg">
            <DatabaseOutlined />
          </span>
          <div>
            <div className="font-bold text-base">
              Export ไฟล์ฐานข้อมูล (Database Backup)
            </div>
            <div className="text-xs font-normal text-slate-400">
              ดาวน์โหลดข้อมูลทั้งหมดพร้อมประวัติการสั่งซื้อของลูกค้าแต่ละราย
            </div>
          </div>
        </div>
      }
    >
      <div className="space-y-4 mt-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: 'คำสั่งซื้อ', count: orders.length, color: 'text-blue-600 bg-blue-50/70' },
            { label: 'สินค้า', count: products.length, color: 'text-emerald-600 bg-emerald-50/70' },
            { label: 'สมาชิก', count: getUnifiedMembersList(members, orders).length, color: 'text-violet-600 bg-violet-50/70' },
            { label: 'โค้ดส่วนลด', count: promos.length, color: 'text-pink-600 bg-pink-50/70' },
          ].map((st, idx) => (
            <div key={idx} className={`rounded-xl p-3 text-center ${st.color}`}>
              <div className="text-xl font-extrabold">{st.count.toLocaleString()}</div>
              <div className="text-xs font-medium opacity-80">{st.label}</div>
            </div>
          ))}
        </div>

        <div>
          <div className="text-xs font-bold text-slate-700 mb-2">
            1. รายงานข้อมูลลูกค้า CRM & ประวัติการสั่งซื้อครบทุกบิล (สำหรับเปิดใน Excel)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={exporting}
              onClick={() => handleExport('csv_members')}
              className="p-3.5 rounded-xl border border-violet-200 bg-violet-50/60 hover:bg-violet-50 text-left transition cursor-pointer"
            >
              <div className="font-bold text-xs sm:text-sm text-violet-900 flex items-center justify-between">
                <span>👥 สรุปข้อมูลลูกค้า + ประวัติรวม (.csv)</span>
                <DownloadOutlined />
              </div>
              <div className="text-[11px] text-violet-700 mt-1">
                1 แถวต่อ 1 ลูกค้า พร้อมที่อยู่ สินค้าซื้อประจำ และรายการบิลทั้งหมด
              </div>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={() => handleExport('csv_member_orders')}
              className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/60 hover:bg-indigo-50 text-left transition cursor-pointer"
            >
              <div className="font-bold text-xs sm:text-sm text-indigo-900 flex items-center justify-between">
                <span>🧾 ประวัติสั่งซื้อแยกรายบิลของลูกค้า (.csv)</span>
                <DownloadOutlined />
              </div>
              <div className="text-[11px] text-indigo-700 mt-1">
                เรียงตามชื่อลูกค้า แยกทีละบิล ดูรายการสินค้าและยอดเงินใน Excel ง่ายสุด
              </div>
            </button>
          </div>
        </div>

        <div>
          <div className="text-xs font-bold text-slate-700 mb-2">
            2. ดาวน์โหลดสำรองฐานข้อมูล (Backup & อัปเดตไฟล์หน้าร้าน)
          </div>
          <div className="mb-2.5">
            <button
              type="button"
              disabled={exporting}
              onClick={() => handleExport('products_json')}
              className="w-full p-3 rounded-xl border border-amber-300 bg-amber-50/70 hover:bg-amber-50 text-left transition cursor-pointer"
            >
              <div className="font-bold text-xs sm:text-sm text-amber-900 flex items-center justify-between">
                <span>🛍️ ดาวน์โหลดไฟล์ products.json (เฉพาะรายการสินค้า สำหรับวางทับในโปรเจกต์)</span>
                <DownloadOutlined />
              </div>
              <div className="text-[11px] text-amber-700 mt-0.5">
                ไม่มีข้อมูลส่วนบุคคลของลูกค้า/ออเดอร์ติดไปด้วย ใช้แทนที่ไฟล์ products.json ได้ทันที
              </div>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={exporting}
              onClick={() => handleExport('full_json')}
              className="p-3 rounded-xl border border-blue-200 bg-blue-50/60 hover:bg-blue-50 text-left transition cursor-pointer"
            >
              <div className="font-bold text-xs sm:text-sm text-blue-800 flex items-center justify-between">
                <span>📦 ไฟล์ JSON (.json)</span>
                <DownloadOutlined />
              </div>
              <div className="text-[11px] text-blue-600 mt-0.5">
                รวมทุกตาราง + โปรไฟล์และประวัติบิลลูกค้าครบ
              </div>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={() => handleExport('full_sql')}
              className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50 text-left transition cursor-pointer"
            >
              <div className="font-bold text-xs sm:text-sm text-emerald-800 flex items-center justify-between">
                <span>🗄️ ไฟล์ SQL Dump (.sql)</span>
                <DownloadOutlined />
              </div>
              <div className="text-[11px] text-emerald-600 mt-0.5">
                คำสั่ง CREATE & INSERT สำหรับ Cloudflare D1
              </div>
            </button>
          </div>
        </div>

        <div>
          <div className="text-xs font-bold text-slate-700 mb-2">
            3. ดาวน์โหลดแยกตารางอื่นๆ สำหรับเปิดใน Excel (.csv)
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { mode: 'csv_orders', icon: '🛒', label: 'คำสั่งซื้อ (orders.csv)' },
              { mode: 'csv_products', icon: '🏷️', label: 'สินค้า (products.csv)' },
              { mode: 'csv_products_no_image', icon: '🖼️', label: 'สินค้าที่ยังไม่มีรูป (.csv)' },
              { mode: 'csv_promos', icon: '🎟️', label: 'คูปอง (promos.csv)' },
            ].map((item) => (
              <button
                key={item.mode}
                type="button"
                disabled={exporting}
                onClick={() => handleExport(item.mode)}
                className="p-2.5 rounded-xl border border-slate-200 hover:border-blue-400 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer transition"
              >
                <span>{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
