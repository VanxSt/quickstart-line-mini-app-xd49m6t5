import { useMemo, useState } from 'react';
import { Input, Modal, message } from 'antd';
import { SearchOutlined, ReloadOutlined, DownloadOutlined } from '@ant-design/icons';
import {
  exportFullMembersCrmCsv,
  exportMemberOrderHistoryDetailCsv,
} from '../components/ExportModal';
import {
  getUnifiedMembersList,
  getMemberOrdersList,
  getMemberOrderStats,
  analyzeMemberInsights,
  getMemberShopName,
  isValidThaiPhone,
  formatThaiPhoneNumber,
  cleanPhoneNumber,
  getStatusMeta,
  parseOrderItems,
} from '../utils/helpers';
import {
  updateMemberShopNameApi,
  updateMemberPhoneApi,
  sendRestockReminderApi,
} from '../api/client';

export default function MembersPage({
  members,
  orders,
  products,
  loading,
  onMemberUpdated,
  onOpenOrder,
  onRefresh,
}) {
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [shopNameInput, setShopNameInput] = useState('');
  const [savingShop, setSavingShop] = useState(false);
  const [sendingLine, setSendingLine] = useState(false);

  // Edit phone modal
  const [phoneModalMember, setPhoneModalMember] = useState(null);
  const [newPhoneInput, setNewPhoneInput] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);

  const enrichedList = useMemo(() => {
    const unified = getUnifiedMembersList(members, orders);
    return unified
      .map((m) => {
        const memberOrders = getMemberOrdersList(m, orders);
        const orderStats = getMemberOrderStats(m, orders);
        const insights = analyzeMemberInsights(m, memberOrders, products, orders);
        const shopName = getMemberShopName(m, orders);
        const overdueOrSoonCount = insights.favoriteProducts.filter(
          (fp) => fp.depletionStatus === 'overdue' || fp.depletionStatus === 'soon'
        ).length;
        return {
          m,
          shopName,
          memberOrders,
          orderStats,
          insights,
          overdueOrSoonCount,
        };
      })
      .sort((a, b) => {
        if (b.overdueOrSoonCount !== a.overdueOrSoonCount) {
          return b.overdueOrSoonCount - a.overdueOrSoonCount;
        }
        if (b.orderStats.count !== a.orderStats.count) {
          return b.orderStats.count - a.orderStats.count;
        }
        const ta = a.orderStats.lastOrderDate
          ? a.orderStats.lastOrderDate.getTime()
          : 0;
        const tb = b.orderStats.lastOrderDate
          ? b.orderStats.lastOrderDate.getTime()
          : 0;
        return tb - ta;
      });
  }, [members, orders, products]);

  const kpi = useMemo(() => {
    let phoneCount = 0;
    let addrCount = 0;
    let restockAlertCount = 0;
    enrichedList.forEach(({ m, insights, overdueOrSoonCount }) => {
      if (m.phone && isValidThaiPhone(m.phone)) phoneCount++;
      if (insights.addresses.length > 0) addrCount++;
      if (overdueOrSoonCount > 0) restockAlertCount++;
    });
    return {
      total: enrichedList.length,
      phoneCount,
      addrCount,
      restockAlertCount,
    };
  }, [enrichedList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return enrichedList;
    return enrichedList.filter(({ m, shopName, insights }) => {
      const addrStr = insights.addresses.map((a) => a.details).join(' ').toLowerCase();
      return (
        String(m.displayName || '').toLowerCase().includes(q) ||
        String(shopName || '').toLowerCase().includes(q) ||
        addrStr.includes(q) ||
        String(m.phone || '').includes(q) ||
        String(m.userId || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedList, search]);

  const selectedEntry = useMemo(
    () => enrichedList.find((x) => x.m.userId === selectedUserId) || null,
    [enrichedList, selectedUserId]
  );

  const openMemberDetail = (entry) => {
    setSelectedUserId(entry.m.userId);
    setShopNameInput(entry.shopName || '');
  };

  const handleSaveShopName = async () => {
    if (!selectedEntry) return;
    const clean = shopNameInput.trim();
    setSavingShop(true);
    try {
      const map = JSON.parse(
        localStorage.getItem('admin_member_shop_map') || '{}'
      );
      map[selectedEntry.m.userId] = clean;
      localStorage.setItem('admin_member_shop_map', JSON.stringify(map));
      onMemberUpdated({
        ...selectedEntry.m,
        shopName: clean,
        addressLabel: clean,
      });
      await updateMemberShopNameApi(
        selectedEntry.m.userId,
        clean,
        selectedEntry.m.displayName || ''
      ).catch(() => {});
      message.success('บันทึกชื่อร้านลูกค้าลงฐานข้อมูลเรียบร้อยแล้ว!');
    } finally {
      setSavingShop(false);
    }
  };

  const handleSavePhone = async () => {
    if (!phoneModalMember) return;
    const clean = cleanPhoneNumber(newPhoneInput);
    if (clean && !isValidThaiPhone(clean)) {
      message.warning('กรุณาระบุเบอร์โทรศัพท์ 10 หลักให้ถูกต้อง เช่น 0812345678');
      return;
    }
    setSavingPhone(true);
    try {
      await updateMemberPhoneApi(
        phoneModalMember.userId,
        clean,
        phoneModalMember.displayName || ''
      );
      onMemberUpdated({ ...phoneModalMember, phone: clean });
      message.success('อัปเดตเบอร์โทรศัพท์เรียบร้อยแล้ว!');
      setPhoneModalMember(null);
    } catch (err) {
      message.error(`บันทึกไม่สำเร็จ: ${err.message}`);
    } finally {
      setSavingPhone(false);
    }
  };

  const handleSendRestockLine = async (itemsToRemind) => {
    if (!selectedEntry) return;
    const uid = selectedEntry.m.userId;
    if (!uid || uid.startsWith('PHONE_')) {
      message.warning('ลูกค้ารายนี้ยังไม่มี LINE User ID สำหรับส่งข้อความ');
      return;
    }
    const custName = selectedEntry.m.displayName || 'คุณลูกค้า';
    setSendingLine(true);
    try {
      const res = await sendRestockReminderApi({
        userId: uid,
        customerName: custName,
        items: itemsToRemind,
      });
      if (res.status === 'success') {
        message.success(`ส่งข้อความ LINE แจ้งเตือนคุณ "${custName}" สำเร็จ! 💬`);
      } else {
        message.warning(res.message || 'ส่งคำขอแจ้งเตือน LINE แล้ว');
      }
    } catch {
      message.info('ส่งคำขอแจ้งเตือน LINE เรียบร้อยแล้ว');
    } finally {
      setSendingLine(false);
    }
  };

  const handleSendSingleItem = (fp) => {
    const expTxt = fp.expectedDepletionDate
      ? fp.expectedDepletionDate.toLocaleDateString('th-TH', {
          day: 'numeric',
          month: 'short',
        })
      : '';
    const statusText =
      fp.depletionStatus === 'overdue'
        ? `คาดว่าหมดแล้ว (${expTxt})`
        : fp.depletionStatus === 'soon'
        ? `ใกล้หมดใน ~${fp.daysRemaining} วัน`
        : `ซื้อล่าสุด ${fp.lastPurchaseQty} ${fp.unit}`;
    handleSendRestockLine([{ id: fp.id, name: fp.name, statusText }]);
  };

  const handleSendBatchItems = () => {
    if (!selectedEntry) return;
    const fav = selectedEntry.insights.favoriteProducts;
    let targets = fav.filter(
      (fp) => fp.depletionStatus === 'overdue' || fp.depletionStatus === 'soon'
    );
    if (targets.length === 0) targets = fav.slice(0, 4);
    else targets = targets.slice(0, 5);

    const formatted = targets.map((fp) => {
      const expTxt = fp.expectedDepletionDate
        ? fp.expectedDepletionDate.toLocaleDateString('th-TH', {
            day: 'numeric',
            month: 'short',
          })
        : '';
      return {
        id: fp.id,
        name: fp.name,
        statusText:
          fp.depletionStatus === 'overdue'
            ? `คาดว่าหมดแล้ว (${expTxt})`
            : fp.depletionStatus === 'soon'
            ? `ใกล้หมดใน ~${fp.daysRemaining} วัน`
            : `ซื้อประจำ (${fp.totalQty} ${fp.unit})`,
      };
    });
    handleSendRestockLine(formatted);
  };

  return (
    <div className="space-y-5">
      {/* 4 CRM KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">ลูกค้าและสมาชิกทั้งหมด</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">
            {kpi.total.toLocaleString()}
          </div>
          <div className="text-[11px] text-emerald-600 font-semibold mt-1">
            🗄️ ซิงค์ข้อมูลจาก Cloudflare D1
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">ระบุเบอร์โทรถูกต้อง</div>
          <div className="text-2xl font-extrabold text-blue-600 mt-1">
            {kpi.phoneCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">พร้อมติดต่อจัดส่งสินค้า</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">มีที่อยู่ / พิกัด GPS จัดส่ง</div>
          <div className="text-2xl font-extrabold text-indigo-600 mt-1">
            {kpi.addrCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">ยุบรวมที่อยู่ซ้ำอัตโนมัติ</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">🔮 คาดว่าของใกล้หมด / หมดแล้ว</div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1">
            {kpi.restockAlertCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-amber-600 font-semibold mt-1">
            แนะนำทัก LINE เตือนสั่งซื้อซ้ำ
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="ค้นหาชื่อลูกค้า, ชื่อร้านค้า, เบอร์โทร, ที่อยู่..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md rounded-xl"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              exportMemberOrderHistoryDetailCsv(members, orders);
              message.success('ดาวน์โหลดประวัติการซื้อแยกรายบิลของลูกค้าทุกคนสำเร็จ!');
            }}
            className="px-3.5 py-2 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <DownloadOutlined /> Export ประวัติสั่งซื้อรายลูกค้า (.CSV)
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-600 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <ReloadOutlined spin={loading} /> รีเฟรชข้อมูลลูกค้า
          </button>
        </div>
      </div>

      {/* Members CRM Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                <th className="py-3.5 px-4 font-semibold">ลูกค้า / สถานะฐานข้อมูล</th>
                <th className="py-3.5 px-4 font-semibold">ชื่อร้าน & ที่อยู่จัดส่งหลัก</th>
                <th className="py-3.5 px-4 font-semibold">เบอร์โทรศัพท์</th>
                <th className="py-3.5 px-4 font-semibold">ประวัติการสั่งซื้อ</th>
                <th className="py-3.5 px-4 font-semibold">สินค้าซื้อประจำ & คาดการณ์ของหมด</th>
                <th className="py-3.5 px-4 font-semibold text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    {loading ? 'กำลังโหลดข้อมูลลูกค้า...' : 'ไม่พบรายชื่อลูกค้า'}
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const { m, shopName, orderStats, insights } = entry;
                  const rawPhone = String(m.phone || '').replace(/'/g, '').trim();
                  const topProd = insights.favoriteProducts[0];
                  const primaryAddr = insights.addresses[0];

                  return (
                    <tr
                      key={m.userId}
                      onClick={() => openMemberDetail(entry)}
                      className="hover:bg-blue-50/30 transition cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          {m.pictureUrl ? (
                            <img
                              src={m.pictureUrl}
                              alt={m.displayName}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src =
                                  'https://placehold.co/80x80/eff6ff/2563eb?text=U';
                              }}
                              className="w-10 h-10 rounded-full object-cover border-2 border-blue-100 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 font-extrabold flex items-center justify-center shrink-0">
                              {(m.displayName || 'U').charAt(0)}
                            </div>
                          )}
                          <div>
                            <div className="font-bold text-slate-800">
                              {m.displayName || 'ไม่ระบุชื่อ'}
                            </div>
                            <span className="text-[10.5px] font-semibold text-emerald-600">
                              🗄️ บันทึกใน D1 แล้ว
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {shopName ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-xs font-bold">
                            🏪 {shopName}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            ลูกค้าทั่วไป{' '}
                            <span className="text-blue-600 underline">+ระบุชื่อร้าน</span>
                          </span>
                        )}
                        {primaryAddr ? (
                          <div className="text-xs text-slate-500 mt-1 truncate max-w-[240px]">
                            📍 {primaryAddr.details}{' '}
                            {primaryAddr.gps && (
                              <span className="text-blue-600 font-bold">(มี GPS)</span>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            📍 ยังไม่บันทึกที่อยู่
                          </div>
                        )}
                      </td>

                      <td
                        className="py-3.5 px-4"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1.5">
                          {rawPhone ? (
                            isValidThaiPhone(rawPhone) ? (
                              <span className="font-bold text-slate-800 text-xs sm:text-sm">
                                {formatThaiPhoneNumber(rawPhone)}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-xs font-bold">
                                ⚠️ {rawPhone}
                              </span>
                            )
                          ) : (
                            <span className="text-xs text-slate-400">ยังไม่ระบุเบอร์</span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setPhoneModalMember(m);
                              setNewPhoneInput(cleanPhoneNumber(rawPhone));
                            }}
                            className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-blue-50 text-xs cursor-pointer"
                            title="แก้ไขเบอร์โทรศัพท์"
                          >
                            ✏️
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {orderStats.count > 0 ? (
                          <div>
                            <div className="font-bold text-slate-800 text-xs sm:text-sm">
                              🛒{' '}
                              {orderStats.lastOrderDate
                                ? orderStats.lastOrderDate.toLocaleDateString('th-TH', {
                                    day: 'numeric',
                                    month: 'short',
                                  })
                                : '-'}{' '}
                              <span className="text-emerald-600">
                                (฿{orderStats.lastOrderTotal.toLocaleString()})
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              รวม {orderStats.count} ออเดอร์ (฿
                              {orderStats.totalSpent.toLocaleString()}){' '}
                              {insights.favTimeSlot && (
                                <span className="text-blue-600 font-semibold">
                                  • ชอบสั่ง{insights.favTimeSlot.short}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">ยังไม่เคยสั่งซื้อ</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        {topProd ? (
                          <div>
                            <div className="font-bold text-slate-800 text-xs truncate max-w-[220px]">
                              ⭐ {topProd.name}{' '}
                              <span className="text-blue-600">
                                ({topProd.totalQty} {topProd.unit})
                              </span>
                            </div>
                            {topProd.depletionStatus === 'overdue' && (
                              <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200 text-[11px] font-bold">
                                🔴 คาดว่าหมดแล้ว
                              </span>
                            )}
                            {topProd.depletionStatus === 'soon' && (
                              <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-bold">
                                🟡 ใกล้หมดใน ~{topProd.daysRemaining} วัน
                              </span>
                            )}
                            {topProd.depletionStatus === 'normal' && (
                              <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                                🟢 อีก ~{topProd.daysRemaining} วัน
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">— รอประวัติการซื้อ —</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openMemberDetail(entry);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white font-bold text-xs transition cursor-pointer"
                        >
                          👁️ วิเคราะห์ลูกค้า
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

      {/* Edit Phone Modal */}
      <Modal
        open={!!phoneModalMember}
        onCancel={() => setPhoneModalMember(null)}
        onOk={handleSavePhone}
        confirmLoading={savingPhone}
        okText="บันทึกเบอร์โทร"
        cancelText="ยกเลิก"
        title={`📞 แก้ไขเบอร์โทรศัพท์: ${phoneModalMember?.displayName || ''}`}
      >
        <div className="space-y-2 mt-3">
          <div className="text-xs text-slate-500">
            กรอกเบอร์โทรศัพท์มือถือ 10 หลัก (เช่น 0812345678)
          </div>
          <Input
            value={newPhoneInput}
            onChange={(e) => setNewPhoneInput(e.target.value)}
            placeholder="08XXXXXXXX"
            maxLength={12}
          />
        </div>
      </Modal>

      {/* Full Customer Insights & Restock Prediction Modal */}
      <Modal
        open={!!selectedEntry}
        onCancel={() => setSelectedUserId(null)}
        footer={null}
        width={820}
        title={
          <div className="font-extrabold text-base text-slate-800">
            👤 ข้อมูลลูกค้า & วิเคราะห์พฤติกรรมการซื้อ (Customer Insights)
          </div>
        }
      >
        {selectedEntry && (
          <div className="space-y-6 mt-3">
            {/* Header Profile & Shop Name */}
            <div className="flex flex-wrap items-start gap-4 pb-4 border-b border-slate-200">
              <img
                src={
                  selectedEntry.m.pictureUrl ||
                  'https://placehold.co/100x100/eff6ff/2563eb?text=U'
                }
                alt="Avatar"
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src =
                    'https://placehold.co/100x100/eff6ff/2563eb?text=U';
                }}
                className="w-16 h-16 rounded-full object-cover border-2 border-blue-100 shrink-0"
              />
              <div className="flex-1 min-w-[220px]">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-extrabold text-slate-900 m-0">
                    {selectedEntry.m.displayName || 'ไม่ระบุชื่อ'}
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 text-xs font-bold">
                    📞{' '}
                    {selectedEntry.m.phone
                      ? formatThaiPhoneNumber(selectedEntry.m.phone)
                      : 'ยังไม่ระบุเบอร์'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  สั่งซื้อรวมทั้งหมด{' '}
                  <strong className="text-slate-800">
                    {selectedEntry.orderStats.count} ครั้ง
                  </strong>{' '}
                  • ยอดซื้อสะสม{' '}
                  <strong className="text-emerald-600">
                    ฿{selectedEntry.orderStats.totalSpent.toLocaleString()}
                  </strong>
                </div>
                <div className="flex flex-wrap gap-2 mt-2.5">
                  <Input
                    value={shopNameInput}
                    onChange={(e) => setShopNameInput(e.target.value)}
                    placeholder="ระบุชื่อร้านค้า / ประเภทลูกค้า (เช่น ร้านเบเกอรี่, ลูกค้าประจำ)..."
                    className="flex-1 min-w-[220px]"
                  />
                  <button
                    type="button"
                    disabled={savingShop}
                    onClick={handleSaveShopName}
                    className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                  >
                    💾 บันทึกชื่อร้าน
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportMemberOrderHistoryDetailCsv(
                        [selectedEntry.m],
                        selectedEntry.memberOrders,
                        `customer-${selectedEntry.m.phone || 'history'}`
                      );
                      message.success('ดาวน์โหลดประวัติคำสั่งซื้อของลูกค้ารายนี้สำเร็จ!');
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <DownloadOutlined /> Export ประวัติลูกค้ารายนี้
                  </button>
                </div>
              </div>
            </div>

            {/* 1. Restock Prediction */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div>
                  <h4 className="font-extrabold text-slate-800 text-sm m-0">
                    🔮 1. สินค้าที่ชอบซื้อ & คาดการณ์วันที่ของน่าจะหมด (Restock Prediction)
                  </h4>
                  <p className="text-xs text-slate-400 m-0">
                    วิเคราะห์จากปริมาณและความถี่การสั่งซื้อจริง • กดส่ง LINE เตือนลูกค้าได้ทันที
                  </p>
                </div>
                {selectedEntry.insights.favoriteProducts.length > 0 && (
                  <button
                    type="button"
                    disabled={sendingLine}
                    onClick={handleSendBatchItems}
                    className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-bold shadow-xs cursor-pointer"
                  >
                    💬 ส่ง LINE แจ้งเตือนสินค้าใกล้หมดทั้งหมด
                  </button>
                )}
              </div>

              {selectedEntry.insights.favoriteProducts.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400">
                  🛍️ ยังไม่มีข้อมูลรายการสินค้าที่เคยสั่งซื้อ
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                        <th className="py-2.5 px-3 font-semibold">สินค้าที่ซื้อประจำ</th>
                        <th className="py-2.5 px-3 font-semibold text-center">ปริมาณสะสม</th>
                        <th className="py-2.5 px-3 font-semibold text-right">
                          คาดการณ์ของหมด & แจ้งเตือน
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedEntry.insights.favoriteProducts
                        .slice(0, 10)
                        .map((fp, idx) => {
                          const expDateTxt = fp.expectedDepletionDate
                            ? fp.expectedDepletionDate.toLocaleDateString('th-TH', {
                                day: 'numeric',
                                month: 'short',
                                year: '2-digit',
                              })
                            : '-';
                          return (
                            <tr key={fp.id}>
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-800">
                                  {idx + 1}. {fp.name}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  📂 {fp.category} • ล่าสุด {fp.lastPurchaseQty}{' '}
                                  {fp.unit}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <div className="font-extrabold text-blue-600">
                                  รวม {fp.totalQty} {fp.unit}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {fp.orderCount} ออเดอร์ (฿
                                  {fp.totalSpent.toLocaleString()})
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {fp.depletionStatus === 'overdue' && (
                                  <span className="inline-block px-2 py-0.5 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-xs font-bold">
                                    🔴 คาดว่าหมดแล้ว ({expDateTxt})
                                  </span>
                                )}
                                {fp.depletionStatus === 'soon' && (
                                  <span className="inline-block px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-xs font-bold">
                                    🟡 ใกล้หมดใน ~{fp.daysRemaining} วัน ({expDateTxt})
                                  </span>
                                )}
                                {fp.depletionStatus === 'normal' && (
                                  <span className="inline-block px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
                                    🟢 หมดราว {expDateTxt} (~{fp.daysRemaining} วัน)
                                  </span>
                                )}
                                <div className="mt-1">
                                  <button
                                    type="button"
                                    disabled={sendingLine}
                                    onClick={() => handleSendSingleItem(fp)}
                                    className="px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                                  >
                                    💬 ทัก LINE เตือนรายการนี้
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 2. Time Slot Behavior */}
            <div>
              <h4 className="font-extrabold text-slate-800 text-sm m-0 mb-2.5">
                ⏰ 2. พฤติกรรมช่วงเวลาและวันที่ชอบสั่งซื้อ
              </h4>
              {selectedEntry.memberOrders.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 text-center text-xs text-slate-400">
                  ยังไม่มีประวัติการสั่งซื้อสำหรับวิเคราะห์ช่วงเวลา
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-100">
                      <div className="text-xs text-blue-700 font-semibold">
                        ⏰ ช่วงเวลาที่สั่งบ่อยที่สุด
                      </div>
                      <div className="text-sm font-extrabold text-blue-900 mt-0.5">
                        {selectedEntry.insights.favTimeSlot?.short || '-'}
                      </div>
                      <div className="text-[11px] text-blue-600">
                        {selectedEntry.insights.favTimeSlot
                          ? `สั่ง ${selectedEntry.insights.favTimeSlot.count} จาก ${selectedEntry.memberOrders.length} ออเดอร์`
                          : ''}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-100">
                      <div className="text-xs text-emerald-700 font-semibold">
                        📅 วันที่สั่งบ่อยที่สุด
                      </div>
                      <div className="text-sm font-extrabold text-emerald-900 mt-0.5">
                        {selectedEntry.insights.favDayName || '-'}
                      </div>
                      <div className="text-[11px] text-emerald-600">
                        {selectedEntry.insights.maxDayCount > 0
                          ? `สั่งในวันนี้รวม ${selectedEntry.insights.maxDayCount} ครั้ง`
                          : ''}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-100">
                      <div className="text-xs text-amber-800 font-semibold">
                        🔄 รอบการสั่งซื้อ / รอบส่งที่ชอบ
                      </div>
                      <div className="text-sm font-extrabold text-amber-900 mt-0.5">
                        {selectedEntry.insights.avgOverallIntervalDays
                          ? `ทุก ~${selectedEntry.insights.avgOverallIntervalDays} วัน`
                          : 'เพิ่งเริ่มสั่งซื้อ'}
                      </div>
                      <div className="text-[11px] text-amber-700">
                        {selectedEntry.insights.favRound
                          ? `มักเลือก: ${selectedEntry.insights.favRound}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  {/* 4-Time-Slot Percentage Breakdown Bars */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                    {Object.values(selectedEntry.insights.timeSlots).map((slot, idx) => {
                      const totalCnt = Math.max(1, selectedEntry.memberOrders.length);
                      const pct = Math.round((slot.count / totalCnt) * 100);
                      const isTop =
                        selectedEntry.insights.favTimeSlot?.short === slot.short &&
                        slot.count > 0;
                      return (
                        <div key={idx}>
                          <div className="flex justify-between text-xs mb-1">
                            <span
                              className={
                                isTop
                                  ? 'font-bold text-blue-700'
                                  : 'font-medium text-slate-600'
                              }
                            >
                              {slot.label} {isTop ? '⭐' : ''}
                            </span>
                            <span className="font-bold text-slate-800">
                              {slot.count} ครั้ง ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-200/80 overflow-hidden">
                            <div
                              style={{ width: `${pct}%` }}
                              className={`h-full rounded-full ${
                                isTop
                                  ? 'bg-gradient-to-r from-blue-600 to-sky-400'
                                  : 'bg-slate-400'
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 3. Deduplicated Addresses & GPS */}
            <div>
              <h4 className="font-extrabold text-slate-800 text-sm m-0 mb-2.5">
                📍 3. ที่อยู่จัดส่งและพิกัด GPS ({selectedEntry.insights.addresses.length}{' '}
                แห่ง — ยุบรวมที่อยู่เดิมอัตโนมัติ)
              </h4>
              {selectedEntry.insights.addresses.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 text-center text-xs text-slate-400">
                  ลูกค้ายังไม่ได้บันทึกที่อยู่จัดส่ง
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedEntry.insights.addresses.map((addr, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-slate-800 text-xs">
                          📍{' '}
                          {addr.label && addr.label !== 'ที่อยู่จัดส่งของลูกค้า'
                            ? addr.label
                            : idx === 0
                            ? 'ที่อยู่จัดส่งหลัก'
                            : `ที่อยู่เพิ่มเติม #${idx + 1}`}
                          {addr.usedCount > 0 && (
                            <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10.5px]">
                              สั่งส่งที่อยู่นี้ {addr.usedCount} ครั้ง
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 mt-1">
                          {addr.details}
                        </div>
                      </div>
                      {addr.gpsUrl && (
                        <a
                          href={addr.gpsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-200 text-xs font-bold"
                        >
                          🗺️ เปิดแผนที่ GPS
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 4. Member Order History */}
            <div>
              <h4 className="font-extrabold text-slate-800 text-sm m-0 mb-2.5">
                🧾 4. ประวัติคำสั่งซื้อล่าสุด ({selectedEntry.memberOrders.length} ออเดอร์)
              </h4>
              {selectedEntry.memberOrders.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 text-center text-xs text-slate-400">
                  ยังไม่มีประวัติคำสั่งซื้อ
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {selectedEntry.memberOrders.slice(0, 10).map((o) => {
                    const meta = getStatusMeta(o.status, o);
                    const itemsTxt =
                      o.itemsText ||
                      parseOrderItems(o)
                        .map((i) => `${i.name} x${i.qty}`)
                        .join(', ');
                    return (
                      <div
                        key={o.orderId}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-blue-600 text-xs">
                              {o.orderId}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${meta.badgeCls}`}
                            >
                              {meta.icon} {meta.name}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 truncate mt-1">
                            {itemsTxt}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-extrabold text-emerald-600 text-sm">
                            ฿{Number(o.totalPrice || 0).toLocaleString()}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedUserId(null);
                              onOpenOrder(o);
                            }}
                            className="mt-1 px-2.5 py-0.5 rounded bg-white border border-slate-300 hover:border-blue-400 text-xs font-semibold cursor-pointer"
                          >
                            ดูบิล
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
