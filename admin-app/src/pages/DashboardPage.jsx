import { useMemo, useState } from 'react';
import {
  getStatusMeta,
  isPointRedemptionProduct,
  getOrderDeliveryRoundInfo,
  getOrderWaitingTimeInfo,
  getOrderStaffName,
  getUnifiedMembersList,
  isValidThaiPhone,
  getOptimizedImageUrl,
  getProductUnitInfo,
  parseOrderItems,
} from '../utils/helpers';

export default function DashboardPage({
  orders,
  products,
  members,
  loading,
  onNavigate,
  onOpenOrder,
  onOpenExport,
  onOpenSlip,
}) {
  const [chartMode, setChartMode] = useState('both'); // 'both' | 'sales' | 'orders'

  const stats = useMemo(() => {
    let totalSales = 0;
    let completedCount = 0;
    let checkingCount = 0;
    let waitingCount = 0;
    let paymentCount = 0;
    let slipCheckCount = 0;
    let preparingCount = 0;
    let shippingCount = 0;
    let cancelledCount = 0;

    let todaySales = 0;
    let todayOrdersCount = 0;
    let todayCompletedCount = 0;
    const todayStr = new Date().toISOString().slice(0, 10);

    const paymentMethodCounts = {
      โอนจ่าย: 0,
      ปลายทาง: 0,
      'เงินสด/อื่นๆ': 0,
    };

    const itemSalesMap = {};

    orders.forEach((o) => {
      const meta = getStatusMeta(o.status, o);
      const normStatus = meta.name;
      const total = Number(o.totalPrice || 0);

      let orderDateStr = '';
      if (o.timestamp) {
        const dt = new Date(o.timestamp);
        if (!isNaN(dt.getTime())) {
          orderDateStr = dt.toISOString().slice(0, 10);
        }
      }

      const isPaidOrCompleted =
        normStatus === 'จัดส่งสำเร็จ' ||
        normStatus === 'ต้องส่งรอบถัดไป' ||
        normStatus === 'กำลังจัดส่ง';

      if (orderDateStr === todayStr) {
        todayOrdersCount++;
        if (isPaidOrCompleted) {
          todaySales += total;
          todayCompletedCount++;
        }
      }

      if (normStatus === 'รอตรวจของ') checkingCount++;
      else if (normStatus === 'รอลูกค้ายืนยัน') waitingCount++;
      else if (normStatus === 'รอชำระ') paymentCount++;
      else if (normStatus === 'รอตรวจสลิป') slipCheckCount++;
      else if (normStatus === 'ต้องส่งรอบถัดไป') preparingCount++;
      else if (normStatus === 'กำลังจัดส่ง') shippingCount++;
      else if (normStatus === 'จัดส่งสำเร็จ') {
        completedCount++;
        totalSales += total;
      } else if (normStatus === 'ยกเลิก') {
        cancelledCount++;
      }

      const pm = String(o.paymentMethod || 'โอนจ่าย').trim();
      if (pm.includes('โอน') || pm.includes('บัญชีธนาคาร')) {
        paymentMethodCounts['โอนจ่าย']++;
      } else if (pm.includes('ปลายทาง') || pm.includes('COD')) {
        paymentMethodCounts['ปลายทาง']++;
      } else {
        paymentMethodCounts['เงินสด/อื่นๆ']++;
      }

      if (normStatus !== 'ยกเลิก') {
        const items = parseOrderItems(o);
        items.forEach((it) => {
          const sku = String(it.id || it.name || 'item').trim();
          const q = Number(it.qty || 1);
          const p = Number(it.price || 0);
          const sub = Number(it.subtotal || p * q);
          if (p <= 0 || isPointRedemptionProduct({ price: p, name: it.name })) {
            return;
          }
          if (!itemSalesMap[sku]) {
            itemSalesMap[sku] = {
              id: it.id || sku,
              name: it.name || sku,
              price: p,
              qty: 0,
              revenue: 0,
              img: it.img || '',
            };
          }
          itemSalesMap[sku].qty += q;
          itemSalesMap[sku].revenue += sub;
          if (it.img && !itemSalesMap[sku].img) itemSalesMap[sku].img = it.img;
        });
      }
    });

    const unifiedMembers = getUnifiedMembersList(members, orders);
    const phoneMembersCount = unifiedMembers.filter(
      (m) => m.phone && isValidThaiPhone(m.phone)
    ).length;

    const catSet = new Set();
    let normalCatalogCnt = 0;
    let inStockCnt = 0;
    let outStockCnt = 0;
    products.forEach((p) => {
      if (isPointRedemptionProduct(p)) return;
      normalCatalogCnt++;
      if (p.category) catSet.add(p.category);
      const rawStock = Number(p.stock ?? 0);
      const stockQty = rawStock >= 1 ? Math.floor(rawStock) : 0;
      if (stockQty >= 1 && p.status !== 'out_of_stock' && p.status !== 'inactive') {
        inStockCnt++;
      } else {
        outStockCnt++;
      }
    });

    let topSellers = Object.values(itemSalesMap)
      .filter((item) => {
        const matched = products.find((p) => String(p.id) === String(item.id));
        const unitPrice = Number(
          item.price || matched?.price || (item.qty > 0 ? item.revenue / item.qty : 0)
        );
        if (unitPrice <= 0) return false;
        if (
          isPointRedemptionProduct({
            price: unitPrice,
            name: item.name,
            category: matched?.category,
            tag: matched?.tag,
          })
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    let isTopFallback = false;
    if (topSellers.length === 0 && products.length > 0) {
      isTopFallback = true;
      topSellers = products
        .filter(
          (p) =>
            Number(p.price || 0) > 0 &&
            Number(p.stock ?? 0) >= 1 &&
            p.status !== 'inactive' &&
            !isPointRedemptionProduct(p)
        )
        .slice(0, 5)
        .map((p) => ({
          id: p.id,
          name: p.name,
          qty: 0,
          price: Number(p.price || 0),
          revenue: Number(p.price || 0),
          img: p.img,
        }));
    }

    // 7-day trend calculation
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const label = d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
      days.push({ key, label, sales: 0, count: 0 });
    }
    const dayMap = Object.fromEntries(days.map((d) => [d.key, d]));
    orders.forEach((o) => {
      if (!o.timestamp) return;
      const meta = getStatusMeta(o.status, o);
      if (meta.name === 'ยกเลิก') return;
      const dt = new Date(o.timestamp);
      if (isNaN(dt.getTime())) return;
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(dt.getDate()).padStart(2, '0')}`;
      if (dayMap[key]) {
        dayMap[key].count += 1;
        dayMap[key].sales += Number(o.totalPrice || 0);
      }
    });

    return {
      totalSales,
      completedCount,
      checkingCount,
      waitingCount,
      paymentCount,
      slipCheckCount,
      preparingCount,
      shippingCount,
      cancelledCount,
      todaySales,
      todayOrdersCount,
      todayCompletedCount,
      pendingTotal: checkingCount + waitingCount + paymentCount + slipCheckCount,
      compRate: orders.length > 0 ? Math.round((completedCount / orders.length) * 100) : 0,
      unifiedMembersCount: unifiedMembers.length,
      phoneMembersCount,
      normalCatalogCnt,
      inStockCnt,
      outStockCnt,
      categoryCount: catSet.size,
      paymentMethodCounts,
      topSellers,
      isTopFallback,
      days,
    };
  }, [orders, products, members]);

  const maxDaySales = Math.max(...stats.days.map((d) => d.sales), 100);
  const maxDayCount = Math.max(...stats.days.map((d) => d.count), 1);

  const statusBreakdown = [
    { label: '⏳ รอตรวจของ', count: stats.checkingCount, bar: 'bg-amber-500', text: 'text-amber-600' },
    { label: '🗣️ รอลูกค้ายืนยัน', count: stats.waitingCount, bar: 'bg-purple-500', text: 'text-purple-600' },
    { label: '💳 รอชำระ (ส่ง QR)', count: stats.paymentCount, bar: 'bg-sky-500', text: 'text-sky-600' },
    { label: '🧾 รอตรวจสลิป', count: stats.slipCheckCount, bar: 'bg-teal-500', text: 'text-teal-600' },
    {
      label: '📦 เตรียมแพ็ค & กำลังจัดส่ง',
      count: stats.preparingCount + stats.shippingCount,
      bar: 'bg-blue-600',
      text: 'text-blue-600',
    },
    { label: '✅ จัดส่งสำเร็จ (ยอดขายจริง)', count: stats.completedCount, bar: 'bg-emerald-500', text: 'text-emerald-600' },
    { label: '❌ ยกเลิกคำสั่งซื้อ', count: stats.cancelledCount, bar: 'bg-rose-500', text: 'text-rose-600' },
  ];

  const recentOrders = orders.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Urgent Banner */}
      {(stats.checkingCount > 0 || stats.slipCheckCount > 0) && (
        <div className="relative overflow-hidden rounded-2xl border border-amber-200/90 bg-gradient-to-r from-amber-50 via-orange-50/70 to-amber-50 p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-amber-500 text-white flex items-center justify-center text-xl shadow-sm shadow-amber-500/30 shrink-0">
              ⚡
            </div>
            <div>
              <div className="font-bold text-amber-950 text-sm sm:text-base">
                มีรายการรอตรวจของ {stats.checkingCount} รายการ และรอตรวจสลิป{' '}
                {stats.slipCheckCount} รายการ
                {stats.waitingCount > 0 && ` (รอลูกค้ายืนยัน ${stats.waitingCount} รายการ)`}
              </div>
              <div className="text-xs text-amber-800/80 mt-0.5">
                กรุณาตรวจสอบความถูกต้องและยืนยันออเดอร์เพื่อจัดเตรียมและแพ็คสินค้าลงกล่องให้ลูกค้า
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('orders', 'รอตรวจของ')}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white font-semibold text-xs sm:text-sm shadow-sm transition cursor-pointer"
          >
            ⚡ จัดการออเดอร์รอตรวจสอบ →
          </button>
        </div>
      )}

      {/* 6 Modern KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {/* Card 1: Total Sales */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md transition relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 to-teal-400" />
          <div className="flex justify-between items-start">
            <span className="text-xs font-medium text-slate-500">ยอดขายรวมทั้งหมด</span>
            <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center text-base">
              💰
            </span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-2 tracking-tight">
            ฿{stats.totalSales.toLocaleString()}
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-[11px]">
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
              {stats.completedCount} ออเดอร์
            </span>
            <span className="text-slate-400">จัดส่งสำเร็จแล้ว</span>
          </div>
        </div>

        {/* Card 2: Today Sales */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md transition relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-blue-600 to-sky-400" />
          <div className="flex justify-between items-start">
            <span className="text-xs font-medium text-slate-500">ยอดขายวันนี้</span>
            <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center text-base">
              📈
            </span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-2 tracking-tight">
            ฿{stats.todaySales.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px]">
            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold">
              สำเร็จ {stats.todayCompletedCount} / ทั้งหมด {stats.todayOrdersCount}
            </span>
          </div>
        </div>

        {/* Card 3: Total Orders */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md transition relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-500 to-purple-400" />
          <div className="flex justify-between items-start">
            <span className="text-xs font-medium text-slate-500">คำสั่งซื้อทั้งหมด</span>
            <span className="w-8 h-8 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center text-base">
              🛒
            </span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-2 tracking-tight">
            {orders.length.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px] flex items-center gap-1.5">
            <span className="text-emerald-600 font-semibold">สำเร็จ {stats.compRate}%</span>
            <span className="text-slate-300">•</span>
            <span className="text-rose-500 font-semibold">ยกเลิก {stats.cancelledCount}</span>
          </div>
        </div>

        {/* Card 4: Pending */}
        <div
          onClick={() => onNavigate('orders', 'รอตรวจของ')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md transition relative overflow-hidden cursor-pointer"
        >
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-500 to-orange-400" />
          <div className="flex justify-between items-start">
            <span className="text-xs font-medium text-slate-500">รอดำเนินการ</span>
            <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center text-base">
              ⏳
            </span>
          </div>
          <div className="text-2xl font-extrabold text-amber-600 mt-2 tracking-tight">
            {stats.pendingTotal.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px] text-slate-500 truncate">
            ตรวจของ <b className="text-amber-600">{stats.checkingCount}</b> • รอชำระ{' '}
            <b className="text-sky-600">{stats.paymentCount + stats.slipCheckCount}</b>
          </div>
        </div>

        {/* Card 5: Members */}
        <div
          onClick={() => onNavigate('members')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md transition relative overflow-hidden cursor-pointer"
        >
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-500 to-sky-400" />
          <div className="flex justify-between items-start">
            <span className="text-xs font-medium text-slate-500">สมาชิกทั้งหมด</span>
            <span className="w-8 h-8 rounded-lg bg-cyan-50 text-cyan-600 flex items-center justify-center text-base">
              👥
            </span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-2 tracking-tight">
            {stats.unifiedMembersCount.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px]">
            <span className="px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-700 font-semibold">
              {stats.phoneMembersCount} คน
            </span>{' '}
            <span className="text-slate-400">มีเบอร์โทร</span>
          </div>
        </div>

        {/* Card 6: Products */}
        <div
          onClick={() => onNavigate('products')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md transition relative overflow-hidden cursor-pointer"
        >
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 to-blue-400" />
          <div className="flex justify-between items-start">
            <span className="text-xs font-medium text-slate-500">สินค้าในแค็ตตาล็อก</span>
            <span className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center text-base">
              📦
            </span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-2 tracking-tight">
            {stats.normalCatalogCnt.toLocaleString()}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[10.5px]">
            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
              พร้อมขาย {stats.inStockCnt.toLocaleString()}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 font-semibold">
              หมด {stats.outStockCnt.toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {/* Analytics Row: 7-Day Trend + Status/Payment Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 7-Day Chart */}
        <div className="lg:col-span-7 bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-bold text-slate-800 text-base m-0">
                📊 แนวโน้มยอดสั่งซื้อย้อนหลัง 7 วัน
              </h3>
              <p className="text-xs text-slate-400 m-0">
                เปรียบเทียบยอดสั่งซื้อและจำนวนออเดอร์รายวัน
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
              {[
                { key: 'both', label: 'ทั้งหมด' },
                { key: 'sales', label: 'ยอดขาย (฿)' },
                { key: 'orders', label: 'ออเดอร์' },
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setChartMode(m.key)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                    chartMode === m.key
                      ? 'bg-white text-blue-600 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2 sm:gap-3 items-end h-52 pt-6 px-1 border-b border-slate-100">
            {stats.days.map((d) => {
              const salesH = Math.max(6, Math.round((d.sales / maxDaySales) * 140));
              const countH = Math.max(6, Math.round((d.count / maxDayCount) * 140));
              return (
                <div
                  key={d.key}
                  className="flex flex-col items-center justify-end h-full group"
                >
                  <div className="text-[10px] font-bold text-slate-600 mb-1 text-center leading-tight">
                    {chartMode !== 'orders' && d.sales > 0 && (
                      <div className="text-blue-600">฿{d.sales.toLocaleString()}</div>
                    )}
                    {chartMode !== 'sales' && d.count > 0 && (
                      <div className="text-emerald-600">{d.count} บิล</div>
                    )}
                  </div>
                  <div className="flex items-end gap-1 w-full justify-center">
                    {chartMode !== 'orders' && (
                      <div
                        style={{ height: `${d.sales > 0 ? salesH : 4}px` }}
                        className={`w-3.5 sm:w-5 rounded-t-lg transition-all ${
                          d.sales > 0
                            ? 'bg-gradient-to-t from-blue-600 to-sky-400 group-hover:opacity-90'
                            : 'bg-slate-100'
                        }`}
                        title={`${d.label}: ฿${d.sales.toLocaleString()}`}
                      />
                    )}
                    {chartMode !== 'sales' && (
                      <div
                        style={{ height: `${d.count > 0 ? countH : 4}px` }}
                        className={`w-2.5 sm:w-3.5 rounded-t-lg transition-all ${
                          d.count > 0
                            ? 'bg-gradient-to-t from-emerald-500 to-teal-300'
                            : 'bg-slate-100'
                        }`}
                        title={`${d.label}: ${d.count} ออเดอร์`}
                      />
                    )}
                  </div>
                  <div className="text-[11px] font-medium text-slate-500 mt-2">
                    {d.label}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-400 pt-3">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" /> ยอดสั่งซื้อ (บาท)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> จำนวนออเดอร์
              </span>
            </div>
            <span>ไม่รวมออเดอร์ที่ยกเลิก</span>
          </div>
        </div>

        {/* Status & Payment Breakdown */}
        <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs space-y-5">
          <div>
            <h3 className="font-bold text-slate-800 text-base m-0 mb-3">
              📌 สัดส่วนสถานะคำสั่งซื้อ
            </h3>
            <div className="space-y-2.5">
              {statusBreakdown.map((it, idx) => {
                const pct =
                  orders.length > 0 ? Math.round((it.count / orders.length) * 100) : 0;
                return (
                  <div key={idx}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-medium text-slate-700">{it.label}</span>
                      <span>
                        <strong className={it.text}>{it.count.toLocaleString()}</strong>{' '}
                        <span className="text-slate-400">({pct}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${it.bar}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <div className="flex justify-between items-center mb-2">
              <span className="font-bold text-slate-700 text-xs">
                💳 ช่องทางการชำระเงิน
              </span>
              <span className="text-[11px] text-slate-400">
                {orders.length.toLocaleString()} รายการ
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  label: '🏦 โอนจ่าย',
                  count: stats.paymentMethodCounts['โอนจ่าย'],
                  cls: 'text-blue-600 bg-blue-50/70',
                },
                {
                  label: '📦 ปลายทาง',
                  count: stats.paymentMethodCounts['ปลายทาง'],
                  cls: 'text-amber-700 bg-amber-50/70',
                },
                {
                  label: '💵 อื่นๆ',
                  count: stats.paymentMethodCounts['เงินสด/อื่นๆ'],
                  cls: 'text-emerald-700 bg-emerald-50/70',
                },
              ].map((pm, idx) => (
                <div key={idx} className={`rounded-xl p-2.5 text-center ${pm.cls}`}>
                  <div className="text-base font-extrabold">{pm.count}</div>
                  <div className="text-[11px] font-medium">{pm.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recent Orders + Top 5 Best Sellers */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Recent Orders Table */}
        <div className="xl:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-slate-800 text-base m-0">
                🛒 คำสั่งซื้อล่าสุด
              </h3>
              <p className="text-xs text-slate-400 m-0">
                รายการออเดอร์ล่าสุดพร้อมรอบจัดส่ง เวลารอ และผู้ดูแล
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orders', 'all')}
              className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-600 font-semibold text-xs transition cursor-pointer"
            >
              ดูคำสั่งซื้อทั้งหมด →
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 text-slate-500 text-xs border-b border-slate-100">
                  <th className="py-3 px-4 font-semibold">รหัส / ช่องทาง</th>
                  <th className="py-3 px-4 font-semibold">รอบส่ง / เวลารอ</th>
                  <th className="py-3 px-4 font-semibold">ลูกค้า / ผู้ดูแล</th>
                  <th className="py-3 px-4 font-semibold text-right">ยอดสุทธิ</th>
                  <th className="py-3 px-4 font-semibold">สถานะ</th>
                  <th className="py-3 px-4 font-semibold text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {recentOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      {loading ? 'กำลังโหลดข้อมูลคำสั่งซื้อ...' : 'ยังไม่มีรายการคำสั่งซื้อ'}
                    </td>
                  </tr>
                ) : (
                  recentOrders.map((o) => {
                    const meta = getStatusMeta(o.status, o);
                    const round = getOrderDeliveryRoundInfo(o);
                    const wait = getOrderWaitingTimeInfo(o);
                    const staff = getOrderStaffName(o);
                    const dateStr = o.timestamp
                      ? new Date(o.timestamp).toLocaleDateString('th-TH', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '-';
                    const isTransfer = String(o.paymentMethod || '').includes('โอน');

                    return (
                      <tr
                        key={o.orderId}
                        onClick={() => onOpenOrder(o)}
                        className="hover:bg-blue-50/30 transition cursor-pointer"
                      >
                        <td className="py-3 px-4">
                          <div className="font-bold text-blue-600 text-xs sm:text-sm">
                            {o.orderId}
                          </div>
                          <div className="flex flex-wrap gap-1 mt-1">
                            <span
                              className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-md ${
                                isTransfer
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-purple-50 text-purple-700'
                              }`}
                            >
                              {o.paymentMethod || 'โอนจ่าย'}
                            </span>
                            {o.slipUrl && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenSlip(o.slipUrl, o.orderId);
                                }}
                                className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 cursor-pointer"
                              >
                                🧾 มีสลิป
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md bg-sky-50 text-sky-700">
                            {round.icon} {round.label}
                          </span>
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[11px]">
                            {wait.tone !== 'done' && wait.tone !== 'muted' && (
                              <span
                                className={`font-bold px-1.5 py-0.5 rounded ${
                                  wait.tone === 'red'
                                    ? 'bg-rose-50 text-rose-600'
                                    : wait.tone === 'amber'
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                ⏱️ {wait.text}
                              </span>
                            )}
                            <span className="text-slate-400">({dateStr})</span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-800 text-xs sm:text-sm">
                            {o.customerName || 'ไม่ระบุชื่อ'}
                          </div>
                          <div className="text-xs text-slate-400">
                            {String(o.phone || '').replace(/'/g, '')}
                          </div>
                          <div className="mt-0.5">
                            {staff ? (
                              <span className="text-[10.5px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                                👤 {staff}
                              </span>
                            ) : (
                              <span className="text-[10.5px] text-slate-400">
                                👤 ยังไม่ระบุผู้ดูแล
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-extrabold text-slate-900">
                          ฿{Number(o.totalPrice || 0).toLocaleString()}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full border ${meta.badgeCls}`}
                          >
                            {meta.icon} {meta.name}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenOrder(o);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 hover:border-blue-400 hover:text-blue-600 text-xs font-semibold text-slate-600 bg-white cursor-pointer"
                          >
                            👁️ ดู
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Top 5 Best Sellers */}
        <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-slate-800 text-base m-0">
                🏆 สินค้าขายดี 5 อันดับแรก
              </h3>
              <p className="text-xs text-slate-400 m-0">
                {stats.isTopFallback
                  ? 'สินค้าแนะนำพร้อมจำหน่ายในร้าน'
                  : 'จัดอันดับจากยอดสั่งซื้อจริง'}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {stats.topSellers.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-xs">
                ยังไม่มีข้อมูลสินค้าขายดี
              </div>
            ) : (
              stats.topSellers.map((item, idx) => {
                const matched =
                  products.find((p) => String(p.id) === String(item.id)) || {};
                const imgUrl = getOptimizedImageUrl(item.img || matched.img, item.id);
                const unit = getProductUnitInfo(item.name || matched.name).unit;
                const rankBadge =
                  idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
                return (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50/70 hover:bg-slate-100/80 border border-slate-100 transition"
                  >
                    <div className="w-7 text-center font-extrabold text-base shrink-0">
                      {rankBadge}
                    </div>
                    <img
                      src={imgUrl}
                      alt={item.name}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src =
                          'https://placehold.co/100x100/f1f5f9/94a3b8?text=Item';
                      }}
                      className="w-11 h-11 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-800 text-xs sm:text-sm truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        รหัส: {item.id} • {matched.category || 'สินค้าทั่วไป'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-extrabold text-blue-600 text-xs sm:text-sm">
                        ฿{Number(item.revenue || 0).toLocaleString()}
                      </div>
                      <div className="text-[10.5px] text-slate-500">
                        {stats.isTopFallback
                          ? `ราคา/${unit}`
                          : `ขายแล้ว ${item.qty} ${unit}`}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
