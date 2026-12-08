window.GOOGLE_SCRIPT_URL = window.GOOGLE_SCRIPT_URL || 'https://kuekoonkan-api.noperfecf.workers.dev';
var GOOGLE_SCRIPT_URL = window.GOOGLE_SCRIPT_URL;

let PRODUCTS = [];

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
  // เบอร์มือถือไทยต้องมี 10 หลัก และขึ้นต้นด้วย 06, 08 หรือ 09 เท่านั้น
  if (!/^0[689][0-9]{8}$/.test(clean)) {
    return false;
  }
  // ป้องกันเลขซ้ำปลอม เช่น 0888888888 หรือ 0999999999
  if (/^0([0-9])\1{8}$/.test(clean)) {
    return false;
  }
  return true;
}

function formatThaiPhoneNumber(raw) {
  let num = String(raw || '').replace(/[^0-9]/g, '');
  if (num.length > 10) num = num.slice(0, 10);
  if (num.length > 6) {
    return `${num.slice(0, 3)}-${num.slice(3, 6)}-${num.slice(6)}`;
  } else if (num.length > 3) {
    return `${num.slice(0, 3)}-${num.slice(3)}`;
  }
  return num;
}

// ========================================================
// 1. PROMO CODE / COUPON SYSTEM
// ========================================================
let PROMO_CODES = {};

let appliedCoupon = null;
let couponValidationInFlight = false;
let promoSyncInFlight = null;

function syncActivePromoCodes() {
  if (!promoSyncInFlight) {
    promoSyncInFlight = fetchActivePromoCodes().finally(() => { promoSyncInFlight = null; });
  }
  return promoSyncInFlight;
}

async function fetchActivePromoCodes() {
  // ใช้เฉพาะข้อมูลล่าสุดจากหลังบ้าน ไม่แสดงโค้ดเก่าจากเครื่องลูกค้า
  try { localStorage.removeItem('cached_active_promos'); } catch (e) {}
  PROMO_CODES = {};
  renderQuickCouponChips();
  try {
    const res = await fetch(`${GOOGLE_SCRIPT_URL}?action=getPromoCodes&activeOnly=true&_t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('โหลดโค้ดส่วนลดไม่สำเร็จ');
    const data = await res.json();
    if (data?.status !== 'success' || !Array.isArray(data.promos)) throw new Error('ข้อมูลโค้ดส่วนลดไม่ถูกต้อง');
    updatePromoCodesMap(data.promos);
    return true;
  } catch (err) {
    updatePromoCodesMap([]);
    console.warn('Sync promo codes error:', err);
    return false;
  }
}

function updatePromoCodesMap(promosList) {
  if (!Array.isArray(promosList)) return;
  const newMap = {};
  const parts = bangkokDateParts();
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  promosList.forEach(p => {
    if (!p?.code || (p.is_active !== undefined && Number(p.is_active) !== 1)) return;
    if ((p.start_date || p.startDate || '') > today || ((p.end_date || p.endDate) && (p.end_date || p.endDate) < today)) return;
    const code = String(p.code).trim().toUpperCase();
    const type = p.type || 'fixed';
    const amount = Number(p.amount) || 0;
    const percent = Number(p.percent) || 0;
    const minSpend = Number(p.min_spend || p.minSpend) || 0;
    const maxDiscount = Number(p.max_discount || p.maxDiscount) || 0;
    let desc = p.description;
    if (!desc) {
      if (type === 'percent') {
        desc = `ลด ${percent}%${minSpend > 0 ? ` เมื่อซื้อครบ ${minSpend} บาท` : ''}${maxDiscount > 0 ? ` (ลดสูงสุด ${maxDiscount} บาท)` : ''}`;
      } else if (type === 'shipping') {
        desc = `ฟรีค่าจัดส่ง${minSpend > 0 ? ` เมื่อซื้อครบ ${minSpend} บาท` : ''}`;
      } else {
        desc = `ลด ${amount} บาท${minSpend > 0 ? ` เมื่อซื้อครบ ${minSpend} บาท` : ''}`;
      }
    }
    newMap[code] = {
      code,
      type,
      amount,
      percent,
      minSpend,
      maxDiscount,
      desc,
      startDate: p.start_date || p.startDate || '',
      endDate: p.end_date || p.endDate || ''
    };
  });

  PROMO_CODES = newMap;
  if (appliedCoupon) {
    const refreshed = PROMO_CODES[appliedCoupon.code];
    if (refreshed) appliedCoupon = refreshed;
    else rejectAppliedCoupon('โค้ดนี้ถูกปิด ลบ หรือหมดอายุแล้ว ระบบยกเลิกส่วนลดให้แล้ว');
    calculateCheckoutTotal();
  }
  renderQuickCouponChips();
}

function renderQuickCouponChips() {
  const container = document.getElementById('quickCouponChipsContainer');
  if (!container) return;
  const pickup = document.querySelector('input[name="shippingOption"]:checked')?.value === 'รับหน้าร้าน';
  const codes = Object.values(PROMO_CODES).filter(p => !pickup || p.type !== 'shipping');
  const subtotal = cart.reduce((sum, item) => sum + Number(item.price) * Number(item.qty), 0);
  if (codes.length === 0) {
    container.style.display = 'none';
    container.innerHTML = '';
    return;
  }
  container.style.display = 'flex';

  let chipsHtml = '<span style="font-size: 11.5px; color: #64748b; font-weight: 500;">แนะนำ:</span>';
  codes.forEach(p => {
    let badgeText = '';
    let bg = '#eff6ff';
    let border = '#3b82f6';
    let color = '#1d4ed8';
    const minTxt = p.minSpend > 0 ? ` เมื่อซื้อครบ ${p.minSpend.toLocaleString()} บาท <span style="color: #dc2626; font-weight: 700;">ไม่รวมค่าจัดส่ง</span>` : ' ไม่มีขั้นต่ำ';
    const maxTxt = (p.type === 'percent' && p.maxDiscount > 0) ? ` สูงสุด ${p.maxDiscount.toLocaleString()} บาท` : '';

    if (p.type === 'percent') {
      badgeText = `✨ ${p.code} (ลด ${p.percent}%${maxTxt}${minTxt})`;
      bg = '#fefce8';
      border = '#eab308';
      color = '#854d0e';
    } else if (p.type === 'shipping') {
      badgeText = `🚚 ${p.code} (ส่งฟรี${minTxt})`;
      bg = '#f0fdf4';
      border = '#10b981';
      color = '#047857';
    } else {
      badgeText = `🏷️ ${p.code} (ลด ${p.amount.toLocaleString()} บาท${minTxt})`;
    }

    const gap = Math.max(0, Number(p.minSpend || 0) - subtotal);
    chipsHtml += `<button type="button" class="coupon-chip" onclick="applyPromoChip('${p.code}')" style="background: ${bg}; border: 1px dashed ${border}; color: ${color}; font-size: 11px; padding: 4px 8px; border-radius: 6px; font-weight: 700; cursor: pointer;">${badgeText}${gap ? ` · ซื้อเพิ่มอีก ${gap.toLocaleString()} บาทเพื่อใช้โค้ด` : ''}</button>`;
  });
  container.innerHTML = chipsHtml;
}

async function applyPromoCode(inputCode) {
  const code = String(inputCode || '').trim().toUpperCase();
  const msgEl = document.getElementById('couponMessage');
  const badgeEl = document.getElementById('couponBadge');
  const container = document.getElementById('promoCodeContainer');
  const inputEl = document.getElementById('couponCodeInput');

  if (!code) {
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = '#ef4444';
      msgEl.textContent = 'กรุณากรอกโค้ดส่วนลด';
    }
    return;
  }

  if (!await syncActivePromoCodes()) {
    rejectAppliedCoupon('ยังตรวจสอบโค้ดส่วนลดไม่ได้ กรุณาลองใหม่อีกครั้ง');
    calculateCheckoutTotal();
    return;
  }
  const promo = PROMO_CODES[code];

  if (!promo) {
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = '#ef4444';
      msgEl.textContent = `❌ ไม่พบโค้ด "${code}" หรือโค้ดนี้ถูกปิด/หมดอายุแล้ว`;
    }
    if (container) container.classList.remove('applied');
    if (badgeEl) badgeEl.style.display = 'none';
    appliedCoupon = null;
    calculateCheckoutTotal();
    return;
  }

  if (promo.type === 'shipping' && document.querySelector('input[name="shippingOption"]:checked')?.value === 'รับหน้าร้าน') {
    rejectAppliedCoupon('โค้ดส่งฟรีใช้ได้เฉพาะจัดส่ง รับหน้าร้านไม่มีค่าจัดส่ง');
    calculateCheckoutTotal();
    return;
  }

  // ตรวจสอบวันเริ่มและวันสิ้นสุดโปรโมชั่น
  const today = new Date().toISOString().slice(0, 10);
  if (promo.startDate && promo.startDate.trim() !== '' && today < promo.startDate.trim()) {
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = '#ef4444';
      msgEl.textContent = `⏳ โค้ดนี้จะเริ่มใช้งานได้ในวันที่ ${promo.startDate}`;
    }
    if (container) container.classList.remove('applied');
    if (badgeEl) badgeEl.style.display = 'none';
    appliedCoupon = null;
    calculateCheckoutTotal();
    return;
  }
  if (promo.endDate && promo.endDate.trim() !== '' && today > promo.endDate.trim()) {
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = '#ef4444';
      msgEl.textContent = `🔴 โค้ดนี้หมดอายุแล้ว (สิ้นสุดเมื่อ ${promo.endDate})`;
    }
    if (container) container.classList.remove('applied');
    if (badgeEl) badgeEl.style.display = 'none';
    appliedCoupon = null;
    calculateCheckoutTotal();
    return;
  }

  // คำนวณยอดรวมสินค้าเพื่อตรวจ minSpend
  const subtotal = cart.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.qty || 1)), 0);
  if (subtotal < promo.minSpend) {
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = '#dc2626';
      msgEl.textContent = `⚠️ ยอดค่าสินค้าปัจจุบัน ${subtotal.toLocaleString()} บาท (ไม่รวมค่าจัดส่ง) — ซื้อสินค้าเพิ่มอีก ${(promo.minSpend - subtotal).toLocaleString()} บาท เพื่อใช้โค้ด ${code}`;
    }
    if (container) container.classList.remove('applied');
    if (badgeEl) badgeEl.style.display = 'none';
    appliedCoupon = null;
    calculateCheckoutTotal();
    return;
  }

  appliedCoupon = promo;
  if (inputEl) inputEl.value = code;
  if (container) container.classList.add('applied');
  if (badgeEl) {
    badgeEl.style.display = 'inline-block';
    badgeEl.textContent = `✓ ใช้โค้ด ${code} สำเร็จ!`;
  }
  if (msgEl) {
    msgEl.style.display = 'block';
    msgEl.style.color = '#15803d';
    msgEl.textContent = `🎉 ${promo.desc}`;
  }

  calculateCheckoutTotal();
}

function rejectAppliedCoupon(message) {
  appliedCoupon = null;
  document.getElementById('promoCodeContainer')?.classList.remove('applied');
  const badge = document.getElementById('couponBadge');
  if (badge) badge.style.display = 'none';
  const msg = document.getElementById('couponMessage');
  if (msg) {
    msg.style.display = 'block';
    msg.style.color = '#dc2626';
    msg.textContent = message;
  }
}

function removePromoCode() {
  appliedCoupon = null;
  const msgEl = document.getElementById('couponMessage');
  const badgeEl = document.getElementById('couponBadge');
  const container = document.getElementById('promoCodeContainer');
  const inputEl = document.getElementById('couponCodeInput');

  if (inputEl) inputEl.value = '';
  if (container) container.classList.remove('applied');
  if (badgeEl) badgeEl.style.display = 'none';
  if (msgEl) {
    msgEl.style.display = 'none';
  }
  calculateCheckoutTotal();
}

window.applyPromoChip = function (code) {
  const inputEl = document.getElementById('couponCodeInput');
  if (inputEl) inputEl.value = code;
  applyPromoCode(code);
};

// ========================================================
// 2. UPSELLING / CROSS-SELLING SYSTEM
// ========================================================
function renderUpsellSection(container) {
  if (!container || cart.length === 0 || !PRODUCTS || PRODUCTS.length === 0) return;

  const cartIds = new Set(cart.map(c => String(c.id)));
  let candidates = PRODUCTS.filter(p => {
    if (cartIds.has(String(p.id))) return false;
    if (p.status && (String(p.status).toLowerCase() === 'inactive' || p.status === 'out_of_stock')) return false;
    if (isPointRedemptionProduct(p)) return false;
    if ((Number(p.price) || 0) <= 0) return false;
    const rawStockNum = p.stock !== undefined && p.stock !== null ? Math.floor(Number(p.stock) || 0) : 1;
    if (rawStockNum < 1) return false;
    return true;
  });
  if (candidates.length === 0) return;

  // จัดลำดับโดยคัดเฉพาะ "สินค้าขายดี" (PINNED_BEST_SELLER_SKUS และสินค้าป้ายขายดี/ยอดนิยม) ขึ้นมาแนะนำก่อนเสมอ
  const bestSellerCandidates = candidates.filter(p => {
    const sku = String(p.id || '').trim();
    const tag = String(p.tag || '').toLowerCase();
    return PINNED_BEST_SELLER_RANK.has(sku) || tag.includes('ขายดี') || tag.includes('ยอดนิยม');
  });

  // เรียงตามอันดับสินค้าขายดี (50 อันดับแรกของร้าน -> ป้ายขายดี -> คะแนนความนิยม) และให้ความสำคัญกับรายการที่มีรูปสินค้าจริง
  const poolToSort = bestSellerCandidates.length >= 4 ? bestSellerCandidates : candidates;
  const sortedBestSellers = poolToSort.slice().sort((a, b) => {
    const skuA = String(a.id || '').trim();
    const skuB = String(b.id || '').trim();
    const hasImgA = a.img && String(a.img).startsWith('http') && !String(a.img).includes('placehold.co') ? 1 : 0;
    const hasImgB = b.img && String(b.img).startsWith('http') && !String(b.img).includes('placehold.co') ? 1 : 0;
    if (hasImgB !== hasImgA) return hasImgB - hasImgA;

    const rankA = PINNED_BEST_SELLER_RANK.has(skuA) ? PINNED_BEST_SELLER_RANK.get(skuA) : 9999;
    const rankB = PINNED_BEST_SELLER_RANK.has(skuB) ? PINNED_BEST_SELLER_RANK.get(skuB) : 9999;
    if (rankA !== rankB) return rankA - rankB;

    return getProductPopularityScore(b) - getProductPopularityScore(a);
  });

  // ดึงสินค้าจากประวัติการสั่งซื้อของลูกค้า (myOrdersCache) มาแสดงก่อนเป็นอันดับแรก
  const historyFreqMap = new Map();
  try {
    const cachedOrders = JSON.parse(localStorage.getItem('myOrdersCache') || '[]');
    if (Array.isArray(cachedOrders)) {
      cachedOrders.forEach(ord => {
        if (!ord || String(ord.status || '').trim() === 'ยกเลิก') return;
        const ts = new Date(ord.timestamp || 0).getTime() || 0;
        const ordItems = Array.isArray(ord.items) ? ord.items : [];
        ordItems.forEach(it => {
          const id = String(it.id || '').trim();
          if (!id || cartIds.has(id)) return;
          const prod = candidates.find(c => String(c.id).trim() === id);
          if (!prod) return;
          const prev = historyFreqMap.get(id) || { product: prod, orderCount: 0, lastTs: 0 };
          prev.orderCount += 1;
          if (ts > prev.lastTs) prev.lastTs = ts;
          historyFreqMap.set(id, prev);
        });
      });
    }
  } catch (e) {}

  const historySorted = Array.from(historyFreqMap.values())
    .sort((a, b) => (b.orderCount - a.orderCount) || (b.lastTs - a.lastTs))
    .map(x => ({ product: x.product, fromHistory: true, orderCount: x.orderCount }));

  const historyIds = new Set(historySorted.map(x => String(x.product.id).trim()));
  const bestSellerRest = sortedBestSellers
    .filter(p => !historyIds.has(String(p.id).trim()))
    .map(p => ({ product: p, fromHistory: false, orderCount: 0 }));

  const upsellEntries = [...historySorted, ...bestSellerRest].slice(0, 6);
  if (upsellEntries.length === 0) return;

  const hasHistory = historySorted.length > 0;
  const upsellHeading = hasHistory
    ? '<span>🔄</span> สินค้าที่คุณเคยสั่งซื้อ (ซื้อเพิ่มสะดวก)'
    : '<span>⭐</span> สินค้าขายดีแนะนำซื้อคู่กัน (วัตถุดิบยอดนิยม)';

  const upsellWrapper = document.createElement('div');
  upsellWrapper.className = 'cart-upsell-wrapper';
  upsellWrapper.innerHTML = `
    <div style="font-weight: 700; font-size: 13.5px; color: #1e293b; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between;">
      <span style="display: flex; align-items: center; gap: 6px;">
        ${upsellHeading}
      </span>
      <span style="font-size: 11px; color: #64748b; font-weight: 500;">เลื่อนดู · แตะเพื่อเพิ่ม</span>
    </div>
    <div class="upsell-items-scroll">
      ${upsellEntries.map(({ product: item, fromHistory, orderCount }) => {
    const unitInfo = getProductUnitInfo(item);
    const badgeHtml = fromHistory
      ? `<span style="position: absolute; top: 6px; left: 6px; background: #0284c7; color: #ffffff; font-size: 9.5px; font-weight: 700; padding: 1.5px 6px; border-radius: 99px; z-index: 2; box-shadow: 0 2px 4px rgba(2, 132, 199, 0.3);">🔄 เคยสั่ง${orderCount > 1 ? ` ${orderCount} ครั้ง` : ''}</span>`
      : `<span style="position: absolute; top: 6px; left: 6px; background: #f59e0b; color: #ffffff; font-size: 9.5px; font-weight: 700; padding: 1.5px 6px; border-radius: 99px; z-index: 2; box-shadow: 0 2px 4px rgba(245, 158, 11, 0.3);">⭐ ขายดี</span>`;
    return `
        <div class="upsell-card" style="position: relative;">
          ${badgeHtml}
          <img src="${getOptimizedImageUrl(item.img)}" alt="${item.name}" class="upsell-img" onerror="window.handleProductImgError(this, '${item.id}', 'https://placehold.co/200x200/f3f0ec/a88b62?text=Item');" />
          <div class="upsell-title" title="${item.name}">${item.name}</div>
          <div class="upsell-price">${(Number(item.price) || 0).toLocaleString()} บาท <span style="font-size: 10.5px; color: #64748b; font-weight: 500;">/ ${unitInfo.unit}</span></div>
          <button type="button" class="btn-upsell-add" onclick="addUpsellToCart('${item.id}')">
            <span>+</span> เพิ่ม
          </button>
        </div>
      `;
  }).join('')}
    </div>
  `;
  container.appendChild(upsellWrapper);
}

window.addUpsellToCart = function (productId) {
  const product = PRODUCTS.find(p => String(p.id) === String(productId));
  if (!product) return;
  addToCart(product, 1);
  renderCartItems();
};

// ========================================================
// 3. VISUAL ORDER TIMELINE STEPPER
// ========================================================
function normalizeCustomerOrderStatus(rawStatus) {
  const s = String(rawStatus || '').trim();
  if (s === 'รอตรวจสอบ' || s === 'กำลังตรวจสอบออเดอร์' || s === 'รอตรวจของ') return 'รอพนักงานยืนยันสินค้า';
  if (s === 'รอการยืนยัน' || s === 'รอลูกค้ายืนยัน') return 'รอลูกค้ายืนยัน';
  if (s === 'รอชำระเงิน' || s === 'รอชำระ') return 'รอชำระเงิน (Admin ส่ง QR)';
  if (s === 'ชำระเงิน' || s === 'รอตรวจสลิป' || s === 'รอตรวจเงิน') return 'รอตรวจสอบยอดโอน';
  if (s === 'ชำระแล้ว' || s === 'กำลังจัดเตรียมสินค้า' || s === 'เตรียมออเดอร์' || s === 'จัดเตรียมสินค้าพร้อมส่ง' || s === 'ต้องส่งรอบถัดไป') return 'กำลังจัดเตรียมสินค้า (รอส่งรอบถัดไป)';
  if (s === 'กำลังจัดส่ง' || s === 'จัดส่งแล้ว') return 'กำลังจัดส่ง';
  if (s === 'จัดส่งสำเร็จ' || s === 'ยืนยันแล้ว') return 'จัดส่งสำเร็จ';
  if (s === 'ยกเลิก') return 'ยกเลิก';
  return s || 'รอพนักงานยืนยันสินค้า';
}

function renderOrderTimeline(status) {
  const normStatus = String(status || '').trim();
  let currentStep = 2; // 1 = สั่งซื้อแล้ว, 2 = รอตรวจของ, 3 = ชำระเงิน/จัดเตรียม, 4 = กำลังจัดส่ง, 5 = ส่งสำเร็จ
  let isCancelled = false;

  if (normStatus === 'ยกเลิก') {
    isCancelled = true;
  } else if (normStatus === 'จัดส่งสำเร็จ' || normStatus === 'ยืนยันแล้ว') {
    currentStep = 5;
  } else if (normStatus === 'กำลังจัดส่ง' || normStatus === 'จัดส่งแล้ว') {
    currentStep = 4;
  } else if (
    normStatus === 'กำลังจัดเตรียมสินค้า' ||
    normStatus === 'ต้องส่งรอบถัดไป' ||
    normStatus === 'ชำระแล้ว' ||
    normStatus === 'ชำระเงิน' ||
    normStatus === 'รอตรวจสลิป' ||
    normStatus === 'รอตรวจเงิน' ||
    normStatus === 'รอชำระเงิน' ||
    normStatus === 'รอชำระ' ||
    normStatus === 'รอการยืนยัน' ||
    normStatus === 'รอลูกค้ายืนยัน'
  ) {
    currentStep = 3;
  } else {
    currentStep = 2;
  }

  if (isCancelled) {
    return `
      <div class="order-timeline-stepper" style="background: #fef2f2; border-color: #fecaca; margin-top: 12px;">
        <div style="display: flex; align-items: center; justify-content: center; gap: 8px; color: #dc2626; font-weight: 700; font-size: 13px;">
          <span>❌</span> คำสั่งซื้อนี้ถูกยกเลิกแล้ว
        </div>
      </div>
    `;
  }

  let step3Desc = 'แอดมินแจ้งยอดโอน/QR Code หรือทางร้านกำลังจัดเตรียมและแพ็คสินค้าลงกล่อง';
  if (normStatus === 'รอการยืนยัน' || normStatus === 'รอลูกค้ายืนยัน') {
    step3Desc = 'มีการปรับรายการสินค้า กรุณาตรวจสอบยอดโอนและกดยืนยันออเดอร์';
  } else if (normStatus === 'รอชำระเงิน' || normStatus === 'รอชำระ') {
    step3Desc = 'แอดมินส่ง QR Code แจ้งยอดแล้ว กรุณาโอนชำระเงินและแนบสลิป';
  } else if (normStatus === 'ชำระเงิน' || normStatus === 'รอตรวจสลิป' || normStatus === 'รอตรวจเงิน') {
    step3Desc = 'ได้รับสลิปโอนเงินแล้ว รอแอดมินตรวจสอบยอดเงินและแพ็คสินค้า';
  } else if (normStatus === 'กำลังจัดเตรียมสินค้า' || normStatus === 'ต้องส่งรอบถัดไป' || normStatus === 'ชำระแล้ว') {
    step3Desc = 'ทางร้านกำลังจัดเตรียมและแพ็คสินค้าของคุณลงกล่องเพื่อส่งในรอบถัดไป';
  }

  const steps = [
    { num: 1, label: 'สั่งซื้อ', icon: '🛒', desc: 'ส่งคำสั่งซื้อเข้าระบบเรียบร้อยแล้ว' },
    { num: 2, label: 'รอตรวจของ', icon: '⏳', desc: 'รอพนักงานยืนยันสินค้าและเช็คสต็อกหน้าร้าน' },
    { num: 3, label: 'ส่ง QR / เตรียมของ', icon: '💳', desc: step3Desc },
    { num: 4, label: 'กำลังจัดส่ง', icon: '🚚', desc: 'พนักงานกำลังนำสินค้าจัดส่งไปยังที่อยู่ของคุณ' },
    { num: 5, label: 'ส่งสำเร็จ', icon: '✅', desc: 'จัดส่งสินค้าถึงมือคุณเรียบร้อยแล้ว ขอบคุณที่อุดหนุนร้านเกื้อกูลกันครับ' }
  ];

  const progressPercent = Math.round(((currentStep - 1) / (steps.length - 1)) * 100);
  const activeDesc = steps[currentStep - 1].desc;

  return `
    <div class="order-timeline-stepper">
      <div class="timeline-track">
        <div class="timeline-track-base"></div>
        <div class="timeline-track-progress" style="width: calc(${progressPercent}% - 24px);"></div>
        ${steps.map(s => {
    let stateClass = '';
    if (s.num < currentStep) stateClass = 'completed';
    else if (s.num === currentStep) stateClass = 'active';
    return `
            <div class="timeline-step ${stateClass}">
              <div class="step-dot">
                ${s.num < currentStep ? '✓' : s.icon}
              </div>
              <span class="step-label" style="font-size: 10.5px;">${s.label}</span>
            </div>
          `;
  }).join('')}
      </div>
      <div class="timeline-desc-box">
        💡 <strong>สถานะล่าสุด:</strong> ${activeDesc}
      </div>
    </div>
  `;
}

// Helper สำหรับปรับแต่ง URL รูปภาพเพื่อประสิทธิภาพสูงสุด (แปลงเป็น WebP และย่อขนาดหากมี CDN รองรับ)
function getOptimizedImageUrl(url) {
  if (!url || typeof url !== 'string' || !url.trim().startsWith('http')) {
    return 'https://placehold.co/600x600/f3f0ec/a88b62?text=No+Image';
  }

  let optimizedUrl = url.trim();

  // ดักจับรูปเก่า / รูปเทป B.K. ที่เคยติดค้างในระบบ (1779018898541-98193691087.jpg) ไม่ให้แสดงผลเด็ดขาด
  if (optimizedUrl.includes('1779018898541-98193691087.jpg')) {
    return 'https://placehold.co/600x600/f3f0ec/a88b62?text=No+Image';
  }

  // แปลง Google Drive link ให้เป็น Direct Image Link เพื่อให้โหลดได้และเร็วขึ้น
  if (optimizedUrl.includes('drive.google.com') || optimizedUrl.includes('docs.google.com')) {
    let driveId = '';
    const match1 = optimizedUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const match2 = optimizedUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);

    if (match1) {
      driveId = match1[1];
    } else if (match2) {
      driveId = match2[1];
    }

    if (driveId) {
      optimizedUrl = `https://lh3.googleusercontent.com/d/${driveId}`;
    }
  }

  // ปิดการใช้ Image CDN (wsrv.nl) ชั่วคราว
  // เนื่องจากถ้ารูปเป็นลิงก์ API หรือระบบอื่นๆ CDN มักจะเข้าถึงไม่ได้ทำให้รูปไม่โหลด
  // ปล่อยให้โหลดจากลิงก์ต้นฉบับโดยตรงจะชัวร์ที่สุดครับ
  /*
  if (!optimizedUrl.includes('wsrv.nl') && !optimizedUrl.includes('placehold.co') && !optimizedUrl.includes('googleusercontent.com')) {
    optimizedUrl = `https://wsrv.nl/?url=${encodeURIComponent(optimizedUrl)}&w=400&output=webp`;
  }
  */

  return optimizedUrl;
}

// ระบบสลับรูปภาพสำรองจาก POSPOS อัตโนมัติ เมื่อรูปบน Cloudflare Worker โหลดไม่สำเร็จ (เช่น โควตาเต็ม)
let _posposFallbackDataPromise = null;
function loadPosposFallbackDataOnce() {
  if (!_posposFallbackDataPromise) {
    _posposFallbackDataPromise = fetch('pospos-image-fallbacks.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return _posposFallbackDataPromise;
}

window.handleProductImgError = function (imgEl, productId, placeholderUrl) {
  const fallbackPlaceholder = placeholderUrl || 'https://placehold.co/600x600/f3f0ec/a88b62?text=No+Image';
  if (!imgEl) return;
  if (imgEl.dataset.posposFallbackTried === '1') {
    imgEl.onerror = null;
    imgEl.src = fallbackPlaceholder;
    return;
  }
  imgEl.dataset.posposFallbackTried = '1';
  const cleanId = String(productId || '').trim();
  if (!cleanId) {
    imgEl.onerror = null;
    imgEl.src = fallbackPlaceholder;
    return;
  }
  loadPosposFallbackDataOnce().then(data => {
    const raw = data && data.map ? data.map[cleanId] : null;
    if (raw) {
      const fullUrl = raw.startsWith('http') ? raw : (data.prefix || '') + raw;
      imgEl.src = fullUrl;
    } else {
      imgEl.onerror = null;
      imgEl.src = fallbackPlaceholder;
    }
  });
};

// Mock Product Data for Fallback
function getMockProducts() {
  return [
    {
      id: 1,
      name: 'Iced Caramel Macchiato',
      category: 'coffee',
      price: 120,
      desc: 'เอสเพรสโซ่รสเข้มข้นผสมกับนมสดและไซรัปวานิลลา ราดด้วยซอสคาราเมลหอมหวานสูตรพิเศษ เสิร์ฟพร้อมน้ำแข็งเย็นชื่นใจ เหมาะสำหรับผู้ที่ชอบรสชาติหอมหวานมันกลมกล่อม',
      img: 'https://images.unsplash.com/photo-1572442388796-11668a67e53d?auto=format&fit=crop&q=80&w=600',
      tag: 'ยอดนิยม'
    },
    {
      id: 2,
      name: 'Premium Hot Matcha Latte',
      category: 'tea',
      price: 95,
      desc: 'มัทฉะแท้นำเข้าจากเมืองอูจิ ประเทศญี่ปุ่น ชงอย่างพิถีพิถันผสมผสานกับนมสดแท้ 100% สตรีมจนร้อนได้ที่ ตกแต่งด้วยลาเต้อาร์ตที่งดงาม ให้กลิ่นอายความหอมแบบมัทฉะแท้ๆ ในทุกอึก',
      img: 'https://images.unsplash.com/photo-1536256263959-770b48d82b0a?auto=format&fit=crop&q=80&w=600',
      tag: 'แนะนำ'
    },
    {
      id: 3,
      name: 'Signature Almond Croissant',
      category: 'bakery',
      price: 110,
      desc: 'ครัวซองต์เนยสดฝรั่งเศส นำไปอบซ้ำแบบ Double-baked สอดไส้ด้วยครีมอัลมอนด์ฟรานจิเพนรสเข้มข้น โรยด้วยแผ่นอัลมอนด์อบกรอบและน้ำตาลไอซิ่ง กรอบนอกนุ่มใน หอมมันอร่อย',
      img: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&q=80&w=600',
      tag: 'อบสดใหม่'
    },
    {
      id: 4,
      name: 'Cold Brew Citrus Coffee',
      category: 'coffee',
      price: 105,
      desc: 'กาแฟสกัดเย็นแบบพรีเมียมบ่มนานกว่า 18 ชั่วโมง เพื่อดึงรสชาติความหวานตามธรรมชาติของเมล็ดกาแฟ ผสมผสานอย่างลงตัวกับน้ำส้มยูสุคั้นสด ให้ความสดชื่นตื่นตัวในยามบ่าย',
      img: 'https://images.unsplash.com/photo-1517701604599-bb29b565090c?auto=format&fit=crop&q=80&w=600',
      tag: 'สดชื่น'
    },
    {
      id: 5,
      name: 'Dirty Coffee',
      category: 'coffee',
      price: 115,
      desc: 'นมสดเย็นจัดสูตรลับเฉพาะของทางร้าน เสิร์ฟแยกชั้นราดทับด้วยช็อตเอสเพรสโซ่ Ristretto ที่เข้มข้น ดื่มด่ำรสสัมผัสที่แตกต่างระหว่างความร้อนและความเย็นในแก้วเดียว',
      img: 'https://images.unsplash.com/photo-1541167760496-1628856ab772?auto=format&fit=crop&q=80&w=600',
      tag: 'ขวัญใจคอกาแฟ'
    },
    {
      id: 6,
      name: 'Premium Earl Grey Tea',
      category: 'tea',
      price: 85,
      desc: 'ชาเอิร์ลเกรย์เกรดพรีเมียม แช่ในน้ำร้อนอุณหภูมิที่พอดีเพื่อให้กลิ่นส้มมะกรูดอันเป็นเอกลักษณ์ฟุ้งกระจายอย่างนุ่มนวล เสิร์ฟในรูปแบบกาน้ำชาแก้วหรูหรา',
      img: 'https://images.unsplash.com/photo-1597481499750-3e6b22637e12?auto=format&fit=crop&q=80&w=600',
      tag: 'ออร์แกนิก'
    }
  ];
}

// App State
// กำหนดเบอร์ PromptPay สำหรับสร้าง QR Code สแกนจ่าย (กรุณาเปลี่ยนเป็นเบอร์ร้านค้าจริง)
const SHOP_PROMPTPAY_ID = '0957579454';

let currentParentCategory = 'all';
let currentSubCategory = 'all';
let inStockOnly = localStorage.getItem('filter_in_stock_only') === '1';
function isProductInStock(p) {
  if (!p) return false;
  const st = String(p.status || '').toLowerCase();
  if (st === 'inactive' || st === 'out_of_stock') return false;
  if (p.stock === undefined || p.stock === null || p.stock === '') return true;
  return Math.floor(Number(p.stock) || 0) >= 1;
}
function productStockLimit(product) {
  if (!product || !isProductInStock(product)) return 0;
  if (product.stock === undefined || product.stock === null || product.stock === '') return Infinity;
  return Math.max(0, Math.floor(Number(product.stock) || 0));
}
let searchQuery = '';
function normalizeProductSearch(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
}
function matchesProductSearch(product, query) {
  const q = normalizeProductSearch(query);
  if (!q) return true;
  const groups = [
    ['ไอซิ่ง', 'น้ำตาลป่น', 'icing sugar', 'powdered sugar'],
    ['แป้งอเนกประสงค์', 'แป้งสาลีอเนกประสงค์', 'all purpose flour'],
    ['นมข้นหวาน', 'sweetened condensed milk'],
    ['ผงโกโก้', 'โกโก้ผง', 'cocoa powder'],
    ['เบกกิ้งโซดา', 'เบคกิ้งโซดา', 'baking soda'],
    ['วิปปิ้งครีม', 'วิปครีม', 'whipping cream']
  ];
  const terms = new Set([q]);
  groups.forEach(group => {
    const normalized = group.map(normalizeProductSearch);
    if (normalized.includes(q)) normalized.forEach(term => terms.add(term));
  });
  const fields = [product.id, product.name, product.desc, product.category, product.sku, product.SKU,
    product.code, product.product_code, product.barcode, product.aliases, product.synonyms, product.keywords];
  return fields.flat().some(value => [...terms].some(term => normalizeProductSearch(value).includes(term)));
}
let currentSort = 'popular';
let activeProduct = null;
let visibleLimit = 20; // จำกัดจำนวนการแสดงผลในครั้งแรกเพื่อความรวดเร็ว (Pagination)
let cart = [];
let checkoutSubmitting = false;
let resumeCheckoutAfterShopping = false;
let favoriteOrderIds = JSON.parse(localStorage.getItem('favoriteOrderIds') || '[]');
let currentOrderTab = 'all';
let currentMemberInfo = { displayName: '', phone: '' };

// โหลดข้อมูลสมาชิกจาก Cache ทันทีตั้งแต่ตอนเริ่มแอป (ก่อน LIFF init เสร็จ)
// ทำให้เบอร์โทรและชื่อปรากฏในฟอร์มได้ทันทีตั้งแต่ครั้งที่ 2 ที่ใช้งาน
try {
  const _cached = localStorage.getItem('member_info_cache');
  if (_cached) {
    const _info = JSON.parse(_cached);
    if (_info && _info.phone) {
      currentMemberInfo = { displayName: _info.displayName || '', phone: _info.phone || '' };
    }
  }
} catch (e) { }

// Elements
const productsGrid = document.getElementById('productsGrid');
const searchInput = document.getElementById('searchInput');
const sortSelect = document.getElementById('sortSelect');
if (sortSelect) {
  sortSelect.addEventListener('change', (e) => {
    currentSort = e.target.value;
    renderProducts();
  });
}
const modal = document.getElementById('productModal');
const modalContent = document.getElementById('modalContentBody');
const btnBack = document.getElementById('btnBack');
const lightbox = document.getElementById('imageLightbox');
const lightboxImg = document.getElementById('lightboxImage');
const lightboxCaption = document.getElementById('lightboxCaption');
const btnCloseLightbox = document.getElementById('btnCloseLightbox');

// Elements (Cart & Checkout)
const btnCart = document.getElementById('btnCart');
const cartBadge = document.getElementById('cartBadge');
const cartModal = document.getElementById('cartModal');
const btnCloseCartModal = document.getElementById('btnCloseCartModal');
const btnContinueShopping = document.getElementById('btnContinueShopping');
const btnGoToCheckout = document.getElementById('btnGoToCheckout');
const checkoutModal = document.getElementById('checkoutModal');
const btnCloseCheckoutModal = document.getElementById('btnCloseCheckoutModal');
const btnGetLocation = document.getElementById('btnGetLocation');
const btnSubmitOrder = document.getElementById('btnSubmitOrder');

// Initialize LIFF
async function initLiff() {
  try {
    if (typeof liff === 'undefined') {
      console.warn('LIFF SDK not available on window');
      return;
    }
    // ถ้า LIFF ได้รับการ init เรียบร้อยแล้ว (เช่น จาก index.js ในโหมด SPA) ไม่ต้อง init ซ้ำ
    if (!liff.id) {
      await liff.init({ liffId: '2010951634-lg8G4wUA' });
    }
    console.log('LIFF Initialized in catalog page');
    if (liff.isLoggedIn()) {
      try {
        const profile = await liff.getProfile();
        if (profile && profile.displayName) {
          currentMemberInfo.displayName = profile.displayName;
        }
        if (profile && profile.userId) {
          await fetchMemberInfo(profile.userId);
        }
      } catch (profileError) {
        console.error('Error fetching LINE profile on init:', profileError);
      }
    }
  } catch (error) {
    console.warn('LIFF initialization handled gracefully:', error);
  }
}

// Helper: ตรวจสอบว่าสินค้าเป็นรายการแลกแต้มหรือไม่ (ไม่นำมาปนกับสินค้าขายปกติ)
function isPointRedemptionProduct(product) {
  if (!product) return false;
  const name = String(product.name || '').toLowerCase();
  const cat = String(product.category || '').toLowerCase();
  const price = Number(product.price) || 0;
  return price >= 50000 || name.includes('แลกแต้ม') || name.includes('สะสมแต้ม') || name.includes('แลกของรางวัล') || cat.includes('แลกแต้ม');
}

// รายการรหัสสินค้าขายดี / สินค้าแนะนำ 50 อันดับแรก (เรียงตามลำดับที่ร้านกำหนด)
const PINNED_BEST_SELLER_SKUS = [
  '8850124070999',
  '8859693600415',
  'A000019',
  '8858705601679',
  'C00153',
  '8854570000227',
  '8858658005012',
  '8854729550542',
  '8859693700023',
  '8857045000081',
  '8854729550344',
  '8859693710022',
  '8859760877993',
  '1885015400386',
  'A000018',
  '8859709201032',
  '8850448002348',
  '8854729500028',
  '8850310001226',
  '8858667402185',
  '8850298110002',
  '8850448004717',
  '8850720616003',
  '8853820000123',
  '3020332466',
  '8850206212040',
  '8850100101013',
  '8850206015030',
  '8850091210114',
  '8853991001240',
  '8851683000380',
  '8850188804547',
  '8855790000011',
  '8850256100106',
  '8858877505010',
  'A000020',
  '8858667402239',
  '8850987128301',
  '8858718765504',
  '8850016880699',
  '8850496153221',
  '8859760877191',
  '8850423000093',
  'PD66000225',
  '8858705614785',
  '8858667401461',
  '8859706700026',
  '8850987101021',
  '8850496159827',
  '8850310000724'
];
const PINNED_BEST_SELLER_RANK = new Map(
  PINNED_BEST_SELLER_SKUS.map((sku, idx) => [String(sku).trim(), idx])
);

// Helper: คำนวณคะแนนความนิยม / สินค้าขายดี & วัตถุดิบหลัก เพื่อให้แสดงผลก่อนสินค้าเบ็ดเตล็ดราคาถูก
function getProductPopularityScore(product) {
  if (!product) return 0;
  let score = 0;
  const sku = String(product.id || '').trim();
  const name = String(product.name || '').toLowerCase();
  const cat = String(product._parsedParent || product.category || '').toLowerCase();
  const tag = String(product.tag || '').toLowerCase();
  const price = Number(product.price) || 0;
  const rawStock = product.stock !== undefined && product.stock !== null ? Math.floor(Number(product.stock) || 0) : 1;
  const isOut = rawStock < 1 || product.status === 'out_of_stock';

  // สินค้าพร้อมขายต้องขึ้นก่อนสินค้าหมดเสมอ
  if (!isOut) score += 100000;

  // ลำดับที่ 1: สินค้าขายดี / สินค้าแนะนำ 50 รายการที่ร้านกำหนด ให้ขึ้นนำเป็นชุดแรกสุดตามลำดับในลิสต์
  if (PINNED_BEST_SELLER_RANK.has(sku)) {
    const rankIdx = PINNED_BEST_SELLER_RANK.get(sku);
    score += 50000 - (rankIdx * 100);
  }

  // ลำดับที่ 2: สินค้าที่ลูกค้าเคยสั่งซื้อในประวัติออเดอร์
  try {
    const myOrdersRaw = localStorage.getItem('myOrdersCache');
    if (myOrdersRaw && myOrdersRaw.includes(product.name)) {
      score += 500;
    }
  } catch (e) { }

  // สินค้าที่มีป้ายแนะนำ / ขายดี / ยอดนิยม
  if (tag.includes('ขายดี') || tag.includes('ยอดนิยม') || tag.includes('แนะนำ')) {
    score += 300;
  }

  // ให้ความสำคัญกับหมวดวัตถุดิบเบเกอรี่ วัตถุดิบทำเครื่องดื่ม และเครื่องปรุงอาหาร เป็นอันดับแรก (ไม่ให้พลาสเตอร์/ของเบ็ดเตล็ด 1-5 บาทขึ้นก่อน)
  if (cat.includes('เบเกอ') || cat.includes('วัตถุดิบทำเครื่องดื่ม')) {
    score += 220;
  } else if (cat.includes('วัตถุดิบอาหาร') || cat.includes('เครื่องปรุง') || cat.includes('ข้าวสาร') || cat.includes('ธัญพืช')) {
    score += 180;
  } else if (cat.includes('ถุง') || cat.includes('บรรจุภัณฑ์')) {
    score += 140;
  } else if (cat.includes('เครื่องดื่มสำเร็จรูป') || cat.includes('เครื่องดื่ม')) {
    score += 110;
  }

  // คำสำคัญของวัตถุดิบหลักที่ลูกค้าซื้อประจำ
  if (/นมข้น|นมสด|เนย|แป้ง|น้ำตาล|ช็อกโกแลต|โกโก้|ชาเขียว|ชาไทย|ครีมเทียม|วิปปิ้ง|ไซรัป|น้ำเชื่อม|หลอดบีบ|ถุงร้อน|แก้ว/.test(name)) {
    score += 120;
  }

  // ลดลำดับสินค้าเบ็ดเตล็ด/ยาทั่วไป เช่น พลาสเตอร์ สำลี ยาหม่อง ไม่ให้แย่งพื้นที่แถวแรกในหน้าทั้งหมด
  if (/พลาสเตอร์|เทนโซพล๊าส|เทนโซพลาส|สำลี|ธูป|เทียน|ถ่านไฟฉาย|ลูกเหม็น/.test(name)) {
    score -= 250;
  }

  // สินค้าราคามาตรฐาน (20 - 500 บาท) ให้คะแนนเสริมเล็กน้อยเพื่อให้ไม่ไปกองที่สินค้าราคา 1-5 บาท
  if (price >= 20 && price <= 600) {
    score += 40;
  }

  // ถ้ามีรูปภาพสินค้าจริง ให้แสดงก่อนสินค้าที่ไม่มีรูป
  if (product.img && String(product.img).startsWith('http') && !String(product.img).includes('placehold.co')) {
    score += 50;
  }

  return score;
}

// ========================================================
// 2.5 FREQUENT PURCHASES / QUICK REORDER BAR ("สินค้าที่คุณซื้อประจำ")
// ========================================================
// Helper: ดึงหน่วยสินค้า (เช่น ใบ, แพ็ค, ลัง, หิ้ว, มัด, ขวด, หลอด, ชิ้น) จากชื่อสินค้าโดยอัตโนมัติ
function getProductUnitInfo(productOrName) {
  const rawName = typeof productOrName === 'object' ? (productOrName?.name || '') : String(productOrName || '');
  const str = rawName.trim();
  if (!str) return { unit: 'ชิ้น', badge: 'ชิ้น' };

  const parenMatch = str.match(/\(\s*(ลัง|แพ็ค|แพค|หิ้ว|มัด|กระสอบ|ถาด|แผง|กล่อง|แถว|โหล|ถุง|ลูก)\s*([0-9xX\*]*)\s*\)/i);
  const multMatch = str.match(/\b1[xX\*](\d+)\b/);
  const innerMatch = str.match(/(?<!เบอร์\s*)(?<!รุ่น\s*)(\d+)\s*(ใบ|ชุด|เส้น|ชิ้น|ซอง|คัน|ก้าน|ม้วน|แผ่น|ดวง|หลอด|ก้อน|ขวด|กระป๋อง|กระปุก|กล่อง|ถ้วย|ถุง|เล่ม|คู่|อัน|ด้าม|ลูก|เม็ด|ฟอง)(?!\s*ละ)/);

  if (parenMatch) {
    const u = parenMatch[1] === 'แพค' ? 'แพ็ค' : parenMatch[1];
    const q = parenMatch[2] ? ' ' + parenMatch[2] : '';
    const innerTxt = innerMatch ? ' (' + innerMatch[1] + ' ' + innerMatch[2] + ')' : '';
    return { unit: u, badge: u + q + innerTxt };
  }

  const perUnitMatch = str.match(/(ฟอง|ใบ|ชิ้น|อัน|ซอง|ขวด|ก้อน|แผ่น|ม้วน|แพ็ค|แพค|ถุง|กล่อง|ลูก|เส้น|หลอด|กระปุก|กระป๋อง|แกลลอน)ละ/);
  if (perUnitMatch) {
    const u = perUnitMatch[1] === 'แพค' ? 'แพ็ค' : perUnitMatch[1];
    return { unit: u, badge: u };
  }

  if (innerMatch) {
    return { unit: innerMatch[2], badge: innerMatch[1] + ' ' + innerMatch[2] };
  }

  const weightOrVolMatch = str.match(/(\d+(?:[\.,]\d+)?\s*(?:กรัม|ก\.|กก\.|กิโลกรัม|มล\.|มิลลิลิตร|ลิตร|ออนซ์|oz|ml|g|kg|L))/i);
  const weightBadgeSuffix = weightOrVolMatch ? ` (${weightOrVolMatch[1].trim()})` : '';

  if (/ไข่ไก่|ไข่เป็ด|ไข่เยี่ยวม้า|ไข่เค็ม/.test(str)) return { unit: 'ฟอง', badge: 'ฟอง' };
  if (/หลอดบีบ|แบบหลอด|^หลอด/.test(str)) return { unit: 'หลอด', badge: 'หลอด' + weightBadgeSuffix };
  if (/หลอด/.test(str) && !/หอยหลอด|หลอดไฟ/.test(str)) return { unit: 'แพ็ค', badge: 'แพ็ค (หลอด)' };
  if (/แกลลอน|แกลอน/.test(str)) return { unit: 'แกลลอน', badge: 'แกลลอน' + weightBadgeSuffix };
  if (/กระปุก/.test(str)) return { unit: 'กระปุก', badge: 'กระปุก' + weightBadgeSuffix };
  if (/กระป๋อง|หมีแคน/.test(str)) return { unit: 'กระป๋อง', badge: 'กระป๋อง' + weightBadgeSuffix };
  if (/ขวด|กลม|แบน/.test(str)) return { unit: 'ขวด', badge: 'ขวด' + weightBadgeSuffix };
  if (/กล่อง|ยูเอชที|UHT/i.test(str)) return { unit: 'กล่อง', badge: 'กล่อง' + weightBadgeSuffix };
  if (/ถ้วย/.test(str)) return { unit: 'ถ้วย', badge: 'ถ้วย' + weightBadgeSuffix };
  if (/ถาด/.test(str)) return { unit: 'ถาด', badge: 'ถาด' + weightBadgeSuffix };
  if (/กระสอบ/.test(str)) return { unit: 'กระสอบ', badge: 'กระสอบ' + weightBadgeSuffix };
  if (/ลัง/.test(str)) return { unit: 'ลัง', badge: 'ลัง' };
  if (/แพ็ค|แพค/.test(str)) return { unit: 'แพ็ค', badge: 'แพ็ค' };
  if (/หิ้ว/.test(str) && !/ถุงหิ้ว/.test(str)) return { unit: 'หิ้ว', badge: 'หิ้ว' };
  if (/มัด/.test(str)) return { unit: 'มัด', badge: 'มัด' };
  if (/แผง/.test(str)) return { unit: 'แผง', badge: 'แผง' };
  if (/ซอง/.test(str)) return { unit: 'ซอง', badge: 'ซอง' + weightBadgeSuffix };
  if (/ม้วน/.test(str)) return { unit: 'ม้วน', badge: 'ม้วน' };
  if (/แผ่น/.test(str)) return { unit: 'แผ่น', badge: 'แผ่น' };
  if (/ก้อน/.test(str)) return { unit: 'ก้อน', badge: 'ก้อน' + weightBadgeSuffix };
  if (/เล่ม|สมุด/.test(str)) return { unit: 'เล่ม', badge: 'เล่ม' };
  if (/ด้าม/.test(str)) return { unit: 'ด้าม', badge: 'ด้าม' };
  if (/ถุง/.test(str)) return { unit: 'ถุง', badge: 'ถุง' + weightBadgeSuffix };
  if (/ใบ/.test(str) && !/ชาใบ|ใบชา|ใบเตย|ใบหยก|เรือใบ|ใบไม้/.test(str)) return { unit: 'ใบ', badge: 'ใบ' };

  if (weightOrVolMatch) {
    if (/มล\.|มิลลิลิตร|ลิตร|ml|L/i.test(weightOrVolMatch[1])) {
      return { unit: 'ขวด', badge: 'ขวด' + weightBadgeSuffix };
    }
    return { unit: 'ถุง', badge: 'ถุง' + weightBadgeSuffix };
  }

  if (multMatch) {
    return { unit: 'แพ็ค', badge: `แพ็ค (1×${multMatch[1]})` };
  }

  return { unit: 'ชิ้น', badge: 'ชิ้น' };
}
window.getProductUnitInfo = getProductUnitInfo;

let _hasSyncedMyOrdersBackground = false;

async function syncCustomerOrdersInBackground() {
  if (_hasSyncedMyOrdersBackground) return;
  _hasSyncedMyOrdersBackground = true;

  let userId = '';
  try {
    if (typeof liff !== 'undefined' && liff.isLoggedIn()) {
      const profile = await liff.getProfile();
      if (profile && profile.userId) userId = profile.userId;
    }
  } catch (e) { }

  if (!userId) {
    try {
      const cachedMem = JSON.parse(localStorage.getItem('member_info_cache') || '{}');
      if (cachedMem && cachedMem.userId) userId = cachedMem.userId;
    } catch (e) { }
  }
  if (!userId) {
    userId = localStorage.getItem('line_user_id') || '';
  }
  if (!userId || userId === 'web-test-user' || userId === 'guest') return;

  try {
    const res = await fetch(`${GOOGLE_SCRIPT_URL}?action=getMyOrders&userId=${encodeURIComponent(userId)}&_t=${Date.now()}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.status === 'success' && Array.isArray(data.orders)) {
        if (data.orders.length > 0 || !localStorage.getItem('myOrdersCache')) {
          localStorage.setItem('myOrdersCache', JSON.stringify(data.orders));
        }
        renderFrequentPurchasesBar();
      }
    }
  } catch (e) { }
}

function renderFrequentPurchasesBar() {
  let sectionEl = document.getElementById('frequentPurchasesSection');
  let scrollEl = document.getElementById('frequentPurchasesScroll');

  // ถ้ายังไม่มี DOM element (เช่น กรณีแคช HTML เก่า) ให้สร้างแทรกเหนือ productsGrid อัตโนมัติ
  if (!sectionEl && productsGrid && productsGrid.parentNode) {
    sectionEl = document.createElement('section');
    sectionEl.id = 'frequentPurchasesSection';
    sectionEl.className = 'frequent-purchases-section';
    sectionEl.style.display = 'none';
    sectionEl.innerHTML = `
      <div class="frequent-purchases-header">
        <div class="frequent-purchases-title">
          <span>🔄</span>
          <span>สินค้าที่คุณซื้อประจำ (กด + ซื้อซ้ำทันที)</span>
        </div>
        <button type="button" class="btn-frequent-view-orders" onclick="if(typeof openOrdersModal==='function') openOrdersModal();">
          ดูบิลเก่าทั้งหมด ›
        </button>
      </div>
      <div id="frequentPurchasesScroll" class="frequent-purchases-scroll"></div>
    `;
    productsGrid.parentNode.insertBefore(sectionEl, productsGrid);
    scrollEl = document.getElementById('frequentPurchasesScroll');
  }
  if (!sectionEl || !scrollEl) return;

  // ซ่อนแถบนี้เมื่อลูกค้ากำลังพิมพ์ค้นหาสินค้าหรือเลือกหมวดหมู่เฉพาะ เพื่อไม่ให้เกะกะผลการค้นหา
  if ((searchQuery && searchQuery.trim() !== '') || currentParentCategory !== 'all' || !PRODUCTS || PRODUCTS.length === 0) {
    sectionEl.style.display = 'none';
    return;
  }

  let orders = [];
  try {
    const raw = localStorage.getItem('myOrdersCache');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) orders = parsed;
    }
  } catch (e) { }

  if (orders.length === 0) {
    sectionEl.style.display = 'none';
    return;
  }

  // นับความถี่และปริมาณของสินค้าที่ลูกค้าเคยสั่งซื้อ (ไม่รวมออเดอร์ที่ยกเลิก และไม่รวมสินค้าแลกแต้ม/ราคา 0 บาท)
  const freqMap = new Map();
  orders.forEach((ord) => {
    if (!ord || ord.status === 'ยกเลิก') return;
    const ts = ord.timestamp ? new Date(ord.timestamp).getTime() : 0;
    const items = Array.isArray(ord.items) ? ord.items : [];
    items.forEach((it) => {
      const rawId = String(it.id || '').trim();
      const rawName = String(it.name || '').trim();
      if (!rawId && !rawName) return;

      const matchedProd = PRODUCTS.find(p =>
        (rawId && String(p.id).trim() === rawId) ||
        (rawName && String(p.name).trim() === rawName)
      );
      if (!matchedProd) return;
      if (matchedProd.status && (String(matchedProd.status).toLowerCase() === 'inactive' || matchedProd.status === 'out_of_stock')) return;
      if (isPointRedemptionProduct(matchedProd)) return;
      if ((Number(matchedProd.price) || 0) <= 0) return;
      const stockNum = matchedProd.stock !== undefined && matchedProd.stock !== null ? Math.floor(Number(matchedProd.stock) || 0) : 1;
      if (stockNum < 1) return;

      const key = String(matchedProd.id);
      if (!freqMap.has(key)) {
        freqMap.set(key, {
          product: matchedProd,
          orderCount: 0,
          totalQty: 0,
          lastTs: 0
        });
      }
      const entry = freqMap.get(key);
      entry.orderCount += 1;
      entry.totalQty += Math.max(1, Number(it.qty || 1));
      if (ts > entry.lastTs) entry.lastTs = ts;
    });
  });

  if (freqMap.size === 0) {
    sectionEl.style.display = 'none';
    return;
  }

  const sortedFreq = Array.from(freqMap.values()).sort((a, b) => {
    if (b.orderCount !== a.orderCount) return b.orderCount - a.orderCount;
    if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
    return b.lastTs - a.lastTs;
  }).slice(0, 10);

  sectionEl.style.cssText = 'display: block; margin: 0 16px 16px 16px; padding: 12px 14px; background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%); border: 1.5px solid #bae6fd; border-radius: 16px; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.08);';

  scrollEl.innerHTML = sortedFreq.map(({ product, orderCount, totalQty }) => {
    const unitInfo = getProductUnitInfo(product);
    const imgUrl = getOptimizedImageUrl(product.img);
    const badgeTxt = orderCount > 1 ? `สั่งแล้ว ${orderCount} ครั้ง` : `เคยสั่ง ${totalQty} ${unitInfo.unit}`;
    return `
      <div class="frequent-item-card" onclick="openProductDetail('${product.id}')" style="flex: 0 0 136px; width: 136px; background: #ffffff; border: 1px solid #bae6fd; border-radius: 12px; padding: 8px; display: flex; flex-direction: column; position: relative; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05); cursor: pointer;">
        <span class="frequent-item-badge" style="position: absolute; top: 6px; left: 6px; background: rgba(2, 132, 199, 0.94); color: #ffffff; font-size: 9.5px; font-weight: 700; padding: 2px 6px; border-radius: 999px; z-index: 2;">🔄 ${badgeTxt}</span>
        <img src="${imgUrl}" alt="${product.name}" class="frequent-item-img" loading="lazy" style="width: 100%; height: 76px; object-fit: contain; background: #ffffff; border-radius: 8px; margin-bottom: 6px;" onerror="window.handleProductImgError(this, '${product.id}', 'https://placehold.co/200x200/f3f0ec/a88b62?text=Item');" />
        <div class="frequent-item-name" title="${product.name}" style="font-size: 11.5px; font-weight: 700; color: #0f172a; line-height: 1.3; height: 30px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; margin-bottom: 4px;">${product.name}</div>
        <div class="frequent-item-footer" style="margin-top: auto; display: flex; align-items: center; justify-content: space-between; gap: 4px;">
          <div>
            <span class="frequent-item-price" style="font-size: 12.5px; font-weight: 800; color: #0284c7; line-height: 1.2;">${Number(product.price).toLocaleString()} บาท</span>
            <span class="frequent-item-unit" style="font-size: 10px; font-weight: 600; color: #64748b; display: block;">/ ${unitInfo.unit}</span>
          </div>
          <button type="button" class="btn-frequent-quick-add" onclick="event.stopPropagation(); quickAddFrequentProduct('${product.id}')" title="กด + เพิ่มลงตะกร้าทันที" style="width: 28px; height: 28px; border-radius: 8px; border: none; background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); color: #ffffff; font-size: 16px; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">
            +
          </button>
        </div>
      </div>
    `;
  }).join('');
}
window.renderFrequentPurchasesBar = renderFrequentPurchasesBar;

window.quickAddFrequentProduct = function (productId) {
  const product = PRODUCTS.find(p => String(p.id) === String(productId));
  if (!product) return;
  addToCart(product, 1);
};

// Render Products
function renderProducts() {
  renderFrequentPurchasesBar();
  productsGrid.innerHTML = '';

  const filtered = PRODUCTS.filter(product => {
    if (product.status && String(product.status).toLowerCase() === 'inactive') return false;
    if (isPointRedemptionProduct(product)) return false;
    if (!product._parsedParent) {
      const parsed = parseProductCategory(product.category, product.name);
      product._parsedParent = parsed.parent;
      product._parsedSub = parsed.sub;
    }

    const matchesParent = currentParentCategory === 'all' || product._parsedParent === currentParentCategory;
    const matchesSub = currentSubCategory === 'all' || product._parsedSub === currentSubCategory;
    const matchesCategory = matchesParent && matchesSub;

    const matchesSearch = matchesProductSearch(product, searchQuery);
    const hasValidPrice = Number(product.price) > 0 && (!inStockOnly || isProductInStock(product));
    return matchesCategory && matchesSearch && hasValidPrice;
  });

  // เรียงลำดับสินค้า (ค่าเริ่มต้น: สินค้าขายดี / สินค้าซื้อประจำ)
  filtered.sort((a, b) => {
    if (currentSort === 'popular') {
      const scoreDiff = getProductPopularityScore(b) - getProductPopularityScore(a);
      if (scoreDiff !== 0) return scoreDiff;
      return (Number(a.price) || 0) - (Number(b.price) || 0);
    } else if (currentSort === 'price_asc') {
      return (Number(a.price) || 0) - (Number(b.price) || 0);
    } else if (currentSort === 'price_desc') {
      return (Number(b.price) || 0) - (Number(a.price) || 0);
    } else if (currentSort === 'name_asc') {
      return a.name.localeCompare(b.name, 'th');
    }
    return 0;
  });

  if (filtered.length === 0) {
    productsGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; text-align: center; padding: 48px 20px;">
        <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin: 0 auto 12px; display: block; color: #94a3b8;">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <p style="font-size: 16px; font-weight: 700; color: #334155; margin-bottom: 6px;">ไม่พบสินค้า กรุณาเปลี่ยนคำค้นหาใหม่</p>
        <p style="font-size: 13px; color: #64748b; margin-bottom: 14px;">ลองใช้คำค้นหาสั้นๆ เช่น นมข้น, แป้ง, ถุง, แก้ว หรือเลือกจากหมวดหมู่สินค้า</p>
        ${searchQuery ? `<button type="button" onclick="window.clearCatalogSearch()" style="background: var(--primary-color, #388BC2); color: #fff; border: none; border-radius: 20px; padding: 8px 18px; font-size: 13px; font-weight: 600; cursor: pointer;">🔄 ล้างคำค้นหาเพื่อดูสินค้าทั้งหมด</button>` : ''}
      </div>
    `;
    return;
  }

  // แสดงผลเฉพาะจำนวนสินค้าที่จำกัดไว้ (Lazy Rendering / Pagination)
  const toRender = filtered.slice(0, visibleLimit);

  toRender.forEach(product => {
    const productImg = getOptimizedImageUrl(product.img);
    const rawStockNum = product.stock !== undefined && product.stock !== null ? Math.floor(Number(product.stock) || 0) : null;
    const cleanStock = rawStockNum !== null ? Math.max(0, rawStockNum) : null;
    const isOutOfStock = (cleanStock !== null && cleanStock < 1) || product.status === 'out_of_stock';
    const isLowStock = !isOutOfStock && cleanStock !== null && cleanStock >= 1 && cleanStock <= 5;
    const unitInfo = getProductUnitInfo(product);

    const isPinnedBestSeller = PINNED_BEST_SELLER_RANK.has(String(product.id || '').trim());
    const displayTag = product.tag || (isPinnedBestSeller ? '⭐ ขายดี' : '');

    const card = document.createElement('div');
    card.className = `product-card animate-fade-in ${isOutOfStock ? 'is-out-of-stock' : ''}`;
    card.innerHTML = `
      <div class="product-img-wrapper">
        <img class="product-img" src="${productImg}" alt="${product.name}" loading="lazy" onerror="window.handleProductImgError(this, '${product.id}');">
        ${isOutOfStock ? `<span class="product-tag tag-out-of-stock" style="background:#ef4444; color:#fff; font-weight:700;">สินค้าหมด</span>` : (displayTag ? `<span class="product-tag">${displayTag}</span>` : '')}
        ${isLowStock ? `<span class="product-tag tag-low-stock" style="background:#f59e0b; color:#fff; font-weight:700; top:auto; bottom:8px;">เหลือ ${cleanStock} ${unitInfo.unit}</span>` : ''}
      </div>
      <div class="product-info">
        <h3 class="product-title">${product.name}</h3>
        <div class="product-unit-row">
          <span class="product-unit-chip">📦 หน่วย: ${unitInfo.badge}</span>
        </div>
        <p class="product-desc" style="display: none;">${product.desc}</p>
        <div class="product-footer">
          <div class="product-price-wrap">
            <span class="product-price">${product.price} บาท</span>
            <span class="product-price-unit">/ ${unitInfo.unit}</span>
          </div>
          ${isOutOfStock ? `
            <span class="badge-out-of-stock-label" style="font-size:11px; color:#ef4444; font-weight:700; background:#fee2e2; padding:3px 8px; border-radius:8px;">หมด</span>
          ` : `
            <button type="button" class="btn-action-sm btn-quick-add" data-id="${product.id}" title="หยิบใส่ตะกร้าทันที (+1 ${unitInfo.unit})">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
          `}
        </div>
      </div>
    `;

    const quickAddBtn = card.querySelector('.btn-quick-add');
    if (quickAddBtn) {
      quickAddBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        addToCart(product, 1);
      });
    }

    const imgWrapper = card.querySelector('.product-img-wrapper');
    if (imgWrapper) {
      imgWrapper.addEventListener('click', (e) => {
        e.stopPropagation();
        openProductDetail(product);
      });
    }
    card.addEventListener('click', () => openProductDetail(product));
    productsGrid.appendChild(card);
  });

  // เพิ่ม Sentinel element สำหรับ IntersectionObserver (ตรวจว่าเลื่อนถึงด้านล่างหรือยัง)
  if (visibleLimit < filtered.length) {
    const sentinel = document.createElement('div');
    sentinel.id = 'scroll-sentinel';
    sentinel.style.cssText = 'width:100%;height:60px;display:flex;align-items:center;justify-content:center;gap:12px;color:#94a3b8;font-size:13px;grid-column:1/-1;';
    sentinel.innerHTML = `
      <div style="width:20px;height:20px;border:2px solid #e2e8f0;border-top-color:#388BC2;border-radius:50%;animation:spin 0.8s linear infinite"></div>
      <span>โหลดสินค้าเพิ่มเติม...</span>`;
    productsGrid.appendChild(sentinel);
    observeSentinel();
  }
}

// IntersectionObserver — เร็วกว่า scroll event มาก ไม่บล็อก main thread
let _scrollObserver = null;
function observeSentinel() {
  if (_scrollObserver) _scrollObserver.disconnect();
  const sentinel = document.getElementById('scroll-sentinel');
  if (!sentinel) return;

  _scrollObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      _scrollObserver.disconnect();
      visibleLimit += 20;
      renderProducts();
    }
  }, { rootMargin: '200px' }); // เริ่มโหลดก่อนถึงขอบ 200px

  _scrollObserver.observe(sentinel);
}

// Open Detail Modal
function openProductDetail(productOrId) {
  let product;
  if (typeof productOrId === 'object' && productOrId !== null) {
    product = productOrId;
  } else {
    product = PRODUCTS.find(p => p.id === productOrId || String(p.id) === String(productOrId));
  }
  if (!product) return;
  if (product.status && String(product.status).toLowerCase() === 'inactive') {
    alert('ขออภัยครับ สินค้านี้ปิดการขายชั่วคราว');
    return;
  }

  activeProduct = product;
  const rawStockNum = product.stock !== undefined && product.stock !== null ? Math.floor(Number(product.stock) || 0) : null;
  const cleanStock = rawStockNum !== null ? Math.max(0, rawStockNum) : null;
  const isOutOfStock = (cleanStock !== null && cleanStock < 1) || product.status === 'out_of_stock';
  const isLowStock = !isOutOfStock && cleanStock !== null && cleanStock >= 1 && cleanStock <= 5;
  const productImg = getOptimizedImageUrl(product.img);
  const unitInfo = getProductUnitInfo(product);

  let stockNoticeHtml = '';
  if (isOutOfStock) {
    stockNoticeHtml = `<span class="modal-tag" style="background:#ef4444; color:#fff; font-weight:700;">❌ สินค้าหมดชั่วคราว</span>`;
  } else if (isLowStock) {
    stockNoticeHtml = `<span class="modal-tag" style="background:#f59e0b; color:#fff; font-weight:700;">⚡ เหลือเพียง ${cleanStock} ${unitInfo.unit}</span>`;
  }

  modalContent.innerHTML = `
    <img class="modal-img" src="${productImg}" alt="${product.name}" onerror="window.handleProductImgError(this, '${product.id}');">
    <h2 class="modal-title">${product.name}</h2>
    <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin: 4px 0 10px 0;">
      <span class="modal-tag">${product.tag || 'สินค้าคุณภาพ'}</span>
      <span class="modal-tag" style="background:#e0f2fe; color:#0369a1; font-weight:700; border:1px solid #bae6fd;">📦 หน่วย: ${unitInfo.badge}</span>
      ${stockNoticeHtml}
    </div>
    <div class="modal-footer">
      <div>
        <p class="modal-price-label">ราคา (ต่อ${unitInfo.unit})</p>
        <span class="modal-price">${product.price} บาท <small style="font-size:13px; font-weight:600; color:#64748b;">/ ${unitInfo.unit}</small></span>
      </div>
      <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 10px;">
        <div style="display: flex; align-items: center; gap: 10px; background: var(--bg-card, #f5f5f5); border-radius: 12px; padding: 4px 8px; ${isOutOfStock ? 'opacity:0.4; pointer-events:none;' : ''}">
          <button id="btnQtyMinus" style="width: 32px; height: 32px; border-radius: 50%; border: none; background: var(--primary, #388BC2); color: white; font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center; line-height: 1;">−</button>
          <span id="modalQty" style="font-size: 18px; font-weight: bold; min-width: 28px; text-align: center;">1</span>
          <button id="btnQtyPlus" style="width: 32px; height: 32px; border-radius: 50%; border: none; background: var(--primary, #388BC2); color: white; font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center; line-height: 1;">+</button>
          <span id="modalStockRemaining" class="quantity-stock-hint"></span>
        </div>
        <div class="modal-buttons">
          <button class="btn-outline" id="btnShareProduct" style="padding: 10px;" title="แชร์">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="18" cy="5" r="3"></circle>
              <circle cx="6" cy="12" r="3"></circle>
              <circle cx="18" cy="19" r="3"></circle>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
            </svg>
          </button>
          <button class="btn-outline" id="btnOrderProduct">
            สอบถาม
          </button>
          ${isOutOfStock ? `
            <button class="btn-primary" id="btnAddToCart" disabled style="background:#94a3b8; cursor:not-allowed; opacity:0.8;">
              สินค้าหมด
            </button>
          ` : `
            <button class="btn-primary" id="btnAddToCart">
              🛒 ใส่ตะกร้า
            </button>
          `}
        </div>
      </div>
    </div>
  `;

  // Attach button events in Modal
  document.getElementById('btnShareProduct').addEventListener('click', (e) => {
    e.stopPropagation();
    shareProduct(product);
  });

  document.getElementById('btnOrderProduct').addEventListener('click', (e) => {
    e.stopPropagation();
    orderProduct(product);
  });

  // ควบคุมจำนวนสินค้า
  let modalQtyVal = 1;
  const modalQtyEl = document.getElementById('modalQty');
  const inCartQty = cart.find(item => String(item.id) === String(product.id))?.qty || 0;
  const remainingQty = Math.max(0, productStockLimit(product) - inCartQty);
  function syncModalQuantity() {
    document.getElementById('btnQtyMinus').disabled = modalQtyVal <= 1;
    document.getElementById('btnQtyPlus').disabled = modalQtyVal >= remainingQty;
    document.getElementById('btnAddToCart').disabled = remainingQty < 1;
    document.getElementById('modalStockRemaining').textContent = Number.isFinite(remainingQty)
      ? `เหลือ ${remainingQty} ${unitInfo.unit}${inCartQty ? ` (ในตะกร้า ${inCartQty})` : ''}` : '';
  }
  syncModalQuantity();
  document.getElementById('btnQtyMinus').addEventListener('click', (e) => {
    e.stopPropagation();
    if (modalQtyVal > 1) { modalQtyVal--; modalQtyEl.textContent = modalQtyVal; }
    syncModalQuantity();
  });
  document.getElementById('btnQtyPlus').addEventListener('click', (e) => {
    e.stopPropagation();
    if (modalQtyVal >= remainingQty) return;
    modalQtyVal++; modalQtyEl.textContent = modalQtyVal;
    syncModalQuantity();
  });

  if (!isOutOfStock) {
    document.getElementById('btnAddToCart').addEventListener('click', (e) => {
      e.stopPropagation();
      addToCart(product, modalQtyVal);
      closeModal();
    });
  }

  // Click on the modal image to view in fullscreen lightbox
  const modalImg = modalContent.querySelector('.modal-img');
  if (modalImg) {
    modalImg.addEventListener('click', () => {
      openLightbox(productImg, product.name);
    });
  }

  modal.classList.add('show');
  lockBodyScroll();
}

// === MOBILE MODAL SCROLL LOCK & TOUCH STABILITY ===
let scrollLockCount = 0;
let prevBodyScrollY = 0;

function lockBodyScroll() {
  scrollLockCount++;
  if (scrollLockCount === 1) {
    prevBodyScrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    document.body.style.top = `-${prevBodyScrollY}px`;
    document.body.classList.add('no-scroll');
  }
}

function unlockBodyScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.classList.remove('no-scroll');
    const top = Math.abs(parseInt(document.body.style.top || '0', 10));
    document.body.style.top = '';
    window.scrollTo(0, top || prevBodyScrollY);
  }
}

function setupSafeModalBackdrop(modalEl, closeFn) {
  if (!modalEl) return;
  let isPointerDownOnBackdrop = false;

  modalEl.addEventListener('pointerdown', (e) => {
    isPointerDownOnBackdrop = (e.target === modalEl);
  });

  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl && isPointerDownOnBackdrop) {
      closeFn();
    }
    isPointerDownOnBackdrop = false;
  });

  const content = modalEl.querySelector('.modal-content');
  if (content) {
    content.addEventListener('click', (e) => {
      e.stopPropagation();
    });
    content.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
  }
}

// Close Modal
function closeModal() {
  modal.classList.remove('show');
  unlockBodyScroll();
  activeProduct = null;
}

// Open Lightbox for Fullscreen Image View
function openLightbox(imgSrc, name) {
  if (lightboxImg && lightboxCaption && lightbox) {
    lightboxImg.src = imgSrc;
    lightboxCaption.textContent = name;
    lightbox.classList.add('show');
    lockBodyScroll();
  }
}

// Close Lightbox
function closeLightbox() {
  if (lightbox) {
    lightbox.classList.remove('show');
    unlockBodyScroll();
  }
}

// Share Product via LIFF
async function shareProduct(product) {
  if (!liff.isLoggedIn()) {
    alert('กรุณาล็อกอิน LINE เพื่อใช้งานการแชร์');
    liff.login();
    return;
  }

  // Check if ShareTargetPicker is available
  if (liff.isApiAvailable('shareTargetPicker')) {
    try {
      const result = await liff.shareTargetPicker([
        {
          type: 'flex',
          altText: `ดูสินค้าพรีเมียม: ${product.name}`,
          contents: {
            type: 'bubble',
            hero: {
              type: 'image',
              url: product.img,
              size: 'full',
              aspectRatio: '20:13',
              aspectMode: 'cover'
            },
            body: {
              type: 'box',
              layout: 'vertical',
              contents: [
                {
                  type: 'text',
                  text: product.name,
                  weight: 'bold',
                  size: 'xl'
                },
                {
                  type: 'box',
                  layout: 'baseline',
                  margin: 'md',
                  contents: [
                    {
                      type: 'text',
                      text: `ราคา ${product.price} บาท`,
                      weight: 'bold',
                      size: 'lg',
                      color: '#2972a0'
                    }
                  ]
                },
                {
                  type: 'text',
                  text: product.desc,
                  wrap: true,
                  color: '#4a5568',
                  size: 'sm',
                  margin: 'md'
                }
              ]
            },
            footer: {
              type: 'box',
              layout: 'vertical',
              spacing: 'sm',
              contents: [
                {
                  type: 'button',
                  style: 'primary',
                  color: '#388BC2',
                  action: {
                    type: 'uri',
                    label: 'ดูรายละเอียดสินค้า',
                    uri: window.location.href
                  }
                }
              ]
            }
          }
        }
      ]);
      if (result) {
        alert('แชร์ข้อมูลสินค้ากับเพื่อนสำเร็จแล้ว!');
      } else {
        console.log('Target picker was closed');
      }
    } catch (error) {
      console.error('Error sharing product:', error);
      alert('เกิดข้อผิดพลาดในการแชร์: ' + error.message);
    }
  } else {
    // Fallback: Copy Link
    navigator.clipboard.writeText(`${window.location.href}?product=${product.id}`)
      .then(() => alert('คัดลอกลิงก์สินค้าลงบอร์ดสำเร็จแล้ว!'))
      .catch(() => alert('ไม่สามารถคัดลอกลิงก์ได้'));
  }
}

// Order Product (Open LINE official account chat or send Message)
async function orderProduct(product) {
  const message = `สนใจสอบถามข้อมูลสินค้าชิ้นนี้ครับ:\n🛒 ${product.name}\n💰 ราคา: ${product.price} บาท`;

  // แปลง URL รูปภาพสินค้าให้เป็น URL แบบสัมบูรณ์ (Absolute URL) สำหรับส่งทางไลน์
  let productImg = getOptimizedImageUrl(product.img);
  if (productImg.startsWith('/')) {
    productImg = window.location.origin + productImg;
  } else if (!productImg.startsWith('http')) {
    productImg = window.location.origin + '/' + productImg;
  }

  // ตรวจสอบความปลอดภัยของ URL รูปภาพ (LINE กำหนดให้ใช้ HTTPS เท่านั้น)
  const isHttpsImage = productImg.startsWith('https://');

  if (liff.isInClient()) {
    // 1. กรณี URL รูปภาพเป็น HTTPS และใช้งานได้
    if (isHttpsImage) {
      try {
        await liff.sendMessages([
          {
            type: 'image',
            originalContentUrl: productImg,
            previewImageUrl: productImg
          },
          {
            type: 'text',
            text: message
          }
        ]);
        alert('ส่งรูปภาพและคำสอบถามของคุณไปยังห้องแชทแล้ว!');
        return;
      } catch (imageError) {
        console.warn('Failed to send image+text, falling back to text only:', imageError);
      }
    }

    // 2. กรณีส่งรูปภาพล้มเหลว หรือรูปภาพไม่เป็น HTTPS (เช่น localhost) -> พยายามส่งเฉพาะข้อความ
    try {
      await liff.sendMessages([
        {
          type: 'text',
          text: message
        }
      ]);
      alert('ส่งคำสอบถามไปยังห้องแชทแล้ว!\n(หมายเหตุ: ไม่สามารถส่งรูปภาพได้เนื่องจากเงื่อนไขความปลอดภัยของระบบ LINE)');
    } catch (textError) {
      console.error('Failed to send text only:', textError);
      // 3. กรณีล้มเหลวทั้งหมด (เช่น ลืมเปิดสิทธิ์ chat_message.write ใน LINE Developers Console)
      navigator.clipboard.writeText(message);
      alert('ไม่สามารถส่งข้อความอัตโนมัติได้\n\nวิธีแก้สำหรับเจ้าของร้าน:\n1. กรุณาเข้าไปเปิดสิทธิ์ (Scope) ชื่อ "chat_message.write" ใน LINE Developers Console ของ LIFF นี้\n2. สมาชิกต้องกดกดยอมรับสิทธิ์นี้ในแอป LINE ก่อน\n\n*ระบบได้คัดลอกข้อความไว้แล้ว คุณสามารถกดวาง (Paste) ส่งได้ทันทีครับ*');
    }
  } else {
    // Web fallback
    navigator.clipboard.writeText(message);
    alert('คัดลอกข้อความสอบถามแล้ว คุณสามารถเปิดแชท LINE เพื่อวางสอบถามได้เลยครับ:\n\n' + message);
  }
}

// --- LOGIC FOR SHOPPING CART & CHECKOUT ---

function loadCart() {
  try {
    const savedCart = localStorage.getItem('kuekoonkan_cart');
    if (savedCart) {
      cart = JSON.parse(savedCart);
    }
  } catch (e) {
    console.error('Failed to load cart:', e);
  }
  updateCartBadge();
}

function saveCart() {
  try {
    localStorage.setItem('kuekoonkan_cart', JSON.stringify(cart));
  } catch (e) {
    console.error('Failed to save cart:', e);
  }
  updateCartBadge();
}

function addToCart(product, quantity = 1) {
  if (product && product.status && String(product.status).toLowerCase() === 'inactive') {
    showCartSnackbar('⚠️ ขออภัยครับ สินค้านี้ปิดการขายชั่วคราว', 'warning');
    return;
  }
  const rawStockNum = product.stock !== undefined && product.stock !== null ? Math.floor(Number(product.stock) || 0) : null;
  const cleanStock = rawStockNum !== null ? Math.max(0, rawStockNum) : null;
  const isOutOfStock = (cleanStock !== null && cleanStock < 1) || product.status === 'out_of_stock';
  if (isOutOfStock) {
    showCartSnackbar('⚠️ ขออภัยครับ สินค้านี้หมดชั่วคราว', 'warning');
    return;
  }

  const existingItem = cart.find(item => String(item.id) === String(product.id));
  const currentQty = existingItem ? existingItem.qty : 0;
  const unitInfo = getProductUnitInfo(product);
  if (cleanStock !== null && cleanStock >= 1 && (currentQty + quantity) > cleanStock) {
    showCartSnackbar(`⚠️ สินค้านี้มีสต็อกคงเหลือ ${cleanStock} ${unitInfo.unit} (ในตะกร้ามีแล้ว ${currentQty} ${unitInfo.unit})`, 'warning');
    return;
  }

  if (existingItem) {
    existingItem.qty += quantity;
    existingItem.price = product.price;
  } else {
    cart.push({
      id: product.id,
      name: product.name,
      price: product.price,
      qty: quantity,
      img: product.img,
      unit: unitInfo.unit
    });
  }
  saveCart();
  showCartSnackbar(`เพิ่ม${product.name} ${quantity} ${unitInfo.unit}แล้ว`, 'success', true);
}

let _cartSnackbarTimer = null;
function showCartSnackbar(message, type = 'success', showViewCartLink = false) {
  let bar = document.getElementById('cartActionSnackbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'cartActionSnackbar';
    bar.className = 'cart-action-snackbar';
    document.body.appendChild(bar);
  }

  const isWarning = type === 'warning';
  bar.className = `cart-action-snackbar ${isWarning ? 'is-warning' : 'is-success'}`;

  if (showViewCartLink) {
    bar.innerHTML = `
      <div class="cart-snackbar-main">
        <span class="cart-snackbar-check">✓</span>
        <span class="cart-snackbar-text">${message}</span>
      </div>
      <span class="cart-snackbar-dot">·</span>
      <button type="button" class="cart-snackbar-action" id="btnSnackbarViewCart">ดูตะกร้า</button>
    `;
    const btnView = bar.querySelector('#btnSnackbarViewCart');
    if (btnView) {
      btnView.addEventListener('click', (e) => {
        e.stopPropagation();
        bar.classList.remove('show');
        openCartModal();
      });
    }
    bar.onclick = () => {
      bar.classList.remove('show');
      openCartModal();
    };
  } else {
    bar.innerHTML = `
      <div class="cart-snackbar-main">
        <span class="cart-snackbar-text">${message}</span>
      </div>
    `;
    bar.onclick = () => {
      bar.classList.remove('show');
    };
  }

  // Trigger smooth animation
  requestAnimationFrame(() => {
    bar.classList.add('show');
  });

  if (_cartSnackbarTimer) clearTimeout(_cartSnackbarTimer);
  _cartSnackbarTimer = setTimeout(() => {
    bar.classList.remove('show');
  }, 3200);
}
window.showCartSnackbar = showCartSnackbar;

function updateCartItemQty(id, delta) {
  const item = cart.find(i => String(i.id) === String(id));
  if (item) setCartItemQty(id, item.qty + delta);
}

function setCartItemQty(id, value) {
  const item = cart.find(i => String(i.id) === String(id));
  if (!item) return;
  const qty = Number(value);
  if (String(value).trim() === '' || !Number.isSafeInteger(qty) || qty < 0) {
    showCartSnackbar('กรุณาระบุจำนวนเต็มตั้งแต่ 0 ขึ้นไป', 'warning');
    renderCartItems();
    return;
  }
  const product = PRODUCTS.find(p => String(p.id) === String(id));
  const max = product && product.stock !== undefined && product.stock !== null && product.stock !== ''
    ? Math.max(0, Math.floor(Number(product.stock) || 0)) : Infinity;
  if (qty > 0 && product && (!isProductInStock(product) || qty > max)) {
    showCartSnackbar(`จำนวนเกินสต็อกปัจจุบัน (${isProductInStock(product) ? max : 0})`, 'warning');
    renderCartItems();
    return;
  }
  if (qty === 0) cart = cart.filter(i => i !== item);
  else item.qty = qty;
  saveCart();
  renderCartItems();
  calculateCheckoutTotal();
}
window.setCartItemQty = setCartItemQty;

function renderCartShippingProgress(subtotal, totals) {
  const banner = document.getElementById('cartShippingProgressBanner');
  const summary = document.getElementById('cartShippingSummaryRow');
  if (!banner || !summary) return;
  banner.style.display = summary.style.display = cart.length ? 'block' : 'none';
  if (!cart.length) return;
  const freeKm = subtotal >= 1000 ? 10 : subtotal >= 350 ? 5 : 0;
  banner.textContent = subtotal < 350
    ? `ซื้อเพิ่มอีก ${(350 - subtotal).toLocaleString()} บาท ส่งฟรี 5 กม. แรก`
    : subtotal < 1000
      ? `ส่งฟรี 5 กม. แรก · ซื้อเพิ่มอีก ${(1000 - subtotal).toLocaleString()} บาท ส่งฟรี 10 กม. แรก`
      : 'ส่งฟรี 10 กม. แรก';
  const pickup = document.querySelector('input[name="shippingOption"]:checked')?.value === 'รับหน้าร้าน';
  const pinned = Boolean(parseCoords(document.getElementById('gpsLocationLink')?.value || '')) || Number(document.getElementById('deliveryDistance')?.value) > 0;
  const saved = getSavedAddresses()[0];
  const savedCoords = !pinned && parseCoords(saved?.gpsLocation || currentMemberInfo.gpsLocation || '');
  if (!pickup && savedCoords) {
    const rawDistance = calculateHaversineDistance(STORE_LOCATION.lat, STORE_LOCATION.lng, savedCoords.lat, savedCoords.lng);
    const distance = rawDistance < 0.1 ? 0.1 : Math.round(rawDistance * 10) / 10;
    const fee = appliedCoupon?.type === 'shipping' ? 0 : Math.ceil(Math.max(0, distance - freeKm) * 10);
    summary.textContent = `ค่าจัดส่งประมาณ ${fee.toLocaleString()} บาท · ที่อยู่เริ่มต้น ~${distance} กม. (ยืนยันที่หน้าชำระเงิน)`;
    return;
  }
  summary.textContent = pickup ? 'รับหน้าร้าน: ไม่มีค่าจัดส่ง'
    : totals && (pinned || appliedCoupon?.type === 'shipping')
      ? `ค่าจัดส่ง ${totals.shippingFee.toLocaleString()} บาท · รวมสุทธิ ${totals.grandTotal.toLocaleString()} บาท`
      : `ค่าจัดส่ง: รอปักหมุดที่หน้าชำระเงิน · ${freeKm ? `ส่วนเกิน ${freeKm} กม.` : 'ตามระยะทาง'} กม. ละ 10 บาท`;
}

const DELIVERY_ROUNDS = ['09:00', '13:00', '16:30'];
function bangkokDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
function nextDeliveryRound(now = new Date()) {
  const p = bangkokDateParts(now);
  const date = `${p.year}-${p.month}-${p.day}`;
  for (const time of DELIVERY_ROUNDS) {
    const instant = new Date(`${date}T${time}:00+07:00`);
    if (instant > now) return { date, time, instant };
  }
  return nextDeliveryRound(new Date(`${date}T23:59:59+07:00`).getTime() + 1000);
}
function renderNextRoundBanner() {
  const banner = document.getElementById('nextRoundRealtimeBanner');
  if (!banner) return;
  const pickup = document.querySelector('input[name="shippingOption"]:checked')?.value === 'รับหน้าร้าน';
  const scheduled = document.querySelector('input[name="deliveryType"]:checked')?.value === 'ล่วงหน้า';
  const round = nextDeliveryRound();
  const date = scheduled ? document.getElementById('preorderDate')?.value : round.date;
  const time = scheduled ? document.getElementById('preorderTime')?.value : round.time;
  const label = document.getElementById('labelDeliveryImmediate');
  if (label && !pickup) label.textContent = `รอบส่งถัดไป ${round.time} น.`;
  if (pickup && !scheduled) {
    banner.textContent = 'รับหน้าร้าน: เปิดทุกวัน 08:00–18:00 น. กรุณารอร้านยืนยันการจัดเตรียมสินค้า';
    return;
  }
  banner.textContent = date && time
    ? `${pickup ? 'นัดรับสินค้า' : 'รอบจัดส่ง'}: ${new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'full' }).format(new Date(`${date}T${time}:00+07:00`))} เวลา ${time} น.`
    : 'กรุณาเลือกวันและรอบเวลาเพื่อดูเวลายืนยัน';
}

function removeFromCart(id) {
  cart = cart.filter(i => i.id !== id);
  saveCart();
  renderCartItems();
  calculateCheckoutTotal();
}

function clearCart() {
  cart = [];
  lastShippingTierOfferKey = '';
  resumeCheckoutAfterShopping = false;
  saveCart();
}

function updateCartBadge() {
  const totalQty = cart.reduce((sum, item) => sum + item.qty, 0);
  const totalPrice = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
  let floatingCartContainer = document.getElementById('floatingCartContainer');
  if (!floatingCartContainer) {
    floatingCartContainer = document.createElement('div');
    floatingCartContainer.id = 'floatingCartContainer';
    floatingCartContainer.onclick = openCartModal;
    document.body.appendChild(floatingCartContainer);
  }
  const qtySpan = floatingCartContainer.querySelector('#floatCartQty');
  const priceSpan = floatingCartContainer.querySelector('#floatCartPrice');

  if (qtySpan && priceSpan) {
    qtySpan.textContent = totalQty;
    priceSpan.textContent = totalPrice.toLocaleString();
  } else {
    floatingCartContainer.style.cssText = 'position: fixed !important; bottom: 0 !important; left: 0 !important; right: 0 !important; z-index: 9999 !important; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: rgba(255, 255, 255, 0.85); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border-top: 1px solid var(--border-color); box-shadow: 0 -4px 20px rgba(0,0,0,0.06);';
    floatingCartContainer.innerHTML = `
      <div style="background-color: var(--primary-color); color: white; border-radius: 16px; padding: 14px 20px; display: flex; justify-content: space-between; align-items: center; box-shadow: 0 4px 15px rgba(56, 139, 194, 0.3); cursor: pointer; transition: transform 0.2s ease;">
        <div style="display: flex; align-items: center; gap: 12px;">
          <div style="position: relative;">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg>
            <span style="position: absolute; top: -6px; right: -8px; background: #ff3b30; color: white; font-size: 11px; font-weight: bold; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; border: 2px solid var(--primary-color);" id="floatCartQty">${totalQty}</span>
          </div>
          <span style="font-weight: 600; font-size: 15px;">ตะกร้าสินค้า</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-weight: 700; font-size: 16px;"><span id="floatCartPrice">${totalPrice.toLocaleString()}</span> บาท</span>
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
        </div>
      </div>
    `;
  }
  // ซ่อนแถบตะกร้าลอยด้านล่างเมื่อยังไม่มีสินค้าในตะกร้า (0 ชิ้น) เพื่อไม่ให้เกะกะพื้นที่แสดงสินค้า
  floatingCartContainer.style.display = totalQty > 0 ? 'block' : 'none';
  if (cartBadge) {
    cartBadge.textContent = totalQty;
    cartBadge.style.display = totalQty > 0 ? 'flex' : 'none';
  }
}
window.updateCartBadge = updateCartBadge;

function renderCartItems() {
  const cartBody = document.getElementById('cartModalBody');
  const totalPriceEl = document.getElementById('cartTotalPrice');

  if (!cartBody) return;

  if (cart.length === 0) {
    cartBody.innerHTML = `
      <div style="text-align: center; padding: 40px 20px; color: var(--text-light);">
        <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin: 0 auto 12px; display: block; opacity: 0.5;">
          <circle cx="9" cy="21" r="1"></circle>
          <circle cx="20" cy="21" r="1"></circle>
          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
        </svg>
        <p>ตะกร้าสินค้าของคุณยังว่างเปล่า</p>
      </div>
    `;
    totalPriceEl.textContent = '0 บาท';
    if (typeof renderCartShippingProgress === 'function') renderCartShippingProgress(0);
    btnGoToCheckout.disabled = true;
    return;
  }

  cartBody.innerHTML = '';
  let total = 0;

  cart.forEach(item => {
    const subtotal = item.price * item.qty;
    total += subtotal;
    const itemUnit = item.unit || getProductUnitInfo(item.name).unit;
    const product = PRODUCTS.find(p => String(p.id) === String(item.id));
    const stockLimit = product ? productStockLimit(product) : 0;

    const row = document.createElement('div');
    row.className = 'cart-item';
    row.innerHTML = `
      <div class="cart-item-info">
        <span class="cart-item-title">${item.name}</span>
        <span class="cart-item-price">${item.price} บาท/${itemUnit} × ${item.qty} ${itemUnit} = ${subtotal.toLocaleString()} บาท</span>
      </div>
      <div class="cart-item-controls">
        <button class="btn-qty-adjust" onclick="adjustQty('${item.id}', -1)">-</button>
        <input type="number" inputmode="numeric" min="0" step="1" ${Number.isFinite(stockLimit) ? `max="${stockLimit}"` : ''} class="cart-qty-input" value="${item.qty}" onfocus="this.select()" onchange="setCartItemQty('${item.id}', this.value)" onkeydown="if(event.key==='Enter'){this.blur();}" aria-label="จำนวน" />
        <button class="btn-qty-adjust" onclick="adjustQty('${item.id}', 1)" ${item.qty >= stockLimit ? 'disabled' : ''} aria-label="เพิ่มจำนวน">+</button>
        ${Number.isFinite(stockLimit) ? `<span class="quantity-stock-hint">เหลือ ${stockLimit} ${itemUnit}</span>` : ''}
        <button class="btn-cart-remove" onclick="removeCartItem('${item.id}')" title="ลบรายการ">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      </div>
    `;
    cartBody.appendChild(row);
  });

  totalPriceEl.textContent = `${total.toLocaleString()} บาท`;
  calculateCheckoutTotal();
  btnGoToCheckout.disabled = false;

  // แสดงแถบสินค้าแนะนำ (Upselling / Cross-selling)
  renderUpsellSection(cartBody);
}

// Bind to window for inline HTML onclick handlers
window.adjustQty = function (id, delta) {
  updateCartItemQty(id, delta);
};

window.removeCartItem = function (id) {
  removeFromCart(id);
};

function openCartModal() {
  const snackbar = document.getElementById('cartActionSnackbar');
  if (snackbar) snackbar.classList.remove('show');
  renderCartItems();
  cartModal.classList.add('show');
  lockBodyScroll();
}

let lastShippingTierOfferKey = '';
function getShippingTierOffer(subtotal) {
  if (!(subtotal > 0) || subtotal >= 1000) return null;
  const threshold = subtotal < 350 ? 350 : 1000;
  return { threshold, remaining: Math.max(0, threshold - subtotal), freeKm: threshold === 350 ? 5 : 10 };
}

function showShippingTierOffer() {
  const subtotal = cart.reduce((sum, item) => sum + Number(item.price) * Number(item.qty), 0);
  const offer = getShippingTierOffer(subtotal);
  const dialog = document.getElementById('shippingTierDialog');
  if (!offer || offer.remaining > 100 || !dialog || dialog.open) return false;
  if (appliedCoupon?.type === 'shipping' && subtotal >= Number(appliedCoupon.minSpend || 0)) return false;
  if (document.querySelector('input[name="shippingOption"]:checked')?.value === 'รับหน้าร้าน') return false;
  const key = `${subtotal}:${offer.threshold}`;
  if (key === lastShippingTierOfferKey) return false;
  document.getElementById('shippingTierCurrent').textContent = `ราคาสินค้าในตะกร้า ${subtotal.toLocaleString()} บาท${subtotal >= 350 ? ' · ได้สิทธิ์ส่งฟรี 5 กม. แรกแล้ว' : ''}`;
  document.getElementById('shippingTierGap').textContent = `ซื้อเพิ่มอีก ${offer.remaining.toLocaleString()} บาท`;
  document.getElementById('shippingTierBenefit').textContent = `ส่งฟรี ${offer.freeKm} กม. แรก`;
  document.getElementById('shippingTierTerms').textContent = `เมื่อค่าสินค้าครบ ${offer.threshold.toLocaleString()} บาท · ส่วนเกิน ${offer.freeKm} กม. คิด กม. ละ 10 บาท`;
  dialog.showModal();
  lastShippingTierOfferKey = key;
  return true;
}

function closeShippingTierOffer() {
  document.getElementById('shippingTierDialog')?.close();
}

function shopMoreFromShippingOffer() {
  closeShippingTierOffer();
  continueShoppingFromCheckout();
}

function checkoutFromShippingOffer() {
  closeShippingTierOffer();
}

function closeCartModal() {
  cartModal.classList.remove('show');
  unlockBodyScroll();
}

// === SAVED ADDRESSES SYSTEM ===
let selectedSavedAddressIndex = -1; // -1 = ใช้ที่อยู่ใหม่

// ฟังก์ชันดึงค่าละติจูดและลองจิจูดจากข้อความพิกัดรูปแบบต่างๆ อย่างปลอดภัย
function parseCoords(gpsString) {
  if (!gpsString) return null;
  const match = gpsString.match(/([\d.-]+)\s*,\s*([\d.-]+)/);
  if (match) {
    const lat = parseFloat(match[1]);
    const lng = parseFloat(match[2]);
    if (!isNaN(lat) && !isNaN(lng)) {
      return { lat, lng };
    }
  }
  return null;
}

function getSavedAddresses() {
  try {
    const data = localStorage.getItem('saved_addresses');
    return data ? JSON.parse(data) : [];
  } catch (e) { return []; }
}

function saveSavedAddresses(addresses) {
  try {
    localStorage.setItem('saved_addresses', JSON.stringify(addresses));
  } catch (e) { console.error('Error saving addresses:', e); }
}

function addSavedAddress(address) {
  const addresses = getSavedAddresses();
  // ป้องกันซ้ำ: เช็คว่ามีที่อยู่เดียวกันอยู่แล้วหรือไม่
  const isDuplicate = addresses.some(a =>
    a.gpsLocation === address.gpsLocation && a.addressDetails === address.addressDetails
  );
  if (!isDuplicate) {
    addresses.unshift(address); // เพิ่มล่าสุดไว้ด้านบน
    if (addresses.length > 3) addresses.length = 3; // เก็บสูงสุด 3 ที่อยู่
    saveSavedAddresses(addresses);
  }
}

function deleteSavedAddress(index) {
  const addresses = getSavedAddresses();
  addresses.splice(index, 1);
  saveSavedAddresses(addresses);
}



function getAddressIcon(label) {
  const l = (label || '').toLowerCase();
  if (l.includes('บ้าน') || l.includes('home')) return '🏠';
  if (l.includes('ทำงาน') || l.includes('ออฟฟิศ') || l.includes('work') || l.includes('office')) return '🏢';
  if (l.includes('คอนโด') || l.includes('condo') || l.includes('หอ')) return '🏬';
  return '📍';
}

function renderSavedAddresses() {
  const addresses = getSavedAddresses();
  const section = document.getElementById('savedAddressesSection');
  const listEl = document.getElementById('savedAddressList');
  const newAddressSection = document.getElementById('newAddressSection');

  if (addresses.length === 0) {
    section.style.display = 'none';
    newAddressSection.style.display = 'block';
    return;
  }

  section.style.display = 'block';
  listEl.innerHTML = '';

  addresses.forEach((addr, idx) => {
    const card = document.createElement('div');
    card.className = 'saved-address-card' + (selectedSavedAddressIndex === idx ? ' selected' : '');

    // ดึงพิกัดจาก GPS URL และคำนวณระยะทางจากร้าน
    let coordsText = '';
    let distBadgeText = '';
    if (addr.gpsLocation) {
      const coords = parseCoords(addr.gpsLocation);
      if (coords) {
        coordsText = `📍 ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
        const rawDist = calculateHaversineDistance(STORE_LOCATION.lat, STORE_LOCATION.lng, coords.lat, coords.lng);
        const distKm = rawDist < 0.1 ? 0.1 : Math.round(rawDist * 10) / 10;
        distBadgeText = `🛵 ห่างจากร้าน ~${distKm} กม.`;
      }
    }

    card.innerHTML = `
      <div class="address-label">
        <span class="address-icon">${getAddressIcon(addr.label)}</span>
        ${addr.label || 'ที่อยู่ #' + (idx + 1)}
      </div>
      <div class="address-detail">${addr.addressDetails || '-'}</div>
      ${distBadgeText ? `<div class="address-gps" style="color: #166534; font-weight: 600;">${distBadgeText}</div>` : (coordsText ? `<div class="address-gps">${coordsText}</div>` : '')}
      <button class="btn-delete-address" data-idx="${idx}" title="ลบที่อยู่นี้">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
      <div class="address-check">✓</div>
    `;

    // คลิกเลือกที่อยู่
    card.addEventListener('click', (e) => {
      console.log(`[SavedAddress] Card clicked. Index: ${idx}`, addr);
      if (e.target.closest('.btn-delete-address')) {
        console.log(`[SavedAddress] Click was on delete button, ignoring selection.`);
        return;
      }
      selectSavedAddress(idx);
    });

    // ปุ่มลบ
    const deleteBtn = card.querySelector('.btn-delete-address');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();

        if (!confirm('คุณต้องการลบที่อยู่นี้ใช่หรือไม่?')) {
          return; // ถ้ายกเลิก ไม่ต้องทำอะไรต่อ
        }

        console.log(`[SavedAddress] Delete clicked for index: ${idx}`);
        deleteSavedAddress(idx);
        if (selectedSavedAddressIndex === idx) {
          selectedSavedAddressIndex = -1;
          newAddressSection.style.display = 'block';
        } else if (selectedSavedAddressIndex > idx) {
          selectedSavedAddressIndex--;
        }
        renderSavedAddresses();
        validateCheckoutForm();
      });
    }

    listEl.appendChild(card);
  });

  // ถ้ายังไม่ได้เลือกที่อยู่เก่า → แสดงฟอร์มที่อยู่ใหม่
  if (selectedSavedAddressIndex === -1) {
    newAddressSection.style.display = 'block';
  } else {
    newAddressSection.style.display = 'none';
  }
}

function selectSavedAddress(idx) {
  console.log(`[SavedAddress] selectSavedAddress starting for index: ${idx}`);
  try {
    const addresses = getSavedAddresses();
    const addr = addresses[idx];
    if (!addr) {
      console.warn(`[SavedAddress] Address at index ${idx} not found!`);
      return;
    }

    selectedSavedAddressIndex = idx;
    console.log(`[SavedAddress] Set selectedSavedAddressIndex to: ${selectedSavedAddressIndex}`);

    // เติมข้อมูลจากที่อยู่ที่เลือก
    const gpsLinkEl = document.getElementById('gpsLocationLink');
    const addrDetailsEl = document.getElementById('checkoutAddressDetails');

    if (gpsLinkEl) gpsLinkEl.value = addr.gpsLocation || '';
    if (addrDetailsEl) addrDetailsEl.value = addr.addressDetails || '';

    // คำนวณระยะทางจัดส่งจากร้านสำหรับที่อยู่ที่เลือก
    const distInput = document.getElementById('deliveryDistance');
    const distText = document.getElementById('deliveryDistanceText');
    const coords = parseCoords(addr.gpsLocation);

    if (coords) {
      const rawDistance = calculateHaversineDistance(STORE_LOCATION.lat, STORE_LOCATION.lng, coords.lat, coords.lng);
      const calcDistance = rawDistance < 0.1 ? 0.1 : Math.round(rawDistance * 10) / 10;
      if (distInput) distInput.value = calcDistance;
      if (distText) distText.textContent = `${calcDistance} กม.`;
    } else {
      if (distInput) distInput.value = 0;
      if (distText) distText.textContent = 'ยังไม่ได้ปักหมุด';
    }

    const statusBadge = document.getElementById('locationStatus');
    if (statusBadge) {
      if (coords) {
        statusBadge.textContent = `📍 ใช้ที่อยู่: ${addr.label || 'ที่อยู่เดิม'} (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
        statusBadge.className = 'location-status-badge success';
        console.log(`[SavedAddress] Valid coords parsed: ${coords.lat}, ${coords.lng}. Updating map...`);
        updateMapPin(coords.lat, coords.lng, true);
      } else {
        statusBadge.textContent = `📍 ใช้ที่อยู่: ${addr.label || 'ที่อยู่เดิม'} (ไม่มีพิกัดแผนที่)`;
        statusBadge.className = 'location-status-badge success';
        console.log(`[SavedAddress] No valid coords found for address. Clearing pin.`);
        if (mapMarker && mapInstance) {
          mapInstance.removeLayer(mapMarker);
          mapMarker = null;
        }
        const instructionOverlay = document.getElementById('mapInstructionOverlay');
        if (instructionOverlay) instructionOverlay.classList.remove('hidden');
        calculateCheckoutTotal();
      }
    }

    // ซ่อนฟอร์มที่อยู่ใหม่
    const newAddressSection = document.getElementById('newAddressSection');
    if (newAddressSection) {
      newAddressSection.style.display = 'none';
    }

    console.log(`[SavedAddress] Updating DOM selection for index: ${selectedSavedAddressIndex}`);
    // Update DOM classes instead of re-rendering everything to improve speed
    const listEl = document.getElementById('savedAddressList');
    if (listEl) {
      const cards = listEl.querySelectorAll('.saved-address-card');
      cards.forEach((card, i) => {
        if (i === selectedSavedAddressIndex) {
          card.classList.add('selected');
        } else {
          card.classList.remove('selected');
        }
      });
    }
    validateCheckoutForm();
  } catch (err) {
    console.error("[SavedAddress] Critical error inside selectSavedAddress:", err);
  }
}

// ปุ่ม "เพิ่มที่อยู่ใหม่"
document.getElementById('btnUseNewAddress')?.addEventListener('click', () => {
  selectedSavedAddressIndex = -1;

  // รีเซ็ตฟอร์ม
  document.getElementById('gpsLocationLink').value = '';
  document.getElementById('checkoutAddressDetails').value = '';
  document.getElementById('addressLabel').value = '';
  document.getElementById('locationStatus').textContent = 'ยังไม่ได้ปักหมุดตำแหน่งที่ตั้ง';
  document.getElementById('locationStatus').className = 'location-status-badge';

  const distInput = document.getElementById('deliveryDistance');
  if (distInput) distInput.value = 0;
  const distText = document.getElementById('deliveryDistanceText');
  if (distText) distText.textContent = '0 กม.';
  calculateCheckoutTotal();

  // Reset map marker
  if (mapMarker && mapInstance) {
    mapInstance.removeLayer(mapMarker);
    mapMarker = null;
  }
  const instructionOverlay = document.getElementById('mapInstructionOverlay');
  if (instructionOverlay) instructionOverlay.classList.remove('hidden');

  // แสดงฟอร์มที่อยู่ใหม่
  document.getElementById('newAddressSection').style.display = 'block';

  renderSavedAddresses();
  validateCheckoutForm();

  // Init map
  setTimeout(() => { initMapPicker(); }, 450);
});

// ปุ่ม "บันทึกที่อยู่นี้ทันที"
const btnSaveAddressNow = document.getElementById('btnSaveAddressNow');
if (btnSaveAddressNow) {
  btnSaveAddressNow.addEventListener('click', () => {
    const addressDetails = document.getElementById('checkoutAddressDetails').value.trim();
    const addressLabel = document.getElementById('addressLabel').value.trim();
    const gpsLocation = document.getElementById('gpsLocationLink').value.trim();

    if (!addressDetails || !addressLabel) {
      alert('⚠️ กรุณากรอกรายละเอียดที่อยู่ และตั้งชื่อที่อยู่ก่อนกดบันทึกครับ');
      return;
    }

    btnSaveAddressNow.disabled = true;
    const originalHTML = btnSaveAddressNow.innerHTML;
    btnSaveAddressNow.innerHTML = '⏳ กำลังบันทึก...';

    addSavedAddress({
      label: addressLabel,
      gpsLocation: gpsLocation,
      addressDetails: addressDetails
    });

    renderSavedAddresses();
    selectSavedAddress(0); // เลือกที่อยู่ที่เพิ่งบันทึกทันที

    btnSaveAddressNow.innerHTML = '✅ บันทึกสำเร็จ!';
    setTimeout(() => {
      btnSaveAddressNow.innerHTML = originalHTML;
      btnSaveAddressNow.disabled = false;
    }, 1500);
  });
}

// ตั้งค่าระยะทางจัดส่งตามปุ่ม preset
function setDeliveryDistance(km) {
  const input = document.getElementById('deliveryDistance');
  if (input) {
    input.value = km;
    calculateCheckoutTotal();
  }
}

// ควบคุมการแสดงผลฟิลด์ตามช่องทางการรับสินค้า (เลือกวิธีรับสินค้าก่อน แล้วแสดงเฉพาะวิธีจ่ายและฟิลด์ที่เกี่ยวข้อง)
function toggleShippingFields() {
  setTimeout(() => { if (typeof renderNextRoundBanner === 'function') renderNextRoundBanner(); }, 0);
  const shippingOption = document.querySelector('input[name="shippingOption"]:checked')?.value || 'จัดส่ง';
  const savedSection = document.getElementById('savedAddressesSection');
  const newSection = document.getElementById('newAddressSection');
  const distanceSection = document.getElementById('deliveryDistanceSection');
  const conditionsBox = document.getElementById('shippingConditionsBox');
  const storePickupBox = document.getElementById('storePickupInfoBox');
  const codSubOptions = document.getElementById('codSubOptions');
  const paymentModeHint = document.getElementById('paymentMethodModeHint');

  // อัปเดตสไตล์การ์ดเลือกวิธีรับสินค้า
  const cardDelivery = document.getElementById('cardShippingDelivery');
  const cardPickup = document.getElementById('cardShippingPickup');
  if (cardDelivery) cardDelivery.classList.toggle('selected', shippingOption === 'จัดส่ง');
  if (cardPickup) cardPickup.classList.toggle('selected', shippingOption === 'รับหน้าร้าน');

  // อัปเดตข้อความหัวข้อเวลาจัดส่ง / เวลารับสินค้า
  const timingHeading = document.getElementById('deliveryTimingHeading');
  const lblImmediate = document.getElementById('labelDeliveryImmediate');
  const lblPreorder = document.getElementById('labelDeliveryPreorder');
  const lblPreorderDate = document.getElementById('labelPreorderDate');
  const lblPreorderTime = document.getElementById('labelPreorderTime');
  const hintPreorderRounds = document.getElementById('hintPreorderRounds');

  if (shippingOption === 'รับหน้าร้าน') {
    if (timingHeading) timingHeading.textContent = '🕒 เวลามารับสินค้าที่หน้าร้าน';
    if (lblImmediate) lblImmediate.textContent = 'มารับทันที (ร้านจัดเตรียมสินค้าไว้รอทันที)';
    if (lblPreorder) lblPreorder.textContent = 'ระบุวันและเวลานัดรับล่วงหน้า';
    if (lblPreorderDate) lblPreorderDate.textContent = 'วันที่ต้องการมารับสินค้า *';
    if (lblPreorderTime) lblPreorderTime.textContent = 'รอบเวลานัดรับสินค้า *';
    if (hintPreorderRounds) hintPreorderRounds.textContent = 'ℹ️ ร้านเปิดทุกวัน 08:00 - 18:00 น. เลือกรอบเวลานัดรับเพื่อให้ทางร้านแพ็คสินค้าเตรียมไว้ให้ได้เลยครับ';
  } else {
    if (timingHeading) timingHeading.textContent = '🕒 เวลาจัดส่งสินค้า';
    if (lblImmediate) lblImmediate.textContent = 'ส่งทันที (รอบด่วนที่สุด)';
    if (lblPreorder) lblPreorder.textContent = 'ระบุวันและรอบเวลาจัดส่งล่วงหน้า';
    if (lblPreorderDate) lblPreorderDate.textContent = 'วันที่ต้องการให้จัดส่ง *';
    if (lblPreorderTime) lblPreorderTime.textContent = 'เลือกรอบเวลาจัดส่ง (3 รอบต่อวัน) *';
    if (hintPreorderRounds) hintPreorderRounds.textContent = 'ℹ️ ทางร้านจัดส่งสินค้าวันละ 3 รอบ: 09:00 น., 13:00 น. และ 16:30 น.';
  }

  // ควบคุมช่องทางชำระเงินให้แสดงเฉพาะวิธีที่ใช้ได้กับวิธีรับสินค้าที่เลือก
  if (shippingOption === 'รับหน้าร้าน') {
    document.querySelectorAll('.payment-option-delivery').forEach(el => el.style.display = 'none');
    document.querySelectorAll('.payment-option-store').forEach(el => el.style.display = 'flex');
    if (codSubOptions) codSubOptions.style.display = 'none';
    if (paymentModeHint) paymentModeHint.textContent = 'สำหรับรับที่ร้าน: เลือกโอนชำระล่วงหน้า หรือชำระเงินตอนมารับสินค้าที่ร้านได้ครับ';

    const selectedPayment = document.querySelector('input[name="paymentMethod"]:checked');
    if (selectedPayment && selectedPayment.value !== 'โอนจ่าย' && selectedPayment.value !== 'จ่ายเงินหน้าร้าน') {
      const transferRadio = document.querySelector('input[name="paymentMethod"][value="โอนจ่าย"]');
      if (transferRadio) transferRadio.checked = true;
    }
  } else {
    document.querySelectorAll('.payment-option-delivery').forEach(el => el.style.display = 'flex');
    document.querySelectorAll('.payment-option-store').forEach(el => el.style.display = 'none');
    if (paymentModeHint) paymentModeHint.textContent = 'สำหรับให้ร้านจัดส่ง: เลือกโอนชำระผ่านธนาคาร หรือเก็บเงินปลายทาง (COD) ได้ครับ';

    const selectedPayment = document.querySelector('input[name="paymentMethod"]:checked');
    if (selectedPayment && selectedPayment.value === 'จ่ายเงินหน้าร้าน') {
      const transferRadio = document.querySelector('input[name="paymentMethod"][value="โอนจ่าย"]');
      if (transferRadio) transferRadio.checked = true;
    }
    const nowPayment = document.querySelector('input[name="paymentMethod"]:checked')?.value;
    if (codSubOptions) codSubOptions.style.display = (nowPayment === 'ปลายทาง') ? 'flex' : 'none';
  }

  if (shippingOption === 'รับหน้าร้าน') {
    if (savedSection) savedSection.style.display = 'none';
    if (newSection) newSection.style.display = 'none';
    if (distanceSection) distanceSection.style.display = 'none';
    if (storePickupBox) storePickupBox.style.display = 'block';
    if (conditionsBox) conditionsBox.style.display = 'none';
  } else {
    if (storePickupBox) storePickupBox.style.display = 'none';
    if (conditionsBox) conditionsBox.style.display = 'block';
    if (distanceSection) distanceSection.style.display = 'block';
    const savedAddresses = getSavedAddresses();
    if (savedAddresses.length > 0 && typeof selectedSavedAddressIndex !== 'undefined' && selectedSavedAddressIndex !== -1) {
      if (savedSection) savedSection.style.display = 'block';
      if (newSection) newSection.style.display = 'none';
    } else {
      if (savedSection) savedSection.style.display = savedAddresses.length > 0 ? 'block' : 'none';
      if (newSection) newSection.style.display = 'block';
      setTimeout(() => { initMapPicker(); }, 200);
    }

    if (conditionsBox) {
      conditionsBox.innerHTML = `
        <div style="font-size: 13.5px; font-weight: bold; color: var(--primary, #2563eb); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
          <span>📋 เงื่อนไขค่าจัดส่งสินค้า (รอบส่ง 09:00, 13:00, 16:30 น.):</span>
        </div>
        <ul style="margin: 0; padding-left: 18px; font-size: 13px; color: var(--text-color, #334155); line-height: 1.6;">
          <li>ยอดไม่ถึง 350 บาท : คำนวณตามระยะทาง (กิโลเมตรละ 10 บาท)</li>
          <li>ยอดครบ 350 บาทขึ้นไป : <strong style="color: #16a34a;">ส่งฟรี 5 กิโลเมตรแรก</strong> (ส่วนเกิน กม. ละ 10 บาท)</li>
          <li>ยอดครบ 1,000 บาทขึ้นไป : <strong style="color: #16a34a;">ส่งฟรี 10 กิโลเมตรแรก</strong> (ส่วนเกิน กม. ละ 10 บาท)</li>
        </ul>
      `;
    }
  }
  calculateCheckoutTotal();
  validateCheckoutForm();
}

// คำนวณค่าจัดส่งและยอดสุทธิทั้งหมด
function calculateCheckoutTotal() {
  const subtotal = cart.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.qty || 1)), 0);
  const shippingOption = document.querySelector('input[name="shippingOption"]:checked')?.value || 'จัดส่ง';
  if (shippingOption === 'รับหน้าร้าน' && appliedCoupon?.type === 'shipping') {
    rejectAppliedCoupon('ยกเลิกโค้ดส่งฟรี เนื่องจากรับหน้าร้านไม่มีค่าจัดส่ง');
  }
  renderQuickCouponChips();

  // ตรวจสอบคูปองใหม่อัตโนมัติทุกครั้งเมื่อมีการแก้ไขตะกร้าสินค้า (ป้องกันยอดลดลงต่ำกว่าขั้นต่ำแล้วยังลดราคาอยู่)
  if (appliedCoupon && Number(appliedCoupon.minSpend || 0) > 0 && subtotal < Number(appliedCoupon.minSpend || 0)) {
    const expiredCode = appliedCoupon.code;
    const reqMin = Number(appliedCoupon.minSpend || 0);
    appliedCoupon = null;
    const msgEl = document.getElementById('couponMessage');
    const badgeEl = document.getElementById('couponBadge');
    const container = document.getElementById('promoCodeContainer');
    if (container) container.classList.remove('applied');
    if (badgeEl) badgeEl.style.display = 'none';
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = '#dc2626';
      msgEl.textContent = `ซื้อเพิ่มอีก ${(reqMin - subtotal).toLocaleString()} บาทเพื่อใช้โค้ด ${expiredCode} (ยกเลิกส่วนลดเดิมแล้ว)`;
    }
  }

  let shippingFee = 0;
  let discountNote = '';
  let distKm = 0;

  const distanceInput = document.getElementById('deliveryDistance');
  if (distanceInput) {
    distKm = parseFloat(distanceInput.value) || 0;
    if (distKm < 0) distKm = 0;
  }

  // ตรวจสอบว่ามีการปักหมุดพิกัดจัดส่งแล้วหรือยัง (เมื่อเลือกจัดส่งตามที่อยู่)
  const gpsLinkVal = document.getElementById('gpsLocationLink')?.value.trim() || '';
  const hasPinnedLocation = shippingOption === 'รับหน้าร้าน' || Boolean(parseCoords(gpsLinkVal)) || distKm > 0;

  const distanceLabel = document.getElementById('checkoutDistanceLabel');
  if (distanceLabel) {
    if (shippingOption === 'รับหน้าร้าน') {
      distanceLabel.textContent = 'รับที่ร้าน';
    } else if (!hasPinnedLocation) {
      distanceLabel.textContent = 'ยังไม่ปักหมุด';
    } else {
      distanceLabel.textContent = `${distKm} กม.`;
    }
  }
  const distanceText = document.getElementById('deliveryDistanceText');
  if (distanceText) {
    distanceText.textContent = hasPinnedLocation ? `${distKm} กม.` : 'ยังไม่ได้ปักหมุด';
  }

  if (shippingOption === 'รับหน้าร้าน') {
    shippingFee = 0;
    discountNote = '🏪 รับสินค้าเองที่หน้าร้าน (ฟรีค่าจัดส่ง 0 บาท)';
  } else if (!hasPinnedLocation) {
    shippingFee = 0;
    discountNote = '📍 รอคำนวณค่าจัดส่ง กรุณากดดึงพิกัด GPS หรือแตะปักหมุดบนแผนที่';
  } else {
    if (subtotal >= 1000) {
      if (distKm <= 10) {
        shippingFee = 0;
        discountNote = '🎉 ยอดซื้อครบ 1,000 บาท ฟรีค่าจัดส่ง 10 กิโลเมตรแรก!';
      } else {
        const extraKm = distKm - 10;
        shippingFee = Math.ceil(extraKm * 10);
        discountNote = `🎉 ยอดครบ 1,000 บาท ฟรี 10 กม. แรก (ส่วนเกิน ${extraKm.toFixed(1)} กม. × 10 บาท = ${shippingFee} บาท)`;
      }
    } else if (subtotal >= 350) {
      if (distKm <= 5) {
        shippingFee = 0;
        discountNote = '🎉 ยอดซื้อครบ 350 บาท ฟรีค่าจัดส่ง 5 กิโลเมตรแรก!';
      } else {
        const extraKm = distKm - 5;
        shippingFee = Math.ceil(extraKm * 10);
        discountNote = `🎉 ยอดครบ 350 บาท ฟรี 5 กม. แรก (ส่วนเกิน ${extraKm.toFixed(1)} กม. × 10 บาท = ${shippingFee} บาท)`;
      }
    } else {
      shippingFee = Math.ceil(distKm * 10);
      discountNote = `💡 ยอดไม่ถึง 350 บาท คิดค่าจัดส่งตามระยะทาง (${distKm.toFixed(1)} กม. × 10 บาท = ${shippingFee} บาท)`;
    }
  }

  // คำนวณส่วนลดจากคูปอง (ถ้ามี)
  let discountAmount = 0;
  let couponLabel = '';

  if (appliedCoupon) {
    if (appliedCoupon.type === 'shipping') {
      discountAmount = shippingFee;
      shippingFee = 0;
      couponLabel = `${appliedCoupon.code} (ส่งฟรี)`;
    } else if (appliedCoupon.type === 'percent') {
      let rawPercentDisc = Math.round(subtotal * (appliedCoupon.percent / 100));
      const maxCap = Number(appliedCoupon.maxDiscount || 0);
      if (maxCap > 0 && rawPercentDisc > maxCap) {
        rawPercentDisc = maxCap;
      }
      discountAmount = Math.min(subtotal, rawPercentDisc);
      couponLabel = `${appliedCoupon.code} (-${appliedCoupon.percent}%${maxCap > 0 ? ` สูงสุด ${maxCap} บาท` : ''})`;
    } else if (appliedCoupon.type === 'fixed') {
      discountAmount = Math.min(subtotal, appliedCoupon.amount);
      couponLabel = `${appliedCoupon.code} (-${appliedCoupon.amount} บาท)`;
    }
  }

  const grandTotal = Math.max(0, subtotal - discountAmount + shippingFee);

  // อัปเดตแถวคูปองใน Banner
  const couponRow = document.getElementById('checkoutCouponRow');
  const couponCodeLabel = document.getElementById('checkoutCouponCodeLabel');
  const couponDiscountText = document.getElementById('checkoutCouponDiscountText');
  if (couponRow) {
    if (appliedCoupon && discountAmount > 0) {
      couponRow.style.display = 'flex';
      if (couponCodeLabel) couponCodeLabel.textContent = couponLabel;
      if (couponDiscountText) couponDiscountText.textContent = `-${discountAmount.toLocaleString()} บาท`;
    } else {
      couponRow.style.display = 'none';
    }
  }

  const subtotalEl = document.getElementById('checkoutSubtotalText');
  if (subtotalEl) subtotalEl.textContent = `${subtotal.toLocaleString()} บาท`;

  const totalItemQty = cart.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
  const itemCountEl = document.getElementById('checkoutItemCountText');
  if (itemCountEl) itemCountEl.textContent = `${totalItemQty.toLocaleString()} รายการ`;

  // อัปเดตป้ายสรุปวิธีรับสินค้าและวิธีชำระเงินในกล่องสรุปยอดจุดเดียว
  const pillShipping = document.getElementById('summaryPillShipping');
  const pillPayment = document.getElementById('summaryPillPayment');
  if (pillShipping) {
    pillShipping.textContent = shippingOption === 'รับหน้าร้าน'
      ? '🏪 รับที่ร้าน (ฟรีค่าส่ง 0฿)'
      : (hasPinnedLocation ? `🛵 ให้ร้านจัดส่ง (~${distKm} กม.)` : '🛵 ให้ร้านจัดส่ง (รอปักหมุด)');
  }
  if (pillPayment) {
    const selectedPaymentVal = document.querySelector('input[name="paymentMethod"]:checked')?.value || 'โอนจ่าย';
    if (selectedPaymentVal === 'ปลายทาง') {
      const codTypeVal = document.querySelector('input[name="codType"]:checked')?.value || 'ปลายทางโอน';
      pillPayment.textContent = `📦 เก็บเงินปลายทาง (${codTypeVal})`;
    } else if (selectedPaymentVal === 'จ่ายเงินหน้าร้าน') {
      pillPayment.textContent = '🏪 ชำระเงินที่หน้าร้าน';
    } else {
      pillPayment.textContent = '🏦 โอนเงินผ่านบัญชีธนาคาร';
    }
  }

  const feeEl = document.getElementById('checkoutShippingFeeText');
  if (feeEl) {
    if (shippingOption === 'จัดส่ง' && !hasPinnedLocation && (!appliedCoupon || appliedCoupon.type !== 'shipping')) {
      feeEl.innerHTML = '<span style="color: #fbbf24; font-size: 13px;">รอคำนวณค่าจัดส่ง กรุณาปักหมุด</span>';
    } else if (shippingFee === 0) {
      feeEl.innerHTML = '<span style="color: #4ade80;">ฟรี 0 บาท</span>';
    } else {
      feeEl.textContent = `${shippingFee.toLocaleString()} บาท`;
    }
  }

  const fSub = document.getElementById('footerSubtotalText');
  const fShip = document.getElementById('footerShippingText');
  const fDiscRow = document.getElementById('footerDiscountRow');
  const fDiscText = document.getElementById('footerDiscountText');
  const fGrandLabel = document.getElementById('footerGrandTotalLabel');
  const fGrand = document.getElementById('footerGrandTotalText');
  if (fSub) fSub.textContent = `${subtotal.toLocaleString()} บาท`;
  if (fShip) {
    if (shippingOption === 'จัดส่ง' && !hasPinnedLocation && (!appliedCoupon || appliedCoupon.type !== 'shipping')) {
      fShip.innerHTML = '<span style="color: #d97706;">รอคำนวณค่าส่ง (กรุณาปักหมุด)</span>';
    } else if (shippingFee === 0) {
      fShip.innerHTML = '<span style="color: #16a34a; font-weight: 700;">ฟรี 0 บาท</span>';
    } else {
      fShip.textContent = `${shippingFee.toLocaleString()} บาท`;
    }
  }
  if (fDiscRow && fDiscText) {
    if (appliedCoupon && discountAmount > 0) {
      fDiscRow.style.display = 'flex';
      fDiscText.textContent = `-${discountAmount.toLocaleString()} บาท`;
    } else {
      fDiscRow.style.display = 'none';
    }
  }
  if (fGrandLabel) {
    fGrandLabel.textContent = (appliedCoupon && discountAmount > 0) ? 'ราคาหลังหักส่วนลด' : 'ยอดรวมสุทธิ';
  }
  if (fGrand) {
    fGrand.textContent = (shippingOption === 'จัดส่ง' && !hasPinnedLocation && (!appliedCoupon || appliedCoupon.type !== 'shipping'))
      ? `${Math.max(0, subtotal - discountAmount).toLocaleString()} บาท`
      : `${grandTotal.toLocaleString()} บาท`;
  }

  const discountEl = document.getElementById('checkoutDiscountNote');
  if (discountEl) {
    discountEl.textContent = discountNote;
    discountEl.style.color = (shippingOption === 'จัดส่ง' && !hasPinnedLocation) ? '#fbbf24' : '#4ade80';
  }

  const checkoutItemsList = document.getElementById('checkoutItemsList');
  if (checkoutItemsList) {
    if (cart.length === 0) {
      checkoutItemsList.innerHTML = '<div style="font-size: 14px; color: #94a3b8; text-align: center;">ไม่มีสินค้าในตะกร้า</div>';
    } else {
      checkoutItemsList.innerHTML = '';
      cart.forEach(item => {
        const itemTotal = item.price * item.qty;
        checkoutItemsList.innerHTML += `
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; font-size: 13.5px; margin-bottom: 8px; line-height: 1.35;">
            <div style="color: #e2e8f0; flex: 1; min-width: 0; word-break: break-word;">
              <span style="font-weight: 500;">${item.name}</span>
              <span style="color: #94a3b8; font-size: 12.5px; margin-left: 5px; white-space: nowrap;">x${item.qty}</span>
            </div>
            <div style="color: #ffffff; font-weight: 600; white-space: nowrap; flex-shrink: 0;">${itemTotal.toLocaleString()} บาท</div>
          </div>
        `;
      });
    }
  }

  const isShippingPendingPin = shippingOption === 'จัดส่ง' && !hasPinnedLocation;
  updateCheckoutSubmitState(subtotal, grandTotal, shippingOption === 'จัดส่ง' && !hasPinnedLocation);
  const totalEl = document.getElementById('checkoutTotalText');
  if (totalEl) {
    if (isShippingPendingPin) {
      totalEl.textContent = `ค่าสินค้า ${subtotal.toLocaleString()} บาท (รอคำนวณค่าส่ง)`;
    } else {
      totalEl.textContent = shippingOption === 'จัดส่ง'
        ? `${grandTotal.toLocaleString()} บาท (รวมค่าจัดส่งแล้ว)`
        : `${grandTotal.toLocaleString()} บาท`;
    }
  }

  renderNextRoundBanner();
  renderCheckoutShippingInvitation(subtotal, shippingOption, distKm, hasPinnedLocation);
  renderCartShippingProgress(subtotal, { shippingFee, grandTotal });
  return {
    subtotal: subtotal,
    shippingFee: shippingFee,
    discountAmount: discountAmount,
    couponCode: appliedCoupon ? appliedCoupon.code : '',
    grandTotal: grandTotal,
    distanceKm: distKm
  };
}

function openCheckoutModal() {
  const snackbar = document.getElementById('cartActionSnackbar');
  if (snackbar) snackbar.classList.remove('show');
  const checkoutModal = document.getElementById('checkoutModal');
  syncActivePromoCodes();
  if (resumeCheckoutAfterShopping) {
    resumeCheckoutAfterShopping = false;
    toggleShippingFields();
    checkoutModal.classList.add('show');
    lockBodyScroll();
    showShippingTierOffer();
    setTimeout(() => initMapPicker(), 450);
    return;
  }
  renderQuickCouponChips();

  // รีเซ็ตระยะทางและพิกัดเริ่มต้นก่อนตรวจสอบที่อยู่ เพื่อไม่ให้แสดงส่งฟรี 0 บาททั้งที่ยังไม่ปักหมุด
  const initDistInput = document.getElementById('deliveryDistance');
  if (initDistInput) initDistInput.value = 0;
  const initDistText = document.getElementById('deliveryDistanceText');
  if (initDistText) initDistText.textContent = 'ยังไม่ได้ปักหมุด';
  const initGpsLink = document.getElementById('gpsLocationLink');
  if (initGpsLink) initGpsLink.value = '';

  // Prefill default info from member profile (กรองเบอร์ปลอม เช่น 001 ทิ้ง และดึงจากหน้าโปรไฟล์หรือแคชสำรองหากยังว่าง)
  const fallbackName = currentMemberInfo.displayName || document.getElementById('displayName')?.textContent?.trim() || '';
  const fallbackPhoneRaw = currentMemberInfo.phone || document.getElementById('phone')?.value?.trim() || localStorage.getItem('user_phone_default') || '';
  document.getElementById('checkoutName').value = (fallbackName && fallbackName !== 'กำลังโหลด...') ? fallbackName : '';
  const initialCheckoutPhone = fallbackPhoneRaw && isValidThaiPhone(fallbackPhoneRaw) ? formatThaiPhoneNumber(fallbackPhoneRaw) : '';
  document.getElementById('checkoutPhone').value = initialCheckoutPhone;

  // รีเซ็ตตัวเลือกช่องทางการรับสินค้า
  const defaultShippingOption = document.querySelector('input[name="shippingOption"][value="จัดส่ง"]');
  if (defaultShippingOption) defaultShippingOption.checked = true;

  // รีเซ็ตการสั่งล่วงหน้า
  const defaultDeliveryType = document.querySelector('input[name="deliveryType"][value="ทันที"]');
  if (defaultDeliveryType) defaultDeliveryType.checked = true;
  const preorderTimeSection = document.getElementById('preorderTimeSection');
  if (preorderTimeSection) preorderTimeSection.style.display = 'none';
  const preorderTimeSelect = document.getElementById('preorderTime');
  if (preorderTimeSelect) preorderTimeSelect.value = '';
  const preorderDateInput = document.getElementById('preorderDate');
  if (preorderDateInput) {
    const localDate = new Date();
    const year = localDate.getFullYear();
    const month = String(localDate.getMonth() + 1).padStart(2, '0');
    const day = String(localDate.getDate()).padStart(2, '0');
    preorderDateInput.value = `${year}-${month}-${day}`;
  }

  // Reset address label
  const addressLabelInput = document.getElementById('addressLabel');
  if (addressLabelInput) addressLabelInput.value = '';

  // Reset map marker
  if (mapMarker && mapInstance) {
    mapInstance.removeLayer(mapMarker);
    mapMarker = null;
  }
  const instructionOverlay = document.getElementById('mapInstructionOverlay');
  if (instructionOverlay) instructionOverlay.classList.remove('hidden');

  // โหลดที่อยู่ที่บันทึกไว้
  const savedAddresses = getSavedAddresses();
  renderSavedAddresses(); // Render always so it shows up in the DOM

  if (savedAddresses.length > 0) {
    selectedSavedAddressIndex = 0; // Default to first saved address
    setTimeout(() => { selectSavedAddress(0); }, 50);
  } else {
    selectedSavedAddressIndex = -1;
    // หากไม่มีที่อยู่เซฟใน LocalStorage ให้ลองดึงจาก member profile ในฐานข้อมูล D1
    if (currentMemberInfo.gpsLocation) {
      document.getElementById('gpsLocationLink').value = currentMemberInfo.gpsLocation;
      document.getElementById('checkoutAddressDetails').value = currentMemberInfo.addressDetails || '';
      const addressLabelInput = document.getElementById('addressLabel');
      if (addressLabelInput) addressLabelInput.value = currentMemberInfo.addressLabel || '';

      const gpsLocation = currentMemberInfo.gpsLocation;
      const coords = parseCoords(gpsLocation);
      if (coords) {
        document.getElementById('locationStatus').textContent = `📍 ใช้ที่อยู่จากโปรไฟล์ (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
        document.getElementById('locationStatus').className = 'location-status-badge success';
        // เติมพิกัดลงแผนที่หลังจากแผนที่โหลดเสร็จ
        setTimeout(() => {
          updateMapPin(coords.lat, coords.lng, true);
        }, 500);
      } else {
        document.getElementById('locationStatus').textContent = `📍 ใช้ที่อยู่จากโปรไฟล์ (ไม่มีพิกัดแผนที่)`;
        document.getElementById('locationStatus').className = 'location-status-badge success';
      }
    } else {
      document.getElementById('gpsLocationLink').value = '';
      document.getElementById('locationStatus').textContent = 'ยังไม่ได้ปักหมุดตำแหน่งที่ตั้ง';
      document.getElementById('locationStatus').className = 'location-status-badge';
      document.getElementById('checkoutAddressDetails').value = '';
      const addressLabelInput = document.getElementById('addressLabel');
      if (addressLabelInput) addressLabelInput.value = '';
    }
  }

  toggleShippingFields();
  checkoutModal.classList.add('show');
  lockBodyScroll();
  showShippingTierOffer();

  // สร้าง/รีเฟรช Map Picker หลังจาก modal แสดงเสร็จ
  setTimeout(() => {
    initMapPicker();
  }, 450);
}

function closeCheckoutModal() {
  const checkoutModal = document.getElementById('checkoutModal');
  if (checkoutModal) checkoutModal.classList.remove('show');
  unlockBodyScroll();
}

function backToCartFromCheckout() {
  if (checkoutSubmitting) return;
  resumeCheckoutAfterShopping = true;
  closeCheckoutModal();
  openCartModal();
}

function renderCheckoutShippingInvitation(subtotal, shippingOption, distanceKm, hasPin) {
  const box = document.getElementById('checkoutShippingInvitation');
  const message = document.getElementById('checkoutShippingInvitationText');
  if (!box || !message) return;
  const target = subtotal < 350 ? 350 : subtotal < 1000 && (!hasPin || distanceKm > 5) ? 1000 : 0;
  const show = cart.length > 0 && shippingOption === 'จัดส่ง' && appliedCoupon?.type !== 'shipping' && target > 0;
  box.hidden = !show;
  if (show) {
    const freeKm = target === 350 ? 5 : 10;
    message.textContent = `ซื้อเพิ่มอีก ${(target - subtotal).toLocaleString()} บาท ส่งฟรี ${freeKm} กม. แรก (ส่วนเกิน กม. ละ 10 บาท) หรือสั่งยอดนี้ต่อได้เลย`;
  }
}

function continueShoppingFromCheckout() {
  if (checkoutSubmitting) return;
  resumeCheckoutAfterShopping = true;
  closeCheckoutModal();
  closeCartModal();
}
window.continueShoppingFromCheckout = continueShoppingFromCheckout;

function checkoutPendingStep() {
  if (!cart.length) return 'เพิ่มสินค้าลงตะกร้าก่อน';
  const pickup = document.querySelector('input[name="shippingOption"]:checked')?.value === 'รับหน้าร้าน';
  if (!pickup) {
    const pin = document.getElementById('gpsLocationLink')?.value || '';
    const distance = Number(document.getElementById('deliveryDistance')?.value) || 0;
    if (!parseCoords(pin) && distance <= 0) return 'ปักหมุดเพื่อคำนวณค่าส่ง';
  }
  const deliveryType = document.querySelector('input[name="deliveryType"]:checked')?.value;
  if (!deliveryType) return 'เลือกรอบเวลารับสินค้า';
  if (deliveryType === 'ล่วงหน้า') {
    const date = document.getElementById('preorderDate')?.value;
    const time = document.getElementById('preorderTime')?.value;
    if (!date || !DELIVERY_ROUNDS.includes(time)) return 'เลือกวันและรอบเวลา';
    if (!(new Date(`${date}T${time}:00+07:00`) > new Date())) return 'เลือกรอบเวลาใหม่ รอบเดิมผ่านแล้ว';
  }
  if (!document.getElementById('checkoutName')?.value.trim()) return 'กรอกชื่อผู้รับสินค้า';
  if (!isValidThaiPhone(cleanPhoneNumber(document.getElementById('checkoutPhone')?.value || ''))) return 'กรอกเบอร์โทรศัพท์ให้ถูกต้อง';
  if (!pickup) {
    if (!document.getElementById('checkoutAddressDetails')?.value.trim()) return 'กรอกรายละเอียดที่อยู่';
    if (selectedSavedAddressIndex === -1 && !document.getElementById('addressLabel')?.value.trim()) return 'ตั้งชื่อที่อยู่จัดส่ง';
  }
  return '';
}

function updateCheckoutSubmitState(subtotal, grandTotal, pendingShipping) {
  if (checkoutSubmitting || couponValidationInFlight) return;
  const pending = checkoutPendingStep();
  const button = document.getElementById('btnSubmitOrder');
  if (button) {
    button.disabled = Boolean(pending);
    button.classList.toggle('btn-gray-disabled', Boolean(pending));
  }
  const label = document.getElementById('btnSubmitText');
  if (label) label.textContent = pending || 'ยืนยันการสั่งซื้อ';
  const price = document.getElementById('btnSubmitPrice');
  if (price) price.textContent = pendingShipping
    ? `ค่าสินค้า ${subtotal.toLocaleString()} บาท (ยังไม่รวมค่าส่ง)`
    : pending ? '' : `${grandTotal.toLocaleString()} บาท${document.querySelector('input[name="shippingOption"]:checked')?.value === 'จัดส่ง' ? ' · รวมค่าจัดส่งแล้ว' : ''}`;
}

function validateCheckoutForm() {
  const rawPhone = document.getElementById('checkoutPhone')?.value.trim() || '';
  const cleanPhone = cleanPhoneNumber(rawPhone);
  const isPhoneValid = isValidThaiPhone(cleanPhone);
  const phoneInputEl = document.getElementById('checkoutPhone');
  const phoneErrorEl = document.getElementById('checkoutPhoneError');

  // ตรวจสอบและแสดงแจ้งเตือนสถานะเบอร์โทร
  if (phoneInputEl) {
    if (cleanPhone.length > 0 && !isPhoneValid) {
      phoneInputEl.style.borderColor = '#ef4444';
      if (phoneErrorEl) {
        phoneErrorEl.style.display = 'block';
        phoneErrorEl.textContent = '* กรุณาระบุเบอร์โทรศัพท์ 10 หลักที่ถูกต้อง (ขึ้นต้นด้วย 0 เช่น 08X-XXX-XXXX)';
      }
    } else {
      phoneInputEl.style.borderColor = '';
      if (phoneErrorEl) phoneErrorEl.style.display = 'none';
    }
  }

  calculateCheckoutTotal();
}

async function fetchMemberInfo(userId) {
  // 1. โหลดจาก Cache ก่อนทันที (0ms) เพื่อ prefill ฟอร์มโดยไม่รอ server
  try {
    const cached = localStorage.getItem('member_info_cache');
    if (cached) {
      const cachedInfo = JSON.parse(cached);
      if (cachedInfo && cachedInfo.userId === userId) {
        currentMemberInfo = {
          displayName: cachedInfo.displayName || '',
          phone: cachedInfo.phone || '',
          gpsLocation: cachedInfo.gpsLocation || '',
          addressDetails: cachedInfo.addressDetails || '',
          addressLabel: cachedInfo.addressLabel || ''
        };
        const nameInput = document.getElementById('checkoutName');
        const phoneInput = document.getElementById('checkoutPhone');
        if (nameInput && !nameInput.value) nameInput.value = currentMemberInfo.displayName;
        if (phoneInput && !phoneInput.value && isValidThaiPhone(currentMemberInfo.phone)) {
          phoneInput.value = formatThaiPhoneNumber(currentMemberInfo.phone);
        }
      }
    }
  } catch (e) { }

  // 2. ดึงข้อมูลจริงจาก Server เบื้องหลัง แล้วอัปเดต cache
  try {
    const res = await fetch(`${GOOGLE_SCRIPT_URL}?userId=${userId}&_t=${Date.now()}`);
    const data = await res.json();
    if (data.status === 'success' && data.found) {
      currentMemberInfo = {
        displayName: data.displayName || '',
        phone: data.phone || '',
        gpsLocation: data.gpsLocation || '',
        addressDetails: data.addressDetails || '',
        addressLabel: data.addressLabel || ''
      };

      // ซิงค์ saved addresses จากฐานข้อมูล D1 ลง LocalStorage เพื่อให้ลูกค้ามีที่อยู่ใช้บนทุกอุปกรณ์
      if (data.savedAddresses) {
        try {
          const remoteSaved = JSON.parse(data.savedAddresses);
          if (Array.isArray(remoteSaved)) {
            const localSaved = getSavedAddresses();
            const merged = [...localSaved];
            remoteSaved.forEach(remoteAddr => {
              const isDuplicate = merged.some(localAddr =>
                localAddr.gpsLocation === remoteAddr.gpsLocation &&
                localAddr.addressDetails === remoteAddr.addressDetails
              );
              if (!isDuplicate) {
                merged.push(remoteAddr);
              }
            });
            if (merged.length > 3) {
              merged.splice(3);
            }
            localStorage.setItem('saved_addresses', JSON.stringify(merged));
          }
        } catch (err) {
          console.error("Error parsing remote saved addresses:", err);
        }
      }

      // บันทึก cache ใหม่
      localStorage.setItem('member_info_cache', JSON.stringify({
        userId,
        displayName: currentMemberInfo.displayName,
        phone: currentMemberInfo.phone,
        gpsLocation: currentMemberInfo.gpsLocation,
        addressDetails: currentMemberInfo.addressDetails,
        addressLabel: currentMemberInfo.addressLabel
      }));

      // อัปเดต form fields
      const nameInput = document.getElementById('checkoutName');
      const phoneInput = document.getElementById('checkoutPhone');
      if (nameInput) nameInput.value = currentMemberInfo.displayName;
      if (phoneInput && isValidThaiPhone(currentMemberInfo.phone)) {
        phoneInput.value = formatThaiPhoneNumber(currentMemberInfo.phone);
      }
      validateCheckoutForm();
    }
  } catch (e) {
    console.error('Error fetching member info:', e);
  }
}

async function sendOrderFlexMessage(orderId, name, phone, totalPrice, cartItems = [], deliveryType = 'ทันที', preorderTime = '', shippingOption = 'จัดส่ง', subtotal = 0, shippingFee = 0, paymentMethod = '', discountAmount = 0, couponCode = '') {
  const calcSubtotal = subtotal || cartItems.reduce((acc, item) => acc + (Number(item.price || 0) * Number(item.qty || 1)), 0);
  const calcShippingFee = shippingOption === 'รับหน้าร้าน' ? 0 : (shippingFee || Math.max(0, totalPrice - calcSubtotal));

  // สร้างรายการสินค้าสำหรับ Flex Message (พร้อมรูป และรายละเอียด)
  const itemBoxes = cartItems.map(item => {
    const itemPrice = Number(item.price || 0);
    const itemQty = Number(item.qty || 1);
    const itemTotal = itemPrice * itemQty;
    return {
      type: "box",
      layout: "horizontal",
      margin: "md",
      spacing: "md",
      contents: [
        {
          type: "box",
          layout: "vertical",
          contents: [
            {
              type: "text",
              text: String(item.name || 'สินค้า'),
              size: "sm",
              wrap: true,
              weight: "bold",
              color: "#1e293b"
            },
            {
              type: "box",
              layout: "horizontal",
              margin: "xs",
              contents: [
                {
                  type: "text",
                  text: `x${itemQty}  •  ฿${itemPrice.toLocaleString()}`,
                  size: "xs",
                  color: "#64748b",
                  flex: 3
                },
                {
                  type: "text",
                  text: `฿${itemTotal.toLocaleString()}`,
                  size: "xs",
                  weight: "bold",
                  color: "#0f172a",
                  align: "end",
                  flex: 2
                }
              ]
            }
          ]
        }
      ]
    };
  });

  const flexPayload = {
    type: "flex",
    altText: `🛒 คำสั่งซื้อใหม่ ${orderId}`,
    contents: {
      type: "bubble",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#10b981",
        paddingAll: "16px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: "🛒 คำสั่งซื้อใหม่",
                weight: "bold",
                size: "xl",
                color: "#ffffff",
                flex: 4
              },
              {
                type: "text",
                text: "รอพนักงานยืนยันสินค้า",
                size: "xs",
                color: "#ffffff",
                weight: "bold",
                align: "end",
                flex: 2
              }
            ]
          },
          {
            type: "text",
            text: `เลขที่: ${orderId}`,
            size: "xs",
            color: "#d1fae5",
            margin: "xs"
          }
        ]
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "lg",
        spacing: "md",
        contents: [
          {
            type: "box",
            layout: "vertical",
            backgroundColor: "#f8fafc",
            cornerRadius: "md",
            paddingAll: "md",
            spacing: "xs",
            contents: [
              {
                type: "box",
                layout: "horizontal",
                contents: [
                  { type: "text", text: "👤 ผู้รับ", size: "xs", color: "#64748b", flex: 2 },
                  { type: "text", text: String(name || '-'), size: "xs", color: "#0f172a", weight: "bold", flex: 4 }
                ]
              },
              {
                type: "box",
                layout: "horizontal",
                contents: [
                  { type: "text", text: "📞 เบอร์ติดต่อ", size: "xs", color: "#64748b", flex: 2 },
                  { type: "text", text: String(phone || '-'), size: "xs", color: "#0f172a", weight: "bold", flex: 4 }
                ]
              },
              {
                type: "box",
                layout: "horizontal",
                contents: [
                  { type: "text", text: "🚚 การรับสินค้า", size: "xs", color: "#64748b", flex: 2 },
                  { type: "text", text: shippingOption === 'รับหน้าร้าน' ? "🏪 รับสินค้าเองที่หน้าร้าน" : "🚚 จัดส่งตามที่อยู่", size: "xs", color: "#059669", weight: "bold", flex: 4 }
                ]
              },
              {
                type: "box",
                layout: "horizontal",
                contents: [
                  { type: "text", text: "🕒 เวลาจัดส่ง/รับ", size: "xs", color: "#64748b", flex: 2 },
                  { type: "text", text: deliveryType === 'ล่วงหน้า' ? `🕒 สั่งล่วงหน้า (${preorderTime} น.)` : "🚀 ส่งทันที (ด่วนที่สุด)", size: "xs", color: "#dc2626", weight: "bold", flex: 4, wrap: true }
                ]
              },
              {
                type: "box",
                layout: "horizontal",
                contents: [
                  { type: "text", text: "💳 ชำระเงินโดย :", size: "xs", color: "#64748b", flex: 2 },
                  { type: "text", text: paymentMethod || "-", size: "xs", color: "#0f172a", weight: "bold", flex: 4, wrap: true }
                ]
              }
            ]
          },
          { type: "separator", margin: "md" },
          {
            type: "text",
            text: "📦 รายการสินค้าที่สั่งซื้อ",
            weight: "bold",
            size: "sm",
            color: "#334155",
            margin: "sm"
          },
          ...itemBoxes,
          { type: "separator", margin: "md" },
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: "รวมค่าสินค้า", size: "sm", color: "#64748b", flex: 3 },
              { type: "text", text: `฿${calcSubtotal.toLocaleString()}`, size: "sm", color: "#0f172a", align: "end", flex: 3 }
            ]
          },
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: "ค่าจัดส่ง", size: "sm", color: "#64748b", flex: 3 },
              { type: "text", text: calcShippingFee > 0 ? `฿${calcShippingFee.toLocaleString()}` : "ฟรี (฿0)", size: "sm", color: calcShippingFee > 0 ? "#0f172a" : "#16a34a", weight: "bold", align: "end", flex: 3 }
            ]
          },
          ...(discountAmount > 0 ? [{
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `🎟️ ส่วนลดคูปอง (${couponCode})`, size: "sm", color: "#e11d48", flex: 4 },
              { type: "text", text: `-฿${discountAmount.toLocaleString()}`, size: "sm", color: "#e11d48", weight: "bold", align: "end", flex: 2 }
            ]
          }] : []),
          { type: "separator", margin: "sm" },
          {
            type: "box",
            layout: "horizontal",
            margin: "md",
            contents: [
              { type: "text", text: "ยอดเงินรวมสุทธิ", size: "md", color: "#0f172a", weight: "bold", flex: 3 },
              { type: "text", text: `฿${totalPrice.toLocaleString()}`, size: "xl", color: "#10b981", weight: "bold", align: "end", flex: 3 }
            ]
          }
        ]
      },
      footer: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#f8fafc",
        paddingAll: "12px",
        contents: [
          {
            type: "text",
            text: "✨ ทางร้านกำลังตรวจสอบรายการออเดอร์ กรุณารอสักครู่ครับ 🙏",
            size: "xs",
            color: "#64748b",
            wrap: true,
            align: "center"
          }
        ]
      }
    }
  };

  try {
    await liff.sendMessages([flexPayload]);
  } catch (err) {
    console.error("Error sending order Flex Message:", err);
    let itemsText = cartItems.map(item => {
      const p = Number(item.price || 0);
      const q = Number(item.qty || 1);
      return `• ${item.name}\n  จำนวน: ${q} ชิ้น (฿${(p * q).toLocaleString()})`;
    }).join('\n');

    const formattedText =
      `━━━━━━━━━━━━━━━━━━━\n` +
      `🛒  คำสั่งซื้อใหม่ (รอพนักงานยืนยันสินค้า)\n` +
      `━━━━━━━━━━━━━━━━━━━\n` +
      `🧾 รหัสออเดอร์: ${orderId}\n` +
      `👤 ผู้รับ: ${name}\n` +
      `📞 เบอร์ติดต่อ: ${phone}\n` +
      `🚚 การรับสินค้า: ${shippingOption === 'รับหน้าร้าน' ? '🏪 รับสินค้าเองที่หน้าร้าน' : '🚚 จัดส่งตามที่อยู่'}\n` +
      `🕒 เวลา: ${deliveryType === 'ล่วงหน้า' ? `สั่งล่วงหน้า (${preorderTime} น.)` : '🚀 ส่งทันที'}\n\n` +
      `📦 รายการสินค้า:\n` +
      `-----------------------------------\n` +
      `${itemsText}\n` +
      `-----------------------------------\n` +
      `💵 รวมค่าสินค้า: ฿${calcSubtotal.toLocaleString()}\n` +
      `🚚 ค่าจัดส่ง: ${calcShippingFee > 0 ? '฿' + calcShippingFee.toLocaleString() : 'ฟรี (฿0)'}\n` +
      `💰 ยอดเงินรวมสุทธิ: ฿${totalPrice.toLocaleString()}\n` +
      `━━━━━━━━━━━━━━━━━━━`;

    try {
      await liff.sendMessages([{
        type: 'text',
        text: formattedText
      }]);
    } catch (err2) {
      console.error("Fallback text message also failed", err2);
    }
  }
}

// Event Listeners
if (btnCart) btnCart.addEventListener('click', openCartModal);
if (btnCloseCartModal) btnCloseCartModal.addEventListener('click', closeCartModal);
if (btnContinueShopping) btnContinueShopping.addEventListener('click', closeCartModal);
if (btnGoToCheckout) btnGoToCheckout.addEventListener('click', () => {
  closeCartModal();
  openCheckoutModal();
});
document.getElementById('btnCloseShippingTier')?.addEventListener('click', closeShippingTierOffer);
document.getElementById('btnShippingTierShopMore')?.addEventListener('click', shopMoreFromShippingOffer);
document.getElementById('btnShippingTierCheckout')?.addEventListener('click', checkoutFromShippingOffer);
if (btnCloseCheckoutModal) btnCloseCheckoutModal.addEventListener('click', closeCheckoutModal);
document.getElementById('btnBackToCart')?.addEventListener('click', backToCartFromCheckout);
document.getElementById('btnBackToCartFooter')?.addEventListener('click', backToCartFromCheckout);

// NEW: Orders Modal
const btnOrders = document.getElementById('btnOrders');
const ordersModal = document.getElementById('ordersModal');
const btnCloseOrdersModal = document.getElementById('btnCloseOrdersModal');

function openOrdersModal() {
  if (ordersModal) {
    ordersModal.classList.add('show');
    lockBodyScroll();
    loadMyOrders();
  }
}

function closeOrdersModal() {
  if (ordersModal) {
    ordersModal.classList.remove('show');
    unlockBodyScroll();
  }
}

if (btnOrders) btnOrders.addEventListener('click', openOrdersModal);
if (btnCloseOrdersModal) {
  btnCloseOrdersModal.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeOrdersModal();
  });
}

setupSafeModalBackdrop(ordersModal, closeOrdersModal);

async function loadMyOrders() {
  const ordersBody = document.getElementById('ordersModalBody');
  if (!ordersBody) return;

  // ฟังก์ชันแยกสำหรับวาด UI
  const renderOrdersUI = (orders) => {
    // กรองข้อมูลตามแท็บปัจจุบัน
    let displayOrders = orders;
    if (currentOrderTab === 'fav') {
      displayOrders = orders.filter(o => favoriteOrderIds.some(fav => String(fav) === String(o.orderId)));
    }

    if (displayOrders && displayOrders.length > 0) {
      ordersBody.innerHTML = '';
      displayOrders.forEach(order => {
        const rawStatus = String(order.status || 'รอตรวจสอบ').trim();
        const displayStatus = normalizeCustomerOrderStatus(rawStatus);
        let statusColor = '#64748b';
        if (rawStatus === 'รอตรวจสอบ' || rawStatus === 'กำลังตรวจสอบออเดอร์' || rawStatus === 'รอตรวจของ') statusColor = '#f59e0b';
        else if (rawStatus === 'รอการยืนยัน' || rawStatus === 'รอลูกค้ายืนยัน') statusColor = '#ea580c';
        else if (rawStatus === 'รอชำระเงิน' || rawStatus === 'รอชำระ') statusColor = '#2563eb';
        else if (rawStatus === 'ชำระเงิน' || rawStatus === 'รอตรวจสลิป' || rawStatus === 'รอตรวจเงิน') statusColor = '#0284c7';
        else if (rawStatus === 'ชำระแล้ว' || rawStatus === 'กำลังจัดเตรียมสินค้า' || rawStatus === 'ต้องส่งรอบถัดไป' || rawStatus === 'ยืนยันแล้ว' || rawStatus === 'จัดส่งแล้ว' || rawStatus === 'กำลังจัดส่ง' || rawStatus === 'จัดส่งสำเร็จ') statusColor = '#10b981';
        else if (rawStatus === 'ยกเลิก') statusColor = '#ef4444';

        const dateObj = new Date(order.timestamp);
        const dateStr = !isNaN(dateObj.getTime()) ? dateObj.toLocaleString('th-TH') : order.timestamp;
        const isFav = favoriteOrderIds.some(fav => String(fav) === String(order.orderId));

        // ข้อ 11: หลังจากสถานะจัดเตรียมสินค้าเป็นต้นไป ไม่ต้องแสดงรายการสินค้าให้รกหน้าจอ
        const hideItemsStatuses = ['กำลังจัดเตรียมสินค้า', 'เตรียมออเดอร์', 'จัดเตรียมสินค้าพร้อมส่ง', 'ต้องส่งรอบถัดไป', 'ชำระแล้ว', 'กำลังจัดส่ง', 'จัดส่งแล้ว', 'จัดส่งสำเร็จ', 'ยืนยันแล้ว'];
        const shouldHideItems = hideItemsStatuses.includes(rawStatus);

        let itemsHtml = '';
        if (!shouldHideItems) {
          if (order.items && order.items.length > 0) {
            itemsHtml = order.items.map(item => `
              <div style="display: flex; justify-content: space-between; margin-bottom: 4px; font-size: 0.85em;">
                <span style="color: var(--text-main); flex: 1;">${item.name}</span>
                <span style="color: var(--text-light); width: 45px; text-align: right;">x${item.qty}</span>
              </div>
            `).join('');
          } else {
            itemsHtml = `<div style="font-size: 0.85em; color: var(--text-light);">ไม่มีรายละเอียดสินค้า</div>`;
          }
        }

        // ข้อ 10: แสดงยอดโอนสุทธิและ QR Code สำหรับโอนเงินอย่างชัดเจนเมื่ออยู่ในสถานะรอยืนยัน/รอชำระเงิน
        const isWaitingCustomerConfirm = (rawStatus === 'รอการยืนยัน' || rawStatus === 'รอลูกค้ายืนยัน');
        const isWaitingPayment = (rawStatus === 'รอชำระเงิน' || rawStatus === 'รอชำระ' || rawStatus === 'ชำระเงิน');
        const totalNum = Number(order.totalPrice || 0);
        const qrImgUrl = `https://promptpay.io/${SHOP_PROMPTPAY_ID}/${totalNum}.png`;

        let paymentActionBoxHtml = '';
        if (isWaitingCustomerConfirm) {
          paymentActionBoxHtml = `
            <div style="width: 100%; margin-top: 12px; background: #fff7ed; border: 1.5px solid #fdba74; border-radius: 10px; padding: 12px;">
              <div style="font-weight: 700; font-size: 13.5px; color: #c2410c; margin-bottom: 6px;">⚠️ ร้านค้าแจ้งปรับรายการสินค้า กรุณายืนยันออเดอร์</div>
              <div style="font-size: 13px; color: #7c2d12; margin-bottom: 10px;">ยอดชำระสุทธิใหม่: <strong style="font-size: 16px; color: #ea580c;">${totalNum.toLocaleString()} บาท</strong></div>
              <div style="display: flex; gap: 8px;">
                <button type="button" onclick="window.customerConfirmModifiedOrder('${order.orderId}')" style="flex: 2; padding: 9px 12px; border-radius: 8px; border: none; background: #16a34a; color: #fff; font-weight: 700; cursor: pointer;">✅ ยืนยันรับออเดอร์ (${totalNum.toLocaleString()} บาท)</button>
                <button type="button" onclick="window.customerCancelModifiedOrder('${order.orderId}')" style="flex: 1; padding: 9px 12px; border-radius: 8px; border: 1px solid #ef4444; background: #fff; color: #ef4444; font-weight: 700; cursor: pointer;">❌ ยกเลิก</button>
              </div>
            </div>
          `;
        } else if (isWaitingPayment && !order.slipUrl) {
          paymentActionBoxHtml = `
            <div style="width: 100%; margin-top: 12px; background: #eff6ff; border: 1.5px solid #93c5fd; border-radius: 10px; padding: 12px; text-align: center;">
              <div style="font-weight: 700; font-size: 14px; color: #1d4ed8; margin-bottom: 4px;">💳 ยอดโอนชำระสุทธิ: <span style="font-size: 18px; color: #dc2626;">${totalNum.toLocaleString()} บาท</span></div>
              <div style="font-size: 12px; color: #475569; margin-bottom: 8px;">สแกน QR PromptPay (${SHOP_PROMPTPAY_ID}) แล้วแนบสลิปที่นี่หรือส่งในแชท LINE ได้เลยครับ</div>
              <img src="${qrImgUrl}" alt="PromptPay QR" style="width: 150px; height: 150px; object-fit: contain; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; padding: 6px; margin: 0 auto 10px auto; display: block;" />
              <input type="file" accept="image/*" id="slipFileInput_${order.orderId}" style="display: none;" onchange="window.uploadOrderSlipFromHistory('${order.orderId}', this)" />
              <button type="button" id="btnUploadSlip_${order.orderId}" onclick="document.getElementById('slipFileInput_${order.orderId}').click()" style="width: 100%; padding: 9px 14px; border-radius: 8px; border: none; background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); color: #ffffff; font-weight: 700; font-size: 13px; cursor: pointer; box-shadow: 0 2px 6px rgba(2, 132, 199, 0.25);">
                📸 แนบสลิปโอนเงินที่นี่ได้เลย
              </button>
            </div>
          `;
        }

        const itemsJsonStr = encodeURIComponent(JSON.stringify(order.items || []));

        const row = document.createElement('div');
        row.className = 'cart-item';
        row.style.flexDirection = 'column';
        row.style.alignItems = 'flex-start';
        row.innerHTML = `
          <div style="display: flex; justify-content: space-between; width: 100%; margin-bottom: 8px; align-items: center; gap: 8px;">
            <span style="font-weight: bold; color: var(--text-main);">${order.orderId}</span>
            <span style="color: ${statusColor}; font-weight: bold; font-size: 0.85em; background: ${statusColor}15; padding: 3px 10px; border-radius: 12px; text-align: right;">${displayStatus}</span>
          </div>
          <div style="display: flex; justify-content: space-between; width: 100%; font-size: 0.9em; color: var(--text-light);">
            <span>${dateStr}</span>
            <span style="font-weight: 700; color: var(--primary-color); font-size: 1.05em;">ยอดสุทธิ ${Number(order.totalPrice || 0).toLocaleString()} บาท</span>
          </div>
          
          ${!shouldHideItems ? `
          <!-- รายละเอียดสินค้า -->
          <div style="width: 100%; margin-top: 12px; background: #f8fafc; padding: 10px; border-radius: 8px; border: 1px solid #e2e8f0;">
            <div style="font-weight: 600; font-size: 0.9em; margin-bottom: 8px; color: #475569;">รายการสินค้า:</div>
            ${itemsHtml}
          </div>
          ` : ''}

          ${paymentActionBoxHtml}

          <!-- ติดตามสถานะคำสั่งซื้อแบบ Visual Timeline Stepper -->
          ${renderOrderTimeline(order.status)}
          
          <!-- ปุ่ม Action -->
          <div style="display: flex; gap: 8px; width: 100%; margin-top: 12px;">
            <button onclick="toggleFavoriteOrder('${order.orderId}')" style="flex: 1; padding: 8px; border-radius: 8px; border: 1px solid ${isFav ? '#f59e0b' : '#cbd5e1'}; background: ${isFav ? '#fffbeb' : '#ffffff'}; color: ${isFav ? '#f59e0b' : '#64748b'}; font-weight: bold; cursor: pointer; transition: all 0.2s;">
              ${isFav ? '⭐ โปรด' : '☆ ถูกใจ'}
            </button>
            <button onclick="reorderItems('${itemsJsonStr}')" style="flex: 2; padding: 8px; border-radius: 8px; border: none; background: var(--primary-color); color: white; font-weight: bold; cursor: pointer;">
              🛒 สั่งเซ็ตนี้อีกครั้ง
            </button>
          </div>
        `;
        ordersBody.appendChild(row);
      });

      const closeBottomDiv = document.createElement('div');
      closeBottomDiv.style.textAlign = 'center';
      closeBottomDiv.style.width = '100%';
      closeBottomDiv.style.paddingTop = '10px';
      closeBottomDiv.innerHTML = `
        <button type="button" class="btn-close-modal-bottom" onclick="closeOrdersModal()">
          ✕ ปิดหน้าต่างประวัติคำสั่งซื้อ
        </button>
      `;
      ordersBody.appendChild(closeBottomDiv);
    } else {
      ordersBody.innerHTML = `
        <div style="text-align: center; padding: 40px 20px; color: var(--text-light);">
          ${currentOrderTab === 'fav' ? 'คุณยังไม่มีรายการสั่งซื้อโปรด' : 'ไม่พบประวัติการสั่งซื้อของคุณ'}
        </div>
      `;
    }
  };

  // 1. โหลดจาก Cache ขึ้นมาแสดงก่อนทันที (0 วินาที)
  let hasCache = false;
  try {
    const cachedStr = localStorage.getItem('myOrdersCache');
    if (cachedStr) {
      const cachedOrders = JSON.parse(cachedStr);
      if (cachedOrders && cachedOrders.length > 0) {
        renderOrdersUI(cachedOrders);
        hasCache = true;
      }
    }
  } catch (e) { }

  if (!hasCache) {
    ordersBody.innerHTML = `
      <div style="text-align: center; padding: 40px 20px; color: var(--text-light);">
        กำลังโหลดประวัติการสั่งซื้อ...
      </div>
    `;
  }

  // 2. ดึงข้อมูลจริงจาก Server เบื้องหลังเพื่ออัปเดตสถานะ
  let userId = 'web-test-user';
  if (liff.isLoggedIn()) {
    try {
      const profile = await liff.getProfile();
      userId = profile.userId;
    } catch (e) {
      console.error(e);
    }
  }

  try {
    const res = await fetch(`${GOOGLE_SCRIPT_URL}?action=getMyOrders&userId=${userId}&_t=${Date.now()}`);
    const data = await res.json();

    if (data.status === 'success') {
      // เซฟทับ Cache ด้วยข้อมูลใหม่สุด
      localStorage.setItem('myOrdersCache', JSON.stringify(data.orders || []));
      if (typeof window.updateTrackOrdersBadge === 'function') {
        window.updateTrackOrdersBadge();
      }
      if (typeof renderFrequentPurchasesBar === 'function') {
        renderFrequentPurchasesBar();
      }
      // วาด UI ใหม่อีกรอบ
      renderOrdersUI(data.orders);
    }
  } catch (error) {
    if (!hasCache) {
      ordersBody.innerHTML = `
        <div style="text-align: center; padding: 40px 20px; color: #ef4444;">
          เกิดข้อผิดพลาดในการโหลดข้อมูล
        </div>
      `;
    }
    console.error('Error fetching orders:', error);
  }
}

// ========================
// REORDER & FAVORITES LOGIC
// ========================
window.toggleFavoriteOrder = function (orderId) {
  const strOrderId = String(orderId);
  if (favoriteOrderIds.some(fav => String(fav) === strOrderId)) {
    favoriteOrderIds = favoriteOrderIds.filter(id => String(id) !== strOrderId);
  } else {
    favoriteOrderIds.push(strOrderId);
  }
  localStorage.setItem('favoriteOrderIds', JSON.stringify(favoriteOrderIds));
  // Re-render UI
  const cachedStr = localStorage.getItem('myOrdersCache');
  if (cachedStr) {
    try {
      const cachedOrders = JSON.parse(cachedStr);
      // Since renderOrdersUI is inside loadMyOrders and might not be globally accessible, 
      // we can just call loadMyOrders() again to refresh, which will hit the cache instantly.
      loadMyOrders();
    } catch (e) { }
  }
};

let reorderPreviewItems = [];
let reorderPreviewLoading = false;
window.reorderItems = async function (itemsJsonStr) {
  if (reorderPreviewLoading) return;
  const modal = document.getElementById('reorderPreviewModal');
  const body = document.getElementById('reorderPreviewBody');
  const footer = document.getElementById('reorderPreviewFooter');
  if (!modal || !body || !footer) return;
  modal.classList.add('show');
  body.textContent = 'กำลังตรวจสอบราคาและสต็อกล่าสุด...';
  footer.replaceChildren();
  reorderPreviewItems = [];
  reorderPreviewLoading = true;
  try {
    const items = JSON.parse(decodeURIComponent(itemsJsonStr));
    if (!Array.isArray(items) || items.length === 0) throw new Error('ไม่พบรายการสินค้า');
    const response = await fetch(`${GOOGLE_SCRIPT_URL}?action=getProducts`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('โหลดข้อมูลไม่สำเร็จ');
    const data = await response.json();
    if (data.status !== 'success' || !Array.isArray(data.products) || !data.products.length) throw new Error('ไม่พบข้อมูลล่าสุด');
    PRODUCTS = sanitizeProductList(data.products);
    body.replaceChildren();
    const requests = new Map();
    items.forEach(item => {
      const key = String(item.id);
      const previous = requests.get(key);
      const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
      requests.set(key, { ...item, qty: qty + (previous?.qty || 0) });
    });
    let total = 0;
    requests.forEach(item => {
      const product = PRODUCTS.find(p => String(p.id) === String(item.id));
      const existing = cart.find(p => String(p.id) === String(item.id));
      const stock = product?.stock === undefined || product?.stock === null || product?.stock === '' ? null : Math.max(0, Math.floor(Number(product.stock) || 0));
      const available = product && isProductInStock(product) && Number(product.price) > 0;
      const qty = available ? Math.min(item.qty, stock === null ? item.qty : Math.max(0, stock - (existing?.qty || 0))) : 0;
      const row = document.createElement('div');
      row.className = 'reorder-preview-item';
      row.textContent = `${product?.name || item.name} — ${available ? `${Number(product.price).toLocaleString()} บาท · ${stock === null ? 'พร้อมขาย (ไม่ระบุจำนวนสต็อก)' : `สต็อก ${stock}`}` : 'ไม่พร้อมขาย'} · เพิ่ม ${qty} จากที่สั่งเดิม ${item.qty}${qty < item.qty && available ? ' (จำกัดตามสต็อกและจำนวนในตะกร้า)' : ''}`;
      body.appendChild(row);
      if (qty > 0) {
        reorderPreviewItems.push({ product, qty });
        total += Number(product.price) * qty;
      }
    });
    const note = document.createElement('p');
    note.textContent = `เพิ่มรายการรวม ${total.toLocaleString()} บาท (ยังไม่รวมค่าจัดส่ง) · เก็บสินค้าเดิมในตะกร้าไว้`;
    footer.appendChild(note);
    const confirm = document.createElement('button');
    confirm.className = 'btn-primary';
    confirm.textContent = 'ยืนยันเพิ่มลงตะกร้า';
    confirm.disabled = !reorderPreviewItems.length;
    confirm.onclick = () => {
      confirm.disabled = true;
      reorderPreviewItems.forEach(({ product, qty }) => addToCart(product, qty));
      reorderPreviewItems = [];
      modal.classList.remove('show');
      closeOrdersModal();
      openCartModal();
    };
    footer.appendChild(confirm);
  } catch (e) {
    console.error("Reorder failed:", e);
    body.textContent = 'ตรวจสอบราคาและสต็อกล่าสุดไม่ได้ กรุณาปิดแล้วลองสั่งซ้ำอีกครั้ง';
  } finally {
    reorderPreviewLoading = false;
  }
};

const tabAllOrders = document.getElementById('tabAllOrders');
const tabFavOrders = document.getElementById('tabFavOrders');

if (tabAllOrders && tabFavOrders) {
  tabAllOrders.addEventListener('click', () => {
    currentOrderTab = 'all';
    tabAllOrders.style.color = 'var(--primary-color)';
    tabAllOrders.style.borderBottom = '2px solid var(--primary-color)';
    tabFavOrders.style.color = '#64748b';
    tabFavOrders.style.borderBottom = '2px solid transparent';
    loadMyOrders();
  });

  tabFavOrders.addEventListener('click', () => {
    currentOrderTab = 'fav';
    tabFavOrders.style.color = 'var(--primary-color)';
    tabFavOrders.style.borderBottom = '2px solid var(--primary-color)';
    tabAllOrders.style.color = '#64748b';
    tabAllOrders.style.borderBottom = '2px solid transparent';
    loadMyOrders();
  });
}

// Cart & Checkout Modal Safe Backdrop Close
setupSafeModalBackdrop(cartModal, closeCartModal);
setupSafeModalBackdrop(checkoutModal, closeCheckoutModal);

// ตำแหน่งพิกัดร้านเกื้อกูลกัน (Default Store Location)
const STORE_LOCATION = { lat: 15.7256381, lng: 100.1131528 };

// คำนวณระยะทางทรงกลม (Haversine Formula) เป็นกิโลเมตร
function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // รัศมีโลก (กม.)
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// แยกพิกัด lat, lng จาก URL หรือ String
function parseCoords(urlOrStr) {
  if (!urlOrStr) return null;
  const match = urlOrStr.match(/q=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (match) {
    return { lat: parseFloat(match[1]), lng: parseFloat(match[2]) };
  }
  const match2 = urlOrStr.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (match2) {
    return { lat: parseFloat(match2[1]), lng: parseFloat(match2[2]) };
  }
  return null;
}

// GPS Location + Interactive Map Pin Dropping
let mapInstance = null;
let mapMarker = null;
let storeMarker = null;
let mapInitialized = false;

// สร้าง Custom Icon สำหรับหมุดบนแผนที่
function createMapPinIcon() {
  return L.divIcon({
    className: 'pin-marker',
    html: `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="48" viewBox="0 0 36 48" fill="none">
      <path d="M18 0C8.06 0 0 8.06 0 18c0 13.5 18 30 18 30s18-16.5 18-30C36 8.06 27.94 0 18 0z" fill="#388BC2"/>
      <circle cx="18" cy="18" r="8" fill="white"/>
      <circle cx="18" cy="18" r="4" fill="#388BC2"/>
    </svg>`,
    iconSize: [36, 48],
    iconAnchor: [18, 48],
    popupAnchor: [0, -48]
  });
}

// อัปเดตตำแหน่งหมุดบนแผนที่ + คำนวณระยะทางอัตโนมัติจากร้าน + แสดงสถานะ
function updateMapPin(lat, lng, flyTo = true) {
  const gpsLinkInput = document.getElementById('gpsLocationLink');
  const statusBadge = document.getElementById('locationStatus');
  const instructionOverlay = document.getElementById('mapInstructionOverlay');

  const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
  gpsLinkInput.value = mapUrl;

  // คำนวณระยะทางอัตโนมัติจากร้านเกื้อกูลกันถึงตำแหน่งจัดส่ง
  const rawDistance = calculateHaversineDistance(STORE_LOCATION.lat, STORE_LOCATION.lng, lat, lng);
  const calcDistance = rawDistance < 0.1 ? 0.1 : Math.round(rawDistance * 10) / 10;

  const distInput = document.getElementById('deliveryDistance');
  if (distInput) {
    distInput.value = calcDistance;
  }
  const distText = document.getElementById('deliveryDistanceText');
  if (distText) {
    distText.textContent = `${calcDistance} กม.`;
  }

  statusBadge.textContent = `📍 ปักหมุดจัดส่งสำเร็จ (${lat.toFixed(5)}, ${lng.toFixed(5)}) • ระยะทาง ~${calcDistance} กม. จากร้าน`;
  statusBadge.className = 'location-status-badge success';

  // คำนวณสรุปยอดสั่งซื้อใหม่ตามระยะทางจริงทันที
  calculateCheckoutTotal();

  // ซ่อนข้อความคำแนะนำบนแผนที่
  if (instructionOverlay) {
    instructionOverlay.classList.add('hidden');
  }

  try {
    if (mapInstance) {
      if (mapMarker) {
        mapMarker.setLatLng([lat, lng]);
      } else {
        mapMarker = L.marker([lat, lng], {
          icon: createMapPinIcon(),
          draggable: true
        }).addTo(mapInstance);

        // ลากหมุดเพื่อย้ายตำแหน่ง
        mapMarker.on('dragend', function (e) {
          const pos = e.target.getLatLng();
          updateMapPin(pos.lat, pos.lng, false);
        });

        mapMarker.bindPopup('<b>📍 ตำแหน่งจัดส่งของคุณ</b><br>ลากหมุดเพื่อปรับตำแหน่ง').openPopup();
      }

      if (flyTo) {
        mapInstance.flyTo([lat, lng], 16, { duration: 0.25 });
      }
    }
  } catch (mapErr) {
    console.error("Leaflet Map Error: ", mapErr);
  }

  validateCheckoutForm();
}

// สร้างแผนที่ Leaflet ตอนเปิด Checkout Modal
function initMapPicker() {
  const mapContainer = document.getElementById('mapPicker');
  if (!mapContainer) return;

  // ถ้าแผนที่ถูกสร้างแล้ว ให้ invalidateSize เพื่อแก้ปัญหาขนาด
  if (mapInstance) {
    setTimeout(() => {
      mapInstance.invalidateSize();
    }, 300);
    return;
  }

  // ตำแหน่งเริ่มต้นเป็นตำแหน่งร้านเกื้อกูลกัน ( Default Store Location )
  const defaultLat = STORE_LOCATION.lat;
  const defaultLng = STORE_LOCATION.lng;

  mapInstance = L.map('mapPicker', {
    center: [defaultLat, defaultLng],
    zoom: 15,
    zoomControl: true,
    attributionControl: false
  });

  // ใช้ OpenStreetMap Tiles (ฟรี)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19
  }).addTo(mapInstance);

  // ปักหมุดประจำตำแหน่งร้านเกื้อกูลกัน (Store Marker)
  const storeMarkerIcon = L.divIcon({
    className: 'store-marker-badge',
    html: `<div style="background: #16a34a; color: white; padding: 4px 8px; border-radius: 12px; font-weight: bold; font-size: 11px; white-space: nowrap; box-shadow: 0 2px 6px rgba(0,0,0,0.3); border: 2px solid white;">🏪 ร้านเกื้อกูลกัน</div>`,
    iconSize: [110, 30],
    iconAnchor: [55, 15]
  });
  storeMarker = L.marker([defaultLat, defaultLng], { icon: storeMarkerIcon, zIndexOffset: 1000 }).addTo(mapInstance);
  storeMarker.bindPopup('<b>🏪 ร้านเกื้อกูลกัน (จุดเริ่มต้นจัดส่ง)</b><br>วัตถุดิบอาหาร กาแฟ เบเกอรี่');

  // คลิกบนแผนที่เพื่อปักหมุดจัดส่ง
  mapInstance.on('click', function (e) {
    updateMapPin(e.latlng.lat, e.latlng.lng, false);
  });

  mapInitialized = true;

  // Fix ขนาดแผนที่หลังจาก modal แสดงเสร็จ
  setTimeout(() => {
    mapInstance.invalidateSize();
  }, 400);
}

// ปุ่ม GPS ดึงพิกัดปัจจุบัน + แสดงบนแผนที่
if (btnGetLocation) {
  btnGetLocation.addEventListener('click', () => {
    const statusBadge = document.getElementById('locationStatus');

    statusBadge.textContent = '📍 กำลังดึงพิกัด GPS...';
    statusBadge.className = 'location-status-badge';

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude;
          const lng = position.coords.longitude;
          updateMapPin(lat, lng, true);
        },
        (error) => {
          console.error('Geolocation error:', error);
          let errorMsg = 'ไม่สามารถดึงตำแหน่งได้';
          if (error.code === error.PERMISSION_DENIED) {
            errorMsg = 'ถูกปฏิเสธการเข้าถึงพิกัด GPS (กรุณาเปิดสิทธิ์ในเครื่องโทรศัพท์)';
          }
          statusBadge.textContent = `⚠️ ${errorMsg}`;
          statusBadge.className = 'location-status-badge';
          validateCheckoutForm();
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    } else {
      statusBadge.textContent = '⚠️ อุปกรณ์นี้ไม่รองรับการดึงพิกัด GPS';
      validateCheckoutForm();
    }
  });
}

// ========================================================
// ระบบพิมพ์ค้นหาสถานที่เพื่อปักหมุดบนแผนที่ (Map Place Search)
// ========================================================
const mapPlaceSearchInput = document.getElementById('mapPlaceSearchInput');
const btnMapPlaceSearch = document.getElementById('btnMapPlaceSearch');
const btnClearMapSearch = document.getElementById('btnClearMapSearch');
const mapPlaceSearchResults = document.getElementById('mapPlaceSearchResults');
let mapPlaceSearchTimer = null;
let lastMapSearchResults = [];

function selectSearchedPlace(index) {
  const item = lastMapSearchResults[index];
  if (!item) return;

  const lat = parseFloat(item.lat);
  const lng = parseFloat(item.lon);
  if (isNaN(lat) || isNaN(lng)) return;

  // เลื่อนแผนที่และปักหมุดไปยังสถานที่ที่เลือกทันที
  if (!mapInstance) {
    initMapPicker();
  }
  updateMapPin(lat, lng, true);

  const placeName = item.display_name || item.name || '';
  const shortName = item.name || (placeName.split(',')[0] || '').trim();

  const statusBadge = document.getElementById('locationStatus');
  if (statusBadge && shortName) {
    const distVal = document.getElementById('deliveryDistance')?.value || '0';
    statusBadge.textContent = `📍 ปักหมุด: ${shortName} • ระยะทาง ~${distVal} กม. จากร้าน`;
    statusBadge.className = 'location-status-badge success';
  }

  // หากช่องรายละเอียดที่อยู่ยังว่างอยู่ ให้ช่วยเติมชื่อสถานที่เบื้องต้นให้ลูกค้าแก้ไขต่อได้ง่ายขึ้น
  const addrInput = document.getElementById('checkoutAddressDetails');
  if (addrInput && !addrInput.value.trim() && shortName) {
    addrInput.value = shortName + ' ';
  }

  if (mapPlaceSearchInput && shortName) {
    mapPlaceSearchInput.value = shortName;
  }
  if (mapPlaceSearchResults) {
    mapPlaceSearchResults.style.display = 'none';
  }
  validateCheckoutForm();
}
window.selectSearchedPlace = selectSearchedPlace;

async function performMapPlaceSearch(rawQuery) {
  const query = (rawQuery || '').trim();
  if (!mapPlaceSearchResults) return;

  if (!query) {
    mapPlaceSearchResults.style.display = 'none';
    mapPlaceSearchResults.innerHTML = '';
    return;
  }

  // 1. ตรวจสอบก่อนว่าลูกค้าวางพิกัด Lat, Lng หรือลิงก์ Google Maps โดยตรงหรือไม่
  const directCoords = parseCoords(query);
  if (directCoords && !isNaN(directCoords.lat) && !isNaN(directCoords.lng)) {
    if (!mapInstance) initMapPicker();
    updateMapPin(directCoords.lat, directCoords.lng, true);
    mapPlaceSearchResults.style.display = 'none';
    return;
  }

  mapPlaceSearchResults.style.display = 'block';
  mapPlaceSearchResults.innerHTML = `
    <div style="padding: 12px 14px; font-size: 13px; color: #64748b; display: flex; align-items: center; gap: 8px;">
      <span>⏳</span> กำลังค้นหาสถานที่ "${query}"...
    </div>
  `;

  try {
    // ค้นหาโดยให้ความสำคัญกับพื้นที่ใกล้ร้านเกื้อกูลกัน (จ.นครสวรรค์) ก่อน และรองรับทั่วประเทศไทย
    const viewbox = `${STORE_LOCATION.lng - 0.35},${STORE_LOCATION.lat + 0.35},${STORE_LOCATION.lng + 0.35},${STORE_LOCATION.lat - 0.35}`;
    const urlNear = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=th&accept-language=th&viewbox=${viewbox}&q=${encodeURIComponent(query)}`;

    const res = await fetch(urlNear, {
      headers: { 'Accept': 'application/json' }
    });
    let data = await res.json();

    // หากไม่พบ และคำค้นยังไม่มีคำว่า นครสวรรค์ ให้ลองค้นหาพ่วงจังหวัดนครสวรรค์ให้อัตโนมัติ
    if ((!Array.isArray(data) || data.length === 0) && !query.includes('นครสวรรค์')) {
      const urlLocalFallback = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=th&accept-language=th&q=${encodeURIComponent(query + ' นครสวรรค์')}`;
      const res2 = await fetch(urlLocalFallback, { headers: { 'Accept': 'application/json' } });
      data = await res2.json();
    }

    if (!Array.isArray(data) || data.length === 0) {
      mapPlaceSearchResults.innerHTML = `
        <div style="padding: 14px; font-size: 13px; color: #dc2626; text-align: center;">
          ไม่พบสถานที่ "${query}"<br>
          <span style="font-size: 12px; color: #64748b;">ลองพิมพ์ชื่อตำบล/ถนน/สถานที่สำคัญใกล้เคียง หรือแตะปักหมุดบนแผนที่</span>
        </div>
      `;
      return;
    }

    // เรียงผลลัพธ์โดยเอาสถานที่ที่อยู่ใกล้ร้านเกื้อกูลกันขึ้นก่อน
    data.forEach(item => {
      item._distKm = calculateHaversineDistance(
        STORE_LOCATION.lat,
        STORE_LOCATION.lng,
        parseFloat(item.lat),
        parseFloat(item.lon)
      );
    });
    data.sort((a, b) => a._distKm - b._distKm);

    lastMapSearchResults = data;

    mapPlaceSearchResults.innerHTML = data.map((item, idx) => {
      const fullTitle = item.display_name || '';
      const parts = fullTitle.split(',').map(s => s.trim()).filter(Boolean);
      const mainTitle = item.name || parts[0] || 'สถานที่';
      const subTitle = parts.slice(1, 5).join(', ');
      const distTxt = item._distKm < 0.1 ? '0.1' : (Math.round(item._distKm * 10) / 10);

      return `
        <div onclick="selectSearchedPlace(${idx})"
          style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; cursor: pointer; display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; transition: background 0.15s;"
          onmouseover="this.style.background='#f0f9ff'" onmouseout="this.style.background='#ffffff'">
          <div style="flex: 1; min-width: 0;">
            <div style="font-size: 13.5px; font-weight: 700; color: #0f172a; display: flex; align-items: center; gap: 5px;">
              <span>📍</span>
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${mainTitle}</span>
            </div>
            <div style="font-size: 11.5px; color: #64748b; margin-top: 2px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">
              ${subTitle || fullTitle}
            </div>
          </div>
          <span style="font-size: 11px; font-weight: 700; color: #15803d; background: #f0fdf4; border: 1px solid #bbf7d0; padding: 3px 7px; border-radius: 99px; white-space: nowrap; flex-shrink: 0;">
            ~${distTxt} กม.
          </span>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Map place search error:', err);
    mapPlaceSearchResults.innerHTML = `
      <div style="padding: 12px 14px; font-size: 13px; color: #dc2626;">
        ⚠️ ไม่สามารถค้นหาสถานที่ได้ในขณะนี้ กรุณาลองใหม่หรือแตะปักหมุดบนแผนที่
      </div>
    `;
  }
}

if (mapPlaceSearchInput) {
  mapPlaceSearchInput.addEventListener('input', (e) => {
    const val = e.target.value;
    if (btnClearMapSearch) {
      btnClearMapSearch.style.display = val.trim().length > 0 ? 'block' : 'none';
    }
    if (mapPlaceSearchTimer) clearTimeout(mapPlaceSearchTimer);
    if (val.trim().length >= 2) {
      mapPlaceSearchTimer = setTimeout(() => {
        performMapPlaceSearch(val);
      }, 450);
    } else if (mapPlaceSearchResults) {
      mapPlaceSearchResults.style.display = 'none';
    }
  });

  mapPlaceSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (mapPlaceSearchTimer) clearTimeout(mapPlaceSearchTimer);
      performMapPlaceSearch(mapPlaceSearchInput.value);
    }
  });
}

if (btnMapPlaceSearch) {
  btnMapPlaceSearch.addEventListener('click', () => {
    if (mapPlaceSearchTimer) clearTimeout(mapPlaceSearchTimer);
    performMapPlaceSearch(mapPlaceSearchInput ? mapPlaceSearchInput.value : '');
  });
}

if (btnClearMapSearch) {
  btnClearMapSearch.addEventListener('click', () => {
    if (mapPlaceSearchInput) {
      mapPlaceSearchInput.value = '';
      mapPlaceSearchInput.focus();
    }
    btnClearMapSearch.style.display = 'none';
    if (mapPlaceSearchResults) {
      mapPlaceSearchResults.style.display = 'none';
      mapPlaceSearchResults.innerHTML = '';
    }
  });
}


// Checkout input validations
const checkoutName = document.getElementById('checkoutName');
const checkoutPhone = document.getElementById('checkoutPhone');
const checkoutAddressDetails = document.getElementById('checkoutAddressDetails');
const preorderDateInput = document.getElementById('preorderDate');
const preorderTimeSelect = document.getElementById('preorderTime');
const preorderTimeSection = document.getElementById('preorderTimeSection');

if (preorderDateInput) {
  const localDate = new Date();
  const year = localDate.getFullYear();
  const month = String(localDate.getMonth() + 1).padStart(2, '0');
  const day = String(localDate.getDate()).padStart(2, '0');
  const localTodayStr = `${year}-${month}-${day}`;
  preorderDateInput.min = localTodayStr;
  preorderDateInput.value = localTodayStr;
}

// จัดการการสลับรูปแบบการจัดส่ง (จัดส่ง / รับหน้าร้าน)
document.querySelectorAll('input[name="shippingOption"]').forEach(radio => {
  radio.addEventListener('change', () => {
    toggleShippingFields();
  });
});

// จัดการการแสดงตัวเลือกย่อยของช่องทางการชำระเงิน (COD) และอัปเดตกล่องสรุปยอดในจุดเดียว
document.querySelectorAll('input[name="paymentMethod"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    const codSubOptions = document.getElementById('codSubOptions');
    if (e.target.value === 'ปลายทาง') {
      if (codSubOptions) codSubOptions.style.display = 'flex';
    } else {
      if (codSubOptions) codSubOptions.style.display = 'none';
    }
    calculateCheckoutTotal();
  });
});

// จัดการการแสดงช่องกรอกยอดเงินสำหรับ COD แต่ละประเภท
document.querySelectorAll('input[name="codType"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    const cashInput = document.getElementById('codCashChangeInput');
    const mixInput = document.getElementById('codMixedInput');
    if (cashInput) cashInput.style.display = (e.target.value === 'ชำระเงินสดเตรียมเงินทอน') ? 'block' : 'none';
    if (mixInput) mixInput.style.display = (e.target.value === 'โอนเงินผสมเงินสด') ? 'flex' : 'none';
    calculateCheckoutTotal();
  });
});

// จัดการการสลับรูปแบบการสั่งซื้อ (ส่งทันที / สั่งล่วงหน้า)
document.querySelectorAll('input[name="deliveryType"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    if (e.target.value === 'ล่วงหน้า') {
      if (preorderTimeSection) preorderTimeSection.style.display = 'block';
    } else {
      if (preorderTimeSection) preorderTimeSection.style.display = 'none';
    }
    validateCheckoutForm();
  });
});

if (checkoutName) checkoutName.addEventListener('input', validateCheckoutForm);
if (checkoutPhone) {
  checkoutPhone.addEventListener('input', (e) => {
    e.target.value = formatThaiPhoneNumber(e.target.value);
    validateCheckoutForm();
  });
}
if (checkoutAddressDetails) checkoutAddressDetails.addEventListener('input', validateCheckoutForm);
const addressLabelEl = document.getElementById('addressLabel');
if (addressLabelEl) addressLabelEl.addEventListener('input', validateCheckoutForm);
if (preorderDateInput) preorderDateInput.addEventListener('change', validateCheckoutForm);
if (preorderTimeSelect) preorderTimeSelect.addEventListener('change', validateCheckoutForm);

// Helper: ไฮไลต์และเลื่อนหน้าจอไปยังช่องที่ยังไม่ได้กรอกข้อมูลในหน้าชำระเงิน
function highlightAndScrollToCheckoutField(targetEl) {
  if (!targetEl) return;
  try {
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const prevBorder = targetEl.style.borderColor;
    const prevShadow = targetEl.style.boxShadow;
    const prevBg = targetEl.style.backgroundColor;

    targetEl.style.borderColor = '#ef4444';
    targetEl.style.boxShadow = '0 0 0 4px rgba(239, 68, 68, 0.25)';
    targetEl.style.backgroundColor = '#fff5f5';

    setTimeout(() => {
      if (typeof targetEl.focus === 'function') {
        targetEl.focus({ preventScroll: true });
      }
    }, 350);

    const clearHighlight = () => {
      targetEl.style.borderColor = prevBorder;
      targetEl.style.boxShadow = prevShadow;
      targetEl.style.backgroundColor = prevBg;
      targetEl.removeEventListener('input', clearHighlight);
      targetEl.removeEventListener('change', clearHighlight);
    };
    targetEl.addEventListener('input', clearHighlight);
    targetEl.addEventListener('change', clearHighlight);
  } catch (e) { }
}

// Submit Order to Cloudflare API / Server
if (btnSubmitOrder) {
  btnSubmitOrder.addEventListener('click', async () => {
    if (checkoutSubmitting || couponValidationInFlight) return;
    if (appliedCoupon) {
      const previousCoupon = JSON.stringify(appliedCoupon);
      couponValidationInFlight = true;
      btnSubmitOrder.disabled = true;
      const label = document.getElementById('btnSubmitText');
      if (label) label.textContent = 'กำลังตรวจสอบโค้ดส่วนลด...';
      let synced;
      try { synced = await syncActivePromoCodes(); }
      finally {
        couponValidationInFlight = false;
        calculateCheckoutTotal();
      }
      if (!synced || JSON.stringify(appliedCoupon) !== previousCoupon) {
        alert('โค้ดส่วนลดมีการเปลี่ยนแปลงหรือยังตรวจสอบไม่ได้ กรุณาตรวจสอบยอดใหม่ก่อนยืนยันอีกครั้ง');
        return;
      }
    }
    if (checkoutPendingStep()) {
      validateCheckoutForm();
      return;
    }
    const name = checkoutName.value.trim();
    const rawPhone = checkoutPhone.value.trim();
    const cleanPhone = cleanPhoneNumber(rawPhone);
    const isPhoneValid = isValidThaiPhone(cleanPhone);
    const phone = cleanPhone;

    const shippingOption = document.querySelector('input[name="shippingOption"]:checked')?.value || 'จัดส่ง';
    let rawAddressDetails = checkoutAddressDetails ? checkoutAddressDetails.value.trim() : '';
    const addressLabelInputEl = document.getElementById('addressLabel');
    let rawAddressLabel = addressLabelInputEl ? addressLabelInputEl.value.trim() : '';

    // ตรวจสอบความครบถ้วนของข้อมูล พร้อมเก็บ Element แรกที่ยังไม่ได้กรอกเพื่อเลื่อนหน้าจอพาไปทันที
    let missingFields = [];
    let firstMissingEl = null;

    if (!name) {
      missingFields.push('ชื่อผู้รับสินค้า');
      if (!firstMissingEl) firstMissingEl = checkoutName;
    }
    if (!rawPhone) {
      missingFields.push('เบอร์โทรศัพท์ติดต่อ');
      if (!firstMissingEl) firstMissingEl = checkoutPhone;
    } else if (!isPhoneValid) {
      missingFields.push('เบอร์โทรศัพท์ติดต่อให้ครบ 10 หลัก (เช่น 081-234-5678)');
      if (!firstMissingEl) firstMissingEl = checkoutPhone;
    }

    const deliveryTypeCheck = document.querySelector('input[name="deliveryType"]:checked')?.value || 'ทันที';
    if (deliveryTypeCheck === 'ล่วงหน้า') {
      const pDateEl = document.getElementById('preorderDate');
      const pTimeEl = document.getElementById('preorderTime');
      const pDate = pDateEl?.value;
      const pTime = pTimeEl?.value;
      if (!pDate) {
        missingFields.push('วันที่ต้องการสั่งล่วงหน้า');
        if (!firstMissingEl) firstMissingEl = pDateEl;
      }
      if (!pTime) {
        missingFields.push('รอบเวลาจัดส่ง (09:00, 13:00 หรือ 16:30 น.)');
        if (!firstMissingEl) firstMissingEl = pTimeEl;
      } else if (pDate && (!DELIVERY_ROUNDS.includes(pTime) || !(new Date(`${pDate}T${pTime}:00+07:00`) > new Date()))) {
        missingFields.push('กรุณาเลือกรอบเวลาในอนาคต รอบที่เลือกผ่านไปแล้ว');
        if (!firstMissingEl) firstMissingEl = pTimeEl;
      }
    }

    if (shippingOption === 'จัดส่ง') {
      // ถ้าเป็นฟอร์มเพิ่มที่อยู่ใหม่ แต่ถูกซ่อนอยู่ ให้เปิดแสดงขึ้นมาก่อน
      const newAddressSec = document.getElementById('newAddressSection');
      const gpsValCheck = document.getElementById('gpsLocationLink')?.value.trim() || '';
      const distValCheck = parseFloat(document.getElementById('deliveryDistance')?.value || '0') || 0;
      const hasValidPin = Boolean(parseCoords(gpsValCheck)) || distValCheck > 0;

      if (!hasValidPin) {
        if (newAddressSec && newAddressSec.style.display === 'none') {
          newAddressSec.style.display = 'block';
          setTimeout(() => { initMapPicker(); }, 250);
        }
        missingFields.push('ปักหมุดตำแหน่งจัดส่ง (กดปุ่ม "📡 ดึงตำแหน่งปัจจุบันผ่าน GPS" หรือแตะปักหมุดบนแผนที่เพื่อคำนวณค่าจัดส่ง)');
        if (!firstMissingEl) firstMissingEl = document.getElementById('btnGetLocation') || document.getElementById('mapPickerContainer');
      }

      if (!rawAddressDetails) {
        if (newAddressSec && newAddressSec.style.display === 'none') {
          newAddressSec.style.display = 'block';
        }
        missingFields.push('รายละเอียดที่อยู่สำหรับจัดส่ง (บ้านเลขที่ / ซอย / ถนน / จุดสังเกต)');
        if (!firstMissingEl) firstMissingEl = checkoutAddressDetails;
      }
      if (selectedSavedAddressIndex === -1 && !rawAddressLabel) {
        if (newAddressSec && newAddressSec.style.display === 'none') {
          newAddressSec.style.display = 'block';
        }
        missingFields.push('ตั้งชื่อที่อยู่นี้ (เช่น บ้าน, ที่ทำงาน)');
        if (!firstMissingEl) firstMissingEl = addressLabelInputEl;
      }
    }

    if (missingFields.length > 0) {
      alert(`⚠️ ยังกรอกข้อมูลจัดส่งไม่ครบครับ\n\nรบกวนระบุข้อมูลต่อไปนี้เพิ่มเติมนะครับ:\n• ${missingFields.join('\n• ')}\n\n(กดตกลง แล้วระบบจะเลื่อนพาไปตรงช่องที่ต้องกรอกให้ทันทีครับ)`);
      highlightAndScrollToCheckoutField(firstMissingEl);
      return;
    }
    let addressDetails = '';
    let gpsLocation = '';
    let addressLabel = '';

    if (shippingOption === 'รับหน้าร้าน') {
      addressDetails = 'รับสินค้าเองที่หน้าร้าน';
      gpsLocation = 'รับสินค้าเองที่หน้าร้าน';
      addressLabel = 'รับสินค้าเองที่หน้าร้าน';
    } else {
      addressDetails = checkoutAddressDetails.value.trim();
      gpsLocation = document.getElementById('gpsLocationLink').value.trim();
      if (selectedSavedAddressIndex !== -1) {
        const saved = getSavedAddresses();
        if (saved[selectedSavedAddressIndex]) {
          addressLabel = saved[selectedSavedAddressIndex].label || 'ที่อยู่ของฉัน';
        }
      } else {
        const addressLabelInput = document.getElementById('addressLabel');
        addressLabel = (addressLabelInput ? addressLabelInput.value.trim() : '') || 'ที่อยู่ของฉัน';
      }
    }

    let paymentMethod = document.querySelector('input[name="paymentMethod"]:checked').value;
    if (paymentMethod === 'ปลายทาง') {
      const codType = document.querySelector('input[name="codType"]:checked')?.value || 'ปลายทางโอน';
      if (codType === 'ปลายทางโอน') {
        paymentMethod = 'เก็บเงินปลายทาง (ปลายทางโอน)';
      } else if (codType === 'ชำระเงินสดเตรียมเงินทอน') {
        const cashAmt = document.getElementById('codCashAmount')?.value || '';
        paymentMethod = `เก็บเงินปลายทาง (ชำระเงินสดเตรียมเงินทอน${cashAmt ? ' - แบงค์ ' + cashAmt : ''})`;
      } else if (codType === 'โอนเงินผสมเงินสด') {
        const mixTrans = document.getElementById('codMixedTransfer')?.value || '';
        const mixCash = document.getElementById('codMixedCash')?.value || '';
        paymentMethod = `เก็บเงินปลายทาง (โอนเงินผสมเงินสด - โอน ${mixTrans} บาท, เงินสด ${mixCash} บาท)`;
      }
    }

    const totals = calculateCheckoutTotal();
    const totalAmount = totals.grandTotal;

    checkoutSubmitting = true;
    btnSubmitOrder.disabled = true;
    const btnSubmitText = document.getElementById('btnSubmitText'); if (btnSubmitText) btnSubmitText.textContent = '⏳ กำลังบันทึกคำสั่งซื้อ...'; else btnSubmitOrder.textContent = '⏳ กำลังบันทึกคำสั่งซื้อ...';

    let userId = 'web-test-user';
    let displayName = name;

    if (liff.isLoggedIn()) {
      try {
        const profile = await liff.getProfile();
        userId = profile.userId;
        displayName = profile.displayName;
      } catch (e) {
        console.error('Error getting LINE profile during checkout:', e);
      }
    }

    // สร้าง orderId จากฝั่ง Frontend ทันทีเพื่อให้ระบบตอบสนองไวที่สุด
    const now = new Date();
    const pad = (n) => n.toString().padStart(2, '0');
    const dateStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const randomNum = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
    const orderId = `ORD-${dateStr}-${randomNum}`;

    let deliveryType = document.querySelector('input[name="deliveryType"]:checked')?.value || 'ทันที';
    let preorderTimeStr = '';
    if (deliveryType === 'ล่วงหน้า') {
      const pDate = document.getElementById('preorderDate').value;
      const pTime = document.getElementById('preorderTime').value;
      preorderTimeStr = `${pDate} ${pTime}`;
    } else if (shippingOption === 'จัดส่ง') {
      const round = nextDeliveryRound();
      deliveryType = 'ล่วงหน้า';
      preorderTimeStr = `${round.date} ${round.time}`;
    }

    const note = document.getElementById('checkoutNote')?.value.trim() || '';

    const orderPayload = {
      action: 'createOrder',
      orderId: orderId,
      userId: userId,
      displayName: displayName,
      phone: phone,
      gpsLocation: gpsLocation,
      addressDetails: addressDetails,
      addressLabel: addressLabel,
      paymentMethod: paymentMethod,
      totalPrice: totals.grandTotal,
      subtotalPrice: totals.subtotal,
      shippingFee: totals.shippingFee,
      discountAmount: totals.discountAmount || 0,
      couponCode: totals.couponCode || '',
      distanceKm: totals.distanceKm,
      deliveryType: deliveryType,
      preorderTime: preorderTimeStr,
      shippingOption: shippingOption,
      note: note,
      items: cart.map(item => ({
        id: item.id,
        name: item.name,
        price: item.price,
        qty: item.qty,
        subtotal: (Number(item.price || 0) * Number(item.qty || 1))
      }))
    };

    try {
      // ใช้โหมด no-cors เพื่อไม่ต้องรอการตอบกลับที่มักจะติดปัญหา Redirect 302 ของ Google
      fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: {
          'Content-Type': 'text/plain'
        },
        body: JSON.stringify(orderPayload)
      }).catch(e => console.error("Fetch background error:", e));

      // Cache ออเดอร์ใหม่ลง LocalStorage ทันที เพื่อให้หน้าประวัติโหลดไว 0 วินาที
      try {
        const cachedStr = localStorage.getItem('myOrdersCache');
        let cachedOrders = cachedStr ? JSON.parse(cachedStr) : [];
        cachedOrders.unshift({
          timestamp: new Date().toISOString(),
          orderId: orderId,
          totalPrice: totals.grandTotal,
          status: 'รอพนักงานยืนยันสินค้า',
          items: orderPayload.items
        });
        localStorage.setItem('myOrdersCache', JSON.stringify(cachedOrders));
        if (typeof window.updateTrackOrdersBadge === 'function') {
          window.updateTrackOrdersBadge();
        }
      } catch (e) { }

      // ไม่มีการบันทึกที่อยู่อัตโนมัติอีกต่อไป ผู้ใช้ต้องกดปุ่ม "บันทึกที่อยู่นี้ทันที" เอง

      // ถือว่าสั่งซื้อสำเร็จทันที (Instant feedback) ทำให้แอพลื่นไหล ไม่ค้าง
      alert(`✅ ส่งออเดอร์ให้แอดมินตรวจสอบเรียบร้อยแล้ว!\nหมายเลขสั่งซื้อของคุณคือ: ${orderId}`);

      // ส่งข้อความ Flex Message แจ้งรายละเอียดคำสั่งซื้อในห้องแชท LINE
      if (liff.isInClient()) {
        await sendOrderFlexMessage(orderId, name, formatThaiPhoneNumber(phone), totals.grandTotal, cart, deliveryType, preorderTimeStr, shippingOption, totals.subtotal, totals.shippingFee, paymentMethod, totals.discountAmount || 0, totals.couponCode || '');
      }

      // เคลียร์คูปอง ตะกร้า และปิด Modal ทันที
      removePromoCode();
      const noteInputEl = document.getElementById('checkoutNote');
      if (noteInputEl) noteInputEl.value = '';
      clearCart();
      closeCheckoutModal();
      closeCartModal();

      // เปิดหน้าต่างประวัติคำสั่งซื้ออัตโนมัติ (หน่วงเวลาเล็กน้อยเพื่อให้ระบบส่งข้อมูลเสร็จก่อน)
      setTimeout(() => {
        openOrdersModal();
      }, 500);

    } catch (error) {
      console.error('Checkout error:', error);
      alert('❌ เกิดข้อผิดพลาดในระบบแอปพลิเคชัน กรุณาลองใหม่อีกครั้ง');
    } finally {
      checkoutSubmitting = false;
      calculateCheckoutTotal();
    }
  });
}

// Promo Code / Coupon Event Listeners
const btnApplyCoupon = document.getElementById('btnApplyCoupon');
const couponCodeInput = document.getElementById('couponCodeInput');
if (btnApplyCoupon && couponCodeInput) {
  btnApplyCoupon.addEventListener('click', () => {
    applyPromoCode(couponCodeInput.value);
  });
  couponCodeInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyPromoCode(couponCodeInput.value);
    }
  });
}

// Event Listeners (Sticky Search Bar + Clear Button)
const navSearchContainer = document.getElementById('navSearchContainer');
const navSearchInput = document.getElementById('navSearchInput');
const btnCloseNavSearch = document.getElementById('btnCloseNavSearch');
const stickySearchSection = document.getElementById('stickySearchSection');
const catalogSearchForm = document.getElementById('catalogSearchForm') || (searchInput ? searchInput.closest('.search-box') : null);
const btnClearSearch = document.getElementById('btnClearSearch');
const catalogNavbarEl = document.querySelector('#viewCatalog .navbar') || document.querySelector('.navbar');
const catalogBackToTopButton = document.getElementById('btnScrollToTop');
const catalogTopAnchor = document.getElementById('catalogTopAnchor');

function updateCatalogBackToTop() {
  if (!catalogBackToTopButton || !catalogTopAnchor) return;
  const anchorTop = catalogTopAnchor.getBoundingClientRect().top + window.scrollY;
  catalogBackToTopButton.hidden = window.scrollY - anchorTop < window.innerHeight * 0.9;
  stickySearchSection?.classList.toggle('has-back-to-top', !catalogBackToTopButton.hidden);
}

function scrollToCatalogTop() {
  if (!catalogTopAnchor) return;
  const navHeight = catalogNavbarEl?.offsetHeight || 76;
  const top = Math.max(0, catalogTopAnchor.getBoundingClientRect().top + window.scrollY - navHeight);
  window.scrollTo({ top, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}
catalogBackToTopButton?.addEventListener('click', scrollToCatalogTop);

function updateSearchUiState() {
  const hasVal = Boolean((searchInput && searchInput.value.length > 0) || (searchQuery && searchQuery.length > 0));
  if (btnClearSearch) {
    btnClearSearch.style.display = hasVal ? 'flex' : 'none';
  }
  if (catalogSearchForm) {
    catalogSearchForm.classList.toggle('has-value', hasVal);
  }
}

function syncStickySearchOffset() {
  if (!stickySearchSection) return;
  const navH = (catalogNavbarEl && catalogNavbarEl.offsetHeight > 0) ? catalogNavbarEl.offsetHeight : 76;
  stickySearchSection.style.setProperty('--navbar-height', `${navH}px`);
  const rect = stickySearchSection.getBoundingClientRect();
  stickySearchSection.classList.toggle('is-stuck', window.scrollY > 36 && rect.top <= navH + 2);
  updateCatalogBackToTop();
}

if (catalogNavbarEl && typeof ResizeObserver !== 'undefined') {
  const navRo = new ResizeObserver(() => syncStickySearchOffset());
  navRo.observe(catalogNavbarEl);
}
window.addEventListener('scroll', syncStickySearchOffset, { passive: true });
window.addEventListener('resize', syncStickySearchOffset, { passive: true });
setTimeout(syncStickySearchOffset, 50);

if (document.getElementById('btnSearchNav')) {
  document.getElementById('btnSearchNav').addEventListener('click', () => {
    if (navSearchContainer) navSearchContainer.style.display = 'none';
    if (searchInput) {
      syncStickySearchOffset();
      searchInput.focus();
      searchInput.select();
    }
  });
}

if (btnCloseNavSearch && navSearchContainer) {
  btnCloseNavSearch.addEventListener('click', () => {
    navSearchContainer.style.display = 'none';
    window.clearCatalogSearch();
  });
}

if (navSearchInput) {
  navSearchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    resetCategoryForSearch();
    if (searchInput) searchInput.value = e.target.value;
    updateSearchUiState();
    visibleLimit = 20;
    renderProducts();
  });
}

if (btnClearSearch) {
  btnClearSearch.addEventListener('click', () => {
    window.clearCatalogSearch();
  });
}

if (searchInput) {
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    resetCategoryForSearch();
    if (typeof navSearchInput !== 'undefined' && navSearchInput) navSearchInput.value = e.target.value;
    updateSearchUiState();
    visibleLimit = 20; // รีเซ็ตหน้าแรกเมื่อค้นหาใหม่
    renderProducts();
  });
}

// เมื่อมีการค้นหาด้วยชื่อสินค้า ให้บังคับหมวดหมู่กลับไปที่ "ทั้งหมด" เพื่อค้นหาจากสินค้าทุกหมวด
function resetCategoryForSearch() {
  if (searchQuery.trim() === '') return;
  if (currentParentCategory === 'all' && currentSubCategory === 'all') return;
  currentParentCategory = 'all';
  currentSubCategory = 'all';
  initCategoryFilters(); // อัปเดตไอคอนหมวดหมู่ให้ไฮไลต์ที่ "ทั้งหมด"
}

// === MULTI-LEVEL DYNAMIC CATEGORIES SYSTEM ===

function parseProductCategory(categoryStr, productNameStr = '') {
  if (!categoryStr) return { parent: 'ทั่วไป', sub: 'ทั้งหมด' };

  const trimmed = categoryStr.trim();
  const name = String(productNameStr || '').trim();

  // พี่แอ้ ข้อ 10: แยกหมวด "เครื่องดื่มสำเร็จรูป" กับ "วัตถุดิบทำเครื่องดื่ม" ไม่ให้ปนกัน
  if (trimmed === 'เครื่องดื่ม' || trimmed === 'เครื่องดื่มสำเร็จรูป') {
    if (/ใบชา|ผงชา|กาแฟผสม|กาแฟผง|ครีมเทียม|น้ำเชื่อม|ไซรัป|หัวเชื้อ/.test(name) && !/กระป๋อง|ขวด|ยูเอชที|UHT|พร้อมดื่ม/i.test(name)) {
      return { parent: 'วัตถุดิบทำเครื่องดื่ม', sub: 'ทั้งหมด' };
    }
    return { parent: 'เครื่องดื่มสำเร็จรูป', sub: 'ทั้งหมด' };
  }

  if (trimmed === 'วัตถุดิบทำเครื่องดื่ม') {
    if (/น้ำดื่ม|คาราบาว|กระทิงแดง|เอ็ม-150|สปอนเซอร์|เป๊ปซี่|โค้ก|แฟนต้า|สไปรท์|โออิชิ|อิชิตัน|เย็นเย็น|แลคตาซอย|ไวตามิลค์|ดัชมิลล์|แบรนด์ซุปไก่|หงส์ทอง|แสงโสม|รวงข้าว|สุรา|เหล้า|เบียร์|สปาย/.test(name)) {
      return { parent: 'เครื่องดื่มสำเร็จรูป', sub: 'ทั้งหมด' };
    }
    if (/ส้อมจิ้ม|ไม้จิ้ม|หลอด|ถุง|แก้ว|ฝาปิด|ช้อนพลาสติก/.test(name)) {
      return { parent: 'ถุง โฟมและบรรจุภัณฑ์', sub: 'ทั้งหมด' };
    }
  }

  // Split by common separators: / or > or | or : or -
  const parts = trimmed.split(/[\/>|:-]/).map(p => p.trim());
  if (parts.length >= 2) {
    return { parent: parts[0], sub: parts[1] };
  }

  return { parent: parts[0] || 'ทั่วไป', sub: 'ทั้งหมด' };
}

window.clearCatalogSearch = function () {
  searchQuery = '';
  if (searchInput) searchInput.value = '';
  if (typeof navSearchInput !== 'undefined' && navSearchInput) navSearchInput.value = '';
  if (typeof navSearchContainer !== 'undefined' && navSearchContainer) navSearchContainer.style.display = 'none';
  updateSearchUiState();
  visibleLimit = 20;
  renderProducts();
  if (window.scrollY > 180) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

window.uploadOrderSlipFromHistory = async function (orderId, inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file || !orderId) return;
  const btn = document.getElementById(`btnUploadSlip_${orderId}`);
  const origText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ กำลังอัปโหลดสลิป...';
  }
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxSize = 900;
          let { width, height } = img;
          if (width > maxSize || height > maxSize) {
            if (width >= height) {
              height = Math.round((height * maxSize) / width);
              width = maxSize;
            } else {
              width = Math.round((width * maxSize) / height);
              height = maxSize;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const res = await fetch(`${GOOGLE_SCRIPT_URL}/api/orders/upload-slip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'uploadSlip', orderId, base64 })
    });
    const data = await res.json();
    if (data && data.status === 'success') {
      showCartSnackbar('✅ แนบสลิปโอนเงินเรียบร้อยแล้ว รอแอดมินตรวจสอบครับ', 'success');
      if (typeof loadMyOrders === 'function') await loadMyOrders();
    } else {
      throw new Error(data?.message || 'อัปโหลดไม่สำเร็จ');
    }
  } catch (err) {
    alert(`❌ แนบสลิปไม่สำเร็จ: ${err.message}\nสามารถส่งรูปสลิปในแชท LINE ร้านแทนได้ครับ`);
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  } finally {
    if (inputEl) inputEl.value = '';
  }
};

window.customerConfirmModifiedOrder = async function (orderId) {
  if (!orderId) return;
  try {
    await fetch(GOOGLE_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ action: 'updateOrderStatus', orderId: orderId, status: 'รอชำระเงิน' })
    });
  } catch (e) { }
  alert(`✅ ยืนยันรับออเดอร์ ${orderId} เรียบร้อยแล้ว!\nคุณลูกค้าสามารถสแกน QR Code เพื่อโอนชำระเงินได้เลยครับ`);
  loadMyOrders();
};

window.customerCancelModifiedOrder = async function (orderId) {
  if (!orderId) return;
  if (!confirm(`ยืนยันการยกเลิกคำสั่งซื้อ ${orderId} ใช่หรือไม่?`)) return;
  try {
    await fetch(GOOGLE_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ action: 'updateOrderStatus', orderId: orderId, status: 'ยกเลิก' })
    });
  } catch (e) { }
  alert(`❌ ยกเลิกคำสั่งซื้อ ${orderId} เรียบร้อยแล้ว`);
  loadMyOrders();
};

function initCategoryFilters() {
  const categoryTree = {
    'all': new Set()
  };

  // Build tree from loaded products
  PRODUCTS.forEach(product => {
    if (product.status && String(product.status).toLowerCase() === 'inactive') return;
    if (isPointRedemptionProduct(product)) return;
    const parsed = parseProductCategory(product.category, product.name);
    product._parsedParent = parsed.parent;
    product._parsedSub = parsed.sub;

    if (!categoryTree[parsed.parent]) {
      categoryTree[parsed.parent] = new Set();
    }
    categoryTree[parsed.parent].add(parsed.sub);
  });

  const parentNav = document.getElementById('parentCategoriesNav');
  if (!parentNav) return;

  // Clear and Render Parent Tabs
  // Clear and Render Parent Tabs
  parentNav.innerHTML = '';

  const iconGrid = document.createElement('div');
  iconGrid.className = 'category-icon-grid';

  const getCategoryIconHtml = (val) => {
    if (val === 'all') {
      // ทั้งหมด (ถุงช้อปปิ้ง / ตะกร้าสินค้า)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="12" width="18" height="19" rx="3" fill="#8B5CF6" stroke="#1E293B" stroke-width="2"/>
          <path d="M11 12V9C11 6.79086 12.7909 5 15 5C17.2091 5 19 6.79086 19 9V12" stroke="#F59E0B" stroke-width="2.2" stroke-linecap="round"/>
          <rect x="16" y="17" width="14" height="14" rx="2.5" fill="#10B981" stroke="#1E293B" stroke-width="2"/>
          <path d="M20 17V15C20 13.3431 21.3431 12 23 12C24.6569 12 26 13.3431 26 15V17" stroke="#FBBF24" stroke-width="2" stroke-linecap="round"/>
        </svg>`;
    } else if (val.includes('เครื่องดื่มสำเร็จรูป')) {
      // เครื่องดื่มสำเร็จรูป (กล่องน้ำผลไม้ / ขวดน้ำพร้อมดื่ม)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M19 9V5L25 3" stroke="#F59E0B" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
          <rect x="10" y="11" width="16" height="20" rx="2.5" fill="#22C55E" stroke="#1E293B" stroke-width="2"/>
          <path d="M10 15H26" stroke="#1E293B" stroke-width="1.8"/>
          <circle cx="18" cy="22" r="3.5" fill="#EF4444"/>
          <path d="M18 17.5C18.8 17.5 19.8 18 19.8 18.8" stroke="#15803D" stroke-width="1.6" stroke-linecap="round"/>
        </svg>`;
    } else if (val.includes('เครื่องดื่ม')) {
      // วัตถุดิบทำเครื่องดื่ม (แก้วชานมไข่มุก / ไซรัป / นมข้น / ผงชงเครื่องดื่ม)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M20 4L17 13" stroke="#EF4444" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M10 13C10 9.5 13.5 7 18 7C22.5 7 26 9.5 26 13H10Z" fill="#FEF3C7" stroke="#1E293B" stroke-width="2"/>
          <path d="M11 13H25L23.2 30C23.1 31.1 22.1 32 21 32H15C13.9 32 12.9 31.1 12.8 30L11 13Z" fill="#F59E0B" stroke="#1E293B" stroke-width="2"/>
          <path d="M8.5 13H27.5" stroke="#1E293B" stroke-width="2.2" stroke-linecap="round"/>
          <circle cx="15" cy="28" r="1.7" fill="#451A03"/>
          <circle cx="18.5" cy="29" r="1.7" fill="#451A03"/>
          <circle cx="21" cy="27.5" r="1.7" fill="#451A03"/>
          <circle cx="16.5" cy="25.5" r="1.6" fill="#451A03"/>
        </svg>`;
    } else if (val.includes('อุปกรณ์') || val.includes('เบ็ดเตล็ด')) {
      // อุปกรณ์และสินค้าเบ็ดเตล็ด (เครื่องมืออุปกรณ์ครัว/เบเกอรี่ ตะกร้อมือ & พาย/กรรไกร)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="15" width="24" height="15" rx="3" fill="#38BDF8" stroke="#1E293B" stroke-width="2"/>
          <path d="M13 15V12C13 10.8954 13.8954 10 15 10H21C22.1046 10 23 10.8954 23 12V15" stroke="#1E293B" stroke-width="2"/>
          <path d="M6 21H30" stroke="#1E293B" stroke-width="1.8"/>
          <rect x="15.5" y="19" width="5" height="4" rx="1" fill="#FBBF24" stroke="#1E293B" stroke-width="1.6"/>
        </svg>`;
    } else if (val.includes('อาหาร') || val.includes('ปรุง')) {
      // วัตถุดิบอาหาร เครื่องปรุง (ขวดซอสปรุงรส & เครื่องเทศ)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="9" y="5" width="7" height="4" rx="1" fill="#EF4444" stroke="#1E293B" stroke-width="1.8"/>
          <path d="M10 9H15L16.5 14V29C16.5 30.1 15.6 31 14.5 31H10.5C9.4 31 8.5 30.1 8.5 29V14L10 9Z" fill="#B45309" stroke="#1E293B" stroke-width="2"/>
          <rect x="8.5" y="18" width="8" height="7" fill="#FEF3C7" stroke="#1E293B" stroke-width="1.5"/>
          <rect x="21" y="12" width="7" height="4" rx="1" fill="#3B82F6" stroke="#1E293B" stroke-width="1.8"/>
          <rect x="19.5" y="16" width="10" height="15" rx="2.5" fill="#FBBF24" stroke="#1E293B" stroke-width="2"/>
          <circle cx="24.5" cy="23.5" r="2.5" fill="#EF4444"/>
        </svg>`;
    } else if (val.includes('เบเกอ') || val.includes('ขนม')) {
      // วัตถุดิบเบเกอร์รี่ (ถุงแป้ง/เนย/อุปกรณ์ทำขนม)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M8 22C8 15 12 10 18 10C24 10 28 15 28 22C28 25 26 28 23 28C21 28 20 26 18 26C16 26 15 28 13 28C10 28 8 25 8 22Z" fill="#F59E0B" stroke="#1E293B" stroke-width="2"/>
          <path d="M13 11.5C14 14 14 18 12.5 22" stroke="#1E293B" stroke-width="1.8" stroke-linecap="round"/>
          <path d="M23 11.5C22 14 22 18 23.5 22" stroke="#1E293B" stroke-width="1.8" stroke-linecap="round"/>
        </svg>`;
    } else if (val.includes('บรรจุภัณฑ์') || val.includes('ถุง')) {
      // ถุง โฟมและบรรจุภัณฑ์ (กล่องพัสดุ / ถุงบรรจุภัณฑ์)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M6 12L18 6L30 12V25L18 31L6 25V12Z" fill="#D97706" stroke="#1E293B" stroke-width="2" stroke-linejoin="round"/>
          <path d="M6 12L18 18L30 12" stroke="#1E293B" stroke-width="2" stroke-linejoin="round"/>
          <path d="M18 18V31" stroke="#1E293B" stroke-width="2"/>
          <path d="M12 9L24 15V20L12 14V9Z" fill="#FDE68A" stroke="#1E293B" stroke-width="1.5"/>
        </svg>`;
    } else if (val.includes('ของใช้')) {
      // ของใช้ในบ้านและส่วนตัว (ขวดผลิตภัณฑ์ทำความสะอาด / สบู่ / แชมพู)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M15 6H21V10H15V6Z" fill="#38BDF8" stroke="#1E293B" stroke-width="1.8"/>
          <path d="M18 4V6M18 4H23" stroke="#1E293B" stroke-width="2.2" stroke-linecap="round"/>
          <rect x="11" y="10" width="14" height="21" rx="4" fill="#FBBF24" stroke="#1E293B" stroke-width="2"/>
          <rect x="13.5" y="16" width="9" height="9" rx="1.5" fill="#EFF6FF" stroke="#1E293B" stroke-width="1.5"/>
          <path d="M18 18.5C18 18.5 16 20.8 16 22C16 23.1 16.9 24 18 24C19.1 24 20 23.1 20 22C20 20.8 18 18.5 18 18.5Z" fill="#38BDF8"/>
        </svg>`;
    } else if (val.includes('ข้าว')) {
      // ข้าวสาร (กระสอบข้าวสาร & รวงข้าว)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 7L14 11H22L24 7" fill="#D97706"/>
          <path d="M12 7L14 11H22L24 7" stroke="#1E293B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <rect x="9" y="11" width="18" height="20" rx="5" fill="#FDE68A" stroke="#1E293B" stroke-width="2"/>
          <path d="M13 11H23" stroke="#EF4444" stroke-width="2.4" stroke-linecap="round"/>
          <ellipse cx="18" cy="21" rx="5" ry="3.5" fill="#FFFFFF" stroke="#D97706" stroke-width="1.5"/>
          <path d="M16 21H20M18 19V23" stroke="#D97706" stroke-width="1.5" stroke-linecap="round"/>
        </svg>`;
    } else if (val.includes('ธัญพืช')) {
      // ธัญพืช (เมล็ดถั่ว / งา / ธัญพืชอบแห้ง)
      return `
        <svg width="32" height="32" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <ellipse cx="13" cy="15" rx="6" ry="4.2" transform="rotate(-30 13 15)" fill="#B45309" stroke="#1E293B" stroke-width="2"/>
          <path d="M10.5 13.5C12 14.5 13.5 15.5 15 16.5" stroke="#FDE68A" stroke-width="1.6" stroke-linecap="round"/>
          <ellipse cx="23" cy="14" rx="5.5" ry="4" transform="rotate(25 23 14)" fill="#F59E0B" stroke="#1E293B" stroke-width="2"/>
          <ellipse cx="18" cy="24" rx="6.5" ry="4.5" transform="rotate(-10 18 24)" fill="#84CC16" stroke="#1E293B" stroke-width="2"/>
          <path d="M14.5 24C17 23.2 19.5 23.5 21.5 24.5" stroke="#ECFCCB" stroke-width="1.6" stroke-linecap="round"/>
        </svg>`;
    }
    return `<span class="icon-emoji">🏪</span>`;
  };

  const renderIconItem = (val, text) => {
    const item = document.createElement('div');
    item.className = `category-icon-item ${currentParentCategory === val ? 'active' : ''}`;
    const iconContainer = document.createElement('div');
    iconContainer.className = 'icon-container';
    iconContainer.innerHTML = getCategoryIconHtml(val);
    const label = document.createElement('span');
    label.className = 'icon-label';
    label.textContent = text;
    item.appendChild(iconContainer);
    item.appendChild(label);
    item.addEventListener('click', () => { selectParentCategory(val); });
    iconGrid.appendChild(item);
  };
  renderIconItem('all', 'ทั้งหมด');

  // Removed parentSelect logic
  //
  //
  //
  //

  //
  //
  //
  //
  //

  Object.keys(categoryTree).forEach(parent => {
    if (parent === 'all') return;
    renderIconItem(parent, parent);
  });
  //
  //
  //
  //
  //
  //
  //

  parentNav.appendChild(iconGrid);

  // Render Subcategory Tabs
  renderSubCategoriesUI(categoryTree);
}

function renderSubCategoriesUI(categoryTree) {
  const subNav = document.getElementById('subCategoriesNav');
  if (!subNav) return;

  if (currentParentCategory === 'all' || !categoryTree[currentParentCategory] || categoryTree[currentParentCategory].size === 0) {
    subNav.style.display = 'none';
    return;
  }

  subNav.style.display = 'none'; // disabled subcategories
  subNav.innerHTML = '';

  // Add "ทั้งหมด" for subcategory
  const subSelect = document.createElement('select');
  subSelect.className = 'category-dropdown';
  subSelect.addEventListener('change', (e) => {
    selectSubCategory(e.target.value);
  });

  const allSubOption = document.createElement('option');
  allSubOption.value = 'all';
  allSubOption.textContent = 'หมวดหมู่ย่อยทั้งหมด';
  allSubOption.selected = currentSubCategory === 'all';
  subSelect.appendChild(allSubOption);

  // Add individual subcategories
  categoryTree[currentParentCategory].forEach(sub => {
    if (sub === 'ทั้งหมด') return; // Skip if 'ทั้งหมด' was added as a string
    const option = document.createElement('option');
    option.value = sub;
    option.textContent = sub;
    option.selected = currentSubCategory === sub;
    subSelect.appendChild(option);
  });

  subNav.appendChild(subSelect);
}

function selectParentCategory(parent) {
  currentParentCategory = parent;
  currentSubCategory = 'all'; // Reset subcategory when parent changes
  initCategoryFilters();
  visibleLimit = 20;
  renderProducts();
}

function selectSubCategory(sub) {
  currentSubCategory = sub;
  initCategoryFilters();
  visibleLimit = 20;
  renderProducts();
}

// Infinite Scroll — ลบ scroll event เก่าออก แทนด้วย IntersectionObserver ใน renderProducts()
// (ดูฟังก์ชัน observeSentinel() ด้านบน)


// Modal Close logic
setupSafeModalBackdrop(modal, closeModal);

const btnCloseModalEl = document.getElementById('btnCloseModal');
if (btnCloseModalEl) {
  btnCloseModalEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeModal();
  });
}

// Lightbox Close logic
if (lightbox) {
  lightbox.addEventListener('click', (e) => {
    // Close if clicking outside the image (i.e. background)
    if (e.target === lightbox || e.target.classList.contains('lightbox-content') || e.target.tagName === 'IMG') {
      closeLightbox();
    }
  });
}

if (btnCloseLightbox) {
  btnCloseLightbox.addEventListener('click', closeLightbox);
}

// Back to Home
if (btnBack) {
  btnBack.addEventListener('click', () => {
    if (typeof window.showProfileView === 'function') {
      window.showProfileView();
    } else {
      window.location.href = 'index.html';
    }
  });
}


// ===== โหลดสินค้า 3 ชั้น: Cache → Static JSON → GAS =====
// ชั้น 1: localStorage (0ms) | ชั้น 2: products.json จาก Vercel CDN (~50ms) | ชั้น 3: GAS (~3-10s)
// ซิงค์และกรองสินค้าที่แอดมินปิดการขาย (inactive) จากเซิร์ฟเวอร์แบบ Real-time (รวดเร็วเพียง ~20-50ms)
let lastInactiveSyncAt = 0;

async function syncInactiveProductStatuses(force = false) {
  const now = Date.now();
  if (!force && now - lastInactiveSyncAt < 30000) return;
  lastInactiveSyncAt = now;
  try {
    const res = await fetch(`${GOOGLE_SCRIPT_URL}?action=getInactiveProducts`);
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.inactiveIds)) {
        const inactiveSet = new Set(data.inactiveIds.map(String));
        let anyChanged = false;
        PRODUCTS.forEach(p => {
          const isInactive = inactiveSet.has(String(p.id));
          if (isInactive && p.status !== 'inactive') {
            p.status = 'inactive';
            anyChanged = true;
          } else if (!isInactive && p.status === 'inactive') {
            p.status = 'active';
            anyChanged = true;
          }
        });
        if (anyChanged) {
          initCategoryFilters();
          renderProducts();

          // หากสินค้าที่ถูกปิดค้างอยู่ในตะกร้า ให้นำออกอัตโนมัติ
          if (cart && cart.length > 0) {
            const beforeLen = cart.length;
            cart = cart.filter(item => !inactiveSet.has(String(item.id)));
            if (cart.length !== beforeLen) {
              saveCart();
              if (typeof renderCartItems === 'function') renderCartItems();
            }
          }
        }
      }
    }
  } catch (e) {
    console.warn('syncInactiveProductStatuses error:', e.message);
  }
}

// ตรวจจับสถานะเปิด/ปิดสินค้า และอัปเดตสถานะออเดอร์ของลูกค้าเมื่อเปิดหน้าต่างประวัติ
setInterval(() => {
  if (document.visibilityState === 'visible') {
    syncInactiveProductStatuses();
    const om = document.getElementById('ordersModal');
    if (om && om.classList.contains('show') && typeof loadMyOrders === 'function') {
      loadMyOrders();
    }
  }
}, 15000);

// ตรวจสอบเมื่อลูกค้าสลับกลับมาที่หน้าเว็บ/แอป LINE
let _lastCustomerOrderFocusSyncAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncInactiveProductStatuses();
    if (Date.now() - _lastCustomerOrderFocusSyncAt >= 15000) {
      _lastCustomerOrderFocusSyncAt = Date.now();
      const om = document.getElementById('ordersModal');
      if (om && om.classList.contains('show') && typeof loadMyOrders === 'function') {
        loadMyOrders();
      } else if (typeof syncCustomerOrdersInBackground === 'function') {
        syncCustomerOrdersInBackground();
      }
    }
  }
});

let catalogRefreshInFlight = null;
let catalogLoaded = false;
let lastFullCatalogSyncAt = 0;

async function fetchAndLoadCatalog(force = false) {
  if (!force && catalogLoaded && Date.now() - lastFullCatalogSyncAt < 300000) {
    return;
  }
  if (catalogRefreshInFlight) return catalogRefreshInFlight;
  catalogRefreshInFlight = doLoadProducts();
  try { return await catalogRefreshInFlight; }
  finally { catalogRefreshInFlight = null; }
}

function loadProducts(force = true) {
  return fetchAndLoadCatalog(force);
}

// กรองรูปที่ไม่ต้องการ/รูปเทปเก่าออกจากรายการสินค้าทุกรายการ
function sanitizeProductList(items) {
  if (!Array.isArray(items)) return [];
  return items.map(p => {
    if (p && p.img && typeof p.img === 'string' && p.img.includes('1779018898541-98193691087.jpg')) {
      return { ...p, img: '' };
    }
    return p;
  });
}

async function doLoadProducts() {
  const grid = document.getElementById('productsGrid');

  // 1. ชั้นที่ 1: โหลดจาก LocalStorage Cache ทันที (0ms) เพื่อให้ลูกค้าเห็นสินค้าทันทีโดยไม่ต้องรอ
  if (!catalogLoaded) {
    try {
      const cachedRaw = localStorage.getItem('cached_products_v4');
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        const cachedList = Array.isArray(parsed) ? parsed : (parsed && parsed.products ? parsed.products : []);
        if (cachedList.length > 0) {
          PRODUCTS = sanitizeProductList(cachedList);
          catalogLoaded = true;
          initCategoryFilters();
          renderProducts();
        }
      }
    } catch (e) { }
  }

  // 2. ชั้นที่ 2: หากยังไม่มี Cache ในเครื่อง ให้ดึงจากไฟล์ static products.json ก่อน (~50ms) ขนานกับฐานข้อมูลสด
  if (!catalogLoaded) {
    if (grid) {
      grid.innerHTML = `
        <div style="text-align:center;width:100%;padding:40px 20px;color:var(--text-light)">
          <div class="loading-spinner" style="margin: 0 auto 10px auto; width: 32px; height: 32px; border: 3px solid #e2e8f0; border-top-color: var(--primary, #388BC2); border-radius: 50%; animation: spin 0.8s linear infinite;"></div>
          <p style="font-size:14px;font-weight:600;">กำลังโหลดรายการสินค้า...</p>
        </div>
      `;
    }
    fetch('products.json')
      .then(r => r.ok ? r.json() : null)
      .then(staticData => {
        if (!catalogLoaded && staticData) {
          const staticProducts = Array.isArray(staticData) ? staticData : (staticData.products || []);
          if (staticProducts.length > 0) {
            PRODUCTS = sanitizeProductList(staticProducts);
            catalogLoaded = true;
            initCategoryFilters();
            renderProducts();
          }
        }
      })
      .catch(() => { });
  }

  // 3. ชั้นที่ 3: ซิงค์ข้อมูลสดล่าสุดจาก Cloudflare D1 Database เบื้องหลัง แล้วอัปเดตหน้าจอและ Cache
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(`${GOOGLE_SCRIPT_URL}?action=getProducts`, {
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (data && data.status === 'success' && Array.isArray(data.products) && data.products.length > 0) {
        PRODUCTS = sanitizeProductList(data.products);
        catalogLoaded = true;
        lastFullCatalogSyncAt = Date.now();
        try {
          localStorage.setItem('cached_products_v4', JSON.stringify(PRODUCTS));
        } catch (e) { }
        initCategoryFilters();
        renderProducts();
        console.log(`Live product sync from Database completed: ${PRODUCTS.length} items`);
        return;
      }
    }
    throw new Error('ไม่พบข้อมูลสินค้าจากฐานข้อมูล');
  } catch (error) {
    console.warn('Database fetch error (D1 blocked/error):', error.message, 'กำลังดึงข้อมูลสำรองจาก products.json แทน');

    // โหลดข้อมูลสำรองจาก products.json อัตโนมัติเมื่อ Cloudflare D1 โดนบล็อกหรือโควตาเต็ม เพื่อให้ลูกค้ายังสั่งซื้อได้ตามปกติ
    if (!catalogLoaded) {
      try {
        const staticRes = await fetch('products.json?v=' + Date.now(), { cache: 'no-store' });
        if (staticRes.ok) {
          const staticData = await staticRes.json();
          const staticProducts = Array.isArray(staticData) ? staticData : (staticData.products || []);
          if (staticProducts && staticProducts.length > 0) {
            PRODUCTS = sanitizeProductList(staticProducts);
            catalogLoaded = true;
            try {
              localStorage.setItem('cached_products_v4', JSON.stringify(PRODUCTS));
            } catch (e) { }
            initCategoryFilters();
            renderProducts();
            console.log(`Loaded ${PRODUCTS.length} products from products.json as backup fallback`);
            return;
          }
        }
      } catch (fallbackErr) {
        console.error('Fallback products.json error:', fallbackErr.message);
      }
    }

    if (!catalogLoaded) {
      if (grid) {
        grid.innerHTML = `
          <div style="text-align:center;width:100%;padding:60px 20px;color:var(--text-light);">
            <p style="font-size:15px;font-weight:600;color:#ef4444;">⚠️ ไม่สามารถดึงข้อมูลสินค้าจากฐานข้อมูลได้</p>
            <p style="font-size:13px;color:#64748b;margin-top:4px;">${error.message || 'กรุณาลองใหม่อีกครั้ง'}</p>
            <button onclick="loadProducts()" class="btn-primary" style="margin-top:14px;padding:8px 18px;border-radius:10px;cursor:pointer;">🔄 ลองโหลดใหม่อีกครั้ง</button>
          </div>
        `;
      }
    }
  }
}

// Export functions to window for global access
window.loadProducts = loadProducts;
window.renderProducts = renderProducts;

// ซิงค์ราคาและรูปภาพเบื้องหลังแบบประหยัดโควตา D1 (ทุก 5 นาทีเฉพาะตอนเปิดหน้าจออยู่)
setInterval(() => {
  if (document.visibilityState === 'visible') fetchAndLoadCatalog(false);
}, 300000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') fetchAndLoadCatalog(false);
});

function showProductsError(grid, icon, title, subtitle) {
  if (!grid) return;
  grid.innerHTML = `
    <div style="text-align:center;width:100%;padding:60px 20px;color:var(--text-light)">
      <div style="font-size:40px;margin-bottom:12px">${icon}</div>
      <p style="font-size:15px;font-weight:600">${title}</p>
      <p style="font-size:12px;margin-top:6px;opacity:0.7">${subtitle}</p>
      <button type="button" onclick="window.loadProducts()" style="margin-top:16px;padding:10px 24px;background:var(--primary-color,#388BC2);color:white;border:none;border-radius:12px;cursor:pointer;font-size:14px;font-weight:600;box-shadow:0 4px 10px rgba(56,139,194,0.3);">🔄 ลองใหม่อีกครั้ง</button>
    </div>`;
}



// Start application — โหลดสินค้าและ LIFF พร้อมกัน ไม่รอกัน
async function start() {
  loadCart();

  // โหลดข้อมูลสินค้าและโค้ดโปรโมชั่นเบื้องหลังแบบ Non-blocking (ไม่ต้องรอให้เสร็จก่อน)
  loadProducts();
  syncActivePromoCodes();
  syncCustomerOrdersInBackground();

  // รอเพียงแค่การเชื่อมต่อกับ LINE LIFF ซึ่งทำงานเร็วกว่ามาก
  await initLiff();
  syncCustomerOrdersInBackground();

  // Check if URL has an auto-process action (Cancel or Confirm Order)
  const urlParams = new URLSearchParams(window.location.search);
  const actionParam = urlParams.get('action');

  if (actionParam === 'cancelOrder' || actionParam === 'confirmOrder') {
    const orderId = urlParams.get('orderId');
    if (orderId) {
      document.body.innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100vh; background:#f8fafc; font-family:sans-serif;">
          <h2 style="color:var(--primary-color, #2563eb); margin-bottom:10px;">กำลังประมวลผล...</h2>
          <p style="color:#64748b;">กรุณารอสักครู่ ระบบกำลังจัดการคำสั่งซื้อ ${orderId}</p>
        </div>
      `;
      const statusStr = (actionParam === 'cancelOrder') ? 'ยกเลิก' : 'รอชำระเงิน';

      try {
        fetch(GOOGLE_SCRIPT_URL, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'updateOrderStatus', orderId: orderId, status: statusStr })
        }).then(() => {
          setTimeout(() => { if (liff.isInClient()) liff.closeWindow(); }, 600);
        }).catch(() => {
          setTimeout(() => { if (liff.isInClient()) liff.closeWindow(); }, 600);
        });
      } catch (e) {
        if (liff.isInClient()) liff.closeWindow();
      }
      return; // Stop further execution so the store doesn't load
    }
  }

  // Expose openOrdersModal globally for SPA navigation
  window.openOrdersModal = openOrdersModal;
  window.openProductDetail = openProductDetail;
  window.openCartModal = openCartModal;

  // Check if URL has a specific product query param (deep link)
  const productId = urlParams.get('product');
  if (productId) {
    if (typeof window.showCatalogView === 'function') {
      window.showCatalogView();
    }
    setTimeout(() => {
      openProductDetail(parseInt(productId, 10));
    }, 100);
  }

  const openParam = urlParams.get('open');
  if (openParam === 'favorites') {
    if (typeof window.showCatalogView === 'function') {
      window.showCatalogView('favorites');
    } else {
      openOrdersModal();
      const tabFav = document.getElementById('tabFavOrders');
      if (tabFav) tabFav.click();
    }
  } else if (openParam === 'orders') {
    if (typeof window.showCatalogView === 'function') {
      window.showCatalogView('orders');
    } else {
      openOrdersModal();
      const tabAll = document.getElementById('tabAllOrders');
      if (tabAll) tabAll.click();
    }
  }
}

const inStockFilterButton = document.getElementById('btnFilterInStock');
function syncInStockFilterButton() {
  if (!inStockFilterButton) return;
  inStockFilterButton.setAttribute('aria-pressed', String(inStockOnly));
  inStockFilterButton.classList.toggle('active', inStockOnly);
}
syncInStockFilterButton();
inStockFilterButton?.addEventListener('click', () => {
  inStockOnly = !inStockOnly;
  localStorage.setItem('filter_in_stock_only', inStockOnly ? '1' : '0');
  syncInStockFilterButton();
  visibleLimit = 20;
  renderProducts();
});

const reorderModal = document.getElementById('reorderPreviewModal');
document.getElementById('btnCloseReorderModal')?.addEventListener('click', () => reorderModal?.classList.remove('show'));
setupSafeModalBackdrop(reorderModal, () => reorderModal?.classList.remove('show'));
document.querySelectorAll('input[name="deliveryType"], #preorderDate, #preorderTime').forEach(el => {
  el.addEventListener('change', renderNextRoundBanner);
});
setInterval(() => {
  if (document.visibilityState === 'visible') {
    renderNextRoundBanner();
    if (document.getElementById('checkoutModal')?.classList.contains('show')) {
      calculateCheckoutTotal();
      if (!checkoutSubmitting) syncActivePromoCodes();
    }
  }
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderNextRoundBanner();
    if (document.getElementById('checkoutModal')?.classList.contains('show')) {
      calculateCheckoutTotal();
      if (!checkoutSubmitting) syncActivePromoCodes();
    }
  }
});
renderNextRoundBanner();

start();

// Scroll to top: กดที่โลโก้/ชื่อร้าน "เกื้อกูลกัน" บน navbar แล้วเลื่อนขึ้นบนสุด
const navbarBrand = document.querySelector('.navbar-brand');
if (navbarBrand) {
  navbarBrand.style.cursor = 'pointer';
  navbarBrand.setAttribute('role', 'button');
  navbarBrand.setAttribute('title', 'เลื่อนขึ้นบนสุด');
  navbarBrand.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}
