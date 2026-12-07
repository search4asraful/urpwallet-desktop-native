export const CURRENCIES = [
  { code: 'BDT', symbol: '৳', label: 'BDT (৳)' },
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'INR', symbol: '₹', label: 'INR (₹)' },
  { code: 'CAD', symbol: 'CA$', label: 'CAD (CA$)' },
  { code: 'AUD', symbol: 'A$', label: 'AUD (A$)' },
  { code: 'JPY', symbol: '¥', label: 'JPY (¥)' },
];

export const ACCOUNT_TYPES = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank', label: 'Bank' },
  { value: 'mfs', label: 'Mobile Banking (MFS)' },
  { value: 'credit_card', label: 'Credit Card' },
  { value: 'savings', label: 'Savings' },
  { value: 'investment', label: 'Investment' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'loan', label: 'Loan' },
];

export const PAYMENT_TYPES = [
  { value: 'cash', label: 'Cash' },
  { value: 'debit_card', label: 'Debit Card' },
  { value: 'credit_card', label: 'Credit Card' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'mobile_payment', label: 'Mobile Payment' },
  { value: 'voucher', label: 'Voucher' },
];

export const SWATCH_COLORS = [
  '#10B981', '#3B82F6', '#06B6D4', '#8B5CF6',
  '#F59E0B', '#F43F5E', '#EC4899', '#64748B',
];

export function invoke(cmd, args = {}) {
  return window.__TAURI__.core.invoke(cmd, args);
}

export function listen(event, handler) {
  return window.__TAURI__.event.listen(event, handler);
}

export function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function currencySymbol(code) {
  const found = CURRENCIES.find((c) => c.code === code);
  return found ? found.symbol : (code || '৳');
}

const DEFAULT_USD_RATES = {
  USD: 1.0,
  EUR: 1.08,
  GBP: 1.3,
  CAD: 0.72,
  AUD: 0.66,
  JPY: 0.0066,
  BDT: 0.0083,
  INR: 0.012,
  CHF: 1.15,
  CNY: 0.14,
};

function rateToUsd(code, rates) {
  const c = (code || 'USD').toUpperCase();
  if (c === 'USD') return 1.0;
  const r = rates && Number(rates[c]);
  if (r && r > 0) return 1.0 / r;
  return DEFAULT_USD_RATES[c] || 1.0;
}

export function convertCurrency(amount, fromCurrency, toCurrency, rates = null) {
  const val = Number(amount) || 0;
  const from = (fromCurrency || 'BDT').toUpperCase();
  const to = (toCurrency || 'BDT').toUpperCase();
  if (from === to) return val;
  const inUsd = val * rateToUsd(from, rates);
  const converted = inUsd / rateToUsd(to, rates);
  return Math.round(converted * 100) / 100;
}

export function formatMoney(amount, currency = 'BDT', privacyMode = false) {
  if (privacyMode) return `${currencySymbol(currency)}••••••`;
  const val = Number(amount) || 0;
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: currency === 'JPY' ? 0 : 2,
    maximumFractionDigits: currency === 'JPY' ? 0 : 2,
  });
  const sign = val < 0 ? '-' : '';
  return `${sign}${currencySymbol(currency)}${formatted}`;
}

export function formatDate(isoDate, format = 'YYYY-MM-DD') {
  if (!isoDate) return '';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  if (format === 'DD/MM/YYYY') return `${d}/${m}/${y}`;
  if (format === 'MM/DD/YYYY') return `${m}/${d}/${y}`;
  return `${y}-${m}-${d}`;
}

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function nowTimeHm() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatTime12h(timeStr) {
  if (!timeStr) return '—';
  const m = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return String(timeStr);
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return String(timeStr);
  const period = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${h12}:${String(minutes).padStart(2, '0')} ${period}`;
}

/**
 * Evaluates simple arithmetic expressions like "120+45.5*2" without eval/Function (CSP-safe).
 */
export function evalArithmetic(expr) {
  const clean = String(expr || '').replace(/[^0-9+\-*/.() ]/g, '').trim();
  if (!clean) return NaN;
  if (/^[0-9]+(\.[0-9]+)?$/.test(clean)) return parseFloat(clean);

  // Tokenize numbers, operators, and parentheses
  const tokens = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === ' ') {
      i += 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dots = 0;
      while (i < clean.length && ((clean[i] >= '0' && clean[i] <= '9') || clean[i] === '.')) {
        if (clean[i] === '.') dots += 1;
        if (dots > 1) return NaN;
        numStr += clean[i];
        i += 1;
      }
      if (numStr === '.') return NaN;
      tokens.push({ type: 'num', value: parseFloat(numStr) });
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    return NaN;
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];

  function parseExpr() {
    let left = parseTerm();
    if (!Number.isFinite(left)) return NaN;
    while (peek() && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      if (!Number.isFinite(right)) return NaN;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    if (!Number.isFinite(left)) return NaN;
    while (peek() && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parseFactor();
      if (!Number.isFinite(right)) return NaN;
      if (op === '/') {
        if (right === 0) return NaN;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor() {
    const tok = peek();
    if (!tok) return NaN;
    if (tok.value === '+' || tok.value === '-') {
      consume();
      const val = parseFactor();
      return tok.value === '-' ? -val : val;
    }
    if (tok.value === '(') {
      consume();
      const val = parseExpr();
      if (!peek() || peek().value !== ')') return NaN;
      consume();
      return val;
    }
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    return NaN;
  }

  const res = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(res)) return NaN;
  return Math.round(res * 100) / 100;
}

export function toast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

export function renderPinBoxesHtml(id, autofocus = false) {
  return `<div id="${id}" class="pin-boxes">
    ${[0, 1, 2, 3]
      .map(
        (i) =>
          `<input type="password" inputmode="numeric" maxlength="1" class="pin-box" placeholder="•" autocomplete="off" ${autofocus && i === 0 ? 'autofocus' : ''} aria-label="PIN digit ${i + 1}" />`
      )
      .join('')}
  </div>`;
}

export function wirePinBoxes(containerEl, { onComplete = null, onChange = null, eyeBtn = null, eyeIcons = null } = {}) {
  const boxes = Array.from(containerEl.querySelectorAll('.pin-box'));
  const getValue = () => boxes.map((b) => b.value).join('');
  const focus = (idx = 0) => boxes[idx]?.focus();
  const clear = () => {
    boxes.forEach((b) => {
      b.value = '';
    });
    if (onChange) onChange('');
  };
  const setMasked = (masked) => {
    boxes.forEach((b) => {
      b.type = masked ? 'password' : 'text';
    });
    if (eyeBtn && eyeIcons) {
      const label = eyeBtn.dataset.label !== 'none' ? `<span>${masked ? 'Show PIN' : 'Hide PIN'}</span>` : '';
      eyeBtn.innerHTML = `${masked ? eyeIcons.eye : eyeIcons.eyeOff}${label}`;
      eyeBtn.title = masked ? 'Show PIN' : 'Hide PIN';
    }
  };

  boxes.forEach((box, idx) => {
    box.addEventListener('input', () => {
      const digit = box.value.replace(/\D/g, '').slice(-1);
      box.value = digit;
      const val = getValue();
      if (onChange) onChange(val);
      if (digit && idx < boxes.length - 1) {
        boxes[idx + 1].focus();
      } else if (digit && idx === boxes.length - 1 && val.length === boxes.length && onComplete) {
        onComplete(val);
      }
    });

    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace') {
        if (!box.value && idx > 0) {
          boxes[idx - 1].value = '';
          boxes[idx - 1].focus();
          if (onChange) onChange(getValue());
          e.preventDefault();
        }
      } else if (e.key === 'ArrowLeft' && idx > 0) {
        boxes[idx - 1].focus();
        e.preventDefault();
      } else if (e.key === 'ArrowRight' && idx < boxes.length - 1) {
        boxes[idx + 1].focus();
        e.preventDefault();
      } else if (e.key === 'Enter' && getValue().length === boxes.length && onComplete) {
        onComplete(getValue());
      }
    });

    box.addEventListener('paste', (e) => {
      e.preventDefault();
      const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, boxes.length);
      if (!pasted) return;
      boxes.forEach((b, i) => {
        b.value = pasted[i] || '';
      });
      const val = getValue();
      if (onChange) onChange(val);
      const nextIdx = Math.min(pasted.length, boxes.length - 1);
      boxes[nextIdx].focus();
      if (pasted.length === boxes.length && onComplete) {
        onComplete(val);
      }
    });

    box.addEventListener('focus', () => box.select());
  });

  if (eyeBtn) {
    eyeBtn.onclick = () => {
      const currentlyMasked = boxes[0]?.type === 'password';
      setMasked(!currentlyMasked);
      const firstEmpty = boxes.findIndex((b) => !b.value);
      focus(firstEmpty === -1 ? boxes.length - 1 : firstEmpty);
    };
  }

  return { getValue, clear, focus, setMasked };
}
