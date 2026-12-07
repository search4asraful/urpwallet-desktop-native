import { closeActivePopover, enhanceAllControls } from './controls.js';
import { icon } from './icons.js';
import { openGDriveModal, openTransactionModal } from './modals.js';
import { invoke, listen, toast, wirePinBoxes } from './utils.js';
import {
  renderAccounts,
  renderCategories,
  renderDashboard,
  renderPlan,
  renderReports,
  renderSettings,
  renderShopping,
  renderTags,
  renderTransactions,
} from './views.js';

const NAV_ITEMS = [
  { section: 'Core' },
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'transactions', label: 'Ledger', icon: 'transactions' },
  { id: 'plan', label: 'Plan Hub', icon: 'plan' },
  { id: 'accounts', label: 'Accounts & Vaults', icon: 'accounts' },
  { id: 'reports', label: 'Reports', icon: 'reports' },
  { section: 'Tools' },
  { id: 'shopping', label: 'Shopping List', icon: 'shopping' },
  { id: 'categories', label: 'Categories', icon: 'categories' },
  { id: 'tags', label: 'Tags', icon: 'tags' },
  { section: 'System' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

const now = new Date();
const ctx = {
  route: 'dashboard',
  planTab: 'budgets',
  catTab: 'expense',
  shoppingFilter: 'all',
  txFilter: { limit: 50, page: 0 },
  reportState: { year: now.getFullYear(), month: now.getMonth() + 1, account_id: '' },
  state: null,
  locked: false,
  pinAttempts: 0,
  pinLockUntil: 0,
  lastActivity: Date.now(),

  navigate(route, opts = {}) {
    ctx.route = route;
    if (opts.planTab) ctx.planTab = opts.planTab;
    renderSidebar();
    ctx.rerender();
  },

  async refresh() {
    const snap = await invoke('get_app_snapshot');
    ctx.state = snap;
    ctx.state.privacyMode = snap.settings.privacy_mode === 'true';
    applyGlobalUiState();
    renderSidebar();
    await ctx.rerender();
  },

  async rerender() {
    if (!ctx.state) return;
    const root = document.getElementById('view-root');
    const titleEl = document.getElementById('page-title');
    const subEl = document.getElementById('page-subtitle');

    const titles = {
      dashboard: ['Dashboard', 'Overview & Daily Safe-to-Spend'],
      transactions: ['Ledger', 'All recorded transactions'],
      plan: ['Plan Hub', 'Budgets, Recurring Bills, Goals & Debts'],
      accounts: ['Accounts & Vaults', 'Multi-currency balances'],
      reports: ['Reports & Analytics', 'Cash flow & spending breakdown'],
      shopping: ['Shopping List', 'Planned purchases'],
      categories: ['Categories', 'Income & expense classification'],
      tags: ['Tags', 'Cross-cutting labels'],
      settings: ['Settings', 'Preferences, Security, Cron & Cloud'],
    };

    const [t, sub] = titles[ctx.route] || ['urpwallet', ''];
    titleEl.textContent = t;
    subEl.textContent = sub;

    if (ctx.route === 'dashboard') renderDashboard(root, ctx.state, ctx);
    else if (ctx.route === 'transactions') await renderTransactions(root, ctx.state, ctx);
    else if (ctx.route === 'plan') renderPlan(root, ctx.state, ctx);
    else if (ctx.route === 'accounts') renderAccounts(root, ctx.state, ctx);
    else if (ctx.route === 'reports') await renderReports(root, ctx.state, ctx);
    else if (ctx.route === 'shopping') renderShopping(root, ctx.state, ctx);
    else if (ctx.route === 'categories') renderCategories(root, ctx.state, ctx);
    else if (ctx.route === 'tags') renderTags(root, ctx.state, ctx);
    else if (ctx.route === 'settings') renderSettings(root, ctx.state, ctx);

    closeActivePopover();
    enhanceAllControls(root);
  },
};

function applyGlobalUiState() {
  const s = ctx.state.settings;
  const theme = s.theme || 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  document.body.classList.toggle('privacy-mode', ctx.state.privacyMode);

  const privBtn = document.getElementById('btn-privacy-toggle');
  privBtn.innerHTML = ctx.state.privacyMode ? icon('eyeOff') : icon('eye');

  const pinEnabled = s.pin_enabled === 'true';
  const lockBtn = document.getElementById('btn-lock-app');
  lockBtn.innerHTML = icon('lock');
  lockBtn.classList.toggle('hidden', !pinEnabled);

  document.getElementById('app-version-label').textContent = `v${ctx.state.app_version}`;
  updateGDrivePill();
}

async function updateGDrivePill() {
  try {
    const gd = await invoke('get_gdrive_state');
    const dot = document.getElementById('gdrive-status-dot');
    const label = document.getElementById('gdrive-status-label');
    dot.classList.toggle('online', gd.connected);
    label.textContent = gd.connected ? 'Drive Synced' : 'Cloud Sync';
  } catch {}
}

const SIDEBAR_COLLAPSED_KEY = 'urpwallet_sidebar_collapsed';

function isSidebarCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function applySidebarState(collapsed) {
  const sidebar = document.getElementById('sidebar');
  const toggleBtn = document.getElementById('btn-sidebar-toggle');
  if (sidebar) sidebar.classList.toggle('collapsed', collapsed);
  if (toggleBtn) {
    toggleBtn.innerHTML = collapsed ? icon('panelLeftOpen') : icon('panelLeftClose');
    toggleBtn.title = collapsed ? 'Expand Sidebar (Ctrl+B)' : 'Collapse Sidebar (Ctrl+B)';
  }
}

function toggleSidebar() {
  const next = !isSidebarCollapsed();
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? 'true' : 'false');
  } catch {}
  applySidebarState(next);
}

function renderSidebar() {
  const nav = document.getElementById('sidebar-nav');
  nav.innerHTML = NAV_ITEMS.map((item) => {
    if (item.section) {
      return `<div class="nav-section-label">${item.section}</div>`;
    }
    const active = ctx.route === item.id ? 'active' : '';
    let badge = '';
    if (item.id === 'shopping' && ctx.state) {
      const todo = ctx.state.shopping_list.filter((i) => !i.is_checked).length;
      if (todo > 0) badge = `<span class="nav-badge">${todo}</span>`;
    }
    return `
      <button class="nav-item ${active}" data-route="${item.id}" title="${item.label}">
        ${icon(item.icon)}
        <span>${item.label}</span>
        ${badge}
      </button>
    `;
  }).join('');

  nav.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => ctx.navigate(btn.dataset.route);
  });
}

let unlockPinBoxes = null;

function lockApp() {
  if (ctx.state?.settings?.pin_enabled !== 'true') return;
  ctx.locked = true;
  document.body.classList.add('app-locked');
  if (unlockPinBoxes) {
    unlockPinBoxes.clear();
    unlockPinBoxes.setMasked(true);
  }
  document.getElementById('pin-unlock-boxes')?.classList.remove('error');
  const submitBtn = document.getElementById('pin-submit-btn');
  if (submitBtn) submitBtn.disabled = true;
  document.getElementById('pin-error').classList.add('hidden');
  document.getElementById('pin-overlay').classList.remove('hidden');
  unlockPinBoxes?.focus(0);
}

async function submitPin() {
  const nowMs = Date.now();
  const errEl = document.getElementById('pin-error');
  if (nowMs < ctx.pinLockUntil) {
    const secs = Math.ceil((ctx.pinLockUntil - nowMs) / 1000);
    errEl.textContent = `Too many attempts. Try again in ${secs}s.`;
    errEl.classList.remove('hidden');
    return;
  }

  const pin = unlockPinBoxes ? unlockPinBoxes.getValue() : '';
  if (pin.length < 4) return;

  try {
    const ok = await invoke('verify_master_pin', { pin });
    if (ok) {
      ctx.locked = false;
      ctx.pinAttempts = 0;
      document.body.classList.remove('app-locked');
      document.getElementById('pin-overlay').classList.add('hidden');
      ctx.lastActivity = Date.now();
    } else {
      ctx.pinAttempts += 1;
      if (ctx.pinAttempts >= 5) {
        ctx.pinLockUntil = Date.now() + 30_000;
        ctx.pinAttempts = 0;
        errEl.textContent = '5 failed attempts. Locked for 30 seconds.';
      } else {
        errEl.textContent = `Incorrect PIN (${ctx.pinAttempts}/5)`;
      }
      errEl.classList.remove('hidden');
      document.getElementById('pin-unlock-boxes')?.classList.add('error');
      unlockPinBoxes?.clear();
      unlockPinBoxes?.focus(0);
    }
  } catch (e) {
    errEl.textContent = String(e);
    errEl.classList.remove('hidden');
  }
}

async function init() {
  // Restore persisted sidebar collapse state immediately before first render
  applySidebarState(isSidebarCollapsed());
  const sidebarToggleBtn = document.getElementById('btn-sidebar-toggle');
  if (sidebarToggleBtn) sidebarToggleBtn.onclick = toggleSidebar;
  document.addEventListener(
    'keydown',
    (e) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      // Block all DevTools / Inspect / View Source shortcuts unconditionally
      if (
        e.key === 'F12' ||
        (mod && e.shiftKey && (key === 'i' || key === 'j' || key === 'c' || key === 'k')) ||
        (e.metaKey && e.altKey && (key === 'i' || key === 'j' || key === 'c' || key === 'u')) ||
        (mod && !e.shiftKey && !e.altKey && key === 'u')
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) {
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && key === 'b') {
        e.preventDefault();
        toggleSidebar();
        return;
      }

      const isLocked = !document.getElementById('pin-overlay')?.classList.contains('hidden');
      const hasOpenModal = !document.getElementById('modal-backdrop')?.classList.contains('hidden');
      if (isLocked || hasOpenModal || !ctx.state) return;

      if (mod && !e.shiftKey && !e.altKey && key === 'n') {
        e.preventDefault();
        openTransactionModal(ctx.state, ctx.refresh, 'expense');
      } else if (e.altKey && e.shiftKey && !mod && key === 'e') {
        e.preventDefault();
        openTransactionModal(ctx.state, ctx.refresh, 'expense');
      } else if (e.altKey && e.shiftKey && !mod && key === 'i') {
        e.preventDefault();
        openTransactionModal(ctx.state, ctx.refresh, 'income');
      } else if (e.altKey && e.shiftKey && !mod && key === 't') {
        e.preventDefault();
        openTransactionModal(ctx.state, ctx.refresh, 'transfer');
      }
    },
    true
  );

  // Native desktop behavior: disable browser context menu and accidental drag (except dashboard widgets)
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => {
    if (!e.target.closest('.dash-widget')) e.preventDefault();
  });

  // Wire topbar buttons
  document.getElementById('btn-quick-expense').onclick = () =>
    ctx.state && openTransactionModal(ctx.state, ctx.refresh, 'expense');
  document.getElementById('btn-quick-income').onclick = () =>
    ctx.state && openTransactionModal(ctx.state, ctx.refresh, 'income');
  document.getElementById('btn-quick-transfer').onclick = () =>
    ctx.state && openTransactionModal(ctx.state, ctx.refresh, 'transfer');
  document.getElementById('btn-gdrive-quick').onclick = () =>
    openGDriveModal(ctx.refresh);

  document.getElementById('btn-privacy-toggle').onclick = async () => {
    if (!ctx.state) return;
    ctx.state.privacyMode = !ctx.state.privacyMode;
    await invoke('set_setting', {
      key: 'privacy_mode',
      value: ctx.state.privacyMode ? 'true' : 'false',
    });
    applyGlobalUiState();
    await ctx.rerender();
  };

  document.getElementById('btn-lock-app').onclick = lockApp;
  document.getElementById('pin-submit-btn').onclick = submitPin;
  const pinBoxesEl = document.getElementById('pin-unlock-boxes');
  const pinEyeBtn = document.getElementById('pin-eye-btn');
  if (pinEyeBtn) pinEyeBtn.innerHTML = `${icon('eye')}<span>Show PIN</span>`;
  if (pinBoxesEl) {
    const submitBtn = document.getElementById('pin-submit-btn');
    const errEl = document.getElementById('pin-error');
    unlockPinBoxes = wirePinBoxes(pinBoxesEl, {
      onChange: (val) => {
        if (submitBtn) submitBtn.disabled = val.length < 4;
        if (val.length > 0) {
          pinBoxesEl.classList.remove('error');
          errEl?.classList.add('hidden');
        }
      },
      eyeBtn: pinEyeBtn,
      eyeIcons: { eye: icon('eye'), eyeOff: icon('eyeOff') },
    });
    pinBoxesEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && unlockPinBoxes.getValue().length === 4) {
        submitPin();
      }
    });
  }

  // Activity tracking for auto-lock
  ['mousemove', 'keydown', 'mousedown'].forEach((ev) => {
    window.addEventListener(ev, () => { ctx.lastActivity = Date.now(); }, { passive: true });
  });

  setInterval(() => {
    if (ctx.locked || ctx.state?.settings?.pin_enabled !== 'true') return;
    const timeout = ctx.state.settings.auto_lock_timeout || 'never';
    const msMap = { '1m': 60_000, '3m': 180_000, '5m': 300_000 };
    if (msMap[timeout] && Date.now() - ctx.lastActivity >= msMap[timeout]) {
      lockApp();
    }
  }, 5000);

  // Tauri backend events
  await listen('data-updated', () => ctx.refresh());
  await listen('rates-updated', () => ctx.refresh());
  await listen('gdrive-updated', () => {
    updateGDrivePill();
    if (ctx.route === 'settings') ctx.refresh();
  });
  await listen('gdrive-oauth-error', (e) => toast(`Google Drive OAuth error: ${e.payload}`, 'error'));
  await listen('lock-app', () => lockApp());
  await listen('window-hidden', () => {
    if (ctx.state?.settings?.auto_lock_timeout === 'instant') {
      lockApp();
    }
  });

  await ctx.refresh();
  if (ctx.state?.settings?.pin_enabled === 'true') {
    lockApp();
  }
}

init().catch((err) => {
  console.error(err);
  toast(`Failed to initialize: ${err}`, 'error');
});
