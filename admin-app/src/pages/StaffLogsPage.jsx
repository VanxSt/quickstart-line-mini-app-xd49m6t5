import { useEffect, useMemo, useState } from 'react';
import { Input, Select, Switch, Modal, Checkbox, Pagination, message } from 'antd';
import {
  SearchOutlined,
  PlusOutlined,
  ReloadOutlined,
  DownloadOutlined,
  SafetyCertificateOutlined,
  FileSearchOutlined,
} from '@ant-design/icons';
import {
  fetchAdminUsersApi,
  saveAdminUserApi,
  deleteAdminUserApi,
  fetchAdminLogsApi,
  logAdminActionApi,
  DEFAULT_PERMISSIONS_BY_ROLE,
} from '../api/client';
import { toCsv, triggerDownload } from '../components/ExportModal';

export const PERMISSION_DEFINITIONS = [
  {
    key: 'dashboard',
    label: '📊 ดูหน้าภาพรวม & ยอดขายร้าน',
    desc: 'เห็นยอดขายรวม ยอดขายวันนี้ กราฟ 7 วัน และสินค้าขายดี',
  },
  {
    key: 'orders_view',
    label: '🛒 เปิดดูรายการคำสั่งซื้อ',
    desc: 'ดูรายการออเดอร์ ที่อยู่จัดส่ง แผนที่ GPS และสลิปโอนเงิน',
  },
  {
    key: 'orders_manage',
    label: '✏️ จัดการ & แก้ไขคำสั่งซื้อ',
    desc: 'เปลี่ยนสถานะบิล แก้ไขรายการสินค้า แนบสลิป และยกเลิกออเดอร์',
  },
  {
    key: 'products_view',
    label: '📦 เปิดดูรายการสินค้า & สต็อก',
    desc: 'ดูรายการสินค้า ราคา และจำนวนสต็อกคงเหลือ',
  },
  {
    key: 'products_manage',
    label: '🏷️ แก้ไขราคา/สต็อก รูปภาพ AI & ซิงค์ POSPOS',
    desc: 'ปรับราคา สต็อก เปิด-ปิดสินค้าหน้าร้าน อัปโหลดรูป และซิงค์ POSPOS',
  },
  {
    key: 'members',
    label: '👥 ดูข้อมูลลูกค้า CRM & ทักแจ้งเตือน LINE',
    desc: 'ดูประวัติลูกค้า แก้เบอร์โทร/ชื่อร้าน และกดส่ง LINE เตือนของใกล้หมด',
  },
  {
    key: 'promos',
    label: '🎟️ จัดการโค้ดส่วนลด & โปรโมชั่น',
    desc: 'สร้าง แก้ไข เปิด-ปิด และลบคูปองส่วนลด',
  },
  {
    key: 'export_db',
    label: '💾 ดาวน์โหลดสำรองฐานข้อมูล (Export)',
    desc: 'กด Export ไฟล์ JSON, SQL และ Excel CSV ของร้าน',
  },
  {
    key: 'staff_logs',
    label: '🔐 จัดการรหัสพนักงาน กำหนดสิทธิ์ & ดู Log',
    desc: 'เพิ่ม/ลบรหัสพนักงาน ตั้งค่าสิทธิ์ และตรวจสอบประวัติการกดคำสั่งทั้งหมด',
  },
];

const ROLE_META = {
  owner: {
    label: '👑 เจ้าของร้าน (Super Admin)',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  manager: {
    label: '👔 ผู้จัดการร้าน',
    badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  order_staff: {
    label: '📦 พนักงานออเดอร์ & แพ็คสินค้า',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  stock_staff: {
    label: '🏷️ พนักงานดูแลสต็อกสินค้า',
    badgeCls: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  staff: {
    label: '🧑‍💼 พนักงานทั่วไป',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

const ACTION_TYPE_BADGE = {
  ORDER: { label: '🛒 คำสั่งซื้อ', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  PRODUCT: { label: '📦 สินค้า/สต็อก', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  MEMBER: { label: '👥 ลูกค้า CRM', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  PROMO: { label: '🎟️ โค้ดส่วนลด', cls: 'bg-pink-50 text-pink-700 border-pink-200' },
  AUTH: { label: '🔑 เข้า-ออกระบบ', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  EXPORT: { label: '💾 สำรองข้อมูล', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  STAFF: { label: '🔐 จัดการพนักงาน', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

export default function StaffLogsPage({ currentAdmin, onCurrentAdminUpdated }) {
  const [subTab, setSubTab] = useState('logs'); // 'logs' | 'users'
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);

  // Logs filters
  const [logSearch, setLogSearch] = useState('');
  const [logStaffFilter, setLogStaffFilter] = useState('all');
  const [logTypeFilter, setLogTypeFilter] = useState('all');
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(30);

  // Create / Edit Staff Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [isNewUser, setIsNewUser] = useState(true);
  const [formUsername, setFormUsername] = useState('');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState('order_staff');
  const [formPermissions, setFormPermissions] = useState(
    DEFAULT_PERMISSIONS_BY_ROLE.order_staff
  );
  const [formActive, setFormActive] = useState(true);
  const [savingUser, setSavingUser] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [uList, lList] = await Promise.all([
        fetchAdminUsersApi().catch(() => []),
        fetchAdminLogsApi(500).catch(() => []),
      ]);
      setUsers(uList);
      setLogs(lList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const staffOptionsInLogs = useMemo(() => {
    const map = new Map();
    logs.forEach((l) => {
      if (l.username && !map.has(l.username)) {
        map.set(l.username, l.staff_name || l.username);
      }
    });
    users.forEach((u) => {
      if (u.username && !map.has(u.username)) {
        map.set(u.username, u.displayName || u.username);
      }
    });
    return Array.from(map.entries()).map(([uname, sname]) => ({
      value: uname,
      label: `👤 ${sname} (${uname})`,
    }));
  }, [logs, users]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (logStaffFilter !== 'all' && l.username !== logStaffFilter) {
        return false;
      }
      if (logTypeFilter !== 'all' && l.action_type !== logTypeFilter) {
        return false;
      }
      if (q) {
        const hay = `${l.staff_name || ''} ${l.username || ''} ${
          l.action_label || ''
        } ${l.target_id || ''} ${l.details || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, logSearch, logStaffFilter, logTypeFilter]);

  const pagedLogs = useMemo(() => {
    const start = (logPage - 1) * logPageSize;
    return filteredLogs.slice(start, start + logPageSize);
  }, [filteredLogs, logPage, logPageSize]);

  const todayActionCount = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return logs.filter((l) => String(l.timestamp || '').startsWith(todayStr))
      .length;
  }, [logs]);

  const openCreateModal = () => {
    setIsNewUser(true);
    setFormUsername('');
    setFormDisplayName('');
    setFormPassword('');
    setFormRole('order_staff');
    setFormPermissions({ ...DEFAULT_PERMISSIONS_BY_ROLE.order_staff });
    setFormActive(true);
    setModalOpen(true);
  };

  const openEditModal = (u) => {
    setIsNewUser(false);
    setFormUsername(u.username);
    setFormDisplayName(u.displayName);
    setFormPassword('');
    setFormRole(u.role || 'staff');
    setFormPermissions({
      ...(DEFAULT_PERMISSIONS_BY_ROLE[u.role] || {}),
      ...(u.permissions || {}),
    });
    setFormActive(u.isActive !== false);
    setModalOpen(true);
  };

  const applyRolePreset = (roleKey) => {
    setFormRole(roleKey);
    if (DEFAULT_PERMISSIONS_BY_ROLE[roleKey]) {
      setFormPermissions({ ...DEFAULT_PERMISSIONS_BY_ROLE[roleKey] });
    }
  };

  const handleSaveUser = async () => {
    const cleanU = formUsername
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '');
    const cleanName = formDisplayName.trim();
    if (!cleanU || !cleanName) {
      message.warning('กรุณากรอกรหัสผู้ใช้งาน (ภาษาอังกฤษ/ตัวเลข) และชื่อพนักงาน');
      return;
    }
    if (isNewUser && (!formPassword || formPassword.length < 4)) {
      message.warning('กรุณาตั้งรหัสผ่านอย่างน้อย 4 ตัวอักษรสำหรับรหัสใหม่');
      return;
    }

    // Ensure if orders_manage is checked, orders_view is also checked; same for products
    const normalizedPerms = { ...formPermissions };
    if (normalizedPerms.orders_manage) normalizedPerms.orders_view = true;
    if (normalizedPerms.products_manage) normalizedPerms.products_view = true;

    setSavingUser(true);
    try {
      await saveAdminUserApi(
        {
          username: cleanU,
          displayName: cleanName,
          password: formPassword,
          role: formRole,
          permissions: normalizedPerms,
          isActive: cleanU === 'admin' ? true : formActive,
        },
        isNewUser
      );
      message.success(
        isNewUser
          ? `เพิ่มรหัสพนักงาน "${cleanName}" (${cleanU}) สำเร็จ!`
          : `บันทึกสิทธิ์และข้อมูลของ "${cleanName}" สำเร็จ!`
      );
      if (currentAdmin?.username === cleanU && onCurrentAdminUpdated) {
        onCurrentAdminUpdated({
          ...currentAdmin,
          displayName: cleanName,
          role: cleanU === 'admin' ? 'owner' : formRole,
          permissions:
            cleanU === 'admin'
              ? DEFAULT_PERMISSIONS_BY_ROLE.owner
              : normalizedPerms,
        });
      }
      setModalOpen(false);
      loadData();
    } catch (err) {
      message.error(err.message || 'บันทึกข้อมูลพนักงานไม่สำเร็จ');
    } finally {
      setSavingUser(false);
    }
  };

  const handleToggleUserActive = async (u, checked) => {
    if (u.username === 'admin') {
      message.warning('ไม่สามารถระงับบัญชีเจ้าของร้านหลัก (admin) ได้');
      return;
    }
    try {
      await saveAdminUserApi(
        {
          username: u.username,
          displayName: u.displayName,
          password: '',
          role: u.role,
          permissions: u.permissions,
          isActive: checked,
        },
        false
      );
      message.success(
        checked
          ? `เปิดใช้งานรหัส "${u.displayName}" แล้ว`
          : `ระงับการใช้งานรหัส "${u.displayName}" ชั่วคราวแล้ว`
      );
      loadData();
    } catch (err) {
      message.error(err.message);
    }
  };

  const handleDeleteUser = async (u) => {
    if (u.username === 'admin') {
      message.warning('ไม่สามารถลบบัญชีเจ้าของร้านหลัก (admin) ได้');
      return;
    }
    if (u.username === currentAdmin?.username) {
      message.warning('ไม่สามารถลบบัญชีที่คุณกำลังล็อกอินใช้งานอยู่ได้');
      return;
    }
    if (
      !window.confirm(
        `ต้องการลบรหัสพนักงาน "${u.displayName}" (${u.username}) ออกจากระบบใช่หรือไม่?\n(ประวัติ Log เก่าที่พนักงานเคยกดไว้จะยังคงถูกเก็บไว้ตรวจสอบได้เหมือนเดิม)`
      )
    ) {
      return;
    }
    try {
      await deleteAdminUserApi(u.username, u.displayName);
      message.success(`ลบรหัสพนักงาน "${u.displayName}" เรียบร้อยแล้ว`);
      loadData();
    } catch (err) {
      message.error(err.message);
    }
  };

  const handleExportLogsCsv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csv = toCsv(filteredLogs, [
      {
        label: 'วันเวลา',
        get: (r) =>
          r.timestamp
            ? new Date(r.timestamp).toLocaleString('th-TH', {
                dateStyle: 'short',
                timeStyle: 'medium',
              })
            : '-',
      },
      { label: 'ชื่อพนักงานผู้กดคำสั่ง', get: (r) => r.staff_name },
      { label: 'รหัสล็อกอิน (Username)', get: (r) => r.username },
      { label: 'ตำแหน่ง', get: (r) => r.role },
      { label: 'หมวดหมู่', get: (r) => r.action_type },
      { label: 'คำสั่งที่กด', get: (r) => r.action_label },
      { label: 'รหัสอ้างอิง (บิล/สินค้า/คูปอง)', get: (r) => r.target_id },
      { label: 'รายละเอียดการเปลี่ยนแปลง', get: (r) => r.details },
    ]);
    triggerDownload(
      csv,
      `kuekoonkan-staff-audit-logs-${dateStamp}.csv`,
      'text/csv;charset=utf-8'
    );
    logAdminActionApi({
      actionType: 'EXPORT',
      actionLabel: 'Export ประวัติ Log พนักงาน',
      targetId: 'admin_logs',
      details: `ดาวน์โหลดไฟล์ประวัติการทำงานพนักงานจำนวน ${filteredLogs.length} รายการ`,
    });
    message.success('ดาวน์โหลดไฟล์ประวัติ Log พนักงาน (.csv) สำเร็จ!');
  };

  return (
    <div className="space-y-5">
      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">รหัสแอดมิน & พนักงานทั้งหมด</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">
            {users.length} บัญชี
          </div>
          <div className="text-[11px] text-emerald-600 font-semibold mt-1">
            🟢 เปิดใช้งาน {users.filter((u) => u.isActive).length} บัญชี
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">ประวัติคำสั่งที่บันทึกไว้ (Audit Log)</div>
          <div className="text-2xl font-extrabold text-blue-600 mt-1">
            {logs.length.toLocaleString()} รายการ
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            เก็บลงฐานข้อมูล Cloudflare D1 อัตโนมัติ
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">การกดคำสั่งวันนี้</div>
          <div className="text-2xl font-extrabold text-violet-600 mt-1">
            {todayActionCount.toLocaleString()} ครั้ง
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            ตรวจสอบย้อนหลังได้ทุกการกด
          </div>
        </div>

        <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-2xl p-4 text-white shadow-xs">
          <div className="text-xs text-slate-300">กำลังล็อกอินในชื่อ</div>
          <div className="text-base font-extrabold mt-1 truncate">
            👤 {currentAdmin?.displayName || 'เจ้าของร้าน'}
          </div>
          <div className="text-[11px] text-sky-300 font-mono mt-1">
            @{currentAdmin?.username || 'admin'} •{' '}
            {ROLE_META[currentAdmin?.role]?.label || currentAdmin?.role}
          </div>
        </div>
      </div>

      {/* Sub-navigation Switcher */}
      <div className="bg-white rounded-2xl p-2 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              subTab === 'logs'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <FileSearchOutlined />
            <span>📋 ประวัติการกดคำสั่งของพนักงาน (Audit Log)</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('users')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              subTab === 'users'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <SafetyCertificateOutlined />
            <span>🔐 จัดการรหัสพนักงาน & กำหนดสิทธิ์ ({users.length})</span>
          </button>
        </div>

        <div className="flex gap-2 pr-1">
          <button
            type="button"
            onClick={() => {
              setSubTab('users');
              openCreateModal();
            }}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <PlusOutlined /> เพิ่มรหัสแอดมิน / พนักงานใหม่
          </button>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-600 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ReloadOutlined spin={loading} /> รีเฟรช
          </button>
        </div>
      </div>

      {/* ======================================================== */}
      {/* SUB-TAB 1: STAFF ACTIVITY AUDIT LOGS                     */}
      {/* ======================================================== */}
      {subTab === 'logs' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <Input
                allowClear
                prefix={<SearchOutlined className="text-slate-400" />}
                placeholder="ค้นหาเลขบิล ORD-..., รหัสสินค้า, ชื่อพนักงาน, คำสั่ง..."
                value={logSearch}
                onChange={(e) => {
                  setLogSearch(e.target.value);
                  setLogPage(1);
                }}
                className="max-w-xs rounded-xl"
              />

              <Select
                value={logStaffFilter}
                onChange={(v) => {
                  setLogStaffFilter(v);
                  setLogPage(1);
                }}
                style={{ width: 210 }}
                options={[
                  { value: 'all', label: '👥 พนักงานทุกคน' },
                  ...staffOptionsInLogs,
                ]}
              />

              <Select
                value={logTypeFilter}
                onChange={(v) => {
                  setLogTypeFilter(v);
                  setLogPage(1);
                }}
                style={{ width: 185 }}
                options={[
                  { value: 'all', label: '📂 ทุกประเภทคำสั่ง' },
                  { value: 'ORDER', label: '🛒 คำสั่งซื้อ (ออเดอร์)' },
                  { value: 'PRODUCT', label: '📦 สินค้า & สต็อก' },
                  { value: 'MEMBER', label: '👥 ลูกค้า CRM' },
                  { value: 'PROMO', label: '🎟️ โค้ดส่วนลด' },
                  { value: 'AUTH', label: '🔑 เข้า-ออกระบบ / รหัสผิด' },
                  { value: 'STAFF', label: '🔐 จัดการรหัสพนักงาน' },
                  { value: 'EXPORT', label: '💾 Export ข้อมูล' },
                ]}
              />
            </div>

            <button
              type="button"
              onClick={handleExportLogsCsv}
              className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <DownloadOutlined /> Export ประวัติ Log (.CSV)
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">
                      วัน-เวลาที่กดคำสั่ง
                    </th>
                    <th className="py-3 px-4 font-semibold">พนักงานผู้กด</th>
                    <th className="py-3 px-4 font-semibold">หมวด / คำสั่ง</th>
                    <th className="py-3 px-4 font-semibold">รายการอ้างอิง</th>
                    <th className="py-3 px-4 font-semibold">
                      รายละเอียดการทำรายการ (ก่อนแก้ ➔ หลังแก้)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-14 text-center text-slate-400">
                        {loading
                          ? 'กำลังโหลดประวัติการทำงานของพนักงาน...'
                          : 'ไม่พบประวัติการกดคำสั่งตามเงื่อนไขที่เลือก'}
                      </td>
                    </tr>
                  ) : (
                    pagedLogs.map((log) => {
                      const dtStr = log.timestamp
                        ? new Date(log.timestamp).toLocaleString('th-TH', {
                            day: 'numeric',
                            month: 'short',
                            year: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })
                        : '-';
                      const typeMeta = ACTION_TYPE_BADGE[log.action_type] || {
                        label: log.action_type || 'ทั่วไป',
                        cls: 'bg-slate-100 text-slate-600 border-slate-200',
                      };
                      const isFailedAuth =
                        log.action_type === 'AUTH' &&
                        (String(log.action_label).includes('ผิด') ||
                          String(log.action_label).includes('ไม่สำเร็จ') ||
                          String(log.action_label).includes('ระงับ'));

                      return (
                        <tr
                          key={log.id}
                          className={
                            isFailedAuth
                              ? 'bg-rose-50/40 hover:bg-rose-50/70'
                              : 'hover:bg-blue-50/30'
                          }
                        >
                          <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap font-mono">
                            {dtStr}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-bold text-slate-800 text-xs sm:text-sm">
                              👤 {log.staff_name || log.username}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              @{log.username}
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[10.5px] font-bold border ${typeMeta.cls}`}
                            >
                              {typeMeta.label}
                            </span>
                            <div
                              className={`font-bold text-xs mt-1 ${
                                isFailedAuth ? 'text-rose-600' : 'text-slate-800'
                              }`}
                            >
                              {log.action_label}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-xs font-bold text-blue-600 whitespace-nowrap">
                            {log.target_id || '-'}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 leading-relaxed max-w-xl">
                            {log.details || '-'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="p-3.5 border-t border-slate-100 flex justify-between items-center">
              <span className="text-xs text-slate-400">
                แสดง {pagedLogs.length} จาก {filteredLogs.length.toLocaleString()}{' '}
                รายการ
              </span>
              <Pagination
                size="small"
                current={logPage}
                pageSize={logPageSize}
                total={filteredLogs.length}
                onChange={(p, ps) => {
                  setLogPage(p);
                  setLogPageSize(ps);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* SUB-TAB 2: STAFF ACCOUNTS & PERMISSIONS MANAGEMENT       */}
      {/* ======================================================== */}
      {subTab === 'users' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                  <th className="py-3.5 px-4 font-semibold">
                    ชื่อพนักงาน / รหัสล็อกอิน
                  </th>
                  <th className="py-3.5 px-4 font-semibold">ตำแหน่ง</th>
                  <th className="py-3.5 px-4 font-semibold">
                    สิทธิ์การเข้าถึงเมนูและคำสั่ง
                  </th>
                  <th className="py-3.5 px-4 font-semibold">เข้าสู่ระบบล่าสุด</th>
                  <th className="py-3.5 px-4 font-semibold text-center">
                    สถานะบัญชี
                  </th>
                  <th className="py-3.5 px-4 font-semibold text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const rMeta = ROLE_META[u.role] || ROLE_META.staff;
                  const perms =
                    u.role === 'owner'
                      ? DEFAULT_PERMISSIONS_BY_ROLE.owner
                      : u.permissions || {};
                  const enabledPerms = PERMISSION_DEFINITIONS.filter(
                    (pd) => perms[pd.key]
                  );

                  return (
                    <tr key={u.username} className="hover:bg-blue-50/30">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-800">
                          {u.displayName}
                        </div>
                        <div className="text-xs font-mono text-blue-600">
                          รหัสล็อกอิน: <b>{u.username}</b>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-full text-xs font-bold border ${rMeta.badgeCls}`}
                        >
                          {rMeta.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 max-w-md">
                        {u.role === 'owner' ? (
                          <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                            ✨ เข้าถึงและจัดการได้ทุกส่วน 100%
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {enabledPerms.map((ep) => (
                              <span
                                key={ep.key}
                                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold"
                              >
                                {ep.label.split(' ')[0]}{' '}
                                {ep.label.replace(/^[^\s]+\s/, '').slice(0, 18)}
                              </span>
                            ))}
                            {enabledPerms.length === 0 && (
                              <span className="text-xs text-rose-500">
                                ยังไม่ได้เปิดสิทธิ์ใดๆ
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500">
                        {u.lastLoginAt
                          ? new Date(u.lastLoginAt).toLocaleString('th-TH', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })
                          : 'ยังไม่เคยเข้าสู่ระบบ'}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <Switch
                          size="small"
                          disabled={u.username === 'admin'}
                          checked={u.isActive !== false}
                          onChange={(checked) => handleToggleUserActive(u, checked)}
                        />
                      </td>
                      <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white font-bold text-xs transition cursor-pointer"
                        >
                          ✏️ ตั้งค่าสิทธิ์ / รหัสผ่าน
                        </button>
                        {u.username !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-xs cursor-pointer"
                          >
                            🗑️ ลบ
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Staff Modal */}
      <Modal
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        footer={null}
        width={640}
        title={
          <div className="font-extrabold text-base text-slate-800">
            {isNewUser
              ? '➕ เพิ่มรหัสพนักงานใหม่ & กำหนดสิทธิ์เข้าใช้งาน'
              : `✏️ แก้ไขข้อมูลและสิทธิ์ของ "${formDisplayName}" (${formUsername})`}
          </div>
        }
      >
        <div className="space-y-4 mt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                🆔 รหัสผู้ใช้งานสำหรับล็อกอิน (Username) *
              </label>
              <Input
                disabled={!isNewUser}
                value={formUsername}
                onChange={(e) =>
                  setFormUsername(
                    e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, '')
                  )
                }
                placeholder="ภาษาอังกฤษหรือตัวเลข เช่น ae, may, pack01"
                className="font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                👤 ชื่อพนักงาน (ใช้แสดงในบิลและประวัติ Log) *
              </label>
              <Input
                value={formDisplayName}
                onChange={(e) => setFormDisplayName(e.target.value)}
                placeholder="เช่น พี่แอ้, น้องเมย์ (ฝ่ายแพ็คสินค้า)"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                🔑 {isNewUser ? 'ตั้งรหัสผ่าน / PIN *' : 'เปลี่ยนรหัสผ่านใหม่ (เว้นว่างถ้าใช้รหัสเดิม)'}
              </label>
              <Input.Password
                value={formPassword}
                onChange={(e) => setFormPassword(e.target.value)}
                placeholder={
                  isNewUser
                    ? 'อย่างน้อย 4 ตัวอักษร เช่น 1122'
                    : 'เว้นว่างไว้หากไม่ต้องการเปลี่ยนรหัสผ่าน'
                }
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                👔 เลือกชุดตำแหน่งมาตรฐาน (ปรับสิทธิ์ด้านล่างต่อได้)
              </label>
              <Select
                disabled={formUsername === 'admin'}
                value={formRole}
                onChange={applyRolePreset}
                className="w-full"
                options={[
                  { value: 'order_staff', label: '📦 พนักงานออเดอร์ & แพ็คสินค้า' },
                  { value: 'stock_staff', label: '🏷️ พนักงานดูแลสต็อกสินค้า' },
                  { value: 'manager', label: '👔 ผู้จัดการร้าน (ครบยกเว้นแก้รหัสพนักงาน)' },
                  { value: 'owner', label: '👑 เจ้าของร้าน / Super Admin (ครบทุกส่วน)' },
                ]}
              />
            </div>
          </div>

          {/* Granular Permissions Checklist */}
          <div>
            <div className="text-xs font-extrabold text-slate-800 mb-2">
              🛡️ กำหนดสิทธิ์การเข้าถึงแต่ละส่วน (ติ๊กเปิดเฉพาะหน้าที่อนุญาตให้พนักงานคนนี้ใช้):
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
              {PERMISSION_DEFINITIONS.map((perm) => {
                const lockedOwner =
                  formUsername === 'admin' || formRole === 'owner';
                const checked = lockedOwner ? true : !!formPermissions[perm.key];
                return (
                  <label
                    key={perm.key}
                    className={`p-2.5 rounded-xl border flex items-start gap-2.5 cursor-pointer transition ${
                      checked
                        ? 'bg-white border-blue-200 shadow-2xs'
                        : 'bg-slate-50/60 border-slate-200/60 opacity-75'
                    }`}
                  >
                    <Checkbox
                      disabled={lockedOwner}
                      checked={checked}
                      onChange={(e) =>
                        setFormPermissions((prev) => ({
                          ...prev,
                          [perm.key]: e.target.checked,
                        }))
                      }
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800">
                        {perm.label}
                      </div>
                      <div className="text-[10.5px] text-slate-400 leading-snug mt-0.5">
                        {perm.desc}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-2">
              <Switch
                disabled={formUsername === 'admin'}
                checked={formUsername === 'admin' ? true : formActive}
                onChange={setFormActive}
              />
              <span className="text-xs font-bold text-slate-700">
                {formActive ? '🟢 เปิดให้ล็อกอินใช้งานได้' : '🚫 ระงับรหัสนี้ชั่วคราว'}
              </span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={savingUser}
                onClick={handleSaveUser}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
              >
                {savingUser ? 'กำลังบันทึก...' : '💾 บันทึกรหัสและสิทธิ์พนักงาน'}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
