import { useMemo, useState, useEffect } from 'react';
import { Input, Select } from 'antd';
import { SearchOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  getStatusMeta,
  getOrderDeliveryRoundInfo,
  getOrderWaitingTimeInfo,
  parseDbTimestamp,
  getOrderStaffName,
  getOrderEditHistory,
} from '../utils/helpers';

export default function OrdersPage({
  orders,
  loading,
  initialStatusFilter = 'รอตรวจของ',
  readOrderIds = [],
  onOpenOrder,
  onOpenSlip,
  onRefresh,
}) {
  const [activeFilter, setActiveFilter] = useState(initialStatusFilter || 'all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (initialStatusFilter) {
      setActiveFilter(initialStatusFilter);
    }
  }, [initialStatusFilter]);

  const counts = useMemo(() => {
    const c = {
      all: orders.length,
      รอตรวจของ: 0,
      รอลูกค้ายืนยัน: 0,
      รอชำระ: 0,
      รอตรวจสลิป: 0,
      ต้องส่งรอบถัดไป: 0,
      กำลังจัดส่ง: 0,
      จัดส่งสำเร็จ: 0,
      ยกเลิก: 0,
      completedSales: 0,
    };
    orders.forEach((o) => {
      const meta = getStatusMeta(o.status, o);
      if (c[meta.name] !== undefined) c[meta.name]++;
      if (meta.name === 'จัดส่งสำเร็จ') {
        c.completedSales += Number(o.totalPrice || 0);
      }
    });
    return c;
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      const meta = getStatusMeta(order.status, order);
      const statusMatch = activeFilter === 'all' || meta.name === activeFilter;
      const pm = order.paymentMethod || 'โอนจ่าย';
      const paymentMatch =
        paymentFilter === 'all' ||
        (paymentFilter === 'โอนจ่าย' && pm.includes('โอน')) ||
        (paymentFilter === 'ปลายทาง' && (pm.includes('ปลายทาง') || pm.includes('COD')));

      const staff = getOrderStaffName(order).toLowerCase();
      const searchMatch =
        !q ||
        String(order.orderId || '').toLowerCase().includes(q) ||
        String(order.customerName || '').toLowerCase().includes(q) ||
        String(order.phone || '').includes(q) ||
        String(pm).toLowerCase().includes(q) ||
        staff.includes(q) ||
        meta.name.toLowerCase().includes(q);

      return statusMatch && paymentMatch && searchMatch;
    });
  }, [orders, activeFilter, paymentFilter, search]);

  const filterPills = [
    { key: 'all', label: 'ทั้งหมด', count: counts.all },
    { key: 'รอตรวจของ', label: '⏳ รอพนักงานยืนยันสินค้า', count: counts['รอตรวจของ'] },
    { key: 'รอลูกค้ายืนยัน', label: '🗣️ รอลูกค้ายืนยันการแก้ไข', count: counts['รอลูกค้ายืนยัน'] },
    { key: 'รอชำระ', label: '💳 รอลูกค้าชำระเงิน', count: counts['รอชำระ'] },
    { key: 'รอตรวจสลิป', label: '🧾 รอตรวจสลิป', count: counts['รอตรวจสลิป'] },
    { key: 'ต้องส่งรอบถัดไป', label: '📦 ต้องส่งรอบถัดไป', count: counts['ต้องส่งรอบถัดไป'] },
    { key: 'กำลังจัดส่ง', label: '🚚 กำลังจัดส่ง', count: counts['กำลังจัดส่ง'] },
    { key: 'จัดส่งสำเร็จ', label: '✅ จัดส่งสำเร็จ', count: counts['จัดส่งสำเร็จ'] },
    { key: 'ยกเลิก', label: '❌ ยกเลิก', count: counts['ยกเลิก'] },
  ];

  return (
    <div className="space-y-5">
      {/* Top 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center text-2xl shrink-0">
            ⏳
          </div>
          <div>
            <div className="text-xs text-slate-500 font-medium">รอพนักงานยืนยันสินค้า</div>
            <div className="text-2xl font-extrabold text-slate-900">
              {counts['รอตรวจของ']}
              {counts['รอลูกค้ายืนยัน'] > 0 && (
                <span className="text-xs font-semibold text-purple-600 ml-1.5">
                  (+รอยืนยัน {counts['รอลูกค้ายืนยัน']})
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center text-2xl shrink-0">
            💳
          </div>
          <div>
            <div className="text-xs text-slate-500 font-medium">รอชำระ / ตรวจสลิป</div>
            <div className="text-2xl font-extrabold text-slate-900">
              {counts['รอชำระ'] + counts['รอตรวจสลิป']}
              {counts['รอตรวจสลิป'] > 0 && (
                <span className="text-xs font-bold text-teal-600 ml-1.5">
                  (มีสลิป {counts['รอตรวจสลิป']})
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center text-2xl shrink-0">
            🚚
          </div>
          <div>
            <div className="text-xs text-slate-500 font-medium">เตรียมแพ็ค & จัดส่งสำเร็จ</div>
            <div className="text-2xl font-extrabold text-slate-900">
              {counts['ต้องส่งรอบถัดไป'] + counts['กำลังจัดส่ง'] + counts['จัดส่งสำเร็จ']}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-2xl shrink-0">
            💰
          </div>
          <div>
            <div className="text-xs text-slate-500 font-medium">ยอดขายจัดส่งสำเร็จ</div>
            <div className="text-2xl font-extrabold text-emerald-600">
              ฿{counts.completedSales.toLocaleString()}
            </div>
          </div>
        </div>
      </div>

      {/* Filters & Search Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-3.5">
        <div className="flex flex-wrap gap-2">
          {filterPills.map((pill) => {
            const active = activeFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setActiveFilter(pill.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100/80 hover:bg-slate-200/70 text-slate-600'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10.5px] ${
                    active ? 'bg-white/25 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <Input
              allowClear
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="ค้นหารหัสออเดอร์, ชื่อลูกค้า, เบอร์โทร, ผู้ดูแล..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-sm rounded-xl"
            />
            <Select
              value={paymentFilter}
              onChange={setPaymentFilter}
              style={{ width: 170 }}
              options={[
                { value: 'all', label: '💳 ทุกช่องทางชำระ' },
                { value: 'โอนจ่าย', label: '🏦 โอนจ่าย' },
                { value: 'ปลายทาง', label: '📦 เก็บเงินปลายทาง' },
              ]}
            />
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-600 font-bold text-xs inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <ReloadOutlined spin={loading} /> รีเฟรชคำสั่งซื้อ
          </button>
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/90 text-slate-500 text-xs border-b border-slate-200/80">
                <th className="py-3.5 px-4 font-semibold">รหัสออเดอร์ / การชำระ & จัดส่ง</th>
                <th className="py-3.5 px-4 font-semibold">รอบจัดส่ง / เวลารอ</th>
                <th className="py-3.5 px-4 font-semibold">ลูกค้า / พนักงานผู้ดูแล</th>
                <th className="py-3.5 px-4 font-semibold text-right">ยอดสุทธิ</th>
                <th className="py-3.5 px-4 font-semibold">สถานะ</th>
                <th className="py-3.5 px-4 font-semibold text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-slate-400">
                    <div className="text-3xl mb-2">🔍</div>
                    <div className="font-semibold text-slate-600">
                      ไม่พบรายการคำสั่งซื้อในหมวดหมู่นี้
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((order) => {
                  const meta = getStatusMeta(order.status, order);
                  const round = getOrderDeliveryRoundInfo(order);
                  const wait = getOrderWaitingTimeInfo(order);
                  const staff = getOrderStaffName(order);
                  const editHist = getOrderEditHistory(order);
                  const isUnread = !readOrderIds.includes(order.orderId);
                  const isTransfer = String(order.paymentMethod || 'โอนจ่าย').includes(
                    'โอน'
                  );
                  const parsedTs = parseDbTimestamp(order.timestamp);
                  const dateStr = parsedTs
                    ? parsedTs.toLocaleString('th-TH', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : '-';

                  return (
                    <tr
                      key={order.orderId}
                      onClick={() => onOpenOrder(order)}
                      className="hover:bg-blue-50/30 transition cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-start gap-2">
                          {isUnread && (
                            <span
                              className="w-2.5 h-2.5 rounded-full bg-rose-500 mt-1.5 shrink-0 ring-4 ring-rose-500/15"
                              title="ยังไม่ได้เปิดอ่าน"
                            />
                          )}
                          <div>
                            <div className="font-extrabold text-blue-600 text-sm font-mono">
                              {order.orderId}
                            </div>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                                  isTransfer
                                    ? 'bg-blue-50 text-blue-700'
                                    : 'bg-purple-50 text-purple-700'
                                }`}
                              >
                                {order.paymentMethod || 'โอนจ่าย'}
                              </span>
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-md text-white ${
                                  order.shippingOption === 'รับหน้าร้าน'
                                    ? 'bg-amber-500'
                                    : 'bg-sky-500'
                                }`}
                              >
                                {order.shippingOption === 'รับหน้าร้าน'
                                  ? '🏪 รับหน้าร้าน'
                                  : '🚚 จัดส่ง'}
                              </span>
                              {order.slipUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenSlip(order.slipUrl, order.orderId);
                                  }}
                                  className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 cursor-pointer"
                                >
                                  🧾 มีสลิป
                                </button>
                              )}
                              {editHist.length > 0 && (
                                <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200">
                                  📝 แก้ไข {editHist.length} ครั้ง
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md bg-sky-50 text-sky-700">
                          {round.icon} {round.label}
                        </span>
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap text-xs">
                          <span className="text-slate-400">{dateStr}</span>
                          {wait.tone !== 'done' && wait.tone !== 'muted' && (
                            <span
                              className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${
                                wait.tone === 'red'
                                  ? 'bg-rose-50 text-rose-600 border border-rose-200'
                                  : wait.tone === 'amber'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              ⏱️ {wait.text}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-800">
                          {order.customerName || 'ไม่ระบุชื่อ'}
                        </div>
                        <div className="text-xs text-slate-500">
                          📞 {String(order.phone || '-').replace(/'/g, '')}
                        </div>
                        <div className="mt-1">
                          {staff ? (
                            <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                              👤 {staff}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              👤 ยังไม่ระบุผู้ดูแล
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-extrabold text-slate-900 text-base">
                        ฿{Number(order.totalPrice || 0).toLocaleString()}
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${meta.badgeCls}`}
                        >
                          {meta.icon} {meta.name}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenOrder(order);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white font-bold text-xs transition cursor-pointer"
                        >
                          👁️ ดูรายละเอียด
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50/95 border-t-2 border-slate-200 font-bold">
                  <td colSpan={3} className="py-3.5 px-4 text-right text-xs sm:text-sm text-slate-600">
                    รวมทั้งหมด ({filtered.length.toLocaleString()} รายการที่แสดง):
                  </td>
                  <td className="py-3.5 px-4 text-right text-base sm:text-lg font-extrabold text-emerald-600">
                    ฿{filtered.reduce((sum, o) => sum + Number(o.totalPrice || 0), 0).toLocaleString()}
                  </td>
                  <td colSpan={2} className="py-3.5 px-4" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
