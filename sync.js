/**
 * สคริปต์ดึงข้อมูลสินค้าล่าสุดจาก Cloudflare D1 ลงไฟล์ products.json อัตโนมัติ
 * - มีระบบป้องกัน: ต้องได้ status === 'success' และสินค้า >= 3,000 รายการเท่านั้นจึงจะบันทึก
 * - ประหยัดการ Deploy: หากรายการสินค้า ราคา สต็อก และรูปภาพเหมือนเดิมทุกประการ จะไม่เขียนไฟล์ซ้ำ
 */

const fs = require('fs');
const path = require('path');

const API_URL = 'https://kuekoonkan-api.noperfecf.workers.dev/api/products?all=true';
const PRODUCTS_JSON_PATH = path.resolve(__dirname, 'products.json');
const MIN_EXPECTED_PRODUCTS = 3000;

function normalizeForCompare(products) {
  if (!Array.isArray(products)) return '';
  return JSON.stringify(
    products.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      price: p.price,
      desc: p.desc,
      img: p.img,
      tag: p.tag,
      status: p.status,
      stock: p.stock,
    }))
  );
}

async function run() {
  console.log('🔄 กำลังดึงข้อมูลสินค้าล่าสุดจาก Cloudflare D1...');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  let parsed;
  try {
    const res = await fetch(API_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeout);

    if (!res.ok) {
      console.error(`❌ เซิร์ฟเวอร์ตอบกลับสถานะ ${res.status} — ยกเลิกการทับไฟล์เพื่อความปลอดภัย`);
      process.exit(1);
    }
    parsed = await res.json();
  } catch (err) {
    clearTimeout(timeout);
    console.error(`❌ ดึงข้อมูลไม่สำเร็จ (${err.message}) — คงไฟล์ products.json เดิมไว้`);
    process.exit(1);
  }

  const incomingProducts = parsed && Array.isArray(parsed.products) ? parsed.products : [];
  if (!parsed || parsed.status !== 'success' || incomingProducts.length < MIN_EXPECTED_PRODUCTS) {
    console.error(
      `⚠️ ข้อมูลที่ได้ไม่สมบูรณ์ (status=${parsed?.status}, จำนวน=${incomingProducts.length} รายการ < ${MIN_EXPECTED_PRODUCTS}) — ยกเลิกการทับไฟล์ products.json เดิม`
    );
    process.exit(1);
  }

  // เปรียบเทียบกับไฟล์เดิมเพื่อหลีกเลี่ยงการ Commit เปล่าหากไม่มีข้อมูลสินค้าเปลี่ยนแปลง
  if (fs.existsSync(PRODUCTS_JSON_PATH)) {
    try {
      const currentRaw = JSON.parse(fs.readFileSync(PRODUCTS_JSON_PATH, 'utf8'));
      const currentProducts = Array.isArray(currentRaw) ? currentRaw : currentRaw.products || [];
      if (normalizeForCompare(currentProducts) === normalizeForCompare(incomingProducts)) {
        console.log(
          `✅ ตรวจสอบแล้ว: ข้อมูลสินค้าทั้ง ${incomingProducts.length} รายการเป็นข้อมูลล่าสุดอยู่แล้ว (ไม่มีการเปลี่ยนแปลง)`
        );
        return;
      }
    } catch (e) {
      // หากไฟล์เดิมอ่านไม่ได้ ให้เขียนไฟล์ใหม่ที่ถูกต้องทับเลย
    }
  }

  const output = {
    status: 'success',
    total: incomingProducts.length,
    lastUpdated: new Date().toISOString(),
    products: incomingProducts,
  };

  fs.writeFileSync(PRODUCTS_JSON_PATH, JSON.stringify(output, null, 2), 'utf8');
  console.log(`✅ อัปเดตไฟล์ products.json สำเร็จเรียบร้อย! (รวม ${incomingProducts.length} รายการ)`);
}

run();
