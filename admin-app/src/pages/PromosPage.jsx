import { useMemo, useState } from 'react';
import { Input, Select, Switch, Modal, Checkbox, message } from 'antd';
import { SearchOutlined, PlusOutlined, CopyOutlined } from '@ant-design/icons';
import { getPromoStatusInfo } from '../utils/helpers';
import {
  savePromoCodeApi,
  togglePromoCodeApi,
  deletePromoCodeApi,
} from '../api/client';

export default function PromosPage({
  promos,
  loading,
  onPromosChange,
  onRefresh,
}) {
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [isEdit, setIsEdit] = useState(false);
  const [code, setCode] = useState('');
  const [type, setType] = useState('fixed');
  const [val, setVal] = useState(50);
  const [minSpend, setMinSpend] = useState(0);
  const [maxDiscount, setMaxDiscount] = useState(100);
  const [description, setDescription] = useState('');
  const [noExpiry, setNoExpiry] = useState(true);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const stats = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let expired = 0;
    promos.forEach((p) => {
      const info = getPromoStatusInfo(p);
      if (info.status === 'active') active++;
      else if (info.status === 'inactive') inactive++;
      else expired++;
    });
    return { total: promos.length, active, inactive, expired };
  }, [promos]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return promos.filter((p) => {
      if (q) {
        const mc = String(p.code || '').toLowerCase().includes(q);
        const md = String(p.description || '').toLowerCase().includes(q);
        if (!mc && !md) return false;
      }
      const info = getPromoStatusInfo(p);
      if (filterStatus === 'active') return info.status === 'active';
      if (filterStatus === 'inactive') return info.status === 'inactive';
      if (filterStatus === 'expired')
        return info.status === 'expired' || info.status === 'scheduled';
      return true;
    });
  }, [promos, search, filterStatus]);

  const openCreate = () => {
    setIsEdit(false);
    setCode('');
    setType('fixed');
    setVal(50);
    setMinSpend(0);
    setMaxDiscount(100);
    setDescription('');
    setNoExpiry(true);
    setStartDate('');
    setEndDate('');
    setIsActive(true);
    setModalOpen(true);
  };

  const openEdit = (p) => {
    setIsEdit(true);
    setCode(p.code);
    setType(p.type || 'fixed');
    setVal(p.type === 'percent' ? Number(p.percent || 10) : Number(p.amount || 0));
    setMinSpend(Number(p.min_spend || 0));
    setMaxDiscount(Number(p.max_discount || p.maxDiscount || 0));
    setDescription(p.description || '');
    const hasDates = !!(p.start_date || p.end_date);
    setNoExpiry(!hasDates);
    setStartDate(p.start_date || '');
    setEndDate(p.end_date || '');
    setIsActive(Number(p.is_active ?? 1) === 1);
    setModalOpen(true);
  };

  const handleSave = async () => {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) {
      message.warning('กรุณาระบุรหัสโค้ดส่วนลด');
      return;
    }
    const amount = type === 'fixed' ? Number(val || 0) : 0;
    const percent = type === 'percent' ? Number(val || 0) : 0;
    const maxDisc = type === 'percent' ? Number(maxDiscount || 0) : 0;
    const minSp = Number(minSpend || 0);
    const activeNum = isActive ? 1 : 0;

    const newObj = {
      code: cleanCode,
      type,
      amount,
      percent,
      min_spend: minSp,
      max_discount: maxDisc,
      description: description.trim(),
      start_date: noExpiry ? '' : startDate,
      end_date: noExpiry ? '' : endDate,
      is_active: activeNum,
    };

    setSaving(true);
    try {
      const idx = promos.findIndex((p) => p.code === cleanCode);
      const next =
        idx >= 0
          ? promos.map((p, i) => (i === idx ? { ...p, ...newObj } : p))
          : [newObj, ...promos];
      onPromosChange(next);
      await savePromoCodeApi({
        code: cleanCode,
        type,
        amount,
        percent,
        minSpend: minSp,
        maxDiscount: maxDisc,
        description: description.trim(),
        startDate: noExpiry ? '' : startDate,
        endDate: noExpiry ? '' : endDate,
        isActive: activeNum,
      });
      message.success(`บันทึกโค้ดส่วนลด "${cleanCode}" เรียบร้อยแล้ว!`);
      setModalOpen(false);
    } catch (err) {
      message.error(`บันทึกไม่สำเร็จ: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (p, checked) => {
    const next = promos.map((item) =>
      item.code === p.code ? { ...item, is_active: checked ? 1 : 0 } : item
    );
    onPromosChange(next);
    try {
      await togglePromoCodeApi(p.code, checked);
      message.success(
        checked ? `เปิดใช้งานโค้ด ${p.code} แล้ว` : `ปิดใช้งานโค้ด ${p.code} แล้ว`
      );
    } catch {}
  };

  const handleDelete = async (p) => {
    if (!window.confirm(`ต้องการลบโค้ดส่วนลด "${p.code}" ใช่หรือไม่?`)) return;
    onPromosChange(promos.filter((item) => item.code !== p.code));
    try {
      await deletePromoCodeApi(p.code);
      message.success(`ลบโค้ด "${p.code}" เรียบร้อยแล้ว`);
    } catch {}
  };

  return (
    <div className="space-y-5">
      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">โค้ดส่วนลดทั้งหมด</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">
            {stats.total}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">🟢 เปิดใช้งานอยู่</div>
          <div className="text-2xl font-extrabold text-emerald-600 mt-1">
            {stats.active}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">⚪ ปิดใช้งาน</div>
          <div className="text-2xl font-extrabold text-slate-500 mt-1">
            {stats.inactive}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">🔴 หมดอายุ / รอเริ่ม</div>
          <div className="text-2xl font-extrabold text-rose-500 mt-1">
            {stats.expired}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: 'all', label: `ทั้งหมด (${stats.total})` },
            { key: 'active', label: `🟢 เปิดใช้งาน (${stats.active})` },
            { key: 'inactive', label: `⚪ ปิดใช้งาน (${stats.inactive})` },
            { key: 'expired', label: `🔴 หมดอายุ (${stats.expired})` },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilterStatus(f.key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                filterStatus === f.key
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              {f.label}
            </button>
          ))}
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="ค้นหารหัสโค้ด หรือคำอธิบาย..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-60 rounded-xl"
          />
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
          >
            รีเฟรช
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <PlusOutlined /> สร้างโค้ดส่วนลดใหม่
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                <th className="py-3.5 px-4 font-semibold">รหัสคูปอง</th>
                <th className="py-3.5 px-4 font-semibold">สิทธิประโยชน์ & รายละเอียด</th>
                <th className="py-3.5 px-4 font-semibold">ยอดซื้อขั้นต่ำ</th>
                <th className="py-3.5 px-4 font-semibold">ระยะเวลาใช้งาน</th>
                <th className="py-3.5 px-4 font-semibold text-center">เปิด/ปิด</th>
                <th className="py-3.5 px-4 font-semibold text-center">สถานะ</th>
                <th className="py-3.5 px-4 font-semibold text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    {loading ? 'กำลังโหลดโค้ดส่วนลด...' : 'ไม่พบโค้ดส่วนลด'}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const info = getPromoStatusInfo(p);
                  const active = Number(p.is_active ?? 1) === 1;
                  return (
                    <tr key={p.code} className="hover:bg-blue-50/30 transition">
                      <td className="py-3.5 px-4">
                        <div className="inline-flex items-center gap-2">
                          <span className="font-mono font-extrabold text-sm text-slate-800 bg-slate-100 border border-dashed border-slate-400 px-3 py-1 rounded-lg">
                            {p.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(p.code);
                              message.success(`คัดลอกโค้ด "${p.code}" แล้ว`);
                            }}
                            className="text-slate-400 hover:text-blue-600 cursor-pointer"
                          >
                            <CopyOutlined />
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {p.type === 'percent' ? (
                          <div>
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-bold text-xs">
                              ✨ ลด {p.percent}%
                            </span>
                            <span className="text-xs text-slate-500 ml-1.5">
                              {Number(p.max_discount || 0) > 0
                                ? `(สูงสุด ฿${Number(p.max_discount).toLocaleString()})`
                                : '(ไม่จำกัดเพดาน)'}
                            </span>
                          </div>
                        ) : p.type === 'shipping' ? (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold text-xs">
                            🚚 ฟรีค่าจัดส่ง
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold text-xs">
                            💰 ลด ฿{Number(p.amount || 0).toLocaleString()}
                          </span>
                        )}
                        <div className="text-xs text-slate-400 mt-1">
                          {p.description || '-'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-bold text-slate-700">
                        {Number(p.min_spend || 0) > 0
                          ? `฿${Number(p.min_spend).toLocaleString()}`
                          : 'ไม่มีขั้นต่ำ'}
                      </td>

                      <td className="py-3.5 px-4 text-xs">
                        {p.start_date || p.end_date ? (
                          <span className="font-semibold text-slate-600">
                            📅 {p.start_date || 'เริ่มทันที'} ถึง{' '}
                            {p.end_date || 'ไม่มีกำหนด'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                            ✨ ใช้ได้ตลอด
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <Switch
                          size="small"
                          checked={active}
                          onChange={(checked) => handleToggle(p, checked)}
                        />
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-bold border ${info.badgeCls}`}
                        >
                          {info.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right space-x-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 font-bold text-xs cursor-pointer"
                        >
                          ✏️ แก้ไข
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p)}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 font-bold text-xs cursor-pointer"
                        >
                          🗑️ ลบ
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

      {/* Create / Edit Promo Modal */}
      <Modal
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        footer={null}
        width={520}
        title={
          <div className="font-extrabold text-base text-slate-800">
            {isEdit ? `✏️ แก้ไขโค้ดส่วนลด "${code}"` : '🎟️ สร้างโค้ดส่วนลดใหม่'}
          </div>
        }
      >
        <div className="space-y-3.5 mt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                รหัสโค้ดส่วนลด (ภาษาอังกฤษ/ตัวเลข) *
              </label>
              <Input
                value={code}
                disabled={isEdit}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="เช่น WELCOME50"
                className="font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                ประเภทส่วนลด
              </label>
              <Select
                value={type}
                onChange={setType}
                className="w-full"
                options={[
                  { value: 'fixed', label: '💰 ลดเป็นจำนวนเงิน (บาท)' },
                  { value: 'percent', label: '✨ ลดเป็นเปอร์เซ็นต์ (%)' },
                  { value: 'shipping', label: '🚚 ฟรีค่าจัดส่ง' },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {type !== 'shipping' && (
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">
                  {type === 'percent' ? 'เปอร์เซ็นต์ส่วนลด (%)' : 'จำนวนเงินส่วนลด (บาท)'}
                </label>
                <Input
                  type="number"
                  min={0}
                  value={val}
                  onChange={(e) => setVal(e.target.value)}
                />
              </div>
            )}
            {type === 'percent' && (
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">
                  ลดสูงสุดไม่เกิน (บาท)
                </label>
                <Input
                  type="number"
                  min={0}
                  value={maxDiscount}
                  onChange={(e) => setMaxDiscount(e.target.value)}
                />
              </div>
            )}
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                ยอดสั่งซื้อขั้นต่ำ (บาท)
              </label>
              <Input
                type="number"
                min={0}
                value={minSpend}
                onChange={(e) => setMinSpend(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1">
              คำอธิบายโปรโมชั่น
            </label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="เช่น ส่วนลดลูกค้าใหม่ เมื่อซื้อของชำและวัตถุดิบเบเกอรี่ครบ..."
            />
          </div>

          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80 space-y-2.5">
            <Checkbox
              checked={noExpiry}
              onChange={(e) => setNoExpiry(e.target.checked)}
            >
              <span className="text-xs font-semibold">
                ใช้ได้ตลอด (ไม่มีวันหมดอายุ)
              </span>
            </Checkbox>
            {!noExpiry && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] text-slate-500 block">วันเริ่มต้น</label>
                  <Input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500 block">วันสิ้นสุด</label>
                  <Input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-2">
              <Switch checked={isActive} onChange={setIsActive} />
              <span className="text-xs font-bold text-slate-700">
                {isActive ? '🟢 เปิดใช้งานทันที' : '⚪ ปิดไว้ก่อน'}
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
                disabled={saving}
                onClick={handleSave}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
              >
                {saving ? 'กำลังบันทึก...' : '💾 บันทึกโค้ดส่วนลด'}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
