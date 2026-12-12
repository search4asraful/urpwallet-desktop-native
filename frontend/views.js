import { renderDonutChart, renderDualBarChart, renderGaugeRing, renderSemiArcGauge, renderSmoothBalanceChart, renderSparkline } from './charts.js';
import { icon } from './icons.js';
import {
  openAccountModal,
  openBillModal,
  openBudgetModal,
  openCategoryModal,
  openConfirmModal,
  openDebtModal,
  openFundGoalModal,
  openGDriveModal,
  openGoalModal,
  openPinSetupModal,
  openRepayDebtModal,
  openTagModal,
  openTransactionModal,
} from './modals.js';
import {
  ACCOUNT_TYPES,
  CURRENCIES,
  convertCurrency,
  esc,
  formatDate,
  formatMoney,
  formatTime12h,
  invoke,
  toast,
  todayIso,
} from './utils.js';

function debtTxBadgeHtml(item) {
  const tx = item?.transaction;
  if (!tx?.debt_id) return '';
  const isLoan = item.debt_type === 'loan_owed_to_me';
  const isDebt = item.debt_type === 'debt_i_owe';
  const isRepayment = tx.debt_role === 'repayment';
  const baseLabel = isLoan ? 'Loan' : isDebt ? 'Debt' : 'Debt / Loan';
  const label = isRepayment ? `${baseLabel} Repayment` : baseLabel;
  const cls = isLoan ? 'badge-purple' : isDebt ? 'badge-warning' : 'badge-purple';
  const titleText = item.debt_person_name
    ? `Linked to ${baseLabel}: ${item.debt_person_name}`
    : `Linked to ${baseLabel}`;
  return `<span class="badge ${cls}" title="${esc(titleText)}">${esc(label)}</span>`;
}

function txRowHtml(item, state, selectable = false, selectedSet = null) {
  const tx = item.transaction;
  const privacy = state.privacyMode;
  const dateFmt = state.settings.date_format || 'YYYY-MM-DD';
  const isExp = tx.tx_type === 'expense';
  const isInc = tx.tx_type === 'income';
  const sign = isExp ? '-' : isInc ? '+' : '⇄ ';
  const color = isExp ? 'var(--danger)' : isInc ? 'var(--primary)' : 'var(--info)';
  const title = tx.payee || item.category_name || (tx.tx_type === 'transfer' ? (tx.to_account_id ? 'Account Transfer' : 'External Transfer') : 'Transaction');
  const subParts = [
    formatDate(tx.date, dateFmt),
    tx.time || '',
    item.account_name || '',
    tx.tx_type === 'transfer' ? `→ ${item.to_account_name || 'External'}` : '',
    item.category_name || '',
  ].filter(Boolean);

  const txIconName = isExp ? 'arrowUpRight' : isInc ? 'arrowDownLeft' : 'arrowLeftRight';
  const iconBg = item.category_color || (isExp ? '#F43F5E' : isInc ? '#10B981' : '#38BDF8');

  return `
    <div class="list-row clickable tx-row" data-id="${esc(tx.id)}">
      <div class="row-left">
        ${
          selectable
            ? `<input type="checkbox" class="tx-select-cb" data-id="${esc(tx.id)}" ${selectedSet?.has(tx.id) ? 'checked' : ''} style="width:16px;height:16px;cursor:pointer;accent-color:var(--primary);" />`
            : ''
        }
        <div class="row-icon" style="background:${esc(iconBg)}1f;color:${esc(iconBg)};">
          ${icon(txIconName)}
        </div>
        <div style="min-width:0;">
          <div class="row-title">${esc(title)}</div>
          <div class="row-sub">
            ${esc(subParts.join(' • '))}
            ${tx.debt_id ? `<span style="margin-left:6px;display:inline-flex;vertical-align:middle;">${debtTxBadgeHtml(item)}</span>` : ''}
            ${tx.warranty_in_month > 0 ? `<span class="badge badge-info" style="margin-left:6px;">${tx.warranty_in_month}m warranty</span>` : ''}
            ${(item.tags || []).map((t) => `<span class="tag-chip" style="margin-left:4px;"><span class="tag-dot" style="background:${esc(t.color)}"></span>${esc(t.name)}</span>`).join('')}
          </div>
        </div>
      </div>
      <div class="row-right">
        <div class="tnum maskable" style="font-weight:700;color:${color};">
          ${sign}${esc(formatMoney(tx.amount, tx.currency, privacy))}
        </div>
      </div>
    </div>
  `;
}

function confirmBillPayment(item, isOverdue, state, ctx) {
  if (!item) return;
  const b = item.bill;
  const amtStr = formatMoney(b.amount, b.currency, state.privacyMode);
  const accName = item.account_name ? ` from ${item.account_name}` : '';
  openConfirmModal({
    title: isOverdue ? 'Settle Overdue Bill' : 'Confirm Bill Payment',
    message: isOverdue
      ? `Settle all overdue occurrences of "${b.name}" (${amtStr}${accName}) and record the transaction(s)?`
      : `Pay "${b.name}" (${amtStr}${accName}) and record the transaction?`,
    confirmLabel: isOverdue ? 'Settle Now' : 'Pay Now',
    danger: false,
    onConfirm: async () => {
      if (isOverdue) {
        const count = await invoke('settle_overdue_bill', { id: b.id });
        toast(`Settled ${count} overdue occurrence(s)`, 'success');
      } else {
        await invoke('execute_bill_payment', { id: b.id });
        toast('Bill payment recorded', 'success');
      }
      await ctx.refresh();
    },
  });
}

// ============================================================================
// 1. DASHBOARD
// ============================================================================
export function renderDashboard(root, state, ctx) {
  const baseCurr = state.settings.base_currency || 'BDT';
  const privacy = state.privacyMode;
  const d = state.dashboard;
  const activeAccounts = state.accounts.filter((a) => !a.is_archived);
  const activeBills = state.bills.filter((b) => b.bill.is_active);
  const today = todayIso();

  if (activeAccounts.length === 0 && d.recent_transactions.length === 0) {
    root.innerHTML = `
      <div class="card-hero dash-empty-hero">
        <div class="dash-empty-orb"></div>
        <h2 style="margin-bottom:8px;">Welcome to urpwallet</h2>
        <p class="muted" style="margin-bottom:22px;">Your local-first personal finance ledger is ready. Create an account or load sample demo data to explore.</p>
        <div style="display:flex;gap:10px;justify-content:center;">
          <button id="dash-add-acc" class="btn btn-primary">+ Create First Account</button>
          <button id="dash-load-demo" class="btn btn-ghost">Load Demo Data</button>
        </div>
      </div>
    `;
    document.getElementById('dash-add-acc').onclick = () => openAccountModal(state, ctx.refresh);
    document.getElementById('dash-load-demo').onclick = async () => {
      await invoke('reset_and_seed_demo');
      toast('Demo data loaded', 'success');
      await ctx.refresh();
    };
    return;
  }

  const dateFmt = state.settings.date_format || 'YYYY-MM-DD';
  const topAccounts = activeAccounts.slice(0, 4);
  const stsPct = d.safe_to_spend.total_budgeted > 0
    ? Math.max(0, Math.min(100, (d.safe_to_spend.total_remaining / d.safe_to_spend.total_budgeted) * 100))
    : 100;
  const stsColor = d.safe_to_spend.is_over_budget
    ? 'var(--danger)'
    : stsPct < 25
      ? 'var(--warning)'
      : 'var(--primary)';

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const monthLabel = new Date().toLocaleString(undefined, { month: 'long', year: 'numeric' });
  const netFlow = (d.cash_flow.income || 0) - (d.cash_flow.expense || 0);

  const DASH_LAYOUT_KEY = 'urpwallet_dashboard_layout_v2';
  const DASH_CHART_TAB_KEY = 'urpwallet_dashboard_chart_tab';
  let chartTab = 'net';
  try {
    const savedTab = localStorage.getItem(DASH_CHART_TAB_KEY);
    if (savedTab === 'net' || savedTab === 'monthly' || savedTab === 'weekly') chartTab = savedTab;
  } catch {}

  const DEFAULT_LAYOUT = [
    { id: 'wealth-hero', span: 12 },
    { id: 'balance-chart', span: 8 },
    { id: 'safe-to-spend', span: 4 },
    { id: 'accounts-strip', span: 6 },
    { id: 'top-spending', span: 6 },
    { id: 'upcoming-bills', span: 6 },
    { id: 'budget-pacing', span: 6 },
    { id: 'recent-txs', span: 12 },
  ];
  const SPAN_STEPS = [4, 6, 8, 12];
  const SPAN_LABELS = { 4: '1/3', 6: '1/2', 8: '2/3', 12: 'Full' };

  const loadLayout = () => {
    try {
      const raw = localStorage.getItem(DASH_LAYOUT_KEY);
      if (!raw) return DEFAULT_LAYOUT.map((x) => ({ ...x }));
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return DEFAULT_LAYOUT.map((x) => ({ ...x }));
      const validIds = new Set(DEFAULT_LAYOUT.map((x) => x.id));
      const seen = new Set();
      const merged = [];
      for (const item of parsed) {
        if (item && validIds.has(item.id) && !seen.has(item.id)) {
          seen.add(item.id);
          const span = SPAN_STEPS.includes(item.span) ? item.span : 6;
          merged.push({ id: item.id, span });
        }
      }
      for (const def of DEFAULT_LAYOUT) {
        if (!seen.has(def.id)) merged.push({ ...def });
      }
      return merged;
    } catch {
      return DEFAULT_LAYOUT.map((x) => ({ ...x }));
    }
  };

  const saveLayout = (layout) => {
    try {
      localStorage.setItem(DASH_LAYOUT_KEY, JSON.stringify(layout));
    } catch {}
  };

  const layout = loadLayout();
  const isCustomLayout = JSON.stringify(layout) !== JSON.stringify(DEFAULT_LAYOUT);
  const spanMap = new Map(layout.map((w) => [w.id, w.span]));

  const widgetControls = (id, corner = false) => {
    const span = spanMap.get(id) || 6;
    return `
      <div class="dash-widget-controls ${corner ? 'is-corner' : ''}">
        <button type="button" class="dash-widget-btn dash-widget-resize" data-id="${id}" title="Resize (${SPAN_LABELS[span] || span}) — click to cycle">
          ${icon('resize')}
        </button>
        <button type="button" class="dash-widget-btn dash-widget-drag" data-id="${id}" title="Drag to reorder">
          ${icon('grip')}
        </button>
      </div>
    `;
  };

  const renderChartBody = (tab) => {
    if (tab === 'monthly') return renderDualBarChart(d.monthly_trends, 'month_name', baseCurr, privacy);
    if (tab === 'weekly') return renderDualBarChart(d.weekly_flow, 'label', baseCurr, privacy);
    return renderSmoothBalanceChart(d.monthly_trends, baseCurr, privacy);
  };

  const topCategories = (d.category_breakdown || []).slice(0, 4);
  const totalCatSpend = (d.category_breakdown || []).reduce((acc, c) => acc + (c.total || 0), 0);

  const widgetContent = {
    'wealth-hero': `
      <div class="dash-hero-card dash-card-fill">
        <div class="dash-hero-glow"></div>
        ${widgetControls('wealth-hero', true)}
        <div class="dash-hero-top">
          <div>
            <div class="dash-hero-eyebrow">
              <span>${greeting}</span>
              <span class="dash-dot-sep"></span>
              <span>${esc(monthLabel)}</span>
            </div>
            <div class="dash-hero-balance-row" id="qa-accounts" title="View all accounts">
              <div class="dash-hero-value tnum maskable">${esc(formatMoney(d.net_worth.net_worth, baseCurr, privacy))}</div>
              <span class="badge ${d.cash_flow.savings_rate >= 0 ? 'badge-primary' : 'badge-danger'}">
                ${d.cash_flow.savings_rate}% savings rate
              </span>
            </div>
            <div class="dash-hero-sub">
              <span>Net Worth</span>
              <span class="dash-dot-sep"></span>
              <span>Assets <strong class="tnum maskable" style="color:var(--primary);">${esc(formatMoney(d.net_worth.total_assets, baseCurr, privacy))}</strong></span>
              <span class="dash-dot-sep"></span>
              <span>Liabilities <strong class="tnum maskable" style="color:var(--danger);">${esc(formatMoney(d.net_worth.total_liabilities || 0, baseCurr, privacy))}</strong></span>
            </div>
          </div>
        </div>
        <div class="dash-flow-pills">
          <div class="dash-flow-pill is-income">
            <div class="dash-flow-icon">${icon('arrowDownLeft')}</div>
            <div class="dash-flow-meta">
              <span class="dash-flow-label">Earned</span>
              <span class="dash-flow-amount tnum maskable">${esc(formatMoney(d.cash_flow.income, baseCurr, privacy))}</span>
            </div>
          </div>
          <div class="dash-flow-pill is-expense">
            <div class="dash-flow-icon">${icon('arrowUpRight')}</div>
            <div class="dash-flow-meta">
              <span class="dash-flow-label">Spent</span>
              <span class="dash-flow-amount tnum maskable">${esc(formatMoney(d.cash_flow.expense, baseCurr, privacy))}</span>
            </div>
          </div>
          <div class="dash-flow-pill ${netFlow >= 0 ? 'is-net-pos' : 'is-net-neg'}">
            <div class="dash-flow-icon">${icon('reports')}</div>
            <div class="dash-flow-meta">
              <span class="dash-flow-label">Net Flow</span>
              <span class="dash-flow-amount tnum maskable">${netFlow >= 0 ? '+' : ''}${esc(formatMoney(netFlow, baseCurr, privacy))}</span>
            </div>
          </div>
        </div>
      </div>
    `,
    'balance-chart': `
      <div class="card dash-card-fill">
        <div class="card-header" style="margin-bottom:10px;flex-wrap:wrap;gap:8px;">
          <div>
            <div class="card-title" style="font-size:15.5px;">Cash Flow Pulse</div>
            <div class="row-sub">Interactive trend &amp; period comparison</div>
          </div>
          <div class="dash-header-right">
            <div class="dash-seg-tabs" role="tablist">
              <button type="button" class="dash-chart-tab ${chartTab === 'net' ? 'active' : ''}" data-tab="net">Net Trend</button>
              <button type="button" class="dash-chart-tab ${chartTab === 'monthly' ? 'active' : ''}" data-tab="monthly">Monthly</button>
              <button type="button" class="dash-chart-tab ${chartTab === 'weekly' ? 'active' : ''}" data-tab="weekly">Weekly</button>
            </div>
            ${widgetControls('balance-chart')}
          </div>
        </div>
        <div id="dash-chart-body">${renderChartBody(chartTab)}</div>
      </div>
    `,
    'safe-to-spend': `
      <div class="card dash-card-fill dash-sts-card">
        <div class="card-header" style="margin-bottom:6px;">
          <span class="card-title">Safe-to-Spend</span>
          <div class="dash-header-right">
            ${widgetControls('safe-to-spend')}
            <span class="badge ${d.safe_to_spend.is_over_budget ? 'badge-danger' : 'badge-primary'}">${d.safe_to_spend.days_left_in_month}d left</span>
          </div>
        </div>
        <div style="flex:1;display:flex;align-items:center;justify-content:center;">
          ${renderSemiArcGauge(
            stsPct,
            `${formatMoney(d.safe_to_spend.daily_safe_to_spend, baseCurr, privacy)}/d`,
            'Daily Allowance',
            stsColor
          )}
        </div>
        <div class="dash-sts-footer">
          <div>
            <div class="muted" style="font-size:11px;">Remaining</div>
            <div class="tnum maskable" style="font-weight:700;font-size:13px;">${esc(formatMoney(d.safe_to_spend.total_remaining, baseCurr, privacy))}</div>
          </div>
          <div style="text-align:right;">
            <div class="muted" style="font-size:11px;">Total Budget</div>
            <div class="tnum maskable" style="font-weight:700;font-size:13px;">${esc(formatMoney(d.safe_to_spend.total_budgeted, baseCurr, privacy))}</div>
          </div>
        </div>
      </div>
    `,
    'accounts-strip': `
      <div class="card dash-card-fill">
        <div class="card-header">
          <span class="card-title">Accounts</span>
          <div class="dash-header-right">
            ${widgetControls('accounts-strip')}
            <button class="btn btn-ghost btn-sm" id="dash-view-accounts">All (${activeAccounts.length})</button>
          </div>
        </div>
        ${
          topAccounts.length
            ? `<div class="dash-accounts-grid">
                ${topAccounts
                  .map(
                    (a) => `
                    <div class="dash-acc-tile dash-acc-jump" data-id="${esc(a.id)}">
                      <div class="dash-acc-tile-head">
                        <div class="kpi-mini-icon" style="width:32px;height:32px;border-radius:10px;background:${esc(a.color)}1f;color:${esc(a.color)};">${icon(a.account_type)}</div>
                        <span class="dash-acc-type">${esc(a.account_type.replace('_', ' '))}</span>
                      </div>
                      <div class="dash-acc-name">${esc(a.name)}</div>
                      <div class="dash-acc-bal tnum maskable">${esc(formatMoney(a.balance, a.currency, privacy))}</div>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
            : '<div class="muted" style="font-size:12.5px;">No active accounts</div>'
        }
      </div>
    `,
    'top-spending': `
      <div class="card dash-card-fill">
        <div class="card-header">
          <div>
            <span class="card-title">Top Spending</span>
            <div class="row-sub">This month: <strong class="tnum maskable">${esc(formatMoney(totalCatSpend, baseCurr, privacy))}</strong></div>
          </div>
          <div class="dash-header-right">
            ${widgetControls('top-spending')}
            <button class="btn btn-ghost btn-sm" id="dash-view-reports">Reports</button>
          </div>
        </div>
        ${
          topCategories.length
            ? `<div class="dash-cat-list">
                ${topCategories
                  .map((c) => {
                    const pct = Math.min(100, Math.max(0, Math.round(c.percentage || 0)));
                    const color = c.category_color || 'var(--primary)';
                    return `
                      <div class="dash-cat-row">
                        <div class="dash-cat-top">
                          <span class="dash-cat-name">
                            <span class="dash-cat-dot" style="background:${esc(color)};"></span>
                            ${esc(c.category_name)}
                          </span>
                          <span class="dash-cat-vals tnum maskable">
                            <strong>${esc(formatMoney(c.total, baseCurr, privacy))}</strong>
                            <span class="muted">(${pct}%)</span>
                          </span>
                        </div>
                        <div class="progress-track" style="height:6px;">
                          <div class="progress-fill" style="width:${pct}%;background:${esc(color)};"></div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : '<div class="muted" style="font-size:12.5px;">No expenses recorded this month</div>'
        }
      </div>
    `,
    'upcoming-bills': `
      <div class="card dash-card-fill">
        <div class="card-header">
          <span class="card-title">Upcoming &amp; Overdue Bills</span>
          <div class="dash-header-right">
            ${widgetControls('upcoming-bills')}
            <button class="btn btn-ghost btn-sm" id="dash-view-bills">View All</button>
          </div>
        </div>
        <div class="list-stack">
          ${
            activeBills.slice(0, 3).length
              ? activeBills
                  .slice(0, 3)
                  .map((item) => {
                    const b = item.bill;
                    const overdue = b.next_date < today;
                    return `
                      <div class="list-row" style="${overdue ? 'border-left:3px solid var(--danger);' : ''}">
                        <div>
                          <div class="row-title">${esc(b.name)}</div>
                          <div class="row-sub">${esc(formatDate(b.next_date, dateFmt))} ${overdue ? '<span class="badge badge-danger">Overdue</span>' : ''}</div>
                        </div>
                        <div class="row-right">
                          <span class="tnum maskable" style="font-weight:700;">${esc(formatMoney(b.amount, b.currency, privacy))}</span>
                          <button class="btn btn-primary-soft btn-sm dash-pay-bill" data-id="${esc(b.id)}">${overdue ? 'Settle' : 'Pay'}</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : '<div class="muted">No active recurring bills</div>'
          }
        </div>
      </div>
    `,
    'budget-pacing': `
      <div class="card dash-card-fill">
        <div class="card-header">
          <span class="card-title">Budget Pacing</span>
          <div class="dash-header-right">
            ${widgetControls('budget-pacing')}
            <button class="btn btn-ghost btn-sm" id="dash-view-budgets">View All</button>
          </div>
        </div>
        <div class="list-stack">
          ${
            state.budgets.slice(0, 3).length
              ? state.budgets
                  .slice(0, 3)
                  .map((bp) => {
                    const limitInBase = convertCurrency(bp.budget.amount, bp.budget.currency || baseCurr, baseCurr, state.exchange_rates?.rates);
                    const pctRaw = limitInBase > 0 ? (bp.spent / limitInBase) * 100 : 0;
                    const pct = Math.min(100, Math.round(pctRaw));
                    const barColor = pctRaw >= 100 ? 'var(--danger)' : pctRaw >= 80 ? 'var(--warning)' : 'var(--primary)';
                    return `
                      <div class="list-row" style="flex-direction:column;align-items:stretch;gap:6px;">
                        <div style="display:flex;justify-content:space-between;">
                          <span class="row-title">${esc(bp.budget.name)}</span>
                          <span class="row-sub tnum maskable">${esc(formatMoney(bp.spent, baseCurr, privacy))} / ${esc(formatMoney(limitInBase, baseCurr, privacy))} (${pct}%)</span>
                        </div>
                        <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${barColor};"></div></div>
                      </div>
                    `;
                  })
                  .join('')
              : '<div class="muted">No budgets configured yet</div>'
          }
        </div>
      </div>
    `,
    'recent-txs': `
      <div class="card dash-card-fill">
        <div class="card-header">
          <span class="card-title" style="font-size:15.5px;">Recent Activity</span>
          <div class="dash-header-right">
            ${widgetControls('recent-txs')}
            <button class="btn btn-ghost btn-sm" id="dash-view-txs">See all</button>
          </div>
        </div>
        ${
          d.recent_transactions.length
            ? `<table class="tx-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Status</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${d.recent_transactions
                    .slice(0, 6)
                    .map((item) => {
                      const tx = item.transaction;
                      const isExp = tx.tx_type === 'expense';
                      const isInc = tx.tx_type === 'income';
                      const sign = isExp ? '- ' : isInc ? '+ ' : '⇄ ';
                      const color = isExp ? 'var(--danger)' : isInc ? 'var(--primary)' : 'var(--info)';
                      const title = tx.payee || item.category_name || (tx.tx_type === 'transfer' ? (tx.to_account_id ? 'Account Transfer' : 'External Transfer') : 'Transaction');
                      const iconBg = item.category_color || (isExp ? '#F43F5E' : isInc ? '#14B8A6' : '#38BDF8');
                      const txIconName = isExp ? 'arrowUpRight' : isInc ? 'arrowDownLeft' : 'arrowLeftRight';
                      return `
                        <tr class="tx-row" data-id="${esc(tx.id)}">
                          <td>
                            <div style="display:flex;align-items:center;gap:10px;">
                              <div class="row-icon" style="width:32px;height:32px;border-radius:10px;background:${esc(iconBg)}1f;color:${esc(iconBg)};">
                                ${icon(txIconName)}
                              </div>
                              <div>
                                <div style="font-weight:600;">${esc(title)}</div>
                                <div class="muted" style="font-size:11px;">${esc(item.account_name || '')}${item.category_name ? ` • ${esc(item.category_name)}` : ''}</div>
                                ${tx.note ? `<div class="tx-row-note" title="${esc(tx.note)}">${esc(tx.note)}</div>` : ''}
                              </div>
                            </div>
                          </td>
                          <td class="tnum muted">${esc(formatDate(tx.date, dateFmt))}</td>
                          <td class="tnum muted">${esc(formatTime12h(tx.time))}</td>
                          <td>
                            <span class="badge ${tx.status === 'cleared' ? 'badge-primary' : 'badge-warning'}">
                              ${tx.status === 'cleared' ? 'Cleared' : 'Pending'}
                            </span>
                          </td>
                          <td class="tnum maskable" style="text-align:right;font-weight:700;color:${color};">
                            ${sign}${esc(formatMoney(tx.amount, tx.currency, privacy))}
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>`
            : '<div class="muted">No transactions recorded yet.</div>'
        }
      </div>
    `,
  };

  root.innerHTML = `
    ${
      isCustomLayout
        ? `<div class="dash-layout-bar">
            <span class="muted" style="font-size:11.5px;">Custom dashboard layout active</span>
            <button type="button" id="dash-reset-layout" class="btn btn-ghost btn-sm">Reset Layout</button>
          </div>`
        : ''
    }
    <div id="dash-bento-grid" class="dash-bento-grid">
      ${layout
        .map(
          (w, idx) => `
          <div class="dash-widget span-${w.span}" data-widget-id="${w.id}" style="--stagger:${idx};">
            ${widgetContent[w.id] || ''}
          </div>
        `
        )
        .join('')}
    </div>
  `;

  // Pointer-based drag & drop (works reliably across all Tauri webviews)
  const widgets = Array.from(root.querySelectorAll('.dash-widget'));
  root.querySelectorAll('.dash-widget-drag').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const draggedId = handle.dataset.id;
      const sourceEl = root.querySelector(`.dash-widget[data-widget-id="${draggedId}"]`);
      if (!sourceEl) return;

      sourceEl.classList.add('dragging');
      document.body.style.cursor = 'grabbing';
      let currentTargetId = null;

      const onMove = (ev) => {
        const under = document.elementsFromPoint(ev.clientX, ev.clientY);
        const targetEl = under.find((el) => el.classList?.contains('dash-widget') && el.dataset.widgetId !== draggedId);
        widgets.forEach((w) => w.classList.remove('drag-over'));
        if (targetEl) {
          targetEl.classList.add('drag-over');
          currentTargetId = targetEl.dataset.widgetId;
        } else {
          currentTargetId = null;
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        document.body.style.cursor = '';
        sourceEl.classList.remove('dragging');
        widgets.forEach((w) => w.classList.remove('drag-over'));

        if (currentTargetId && currentTargetId !== draggedId) {
          const fromIdx = layout.findIndex((x) => x.id === draggedId);
          const toIdx = layout.findIndex((x) => x.id === currentTargetId);
          if (fromIdx >= 0 && toIdx >= 0) {
            const [moved] = layout.splice(fromIdx, 1);
            layout.splice(toIdx, 0, moved);
            saveLayout(layout);
            renderDashboard(root, state, ctx);
          }
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  });

  root.querySelectorAll('.dash-widget-resize').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const item = layout.find((x) => x.id === id);
      if (!item) return;
      const nextIdx = (SPAN_STEPS.indexOf(item.span) + 1) % SPAN_STEPS.length;
      item.span = SPAN_STEPS[nextIdx];
      saveLayout(layout);
      renderDashboard(root, state, ctx);
    };
  });

  const resetLayoutBtn = document.getElementById('dash-reset-layout');
  if (resetLayoutBtn) {
    resetLayoutBtn.onclick = () => {
      try {
        localStorage.removeItem(DASH_LAYOUT_KEY);
      } catch {}
      renderDashboard(root, state, ctx);
    };
  }

  root.querySelectorAll('.dash-chart-tab').forEach((tabBtn) => {
    tabBtn.onclick = () => {
      const nextTab = tabBtn.dataset.tab;
      if (!nextTab || nextTab === chartTab) return;
      chartTab = nextTab;
      try {
        localStorage.setItem(DASH_CHART_TAB_KEY, nextTab);
      } catch {}
      root.querySelectorAll('.dash-chart-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === nextTab));
      const body = document.getElementById('dash-chart-body');
      if (body) body.innerHTML = renderChartBody(nextTab);
    };
  });

  document.getElementById('qa-accounts')?.addEventListener('click', () => ctx.navigate('accounts'));
  document.getElementById('dash-view-accounts')?.addEventListener('click', () => ctx.navigate('accounts'));
  document.getElementById('dash-view-reports')?.addEventListener('click', () => ctx.navigate('reports'));
  document.querySelectorAll('.dash-acc-jump').forEach((el) => {
    el.onclick = () => {
      ctx.txFilter = { account_id: el.dataset.id, limit: 50, page: 0 };
      ctx.navigate('transactions');
    };
  });
  document.getElementById('dash-view-bills')?.addEventListener('click', () => ctx.navigate('plan', { planTab: 'bills' }));
  document.getElementById('dash-view-budgets')?.addEventListener('click', () => ctx.navigate('plan', { planTab: 'budgets' }));
  document.getElementById('dash-view-txs')?.addEventListener('click', () => ctx.navigate('transactions'));

  document.querySelectorAll('.dash-pay-bill').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const item = state.bills.find((x) => x.bill.id === id);
      confirmBillPayment(item, Boolean(item && item.bill.next_date < today), state, ctx);
    };
  });

  document.querySelectorAll('.tx-row').forEach((row) => {
    row.onclick = () => {
      const found = d.recent_transactions.find((x) => x.transaction.id === row.dataset.id);
      if (found) openTransactionModal(state, ctx.refresh, found.transaction.tx_type, found);
    };
  });
}

// ============================================================================
// 2. TRANSACTIONS (LEDGER)
// ============================================================================
const TX_FILTERS_OPEN_KEY = 'urpwallet_tx_filters_open';

function isoOffsetDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getDatePresets() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const fmt = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const today = todayIso();
  const thisMonthStart = fmt(new Date(y, m, 1));
  const thisMonthEnd = fmt(new Date(y, m + 1, 0));
  const lastMonthStart = fmt(new Date(y, m - 1, 1));
  const lastMonthEnd = fmt(new Date(y, m, 0));
  return [
    { id: 'all', label: 'All Time', start: '', end: '' },
    { id: 'today', label: 'Today', start: today, end: today },
    { id: '7d', label: 'Last 7 Days', start: isoOffsetDays(-6), end: today },
    { id: 'this_month', label: 'This Month', start: thisMonthStart, end: thisMonthEnd },
    { id: 'last_month', label: 'Last Month', start: lastMonthStart, end: lastMonthEnd },
  ];
}

let txSearchTimer = null;

export async function renderTransactions(root, state, ctx) {
  const f = ctx.txFilter;
  const limit = f.limit || 50;
  const page = f.page || 0;
  const offset = page * limit;

  const list = await invoke('list_transactions', {
    filter: {
      tx_type: f.tx_type || null,
      account_id: f.account_id || null,
      category_id: f.category_id || null,
      tag_id: f.tag_id || null,
      start_date: f.start_date || null,
      end_date: f.end_date || null,
      search: f.search || null,
      limit,
      offset,
    },
  });

  const selected = new Set();

  // Group by date
  const groups = new Map();
  for (const item of list) {
    const dt = item.transaction.date;
    if (!groups.has(dt)) groups.set(dt, []);
    groups.get(dt).push(item);
  }

  const baseCurr = state.settings.base_currency || 'BDT';
  const rates = state.exchange_rates?.rates;
  const dateFmt = state.settings.date_format || 'YYYY-MM-DD';
  let pageIncome = 0;
  let pageExpense = 0;
  for (const it of list) {
    const txCurr = it.account_currency || it.transaction.currency || baseCurr;
    const amt = convertCurrency(it.transaction.amount, txCurr, baseCurr, rates);
    if (it.transaction.tx_type === 'income') pageIncome += amt;
    else if (it.transaction.tx_type === 'expense') pageExpense += amt;
  }
  const pageNet = pageIncome - pageExpense;

  const today = todayIso();
  const yesterday = isoOffsetDays(-1);
  const presets = getDatePresets();

  const secondaryCount = [f.account_id, f.category_id, f.tag_id, f.start_date, f.end_date].filter(Boolean).length;
  const hasAnyFilter = Boolean(f.tx_type || f.search || secondaryCount > 0);
  let filtersOpen = secondaryCount > 0;
  try {
    const savedOpen = localStorage.getItem(TX_FILTERS_OPEN_KEY);
    if (savedOpen !== null) filtersOpen = savedOpen === 'true' || secondaryCount > 0;
  } catch {}

  // Build active filter chips
  const chips = [];
  if (f.tx_type) {
    const typeLabels = { expense: 'Expenses', income: 'Income', transfer: 'Transfers' };
    chips.push({ key: 'tx_type', label: `Type: ${typeLabels[f.tx_type] || f.tx_type}` });
  }
  if (f.account_id) {
    const acc = state.accounts.find((a) => a.id === f.account_id);
    chips.push({ key: 'account_id', label: `Account: ${acc ? acc.name : f.account_id}` });
  }
  if (f.category_id) {
    const cat = state.categories.find((c) => c.id === f.category_id);
    chips.push({ key: 'category_id', label: `Category: ${cat ? cat.name : f.category_id}` });
  }
  if (f.tag_id) {
    const tag = state.tags.find((t) => t.id === f.tag_id);
    chips.push({ key: 'tag_id', label: `Tag: ${tag ? tag.name : f.tag_id}` });
  }
  if (f.start_date || f.end_date) {
    const rangeLabel = f.start_date && f.end_date
      ? (f.start_date === f.end_date ? formatDate(f.start_date, dateFmt) : `${formatDate(f.start_date, dateFmt)} → ${formatDate(f.end_date, dateFmt)}`)
      : f.start_date ? `From ${formatDate(f.start_date, dateFmt)}` : `Until ${formatDate(f.end_date, dateFmt)}`;
    chips.push({ key: 'date_range', label: `Date: ${rangeLabel}` });
  }
  if (f.search) {
    chips.push({ key: 'search', label: `Search: "${f.search}"` });
  }

  const showingFrom = list.length ? offset + 1 : 0;
  const showingTo = offset + list.length;

  root.innerHTML = `
    <div class="kpi-strip">
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon">${icon('arrowDownLeft')}</div>
        <div><div class="row-sub">Page Income</div><div class="stat-amount tnum maskable" style="font-size:18px;color:var(--primary);">${esc(formatMoney(pageIncome, baseCurr, state.privacyMode))}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('arrowUpRight')}</div>
        <div><div class="row-sub">Page Expenses</div><div class="stat-amount tnum maskable" style="font-size:18px;color:var(--danger);">${esc(formatMoney(pageExpense, baseCurr, state.privacyMode))}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon" style="background:var(--info-soft);color:var(--info);">${icon('arrowLeftRight')}</div>
        <div><div class="row-sub">Page Net</div><div class="stat-amount tnum maskable" style="font-size:18px;color:${pageNet >= 0 ? 'var(--primary)' : 'var(--danger)'};">${pageNet >= 0 ? '+' : ''}${esc(formatMoney(pageNet, baseCurr, state.privacyMode))}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon" style="background:var(--purple-soft);color:var(--purple);">${icon('transactions')}</div>
        <div><div class="row-sub">Visible Entries</div><div class="stat-amount tnum" style="font-size:18px;">${list.length}</div></div>
      </div>
    </div>

    <!-- Redesigned Filter Panel -->
    <section class="tx-filter-panel">
      <div class="tx-filter-top">
        <div class="tx-search-box">
          <svg class="tx-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input id="tx-search" class="tx-search-input" placeholder="Search payee, note, category, account..." value="${esc(f.search || '')}" />
          ${f.search ? `<button type="button" id="tx-search-clear" class="tx-search-clear" title="Clear search">${icon('close')}</button>` : ''}
        </div>

        <div class="tx-filter-actions">
          <button type="button" id="tx-toggle-filters" class="btn btn-ghost btn-sm tx-filters-btn ${filtersOpen ? 'active' : ''}">
            ${icon('sliders')}
            <span>Filters</span>
            ${secondaryCount > 0 ? `<span class="tx-filter-count">${secondaryCount}</span>` : ''}
          </button>
          ${hasAnyFilter ? `<button type="button" id="tx-clear-filters" class="btn btn-ghost btn-sm">Reset</button>` : ''}
          <button type="button" id="tx-add-new" class="btn btn-primary btn-sm">+ Add</button>
        </div>
      </div>

      <div class="tx-filter-subrow">
        <div class="tx-type-tabs" role="tablist" aria-label="Transaction Type">
          ${[
            { id: '', label: 'All' },
            { id: 'expense', label: 'Expenses' },
            { id: 'income', label: 'Income' },
            { id: 'transfer', label: 'Transfers' },
          ]
            .map(
              (t) => `<button type="button" class="tx-type-tab ${(f.tx_type || '') === t.id ? 'active' : ''}" data-type="${t.id}">${t.label}</button>`
            )
            .join('')}
        </div>

        <div class="tx-date-presets">
          ${presets
            .map((p) => {
              const isMatch = (f.start_date || '') === p.start && (f.end_date || '') === p.end;
              return `<button type="button" class="tx-preset-chip ${isMatch ? 'active' : ''}" data-start="${p.start}" data-end="${p.end}">${p.label}</button>`;
            })
            .join('')}
        </div>
      </div>

      <div id="tx-filter-drawer" class="tx-filter-drawer ${filtersOpen ? '' : 'hidden'}">
        <div class="tx-filter-grid">
          <div class="tx-filter-field">
            <label class="tx-filter-label" for="tx-f-acc">Account</label>
            <select id="tx-f-acc" class="select">
              <option value="">All Accounts</option>
              ${state.accounts.map((a) => `<option value="${esc(a.id)}" ${f.account_id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="tx-filter-field">
            <label class="tx-filter-label" for="tx-f-cat">Category</label>
            <select id="tx-f-cat" class="select">
              <option value="">All Categories</option>
              ${state.categories.map((c) => `<option value="${esc(c.id)}" ${f.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="tx-filter-field">
            <label class="tx-filter-label" for="tx-f-tag">Tag</label>
            <select id="tx-f-tag" class="select">
              <option value="">All Tags</option>
              ${state.tags.map((t) => `<option value="${esc(t.id)}" ${f.tag_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
            </select>
          </div>
          <div class="tx-filter-field">
            <label class="tx-filter-label" for="tx-f-start">From Date</label>
            <input id="tx-f-start" class="input" type="date" value="${esc(f.start_date || '')}" />
          </div>
          <div class="tx-filter-field">
            <label class="tx-filter-label" for="tx-f-end">To Date</label>
            <input id="tx-f-end" class="input" type="date" value="${esc(f.end_date || '')}" />
          </div>
        </div>
      </div>

      ${
        chips.length
          ? `<div class="tx-active-chips">
              <span class="tx-chips-label">Active:</span>
              ${chips
                .map(
                  (c) => `<button type="button" class="tx-filter-chip" data-chip="${esc(c.key)}"><span>${esc(c.label)}</span>${icon('close')}</button>`
                )
                .join('')}
            </div>`
          : ''
      }
    </section>

    <!-- Redesigned Unified Ledger List -->
    <section class="card tx-ledger-card">
      <div class="tx-ledger-header">
        <div id="tx-bulk-bar" class="tx-bulk-bar hidden">
          <label class="tx-cb-wrap" title="Deselect all">
            <input type="checkbox" id="tx-bulk-cb" class="tx-cb" checked />
          </label>
          <span id="tx-bulk-count" class="tx-bulk-count">0 selected</span>
          <button type="button" id="tx-bulk-del" class="btn btn-danger-soft btn-sm">Delete Selected</button>
          <button type="button" id="tx-bulk-clear" class="btn btn-ghost btn-sm">Cancel</button>
        </div>

        <div id="tx-col-headers" class="tx-ledger-cols tx-ledger-col-head">
          <div class="tx-col-check">
            <input type="checkbox" id="tx-select-all" class="tx-cb" title="Select all visible" ${list.length === 0 ? 'disabled' : ''} />
          </div>
          <div>Transaction</div>
          <div>Account &amp; Tags</div>
          <div>Time</div>
          <div>Status</div>
          <div style="text-align:right;">Amount</div>
        </div>
      </div>

      <div class="tx-ledger-body">
        ${
          groups.size
            ? Array.from(groups.entries())
                .map(([date, items]) => {
                  let net = 0;
                  let dayInc = 0;
                  let dayExp = 0;
                  for (const it of items) {
                    const txCurr = it.account_currency || it.transaction.currency || baseCurr;
                    const amt = convertCurrency(it.transaction.amount, txCurr, baseCurr, rates);
                    if (it.transaction.tx_type === 'income') {
                      net += amt;
                      dayInc += amt;
                    } else if (it.transaction.tx_type === 'expense') {
                      net -= amt;
                      dayExp += amt;
                    }
                  }
                  const dayName = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long' });
                  const relBadge =
                    date === today
                      ? '<span class="badge badge-primary">Today</span>'
                      : date === yesterday
                        ? '<span class="badge badge-neutral">Yesterday</span>'
                        : '';
                  return `
                    <div class="tx-date-group">
                      <div class="tx-date-banner">
                        <div class="tx-date-banner-left">
                          <span class="tx-date-title">${esc(formatDate(date, dateFmt))}</span>
                          <span class="muted tx-date-weekday">${esc(dayName)}</span>
                          ${relBadge}
                          <span class="badge badge-neutral">${items.length} ${items.length === 1 ? 'entry' : 'entries'}</span>
                        </div>
                        <div class="tx-date-banner-right">
                          ${dayInc > 0 && dayExp > 0 ? `<span class="tx-day-split tnum maskable">+${esc(formatMoney(dayInc, baseCurr, state.privacyMode))} / -${esc(formatMoney(dayExp, baseCurr, state.privacyMode))}</span>` : ''}
                          <span class="tx-day-net tnum maskable" style="color:${net >= 0 ? 'var(--primary)' : 'var(--danger)'};">
                            ${net >= 0 ? '+' : ''}${esc(formatMoney(net, baseCurr, state.privacyMode))}
                          </span>
                        </div>
                      </div>

                      ${items
                        .map((it) => {
                          const tx = it.transaction;
                          const isExp = tx.tx_type === 'expense';
                          const isInc = tx.tx_type === 'income';
                          const sign = isExp ? '- ' : isInc ? '+ ' : '⇄ ';
                          const color = isExp ? 'var(--danger)' : isInc ? 'var(--primary)' : 'var(--info)';
                          const title = tx.payee || it.category_name || (tx.tx_type === 'transfer' ? (tx.to_account_id ? 'Account Transfer' : 'External Transfer') : 'Transaction');
                          const iconBg = it.category_color || (isExp ? '#F43F5E' : isInc ? '#14B8A6' : '#38BDF8');
                          const txIconName = isExp ? 'arrowUpRight' : isInc ? 'arrowDownLeft' : 'arrowLeftRight';

                          return `
                            <div class="tx-ledger-cols tx-ledger-row" data-id="${esc(tx.id)}">
                              <div class="tx-col-check">
                                <input type="checkbox" class="tx-cb tx-select-cb" data-id="${esc(tx.id)}" />
                              </div>

                              <div class="tx-col-main">
                                <div class="tx-row-icon" style="background:${esc(iconBg)}1f;color:${esc(iconBg)};">
                                  ${icon(txIconName)}
                                </div>
                                <div class="tx-row-text">
                                  <div class="tx-row-title">${esc(title)}</div>
                                  <div class="tx-row-sub">${esc(it.category_name || tx.tx_type)}</div>
                                  ${tx.note ? `<div class="tx-row-note" title="${esc(tx.note)}">${esc(tx.note)}</div>` : ''}
                                </div>
                              </div>

                              <div class="tx-col-meta">
                                <div class="tx-row-account">
                                  ${esc(it.account_name || '')}${tx.tx_type === 'transfer' ? ` <span class="muted">→</span> ${esc(it.to_account_name || 'External')}` : ''}
                                </div>
                                ${
                                  tx.debt_id || tx.warranty_in_month > 0 || (it.tags && it.tags.length > 0)
                                    ? `<div class="tx-row-tags">
                                        ${debtTxBadgeHtml(it)}
                                        ${tx.warranty_in_month > 0 ? `<span class="badge badge-info">${tx.warranty_in_month}m warranty</span>` : ''}
                                        ${(it.tags || []).map((t) => `<span class="tag-chip"><span class="tag-dot" style="background:${esc(t.color)}"></span>${esc(t.name)}</span>`).join('')}
                                      </div>`
                                    : ''
                                }
                              </div>

                              <div class="tx-col-time tnum muted">${esc(formatTime12h(tx.time))}</div>

                              <div class="tx-col-status">
                                <span class="badge ${tx.status === 'cleared' ? 'badge-primary' : 'badge-warning'}">${tx.status === 'cleared' ? 'Cleared' : 'Pending'}</span>
                              </div>

                              <div class="tx-col-amount tnum maskable" style="color:${color};">
                                ${sign}${esc(formatMoney(tx.amount, tx.currency, state.privacyMode))}
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  `;
                })
                .join('')
            : `<div class="tx-empty-state">
                <div class="tx-empty-icon">${icon('transactions')}</div>
                <div class="tx-empty-title">No transactions found</div>
                <div class="muted" style="font-size:12.5px;">${hasAnyFilter ? 'Try adjusting or clearing your active filters.' : 'Record your first expense, income, or transfer to get started.'}</div>
                <div style="display:flex;gap:8px;margin-top:12px;">
                  ${hasAnyFilter ? `<button type="button" id="tx-empty-reset" class="btn btn-ghost btn-sm">Reset Filters</button>` : ''}
                  <button type="button" id="tx-empty-add" class="btn btn-primary btn-sm">+ Add Transaction</button>
                </div>
              </div>`
        }
      </div>

      <div class="tx-ledger-footer">
        <div class="tx-footer-left">
          <span class="muted" style="font-size:12px;">Showing <strong style="color:var(--text-primary);">${showingFrom}–${showingTo}</strong></span>
          <div class="divider-v" style="height:14px;"></div>
          <span class="muted" style="font-size:12px;">Per page:</span>
          <select id="tx-limit" class="select" style="width:auto;padding:5px 10px;">
            ${[25, 50, 100, 500].map((n) => `<option value="${n}" ${limit === n ? 'selected' : ''}>${n}</option>`).join('')}
          </select>
        </div>
        <div class="tx-footer-right">
          <button type="button" id="tx-prev" class="btn btn-ghost btn-sm" ${page <= 0 ? 'disabled' : ''}>Previous</button>
          <span class="muted" style="font-size:12.5px;">Page ${page + 1}</span>
          <button type="button" id="tx-next" class="btn btn-ghost btn-sm" ${list.length < limit ? 'disabled' : ''}>Next</button>
        </div>
      </div>
    </section>
  `;

  const applyAndReload = (keepSearchFocus = false) => {
    const searchEl = document.getElementById('tx-search');
    const selStart = keepSearchFocus && searchEl ? searchEl.selectionStart : null;
    ctx.rerender().then(() => {
      if (keepSearchFocus) {
        const nextSearch = document.getElementById('tx-search');
        if (nextSearch) {
          nextSearch.focus();
          if (selStart !== null) nextSearch.setSelectionRange(selStart, selStart);
        }
      }
    });
  };

  // Segmented Type Tabs
  document.querySelectorAll('.tx-type-tab').forEach((tab) => {
    tab.onclick = () => {
      f.tx_type = tab.dataset.type || '';
      f.page = 0;
      applyAndReload();
    };
  });

  // Live debounced search + Enter
  const searchInput = document.getElementById('tx-search');
  searchInput.oninput = (e) => {
    clearTimeout(txSearchTimer);
    const val = e.target.value;
    txSearchTimer = setTimeout(() => {
      f.search = val;
      f.page = 0;
      applyAndReload(true);
    }, 280);
  };
  searchInput.onkeydown = (e) => {
    if (e.key === 'Enter') {
      clearTimeout(txSearchTimer);
      f.search = e.target.value;
      f.page = 0;
      applyAndReload(true);
    }
  };
  const searchClearBtn = document.getElementById('tx-search-clear');
  if (searchClearBtn) {
    searchClearBtn.onclick = () => {
      clearTimeout(txSearchTimer);
      f.search = '';
      f.page = 0;
      applyAndReload(true);
    };
  }

  // Filter Drawer Toggle
  document.getElementById('tx-toggle-filters').onclick = () => {
    const drawer = document.getElementById('tx-filter-drawer');
    const btn = document.getElementById('tx-toggle-filters');
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    btn.classList.toggle('active', willOpen);
    try {
      localStorage.setItem(TX_FILTERS_OPEN_KEY, willOpen ? 'true' : 'false');
    } catch {}
  };

  // Secondary Filter Selects & Dates
  document.getElementById('tx-f-acc').onchange = (e) => { f.account_id = e.target.value; f.page = 0; applyAndReload(); };
  document.getElementById('tx-f-cat').onchange = (e) => { f.category_id = e.target.value; f.page = 0; applyAndReload(); };
  document.getElementById('tx-f-tag').onchange = (e) => { f.tag_id = e.target.value; f.page = 0; applyAndReload(); };
  document.getElementById('tx-f-start').onchange = (e) => { f.start_date = e.target.value; f.page = 0; applyAndReload(); };
  document.getElementById('tx-f-end').onchange = (e) => { f.end_date = e.target.value; f.page = 0; applyAndReload(); };

  // Quick Date Presets
  document.querySelectorAll('.tx-preset-chip').forEach((btn) => {
    btn.onclick = () => {
      f.start_date = btn.dataset.start || '';
      f.end_date = btn.dataset.end || '';
      f.page = 0;
      applyAndReload();
    };
  });

  // Active Filter Chips Removal
  document.querySelectorAll('.tx-filter-chip').forEach((chip) => {
    chip.onclick = () => {
      const k = chip.dataset.chip;
      if (k === 'date_range') {
        f.start_date = '';
        f.end_date = '';
      } else {
        f[k] = '';
      }
      f.page = 0;
      applyAndReload();
    };
  });

  const resetAllFilters = () => {
    ctx.txFilter = { limit: f.limit || 50, page: 0 };
    applyAndReload();
  };

  const clearBtn = document.getElementById('tx-clear-filters');
  if (clearBtn) clearBtn.onclick = resetAllFilters;
  const emptyResetBtn = document.getElementById('tx-empty-reset');
  if (emptyResetBtn) emptyResetBtn.onclick = resetAllFilters;
  const emptyAddBtn = document.getElementById('tx-empty-add');
  if (emptyAddBtn) emptyAddBtn.onclick = () => openTransactionModal(state, ctx.refresh, 'expense');

  document.getElementById('tx-add-new').onclick = () => openTransactionModal(state, ctx.refresh, f.tx_type || 'expense');
  document.getElementById('tx-limit').onchange = (e) => { f.limit = parseInt(e.target.value, 10); f.page = 0; applyAndReload(); };
  document.getElementById('tx-prev').onclick = () => { f.page = Math.max(0, page - 1); applyAndReload(); };
  document.getElementById('tx-next').onclick = () => { f.page = page + 1; applyAndReload(); };

  // Selection & Bulk Actions
  const bulkBar = document.getElementById('tx-bulk-bar');
  const colHeaders = document.getElementById('tx-col-headers');
  const bulkCount = document.getElementById('tx-bulk-count');
  const selectAllCb = document.getElementById('tx-select-all');
  const bulkCb = document.getElementById('tx-bulk-cb');
  const rowCbs = Array.from(document.querySelectorAll('.tx-select-cb'));

  const syncSelectionUi = () => {
    const count = selected.size;
    bulkBar.classList.toggle('hidden', count === 0);
    colHeaders.classList.toggle('hidden', count > 0);
    bulkCount.textContent = `${count} selected`;
    if (selectAllCb) {
      selectAllCb.checked = count > 0 && count === rowCbs.length;
      selectAllCb.indeterminate = count > 0 && count < rowCbs.length;
    }
    if (bulkCb) {
      bulkCb.checked = count > 0;
      bulkCb.indeterminate = count > 0 && count < rowCbs.length;
    }
    document.querySelectorAll('.tx-ledger-row').forEach((row) => {
      row.classList.toggle('selected', selected.has(row.dataset.id));
    });
  };

  rowCbs.forEach((cb) => {
    cb.onclick = (e) => {
      e.stopPropagation();
      if (cb.checked) selected.add(cb.dataset.id);
      else selected.delete(cb.dataset.id);
      syncSelectionUi();
    };
  });

  const clearSelection = () => {
    selected.clear();
    rowCbs.forEach((cb) => { cb.checked = false; });
    syncSelectionUi();
  };

  if (selectAllCb) {
    selectAllCb.onchange = () => {
      if (selectAllCb.checked) {
        rowCbs.forEach((cb) => {
          cb.checked = true;
          selected.add(cb.dataset.id);
        });
      } else {
        clearSelection();
      }
      syncSelectionUi();
    };
  }

  if (bulkCb) {
    bulkCb.onchange = () => {
      if (!bulkCb.checked) clearSelection();
      else {
        rowCbs.forEach((cb) => {
          cb.checked = true;
          selected.add(cb.dataset.id);
        });
        syncSelectionUi();
      }
    };
  }

  document.getElementById('tx-bulk-clear').onclick = clearSelection;

  document.getElementById('tx-bulk-del').onclick = () => {
    openConfirmModal({
      title: 'Delete Selected Transactions',
      message: `Delete ${selected.size} selected transactions and revert their account balances?`,
      confirmLabel: 'Delete All',
      onConfirm: async () => {
        await invoke('delete_transactions_bulk', { ids: Array.from(selected) });
        toast(`Deleted ${selected.size} transactions`, 'success');
        await ctx.refresh();
      },
    });
  };

  document.querySelectorAll('.tx-ledger-row').forEach((row) => {
    row.onclick = () => {
      const found = list.find((x) => x.transaction.id === row.dataset.id);
      if (found) openTransactionModal(state, ctx.refresh, found.transaction.tx_type, found);
    };
  });
}

// ============================================================================
// 3. PLAN HUB (Budgets, Bills, Goals, Debts)
// ============================================================================
export function renderPlan(root, state, ctx) {
  const tab = ctx.planTab || 'budgets';
  const baseCurr = state.settings.base_currency || 'BDT';
  const privacy = state.privacyMode;
  const today = todayIso();

  let subHtml = '';
  if (tab === 'budgets') {
    const sts = state.dashboard.safe_to_spend;
    const stsPct = sts.total_budgeted > 0
      ? Math.max(0, Math.min(100, (sts.total_remaining / sts.total_budgeted) * 100))
      : 100;
    subHtml = `
      <div class="bento-grid grid-2" style="margin-bottom:18px;">
        <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;">
          <div>
            <div class="section-title-row" style="margin-bottom:8px;">
              <div class="section-icon">${icon('plan')}</div>
              <span class="card-title">Daily Safe-to-Spend</span>
              <span class="badge ${sts.is_over_budget ? 'badge-danger' : 'badge-primary'}">${sts.days_left_in_month}d left</span>
            </div>
            <div class="stat-amount tnum maskable" style="color:${sts.is_over_budget ? 'var(--danger)' : 'var(--primary)'};">
              ${esc(formatMoney(sts.daily_safe_to_spend, baseCurr, privacy))} <span class="muted" style="font-size:12.5px;font-weight:500;">/ day</span>
            </div>
            <div class="row-sub" style="margin-top:6px;">
              Remaining <strong class="maskable">${esc(formatMoney(sts.total_remaining, baseCurr, privacy))}</strong> of <span class="maskable">${esc(formatMoney(sts.total_budgeted, baseCurr, privacy))}</span>
            </div>
          </div>
          ${renderGaugeRing(stsPct, sts.is_over_budget ? 'var(--danger)' : 'var(--primary)', 68)}
        </div>
        <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;">
          <div>
            <div class="row-sub">Total Monthly Spent</div>
            <div class="stat-amount tnum maskable">${esc(formatMoney(sts.total_spent, baseCurr, privacy))}</div>
            <div class="row-sub" style="margin-top:4px;">${state.budgets.length} active budget(s)</div>
          </div>
          <button id="plan-add-budget" class="btn btn-primary">+ New Budget</button>
        </div>
      </div>
      <div class="bento-grid grid-2">
        ${
          state.budgets.length
            ? state.budgets
                .map((bp) => {
                  const limitInBase = convertCurrency(bp.budget.amount, bp.budget.currency || baseCurr, baseCurr, state.exchange_rates?.rates);
                  const pctRaw = limitInBase > 0 ? (bp.spent / limitInBase) * 100 : 0;
                  const pct = Math.min(100, Math.round(pctRaw));
                  const barColor = pctRaw >= 100 ? 'var(--danger)' : pctRaw >= 80 ? 'var(--warning)' : 'var(--primary)';
                  return `
                    <div class="card clickable budget-card" data-id="${esc(bp.budget.id)}" style="cursor:pointer;">
                      <div class="card-header">
                        <div>
                          <div class="card-title">${esc(bp.budget.name)}</div>
                          <div class="row-sub">${esc(bp.budget.period.toUpperCase())} • ${esc(formatDate(bp.budget.start_date, state.settings.date_format))} → ${esc(formatDate(bp.budget.end_date, state.settings.date_format))}</div>
                        </div>
                        <span class="badge ${pctRaw >= 100 ? 'badge-danger' : pctRaw >= 80 ? 'badge-warning' : 'badge-primary'}">${Math.round(pctRaw)}%</span>
                      </div>
                      <div class="progress-track" style="margin-bottom:10px;"><div class="progress-fill" style="width:${pct}%;background:${barColor};"></div></div>
                      <div style="display:flex;justify-content:space-between;font-size:12.5px;">
                        <span class="tnum maskable">Spent: <strong>${esc(formatMoney(bp.spent, baseCurr, privacy))}</strong></span>
                        <span class="tnum maskable">Limit: <strong>${esc(formatMoney(limitInBase, baseCurr, privacy))}</strong></span>
                      </div>
                    </div>
                  `;
                })
                .join('')
            : '<div class="card empty-state" style="grid-column:1/-1;">No budgets created yet.</div>'
        }
      </div>
    `;
  } else if (tab === 'bills') {
    const overdue = state.bills.filter((b) => b.bill.is_active && b.bill.next_date < today);
    const upcoming = state.bills.filter((b) => b.bill.is_active && b.bill.next_date >= today);
    const inactive = state.bills.filter((b) => !b.bill.is_active);

    const autoCronCount = state.bills.filter((b) => b.bill.is_active && b.bill.auto_record).length;

    subHtml = `
      <div class="bento-grid grid-3" style="margin-bottom:16px;">
        <div class="kpi-mini-card" style="cursor:default;">
          <div class="kpi-mini-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('bills')}</div>
          <div><div class="row-sub">Overdue Bills</div><div class="stat-amount tnum" style="font-size:20px;color:var(--danger);">${overdue.length}</div></div>
        </div>
        <div class="kpi-mini-card" style="cursor:default;">
          <div class="kpi-mini-icon">${icon('bills')}</div>
          <div><div class="row-sub">Upcoming Active</div><div class="stat-amount tnum" style="font-size:20px;color:var(--primary);">${upcoming.length}</div></div>
        </div>
        <div class="kpi-mini-card" style="cursor:default;">
          <div class="kpi-mini-icon" style="background:var(--info-soft);color:var(--info);">${icon('refresh')}</div>
          <div><div class="row-sub">Auto-Cron Enabled</div><div class="stat-amount tnum" style="font-size:20px;">${autoCronCount} <span class="muted" style="font-size:12px;">(${inactive.length} paused)</span></div></div>
        </div>
      </div>

      <div class="toolbar">
        <div class="muted" style="font-size:12.5px;">Click any bill to edit schedule or auto-record settings</div>
        <div class="toolbar-group">
          <button id="plan-run-cron" class="btn btn-info-soft btn-sm">Run Auto-Bills Cron Now</button>
          <button id="plan-add-bill" class="btn btn-primary btn-sm">+ New Bill</button>
        </div>
      </div>
      <div class="card" style="padding:14px 16px;">
        ${
          state.bills.length
            ? `<table class="tx-table">
                <thead>
                  <tr>
                    <th>Bill / Subscription</th>
                    <th>Schedule</th>
                    <th>Account</th>
                    <th>Status</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.bills
                    .map((item) => {
                      const b = item.bill;
                      const isOverdue = b.is_active && b.next_date < today;
                      return `
                        <tr class="bill-row" data-id="${esc(b.id)}">
                          <td>
                            <div style="font-weight:600;">${esc(b.name)}</div>
                            <div class="muted" style="font-size:11px;">${esc(b.payee || b.frequency)}</div>
                          </td>
                          <td class="tnum">${esc(formatDate(b.next_date, state.settings.date_format))} <span class="muted">${esc(b.next_time || '09:00')}</span></td>
                          <td>${esc(item.account_name || '')}</td>
                          <td>
                            ${b.auto_record ? '<span class="badge badge-info">Auto-Cron</span> ' : ''}
                            ${isOverdue ? '<span class="badge badge-danger">Overdue</span>' : !b.is_active ? '<span class="badge badge-neutral">Paused</span>' : '<span class="badge badge-primary">Scheduled</span>'}
                          </td>
                          <td style="text-align:right;">
                            <div style="display:inline-flex;align-items:center;gap:10px;">
                              <span class="tnum maskable" style="font-weight:700;color:${b.bill_type === 'income' ? 'var(--primary)' : 'var(--danger)'};">
                                ${esc(formatMoney(b.amount, b.currency, privacy))}
                              </span>
                              ${
                                b.is_active
                                  ? `<button class="btn btn-primary-soft btn-sm bill-pay-btn" data-id="${esc(b.id)}" data-overdue="${isOverdue ? '1' : '0'}">${isOverdue ? 'Settle' : 'Pay'}</button>`
                                  : ''
                              }
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>`
            : '<div class="empty-state">No recurring bills configured.</div>'
        }
      </div>
    `;
  } else if (tab === 'goals') {
    const rates = state.exchange_rates?.rates;
    const totalSaved = state.goals.reduce((s, g) => s + convertCurrency(g.current_amount, g.currency || baseCurr, baseCurr, rates), 0);
    const totalTarget = state.goals.reduce((s, g) => s + convertCurrency(g.target_amount, g.currency || baseCurr, baseCurr, rates), 0);

    const goalPct = totalTarget > 0 ? Math.min(100, (totalSaved / totalTarget) * 100) : 0;

    subHtml = `
      <div class="bento-grid grid-2" style="margin-bottom:18px;">
        <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;">
          <div>
            <div class="section-title-row" style="margin-bottom:8px;">
              <div class="section-icon">${icon('goals')}</div>
              <span class="card-title">Total Saved Across Goals</span>
            </div>
            <div class="stat-amount tnum maskable" style="color:var(--primary);">
              ${esc(formatMoney(totalSaved, baseCurr, privacy))}
            </div>
            <div class="row-sub" style="margin-top:4px;">Target: <strong class="maskable">${esc(formatMoney(totalTarget, baseCurr, privacy))}</strong></div>
          </div>
          ${renderGaugeRing(goalPct, 'var(--primary)', 68)}
        </div>
        <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;">
          <div>
            <div class="row-sub">Active Savings Goals</div>
            <div class="stat-amount tnum">${state.goals.filter((g) => g.status === 'active').length} <span class="muted" style="font-size:13px;">active</span></div>
            <div class="row-sub" style="margin-top:4px;">${state.goals.filter((g) => g.status === 'completed').length} completed</div>
          </div>
          <button id="plan-add-goal" class="btn btn-primary">+ New Goal</button>
        </div>
      </div>
      <div class="bento-grid grid-2">
        ${
          state.goals.length
            ? state.goals
                .map((g) => {
                  const pct = g.target_amount > 0 ? Math.min(100, Math.round((g.current_amount / g.target_amount) * 100)) : 0;
                  return `
                    <div class="card clickable goal-card" data-id="${esc(g.id)}" style="cursor:pointer;">
                      <div class="card-header">
                        <div>
                          <div class="card-title">${esc(g.name)}</div>
                          <div class="row-sub">${g.deadline ? `Target: ${esc(formatDate(g.deadline, state.settings.date_format))}` : 'No deadline'} • ${esc(g.status.toUpperCase())}</div>
                        </div>
                        <button class="btn btn-primary-soft btn-sm goal-fund-btn" data-id="${esc(g.id)}">+ Fund</button>
                      </div>
                      <div class="progress-track" style="margin-bottom:8px;"><div class="progress-fill" style="width:${pct}%;background:${esc(g.color)};"></div></div>
                      <div style="display:flex;justify-content:space-between;font-size:12.5px;">
                        <span class="tnum maskable">${esc(formatMoney(g.current_amount, g.currency, privacy))} (${pct}%)</span>
                        <span class="tnum maskable">${esc(formatMoney(g.target_amount, g.currency, privacy))}</span>
                      </div>
                    </div>
                  `;
                })
                .join('')
            : '<div class="card empty-state" style="grid-column:1/-1;">No savings goals yet.</div>'
        }
      </div>
    `;
  } else if (tab === 'debts') {
    const rates = state.exchange_rates?.rates;
    const owedToMe = state.debts
      .filter((d) => d.debt_type === 'loan_owed_to_me' && d.status === 'active')
      .reduce((s, d) => s + convertCurrency(Math.max(0, d.amount - d.settled_amount), d.currency || baseCurr, baseCurr, rates), 0);
    const iOwe = state.debts
      .filter((d) => d.debt_type === 'debt_i_owe' && d.status === 'active')
      .reduce((s, d) => s + convertCurrency(Math.max(0, d.amount - d.settled_amount), d.currency || baseCurr, baseCurr, rates), 0);

    subHtml = `
      <div class="bento-grid grid-2" style="margin-bottom:18px;">
        <div class="kpi-mini-card" style="cursor:default;">
          <div class="kpi-mini-icon">${icon('debts')}</div>
          <div>
            <div class="row-sub">Owed to You</div>
            <div class="stat-amount tnum maskable" style="color:var(--primary);">${esc(formatMoney(owedToMe, baseCurr, privacy))}</div>
          </div>
        </div>
        <div class="kpi-mini-card" style="cursor:default;justify-content:space-between;">
          <div style="display:flex;align-items:center;gap:14px;">
            <div class="kpi-mini-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('debts')}</div>
            <div>
              <div class="row-sub">You Owe</div>
              <div class="stat-amount tnum maskable" style="color:var(--danger);">${esc(formatMoney(iOwe, baseCurr, privacy))}</div>
            </div>
          </div>
          <button id="plan-add-debt" class="btn btn-primary btn-sm">+ Record Debt</button>
        </div>
      </div>
      <div class="bento-grid grid-2">
        ${
          state.debts.length
            ? state.debts
                .map((d) => {
                  const rem = Math.max(0, d.amount - d.settled_amount);
                  const pct = d.amount > 0 ? Math.min(100, Math.round((d.settled_amount / d.amount) * 100)) : 0;
                  const isLoan = d.debt_type === 'loan_owed_to_me';
                  return `
                    <div class="card clickable debt-row" data-id="${esc(d.id)}" style="cursor:pointer;">
                      <div class="card-header">
                        <div>
                          <div class="card-title">
                            ${esc(d.person_name)}
                            <span class="badge ${isLoan ? 'badge-primary' : 'badge-danger'}" style="margin-left:6px;">
                              ${isLoan ? 'Owed to Me' : 'I Owe'}
                            </span>
                          </div>
                          <div class="row-sub">${d.due_date ? `Due ${esc(formatDate(d.due_date, state.settings.date_format))}` : 'No due date'}${d.notes ? ` • ${esc(d.notes)}` : ''}</div>
                        </div>
                        ${d.status === 'active' ? `<button class="btn btn-primary-soft btn-sm debt-repay-btn" data-id="${esc(d.id)}">Repay</button>` : '<span class="badge badge-neutral">Settled</span>'}
                      </div>
                      <div class="progress-track" style="margin-bottom:8px;"><div class="progress-fill" style="width:${pct}%;background:${isLoan ? 'var(--primary)' : 'var(--danger)'};"></div></div>
                      <div style="display:flex;justify-content:space-between;font-size:12px;">
                        <span class="muted">${pct}% settled</span>
                        <span class="tnum maskable" style="font-weight:700;">${esc(formatMoney(rem, d.currency, privacy))} left</span>
                      </div>
                    </div>
                  `;
                })
                .join('')
            : '<div class="card empty-state" style="grid-column:1/-1;">No debts or loans recorded.</div>'
        }
      </div>
    `;
  }

  root.innerHTML = `
    <div style="margin-bottom:18px;">
      <div class="segmented-pill">
        <button class="plan-tab-btn ${tab === 'budgets' ? 'active' : ''}" data-tab="budgets">Budgets</button>
        <button class="plan-tab-btn ${tab === 'bills' ? 'active' : ''}" data-tab="bills">Bills & Subscriptions</button>
        <button class="plan-tab-btn ${tab === 'goals' ? 'active' : ''}" data-tab="goals">Savings Goals</button>
        <button class="plan-tab-btn ${tab === 'debts' ? 'active' : ''}" data-tab="debts">Debts & Loans</button>
      </div>
    </div>
    ${subHtml}
  `;

  document.querySelectorAll('.plan-tab-btn').forEach((btn) => {
    btn.onclick = () => {
      ctx.planTab = btn.dataset.tab;
      ctx.rerender();
    };
  });

  if (tab === 'budgets') {
    document.getElementById('plan-add-budget').onclick = () => openBudgetModal(state, ctx.refresh);
    document.querySelectorAll('.budget-card').forEach((el) => {
      el.onclick = () => {
        const bp = state.budgets.find((x) => x.budget.id === el.dataset.id);
        if (bp) openBudgetModal(state, ctx.refresh, bp);
      };
    });
  } else if (tab === 'bills') {
    document.getElementById('plan-add-bill').onclick = () => openBillModal(state, ctx.refresh);
    document.getElementById('plan-run-cron').onclick = async () => {
      const count = await invoke('run_bills_cron_now');
      toast(count > 0 ? `Auto-recorded ${count} due bill(s)` : 'No auto-bills due right now', 'info');
      await ctx.refresh();
    };
    document.querySelectorAll('.bill-pay-btn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const item = state.bills.find((x) => x.bill.id === id);
        confirmBillPayment(item, btn.dataset.overdue === '1', state, ctx);
      };
    });
    document.querySelectorAll('.bill-row').forEach((el) => {
      el.onclick = () => {
        const found = state.bills.find((x) => x.bill.id === el.dataset.id);
        if (found) openBillModal(state, ctx.refresh, found);
      };
    });
  } else if (tab === 'goals') {
    document.getElementById('plan-add-goal').onclick = () => openGoalModal(state, ctx.refresh);
    document.querySelectorAll('.goal-fund-btn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const g = state.goals.find((x) => x.id === btn.dataset.id);
        if (g) openFundGoalModal(ctx.refresh, g);
      };
    });
    document.querySelectorAll('.goal-card').forEach((el) => {
      el.onclick = () => {
        const g = state.goals.find((x) => x.id === el.dataset.id);
        if (g) openGoalModal(state, ctx.refresh, g);
      };
    });
  } else if (tab === 'debts') {
    document.getElementById('plan-add-debt').onclick = () => openDebtModal(state, ctx.refresh);
    document.querySelectorAll('.debt-repay-btn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const d = state.debts.find((x) => x.id === btn.dataset.id);
        if (d) openRepayDebtModal(state, ctx.refresh, d);
      };
    });
    document.querySelectorAll('.debt-row').forEach((el) => {
      el.onclick = () => {
        const d = state.debts.find((x) => x.id === el.dataset.id);
        if (d) openDebtModal(state, ctx.refresh, d);
      };
    });
  }
}

// ============================================================================
// 4. ACCOUNTS & VAULTS
// ============================================================================
export function renderAccounts(root, state, ctx) {
  const baseCurr = state.settings.base_currency || 'BDT';
  const privacy = state.privacyMode;
  const nw = state.dashboard.net_worth;
  const active = state.accounts.filter((a) => !a.is_archived);
  const archived = state.accounts.filter((a) => a.is_archived);

  const groupedAccounts = new Map();
  for (const a of active) {
    if (!groupedAccounts.has(a.account_type)) groupedAccounts.set(a.account_type, []);
    groupedAccounts.get(a.account_type).push(a);
  }

  root.innerHTML = `
    <div class="bento-grid grid-3" style="margin-bottom:18px;">
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon">${icon('accounts')}</div>
        <div><div class="row-sub">Total Net Worth</div><div class="stat-amount tnum maskable">${esc(formatMoney(nw.net_worth, baseCurr, privacy))}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon">${icon('investment')}</div>
        <div><div class="row-sub">Total Assets</div><div class="stat-amount tnum maskable" style="color:var(--primary);">${esc(formatMoney(nw.total_assets, baseCurr, privacy))}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:14px;">
          <div class="kpi-mini-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('credit_card')}</div>
          <div><div class="row-sub">Total Liabilities</div><div class="stat-amount tnum maskable" style="color:var(--danger);">${esc(formatMoney(nw.total_liabilities, baseCurr, privacy))}</div></div>
        </div>
        <button id="acc-add-btn" class="btn btn-primary btn-sm">+ Account</button>
      </div>
    </div>

    ${Array.from(groupedAccounts.entries())
      .map(([typeKey, accs]) => {
        const typeLabel = ACCOUNT_TYPES.find((t) => t.value === typeKey)?.label || typeKey;
        return `
          <div class="group-header">
            <span class="group-header-title">${esc(typeLabel)} (${accs.length})</span>
          </div>
          <div class="bento-grid grid-2">
            ${accs
              .map(
                (a) => `
                  <div class="card clickable acc-card" data-id="${esc(a.id)}" style="cursor:pointer;border-left:3px solid ${esc(a.color)};">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                      <div style="display:flex;align-items:center;gap:12px;">
                        <div class="row-icon" style="background:${esc(a.color)}1f;color:${esc(a.color)};">${icon(a.account_type)}</div>
                        <div>
                          <div class="row-title">${esc(a.name)}</div>
                          <div class="row-sub">${esc(typeLabel)} • ${esc(a.currency)}</div>
                        </div>
                      </div>
                      <div class="stat-amount tnum maskable" style="font-size:18px;color:${a.balance < 0 ? 'var(--danger)' : 'var(--text-primary)'};">
                        ${esc(formatMoney(a.balance, a.currency, privacy))}
                      </div>
                    </div>
                    <div style="display:flex;gap:8px;justify-content:flex-end;">
                      <button class="btn btn-ghost btn-sm acc-recalc" data-id="${esc(a.id)}">Recalculate</button>
                      <button class="btn btn-ghost btn-sm acc-archive" data-id="${esc(a.id)}" data-arch="1">Archive</button>
                      <button class="btn btn-info-soft btn-sm acc-ledger" data-id="${esc(a.id)}">Ledger</button>
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        `;
      })
      .join('')}

    ${
      archived.length
        ? `<div style="margin-top:24px;">
            <div class="card-title muted" style="margin-bottom:10px;">Archived Accounts (${archived.length})</div>
            <div class="list-stack">
              ${archived
                .map(
                  (a) => `<div class="list-row">
                    <div><div class="row-title">${esc(a.name)}</div><div class="row-sub">${esc(a.currency)}</div></div>
                    <div class="row-right">
                      <span class="tnum maskable">${esc(formatMoney(a.balance, a.currency, privacy))}</span>
                      <button class="btn btn-ghost btn-sm acc-archive" data-id="${esc(a.id)}" data-arch="0">Unarchive</button>
                    </div>
                  </div>`
                )
                .join('')}
            </div>
          </div>`
        : ''
    }
  `;

  document.getElementById('acc-add-btn').onclick = () => openAccountModal(state, ctx.refresh);
  document.querySelectorAll('.acc-card').forEach((el) => {
    el.onclick = () => {
      const a = state.accounts.find((x) => x.id === el.dataset.id);
      if (a) openAccountModal(state, ctx.refresh, a);
    };
  });
  document.querySelectorAll('.acc-recalc').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      await invoke('recalculate_account_balance', { id: btn.dataset.id });
      toast('Account balance recalculated from transactions', 'success');
      await ctx.refresh();
    };
  });
  document.querySelectorAll('.acc-archive').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const is_archived = btn.dataset.arch === '1';
      await invoke('update_account', { id: btn.dataset.id, input: { is_archived } });
      toast(is_archived ? 'Account archived' : 'Account unarchived', 'info');
      await ctx.refresh();
    };
  });
  document.querySelectorAll('.acc-ledger').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      ctx.txFilter = { account_id: btn.dataset.id, limit: 50, page: 0 };
      ctx.navigate('transactions');
    };
  });
}

// ============================================================================
// 5. REPORTS & ANALYTICS
// ============================================================================
export async function renderReports(root, state, ctx) {
  const baseCurr = state.settings.base_currency || 'BDT';
  const privacy = state.privacyMode;
  const rState = ctx.reportState;
  const data = await invoke('get_reports_data', {
    year: rState.year,
    month: rState.month,
    accountId: rState.account_id || null,
  });

  const monthNames = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const cf = data.cash_flow;

  root.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <button id="rep-prev" class="btn btn-ghost btn-sm">◀</button>
        <strong style="min-width:140px;text-align:center;">${monthNames[rState.month]} ${rState.year}</strong>
        <button id="rep-next" class="btn btn-ghost btn-sm">▶</button>
      </div>
      <div class="toolbar-group">
        <select id="rep-acc" class="select" style="width:auto;">
          <option value="">All Accounts</option>
          ${state.accounts.map((a) => `<option value="${esc(a.id)}" ${rState.account_id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="card-contrast" style="margin-bottom:16px;display:flex;flex-wrap:wrap;align-items:center;gap:28px;">
      ${renderDonutChart(data.category_breakdown, cf.expense, baseCurr, privacy)}
      <div class="bento-grid grid-2" style="flex:1;min-width:260px;gap:14px;">
        <div><div style="opacity:0.7;font-size:12px;">Earned</div><div class="stat-amount tnum maskable">${esc(formatMoney(cf.income, baseCurr, privacy))}</div></div>
        <div><div style="opacity:0.7;font-size:12px;">Spent</div><div class="stat-amount tnum maskable">${esc(formatMoney(cf.expense, baseCurr, privacy))}</div></div>
        <div><div style="opacity:0.7;font-size:12px;">Net Available</div><div class="stat-amount tnum maskable">${esc(formatMoney(cf.net_delta, baseCurr, privacy))}</div></div>
        <div><div style="opacity:0.7;font-size:12px;">Savings Rate</div><div class="stat-amount tnum">${cf.savings_rate}%</div></div>
      </div>
    </div>

    <div class="bento-grid grid-2" style="margin-bottom:16px;">
      <div class="card">
        <div class="card-header"><span class="card-title">Weekly Spending Flow</span></div>
        ${renderDualBarChart(data.weekly_flow, 'label', baseCurr, privacy)}
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">6-Month Trajectory</span></div>
        ${renderDualBarChart(data.monthly_trends, 'month_name', baseCurr, privacy)}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Category Breakdown (click to drill down)</span></div>
      <div class="bento-grid grid-2">
        ${
          data.category_breakdown.length
            ? data.category_breakdown
                .map(
                  (c) => `<div class="list-row clickable rep-cat-row" data-id="${esc(c.category_id)}" style="flex-direction:column;align-items:stretch;gap:8px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <div class="row-left">
                        <span class="tag-dot" style="width:11px;height:11px;background:${esc(c.category_color)};"></span>
                        <div>
                          <div class="row-title">${esc(c.category_name)}</div>
                          <div class="row-sub">${c.percentage}% of spending</div>
                        </div>
                      </div>
                      <div class="tnum maskable" style="font-weight:700;">${esc(formatMoney(c.total, baseCurr, privacy))}</div>
                    </div>
                    <div class="progress-track" style="height:5px;"><div class="progress-fill" style="width:${Math.min(100, c.percentage)}%;background:${esc(c.category_color)};"></div></div>
                  </div>`
                )
                .join('')
            : '<div class="muted">No expenses in this period.</div>'
        }
      </div>
    </div>
  `;

  document.getElementById('rep-prev').onclick = () => {
    if (rState.month === 1) { rState.month = 12; rState.year -= 1; } else { rState.month -= 1; }
    ctx.rerender();
  };
  document.getElementById('rep-next').onclick = () => {
    if (rState.month === 12) { rState.month = 1; rState.year += 1; } else { rState.month += 1; }
    ctx.rerender();
  };
  document.getElementById('rep-acc').onchange = (e) => {
    rState.account_id = e.target.value;
    ctx.rerender();
  };
  document.querySelectorAll('.rep-cat-row').forEach((row) => {
    row.onclick = () => {
      const ym = `${rState.year}-${String(rState.month).padStart(2, '0')}`;
      ctx.txFilter = {
        category_id: row.dataset.id === 'uncategorized' ? null : row.dataset.id,
        account_id: rState.account_id || null,
        start_date: `${ym}-01`,
        end_date: `${ym}-31`,
        limit: 100,
        page: 0,
      };
      ctx.navigate('transactions');
    };
  });
}

// ============================================================================
// 6. SHOPPING LIST
// ============================================================================
export function renderShopping(root, state, ctx) {
  const baseCurr = state.settings.base_currency || 'BDT';
  const rates = state.exchange_rates?.rates;
  const privacy = state.privacyMode;
  const filter = ctx.shoppingFilter || 'all';

  const remainingEst = state.shopping_list
    .filter((i) => !i.is_checked && i.estimated_price)
    .reduce((s, i) => s + convertCurrency(i.estimated_price, i.currency || baseCurr, baseCurr, rates), 0);

  const items = state.shopping_list.filter((i) => {
    if (filter === 'todo') return !i.is_checked;
    if (filter === 'done') return i.is_checked;
    return true;
  });

  const todoCount = state.shopping_list.filter((i) => !i.is_checked).length;
  const doneCount = state.shopping_list.filter((i) => i.is_checked).length;

  root.innerHTML = `
    <div class="bento-grid grid-3" style="margin-bottom:16px;">
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon">${icon('shopping')}</div>
        <div><div class="row-sub">Estimated Remaining</div><div class="stat-amount tnum maskable">${esc(formatMoney(remainingEst, baseCurr, privacy))}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;">
        <div class="kpi-mini-icon" style="background:var(--warning-soft);color:var(--warning);">${icon('shopping')}</div>
        <div><div class="row-sub">Items To Buy</div><div class="stat-amount tnum">${todoCount}</div></div>
      </div>
      <div class="kpi-mini-card" style="cursor:default;justify-content:space-between;">
        <div><div class="row-sub">Completed</div><div class="stat-amount tnum" style="color:var(--primary);">${doneCount}</div></div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button id="shop-clear-done" class="btn btn-ghost btn-sm">Clear Done</button>
        </div>
      </div>
    </div>

    <div class="toolbar">
      <div class="segmented-pill">
        <button class="shop-f-btn ${filter === 'all' ? 'active' : ''}" data-f="all">All (${state.shopping_list.length})</button>
        <button class="shop-f-btn ${filter === 'todo' ? 'active' : ''}" data-f="todo">To Buy (${todoCount})</button>
        <button class="shop-f-btn ${filter === 'done' ? 'active' : ''}" data-f="done">Done (${doneCount})</button>
      </div>
    </div>

    <form id="shop-quick-form" class="card" style="margin-bottom:16px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
      <input id="sq-title" class="input" style="flex:2;min-width:180px;" required placeholder="Add item (e.g. Organic Milk)" />
      <input id="sq-qty" class="input" style="width:90px;" placeholder="Qty (1)" value="1" />
      <input id="sq-price" class="input tnum" style="width:110px;" type="number" step="0.01" placeholder="Est. price" />
      <input id="sq-cat" class="input" style="width:130px;" placeholder="Aisle" value="General" />
      <select id="sq-prio" class="select" style="width:auto;">
        <option value="normal">Normal</option>
        <option value="high">High</option>
        <option value="low">Low</option>
      </select>
      <button type="submit" class="btn btn-primary btn-sm">+ Add</button>
    </form>

    <div class="list-stack">
      ${
        items.length
          ? items
              .map(
                (i) => `<div class="list-row" style="opacity:${i.is_checked ? 0.55 : 1};">
                  <div class="row-left">
                    <input type="checkbox" class="shop-cb" data-id="${esc(i.id)}" ${i.is_checked ? 'checked' : ''} style="width:17px;height:17px;cursor:pointer;" />
                    <div>
                      <div class="row-title" style="text-decoration:${i.is_checked ? 'line-through' : 'none'};">
                        ${esc(i.title)} <span class="muted" style="font-weight:400;">× ${esc(i.quantity)}</span>
                        <span class="badge ${i.priority === 'high' ? 'badge-danger' : i.priority === 'low' ? 'badge-neutral' : 'badge-info'}" style="margin-left:6px;">${esc(i.priority)}</span>
                      </div>
                      <div class="row-sub">${esc(i.category)}</div>
                    </div>
                  </div>
                  <div class="row-right">
                    ${i.estimated_price ? `<span class="tnum maskable" style="font-weight:600;">${esc(formatMoney(i.estimated_price, i.currency, privacy))}</span>` : ''}
                    <button class="btn btn-danger-soft btn-sm shop-del" data-id="${esc(i.id)}">×</button>
                  </div>
                </div>`
              )
              .join('')
          : '<div class="card empty-state">Your shopping list is empty.</div>'
      }
    </div>
  `;

  document.querySelectorAll('.shop-f-btn').forEach((b) => {
    b.onclick = () => { ctx.shoppingFilter = b.dataset.f; ctx.rerender(); };
  });
  document.getElementById('shop-clear-done').onclick = async () => {
    await invoke('clear_checked_shopping_items');
    toast('Cleared checked items', 'info');
    await ctx.refresh();
  };
  document.getElementById('shop-quick-form').onsubmit = async (e) => {
    e.preventDefault();
    const priceRaw = document.getElementById('sq-price').value;
    await invoke('create_shopping_item', {
      input: {
        title: document.getElementById('sq-title').value.trim(),
        quantity: document.getElementById('sq-qty').value.trim() || '1',
        estimated_price: priceRaw ? parseFloat(priceRaw) : null,
        currency: baseCurr,
        category: document.getElementById('sq-cat').value.trim() || 'General',
        priority: document.getElementById('sq-prio').value,
      },
    });
    await ctx.refresh();
  };
  document.querySelectorAll('.shop-cb').forEach((cb) => {
    cb.onchange = async () => {
      await invoke('toggle_shopping_item', { id: cb.dataset.id });
      await ctx.refresh();
    };
  });
  document.querySelectorAll('.shop-del').forEach((btn) => {
    btn.onclick = async () => {
      await invoke('delete_shopping_item', { id: btn.dataset.id });
      await ctx.refresh();
    };
  });
}

// ============================================================================
// 7. CATEGORIES
// ============================================================================
export function renderCategories(root, state, ctx) {
  const typeTab = ctx.catTab || 'expense';
  const list = state.categories.filter((c) => c.category_type === typeTab);

  root.innerHTML = `
    <div class="toolbar">
      <div class="segmented-pill">
        <button class="cat-tab-btn ${typeTab === 'expense' ? 'active' : ''}" data-t="expense">Expense Categories</button>
        <button class="cat-tab-btn ${typeTab === 'income' ? 'active' : ''}" data-t="income">Income Categories</button>
      </div>
      <button id="cat-add-btn" class="btn btn-primary btn-sm">+ New Category</button>
    </div>
    <div class="bento-grid grid-3">
      ${list
        .map(
          (c) => `<div class="card clickable cat-card" data-id="${esc(c.id)}" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;">
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="row-icon" style="background:${esc(c.color)}22;color:${esc(c.color)};">${esc(c.name[0].toUpperCase())}</div>
              <div>
                <div class="row-title">${esc(c.name)}</div>
                <div class="row-sub">${esc(c.category_type)}</div>
              </div>
            </div>
            <button class="btn btn-ghost btn-sm cat-ledger-btn" data-id="${esc(c.id)}">Ledger</button>
          </div>`
        )
        .join('')}
    </div>
  `;

  document.querySelectorAll('.cat-tab-btn').forEach((b) => {
    b.onclick = () => { ctx.catTab = b.dataset.t; ctx.rerender(); };
  });
  document.getElementById('cat-add-btn').onclick = () => openCategoryModal(ctx.refresh, null, typeTab);
  document.querySelectorAll('.cat-card').forEach((el) => {
    el.onclick = () => {
      const c = state.categories.find((x) => x.id === el.dataset.id);
      if (c) openCategoryModal(ctx.refresh, c);
    };
  });
  document.querySelectorAll('.cat-ledger-btn').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      ctx.txFilter = { category_id: btn.dataset.id, limit: 50, page: 0 };
      ctx.navigate('transactions');
    };
  });
}

// ============================================================================
// 8. TAGS
// ============================================================================
export function renderTags(root, state, ctx) {
  root.innerHTML = `
    <div class="toolbar">
      <div class="muted">${state.tags.length} tag(s) configured</div>
      <button id="tag-add-btn" class="btn btn-primary btn-sm">+ New Tag</button>
    </div>
    <div class="bento-grid grid-3">
      ${
        state.tags.length
          ? state.tags
              .map(
                (t) => `<div class="card clickable tag-card" data-id="${esc(t.id)}" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;">
                  <div>
                    <div class="row-title" style="display:flex;align-items:center;gap:8px;">
                      <span class="tag-dot" style="width:10px;height:10px;background:${esc(t.color)};"></span>
                      ${esc(t.name)}
                      ${t.status === 'archived' ? '<span class="badge badge-neutral">Archived</span>' : ''}
                    </div>
                    <div class="row-sub">${esc(t.note || 'No note')}</div>
                  </div>
                  <button class="btn btn-ghost btn-sm tag-ledger-btn" data-id="${esc(t.id)}">Ledger</button>
                </div>`
              )
              .join('')
          : '<div class="card empty-state" style="grid-column:1/-1;">No tags yet.</div>'
      }
    </div>
  `;

  document.getElementById('tag-add-btn').onclick = () => openTagModal(ctx.refresh);
  document.querySelectorAll('.tag-card').forEach((el) => {
    el.onclick = () => {
      const t = state.tags.find((x) => x.id === el.dataset.id);
      if (t) openTagModal(ctx.refresh, t);
    };
  });
  document.querySelectorAll('.tag-ledger-btn').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      ctx.txFilter = { tag_id: btn.dataset.id, limit: 50, page: 0 };
      ctx.navigate('transactions');
    };
  });
}

// ============================================================================
// 9. SETTINGS
// ============================================================================
export function renderSettings(root, state, ctx) {
  const s = state.settings;
  const pinEnabled = s.pin_enabled === 'true';
  const minToTray = s.minimize_to_tray !== 'false';
  const autostart = s.autostart_enabled === 'true';
  const notifications = s.notifications_enabled !== 'false';
  const cron = state.cron_status || {};
  const upd = state.update_info || {};
  const ratesUpdated = state.exchange_rates?.last_updated
    ? new Date(state.exchange_rates.last_updated).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'Cached defaults';

  root.innerHTML = `
    <div class="settings-shell">
      <!-- 1. Preferences -->
      <section class="settings-section">
        <div class="settings-section-head">
          ${icon('settings')}
          <span class="settings-section-title">Preferences</span>
        </div>
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Theme</div>
              <div class="settings-row-desc">Color palette for the interface</div>
            </div>
            <div class="settings-row-control">
              <div class="theme-pills" id="set-theme-pills">
                ${[
                  { id: 'dark', label: 'Dark', dot: '#11151e' },
                  { id: 'light', label: 'Light', dot: '#ffffff' },
                  { id: 'oled', label: 'OLED', dot: '#000000' },
                  { id: 'emerald', label: 'Emerald', dot: '#064e3b' },
                ]
                  .map(
                    (t) => `<button type="button" class="theme-pill ${(s.theme || 'dark') === t.id ? 'active' : ''}" data-theme-val="${t.id}">
                      <span class="theme-dot" style="background:${t.dot};"></span>
                      <span>${t.label}</span>
                    </button>`
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Base Currency</div>
              <div class="settings-row-desc">Rates updated: ${esc(ratesUpdated)}</div>
            </div>
            <div class="settings-row-control">
              <select id="set-currency" class="select">
                ${CURRENCIES.map((c) => `<option value="${c.code}" ${(s.base_currency || 'BDT') === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
              </select>
              <button id="set-refresh-rates" class="btn btn-ghost btn-sm" title="Refresh exchange rates" aria-label="Refresh exchange rates">${icon('refresh')}</button>
            </div>
          </div>

          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Date Format</div>
              <div class="settings-row-desc">Display format across tables and charts</div>
            </div>
            <div class="settings-row-control">
              <select id="set-datefmt" class="select">
                <option value="YYYY-MM-DD" ${(s.date_format || 'YYYY-MM-DD') === 'YYYY-MM-DD' ? 'selected' : ''}>YYYY-MM-DD</option>
                <option value="DD/MM/YYYY" ${s.date_format === 'DD/MM/YYYY' ? 'selected' : ''}>DD/MM/YYYY</option>
                <option value="MM/DD/YYYY" ${s.date_format === 'MM/DD/YYYY' ? 'selected' : ''}>MM/DD/YYYY</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. Security -->
      <section class="settings-section">
        <div class="settings-section-head">
          ${icon('lock')}
          <span class="settings-section-title">Security</span>
        </div>
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Master PIN Lock</div>
              <div class="settings-row-desc">${pinEnabled ? 'Protected with Argon2id PIN' : 'No PIN required on launch'}</div>
            </div>
            <div class="settings-row-control">
              <span class="badge ${pinEnabled ? 'badge-primary' : 'badge-neutral'}">${pinEnabled ? 'On' : 'Off'}</span>
              <button id="set-pin-btn" class="btn ${pinEnabled ? 'btn-danger-soft' : 'btn-primary-soft'} btn-sm">
                ${pinEnabled ? 'Disable' : 'Enable'}
              </button>
            </div>
          </div>

          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Auto-Lock Timeout</div>
              <div class="settings-row-desc">Lock app automatically when idle or hidden</div>
            </div>
            <div class="settings-row-control">
              <select id="set-autolock" class="select">
                <option value="never" ${(s.auto_lock_timeout || 'never') === 'never' ? 'selected' : ''}>Never</option>
                <option value="instant" ${s.auto_lock_timeout === 'instant' ? 'selected' : ''}>Instant (on hide)</option>
                <option value="1m" ${s.auto_lock_timeout === '1m' ? 'selected' : ''}>1 Minute Idle</option>
                <option value="3m" ${s.auto_lock_timeout === '3m' ? 'selected' : ''}>3 Minutes Idle</option>
                <option value="5m" ${s.auto_lock_timeout === '5m' ? 'selected' : ''}>5 Minutes Idle</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      <!-- 3. Background & Notifications -->
      <section class="settings-section">
        <div class="settings-section-head">
          ${icon('refresh')}
          <span class="settings-section-title">Background &amp; Notifications</span>
        </div>
        <div class="settings-card">
          <label class="settings-row" style="cursor:pointer;">
            <div class="settings-row-info">
              <div class="settings-row-title">Minimize to System Tray</div>
              <div class="settings-row-desc">Keep bills, exchange rates, and Drive sync running on close</div>
            </div>
            <span class="toggle-switch">
              <input id="set-tray" type="checkbox" ${minToTray ? 'checked' : ''} />
              <span class="toggle-slider"></span>
            </span>
          </label>

          <label class="settings-row" style="cursor:pointer;">
            <div class="settings-row-info">
              <div class="settings-row-title">Launch at Startup</div>
              <div class="settings-row-desc">Start minimized in the background on system login</div>
            </div>
            <span class="toggle-switch">
              <input id="set-autostart" type="checkbox" ${autostart ? 'checked' : ''} />
              <span class="toggle-slider"></span>
            </span>
          </label>

          <label class="settings-row" style="cursor:pointer;">
            <div class="settings-row-info">
              <div class="settings-row-title">Desktop Notifications</div>
              <div class="settings-row-desc">Alerts for auto-recorded bills and available updates</div>
            </div>
            <span class="toggle-switch">
              <input id="set-notifs" type="checkbox" ${notifications ? 'checked' : ''} />
              <span class="toggle-slider"></span>
            </span>
          </label>

          <div class="settings-meta-strip">
            <span>Bills: ${esc(cron.last_bills_check || 'Pending')}</span>
            <span>Rates: ${esc(cron.last_rates_check || 'Pending')}</span>
            <span>Drive: ${esc(cron.last_gdrive_check || 'Pending')}</span>
          </div>
        </div>
      </section>

      <!-- 4. Cloud & Data -->
      <section class="settings-section">
        <div class="settings-section-head">
          ${icon('cloud')}
          <span class="settings-section-title">Cloud &amp; Data</span>
        </div>
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Google Drive Sync</div>
              <div class="settings-row-desc">Sync ledger snapshots across Desktop and Android</div>
            </div>
            <div class="settings-row-control">
              <button id="set-gdrive" class="btn btn-info-soft btn-sm">Manage</button>
            </div>
          </div>

          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Database Location</div>
              <div class="settings-row-desc" title="${esc(state.db_path)}">${esc(state.db_path)}</div>
            </div>
            <div class="settings-row-control">
              <button id="set-db-path" class="btn btn-ghost btn-sm">Change</button>
            </div>
          </div>

          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Export Folder</div>
              <div class="settings-row-desc" title="${esc(state.export_path)}">${esc(state.export_path)}</div>
            </div>
            <div class="settings-row-control">
              <button id="set-exp-path" class="btn btn-ghost btn-sm">Change</button>
            </div>
          </div>

          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Backup &amp; Portability</div>
              <div class="settings-row-desc">Export or restore your full ledger locally</div>
            </div>
            <div class="settings-row-control" style="flex-wrap:wrap;">
              <button id="set-exp-json" class="btn btn-primary-soft btn-sm">Export JSON</button>
              <button id="set-imp-json" class="btn btn-ghost btn-sm">Import JSON</button>
              <button id="set-exp-csv" class="btn btn-ghost btn-sm">Export CSV</button>
            </div>
          </div>
        </div>
      </section>

      <!-- 5. Danger Zone -->
      <section class="settings-section">
        <div class="settings-section-head">
          <span class="settings-section-title" style="color:var(--danger);">Danger Zone</span>
        </div>
        <div class="settings-card danger">
          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">Reset &amp; Load Demo Data</div>
              <div class="settings-row-desc">Replaces all current accounts, budgets, and transactions with sample data</div>
            </div>
            <div class="settings-row-control">
              <button id="set-demo" class="btn btn-danger-soft btn-sm">Reset Data</button>
            </div>
          </div>
        </div>
      </section>

      <!-- 6. About & Updates -->
      <section class="settings-section">
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-row-info">
              <div class="settings-row-title">urpwallet Desktop v${esc(state.app_version)}</div>
              <div class="settings-row-desc">
                ${upd.has_update ? `Update v${esc(upd.latest_version)} is available` : `Up to date${upd.latest_version ? ` (latest: v${esc(upd.latest_version)})` : ''}`}
              </div>
            </div>
            <div class="settings-row-control">
              ${upd.has_update && upd.release_url ? `<button id="set-open-rel" class="btn btn-primary btn-sm">Download v${esc(upd.latest_version)}</button>` : ''}
              <button id="set-check-upd" class="btn btn-ghost btn-sm">Check Updates</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;

  document.querySelectorAll('#set-theme-pills .theme-pill').forEach((btn) => {
    btn.onclick = async () => {
      const val = btn.dataset.themeVal;
      await invoke('set_setting', { key: 'theme', value: val });
      document.documentElement.setAttribute('data-theme', val);
      await ctx.refresh();
    };
  });
  document.getElementById('set-currency').onchange = async (e) => {
    await invoke('set_setting', { key: 'base_currency', value: e.target.value });
    await ctx.refresh();
  };
  document.getElementById('set-datefmt').onchange = async (e) => {
    await invoke('set_setting', { key: 'date_format', value: e.target.value });
    await ctx.refresh();
  };
  document.getElementById('set-autolock').onchange = async (e) => {
    await invoke('set_setting', { key: 'auto_lock_timeout', value: e.target.value });
    await ctx.refresh();
  };
  document.getElementById('set-refresh-rates').onclick = async () => {
    toast('Fetching live exchange rates...', 'info');
    await invoke('refresh_exchange_rates_now');
    toast('Exchange rates updated', 'success');
    await ctx.refresh();
  };
  document.getElementById('set-tray').onchange = async (e) => {
    await invoke('set_setting', { key: 'minimize_to_tray', value: e.target.checked ? 'true' : 'false' });
    await ctx.refresh();
  };
  document.getElementById('set-autostart').onchange = async (e) => {
    try {
      await invoke('set_autostart', { enabled: e.target.checked });
      toast(e.target.checked ? 'Autostart enabled' : 'Autostart disabled', 'success');
    } catch (err) {
      toast(String(err), 'error');
    }
    await ctx.refresh();
  };
  document.getElementById('set-notifs').onchange = async (e) => {
    await invoke('set_setting', { key: 'notifications_enabled', value: e.target.checked ? 'true' : 'false' });
    await ctx.refresh();
  };

  document.getElementById('set-pin-btn').onclick = () => {
    openPinSetupModal(ctx.refresh, pinEnabled);
  };

  document.getElementById('set-db-path').onclick = async () => {
    const p = await invoke('pick_database_path');
    if (p) {
      await invoke('switch_database', { newPath: p, copyExisting: true });
      toast('Switched database path', 'success');
      await ctx.refresh();
    }
  };
  document.getElementById('set-exp-path').onclick = async () => {
    const p = await invoke('pick_export_path');
    if (p) {
      toast('Export folder updated', 'success');
      await ctx.refresh();
    }
  };
  document.getElementById('set-gdrive').onclick = () => openGDriveModal(ctx.refresh);
  document.getElementById('set-exp-json').onclick = async () => {
    try {
      const path = await invoke('export_json_backup');
      toast(`Exported backup to ${path}`, 'success');
    } catch (e) { if (!String(e).includes('cancelled')) toast(String(e), 'error'); }
  };
  document.getElementById('set-imp-json').onclick = async () => {
    try {
      await invoke('import_json_backup');
      toast('Backup imported successfully', 'success');
      await ctx.refresh();
    } catch (e) { if (!String(e).includes('cancelled')) toast(String(e), 'error'); }
  };
  document.getElementById('set-exp-csv').onclick = async () => {
    try {
      const path = await invoke('export_csv_transactions');
      toast(`Exported CSV to ${path}`, 'success');
    } catch (e) { if (!String(e).includes('cancelled')) toast(String(e), 'error'); }
  };
  document.getElementById('set-demo').onclick = () => {
    openConfirmModal({
      title: 'Reset & Load Demo Data',
      message: 'This will replace all existing ledger data with sample demo accounts, budgets, bills, goals, and transactions.',
      confirmLabel: 'Reset & Load Demo',
      onConfirm: async () => {
        await invoke('reset_and_seed_demo');
        toast('Demo data loaded', 'success');
        await ctx.refresh();
      },
    });
  };
  document.getElementById('set-check-upd').onclick = async () => {
    const info = await invoke('check_updates_now');
    toast(info.has_update ? `Update v${info.latest_version} available!` : 'You are on the latest version', 'info');
    await ctx.refresh();
  };
  const openRelBtn = document.getElementById('set-open-rel');
  if (openRelBtn) {
    openRelBtn.onclick = () => invoke('open_external_url', { url: upd.release_url });
  }
}
