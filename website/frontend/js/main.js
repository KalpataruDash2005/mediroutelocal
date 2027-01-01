import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { burst } from './animations.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
$('#year').textContent = new Date().getFullYear();

// Website preloader
const loader = $('#loader');
if (loader) {
  const start = performance.now();
  const hideLoader = () => {
    const wait = calm ? 0 : Math.max(0, 2100 - (performance.now() - start));
    setTimeout(() => {
      loader.classList.add('done');
      setTimeout(() => loader.remove(), calm ? 0 : 680);
    }, wait);
  };
  if (document.readyState === 'complete') hideLoader();
  else {
    addEventListener('load', hideLoader, { once: true });
    setTimeout(hideLoader, 3200);
  }
}

// Real Leaflet map inside the iPhone hero screen (exact Valhalla road-snapped Vadodara route)
const ROUTE_PTS = [
  [22.30963, 73.17281], [22.30967, 73.1724], [22.30939, 73.17237], [22.3091, 73.17234],
  [22.30883, 73.17231], [22.30813, 73.17231], [22.30783, 73.17225], [22.3078, 73.17252],
  [22.30777, 73.17321], [22.30774, 73.1737], [22.30779, 73.1738], [22.3077, 73.17392],
  [22.30763, 73.17489], [22.30761, 73.17559], [22.30757, 73.17601], [22.30746, 73.17701],
  [22.30737, 73.17798], [22.30728, 73.17865], [22.30708, 73.17925], [22.30696, 73.17948],
  [22.3068, 73.17969], [22.30675, 73.17988], [22.30671, 73.18023], [22.30675, 73.18058],
  [22.30656, 73.18146], [22.30653, 73.18173], [22.30659, 73.18197], [22.30672, 73.1823],
  [22.30675, 73.18249], [22.30666, 73.18327], [22.30661, 73.18362], [22.30601, 73.18521],
  [22.30598, 73.18539], [22.30586, 73.18624], [22.30583, 73.18702], [22.30577, 73.18743],
  [22.30566, 73.18764], [22.30528, 73.1884], [22.30525, 73.18892], [22.30473, 73.18895],
  [22.3044, 73.18904]
];
const tileUrl = import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

// Real Leaflet map inside the Superadmin Control Room preview
const saMapEl = $('#sa-preview-map');
if (saMapEl) {
  const sMap = L.map(saMapEl, {
    center: [22.3075, 73.181],
    zoom: 14,
    zoomControl: false,
    scrollWheelZoom: false
  });
  L.tileLayer(tileUrl, { maxZoom: 18, attribution: '&copy; OSM' }).addTo(sMap);
  const saRoute = L.polyline(ROUTE_PTS, { color: '#0757d6', weight: 4, opacity: 0.85, lineJoin: 'round' }).addTo(sMap);
  L.marker(ROUTE_PTS[ROUTE_PTS.length - 1], {
    icon: L.divIcon({ className: 'hm-hosp', html: 'H', iconSize: [24, 24], iconAnchor: [12, 12] })
  }).addTo(sMap);
  const fleet = [
    { label: 'AMB-01', pos: ROUTE_PTS[14], main: true },
    { label: 'AMB-02', pos: [22.3135, 73.1825], main: false },
    { label: 'AMB-03', pos: [22.3018, 73.1778], main: false }
  ];
  fleet.forEach(u => {
    L.marker(u.pos, {
      icon: L.divIcon({
        className: `sa-pin${u.main ? ' is-main' : ''}`,
        html: u.label,
        iconSize: [54, 22],
        iconAnchor: [27, 11]
      })
    }).addTo(sMap);
  });
  sMap.fitBounds(saRoute.getBounds().extend([22.3135, 73.1825]).extend([22.3018, 73.1778]), { padding: [24, 24] });
  setTimeout(() => sMap.invalidateSize(), 200);
}

// Real Leaflet map inside the Driver Cockpit POV preview
const drvMapEl = $('#drv-preview-map');
if (drvMapEl) {
  const dMap = L.map(drvMapEl, {
    center: [22.307, 73.181],
    zoom: 14,
    zoomControl: false,
    scrollWheelZoom: false
  });
  L.tileLayer(tileUrl, { maxZoom: 18, attribution: '&copy; OSM' }).addTo(dMap);
  const dRoute = L.polyline(ROUTE_PTS, { color: '#0757d6', weight: 5, opacity: 0.92, lineJoin: 'round' }).addTo(dMap);
  L.marker(ROUTE_PTS[ROUTE_PTS.length - 1], {
    icon: L.divIcon({ className: 'hm-hosp', html: 'H', iconSize: [26, 26], iconAnchor: [13, 13] })
  }).addTo(dMap);
  L.marker(ROUTE_PTS[18], {
    icon: L.divIcon({ className: 'hm-amb', html: '', iconSize: [20, 20], iconAnchor: [10, 10] })
  }).addTo(dMap);
  L.marker([22.3088, 73.1822], {
    icon: L.divIcon({ className: 'hm-hosp', html: '!', iconSize: [22, 22], iconAnchor: [11, 11] })
  }).addTo(dMap);
  dMap.fitBounds(dRoute.getBounds(), { padding: [28, 28] });
  setTimeout(() => {
    dMap.invalidateSize();
    dMap.fitBounds(dRoute.getBounds(), { padding: [28, 28] });
  }, 200);
}

if (calm) $$('svg').forEach(s => s.pauseAnimations?.());

// Active nav link on scroll
let queued = false;
function updateActiveSection() {
  queued = false;
  let current = 'home';
  $$('section[id]').forEach(s => { if (s.getBoundingClientRect().top < innerHeight / 2) current = s.id; });
  $$('.nav-more-inner a').forEach(a => a.classList.toggle('on', a.dataset.section === current));
}
addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(updateActiveSection); } }, { passive: true });
updateActiveSection();

// Clean path navigation (no # in URLs)
const PATH_TO_SECTION = { '/': 'home', '/features': 'features', '/driver': 'map', '/fleet': 'fleet', '/download': 'download', '/faq': 'faq' };
function scrollToSection(id, smooth = !calm) {
  const el = id === 'home' ? null : document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  else window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
}
$$('a[data-section]').forEach(a => {
  a.addEventListener('click', e => {
    e.preventDefault();
    const id = a.dataset.section;
    const href = a.getAttribute('href') || '/';
    if (location.pathname !== href || location.hash) {
      history.pushState(null, '', href);
    }
    scrollToSection(id);
  });
});
if (location.hash) {
  history.replaceState(null, '', location.pathname + location.search);
}
const initialSection = PATH_TO_SECTION[location.pathname];
if (initialSection && initialSection !== 'home') {
  requestAnimationFrame(() => scrollToSection(initialSection, false));
}
addEventListener('popstate', () => {
  scrollToSection(PATH_TO_SECTION[location.pathname] || 'home');
});

// Login / Register
const dialog = $('#auth'), form = $('#auth-form');
let mode = 'login';

function reset() {
  $$('.err, .msg', form).forEach(p => p.textContent = '');
  $$('input', form).forEach(i => i.removeAttribute('aria-invalid'));
  $$('.eye', form).forEach(b => { b.textContent = 'Show'; b.setAttribute('aria-pressed', 'false'); b.previousElementSibling.type = 'password'; });
}
function setMode(next) {
  mode = next; reset();
  const reg = mode === 'register';
  form.classList.toggle('register', reg);
  form.dataset.role = $('#role').value;
  $('#auth-title').textContent = reg ? 'Create your account' : 'Welcome back';
  $('.submit').textContent = reg ? 'Register & Launch GPS' : 'Login & Launch GPS';
  $('#password').autocomplete = reg ? 'new-password' : 'current-password';
  $$('.tabs button').forEach(b => { b.classList.toggle('on', b.dataset.mode === mode); b.setAttribute('aria-pressed', b.dataset.mode === mode); });
}
// Custom Role Dropdown
const roleDd = $('#role-dd'), roleBtn = $('#role-btn'), roleMenu = $('#role-menu'), roleInput = $('#role');
function setRole(val) {
  if (!roleInput || !roleMenu) return;
  roleInput.value = val;
  form.dataset.role = val;
  const opt = roleMenu.querySelector(`[data-val="${val}"]`) || roleMenu.firstElementChild;
  if (opt) {
    $('#role-btn-text').textContent = opt.dataset.label;
    const badge = $('#role-btn-badge');
    badge.textContent = opt.dataset.badge;
    badge.classList.toggle('is-sa', val === 'SUPER_ADMIN');
    $$('[role="option"]', roleMenu).forEach(li => li.setAttribute('aria-selected', li === opt ? 'true' : 'false'));
  }
}
function toggleRoleMenu(open) {
  if (!roleDd || !roleBtn || !roleMenu) return;
  const next = open ?? roleMenu.hidden;
  roleMenu.hidden = !next;
  roleDd.classList.toggle('open', next);
  roleBtn.setAttribute('aria-expanded', String(next));
}
roleBtn?.addEventListener('click', () => toggleRoleMenu());
roleMenu?.addEventListener('click', e => {
  const opt = e.target.closest('[role="option"]');
  if (!opt) return;
  setRole(opt.dataset.val);
  toggleRoleMenu(false);
});
document.addEventListener('click', e => {
  if (roleDd?.classList.contains('open') && !e.target.closest('#role-dd')) toggleRoleMenu(false);
});

function openAuth(next, email = '') {
  form.reset(); setRole('DRIVER'); setMode(next);
  $('#email').value = email;
  dialog.showModal();
  requestAnimationFrame(() => dialog.classList.add('show'));
}
function closeAuth() {
  dialog.classList.remove('show');
  setTimeout(() => dialog.close(), calm ? 0 : 300);
}
$$('[data-auth]').forEach(b => b.onclick = () => openAuth(b.dataset.auth));
$$('.tabs button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('.close').onclick = closeAuth;
dialog.addEventListener('cancel', e => { e.preventDefault(); closeAuth(); });
dialog.addEventListener('mousedown', e => {
  const r = dialog.getBoundingClientRect();
  if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) closeAuth();
});
$$('.eye').forEach(b => b.onclick = () => {
  const input = b.previousElementSibling, show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.textContent = show ? 'Hide' : 'Show';
  b.setAttribute('aria-pressed', show);
});
$$('input', form).forEach(input => input.addEventListener('focus', () => {
  if (innerWidth <= 900) setTimeout(() => input.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 150);
}));

const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const rules = {
  name: v => v.trim() ? '' : 'Enter your full name.',
  email: v => emailOk(v.trim()) ? '' : 'Enter a valid email address.',
  password: v => (mode === 'login' ? (v.length >= 1 ? '' : 'Enter your password.') : (v.length >= 8 ? '' : 'Use at least 8 characters.')),
  confirm: v => v && v === $('#password').value ? '' : 'Passwords do not match.',
  vehicleCallSign: v => v.trim() ? '' : 'Enter your vehicle number / plate.'
};
form.addEventListener('submit', async e => {
  e.preventDefault();
  let first;
  Object.entries(rules).forEach(([id, check]) => {
    const input = $('#' + id);
    if (!input) return;
    const skip = mode === 'login' && (id === 'name' || id === 'confirm' || id === 'vehicleCallSign');
    const error = skip ? '' : check(input.value);
    const errEl = $('#' + (id === 'vehicleCallSign' ? 'vehicle' : id) + '-e');
    if (errEl) errEl.textContent = error;
    input.setAttribute('aria-invalid', Boolean(error));
    if (error) first ??= input;
  });
  const msgEl = $('.msg');
  msgEl.classList.remove('bad');
  if (first) {
    msgEl.textContent = '';
    first.focus();
    return;
  }

  const submitBtn = $('.submit');
  submitBtn.disabled = true;
  msgEl.textContent = mode === 'login' ? 'Signing in…' : 'Creating account…';

  const role = mode === 'register' ? 'DRIVER' : $('#role').value;
  const email = $('#email').value.trim();
  const password = $('#password').value;
  const fullName = $('#name').value.trim();
  const vehicleCallSign = $('#vehicleCallSign')?.value.trim() || '';
  const vehicleType = $('#vehicleType')?.value || 'ambulance';

  try {
    const endpoint = mode === 'register' ? '/v1/auth/register' : '/v1/auth/login';
    const body = mode === 'register'
      ? {
          fullName,
          email,
          password,
          role,
          vehicleCallSign,
          vehicleType
        }
      : { email, password, role };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error?.message || 'Authentication failed.');
    }

    const session = payload.data;
    const isAdmin = session.user?.role === 'SUPER_ADMIN' || session.user?.role === 'ORGANIZATION_ADMIN';
    const prefix = isAdmin ? 'mediroute.admin' : 'mediroute.driver';
    localStorage.setItem(`${prefix}.token`, JSON.stringify(session.accessToken));
    localStorage.setItem(`${prefix}.user`, JSON.stringify(session.user));
    msgEl.textContent = 'Authenticated. Launching MediRoute…';
    const rect = submitBtn.getBoundingClientRect();
    burst(rect.left + rect.width / 2, rect.top + rect.height / 2);
    window.location.assign(isAdmin ? '/admin' : '/app');
  } catch (err) {
    msgEl.classList.add('bad');
    msgEl.textContent = err.message || 'Cannot reach server.';
  } finally {
    submitBtn.disabled = false;
  }
});

$('.quick').addEventListener('submit', e => {
  e.preventDefault();
  openAuth('register', $('input', e.target).value.trim());
});

// Web App access gate (requires login or registration)
const openWebAppBtn = $('#open-web-app');
if (openWebAppBtn) {
  openWebAppBtn.addEventListener('click', () => {
    if (localStorage.getItem('mediroute.token')) {
      window.location.assign('/app');
    } else {
      openAuth('login');
    }
  });
}

// Mobile App OS selector + Download & Install
const mobileOsDd = $('#mobile-os-dd');
const mobileOsBtn = $('#mobile-os-btn');
const mobileOsMenu = $('#mobile-os-menu');
const mobileOsInput = $('#mobile-os');
const mobileOsBadge = $('#mobile-os-badge');
const mobileOsText = $('#mobile-os-text');
const openMobileAppBtn = $('#open-mobile-app');
const mobileDlg = $('#mobile-dl');

if (mobileOsDd && mobileOsBtn && mobileOsMenu && openMobileAppBtn) {
  const setOs = (os, badge, label) => {
    mobileOsInput.value = os;
    mobileOsBadge.textContent = badge;
    mobileOsBadge.classList.toggle('is-sa', os === 'ios');
    mobileOsText.textContent = label;
    $$('li', mobileOsMenu).forEach(li => li.setAttribute('aria-selected', String(li.dataset.os === os)));
    if (os === 'android') {
      openMobileAppBtn.setAttribute('href', '/downloads/mediroute-android.apk');
      openMobileAppBtn.setAttribute('download', 'MediRoute-Android.apk');
      openMobileAppBtn.textContent = 'Download & Install (Android)';
    } else {
      openMobileAppBtn.setAttribute('href', '#ios-download');
      openMobileAppBtn.removeAttribute('download');
      openMobileAppBtn.textContent = 'Download & Install (iOS)';
    }
  };

  // Auto-detect iPhone/iPad visitors and pre-select iOS
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    setOs('ios', 'iO', 'iOS App (iPhone)');
  }

  const toggleOsMenu = (open) => {
    mobileOsDd.classList.toggle('open', open);
    mobileOsBtn.setAttribute('aria-expanded', String(open));
    mobileOsMenu.hidden = !open;
  };

  mobileOsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleOsMenu(mobileOsMenu.hidden);
  });

  $$('li', mobileOsMenu).forEach(li => {
    li.addEventListener('click', () => {
      setOs(li.dataset.os, li.dataset.badge, li.dataset.label);
      toggleOsMenu(false);
    });
  });

  document.addEventListener('click', (e) => {
    if (!mobileOsDd.contains(e.target)) toggleOsMenu(false);
  });

  const closeMobile = () => {
    mobileDlg?.classList.remove('show');
    setTimeout(() => mobileDlg?.close(), 220);
  };

  openMobileAppBtn.addEventListener('click', (e) => {
    if (mobileOsInput.value === 'ios' && mobileDlg) {
      e.preventDefault();
      mobileDlg.showModal();
      requestAnimationFrame(() => mobileDlg.classList.add('show'));
    }
  });

  $('.close', mobileDlg)?.addEventListener('click', closeMobile);
  mobileDlg?.addEventListener('click', (e) => {
    if (e.target === mobileDlg) closeMobile();
  });
  mobileDlg?.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeMobile();
  });
}
