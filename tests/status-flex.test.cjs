const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('cloudflare/src/index.js', 'utf8');
const start = source.indexOf('function buildStatusFlexMessage(');
const end = source.indexOf('\n}', start) + 2;
const context = vm.createContext({});
vm.runInContext(source.slice(start, end), context);

function message(title, options) {
  return context.buildStatusFlexMessage(title, 'ORD-TEST', 'ข้อความแจ้งสถานะ', '#2563eb',
    'Customer', '0812345678', 'จัดส่ง', 'ล่วงหน้า', '2026-12-03 09:00',
    [{ name: 'Product-A', price: 25, qty: 2 }, { name: 'Product-B', price: 75, qty: 3 }],
    290, 'โอนจ่าย', options);
}

test('preparing and later notifications omit product details while preserving order totals', () => {
  for (const title of ['กำลังจัดเตรียมสินค้า', 'กำลังจัดส่ง', 'จัดส่งสำเร็จ', 'ยกเลิก']) {
    const result = message(title);
    const text = JSON.stringify(result);
    assert.doesNotMatch(text, /รายการสินค้าที่สั่งซื้อ|Product-A|Product-B/);
    assert.match(text, /ORD-TEST/);
    assert.match(text, /฿275/);
    assert.match(text, /฿15/);
    assert.match(text, /฿290/);
    assert.equal(result.contents.header.contents[0].text, title);
  }
});

test('confirmation, payment and edited order cards retain the complete item list', () => {
  for (const title of ['ยืนยันออเดอร์ & แจ้งชำระเงิน', 'แจ้งปรับเปลี่ยนออเดอร์']) {
    const text = JSON.stringify(message(title, { showItems: true }));
    assert.match(text, /รายการสินค้าที่สั่งซื้อ/);
    assert.match(text, /Product-A/);
    assert.match(text, /Product-B/);
    assert.match(text, /฿290/);
  }
});
