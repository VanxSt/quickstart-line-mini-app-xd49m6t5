import { useEffect, useState, useRef, useMemo } from 'react';
import { ConfigProvider, Modal, Drawer, message } from 'antd';
import {
  DashboardOutlined,
  ShoppingCartOutlined,
  AppstoreOutlined,
  TeamOutlined,
  TagOutlined,
  SafetyCertificateOutlined,
  ReloadOutlined,
  DatabaseOutlined,
  SoundOutlined,
  MenuOutlined,
  KeyOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import {
  fetchOrders,
  fetchProducts,
  fetchMembers,
  fetchPromos,
  getCurrentAdminSession,
  saveCurrentAdminSession,
  clearCurrentAdminSession,
  hasPermission,
  logAdminActionApi,
} from './api/client';
import { getStatusMeta, playNotificationChime } from './utils/helpers';
import DashboardPage from './pages/DashboardPage';
import OrdersPage from './pages/OrdersPage';
import ProductsPage from './pages/ProductsPage';
import MembersPage from './pages/MembersPage';
import PromosPage from './pages/PromosPage';
import StaffLogsPage from './pages/StaffLogsPage';
import OrderDetailModal from './components/OrderDetailModal';
import ExportModal from './components/ExportModal';
import {
  AdminLoginScreen,
  ChangePasswordModal,
} from './components/AdminAuth';

export default function App() {
  const [currentAdmin, setCurrentAdmin] = useState(() =>
    getCurrentAdminSession()
  );
  const [changePwdOpen, setChangePwdOpen] = useState(false);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [ordersFilterPreset, setOrdersFilterPreset] = useState('รอตรวจของ');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [orders, setOrders] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('cached_admin_orders') || '[]');
    } catch {
      return [];
    }
  });
  const [products, setProducts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('cached_admin_products') || '[]');
    } catch {
      return [];
    }
  });
  const [members, setMembers] = useState([]);
  const [promos, setPromos] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('cached_admin_promos') || '[]');
    } catch {
      return [];
    }
  });

  const [loading, setLoading] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(
    () => localStorage.getItem('admin_sound_enabled') !== 'false'
  );
  const [readOrderIds, setReadOrderIds] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('admin_read_orders') || '[]');
    } catch {
      return [];
    }
  });

  // Global modals
  const [viewingOrder, setViewingOrder] = useState(null);
  const [slipPreview, setSlipPreview] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);

  const knownOrderIdsRef = useRef(new Set());
  const initialLoadedRef = useRef(false);

  const applyOrdersList = (o) => {
    if (!Array.isArray(o)) return;
    let newArrivals = 0;
    o.forEach((item) => {
      if (item.orderId && !knownOrderIdsRef.current.has(item.orderId)) {
        if (initialLoadedRef.current) newArrivals++;
        knownOrderIdsRef.current.add(item.orderId);
      }
    });
    if (newArrivals > 0 && soundEnabled) {
      playNotificationChime();
      message.info(`🔔 มีคำสั่งซื้อใหม่เข้ามา ${newArrivals} รายการ!`);
    }
    initialLoadedRef.current = true;
    setOrders(o);
    try {
      localStorage.setItem('cached_admin_orders', JSON.stringify(o));
    } catch {}
  };

  // โหลดเฉพาะออเดอร์สำหรับรอบเช็คอัตโนมัติ (ประหยัดโควตา D1 rows_read ไม่ดึงสินค้า 3,742 รายการซ้ำทุกรอบ)
  const pollOrdersOnly = async (silent = true) => {
    if (!silent) setLoading(true);
    try {
      const o = await fetchOrders().catch(() => null);
      applyOrdersList(o);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const refreshProductsOnly = async () => {
    setLoading(true);
    try {
      const p = await fetchProducts().catch(() => null);
      if (Array.isArray(p)) {
        setProducts(p);
        try {
          localStorage.setItem('cached_admin_products', JSON.stringify(p));
        } catch {}
      }
    } finally {
      setLoading(false);
    }
  };

  const refreshMembersOnly = async () => {
    setLoading(true);
    try {
      const [m, o] = await Promise.all([
        fetchMembers().catch(() => null),
        fetchOrders().catch(() => null),
      ]);
      if (Array.isArray(m)) setMembers(m);
      applyOrdersList(o);
    } finally {
      setLoading(false);
    }
  };

  const refreshPromosOnly = async () => {
    setLoading(true);
    try {
      const pr = await fetchPromos().catch(() => null);
      if (Array.isArray(pr)) {
        setPromos(pr);
        try {
          localStorage.setItem('cached_admin_promos', JSON.stringify(pr));
        } catch {}
      }
    } finally {
      setLoading(false);
    }
  };

  const loadAllData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [o, p, m, pr] = await Promise.all([
        fetchOrders().catch(() => null),
        fetchProducts().catch(() => null),
        fetchMembers().catch(() => null),
        fetchPromos().catch(() => null),
      ]);

      applyOrdersList(o);
      if (Array.isArray(p)) {
        setProducts(p);
        try {
          localStorage.setItem('cached_admin_products', JSON.stringify(p));
        } catch {}
      }
      if (Array.isArray(m)) {
        setMembers(m);
      }
      if (Array.isArray(pr)) {
        setPromos(pr);
        try {
          localStorage.setItem('cached_admin_promos', JSON.stringify(pr));
        } catch {}
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!currentAdmin) return;
    loadAllData(false);
    const timer = setInterval(() => {
      pollOrdersOnly(true);
    }, 8000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        pollOrdersOnly(true);
      }
    };
    const onFocus = () => pollOrdersOnly(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [currentAdmin]);

  const urgentOrdersBadge = orders.filter((o) => {
    const meta = getStatusMeta(o.status, o);
    return (
      meta.name === 'รอตรวจของ' ||
      meta.name === 'รอลูกค้ายืนยัน' ||
      meta.name === 'รอตรวจสลิป'
    );
  }).length;

  const allowedNavItems = useMemo(() => {
    if (!currentAdmin) return [];
    const allItems = [
      {
        key: 'dashboard',
        allowed: hasPermission(currentAdmin, 'dashboard'),
        icon: <DashboardOutlined />,
        label: 'ภาพรวม (Dashboard)',
        sub: 'สรุปยอดขาย & สถิติร้าน',
      },
      {
        key: 'orders',
        allowed:
          hasPermission(currentAdmin, 'orders_view') ||
          hasPermission(currentAdmin, 'orders_manage'),
        icon: <ShoppingCartOutlined />,
        label: 'คำสั่งซื้อ (Orders)',
        sub: 'ตรวจของ สลิป & จัดส่ง',
        badge: urgentOrdersBadge,
      },
      {
        key: 'products',
        allowed:
          hasPermission(currentAdmin, 'products_view') ||
          hasPermission(currentAdmin, 'products_manage'),
        icon: <AppstoreOutlined />,
        label: 'รายการสินค้า (Products)',
        sub: 'สต็อก ราคา รูป AI & POSPOS',
      },
      {
        key: 'members',
        allowed: hasPermission(currentAdmin, 'members'),
        icon: <TeamOutlined />,
        label: 'ลูกค้า & สมาชิก (CRM)',
        sub: 'วิเคราะห์ของหมด & LINE',
      },
      {
        key: 'promos',
        allowed: hasPermission(currentAdmin, 'promos'),
        icon: <TagOutlined />,
        label: 'โค้ดส่วนลด (Promos)',
        sub: 'คูปอง & โปรโมชั่น',
      },
      {
        key: 'staff_logs',
        allowed: hasPermission(currentAdmin, 'staff_logs'),
        icon: <SafetyCertificateOutlined />,
        label: 'พนักงาน & ประวัติ Log',
        sub: 'รหัสผ่าน สิทธิ์ & เช็ค Log',
      },
    ];
    return allItems.filter((it) => it.allowed);
  }, [currentAdmin, urgentOrdersBadge]);

  // Ensure activeTab is always within allowedNavItems for this staff member
  useEffect(() => {
    if (!currentAdmin || allowedNavItems.length === 0) return;
    if (!allowedNavItems.some((it) => it.key === activeTab)) {
      setActiveTab(allowedNavItems[0].key);
    }
  }, [currentAdmin, allowedNavItems, activeTab]);

  const handleLogout = async () => {
    if (!window.confirm('คุณต้องการออกจากระบบใช่หรือไม่?')) return;
    await logAdminActionApi({
      actionType: 'AUTH',
      actionLabel: 'ออกจากระบบ',
      targetId: currentAdmin?.username || '',
      details: `ผู้ใช้งาน "${currentAdmin?.displayName || ''}" กดออกจากระบบ`,
    });
    clearCurrentAdminSession();
    setCurrentAdmin(null);
  };

  const handleOpenOrder = (order) => {
    setViewingOrder(order);
    if (order?.orderId && !readOrderIds.includes(order.orderId)) {
      const next = [...readOrderIds, order.orderId];
      setReadOrderIds(next);
      try {
        localStorage.setItem('admin_read_orders', JSON.stringify(next));
      } catch {}
    }
  };

  const handleOrderUpdated = (updatedOrder) => {
    setViewingOrder(updatedOrder);
    setOrders((prev) =>
      prev.map((o) =>
        o.orderId === updatedOrder.orderId ? { ...o, ...updatedOrder } : o
      )
    );
  };

  const handleProductUpdated = (updatedProd) => {
    setProducts((prev) =>
      prev.map((p) =>
        String(p.id) === String(updatedProd.id) ? { ...p, ...updatedProd } : p
      )
    );
  };

  const handleMemberUpdated = (updatedMem) => {
    setMembers((prev) => {
      const exists = prev.some((m) => m.userId === updatedMem.userId);
      if (exists) {
        return prev.map((m) =>
          m.userId === updatedMem.userId ? { ...m, ...updatedMem } : m
        );
      }
      return [updatedMem, ...prev];
    });
  };

  const handleNavigate = (tab, filterPreset = 'all') => {
    if (!allowedNavItems.some((n) => n.key === tab)) {
      message.warning('รหัสผู้ใช้งานของคุณไม่มีสิทธิ์เข้าถึงเมนูนี้');
      return;
    }
    setActiveTab(tab);
    if (tab === 'orders') {
      setOrdersFilterPreset(filterPreset);
    }
    setMobileMenuOpen(false);
  };

  if (!currentAdmin) {
    return (
      <ConfigProvider
        theme={{
          token: {
            colorPrimary: '#2563eb',
            borderRadius: 12,
            fontFamily: "'Prompt', 'Inter', sans-serif",
          },
        }}
      >
        <AdminLoginScreen
          onAuthenticated={(userObj) => setCurrentAdmin(userObj)}
        />
      </ConfigProvider>
    );
  }

  const currentNav =
    allowedNavItems.find((n) => n.key === activeTab) ||
    allowedNavItems[0] || { label: 'ระบบจัดการร้านค้า' };

  const thaiDateStr = new Date().toLocaleDateString('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const canExportDb = hasPermission(currentAdmin, 'export_db');
  const canManageOrders = hasPermission(currentAdmin, 'orders_manage');
  const canManageProducts = hasPermission(currentAdmin, 'products_manage');

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full justify-between p-4">
      <div>
        {/* Brand Logo Card */}
        <div className="flex items-center gap-3 p-3 rounded-2xl bg-gradient-to-br from-[#388BC2] to-[#1e5274] text-white shadow-md shadow-sky-900/15 mb-4">
          <img
            src={`${import.meta.env.BASE_URL}kuekoonkan-logo.jpg`}
            alt="ร้านเกื้อกูลกัน"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
            className="w-11 h-11 rounded-full object-cover border-2 border-white/80 shadow-xs shrink-0 bg-white"
          />
          <div className="min-w-0">
            <div className="font-extrabold text-base leading-tight truncate">
              Admin เกื้อกูลกัน
            </div>
            <div className="text-[11px] text-sky-100 font-medium tracking-wide">
              LINE MINI APP SYSTEM
            </div>
          </div>
        </div>

        {/* Active Staff Identity Card */}
        <div className="mb-4 px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10.5px] text-slate-400 font-semibold">
              ผู้ใช้งานขณะนี้
            </div>
            <div className="font-extrabold text-xs text-slate-800 truncate">
              👤 {currentAdmin.displayName}
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-mono text-[10.5px] font-bold shrink-0">
            @{currentAdmin.username}
          </span>
        </div>

        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-3 mb-2">
          เมนูที่คุณได้รับสิทธิ์ ({allowedNavItems.length})
        </div>

        <nav className="space-y-1.5">
          {allowedNavItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavigate(item.key, item.key === 'orders' ? 'รอตรวจของ' : 'all')}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-left transition cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md shadow-blue-500/20'
                    : 'text-slate-600 hover:bg-slate-100/90 hover:text-slate-900'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-lg shrink-0 flex items-center">
                    {item.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="font-bold text-xs sm:text-sm truncate">
                      {item.label}
                    </div>
                    <div
                      className={`text-[10.5px] truncate ${
                        active ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {item.sub}
                    </div>
                  </div>
                </div>
                {item.badge > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                      active
                        ? 'bg-white text-blue-600'
                        : 'bg-rose-500 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Sidebar Footer Controls */}
      <div className="pt-4 border-t border-slate-200/80 space-y-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              localStorage.setItem('admin_sound_enabled', String(next));
              if (next) playNotificationChime();
            }}
            className={`flex-1 px-2.5 py-2 rounded-xl text-xs font-bold flex items-center justify-between border cursor-pointer transition ${
              soundEnabled
                ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <SoundOutlined /> เสียงเตือน
            </span>
            <span>{soundEnabled ? 'เปิด' : 'ปิด'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              playNotificationChime();
              message.info('🔊 ทดสอบเสียง AI: "ออเดอร์เข้าแล้วค่ะ"');
            }}
            className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200 text-xs font-bold cursor-pointer transition"
            title="ทดสอบเสียง AI แจ้งเตือน"
          >
            🔊 ทดสอบ
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setChangePwdOpen(true)}
            className="px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition"
          >
            <KeyOutlined /> เปลี่ยนรหัส
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition"
          >
            <LogoutOutlined /> ออกจากระบบ
          </button>
        </div>

        <div className="px-2 pt-1 flex items-center justify-between text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Audit Log Active
          </span>
          <span>D1 Edge</span>
        </div>
      </div>
    </div>
  );

  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#2563eb',
          borderRadius: 12,
          fontFamily: "'Prompt', 'Inter', sans-serif",
        },
      }}
    >
      <div className="min-h-screen flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-68 shrink-0 bg-white/95 border-r border-slate-200/80 sticky top-0 h-screen">
          {renderSidebarContent()}
        </aside>

        {/* Mobile Sidebar Drawer */}
        <Drawer
          open={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
          placement="left"
          width={280}
          styles={{ body: { padding: 0 } }}
        >
          {renderSidebarContent()}
        </Drawer>

        {/* Main Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Frosted Glass Top Header */}
          <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-7 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 rounded-xl bg-slate-100 text-slate-700 cursor-pointer"
              >
                <MenuOutlined />
              </button>
              <div>
                <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 m-0 leading-tight">
                  {currentNav.label}
                </h1>
                <p className="text-xs text-slate-400 m-0 hidden sm:block">
                  เข้าใช้งานโดย: <b className="text-slate-600">{currentAdmin.displayName}</b> — ทุกคำสั่งถูกบันทึกเวลาและชื่อผู้กดอัตโนมัติ
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100/90 text-slate-600 text-xs font-semibold">
                📅 {thaiDateStr}
              </span>

              {canExportDb && (
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <DatabaseOutlined /> Export ฐานข้อมูล
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'orders') pollOrdersOnly(false);
                  else if (activeTab === 'products') refreshProductsOnly();
                  else if (activeTab === 'members') refreshMembersOnly();
                  else if (activeTab === 'promos') refreshPromosOnly();
                  else loadAllData(false);
                }}
                disabled={loading}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm shadow-blue-500/20 cursor-pointer transition"
              >
                <ReloadOutlined spin={loading} /> รีเฟรชข้อมูล
              </button>
            </div>
          </header>

          {/* Page Body */}
          <main className="p-4 sm:p-7 flex-1 max-w-[1600px] w-full mx-auto">
            {activeTab === 'dashboard' &&
              hasPermission(currentAdmin, 'dashboard') && (
                <DashboardPage
                  orders={orders}
                  products={products}
                  members={members}
                  loading={loading}
                  onNavigate={handleNavigate}
                  onOpenOrder={handleOpenOrder}
                  onOpenExport={() => canExportDb && setExportOpen(true)}
                  onOpenSlip={(url, orderId) => setSlipPreview({ url, orderId })}
                />
              )}

            {activeTab === 'orders' && (
              <OrdersPage
                orders={orders}
                loading={loading}
                initialStatusFilter={ordersFilterPreset}
                readOrderIds={readOrderIds}
                onOpenOrder={handleOpenOrder}
                onOpenSlip={(url, orderId) => setSlipPreview({ url, orderId })}
                onRefresh={() => pollOrdersOnly(false)}
              />
            )}

            {activeTab === 'products' && (
              <ProductsPage
                products={products}
                loading={loading}
                canManageProducts={canManageProducts}
                canExportProducts={canExportDb}
                onProductUpdated={handleProductUpdated}
                onRefresh={() => refreshProductsOnly()}
              />
            )}

            {activeTab === 'members' &&
              hasPermission(currentAdmin, 'members') && (
                <MembersPage
                  members={members}
                  orders={orders}
                  products={products}
                  loading={loading}
                  onMemberUpdated={handleMemberUpdated}
                  onOpenOrder={handleOpenOrder}
                  onRefresh={() => refreshMembersOnly()}
                />
              )}

            {activeTab === 'promos' &&
              hasPermission(currentAdmin, 'promos') && (
                <PromosPage
                  promos={promos}
                  loading={loading}
                  onPromosChange={setPromos}
                  onRefresh={() => refreshPromosOnly()}
                />
              )}

            {activeTab === 'staff_logs' &&
              hasPermission(currentAdmin, 'staff_logs') && (
                <StaffLogsPage
                  currentAdmin={currentAdmin}
                  onCurrentAdminUpdated={(updated) => {
                    setCurrentAdmin(updated);
                    saveCurrentAdminSession(updated, true);
                  }}
                />
              )}
          </main>
        </div>

        {/* Shared Order Detail Modal */}
        <OrderDetailModal
          open={!!viewingOrder}
          order={viewingOrder}
          products={products}
          canManageOrders={canManageOrders}
          currentAdmin={currentAdmin}
          onClose={() => setViewingOrder(null)}
          onOrderUpdated={handleOrderUpdated}
          onOpenSlip={(url, orderId) => setSlipPreview({ url, orderId })}
        />

        {/* Shared Export Database Modal */}
        {canExportDb && (
          <ExportModal
            open={exportOpen}
            onClose={() => setExportOpen(false)}
            orders={orders}
            products={products}
            members={members}
            promos={promos}
          />
        )}

        {/* Change Password Modal */}
        <ChangePasswordModal
          open={changePwdOpen}
          onClose={() => setChangePwdOpen(false)}
        />

        {/* Slip Image Preview Modal */}
        <Modal
          open={!!slipPreview}
          onCancel={() => setSlipPreview(null)}
          footer={null}
          width={480}
          zIndex={1200}
          title={`🧾 สลิปการโอนเงิน — ${slipPreview?.orderId || ''}`}
        >
          {slipPreview && (
            <div className="space-y-3 mt-3 text-center">
              <img
                src={slipPreview.url}
                alt="Payment Slip"
                className="max-h-[65vh] mx-auto rounded-xl border border-slate-200 object-contain"
              />
              <div>
                <a
                  href={slipPreview.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-bold text-blue-600 underline"
                >
                  เปิดรูปสลิปขนาดเต็มในแท็บใหม่ ↗
                </a>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </ConfigProvider>
  );
}
