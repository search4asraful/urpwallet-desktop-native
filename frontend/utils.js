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
