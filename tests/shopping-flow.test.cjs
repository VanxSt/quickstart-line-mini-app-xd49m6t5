const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('catalog.js', 'utf8');
function fn(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
function element() {
  return { value: '', textContent: '', style: {}, children: [], classList: { add() {}, remove() {}, toggle() {} }, listeners: {}, addEventListener(event, handler) { this.listeners[event] = handler; },
    appendChild(child) { this.children.push(child); }, replaceChildren() { this.children = []; } };
}
function context() {
  const elements = new Map();
  const state = { shippingOption: 'จัดส่ง', deliveryType: 'ทันที' };
  const ctx = vm.createContext({ console, Intl, Date, AbortSignal, Map,
    PRODUCTS: [], cart: [], appliedCoupon: null, currentMemberInfo: {}, PROMO_CODES: {}, checkoutSubmitting: false, couponValidationInFlight: false, selectedSavedAddressIndex: -1,
    syncActivePromoCodes: async () => true,
    cleanPhoneNumber: value => value.replace(/\D/g, ''), isValidThaiPhone: value => /^0[689]\d{8}$/.test(value),
    renderUpsellSection() {}, btnGoToCheckout: element(),
    DELIVERY_ROUNDS: ['09:00', '13:00', '16:30'],
    getSavedAddresses: () => [], parseCoords: value => value === 'pinned' ? { lat: 1, lng: 1 } : null,
    getProductUnitInfo: () => ({ unit: 'ถุง' }),
    showCartSnackbar() {}, saveCart() {}, renderCartItems() {}, showShippingTierOffer() {},
    closeOrdersModal() {}, openCartModal() {}, sanitizeProductList: items => items,
    GOOGLE_SCRIPT_URL: 'https://example.invalid',
    document: { getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
      querySelector(selector) { return { value: selector.includes('shippingOption') ? state.shippingOption : state.deliveryType }; },
      createElement: element }, window: {} });
  for (const name of ['renderCheckoutShippingInvitation', 'normalizeProductSearch', 'matchesProductSearch', 'productStockLimit', 'renderQuickCouponChips', 'rejectAppliedCoupon', 'checkoutPendingStep', 'updateCheckoutSubmitState', 'isProductInStock', 'bangkokDateParts', 'nextDeliveryRound', 'renderNextRoundBanner', 'renderCartShippingProgress', 'calculateCheckoutTotal', 'setCartItemQty', 'addToCart']) {
    vm.runInContext(fn(name), ctx);
  }
  return { ctx, elements, state, run: code => vm.runInContext(code, ctx) };
}
test('next delivery uses Bangkok time, round boundaries and next day/year', () => {
  const { run } = context();
  for (const [now, date, time] of [
    ['2026-12-02T01:59:59Z', '2026-12-02', '09:00'],
    ['2026-12-02T02:00:00Z', '2026-12-02', '13:00'],
    ['2026-12-02T06:00:00Z', '2026-12-02', '16:30'],
    ['2026-12-02T09:30:00Z', '2026-12-03', '09:00'],
    ['2026-12-31T17:30:00Z', '2027-01-01', '09:00']]) {
    const round = run(`nextDeliveryRound(new Date('${now}'))`);
    assert.equal(round.date, date); assert.equal(round.time, time);
  }
});
test('shipping boundaries, distance surcharge, pickup, coupon and missing pin', () => {
  const { ctx, state, elements, run } = context();
  ctx.document.getElementById('deliveryDistance').value = '7';
  for (const [subtotal, fee] of [[25, 70], [349, 70], [350, 20], [999, 20], [1000, 0]]) {
    ctx.cart = [{ price: subtotal, qty: 1 }];
    assert.equal(run('calculateCheckoutTotal()').shippingFee, fee);
  }
  ctx.cart = [{ price: 25, qty: 1 }];
  run('calculateCheckoutTotal()');
  assert.match(elements.get('cartShippingProgressBanner').textContent, /325/);
  ctx.appliedCoupon = { code: 'FREE', type: 'shipping' };
  assert.equal(run('calculateCheckoutTotal()').shippingFee, 0);
  ctx.appliedCoupon = null; state.shippingOption = 'รับหน้าร้าน';
  assert.equal(run('calculateCheckoutTotal()').shippingFee, 0);
  state.shippingOption = 'จัดส่ง'; elements.get('deliveryDistance').value = '';
  run('calculateCheckoutTotal()');
  assert.match(elements.get('cartShippingSummaryRow').textContent, /รอปักหมุด/);
});
test('typed and button quantities reject fractions, negatives and excess stock; zero removes', () => {
  const { ctx, run } = context();
  ctx.PRODUCTS = [{ id: 10, price: 50, stock: 8 }]; ctx.cart = [{ id: 10, price: 50, qty: 2 }];
  for (const bad of ['', -1, 1.5, 9]) { ctx.setCartItemQty('10', bad); assert.equal(ctx.cart[0].qty, 2); }
  ctx.setCartItemQty('10', '8'); assert.equal(ctx.cart[0].qty, 8);
  assert.equal(run('isProductInStock({stock: 0})'), false);
  assert.equal(run('isProductInStock({stock: 10, status: "inactive"})'), false);
  ctx.setCartItemQty('10', 0); assert.equal(ctx.cart.length, 0);
});
test('reorder previews live prices, limits stock including existing cart, confirms and persists', async () => {
  const { ctx, elements, run } = context();
  ctx.cart = [{ id: 1, price: 10, qty: 2 }];
  ctx.fetch = async () => ({ ok: true, json: async () => ({ status: 'success', products: [{ id: 1, name: 'Flour', price: 30, stock: 5 }, { id: 2, name: 'Butter', price: 50, stock: 0 }] }) });
  const start = source.indexOf('let reorderPreviewItems =');
  run(source.slice(start, source.indexOf('const tabAllOrders', start)));
  await ctx.window.reorderItems(encodeURIComponent(JSON.stringify([{ id: 1, qty: 6 }, { id: 2, qty: 1 }])));
  assert.equal(ctx.cart[0].qty, 2);
  assert.match(elements.get('reorderPreviewBody').children[0].textContent, /30/);
  elements.get('reorderPreviewFooter').children[1].onclick();
  assert.equal(ctx.cart.length, 1); assert.equal(ctx.cart[0].qty, 5); assert.equal(ctx.cart[0].price, 30);
  ctx.fetch = async () => { throw new Error('offline'); };
  await ctx.window.reorderItems(encodeURIComponent('[{"id":1,"qty":1}]'));
  assert.equal(elements.get('reorderPreviewFooter').children.length, 0);
  assert.equal(ctx.cart[0].qty, 5);
});

test('checkout blocks missing pin and round and labels merchandise separately', () => {
  const { ctx, state, elements, run } = context();
  ctx.cart = [{ price: 25, qty: 1 }];
  state.deliveryType = 'ล่วงหน้า';
  run('calculateCheckoutTotal()');
  assert.equal(elements.get('btnSubmitOrder').disabled, true);
  assert.match(elements.get('btnSubmitText').textContent, /ปักหมุด/);
  assert.match(elements.get('btnSubmitPrice').textContent, /ค่าสินค้า 25 บาท/);
  ctx.document.getElementById('gpsLocationLink').value = 'pinned';
  run('calculateCheckoutTotal()');
  assert.match(elements.get('btnSubmitText').textContent, /เลือกวันและรอบเวลา/);
  ctx.document.getElementById('preorderDate').value = '2099-12-02';
  ctx.document.getElementById('preorderTime').value = '13:00';
  ctx.document.getElementById('checkoutName').value = 'Customer';
  ctx.document.getElementById('checkoutPhone').value = '0812345678';
  ctx.document.getElementById('checkoutAddressDetails').value = 'House';
  ctx.document.getElementById('addressLabel').value = 'Home';
  run('calculateCheckoutTotal()');
  assert.equal(elements.get('btnSubmitOrder').disabled, false);
  assert.equal(elements.get('btnSubmitPrice').textContent, '25 บาท · รวมค่าจัดส่งแล้ว');
  elements.get('preorderDate').value = '2000-01-01';
  run('calculateCheckoutTotal()');
  assert.equal(elements.get('btnSubmitOrder').disabled, true);
});
test('shipping coupon is hidden and rejected for pickup; minimum spend shows the gap', async () => {
  const { ctx, state, elements, run } = context();
  ctx.cart = [{ price: 25, qty: 1 }];
  ctx.PROMO_CODES = { FREESHIP: { code: 'FREESHIP', type: 'shipping', minSpend: 0 }, SAVE: { code: 'SAVE', type: 'fixed', amount: 5, minSpend: 100 } };
  run('async ' + fn('applyPromoCode'));
  await ctx.applyPromoCode('FREESHIP');
  assert.equal(ctx.appliedCoupon.type, 'shipping');
  state.shippingOption = 'รับหน้าร้าน';
  run('calculateCheckoutTotal()');
  assert.equal(ctx.appliedCoupon, null);
  assert.doesNotMatch(elements.get('quickCouponChipsContainer').innerHTML, /FREESHIP/);
  assert.match(elements.get('quickCouponChipsContainer').innerHTML, /ซื้อเพิ่มอีก 75 บาท/);
  await ctx.applyPromoCode('FREESHIP');
  assert.equal(ctx.appliedCoupon, null);
  assert.match(elements.get('couponMessage').textContent, /เฉพาะจัดส่ง/);
  state.shippingOption = 'จัดส่ง'; run('calculateCheckoutTotal()');
  assert.match(elements.get('quickCouponChipsContainer').innerHTML, /FREESHIP/);
  assert.equal(ctx.appliedCoupon, null);
  await ctx.applyPromoCode('SAVE');
  assert.match(elements.get('couponMessage').textContent, /ซื้อเพิ่มอีก 75 บาท/);
});
test('search ignores whitespace and finds SKU, aliases and common ingredient names', () => {
  const { ctx } = context();
  const p = { name: 'น้ำตาลทรายขาว', sku: 'SUGAR-001', aliases: ['น้ำตาลขาว'] };
  for (const query of ['น้ำตาลทรายขาว', 'น้ำตาล ทรายขาว', 'sugar-001', 'น้ำตาลขาว']) assert.equal(ctx.matchesProductSearch(p, query), true);
  assert.equal(ctx.matchesProductSearch({ name: 'น้ำตาลไอซิ่ง' }, 'น้ำตาลป่น'), true);
  assert.equal(ctx.matchesProductSearch({ name: 'ผงโกโก้' }, 'cocoa powder'), true);
  assert.equal(ctx.matchesProductSearch(p, 'เกลือ'), false);
});
test('quantity plus is disabled at stock limit in cart and product detail', () => {
  const { ctx, elements, run } = context();
  ctx.PRODUCTS = [{ id: 1, name: 'Flour', price: 25, stock: 1 }];
  ctx.cart = [{ id: 1, name: 'Flour', price: 25, qty: 1 }];
  run(fn('renderCartItems'));
  run('renderCartItems()');
  const html = elements.get('cartModalBody').children[0].innerHTML;
  assert.match(html, /disabled aria-label="เพิ่มจำนวน"/);
  assert.match(html, /เหลือ 1 ถุง/);
  ctx.product = ctx.PRODUCTS[0]; ctx.unitInfo = { unit: 'ถุง' }; ctx.cart = [];
  const start = source.indexOf('  let modalQtyVal = 1;');
  const end = source.indexOf('  if (!isOutOfStock)', start);
  run(source.slice(start, end));
  assert.equal(elements.get('btnQtyPlus').disabled, true);
  assert.match(elements.get('modalStockRemaining').textContent, /เหลือ 1 ถุง/);
});

test('shipping invitation suggests the exact gap without blocking the current purchase', () => {
  const { ctx, elements, run } = context();
  ctx.cart = [{ price: 240, qty: 1 }];
  ctx.document.getElementById('gpsLocationLink').value = 'pinned';
  ctx.document.getElementById('deliveryDistance').value = '3';
  ctx.document.getElementById('checkoutName').value = 'Customer';
  ctx.document.getElementById('checkoutPhone').value = '0812345678';
  ctx.document.getElementById('checkoutAddressDetails').value = 'House';
  ctx.document.getElementById('addressLabel').value = 'Home';
  const totals = run('calculateCheckoutTotal()');
  assert.equal(totals.grandTotal, 270);
  assert.equal(elements.get('checkoutShippingInvitation').hidden, false);
  assert.match(elements.get('checkoutShippingInvitationText').textContent, /110 บาท ส่งฟรี 5 กม. แรก/);
  assert.match(elements.get('checkoutShippingInvitationText').textContent, /สั่งยอดนี้ต่อได้เลย/);
  assert.equal(elements.get('btnSubmitOrder').disabled, false);
  assert.match(elements.get('btnSubmitPrice').textContent, /270 บาท · รวมค่าจัดส่งแล้ว/);
  assert.match(elements.get('checkoutTotalText').textContent, /รวมค่าจัดส่งแล้ว/);
  ctx.appliedCoupon = { type: 'shipping', code: 'FREE' };
  run('calculateCheckoutTotal()');
  assert.equal(elements.get('checkoutShippingInvitation').hidden, true);
  ctx.appliedCoupon = null;
  ctx.cart[0].price = 350;
  run('calculateCheckoutTotal()');
  assert.equal(elements.get('checkoutShippingInvitation').hidden, true);
  elements.get('deliveryDistance').value = '7';
  run('calculateCheckoutTotal()');
  assert.match(elements.get('checkoutShippingInvitationText').textContent, /650 บาท ส่งฟรี 10 กม. แรก/);
});

test('continue shopping preserves the pinned address and checkout details on return', () => {
  const { ctx, run } = context();
  ctx.resumeCheckoutAfterShopping = false;
  ctx.closeCheckoutModal = () => {};
  ctx.closeCartModal = () => {};
  ctx.toggleShippingFields = () => {};
  ctx.lockBodyScroll = () => {};
  ctx.initMapPicker = () => {};
  ctx.setTimeout = handler => handler();
  ctx.document.getElementById('gpsLocationLink').value = 'pinned';
  ctx.document.getElementById('checkoutName').value = 'Customer';
  run(fn('continueShoppingFromCheckout'));
  run(fn('openCheckoutModal'));
  run('continueShoppingFromCheckout()');
  assert.equal(ctx.resumeCheckoutAfterShopping, true);
  run('openCheckoutModal()');
  assert.equal(ctx.resumeCheckoutAfterShopping, false);
  assert.equal(ctx.document.getElementById('gpsLocationLink').value, 'pinned');
  assert.equal(ctx.document.getElementById('checkoutName').value, 'Customer');
});

test('shipping popup uses the next spending tier at 350 and 1000 baht', () => {
  const { ctx, run } = context();
  run(fn('getShippingTierOffer'));
  for (const [subtotal, remaining, freeKm] of [[240,110,5],[250,100,5],[349,1,5],[350,650,10],[950,50,10],[999,1,10]]) {
    const offer = ctx.getShippingTierOffer(subtotal);
    assert.equal(offer.remaining, remaining);
    assert.equal(offer.freeKm, freeKm);
  }
  assert.equal(ctx.getShippingTierOffer(1000), null);
  assert.equal(ctx.getShippingTierOffer(0), null);
});

test('shipping popup does not repeat for unchanged totals', () => {
  const { ctx, run, elements } = context();
  ctx.lastShippingTierOfferKey = '';
  ctx.resumeCheckoutAfterShopping = false;
  run(fn('getShippingTierOffer'));
  run(fn('showShippingTierOffer'));
  const dialog = ctx.document.getElementById('shippingTierDialog');
  dialog.showModal = () => { dialog.open = true; };
  ctx.cart = [{ price: 240, qty: 1 }];
  assert.equal(ctx.showShippingTierOffer(), true);
  assert.match(elements.get('shippingTierGap').textContent, /110/);
  dialog.open = false;
  assert.equal(ctx.showShippingTierOffer(), false);
  ctx.cart[0].price = 950;
  assert.equal(ctx.showShippingTierOffer(), true);
  assert.match(elements.get('shippingTierGap').textContent, /50/);
  assert.match(elements.get('shippingTierBenefit').textContent, /10/);
  dialog.open = false;
  ctx.cart[0].price = 1000;
  assert.equal(ctx.showShippingTierOffer(), false);
});

test('back to cart preserves checkout fields and reuses them after cart changes', () => {
  const { ctx, run } = context();
  let closed = false;
  let cartOpened = false;
  ctx.resumeCheckoutAfterShopping = false;
  ctx.closeCheckoutModal = () => { closed = true; };
  ctx.openCartModal = () => { cartOpened = true; };
  ctx.toggleShippingFields = () => ctx.calculateCheckoutTotal();
  ctx.lockBodyScroll = () => {};
  ctx.initMapPicker = () => {};
  ctx.setTimeout = handler => handler();
  ctx.cart = [{ price: 240, qty: 1 }];
  const fields = { gpsLocationLink: 'pinned', deliveryDistance: '7', checkoutName: 'Customer', checkoutPhone: '0812345678', checkoutAddressDetails: 'House', addressLabel: 'Home', preorderDate: '2099-12-02', preorderTime: '13:00', checkoutNote: 'Please call' };
  for (const [id, value] of Object.entries(fields)) ctx.document.getElementById(id).value = value;
  run(fn('backToCartFromCheckout'));
  run(fn('openCheckoutModal'));
  run('backToCartFromCheckout()');
  assert.equal(closed, true);
  assert.equal(cartOpened, true);
  assert.equal(ctx.resumeCheckoutAfterShopping, true);
  ctx.cart[0].qty = 2;
  run('openCheckoutModal()');
  for (const [id, value] of Object.entries(fields)) assert.equal(ctx.document.getElementById(id).value, value);
  assert.equal(ctx.calculateCheckoutTotal().subtotal, 480);
  assert.equal(ctx.calculateCheckoutTotal().shippingFee, 20);
  closed = false;
  ctx.checkoutSubmitting = true;
  run('backToCartFromCheckout()');
  assert.equal(closed, false);
});

test('shipping offer opens on checkout and continuing does not reset the form', () => {
  const { ctx, run } = context();
  let offers = 0;
  let checkoutVisible = false;
  ctx.cartModal = { classList: { add() {} } };
  ctx.lockBodyScroll = () => {};
  ctx.toggleShippingFields = () => {};
  ctx.setTimeout = () => {};
  ctx.showShippingTierOffer = () => { assert.equal(checkoutVisible, true); offers++; };
  ctx.document.getElementById('checkoutModal').classList.add = () => { checkoutVisible = true; };
  ctx.resumeCheckoutAfterShopping = true;
  run(fn('openCartModal'));
  run(fn('openCheckoutModal'));
  run('openCartModal()');
  assert.equal(offers, 0);
  run('openCheckoutModal()');
  assert.equal(offers, 1);
  ctx.document.getElementById('checkoutName').value = 'Customer';
  let closed = false;
  ctx.closeShippingTierOffer = () => { closed = true; };
  ctx.openCheckoutModal = () => { throw new Error('Should not reopen or reset checkout'); };
  run(fn('checkoutFromShippingOffer'));
  run('checkoutFromShippingOffer()');
  assert.equal(closed, true);
  assert.equal(ctx.document.getElementById('checkoutName').value, 'Customer');
});

test('an empty active coupon response clears old chips and removes an applied deleted coupon', () => {
  const { ctx, elements, run } = context();
  ctx.cart = [{ price: 100, qty: 1 }];
  ctx.PROMO_CODES = { OLD: { code: 'OLD', type: 'fixed', amount: 10 } };
  ctx.appliedCoupon = ctx.PROMO_CODES.OLD;
  run(fn('updatePromoCodesMap'));
  run('renderQuickCouponChips()');
  assert.match(elements.get('quickCouponChipsContainer').innerHTML, /OLD/);
  run('updatePromoCodesMap([])');
  assert.equal(Object.keys(ctx.PROMO_CODES).length, 0);
  assert.equal(ctx.appliedCoupon, null);
  assert.equal(elements.get('quickCouponChipsContainer').innerHTML, '');
  assert.equal(elements.get('quickCouponChipsContainer').style.display, 'none');
  assert.equal(ctx.calculateCheckoutTotal().grandTotal, 100);
});

test('disabled and expired coupons are not displayed; updated discounts replace the old value', () => {
  const { ctx, run } = context();
  ctx.cart = [{ price: 100, qty: 1 }];
  ctx.appliedCoupon = { code: 'ACTIVE', type: 'fixed', amount: 50 };
  run(fn('updatePromoCodesMap'));
  ctx.updatePromoCodesMap([
    { code: 'DISABLED', is_active: 0 },
    { code: 'EXPIRED', is_active: 1, end_date: '2000-01-01' },
    { code: 'FUTURE', is_active: 1, start_date: '2099-01-01' },
    { code: 'ACTIVE', is_active: 1, type: 'fixed', amount: 10 }
  ]);
  assert.deepEqual(Object.keys(ctx.PROMO_CODES), ['ACTIVE']);
  assert.equal(ctx.appliedCoupon.amount, 10);
  assert.equal(ctx.calculateCheckoutTotal().grandTotal, 90);
});

test('coupon refresh ignores local cache, coalesces requests and fails without stale codes', async () => {
  const { ctx, run } = context();
  const removed = [];
  ctx.localStorage = { removeItem: key => removed.push(key), getItem: () => { throw new Error('Must not use stale cache'); } };
  ctx.promoSyncInFlight = null;
  run(fn('updatePromoCodesMap'));
  run('async ' + fn('fetchActivePromoCodes'));
  run(fn('syncActivePromoCodes'));
  let calls = 0;
  ctx.fetch = async (url, options) => {
    calls++;
    assert.match(url, /activeOnly=true/);
    assert.equal(options.cache, 'no-store');
    return { ok: true, json: async () => ({ status: 'success', promos: [] }) };
  };
  ctx.PROMO_CODES = { OLD: { code: 'OLD' } };
  assert.deepEqual(await Promise.all([ctx.syncActivePromoCodes(), ctx.syncActivePromoCodes()]), [true, true]);
  assert.equal(calls, 1);
  assert.equal(Object.keys(ctx.PROMO_CODES).length, 0);
  assert.deepEqual(removed, ['cached_active_promos']);
  ctx.fetch = async () => ({ ok: false });
  assert.equal(await ctx.syncActivePromoCodes(), false);
  assert.equal(Object.keys(ctx.PROMO_CODES).length, 0);
});
