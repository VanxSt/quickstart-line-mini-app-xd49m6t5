import { useEffect, useState } from 'react';
import { Modal, Input, Select, Checkbox, message } from 'antd';
import { LockOutlined, UserOutlined, KeyOutlined } from '@ant-design/icons';
import {
  adminLoginApi,
  fetchAdminLoginProfilesApi,
  changeMyAdminPasswordApi,
  saveCurrentAdminSession,
  getCurrentAdminSession,
} from '../api/client';

export function AdminLoginScreen({ onAuthenticated }) {
  const [profiles, setProfiles] = useState([]);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchAdminLoginProfilesApi()
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setProfiles(list);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser) {
      setError('กรุณาเลือกหรือกรอกรหัสผู้ใช้งาน (Username)');
      return;
    }
    if (!password) {
      setError('กรุณากรอกรหัสผ่าน');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await adminLoginApi(cleanUser, password);
      if (res.status === 'success' && res.user) {
        saveCurrentAdminSession(res.user, remember);
        message.success(`สวัสดีคุณ "${res.user.displayName}" เข้าสู่ระบบสำเร็จ!`);
        onAuthenticated(res.user);
      } else {
        setError(res.message || 'รหัสผ่านไม่ถูกต้อง');
      }
    } catch (err) {
      setError(err.message || 'รหัสผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-900 via-[#1e5274] to-slate-900">
      <div className="w-full max-w-md bg-white/95 backdrop-blur-xl rounded-3xl shadow-2xl border border-white/40 p-7 sm:p-9">
        <div className="text-center mb-6">
          <div className="w-20 h-20 mx-auto rounded-full p-1 bg-gradient-to-br from-[#388BC2] to-[#1e5274] shadow-lg mb-3">
            <img
              src={`${import.meta.env.BASE_URL}kuekoonkan-logo.jpg`}
              alt="ร้านเกื้อกูลกัน"
              onError={(e) => {
                e.currentTarget.src =
                  'https://placehold.co/120x120/388BC2/ffffff?text=Admin';
              }}
              className="w-full h-full rounded-full object-cover bg-white"
            />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 m-0">
            Admin ร้านเกื้อกูลกัน
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            กรุณาเข้าสู่ระบบด้วยรหัสประจำตัวพนักงาน (ทุกคำสั่งมีการบันทึก Log)
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {profiles.length > 0 && (
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                👤 เลือกบัญชีผู้ใช้งานด่วน
              </label>
              <Select
                size="large"
                value={
                  profiles.some((p) => p.username === username)
                    ? username
                    : undefined
                }
                onChange={(val) => {
                  setUsername(val);
                  setError('');
                }}
                placeholder="เลือกชื่อพนักงาน / แอดมิน..."
                className="w-full"
                options={profiles.map((p) => ({
                  value: p.username,
                  label: `${
                    p.role === 'owner'
                      ? '👑'
                      : p.role === 'manager'
                      ? '👔'
                      : '🧑‍💼'
                  } ${p.displayName} (${p.username})`,
                }))}
              />
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1">
              🆔 รหัสผู้ใช้งาน (Username)
            </label>
            <Input
              size="large"
              prefix={<UserOutlined className="text-slate-400" />}
              placeholder="เช่น admin, ae, may..."
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) setError('');
              }}
              className="rounded-xl font-mono"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1">
              🔑 รหัสผ่านประจำตัว (Password / PIN)
            </label>
            <Input.Password
              size="large"
              prefix={<LockOutlined className="text-slate-400" />}
              placeholder="กรอกรหัสผ่านของคุณ..."
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError('');
              }}
              autoFocus
              className="rounded-xl"
            />
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 text-xs font-bold text-center">
              ⚠️ {error}
            </div>
          )}

          <div className="flex items-center justify-between">
            <Checkbox
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            >
              <span className="text-xs text-slate-600 font-medium">
                จำการเข้าสู่ระบบในเครื่องนี้
              </span>
            </Checkbox>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 text-white font-extrabold text-sm shadow-md shadow-blue-500/25 transition cursor-pointer"
          >
            {submitting
              ? '⏳ กำลังตรวจสอบรหัสและสิทธิ์...'
              : 'เข้าสู่ระบบจัดการร้านค้า →'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function ChangePasswordModal({ open, onClose }) {
  const currentUser = getCurrentAdminSession();
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e) => {
    e.preventDefault();
    if (!currentUser?.username) return;
    if (!newPwd || newPwd.length < 4) {
      setError('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 4 ตัวอักษร');
      return;
    }
    if (newPwd !== confirmPwd) {
      setError('รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await changeMyAdminPasswordApi({
        username: currentUser.username,
        currentPassword: currentPwd,
        newPassword: newPwd,
      });
      if (res.status === 'success') {
        message.success('เปลี่ยนรหัสผ่านประจำตัวสำเร็จเรียบร้อยแล้ว!');
        setCurrentPwd('');
        setNewPwd('');
        setConfirmPwd('');
        onClose();
      } else {
        setError(res.message || 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
      }
    } catch (err) {
      setError(err.message || 'รหัสผ่านปัจจุบันไม่ถูกต้อง');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={420}
      title={
        <div className="flex items-center gap-2 font-extrabold text-slate-800">
          <KeyOutlined className="text-blue-600" />
          <span>
            เปลี่ยนรหัสผ่านของ {currentUser?.displayName || currentUser?.username}
          </span>
        </div>
      }
    >
      <form onSubmit={handleSave} className="space-y-3.5 mt-3">
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1">
            รหัสผ่านปัจจุบัน
          </label>
          <Input.Password
            value={currentPwd}
            onChange={(e) => setCurrentPwd(e.target.value)}
            placeholder="กรอกรหัสผ่านเดิม"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1">
            รหัสผ่านใหม่ (อย่างน้อย 4 ตัวอักษร)
          </label>
          <Input.Password
            value={newPwd}
            onChange={(e) => setNewPwd(e.target.value)}
            placeholder="กำหนดรหัสผ่านใหม่"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1">
            ยืนยันรหัสผ่านใหม่
          </label>
          <Input.Password
            value={confirmPwd}
            onChange={(e) => setConfirmPwd(e.target.value)}
            placeholder="กรอกรหัสผ่านใหม่อีกครั้ง"
          />
        </div>

        {error && (
          <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 text-xs font-semibold">
            ⚠️ {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
          >
            {saving ? 'กำลังบันทึก...' : '💾 บันทึกรหัสผ่านใหม่'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
