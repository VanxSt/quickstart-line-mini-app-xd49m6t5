// CSS ถูกเรียกใช้ผ่าน <link> ใน index.html แล้ว

// Body element
const body = document.querySelector('#body');

// Button elements
const btnSend = document.querySelector('#btnSend');
const btnShare = document.querySelector('#btnShare');
const btnLogIn = document.querySelector('#btnLogIn');
const btnLogOut = document.querySelector('#btnLogOut');
const btnScanCode = document.querySelector('#btnScanCode');
const btnOpenWindow = document.querySelector('#btnOpenWindow');
const btnShortcut = document.querySelector('#btnShortcut');
const btnSaveData = document.querySelector('#btnSaveData');
const btnNextPage = document.querySelector('#btnNextPage');
const btnSavePhoneInline = document.querySelector('#btnSavePhoneInline');
const btnFavoriteOrders = document.querySelector('#btnFavoriteOrders');
const btnTrackOrders = document.querySelector('#btnTrackOrders');

// Store profile data temporarily
let userProfileData = null;

// Cloudflare Worker API URL
const GOOGLE_SCRIPT_URL = 'https://kuekoonkan-api.noperfecf.workers.dev';

// Profile elements
const email = document.querySelector('#email');
const userId = document.querySelector('#userId');
const pictureUrl = document.querySelector('#pictureUrl');
const displayName = document.querySelector('#displayName');
const statusMessage = document.querySelector('#statusMessage');
const phone = document.querySelector('#phone');

// QR element
const code = document.querySelector('#code');

// Friendship element
const friendShip = document.querySelector('#friendShip');

// ========================================================
// Helper: ตรวจสอบและจัดรูปแบบเบอร์โทรศัพท์ (Thai Phone Validation)
// ========================================================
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

function isFakeCachedMember(data) {
  if (!data) return true;
  const uid = String(data.userId || '').trim();
  if (!uid || uid === 'web-user' || uid === 'guest' || uid === 'MEMBER-LINE' || uid === 'web-test-user') {
    return true;
  }
  return false;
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
// 1. โหลดข้อมูลจาก Cache ขึ้นแสดงผลทันที (0 มิลลิวินาที ไม่ต้องรอ Network)
// ========================================================
function restoreCachedProfile() {
  try {
    // ตรวจสอบ cache จาก member_info_cache หรือ kuekoonkan_member_profile
    let cached = localStorage.getItem('kuekoonkan_member_profile');
    if (!cached) {
      cached = localStorage.getItem('member_info_cache');
    }

    if (cached) {
      const data = JSON.parse(cached);
      // ถ้าแคชเดิมเป็นข้อมูลจำลอง 'web-user' ให้ล้างทิ้งเพื่อไม่ให้ไปทับข้อมูลจริงจาก LINE
      if (isFakeCachedMember(data)) {
        localStorage.removeItem('kuekoonkan_member_profile');
        localStorage.removeItem('member_info_cache');
        if (data && data.phone && !isValidThaiPhone(data.phone)) {
          localStorage.removeItem('user_phone_default');
        }
        return false;
      }
      if (data) {
        if (data.displayName && displayName) {
          displayName.textContent = data.displayName;
        }
        if (data.pictureUrl && pictureUrl) {
          pictureUrl.src = data.pictureUrl;
        }
        if (data.statusMessage && statusMessage) {
          statusMessage.textContent = data.statusMessage;
        }
        if (data.email && email) {
          email.textContent = data.email;
        }
        if (data.userId && userId) {
          const mId = data.userId;
          userId.textContent = mId.length > 8
            ? mId.substring(0, 5) + '*****' + mId.substring(mId.length - 4)
            : mId;
        }
        if (data.phone && phone && isValidThaiPhone(data.phone)) {
          phone.value = formatThaiPhoneNumber(data.phone);
          setPhoneInputState(true);
        } else if (phone) {
          phone.value = '';
          setPhoneInputState(false);
        }

        userProfileData = {
          userId: data.userId || 'guest',
          displayName: data.displayName || 'ลูกค้าทั่วไป',
          statusMessage: data.statusMessage || 'ยินดีต้อนรับสมาชิก',
          email: data.email || '',
          phone: data.phone || '',
          pictureUrl: data.pictureUrl || ''
        };
        return true;
      }
    }
  } catch (err) {
    console.warn('Cannot read cached profile:', err);
  }
  return false;
}

// เรียกกู้คืนข้อมูลแคชทันทีที่ไฟล์นี้โหลดเข้ามาในเบราว์เซอร์
restoreCachedProfile();

// ฟังก์ชันช่วยปลุกแป้นพิมพ์มือถือ (iOS / Android / LINE WebView) ให้เด้งขึ้นมาอย่างแน่นอนเมื่ออยู่ใน User Gesture
function focusAndOpenPhoneKeyboard(clearAndSelect = false) {
  if (!phone) return;
  try {
    phone.readOnly = false;
    phone.removeAttribute('readonly');
    phone.disabled = false;
    phone.classList.remove('readonly-mode');

    // เรียก focus ทันทีในจังหวะแตะหน้าจอ (Synchronous User Gesture) เพื่อให้มือถือยอมเปิดคีย์บอร์ด
    phone.focus({ preventScroll: false });

    const len = phone.value ? phone.value.length : 0;
    if (clearAndSelect && len > 0) {
      if (typeof phone.setSelectionRange === 'function') {
        phone.setSelectionRange(0, len);
      } else if (typeof phone.select === 'function') {
        phone.select();
      }
    } else if (len > 0 && typeof phone.setSelectionRange === 'function') {
      phone.setSelectionRange(len, len);
    }

    // ย้ำ focus อีกครั้งในเฟรมถัดไปสำหรับ Android บางรุ่น
    setTimeout(() => {
      if (document.activeElement !== phone) {
        phone.focus();
      }
    }, 50);
  } catch (e) {
    console.warn('Focus phone keyboard warning:', e);
  }
}

// ฟังก์ชันจัดการสถานะช่องกรอกเบอร์โทร (ReadOnly หรือแก้ไขได้)
function setPhoneInputState(isReadOnly, shouldFocus = false) {
  if (!phone || !btnSavePhoneInline) return;
  const phoneBox = document.getElementById('phoneHighlightBox');
  const reqBadge = document.getElementById('phoneRequiredBadge');
  const helperText = document.getElementById('phoneHelperText');

  if (isReadOnly) {
    phone.readOnly = true;
    phone.setAttribute('readonly', 'readonly');
    phone.classList.add('readonly-mode');
    if (phoneBox) phoneBox.classList.add('phone-saved-state');
    if (reqBadge) {
      reqBadge.textContent = '✅ บันทึกเบอร์แล้ว';
      reqBadge.classList.add('is-verified');
    }
    if (helperText) {
      helperText.textContent = '✅ บันทึกเบอร์โทรศัพท์เรียบร้อยแล้ว (หากต้องการแก้เบอร์ แตะที่ช่องเบอร์โทรหรือปุ่มด้านบนได้เลยครับ)';
      helperText.style.background = '#dcfce7';
      helperText.style.color = '#166534';
    }
    btnSavePhoneInline.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
        <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
      </svg>
      <span>กดตรงนี้หากต้องการเปลี่ยนเบอร์โทร</span>
    `;
    btnSavePhoneInline.title = 'เปลี่ยนเบอร์โทรศัพท์';
    btnSavePhoneInline.style.background = 'linear-gradient(135deg, #64748b 0%, #475569 100%)';
  } else {
    // ปลดล็อก readOnly ก่อนเสมอ
    phone.readOnly = false;
    phone.removeAttribute('readonly');
    phone.classList.remove('readonly-mode');
    if (shouldFocus) {
      focusAndOpenPhoneKeyboard(true);
    }
    if (phoneBox) phoneBox.classList.remove('phone-saved-state');
    if (reqBadge) {
      reqBadge.textContent = 'กรอกก่อนเริ่มใช้งาน';
      reqBadge.classList.remove('is-verified');
    }
    if (helperText) {
      helperText.textContent = '💡 พิมพ์เบอร์มือถือ 10 หลัก (เช่น 081-234-5678) แล้วกดปุ่มสีส้มด้านบน หรือกดปุ่มดูสินค้าด้านล่างได้เลยครับ';
      helperText.style.background = '#f1f5f9';
      helperText.style.color = '#334155';
    }
    btnSavePhoneInline.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
      <span>กดบันทึกเบอร์โทรศัพท์</span>
    `;
    btnSavePhoneInline.title = 'บันทึกเบอร์โทรศัพท์';
    btnSavePhoneInline.style.background = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
  }
}

// ฟังก์ชันบังคับตรวจสอบเบอร์โทรศัพท์ก่อนอนุญาตให้กดไปหน้าอื่น
function ensureValidPhoneBeforeNavigate() {
  if (!phone) return true;
  const rawVal = phone.value.trim();
  const clean = cleanPhoneNumber(rawVal);
  const phoneErrorEl = document.getElementById('phoneError');
  const phoneBox = document.getElementById('phoneHighlightBox');

  if (!rawVal || !isValidThaiPhone(clean)) {
    if (phone.readOnly) {
      setPhoneInputState(false);
    }
    phone.style.borderColor = '#ef4444';
    if (phoneErrorEl) {
      phoneErrorEl.style.display = 'block';
      phoneErrorEl.textContent = '⚠️ กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้องก่อนเข้าใช้งาน (เช่น 08X-XXX-XXXX)';
    }
    if (phoneBox) {
      phoneBox.classList.remove('phone-shake-alert');
      void phoneBox.offsetWidth; // trigger reflow
      phoneBox.classList.add('phone-shake-alert');
    }
    showToast('⚠️ กรุณากรอกเบอร์โทรศัพท์ 10 หลักก่อนเข้าใช้งาน', false);
    phone.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => phone.focus(), 200);
    return false;
  }

  // เบอร์โทรถูกต้อง -> บันทึกลงระบบและแคชอัตโนมัติทันที
  phone.style.borderColor = '';
  if (phoneErrorEl) phoneErrorEl.style.display = 'none';
  if (phoneBox) phoneBox.classList.remove('phone-shake-alert');

  const formatted = formatThaiPhoneNumber(clean);
  phone.value = formatted;

  if (!userProfileData) {
    fallbackStandalone();
  }
  if (userProfileData) {
    const isChanged = userProfileData.phone !== clean;
    userProfileData.phone = clean;
    localStorage.setItem('user_phone_' + (userProfileData.userId || 'default'), clean);
    localStorage.setItem('user_phone_default', clean);
    // ซิงค์เข้า currentMemberInfo ของหน้าแค็ตตาล็อกทันที เพื่อให้หน้าชำระเงินดึงเบอร์โทรและชื่อไปเติมอัตโนมัติได้ทันทีแม้เปิดบนเบราว์เซอร์ทั่วไป
    if (typeof currentMemberInfo !== 'undefined' && currentMemberInfo) {
      currentMemberInfo.displayName = userProfileData.displayName || currentMemberInfo.displayName || '';
      currentMemberInfo.phone = clean;
    }
    // บันทึกลงแคชโปรไฟล์เฉพาะกรณีที่มีข้อมูลโปรไฟล์ LINE จริงแล้วเท่านั้น (ไม่เซฟ web-user ทับแคช)
    if (!isFakeCachedMember(userProfileData)) {
      localStorage.setItem('kuekoonkan_member_profile', JSON.stringify(userProfileData));
      localStorage.setItem('member_info_cache', JSON.stringify(userProfileData));
    }
    if (isChanged || !phone.readOnly) {
      setPhoneInputState(true);
      saveDataAutomatically();
    }
  }
  return true;
}

// ========================================================
// 2. เริ่มต้นเชื่อมต่อ LIFF SDK พร้อม Timeout ป้องกันค้าง
// ========================================================
async function main() {
  try {
    if (typeof liff === 'undefined') {
      console.warn('LIFF SDK not found, running in standalone mode');
      fallbackStandalone();
      return;
    }

    // เชื่อมต่อ LIFF SDK (ให้เวลารอสูงสุด 10 วินาที และแม้จะช้ากว่านั้นเมื่อ initPromise เสร็จก็จะอัปเดตโปรไฟล์ LINE จริงให้ทันที)
    let isProfileLoaded = false;
    const initPromise = liff.init({ liffId: '2010951634-lg8G4wUA' }).then(async () => {
      isProfileLoaded = true;
      await getUserProfile();
    });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('LIFF Init Timeout')), 10000)
    );

    await Promise.race([initPromise, timeoutPromise]);
  } catch (err) {
    console.warn('LIFF Init Warning:', err);
    fallbackStandalone();
  }
}

// Fallback เมื่อเปิดผ่าน Browser ทั่วไปนอกแอป LINE
function fallbackStandalone() {
  // ถ้ากำลังเปิดอยู่ในแอป LINE หรือโหลดโปรไฟล์ LINE จริงมาแล้ว ห้ามเขียนทับด้วย web-user เด็ดขาด
  if (userProfileData && !isFakeCachedMember(userProfileData)) {
    return;
  }
  if (!userProfileData) {
    if (displayName && (!displayName.textContent || displayName.textContent === 'กำลังโหลด...')) {
      displayName.textContent = 'สมาชิกเกื้อกูลกัน';
    }
    if (statusMessage && (!statusMessage.textContent || statusMessage.textContent === 'กำลังโหลด...')) {
      statusMessage.textContent = 'ยินดีต้อนรับคุณลูกค้าทุกท่าน';
    }
    if (email && (!email.textContent || email.textContent === 'กำลังโหลด...')) {
      email.textContent = 'เชื่อมต่อผ่าน LINE';
    }
    if (userId && (!userId.textContent || userId.textContent.includes('---') || userId.textContent === 'web-user')) {
      userId.textContent = 'MEMBER-LINE';
    }

    const savedPhone = localStorage.getItem('user_phone_default') || '';
    if (phone && !phone.value && savedPhone && isValidThaiPhone(savedPhone)) {
      phone.value = formatThaiPhoneNumber(savedPhone);
      setPhoneInputState(true);
    } else if (phone) {
      if (!isValidThaiPhone(phone.value)) phone.value = '';
      setPhoneInputState(false);
    }

    userProfileData = {
      userId: 'web-user',
      displayName: displayName ? displayName.textContent : 'สมาชิกเกื้อกูลกัน',
      statusMessage: statusMessage ? statusMessage.textContent : '',
      email: email ? email.textContent : '',
      phone: (phone && isValidThaiPhone(phone.value)) ? cleanPhoneNumber(phone.value) : '',
      pictureUrl: pictureUrl ? pictureUrl.src : ''
    };
  }
}

// ========================================================
// 3. ดึงข้อมูลโปรไฟล์จาก LINE และซิงค์กับฐานข้อมูล D1
// ========================================================
async function getUserProfile() {
  try {
    if (!liff.isLoggedIn()) {
      if (liff.isInClient()) {
        liff.login();
        return;
      } else {
        // หากอยู่นอก LINE Client ให้แสดงข้อมูลเบื้องต้นและไม่บล็อกหน้าจอ
        fallbackStandalone();
        return;
      }
    }

    const profile = await liff.getProfile();
    if (pictureUrl && profile.pictureUrl) {
      pictureUrl.src = profile.pictureUrl;
    }

    const mId = profile.userId || '';
    if (userId) {
      userId.textContent = mId.length > 8
        ? mId.substring(0, 5) + '*****' + mId.substring(mId.length - 4)
        : mId;
    }
    if (statusMessage) {
      statusMessage.textContent = profile.statusMessage || 'ยินดีต้อนรับสมาชิกใหม่';
    }
    if (displayName) {
      displayName.textContent = profile.displayName || 'สมาชิกเกื้อกูลกัน';
    }

    let userEmail = 'ไม่พบอีเมล';
    let userPhone = '';
    try {
      const decodedIDToken = liff.getDecodedIDToken();
      if (decodedIDToken) {
        if (decodedIDToken.email) userEmail = decodedIDToken.email;
        if (decodedIDToken.phone || decodedIDToken.phone_number) {
          userPhone = decodedIDToken.phone || decodedIDToken.phone_number;
        }
      }
    } catch (e) { }

    if (email) {
      email.textContent = userEmail;
    }

    // ดึงเบอร์โทรจากแคชท้องถิ่นก่อน (กรองเบอร์ปลอม เช่น 001 หรือ 9 หลักทิ้ง)
    const cachedPhone = localStorage.getItem('user_phone_' + profile.userId) || localStorage.getItem('user_phone_default');
    let initialPhone = phone.value || cachedPhone || userPhone || '';
    if (!isValidThaiPhone(initialPhone)) {
      initialPhone = '';
    }

    if (phone) {
      phone.value = initialPhone ? formatThaiPhoneNumber(initialPhone) : '';
      if (initialPhone) {
        setPhoneInputState(true);
      } else {
        setPhoneInputState(false);
      }
    }

    userProfileData = {
      userId: profile.userId,
      displayName: profile.displayName,
      statusMessage: profile.statusMessage || 'ยินดีต้อนรับสมาชิกใหม่',
      email: userEmail,
      phone: initialPhone ? cleanPhoneNumber(initialPhone) : '',
      pictureUrl: profile.pictureUrl || ''
    };

    // ซิงค์ข้อมูลเข้า window.currentMemberInfo ของ catalog.js ทันทีด้วย
    if (typeof window !== 'undefined') {
      window.currentMemberInfo = {
        ...(window.currentMemberInfo || {}),
        userId: profile.userId,
        displayName: profile.displayName || '',
        phone: userProfileData.phone || ''
      };
    }

    // บันทึกแคชทันทีเพื่อให้การเปิดครั้งต่อไปไม่ต้องรอ
    const cachePayload = JSON.stringify(userProfileData);
    localStorage.setItem('kuekoonkan_member_profile', cachePayload);
    localStorage.setItem('member_info_cache', cachePayload);

    // ดึงข้อมูลจริงจาก Cloudflare D1 เป็น Background Fetch ไม่บล็อก UI
    fetch(`${GOOGLE_SCRIPT_URL}?userId=${profile.userId}&_t=${Date.now()}`)
      .then(response => response.json())
      .then(dbData => {
        if (dbData.status === 'success') {
          if (dbData.found) {
            let savedPhone = dbData.phone || '';
            if (savedPhone && !isValidThaiPhone(savedPhone)) {
              savedPhone = ''; // ล้างค่าที่ไม่ถูกต้อง เช่น 001 ทิ้ง
            }

            if (savedPhone && savedPhone !== initialPhone) {
              phone.value = formatThaiPhoneNumber(savedPhone);
              userProfileData.phone = savedPhone;
              setPhoneInputState(true);
              localStorage.setItem('user_phone_' + profile.userId, savedPhone);
              localStorage.setItem('kuekoonkan_member_profile', JSON.stringify(userProfileData));
            }

            const isProfileChanged =
              dbData.displayName !== profile.displayName ||
              dbData.statusMessage !== (profile.statusMessage || 'ยินดีต้อนรับสมาชิกใหม่') ||
              dbData.email !== userEmail ||
              dbData.pictureUrl !== profile.pictureUrl ||
              (savedPhone && savedPhone !== initialPhone);

            if (isProfileChanged) {
              saveDataAutomatically();
            }
          } else {
            if (initialPhone) {
              localStorage.setItem('user_phone_' + profile.userId, initialPhone);
            }
            saveDataAutomatically();
          }
        }
      })
      .catch(dbError => {
        console.warn('Background member fetch:', dbError);
      });

  } catch (error) {
    console.error('Error getting profile:', error);
    fallbackStandalone();
  }
}

// เรียกเริ่มการทำงาน
main();

// ========================================================
// 4. บันทึกข้อมูลอัตโนมัติไปยัง Cloudflare Worker D1
// ========================================================
async function saveDataAutomatically() {
  if (!userProfileData || !userProfileData.userId || isFakeCachedMember(userProfileData)) return;

  try {
    const payload = {
      action: 'register',
      ...userProfileData
    };
    await fetch(GOOGLE_SCRIPT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload)
    });
  } catch (error) {
    console.warn('Background auto save error:', error);
  }
}

// แจ้งเตือน Toast
function showToast(message, isSuccess = true) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  const toastMessage = document.getElementById('toastMessage');
  const toastIcon = toast.querySelector('.toast-icon');

  if (toastMessage) toastMessage.textContent = message;
  if (toastIcon) {
    if (isSuccess) {
      toastIcon.textContent = '✓';
      toastIcon.style.backgroundColor = 'var(--primary-color)';
    } else {
      toastIcon.textContent = '✗';
      toastIcon.style.backgroundColor = '#c62828';
    }
  }

  toast.classList.add('show');
  setTimeout(() => {
    toast.classList.remove('show');
  }, 3000);
}

// ========================================================
// 5. จัดการ Event Listener ปุ่มต่างๆ
// ========================================================
if (btnSaveData) {
  btnSaveData.addEventListener('click', async () => {
    if (!userProfileData) {
      fallbackStandalone();
    }

    if (phone) {
      const rawVal = phone.value.trim();
      const clean = cleanPhoneNumber(rawVal);
      const phoneErrorEl = document.getElementById('phoneError');
      const phoneBox = document.getElementById('phoneHighlightBox');

      // บังคับต้องกรอกเบอร์โทรศัพท์ที่ถูกต้องเสมอ (ห้ามเว้นว่าง หรือกรอกเบอร์ปลอม เช่น 001)
      if (!rawVal || !isValidThaiPhone(clean)) {
        if (phone.readOnly) setPhoneInputState(false);
        phone.style.borderColor = '#ef4444';
        if (phoneErrorEl) {
          phoneErrorEl.style.display = 'block';
          phoneErrorEl.textContent = '⚠️ กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้องก่อนบันทึก (เช่น 08X-XXX-XXXX)';
        }
        if (phoneBox) {
          phoneBox.classList.remove('phone-shake-alert');
          void phoneBox.offsetWidth;
          phoneBox.classList.add('phone-shake-alert');
        }
        showToast('⚠️ กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้อง', false);
        phone.focus();
        return;
      }

      phone.style.borderColor = '';
      if (phoneErrorEl) phoneErrorEl.style.display = 'none';
      if (phoneBox) phoneBox.classList.remove('phone-shake-alert');
      userProfileData.phone = clean;
      if (clean) phone.value = formatThaiPhoneNumber(clean);
    }

    try {
      btnSaveData.innerHTML = `
        <svg class="animate-spin" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 6px;">
          <line x1="12" y1="2" x2="12" y2="6"></line>
          <line x1="12" y1="18" x2="12" y2="22"></line>
          <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line>
          <line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line>
          <line x1="2" y1="12" x2="6" y2="12"></line>
          <line x1="18" y1="12" x2="22" y2="12"></line>
          <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line>
          <line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
        </svg>
        กำลังบันทึก...
      `;
      btnSaveData.disabled = true;

      const payload = {
        action: 'register',
        ...userProfileData
      };

      const response = await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json();
      if (result.status === 'success') {
        showToast('อัปเดตข้อมูลสมาชิกเรียบร้อยแล้ว!', true);
        if (userProfileData.phone) {
          localStorage.setItem('user_phone_' + (userProfileData.userId || 'default'), userProfileData.phone);
          localStorage.setItem('user_phone_default', userProfileData.phone);
          localStorage.setItem('kuekoonkan_member_profile', JSON.stringify(userProfileData));
          localStorage.setItem('member_info_cache', JSON.stringify(userProfileData));
          setPhoneInputState(true);
        }
      } else {
        showToast('เกิดข้อผิดพลาดในการบันทึกข้อมูล', false);
      }
    } catch (error) {
      console.error('Error:', error);
      showToast('เกิดข้อผิดพลาดในการเชื่อมต่อ', false);
    } finally {
      setTimeout(() => {
        btnSaveData.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
            <polyline points="17 21 17 13 7 13 7 21"></polyline>
            <polyline points="7 3 7 8 15 8"></polyline>
          </svg>
          อัปเดตข้อมูลลูกค้า
        `;
        btnSaveData.disabled = false;
      }, 1500);
    }
  });
}

if (phone) {
  // หากช่องเบอร์ถูกล็อกอยู่ (บันทึกแล้ว) แต่ลูกค้าแตะที่ช่องตัวเลขโดยตรง ให้ปลดล็อกและเด้งแป้นพิมพ์ทันที
  phone.addEventListener('click', () => {
    if (phone.readOnly) {
      setPhoneInputState(false, true);
    }
  });

  // จัดรูปแบบให้อ่านง่ายอัตโนมัติขณะพิมพ์ (08X-XXX-XXXX) และตรวจสอบความถูกต้อง
  phone.addEventListener('input', (e) => {
    const formatted = formatThaiPhoneNumber(e.target.value);
    e.target.value = formatted;
    const clean = cleanPhoneNumber(formatted);
    const phoneErrorEl = document.getElementById('phoneError');

    if (clean.length > 0 && !isValidThaiPhone(clean)) {
      phone.style.borderColor = '#ef4444';
      if (phoneErrorEl) {
        phoneErrorEl.style.display = 'block';
        phoneErrorEl.textContent = '* กรุณาระบุเบอร์โทรศัพท์ 10 หลักที่ถูกต้อง (ขึ้นต้นด้วย 0 เช่น 08X-XXX-XXXX)';
      }
    } else {
      phone.style.borderColor = '';
      if (phoneErrorEl) phoneErrorEl.style.display = 'none';
    }

    if (userProfileData) {
      userProfileData.phone = clean;
    }
  });

  phone.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      if (btnSavePhoneInline) {
        btnSavePhoneInline.click();
      }
    }
  });
}

if (btnSavePhoneInline) {
  // ดักจับจังหวะแตะปุ่มบนมือถือ (touchend / pointerdown) เพื่อปลดล็อก readOnly และสั่ง focus ทันทีให้แป้นพิมพ์เด้ง 100%
  btnSavePhoneInline.addEventListener('touchend', (e) => {
    if (phone && phone.readOnly) {
      e.preventDefault();
      if (!userProfileData) fallbackStandalone();
      setPhoneInputState(false, true);
    }
  }, { passive: false });

  btnSavePhoneInline.addEventListener('click', async () => {
    if (!userProfileData) {
      fallbackStandalone();
    }

    if (phone.readOnly) {
      setPhoneInputState(false, true);
      return;
    }

    const rawVal = phone.value.trim();
    const clean = cleanPhoneNumber(rawVal);
    const phoneErrorEl = document.getElementById('phoneError');

    // บังคับกรอกเบอร์โทรศัพท์ และต้องเป็นเบอร์ที่ถูกต้องเท่านั้น (ห้ามเว้นวรรค หรือ 001)
    if (!rawVal || !isValidThaiPhone(clean)) {
      phone.style.borderColor = '#ef4444';
      if (phoneErrorEl) {
        phoneErrorEl.style.display = 'block';
        phoneErrorEl.textContent = '* กรุณาระบุเบอร์โทรศัพท์ 10 หลักที่ถูกต้อง (ขึ้นต้นด้วย 0 เช่น 08X-XXX-XXXX)';
      }
      showToast('⚠️ กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้อง', false);
      phone.focus();
      return;
    }

    phone.style.borderColor = '';
    if (phoneErrorEl) phoneErrorEl.style.display = 'none';

    userProfileData.phone = clean;
    phone.value = formatThaiPhoneNumber(clean);

    try {
      btnSavePhoneInline.disabled = true;
      btnSavePhoneInline.innerHTML = `
        <svg class="animate-spin" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="2" x2="12" y2="6"></line>
          <line x1="12" y1="18" x2="12" y2="22"></line>
          <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line>
          <line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line>
          <line x1="2" y1="12" x2="6" y2="12"></line>
          <line x1="18" y1="12" x2="22" y2="12"></line>
          <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line>
          <line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
        </svg>
      `;

      const payload = {
        action: 'register',
        ...userProfileData
      };

      const response = await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json();
      if (result.status === 'success') {
        showToast('บันทึกเบอร์โทรศัพท์สำเร็จ!', true);
        localStorage.setItem('user_phone_' + (userProfileData.userId || 'default'), clean);
        localStorage.setItem('user_phone_default', clean);
        if (!isFakeCachedMember(userProfileData)) {
          localStorage.setItem('kuekoonkan_member_profile', JSON.stringify(userProfileData));
          localStorage.setItem('member_info_cache', JSON.stringify(userProfileData));
        }
        setPhoneInputState(true);
      } else {
        showToast('เกิดข้อผิดพลาดในการบันทึกข้อมูล: ' + (result.message || ''), false);
      }
    } catch (error) {
      console.error('Error saving phone inline:', error);
      showToast('เกิดข้อผิดพลาดในการเชื่อมต่อ', false);
    } finally {
      btnSavePhoneInline.disabled = false;
      if (!phone.readOnly) {
        btnSavePhoneInline.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          <span>กดบันทึกเบอร์โทรศัพท์</span>
        `;
      }
    }
  });
}

// ========================================================
// 6. การสลับหน้า SPA ระหว่าง Profile View และ Catalog View
// ========================================================
window.showCatalogView = function (mode) {
  // บังคับต้องกรอกเบอร์โทรศัพท์ที่ถูกต้องก่อนจึงจะสามารถเปลี่ยนไปหน้าอื่นได้
  if (!ensureValidPhoneBeforeNavigate()) {
    if (window.location.hash) {
      history.replaceState({ view: 'profile' }, '', window.location.pathname + window.location.search);
    }
    return;
  }

  const profileView = document.getElementById('viewProfile');
  const catalogView = document.getElementById('viewCatalog');
  const floatingCart = document.getElementById('floatingCartContainer');

  if (catalogView) {
    if (profileView) profileView.style.display = 'none';
    catalogView.style.display = 'block';
    document.body.classList.remove('is-profile-view');
    document.body.classList.add('is-catalog-view');
    if (typeof window.updateCartBadge === 'function') {
      window.updateCartBadge();
    } else if (floatingCart) {
      const qtyVal = parseInt(document.getElementById('floatCartQty')?.textContent || '0', 10) || 0;
      floatingCart.style.display = qtyVal > 0 ? 'block' : 'none';
    }
    window.scrollTo({ top: 0, behavior: 'instant' });

    // โหลดสินค้าทันทีถ้ายังไม่ได้โหลด
    if (typeof window.loadProducts === 'function') {
      window.loadProducts();
    }

    if (window.location.hash !== '#catalog' && window.location.hash !== '#favorites' && window.location.hash !== '#orders') {
      history.pushState({ view: 'catalog' }, '', mode === 'orders' ? '#orders' : (mode === 'favorites' ? '#favorites' : '#catalog'));
    }

    if (mode === 'favorites') {
      setTimeout(() => {
        if (typeof window.openOrdersModal === 'function') {
          window.openOrdersModal();
          const tabFav = document.getElementById('tabFavOrders');
          if (tabFav) tabFav.click();
        }
      }, 100);
    } else if (mode === 'orders') {
      setTimeout(() => {
        if (typeof window.openOrdersModal === 'function') {
          window.openOrdersModal();
          const tabAll = document.getElementById('tabAllOrders');
          if (tabAll) tabAll.click();
        }
      }, 100);
    }
  } else {
    // กรณีที่ไม่ได้เปิดในหน้าที่มี Catalog View
    if (mode === 'favorites') {
      window.location.href = 'second.html?open=favorites';
    } else if (mode === 'orders') {
      window.location.href = 'second.html?open=orders';
    } else {
      window.location.href = 'second.html';
    }
  }
};

window.showProfileView = function () {
  const profileView = document.getElementById('viewProfile');
  const catalogView = document.getElementById('viewCatalog');
  const floatingCart = document.getElementById('floatingCartContainer');

  if (profileView) {
    if (catalogView) catalogView.style.display = 'none';
    profileView.style.display = 'block';
    document.body.classList.remove('is-catalog-view');
    document.body.classList.add('is-profile-view');
    if (floatingCart) floatingCart.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'instant' });

    if (window.location.hash) {
      history.pushState({ view: 'profile' }, '', window.location.pathname + window.location.search);
    }
  } else {
    window.location.href = 'index.html';
  }
};

// ตรวจสอบ Hash เมื่อโหลดหน้า หรือเมื่อกดย้อนกลับในเบราว์เซอร์
function handleHashNavigation() {
  const hash = window.location.hash;
  if (hash === '#catalog') {
    window.showCatalogView();
  } else if (hash === '#favorites') {
    window.showCatalogView('favorites');
  } else if (hash === '#orders') {
    window.showCatalogView('orders');
  } else {
    // ถ้าไม่มี hash และมี viewProfile ให้แสดง profile
    const profileView = document.getElementById('viewProfile');
    const catalogView = document.getElementById('viewCatalog');
    if (profileView && catalogView && catalogView.style.display === 'block') {
      window.showProfileView();
    }
  }
}

window.addEventListener('popstate', handleHashNavigation);
window.addEventListener('hashchange', handleHashNavigation);

// ตรวจสอบทันทีตอนเริ่มต้น
setTimeout(handleHashNavigation, 50);

if (btnNextPage) {
  btnNextPage.addEventListener('click', (e) => {
    e.preventDefault();
    if (!ensureValidPhoneBeforeNavigate()) return;
    window.showCatalogView();
  });
}

// ทางลัด: ติดตามสถานะ / ดูประวัติคำสั่งซื้อ
if (btnTrackOrders) {
  btnTrackOrders.addEventListener('click', (e) => {
    e.preventDefault();
    if (!ensureValidPhoneBeforeNavigate()) return;
    window.showCatalogView('orders');
  });
}

if (btnFavoriteOrders) {
  btnFavoriteOrders.addEventListener('click', (e) => {
    e.preventDefault();
    if (!ensureValidPhoneBeforeNavigate()) return;
    window.showCatalogView('favorites');
  });
}

// อัปเดตตัวเลขแจ้งเตือนออเดอร์ที่กำลังดำเนินการอยู่บนปุ่มทางลัดหน้าแรก
function updateTrackOrdersBadge() {
  try {
    const badge = document.getElementById('trackOrdersBadge');
    if (!badge) return;
    const raw = localStorage.getItem('myOrdersCache');
    if (raw) {
      const orders = JSON.parse(raw);
      if (Array.isArray(orders)) {
        const activeOrders = orders.filter(o => o.status && o.status !== 'จัดส่งสำเร็จ' && o.status !== 'ยกเลิก');
        if (activeOrders.length > 0) {
          badge.style.display = 'inline-flex';
          badge.textContent = `${activeOrders.length}`;
          return;
        }
      }
    }
    badge.style.display = 'none';
  } catch (e) { }
}
window.updateTrackOrdersBadge = updateTrackOrdersBadge;
setTimeout(updateTrackOrdersBadge, 100);

// ========================================================
// 7. ระบบบัตรสมาชิกดิจิทัล & เช็คแต้มสะสม POSPOS (ร้านเกื้อกูลกัน)
// ========================================================

// DOM Selectors สำหรับปุ่มเปิด Modal และเมนูนำทาง
const btnCheckMemberPoints = document.querySelector('#btnCheckMemberPoints');
const navPointsText = document.querySelector('#navPointsText');

// DOM Selectors สำหรับ Modal บัตรสมาชิก & แต้มสะสม
const memberPointsModal = document.querySelector('#memberPointsModal');
const btnClosePointsModal = document.querySelector('#btnClosePointsModal');
const modalPhoneInput = document.querySelector('#modalPhoneInput');
const btnModalCheckPoints = document.querySelector('#btnModalCheckPoints');
const modalPhoneError = document.querySelector('#modalPhoneError');
const modalCardLoaded = document.querySelector('#modalCardLoaded');
const modalCardLoading = document.querySelector('#modalCardLoading');
const modalCardNotFound = document.querySelector('#modalCardNotFound');
const modalNotFoundPhoneText = document.querySelector('#modalNotFoundPhoneText');
const modalPointVal = document.querySelector('#modalPointVal');
const modalMemberName = document.querySelector('#modalMemberName');
const modalMemberPhone = document.querySelector('#modalMemberPhone');
const modalMemberCode = document.querySelector('#modalMemberCode');
const modalMemberCodeRow = document.querySelector('#modalMemberCodeRow');
const modalMemberGroup = document.querySelector('#modalMemberGroup');

// โหลดแต้มที่เคยแคชไว้ขึ้นแสดงผลทันทีใน Modal (0ms ไม่ต้องรอ Network)
function restoreCachedMemberPoints(currentPhone) {
  try {
    const raw = localStorage.getItem('kuekoonkan_pospos_member_cache');
    if (!raw) return false;
    const cached = JSON.parse(raw);
    const cleanCurrent = cleanPhoneNumber(currentPhone || (modalPhoneInput && modalPhoneInput.value) || (phone ? phone.value : ''));
    if (cached && cached.phone && (!cleanCurrent || cached.phone === cleanCurrent)) {
      renderMemberPointsUI(cached);
      return true;
    }
  } catch (e) {
    console.warn('Cannot read cached POSPOS member:', e);
  }
  return false;
}

// อัปเดต UI ใน Modal บัตรสมาชิกดิจิทัล และ Navbar
function renderMemberPointsUI(member) {
  if (!member) return;
  const pointFormatted = Number(member.point || 0).toLocaleString();
  const groupName = member.group || 'สมาชิกทั่วไป';
  const nameText = member.name || 'ลูกค้าสมาชิก';
  const phoneFormatted = formatThaiPhoneNumber(member.phone || (modalPhoneInput ? modalPhoneInput.value : ''));

  // 1. อัปเดตข้อมูลบนบัตรใน Modal
  if (modalPointVal) modalPointVal.textContent = pointFormatted;
  if (modalMemberName) modalMemberName.textContent = nameText;
  if (modalMemberPhone) modalMemberPhone.textContent = phoneFormatted;
  if (modalMemberGroup) modalMemberGroup.textContent = groupName;

  if (modalMemberCode && modalMemberCodeRow) {
    if (member.code) {
      modalMemberCode.textContent = member.code;
      modalMemberCodeRow.style.display = 'flex';
    } else {
      modalMemberCodeRow.style.display = 'none';
    }
  }

  if (modalCardLoaded) modalCardLoaded.style.display = 'flex';
  if (modalCardLoading) modalCardLoading.style.display = 'none';
  if (modalCardNotFound) modalCardNotFound.style.display = 'none';

  // 2. บนปุ่มแถบเมนูในหน้าแค็ตตาล็อก (ถ้ามี)
  if (navPointsText) {
    navPointsText.textContent = `${pointFormatted} แต้ม`;
  }
}

// Helper: ดึงตัวเลขแต้มสะสมจากค่าทุกรูปแบบใน POSPOS (ป้องกันค่า 0 บังฟิลด์จริง)
function extractPosposNumericPoint(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').trim();
    if (/^-?\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
    const match = cleaned.match(/-?\d+(\.\d+)?/);
    if (match) return Number(match[0]);
    return null;
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    const subKeys = ['remain', 'remaining', 'balance', 'current', 'available', 'net', 'point', 'points', 'total', 'value', 'amount', 'score', 'collect'];
    for (const k of subKeys) {
      if (val[k] !== undefined) {
        const sub = extractPosposNumericPoint(val[k]);
        if (sub !== null && sub > 0) return sub;
      }
    }
    for (const k of subKeys) {
      if (val[k] !== undefined) {
        const sub = extractPosposNumericPoint(val[k]);
        if (sub !== null) return sub;
      }
    }
  }
  return null;
}

function extractPosposPointsFromRecord(rm) {
  if (!rm || typeof rm !== 'object') return 0;

  if (rm.point !== undefined && rm.point !== null) {
    const p = extractPosposNumericPoint(rm.point);
    if (p !== null) return p;
  }

  if (rm.point_value !== undefined && rm.point_value !== null) {
    const pv = extractPosposNumericPoint(rm.point_value);
    if (pv !== null) return pv;
  }

  return 0;
}

function extractPosposNameFromRecord(rm) {
  if (!rm || typeof rm !== 'object') return '';
  const first = String(rm.firstname ?? rm.first_name ?? rm.firstName ?? rm.fname ?? '').trim();
  const last = String(rm.lastname ?? rm.last_name ?? rm.lastName ?? rm.lname ?? rm.surname ?? '').trim();
  if (first || last) return `${first} ${last}`.trim();
  const nameKeys = ['name', 'fullname', 'full_name', 'fullName', 'member_name', 'memberName', 'membername', 'customer_name', 'customerName', 'customername', 'cust_name', 'display_name', 'displayName', 'nickname', 'nick_name', 'title'];
  for (const k of nameKeys) {
    if (rm[k] && typeof rm[k] === 'string' && rm[k].trim()) return rm[k].trim();
  }
  return '';
}

function extractPosposGroupFromRecord(rm) {
  if (!rm || typeof rm !== 'object') return '';
  if (rm.type && typeof rm.type === 'object' && rm.type.name_th) {
    return String(rm.type.name_th).trim();
  }
  const g = rm.group ?? rm.member_group ?? rm.group_name ?? rm.groupName ?? rm.tier ?? rm.level_name;
  if (typeof g === 'string' && g.trim()) return g.trim();
  if (g && typeof g === 'object' && (g.name_th || g.name || g.title || g.group_name)) {
    return String(g.name_th || g.name || g.title || g.group_name).trim();
  }
  return '';
}

function unwrapPosposRecords(parsed) {
  if (!parsed) return [];
  if (Array.isArray(parsed)) return parsed;
  const candidate = parsed.data ?? parsed.member ?? parsed.members ?? parsed.result ?? parsed.results ?? parsed.items ?? parsed.docs ?? parsed;
  if (Array.isArray(candidate)) return candidate;
  if (candidate && typeof candidate === 'object') {
    if (Array.isArray(candidate.data)) return candidate.data;
    if (Array.isArray(candidate.docs)) return candidate.docs;
    if (Array.isArray(candidate.items)) return candidate.items;
    return [candidate];
  }
  return [];
}

// ฟังก์ชันตรวจสอบแต้มสะสมจาก POSPOS พร้อม Timeout ป้องกันค้าง 100%
async function checkPosposMemberPoints(targetPhone, options = {}) {
  const { silent = false } = options;
  const clean = cleanPhoneNumber(targetPhone || (modalPhoneInput && modalPhoneInput.value) || (phone ? phone.value : ''));

  if (!clean || !isValidThaiPhone(clean)) {
    if (modalPhoneError) {
      modalPhoneError.style.display = 'block';
      modalPhoneError.textContent = '* กรุณาระบุเบอร์โทรศัพท์ 10 หลักที่ถูกต้อง (เช่น 08X-XXX-XXXX)';
      if (modalPhoneInput) modalPhoneInput.style.borderColor = '#ef4444';
    }
    if (!silent) {
      showToast('⚠️ กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้อง', false);
      if (modalPhoneInput) modalPhoneInput.focus();
    }
    return null;
  }

  if (modalPhoneError) modalPhoneError.style.display = 'none';
  if (modalPhoneInput) modalPhoneInput.style.borderColor = '#cbd5e1';

  // แสดงสถานะกำลังตรวจสอบใน Modal
  if (modalCardLoading) modalCardLoading.style.display = 'block';
  if (modalCardLoaded) modalCardLoaded.style.display = 'none';
  if (modalCardNotFound) modalCardNotFound.style.display = 'none';

  if (btnModalCheckPoints) {
    btnModalCheckPoints.disabled = true;
    btnModalCheckPoints.textContent = 'กำลังเช็ค...';
  }

  // ป้องกันค้างด้วย AbortController Timeout (8 วินาที)
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const candidateResponses = [];

    // 1. เรียกผ่าน Local Proxy (/api/pospos/member) ก่อนเพื่อความแม่นยำสูงสุดบน Dev Server
    try {
      const localRes = await fetch(`/api/pospos/member?phone=${clean}&_t=${Date.now()}`, {
        signal: controller.signal
      });
      if (localRes.ok) {
        const contentType = localRes.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const localData = await localRes.json();
          if (localData && localData.status === 'success') {
            candidateResponses.push(localData);
          }
        }
      }
    } catch (localErr) {
      console.warn('Local proxy POSPOS lookup:', localErr);
    }

    // 2. เรียกผ่าน Cloudflare Worker API (หากยังไม่ได้ผลลัพธ์ที่มีแต้ม > 0)
    const hasPositivePointsSoFar = candidateResponses.some(d => d.found && d.member && Number(d.member.point) > 0);
    if (candidateResponses.length === 0 || !hasPositivePointsSoFar) {
      try {
        const res = await fetch(`${GOOGLE_SCRIPT_URL}?action=getPosposMember&phone=${clean}&_t=${Date.now()}`, {
          signal: controller.signal
        });
        if (res.ok) {
          const workerData = await res.json();
          // ยอมรับผลลัพธ์เฉพาะกรณีพบสมาชิก หรือเป็น Worker รุ่นใหม่ (schemaVersion: 2) ที่ค้นหาแบบมีขีดแล้วเท่านั้น
          if (workerData && workerData.status === 'success' && (workerData.found || workerData.schemaVersion === 2)) {
            candidateResponses.push(workerData);
          }
        }
      } catch (workerErr) {
        console.warn('Worker POSPOS lookup:', workerErr);
      }
    }

    // 3. หากแต้มยังเป็น 0 หรือยังไม่ได้ข้อมูลจาก Schema ใหม่ ให้ดึงตรงจาก POSPOS API
    const stillZeroPoints = !candidateResponses.some(d => d.found && d.member && Number(d.member.point) > 0);
    const hasSchemaV2 = candidateResponses.some(d => d.schemaVersion === 2);
    if (candidateResponses.length === 0 || (stillZeroPoints && !hasSchemaV2)) {
      try {
        const posposKey = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjYzMjAwMWM4MGNmOTMwODA4ZjE1NDUyNiIsImVtcGxveW1lbnRfdHlwZSI6IjViZDZjOGVkZTFhNDM3NTgwNzkwODUwZiIsInVzZXJuYW1lIjoicHJpbWVzdWtwcmltZXN1a0BnbWFpbC5jb20iLCJzaG9wIjoiMTY2NzIyNDcxMjc4NyIsInZlcnNpb24iOiIxLjAiLCJsZXZlbCI6MSwiaWF0IjoxNzY4MjkyMTEzLCJleHAiOjQ5MjQwNTIxMTMsImF1ZCI6Imh0dHBzOi8vcG9zcG9zZ28uY28iLCJpc3MiOiJDb2RlTW9iaWxlcyBMdGQifQ.XNg2jc2jQCYmd47ykEW37t7bsQnw4M2avwQ33xRJBhfrPMXTaFdZTwflJUmpGVykkNwUCB_NhNH3_ornqLSR8YXo_ARfQtT8t5WRVJqP5QWAMU95ftx_ZP1aQadJE2EBpWoAmsHVBTbSC86x0cBZO9qLDABKzVrYEFBm9ZQWVPs';
        let anyDirectHttpOk = false;
        const fetchDirectPospos = async (url) => {
          try {
            const r = await fetch(url, {
              headers: { apikey: posposKey, Accept: 'application/json' },
              signal: controller.signal
            });
            if (!r.ok) return null;
            anyDirectHttpOk = true;
            const t = await r.text();
            return t && t.trim() ? JSON.parse(t) : null;
          } catch (e) {
            return null;
          }
        };

        const rawRecords = [];
        const addRecords = (parsed) => {
          for (const item of unwrapPosposRecords(parsed)) {
            if (!item || typeof item !== 'object') continue;
            if (item._id || item.id || item.code || item.key_card_id || item.phonenumber || item.firstname || item.point_value !== undefined || item.point !== undefined) {
              rawRecords.push(item);
            }
          }
        };

        // 1. ค้นหาด้วยเบอร์โทรมีขีดก่อน (รูปแบบมาตรฐานของ POSPOS เช่น 095-757-9454)
        if (clean.length === 10) {
          const dashed = `${clean.slice(0, 3)}-${clean.slice(3, 6)}-${clean.slice(6)}`;
          const pDashed = await fetchDirectPospos(`https://go.pospos.co/developer/api/member/find/phonenumber/${encodeURIComponent(dashed)}`);
          addRecords(pDashed);
        }

        // 2. สำรอง: ค้นหาด้วยเบอร์โทรไม่มีขีด
        if (rawRecords.length === 0) {
          const pClean = await fetchDirectPospos(`https://go.pospos.co/developer/api/member/find/phonenumber/${encodeURIComponent(clean)}`);
          addRecords(pClean);
        }

        if (rawRecords.length > 0) {
          const rec = rawRecords[0];
          const bestPoint = extractPosposPointsFromRecord(rec);
          const bestName = extractPosposNameFromRecord(rec);
          const bestCode = String(rec.code || rec.key_card_id || rec._id || '').trim();
          const bestGroup = extractPosposGroupFromRecord(rec);
          candidateResponses.push({
            status: 'success',
            schemaVersion: 2,
            found: true,
            member: {
              name: bestName || 'ลูกค้าสมาชิก',
              phone: clean,
              point: bestPoint,
              code: bestCode,
              group: bestGroup || 'สมาชิกทั่วไป'
            },
            rawPospos: rawRecords
          });
        } else if (candidateResponses.length === 0 && anyDirectHttpOk) {
          candidateResponses.push({ status: 'success', schemaVersion: 2, found: false, member: null });
        }
      } catch (directErr) {
        console.warn('Direct POSPOS fallback:', directErr);
      }
    }

    clearTimeout(timeoutId);

    if (candidateResponses.length === 0) {
      throw new Error('Cannot connect to POSPOS API');
    }

    // เลือกผลลัพธ์ที่ดีที่สุดจากทุกช่องทาง (ให้ความสำคัญกับรายการที่พบสมาชิกและมีแต้มสูงสุด)
    let data = candidateResponses[0];
    for (const cand of candidateResponses) {
      if (cand.found && cand.member) {
        if (!data.found || !data.member) {
          data = cand;
        } else {
          const candPoint = Number(cand.member.point || 0);
          const curPoint = Number(data.member.point || 0);
          if (candPoint > curPoint) {
            data = cand;
          } else if (candPoint === curPoint && cand.member.name && cand.member.name !== 'ลูกค้าสมาชิก' && data.member.name === 'ลูกค้าสมาชิก') {
            data = cand;
          }
        }
      }
    }

    if (data && data.rawPospos) {
      console.log('📦 [POSPOS Raw Member Data]:', data.rawPospos);
      if (Array.isArray(data.rawPospos) && data.rawPospos.length > 0 && data.member) {
        data.member.point = extractPosposPointsFromRecord(data.rawPospos[0]);
      }
    }

    if (data.status === 'success' && data.found && data.member) {
      const member = {
        ...data.member,
        phone: clean,
        cachedAt: Date.now()
      };

      // บันทึกแคช
      localStorage.setItem('kuekoonkan_pospos_member_cache', JSON.stringify(member));

      // แสดงผลข้อมูลสมาชิกบนบัตรทันที
      renderMemberPointsUI(member);

      if (!silent) {
        showToast(`⭐ คุณ ${member.name}: ${Number(member.point || 0).toLocaleString()} แต้ม`, true);
      }
      return member;
    } else {
      // ไม่พบสมาชิกในระบบ POSPOS
      localStorage.removeItem('kuekoonkan_pospos_member_cache');

      if (modalNotFoundPhoneText) {
        modalNotFoundPhoneText.textContent = `เบอร์โทรศัพท์ ${formatThaiPhoneNumber(clean)} ยังไม่ได้ลงทะเบียนในระบบ POSPOS`;
      }
      if (modalCardNotFound) modalCardNotFound.style.display = 'block';
      if (modalCardLoading) modalCardLoading.style.display = 'none';
      if (modalCardLoaded) modalCardLoaded.style.display = 'none';

      if (navPointsText) navPointsText.textContent = 'เช็คแต้ม';

      if (!silent) {
        showToast('ไม่พบข้อมูลสมาชิกเบอร์นี้ในระบบ POSPOS หน้าร้าน', false);
      }
      return null;
    }
  } catch (err) {
    clearTimeout(timeoutId);
    console.warn('POSPOS member check error:', err);

    if (modalCardLoading) modalCardLoading.style.display = 'none';
    if (modalCardLoaded) modalCardLoaded.style.display = 'none';
    if (modalCardNotFound) {
      modalCardNotFound.style.display = 'block';
      if (modalNotFoundPhoneText) {
        modalNotFoundPhoneText.textContent = 'ไม่สามารถเชื่อมต่อกับระบบ POSPOS ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';
      }
    }

    if (!silent) {
      showToast('ไม่สามารถเชื่อมต่อระบบ POSPOS ได้ชั่วคราว', false);
    }
    return null;
  } finally {
    if (btnModalCheckPoints) {
      btnModalCheckPoints.disabled = false;
      btnModalCheckPoints.textContent = 'ตรวจสอบ';
    }
  }
}

// เปิด Modal บัตรสมาชิก & แต้มสะสม
function openMemberPointsModal(overridePhone) {
    if (!memberPointsModal) return;

    const currentPhone = cleanPhoneNumber(overridePhone || (phone ? phone.value : '') || (modalPhoneInput ? modalPhoneInput.value : ''));
    if (modalPhoneInput) {
      modalPhoneInput.value = currentPhone ? formatThaiPhoneNumber(currentPhone) : '';
    }

    if (modalPhoneError) modalPhoneError.style.display = 'none';
    if (modalPhoneInput) modalPhoneInput.style.borderColor = '#cbd5e1';

    // แสดง Modal และล็อก Body Scroll
    memberPointsModal.classList.add('show');
    document.body.style.overflow = 'hidden';

    if (currentPhone && isValidThaiPhone(currentPhone)) {
      // 1. นำแคชเดิมขึ้นแสดงผลทันที (0ms) เพื่อไม่ให้ลูกค้ารู้สึกว่าค้าง
      const hasCache = restoreCachedMemberPoints(currentPhone);
      // 2. ซิงค์ดึงแต้มล่าสุดจาก POSPOS แบบเบื้องหลัง
      checkPosposMemberPoints(currentPhone, { silent: !hasCache });
    } else {
      // ยังไม่มีเบอร์ ให้เปิดหน้าจอปกติเพื่อให้กรอกเบอร์
      if (modalCardLoaded) modalCardLoaded.style.display = 'none';
      if (modalCardLoading) modalCardLoading.style.display = 'none';
      if (modalCardNotFound) modalCardNotFound.style.display = 'none';
      setTimeout(() => {
        if (modalPhoneInput) modalPhoneInput.focus();
      }, 150);
    }
  }

  // ปิด Modal บัตรสมาชิก & แต้มสะสม
  function closeMemberPointsModal() {
    if (!memberPointsModal) return;
    memberPointsModal.classList.remove('show');
    document.body.style.overflow = '';
  }

  // ผูก Event Listeners สำหรับระบบแต้ม
  if (btnCheckMemberPoints) {
    btnCheckMemberPoints.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!ensureValidPhoneBeforeNavigate()) return;
      openMemberPointsModal();
    });
  }


  if (btnClosePointsModal) {
    btnClosePointsModal.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMemberPointsModal();
    });
  }

  if (btnModalCheckPoints) {
    btnModalCheckPoints.addEventListener('click', () => {
      const p = modalPhoneInput ? modalPhoneInput.value : '';
      if (!p) {
        if (modalPhoneError) {
          modalPhoneError.style.display = 'block';
          modalPhoneError.textContent = '* กรุณาระบุเบอร์โทรศัพท์สมาชิก';
        }
        return;
      }
      checkPosposMemberPoints(p, { silent: false });
    });
  }

  if (modalPhoneInput) {
    modalPhoneInput.addEventListener('input', (e) => {
      e.target.value = formatThaiPhoneNumber(e.target.value);
      if (modalPhoneError) modalPhoneError.style.display = 'none';
    });

    modalPhoneInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        if (btnModalCheckPoints) btnModalCheckPoints.click();
      }
    });
  }

  // ปิด Modal เมื่อคลิกที่พื้นหลังมืด
  if (memberPointsModal) {
    memberPointsModal.addEventListener('click', (e) => {
      if (e.target === memberPointsModal) {
        closeMemberPointsModal();
      }
    });
  }

  // Expose functions to window
  window.openMemberPointsModal = openMemberPointsModal;
  window.closeMemberPointsModal = closeMemberPointsModal;
  window.checkPosposMemberPoints = checkPosposMemberPoints;
  window.restoreCachedMemberPoints = restoreCachedMemberPoints;


