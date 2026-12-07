import { esc, formatMoney } from './utils.js';

export function renderSparkline(trends = []) {
  if (!trends || trends.length < 2) {
    return '<div class="muted" style="font-size:12px;">Not enough trend data</div>';
  }
  const vals = trends.map((t) => Number(t.net) || 0);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const w = 240;
  const h = 68;
  const padX = 8;
  const padY = 10;

  const coords = vals.map((v, i) => ({
    x: padX + (i / (vals.length - 1)) * (w - padX * 2),
    y: h - padY - ((v - min) / span) * (h - padY * 2),
    label: trends[i].month_name,
    val: v,
  }));

  const pts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPts = `${coords[0].x.toFixed(1)},${h} ${pts} ${coords[coords.length - 1].x.toFixed(1)},${h}`;
  const isPositive = vals[vals.length - 1] >= 0;
  const stroke = isPositive ? 'var(--primary)' : 'var(--danger)';
  const gradId = `sparkGrad_${isPositive ? 'pos' : 'neg'}`;

  return `
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="overflow:visible;">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.22" />
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0" />
        </linearGradient>
      </defs>
      <line x1="${padX}" y1="${padY}" x2="${w - padX}" y2="${padY}" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1" />
      <line x1="${padX}" y1="${h / 2}" x2="${w - padX}" y2="${h / 2}" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1" />
      <line x1="${padX}" y1="${h - padY}" x2="${w - padX}" y2="${h - padY}" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1" />
      <polygon points="${areaPts}" fill="url(#${gradId})" />
      <polyline fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
      ${coords
        .map(
          (c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.2" fill="var(--bg-surface)" stroke="${stroke}" stroke-width="2"><title>${esc(c.label)}: ${c.val}</title></circle>`
        )
        .join('')}
    </svg>
  `;
}

export function renderGaugeRing(pct, color = 'var(--primary)', size = 62) {
  const r = 24;
  const cx = size / 2;
  const cy = size / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const dash = (clamped / 100) * circ;

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0;">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--border-strong)" stroke-width="6" />
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="6"
        stroke-linecap="round"
        stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})" />
      <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="currentColor" font-size="11.5" font-weight="700" class="tnum">${Math.round(clamped)}%</text>
    </svg>
  `;
}

export function renderDonutChart(categories = [], totalExpense = 0, currency = 'BDT', privacy = false) {
  const size = 176;
  const cx = 88;
  const cy = 88;
  const r = 64;
  const circ = 2 * Math.PI * r;

  if (!categories.length || totalExpense <= 0) {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0;">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="20"/>
        <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="currentColor" font-size="12" font-weight="600" opacity="0.75">No Spend</text>
      </svg>
    `;
  }

  let offset = 0;
  const slices = categories.slice(0, 8).map((c) => {
    const frac = Math.max(0, c.total / totalExpense);
    const dash = Math.max(0, frac * circ - 2);
    const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${esc(c.category_color || '#10B981')}" stroke-width="20" stroke-dasharray="${dash.toFixed(2)} ${(circ - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(c.category_name)}: ${c.percentage}%</title></circle>`;
    offset += frac * circ;
    return el;
  });

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0;">
      ${slices.join('')}
      <text x="${cx}" y="${cy - 6}" text-anchor="middle" fill="currentColor" font-size="10" font-weight="600" letter-spacing="0.06em" opacity="0.65">TOTAL SPENT</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="currentColor" font-size="14" font-weight="700" class="tnum">${esc(formatMoney(totalExpense, currency, privacy))}</text>
    </svg>
  `;
}

export function renderDualBarChart(items = [], labelKey = 'label', currency = 'BDT', privacy = false) {
  if (!items.length) {
    return '<div class="empty-state">No data for this period</div>';
  }
  return `
    <div>
      <div style="display:flex;justify-content:flex-end;gap:14px;font-size:11px;color:var(--text-secondary);margin-bottom:8px;">
        <span style="display:flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;border-radius:3px;background:var(--primary);"></span>Income</span>
        <span style="display:flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;border-radius:3px;background:var(--danger);"></span>Expense</span>
      </div>
      <div style="position:relative;display:flex;align-items:flex-end;gap:12px;height:150px;padding-top:12px;border-bottom:1px solid var(--border);background-image:linear-gradient(to bottom, var(--border) 1px, transparent 1px);background-size:100% 38px;">
        ${items
          .map((item) => {
            const incPct = Math.round((item.income_ratio || 0) * 100);
            const expPct = Math.round((item.expense_ratio || 0) * 100);
            const tip = `${item[labelKey]} — In: ${formatMoney(item.income, currency, privacy)} | Out: ${formatMoney(item.expense, currency, privacy)}`;
            return `
              <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;" title="${esc(tip)}">
                <div style="flex:1;width:100%;display:flex;align-items:flex-end;justify-content:center;gap:4px;">
                  <div style="width:13px;height:${Math.max(incPct, 4)}%;background:linear-gradient(180deg, var(--primary) 0%, rgba(16,185,129,0.5) 100%);border-radius:6px 6px 2px 2px;opacity:${item.income > 0 ? 1 : 0.18};transition:height 0.3s ease;"></div>
                  <div style="width:13px;height:${Math.max(expPct, 4)}%;background:linear-gradient(180deg, var(--danger) 0%, rgba(244,63,94,0.5) 100%);border-radius:6px 6px 2px 2px;opacity:${item.expense > 0 ? 1 : 0.18};transition:height 0.3s ease;"></div>
                </div>
                <div style="font-size:11px;font-weight:500;color:var(--text-secondary);white-space:nowrap;padding-bottom:6px;">${esc(item[labelKey])}</div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderSmoothBalanceChart(trends = [], currency = 'BDT', privacy = false) {
  if (!trends || trends.length < 2) {
    return '<div class="empty-state">Not enough trend data yet</div>';
  }
  const vals = trends.map((t) => Number(t.net) || 0);
  const minVal = Math.min(0, ...vals);
  const maxVal = Math.max(...vals, 1);
  const span = maxVal - minVal || 1;

  const w = 620;
  const h = 210;
  const padL = 54;
  const padR = 18;
  const padT = 22;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const pts = vals.map((v, i) => ({
    x: padL + (i / (vals.length - 1)) * plotW,
    y: padT + plotH - ((v - minVal) / span) * plotH,
    label: trends[i].month_name,
    val: v,
  }));

  // Smooth Catmull-Rom / cubic Bezier path
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  const areaD = `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  // 4 horizontal gridlines with Y-axis labels
  const gridLines = [0, 0.33, 0.66, 1].map((t) => {
    const y = padT + plotH - t * plotH;
    const v = minVal + t * span;
    const shortVal = Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${Math.round(v)}`;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="10.5" class="tnum">${privacy ? '••' : esc(shortVal)}</text>
    `;
  });

  const last = pts[pts.length - 1];
  const lastFormatted = formatMoney(last.val, currency, privacy);

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;overflow:visible;">
      <defs>
        <linearGradient id="smoothAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.26" />
          <stop offset="100%" stop-color="var(--primary)" stop-opacity="0.0" />
        </linearGradient>
      </defs>
      ${gridLines.join('')}
      <path d="${areaD}" fill="url(#smoothAreaGrad)" />
      <path d="${d}" fill="none" stroke="var(--primary)" stroke-width="2.75" stroke-linecap="round" />
      <line x1="${last.x.toFixed(1)}" y1="${padT}" x2="${last.x.toFixed(1)}" y2="${padT + plotH}" stroke="var(--border-strong)" stroke-dasharray="3 3" />
      ${pts
        .map(
          (p) => `<text x="${p.x.toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="var(--text-muted)" font-size="11">${esc(p.label)}</text>`
        )
        .join('')}
      ${pts
        .slice(0, -1)
        .map(
          (p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="var(--bg-surface)" stroke="var(--primary)" stroke-width="2" opacity="0.85"><title>${esc(p.label)}: ${esc(formatMoney(p.val, currency, privacy))}</title></circle>`
        )
        .join('')}
      <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="5.5" fill="var(--bg-surface)" stroke="var(--primary)" stroke-width="2.5"><title>${esc(last.label)}: ${esc(lastFormatted)}</title></circle>
      <g transform="translate(${Math.min(last.x - 45, w - 118)}, ${Math.max(last.y - 36, 4)})">
        <rect width="108" height="24" rx="8" fill="var(--bg-elevated)" stroke="var(--border-strong)" />
        <text x="54" y="16" text-anchor="middle" fill="var(--text-primary)" font-size="11" font-weight="700" class="tnum">${esc(lastFormatted)}</text>
      </g>
    </svg>
  `;
}

export function renderSemiArcGauge(pct, mainLabel, subLabel, accentColor = 'var(--primary)') {
  const w = 240;
  const h = 132;
  const cx = 120;
  const cy = 114;
  const r = 86;
  const halfCirc = Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const fillLen = (clamped / 100) * halfCirc;

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:240px;display:block;margin:0 auto;">
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="var(--border-strong)" stroke-width="14" stroke-linecap="round" />
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="${accentColor}" stroke-width="14" stroke-linecap="round"
        stroke-dasharray="${fillLen.toFixed(1)} ${halfCirc.toFixed(1)}" />
      <text x="${cx}" y="${cy - 28}" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="600">${esc(subLabel)}</text>
      <text x="${cx}" y="${cy - 6}" text-anchor="middle" fill="${accentColor}" font-size="18" font-weight="700" class="tnum">${esc(mainLabel)}</text>
    </svg>
  `;
}
