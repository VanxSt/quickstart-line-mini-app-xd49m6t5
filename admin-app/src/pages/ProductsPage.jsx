import { useMemo, useRef, useState } from 'react';
import { Input, Select, Switch, Modal, Pagination, message } from 'antd';
import {
  SearchOutlined,
  AppstoreOutlined,
  BarsOutlined,
  SyncOutlined,
  CopyOutlined,
  UploadOutlined,
  ScissorOutlined,
  UndoOutlined,
  DownloadOutlined,
} from '@ant-design/icons';
import { exportProductsWithoutImagesCsv } from '../components/ExportModal';
import {
  isPointRedemptionProduct,
  getProductUnitInfo,
  getOptimizedImageUrl,
  hasValidProductImage,
} from '../utils/helpers';
import {
  updateProductStatusApi,
  updateProductDetailsApi,
  uploadProductImageApi,
  deleteProductImageApi,
  aiRemoveBgApi,
  syncPosposApi,
} from '../api/client';

function fileToResizedBase64(file, maxSize = 900) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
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
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        resolve({ base64: dataUrl, mimeType: 'image/jpeg' });
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function ProductsPage({
  products,
  loading,
  canManageProducts = true,
  canExportProducts = false,
  onProductUpdated,
  onRefresh,
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortOrder, setSortOrder] = useState('default');
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'grid'
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);

  // Edit product modal
  const [editingProd, setEditingProd] = useState(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState(0);
  const [editStock, setEditStock] = useState(0);
  const [editDesc, setEditDesc] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [savingProd, setSavingProd] = useState(false);

  // Image upload & AI remove bg state
  const fileInputRef = useRef(null);
  const [imgBusy, setImgBusy] = useState(false);
  const [previewImgUrl, setPreviewImgUrl] = useState('');

  // POSPOS sync modal
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState(null);

  const stats = useMemo(() => {
    let normalTotal = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    let inStockCount = 0;
    let outStockCount = 0;
    let withImageCount = 0;
    let withoutImageCount = 0;
    let pointRedeemCount = 0;
    let zeroPriceCount = 0;
    const catSet = new Set();
    const tagSet = new Set();
    let priceSum = 0;
    let validPriceCnt = 0;

    products.forEach((p) => {
      if (isPointRedemptionProduct(p)) {
        pointRedeemCount++;
        return;
      }
      normalTotal++;
      const pr = Number(p.price || 0);
      if (pr <= 0) zeroPriceCount++;
      else {
        priceSum += pr;
        validPriceCnt++;
      }

      const isInactive = String(p.status || '').toLowerCase() === 'inactive';
      if (isInactive) inactiveCount++;
      else activeCount++;

      const stockQty = Math.max(0, Math.floor(Number(p.stock ?? 0)));
      if (stockQty >= 1 && p.status !== 'out_of_stock') inStockCount++;
      else outStockCount++;

      if (hasValidProductImage(p)) withImageCount++;
      else withoutImageCount++;

      if (p.category) catSet.add(p.category);
      if (p.tag && String(p.tag).trim()) tagSet.add(String(p.tag).trim());
    });

    return {
      normalTotal,
      activeCount,
      inactiveCount,
      inStockCount,
      outStockCount,
      withImageCount,
      withoutImageCount,
      pointRedeemCount,
      zeroPriceCount,
      categories: Array.from(catSet).sort(),
      tags: Array.from(tagSet).sort(),
      avgPrice: validPriceCnt > 0 ? Math.round(priceSum / validPriceCnt) : 0,
    };
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      const isRedeem = isPointRedemptionProduct(p);
      if (statusFilter === 'pointredeem') {
        if (!isRedeem) return false;
      } else if (isRedeem) {
        return false;
      }

      const isInactive = String(p.status || '').toLowerCase() === 'inactive';
      const stockQty = Math.max(0, Math.floor(Number(p.stock ?? 0)));
      const isInStock = stockQty >= 1 && p.status !== 'out_of_stock';
      const pr = Number(p.price || 0);
      const hasImg = hasValidProductImage(p);

      if (statusFilter === 'active' && isInactive) return false;
      if (statusFilter === 'inactive' && !isInactive) return false;
      if (statusFilter === 'instock' && !isInStock) return false;
      if (statusFilter === 'outstock' && isInStock) return false;
      if (statusFilter === 'withimage' && !hasImg) return false;
      if (statusFilter === 'noimage' && hasImg) return false;
      if (statusFilter === 'zeroprice' && pr > 0) return false;

      if (category !== 'all' && p.category !== category) return false;
      if (tagFilter !== 'all' && String(p.tag || '').trim() !== tagFilter) {
        return false;
      }

      if (q) {
        const matchId = String(p.id || '').toLowerCase().includes(q);
        const matchName = String(p.name || '').toLowerCase().includes(q);
        const matchCat = String(p.category || '').toLowerCase().includes(q);
        const matchTag = String(p.tag || '').toLowerCase().includes(q);
        if (!matchId && !matchName && !matchCat && !matchTag) return false;
      }
      return true;
    });

    if (sortOrder === 'price_asc') {
      list.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
    } else if (sortOrder === 'price_desc') {
      list.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
    } else if (sortOrder === 'stock_desc') {
      list.sort((a, b) => Number(b.stock || 0) - Number(a.stock || 0));
    } else if (sortOrder === 'name_asc') {
      list.sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || ''), 'th')
      );
    }

    return list;
  }, [products, search, category, tagFilter, statusFilter, sortOrder]);

  const pagedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const openEditModal = (p) => {
    if (!canManageProducts) {
      message.info('รหัสผู้ใช้งานของคุณได้รับสิทธิ์เปิดดูสินค้าอย่างเดียว');
      return;
    }
    setEditingProd(p);
    setEditName(p.name || '');
    setEditPrice(Number(p.price || 0));
    setEditStock(Math.max(0, Math.floor(Number(p.stock ?? 0))));
    setEditDesc(p.desc || '');
    setEditActive(String(p.status || '').toLowerCase() !== 'inactive');
    setPreviewImgUrl(getOptimizedImageUrl(p.img || p.image, p.id));
  };

  const handleUploadImageFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !editingProd) return;
    setImgBusy(true);
    try {
      const { base64, mimeType } = await fileToResizedBase64(file);
      const res = await uploadProductImageApi({
        productId: editingProd.id,
        productName: editingProd.name,
        base64,
        mimeType,
      });
      if (res.status === 'success' && res.imageUrl) {
        const freshUrl = `${res.imageUrl}?t=${Date.now()}`;
        setPreviewImgUrl(freshUrl);
        setEditingProd({ ...editingProd, img: freshUrl });
        onProductUpdated({ ...editingProd, img: freshUrl });
        message.success('อัปโหลดและบันทึกรูปภาพสินค้าลงฐานข้อมูลสำเร็จ! 🖼️');
      } else {
        message.error(res.message || 'อัปโหลดรูปไม่สำเร็จ');
      }
    } catch (err) {
      message.error(`อัปโหลดรูปไม่สำเร็จ: ${err.message}`);
    } finally {
      setImgBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAiRemoveBg = async () => {
    if (!editingProd) return;
    const srcUrl = previewImgUrl || editingProd.img;
    if (!srcUrl || srcUrl.includes('placehold.co')) {
      message.warning('สินค้านี้ยังไม่มีรูปภาพต้นฉบับสำหรับตัดพื้นหลัง');
      return;
    }
    setImgBusy(true);
    try {
      const res = await aiRemoveBgApi({
        productId: editingProd.id,
        productName: editingProd.name,
        sourceUrl: srcUrl.split('?t=')[0],
      });
      if (res.status === 'success' && res.imageUrl) {
        const freshUrl = `${res.imageUrl}?t=${Date.now()}`;
        setPreviewImgUrl(freshUrl);
        setEditingProd({ ...editingProd, img: freshUrl });
        onProductUpdated({ ...editingProd, img: freshUrl });
        message.success('ตัดพื้นหลังรูปสินค้าด้วย AI สำเร็จ! ✨');
      } else {
        message.error(res.message || 'ตัดพื้นหลังด้วย AI ไม่สำเร็จ');
      }
    } catch (err) {
      message.error(`AI ตัดพื้นหลังไม่สำเร็จ: ${err.message}`);
    } finally {
      setImgBusy(false);
    }
  };

  const handleDeleteCustomImage = async () => {
    if (!editingProd) return;
    if (!window.confirm('ต้องการลบรูปที่อัปโหลดใหม่และกู้คืนค่าเริ่มต้นใช่หรือไม่?')) {
      return;
    }
    setImgBusy(true);
    try {
      await deleteProductImageApi({
        productId: editingProd.id,
        productName: editingProd.name,
      });
      message.success('ลบรูปที่ปรับแต่งเรียบร้อยแล้ว');
      onRefresh();
    } catch (err) {
      message.error(`ลบรูปไม่สำเร็จ: ${err.message}`);
    } finally {
      setImgBusy(false);
    }
  };

  const handleToggleProduct = async (prod, checked) => {
    if (!canManageProducts) {
      message.warning('รหัสผู้ใช้งานของคุณไม่มีสิทธิ์เปิด/ปิดการแสดงสินค้า');
      return;
    }
    const newStatus = checked ? 'active' : 'inactive';
    onProductUpdated({ ...prod, status: newStatus });
    try {
      await updateProductStatusApi(prod.id, newStatus, prod.name);
      message.success(
        checked
          ? `เปิดแสดง "${prod.name}" บนหน้าร้านแล้ว`
          : `ซ่อน "${prod.name}" จากหน้าร้านแล้ว`
      );
    } catch {
      message.info('บันทึกสถานะสินค้าแล้ว');
    }
  };

  const handleSaveProduct = async () => {
    if (!editingProd || !canManageProducts) return;
    if (!editName.trim()) {
      message.warning('กรุณาระบุชื่อสินค้า');
      return;
    }
    const cleanStock = Math.max(0, Math.floor(Number(editStock || 0)));
    const cleanPrice = Math.max(0, Number(editPrice || 0));
    const newStatus = !editActive
      ? 'inactive'
      : cleanStock < 1
      ? 'out_of_stock'
      : 'active';

    setSavingProd(true);
    try {
      const updatedObj = {
        ...editingProd,
        name: editName.trim(),
        price: cleanPrice,
        stock: cleanStock,
        desc: editDesc.trim(),
        status: newStatus,
      };
      onProductUpdated(updatedObj);
      await updateProductDetailsApi({
        id: editingProd.id,
        name: updatedObj.name,
        price: cleanPrice,
        stock: cleanStock,
        desc: updatedObj.desc,
        status: newStatus,
        prevPrice: Number(editingProd.price || 0),
        prevStock: Math.max(0, Math.floor(Number(editingProd.stock ?? 0))),
      });
      message.success(`บันทึกข้อมูลสินค้า "${updatedObj.name}" สำเร็จ!`);
      setEditingProd(null);
    } catch (err) {
      message.error(`บันทึกไม่สำเร็จ: ${err.message}`);
    } finally {
      setSavingProd(false);
    }
  };

  const handleSyncPospos = async () => {
    if (!canManageProducts) {
      message.warning('รหัสผู้ใช้งานของคุณไม่มีสิทธิ์ซิงค์ POSPOS');
      return;
    }
    setSyncModalOpen(true);
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await syncPosposApi(products);
      if (res.status === 'success') {
        const totalInApp = Number(res.totalInApp || products.length);
        const updated = Number(res.updated || 0);
        const unchanged = Number(
          res.unchanged || Math.max(0, (res.processed || 0) - updated)
        );
        const notFound = Number(
          res.notFound || Math.max(0, totalInApp - (updated + unchanged))
        );
        setSyncResult({
          totalInApp,
          totalFromPospos: Number(res.totalFromPospos || 0),
          updated,
          unchanged,
          notFound,
          failed: Number(res.failed || 0),
        });
        message.success('ซิงค์สต็อกและราคาจาก POSPOS สำเร็จ!');
        onRefresh();
      } else {
        message.error(res.message || 'ซิงค์ POSPOS ไม่สำเร็จ');
        setSyncModalOpen(false);
      }
    } catch (err) {
      message.error(`เชื่อมต่อ POSPOS ไม่สำเร็จ: ${err.message}`);
      setSyncModalOpen(false);
    } finally {
      setSyncing(false);
    }
  };

  const statusPills = [
    { key: 'all', label: 'ทั้งหมด', count: stats.normalTotal },
    { key: 'active', label: '🟢 เปิดแสดง', count: stats.activeCount },
    { key: 'inactive', label: '⚪ ปิดซ่อน', count: stats.inactiveCount },
    { key: 'instock', label: '📦 มีสต็อก', count: stats.inStockCount },
    { key: 'outstock', label: '🔴 ของหมด', count: stats.outStockCount },
    { key: 'withimage', label: '🖼️ สินค้าที่มีรูปภาพ', count: stats.withImageCount },
    { key: 'noimage', label: '🚫 สินค้าที่ไม่มีรูปภาพ', count: stats.withoutImageCount },
    { key: 'pointredeem', label: '🎁 แลกแต้ม', count: stats.pointRedeemCount },
    { key: 'zeroprice', label: '⚠️ ราคา 0฿', count: stats.zeroPriceCount },
  ];

  const syncBaseTotal = syncResult
    ? Math.max(
        1,
        syncResult.totalInApp ||
          syncResult.updated + syncResult.unchanged + syncResult.notFound
      )
    : 1;

  return (
    <div className="space-y-5">
      {/* Top KPI Cards + POSPOS Sync Button */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">สินค้าในแค็ตตาล็อก</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">
            {stats.normalTotal.toLocaleString()}
          </div>
          <div className="text-[11px] text-emerald-600 font-semibold mt-1">
            🟢 เปิด {stats.activeCount.toLocaleString()} • ⚪ ปิด {stats.inactiveCount}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">พร้อมขาย (มีสต็อก)</div>
          <div className="text-2xl font-extrabold text-emerald-600 mt-1">
            {stats.inStockCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">สั่งซื้อได้ทันที</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">สินค้าหมดสต็อก</div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1">
            {stats.outStockCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">สต็อก = 0 ชิ้น</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500">หมวดหมู่ / ราคาเฉลี่ย</div>
          <div className="text-2xl font-extrabold text-blue-600 mt-1">
            {stats.categories.length}{' '}
            <span className="text-sm font-semibold text-slate-400">
              หมวด (เฉลี่ย ฿{stats.avgPrice})
            </span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            ป้ายกำกับ (Tag) {stats.tags.length} แบบ
          </div>
        </div>

        <div className="bg-gradient-to-br from-blue-600 to-sky-600 rounded-2xl p-4 text-white shadow-sm flex flex-col justify-between">
          <div>
            <div className="text-xs font-medium text-blue-100">เชื่อมต่อระบบหน้าร้าน</div>
            <div className="font-extrabold text-base mt-0.5">POSPOS Stock Sync</div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={handleSyncPospos}
            className="mt-2 w-full py-2 rounded-xl bg-white text-blue-700 hover:bg-blue-50 font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition"
          >
            <SyncOutlined spin={syncing} /> ซิงค์สต็อก & ราคา POSPOS
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-3.5">
        {canExportProducts && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={loading}
              onClick={() => exportProductsWithoutImagesCsv(products)}
              title="ดาวน์โหลดสินค้าที่ยังไม่มีรูปทั้งหมด โดยไม่จำกัดตัวกรองหรือหน้าที่แสดง"
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <DownloadOutlined /> Export สินค้าที่ยังไม่มีรูป (.CSV)
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {statusPills.map((pill) => {
            const active = statusFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => {
                  setStatusFilter(pill.key);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200/70 text-slate-600'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`px-1.5 rounded-full text-[10.5px] ${
                    active ? 'bg-white/25 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  {pill.count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <Input
              allowClear
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="ค้นหาชื่อสินค้า หรือรหัสบาร์โค้ด SKU..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="max-w-xs rounded-xl"
            />
            <Select
              value={category}
              onChange={(v) => {
                setCategory(v);
                setPage(1);
              }}
              style={{ width: 190 }}
              showSearch
              options={[
                { value: 'all', label: '📂 ทุกหมวดหมู่สินค้า' },
                ...stats.categories.map((c) => ({ value: c, label: c })),
              ]}
            />
            <Select
              value={tagFilter}
              onChange={(v) => {
                setTagFilter(v);
                setPage(1);
              }}
              style={{ width: 165 }}
              options={[
                { value: 'all', label: '🏷️ ทุกป้ายกำกับ (Tag)' },
                ...stats.tags.map((t) => ({ value: t, label: `🏷️ ${t}` })),
              ]}
            />
            <Select
              value={sortOrder}
              onChange={setSortOrder}
              style={{ width: 170 }}
              options={[
                { value: 'default', label: 'เรียงตามค่าเริ่มต้น' },
                { value: 'stock_desc', label: 'สต็อก: มาก → น้อย' },
                { value: 'price_asc', label: 'ราคา: ต่ำ → สูง' },
                { value: 'price_desc', label: 'ราคา: สูง → ต่ำ' },
                { value: 'name_asc', label: 'ชื่อสินค้า: ก → ฮ' },
              ]}
            />
          </div>

          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white text-blue-600 shadow-2xs'
                  : 'text-slate-500'
              }`}
            >
              <BarsOutlined /> ตาราง
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-blue-600 shadow-2xs'
                  : 'text-slate-500'
              }`}
            >
              <AppstoreOutlined /> การ์ด
            </button>
          </div>
        </div>
      </div>

      {/* Product Display: Table or Grid */}
      {viewMode === 'table' ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-xs border-b border-slate-200">
                  <th className="py-3 px-4 font-semibold">รูป / ชื่อสินค้า</th>
                  <th className="py-3 px-4 font-semibold">หมวดหมู่ / Tag</th>
                  <th className="py-3 px-4 font-semibold text-right">ราคาขาย</th>
                  <th className="py-3 px-4 font-semibold text-center">สต็อกคงเหลือ</th>
                  <th className="py-3 px-4 font-semibold text-center">แสดงหน้าร้าน</th>
                  <th className="py-3 px-4 font-semibold text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      {loading
                        ? 'กำลังโหลดรายการสินค้า...'
                        : 'ไม่พบสินค้าตามเงื่อนไขที่ค้นหา'}
                    </td>
                  </tr>
                ) : (
                  pagedItems.map((p) => {
                    const imgUrl = getOptimizedImageUrl(p.img || p.image, p.id);
                    const stockQty = Math.max(0, Math.floor(Number(p.stock ?? 0)));
                    const unit = getProductUnitInfo(p.name).unit;
                    const isActive =
                      String(p.status || '').toLowerCase() !== 'inactive';

                    return (
                      <tr
                        key={p.id}
                        onClick={() => openEditModal(p)}
                        className="hover:bg-blue-50/30 transition cursor-pointer"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <img
                              src={imgUrl}
                              alt={p.name}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src =
                                  'https://placehold.co/96x96/f1f5f9/94a3b8?text=No+Img';
                              }}
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 bg-slate-50 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-bold text-slate-800 truncate max-w-md">
                                {p.name}
                              </div>
                              <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono mt-0.5">
                                <span>{p.id}</span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigator.clipboard.writeText(String(p.id));
                                    message.success(`คัดลอกรหัส ${p.id} แล้ว`);
                                  }}
                                  className="text-slate-400 hover:text-blue-600 cursor-pointer"
                                  title="คัดลอกรหัส SKU"
                                >
                                  <CopyOutlined />
                                </button>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1">
                            <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold">
                              {p.category || 'ทั่วไป'}
                            </span>
                            {p.tag && (
                              <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 text-[11px] font-bold">
                                🏷️ {p.tag}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-extrabold text-blue-600">
                          ฿{Number(p.price || 0).toLocaleString()}
                          <span className="text-xs font-normal text-slate-400">
                            /{unit}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                              stockQty >= 1 && p.status !== 'out_of_stock'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-600 border border-rose-200'
                            }`}
                          >
                            {stockQty >= 1 && p.status !== 'out_of_stock'
                              ? `คงเหลือ ${stockQty} ${unit}`
                              : 'สินค้าหมด (0)'}
                          </span>
                        </td>
                        <td
                          className="py-3 px-4 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Switch
                            checked={isActive}
                            onChange={(checked) => handleToggleProduct(p, checked)}
                            size="small"
                          />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditModal(p);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white font-bold text-xs transition cursor-pointer"
                          >
                            ✏️ แก้ไข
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
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4">
          {pagedItems.map((p) => {
            const imgUrl = getOptimizedImageUrl(p.img || p.image, p.id);
            const stockQty = Math.max(0, Math.floor(Number(p.stock ?? 0)));
            const isActive = String(p.status || '').toLowerCase() !== 'inactive';
            return (
              <div
                key={p.id}
                onClick={() => openEditModal(p)}
                className="bg-white rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md transition overflow-hidden flex flex-col cursor-pointer group"
              >
                <div className="relative aspect-square bg-slate-50 overflow-hidden">
                  <img
                    src={imgUrl}
                    alt={p.name}
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src =
                        'https://placehold.co/300x300/f1f5f9/94a3b8?text=No+Image';
                    }}
                    className="w-full h-full object-cover group-hover:scale-105 transition"
                  />
                  <span
                    className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                      stockQty >= 1
                        ? 'bg-emerald-500/90 text-white'
                        : 'bg-rose-500/90 text-white'
                    }`}
                  >
                    {stockQty >= 1 ? `สต็อก ${stockQty}` : 'ของหมด'}
                  </span>
                  {p.tag && (
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-amber-500/90 text-white text-[10px] font-bold">
                      {p.tag}
                    </span>
                  )}
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[11px] text-slate-400 font-mono truncate">
                      {p.id}
                    </div>
                    <div className="font-bold text-slate-800 text-xs sm:text-sm line-clamp-2 mt-0.5">
                      {p.name}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2.5 mt-2 border-t border-slate-100">
                    <span className="font-extrabold text-blue-600 text-sm">
                      ฿{Number(p.price || 0).toLocaleString()}
                    </span>
                    <div onClick={(e) => e.stopPropagation()}>
                      <Switch
                        size="small"
                        checked={isActive}
                        onChange={(checked) => handleToggleProduct(p, checked)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      <div className="flex justify-between items-center bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
        <span className="text-xs text-slate-500">
          แสดง {pagedItems.length} จากทั้งหมด {filtered.length.toLocaleString()} รายการ
        </span>
        <Pagination
          current={page}
          pageSize={pageSize}
          total={filtered.length}
          showSizeChanger
          pageSizeOptions={[24, 48, 96]}
          onChange={(p, ps) => {
            setPage(p);
            setPageSize(ps);
          }}
          size="small"
        />
      </div>

      {/* Product Edit + Image Upload & AI Remove Background Modal */}
      <Modal
        open={!!editingProd}
        onCancel={() => setEditingProd(null)}
        footer={null}
        width={600}
        title={
          <div className="font-extrabold text-base text-slate-800">
            ✏️ แก้ไขข้อมูลและรูปภาพสินค้า ({editingProd?.id})
          </div>
        }
      >
        {editingProd && (
          <div className="space-y-4 mt-3">
            {/* Image + AI Studio Card */}
            <div className="flex flex-wrap items-center gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
              <div className="relative">
                <img
                  src={previewImgUrl}
                  alt={editingProd.name}
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src =
                      'https://placehold.co/140x140/f1f5f9/94a3b8?text=No+Image';
                  }}
                  className="w-28 h-28 rounded-2xl object-contain border border-slate-200 bg-white p-1 shrink-0"
                />
                {imgBusy && (
                  <div className="absolute inset-0 rounded-2xl bg-slate-900/50 text-white text-xs font-bold flex items-center justify-center">
                    ⏳ กำลังประมวลผล...
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-[220px] space-y-2.5">
                <div className="text-xs text-slate-500 font-mono">
                  SKU: <b className="text-slate-800">{editingProd.id}</b> • หมวด:{' '}
                  {editingProd.category || 'ทั่วไป'}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadImageFile}
                  className="hidden"
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={imgBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <UploadOutlined /> อัปโหลดรูปใหม่
                  </button>

                  <button
                    type="button"
                    disabled={imgBusy}
                    onClick={handleAiRemoveBg}
                    className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <ScissorOutlined /> ✨ ลบพื้นหลังด้วย AI
                  </button>

                  <button
                    type="button"
                    disabled={imgBusy}
                    onClick={handleDeleteCustomImage}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 hover:border-rose-300 text-slate-600 hover:text-rose-600 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition"
                    title="คืนค่ารูปภาพเดิม"
                  >
                    <UndoOutlined /> คืนรูปเดิม
                  </button>
                </div>

                <div className="pt-1 flex items-center gap-2">
                  <Switch checked={editActive} onChange={setEditActive} size="small" />
                  <span className="text-xs font-bold text-slate-700">
                    {editActive
                      ? '🟢 เปิดแสดงให้ลูกค้าสั่งซื้อหน้าร้าน'
                      : '⚪ ปิดซ่อนสินค้าชั่วคราว'}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                ชื่อสินค้า *
              </label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">
                  ราคาขาย (บาท)
                </label>
                <Input
                  type="number"
                  min={0}
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">
                  สต็อกคงเหลือ
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditStock((s) => Math.max(0, Number(s) - 1))}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 font-bold cursor-pointer"
                  >
                    -1
                  </button>
                  <Input
                    type="number"
                    min={0}
                    value={editStock}
                    onChange={(e) => setEditStock(e.target.value)}
                    className="text-center font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setEditStock((s) => Number(s) + 1)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 font-bold cursor-pointer"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditStock((s) => Number(s) + 10)}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 font-bold text-xs cursor-pointer"
                  >
                    +10
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">
                รายละเอียดเพิ่มเติม (ถ้ามี)
              </label>
              <Input.TextArea
                rows={2}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="เช่น ขนาดบรรจุ หรือคำแนะนำสินค้า..."
              />
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(String(editingProd.id));
                  message.success(`คัดลอก SKU ${editingProd.id} แล้ว`);
                }}
                className="px-3 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-600 cursor-pointer"
              >
                📋 คัดลอก SKU
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProd(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>
                <button
                  type="button"
                  disabled={savingProd}
                  onClick={handleSaveProduct}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  {savingProd ? 'กำลังบันทึก...' : '💾 บันทึกการแก้ไขสินค้า'}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* POSPOS Sync Modal with 4-Segment Progress Bar */}
      <Modal
        open={syncModalOpen}
        onCancel={() => !syncing && setSyncModalOpen(false)}
        footer={null}
        width={540}
        title="🔄 ซิงค์ข้อมูลสต็อกและราคาจาก POSPOS"
      >
        {syncing ? (
          <div className="py-8 text-center space-y-3">
            <SyncOutlined spin className="text-4xl text-blue-600" />
            <div className="font-bold text-slate-800">
              กำลังดึงข้อมูลสต็อกและราคาล่าสุดจากคลังหน้าร้าน POSPOS...
            </div>
            <div className="text-xs text-slate-400">
              ระบบกำลังตรวจสอบรายการสินค้าและอัปเดตเฉพาะตัวที่มีการเปลี่ยนแปลงจริง
            </div>
          </div>
        ) : (
          syncResult && (
            <div className="space-y-4 mt-3">
              <div>
                <div className="flex justify-between text-xs font-bold mb-1.5">
                  <span className="text-slate-700">ความคืบหน้าการตรวจสอบคลัง</span>
                  <span className="text-emerald-600">✅ เสร็จสมบูรณ์ 100%</span>
                </div>
                <div className="h-3.5 rounded-full bg-slate-100 border border-slate-200 overflow-hidden flex">
                  <div
                    style={{
                      width: `${((syncResult.updated / syncBaseTotal) * 100).toFixed(1)}%`,
                    }}
                    className="bg-emerald-500 h-full"
                    title="อัปเดตใหม่"
                  />
                  <div
                    style={{
                      width: `${((syncResult.unchanged / syncBaseTotal) * 100).toFixed(1)}%`,
                    }}
                    className="bg-blue-500 h-full"
                    title="ตรงอยู่แล้ว"
                  />
                  <div
                    style={{
                      width: `${((syncResult.notFound / syncBaseTotal) * 100).toFixed(1)}%`,
                    }}
                    className="bg-amber-400 h-full"
                    title="ไม่พบใน POSPOS"
                  />
                  {syncResult.failed > 0 && (
                    <div
                      style={{
                        width: `${((syncResult.failed / syncBaseTotal) * 100).toFixed(1)}%`,
                      }}
                      className="bg-rose-500 h-full"
                      title="ผิดพลาด"
                    />
                  )}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-slate-500 mt-2">
                  <span>🟢 อัปเดตใหม่ ({syncResult.updated.toLocaleString()})</span>
                  <span>🔵 ตรงอยู่แล้ว ({syncResult.unchanged.toLocaleString()})</span>
                  <span>🟡 ไม่พบใน POSPOS ({syncResult.notFound.toLocaleString()})</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[11px] text-slate-500">📦 สินค้าในแอป</div>
                  <div className="text-lg font-extrabold text-slate-900">
                    {syncResult.totalInApp.toLocaleString()} รายการ
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[11px] text-slate-500">🏢 คลัง POSPOS ทั้งหมด</div>
                  <div className="text-lg font-extrabold text-slate-900">
                    {syncResult.totalFromPospos.toLocaleString()} รายการ
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[11px] text-emerald-700">✅ อัปเดตสต็อกสำเร็จ</div>
                  <div className="text-lg font-extrabold text-emerald-700">
                    {syncResult.updated.toLocaleString()} รายการ
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                  <div className="text-[11px] text-blue-700">🛡️ ข้อมูลตรงอยู่แล้ว</div>
                  <div className="text-lg font-extrabold text-blue-700">
                    {syncResult.unchanged.toLocaleString()} รายการ
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setSyncModalOpen(false)}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  ✨ ตกลงและรีเฟรชสินค้า
                </button>
              </div>
            </div>
          )
        )}
      </Modal>
    </div>
  );
}
