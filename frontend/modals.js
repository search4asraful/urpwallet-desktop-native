import { closeActivePopover, enhanceAllControls, enhanceAmountCalc } from './controls.js';
import { icon } from './icons.js';
import {
  ACCOUNT_TYPES,
  CURRENCIES,
  PAYMENT_TYPES,
  SWATCH_COLORS,
  currencySymbol,
  esc,
  evalArithmetic,
  formatDate,
  formatMoney,
  invoke,
  nowTimeHm,
  toast,
  todayIso,
} from './utils.js';

function showModal(html) {
  closeActivePopover();
  const backdrop = document.getElementById('modal-backdrop');
  const container = document.getElementById('modal-container');
  container.innerHTML = html;
  enhanceAllControls(container);
  backdrop.classList.remove('hidden');
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeModal();
  };
}

export function closeModal() {
  closeActivePopover();
  const backdrop = document.getElementById('modal-backdrop');
  const container = document.getElementById('modal-container');
  backdrop.classList.add('hidden');
  container.innerHTML = '';
}

export function openConfirmModal({ title, message, confirmLabel = 'Confirm', danger = true, onConfirm }) {
  showModal(`
    <div class="modal-header">
      <div class="modal-title">${esc(title)}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <p class="muted" style="line-height:1.55;">${esc(message)}</p>
    <div class="modal-footer">
      <button class="btn btn-ghost" id="m-cancel">Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="m-confirm">${esc(confirmLabel)}</button>
    </div>
  `);
  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.getElementById('m-confirm').onclick = async () => {
    closeModal();
    await onConfirm();
  };
}

function findDefaultCashAccount(accounts) {
  return (
    accounts.find((a) => a.account_type === 'cash') ||
    accounts.find((a) => /\bcash\b/i.test(a.name)) ||
    accounts[0] ||
    null
  );
}

export function openTransactionModal(state, refresh, initialType = 'expense', existing = null) {
  const tx = existing?.transaction || null;
  let txType = tx ? tx.tx_type : initialType;
  const activeAccounts = state.accounts.filter((a) => !a.is_archived);
  const selectedTags = new Set(tx?.tag_ids || []);
  let showMore = Boolean(
    tx &&
      ((tx.payment_type && tx.payment_type !== 'cash') ||
        tx.status === 'pending' ||
        tx.warranty_in_month > 0 ||
        selectedTags.size > 0)
  );

  const defaultCash = findDefaultCashAccount(activeAccounts);
  const draft = {
    amount: tx ? String(tx.amount) : '',
    accountId: tx?.account_id || defaultCash?.id || '',
    toAccountId: tx?.to_account_id || activeAccounts.find((a) => a.id !== (tx?.account_id || defaultCash?.id))?.id || '',
    categoryId: tx?.category_id || '',
    payee: tx?.payee || '',
    date: tx?.date || todayIso(),
    time: tx?.time || nowTimeHm(),
    note: tx?.note || '',
    paymentType: tx?.payment_type || 'cash',
    status: tx?.status || 'cleared',
    warranty: String(tx?.warranty_in_month || 0),
  };

  const syncDraftFromDom = () => {
    const g = (id) => document.getElementById(id);
    if (g('tx-amount')) draft.amount = g('tx-amount').value;
    if (g('tx-account')) draft.accountId = g('tx-account').value;
    if (g('tx-to-account')) draft.toAccountId = g('tx-to-account').value;
    if (g('tx-category')) draft.categoryId = g('tx-category').value;
    if (g('tx-payee')) draft.payee = g('tx-payee').value;
    if (g('tx-date')) draft.date = g('tx-date').value;
    if (g('tx-time')) draft.time = g('tx-time').value;
    if (g('tx-note')) draft.note = g('tx-note').value;
    if (g('tx-payment-type')) draft.paymentType = g('tx-payment-type').value;
    if (g('tx-status')) draft.status = g('tx-status').value;
    if (g('tx-warranty')) draft.warranty = g('tx-warranty').value;
  };

  const ensureDistinctTransferAccounts = (prevFrom = null) => {
    if (txType !== 'transfer') return;
    if (!draft.toAccountId || draft.toAccountId === draft.accountId) {
      if (prevFrom && prevFrom !== draft.accountId && activeAccounts.some((a) => a.id === prevFrom)) {
        draft.toAccountId = prevFrom;
      } else {
        draft.toAccountId = activeAccounts.find((a) => a.id !== draft.accountId)?.id || '';
      }
    }
  };
  ensureDistinctTransferAccounts();

  const renderBody = () => {
    const filteredCats = state.categories.filter((c) => c.category_type === (txType === 'income' ? 'income' : 'expense'));
    const activeTags = state.tags.filter((t) => t.status === 'active' || selectedTags.has(t.id));
    const currentAcc = activeAccounts.find((a) => a.id === draft.accountId) || activeAccounts[0];
    const currSym = currencySymbol(currentAcc?.currency || state.settings.base_currency || 'BDT');
    const typeTitle = tx ? 'Edit Transaction' : txType === 'income' ? 'New Income' : txType === 'transfer' ? 'New Transfer' : 'New Expense';
    const toAccounts = activeAccounts.filter((a) => a.id !== draft.accountId);

    showModal(`
      <div class="tx-m-head">
        <div class="tx-m-title">${typeTitle}</div>
        <button class="topbar-icon-btn" id="m-close" title="Close">${icon('close')}</button>
      </div>

      <div class="tx-m-type-bar" role="tablist">
        <button type="button" class="tx-m-type-btn is-expense ${txType === 'expense' ? 'active' : ''}" data-type="expense">Expense</button>
        <button type="button" class="tx-m-type-btn is-income ${txType === 'income' ? 'active' : ''}" data-type="income">Income</button>
        <button type="button" class="tx-m-type-btn is-transfer ${txType === 'transfer' ? 'active' : ''}" data-type="transfer">Transfer</button>
      </div>

      <form id="tx-form" class="tx-m-form">
        <div class="tx-m-amount-card" id="tx-amount-group">
          <div class="tx-m-amount-row">
            <span id="tx-curr-sym" class="tx-m-curr">${esc(currSym)}</span>
            <input id="tx-amount" data-kind="math" class="tx-m-amount-input tnum" type="text" required value="${esc(draft.amount)}" placeholder="0.00" autofocus />
            <button type="button" id="tx-calc-toggle" class="tx-m-calc-btn" title="Calculator Keypad">Calc</button>
          </div>
          <div id="tx-amount-preview" class="tx-m-amount-preview"></div>
        </div>

        <div class="tx-m-grid">
          <div class="tx-m-field">
            <label class="tx-m-label">${txType === 'transfer' ? 'From Account' : 'Account'}</label>
            <select id="tx-account" class="select" required>
              ${activeAccounts.map((a) => `<option value="${esc(a.id)}" ${draft.accountId === a.id ? 'selected' : ''}>${esc(a.name)} (${esc(a.currency)})</option>`).join('')}
            </select>
          </div>

          ${
            txType === 'transfer'
              ? `<div class="tx-m-field">
                  <label class="tx-m-label">To Account</label>
                  <select id="tx-to-account" class="select" required>
                    ${toAccounts.map((a) => `<option value="${esc(a.id)}" ${draft.toAccountId === a.id ? 'selected' : ''}>${esc(a.name)} (${esc(a.currency)})</option>`).join('')}
                  </select>
                </div>`
              : `<div class="tx-m-field">
                  <label class="tx-m-label">Category</label>
                  <select id="tx-category" class="select">
                    <option value="">Uncategorized</option>
                    ${filteredCats.map((c) => `<option value="${esc(c.id)}" ${draft.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                  </select>
                </div>`
          }

          <div class="tx-m-field">
            <label class="tx-m-label">Date</label>
            <input id="tx-date" class="input" type="date" value="${esc(draft.date)}" required />
          </div>

          <div class="tx-m-field">
            <label class="tx-m-label">Time</label>
            <input id="tx-time" class="input" type="time" value="${esc(draft.time)}" />
          </div>

          <div class="tx-m-field">
            <label class="tx-m-label">Payee / Merchant</label>
            <input id="tx-payee" class="input" list="payee-suggestions" value="${esc(draft.payee)}" placeholder="e.g. Whole Foods" />
            <datalist id="payee-suggestions">
              ${(state.payees || []).map((p) => `<option value="${esc(p)}">`).join('')}
            </datalist>
          </div>

          <div class="tx-m-field">
            <label class="tx-m-label">Note</label>
            <input id="tx-note" class="input" type="text" value="${esc(draft.note)}" placeholder="Optional note..." />
          </div>
        </div>

        <button type="button" id="tx-more-toggle" class="tx-m-more-btn">
          <span>${showMore ? 'Hide extra options' : 'More options (method, status, warranty, tags)'}</span>
        </button>

        <div id="tx-more-section" class="tx-m-more ${showMore ? '' : 'hidden'}">
          <div class="tx-m-grid-3">
            <div class="tx-m-field">
              <label class="tx-m-label">Payment Method</label>
              <select id="tx-payment-type" class="select">
                ${PAYMENT_TYPES.map((p) => `<option value="${esc(p.value)}" ${draft.paymentType === p.value ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
              </select>
            </div>
            <div class="tx-m-field">
              <label class="tx-m-label">Status</label>
              <select id="tx-status" class="select">
                <option value="cleared" ${draft.status === 'cleared' ? 'selected' : ''}>Cleared</option>
                <option value="pending" ${draft.status === 'pending' ? 'selected' : ''}>Pending</option>
              </select>
            </div>
            <div class="tx-m-field">
              <label class="tx-m-label">Warranty (Mo)</label>
              <input id="tx-warranty" data-kind="digits" class="input tnum" type="text" maxlength="3" value="${esc(draft.warranty)}" />
            </div>
          </div>

          ${
            activeTags.length
              ? `<div class="tx-m-field" style="margin-top:10px;">
                  <label class="tx-m-label">Tags</label>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                    ${activeTags
                      .map(
                        (t) => `<button type="button" class="tag-chip tx-tag-btn" data-id="${esc(t.id)}" style="cursor:pointer;${selectedTags.has(t.id) ? `border-color:${esc(t.color)};background:${esc(t.color)}22;` : ''}">
                          <span class="tag-dot" style="background:${esc(t.color)}"></span>${esc(t.name)}
                        </button>`
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }
        </div>

        <div class="tx-m-footer">
          ${tx ? `<button type="button" class="btn btn-danger-soft btn-sm" id="tx-delete" style="margin-right:auto;">Delete</button>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" id="m-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${tx ? 'Save Changes' : 'Save'}</button>
        </div>
      </form>
    `);

    document.getElementById('m-close').onclick = closeModal;
    document.getElementById('m-cancel').onclick = closeModal;

    document.querySelectorAll('.tx-m-type-btn').forEach((btn) => {
      btn.onclick = () => {
        syncDraftFromDom();
        txType = btn.dataset.type;
        ensureDistinctTransferAccounts();
        renderBody();
      };
    });

    document.getElementById('tx-account').onchange = (e) => {
      const prevFrom = draft.accountId;
      syncDraftFromDom();
      draft.accountId = e.target.value;
      if (txType === 'transfer') {
        ensureDistinctTransferAccounts(prevFrom);
        renderBody();
      } else {
        const acc = activeAccounts.find((a) => a.id === draft.accountId);
        if (acc) {
          const symEl = document.getElementById('tx-curr-sym');
          if (symEl) symEl.textContent = currencySymbol(acc.currency);
        }
      }
    };

    const toAccEl = document.getElementById('tx-to-account');
    if (toAccEl) {
      toAccEl.onchange = (e) => {
        syncDraftFromDom();
        draft.toAccountId = e.target.value;
      };
    }

    document.getElementById('tx-more-toggle').onclick = () => {
      showMore = !showMore;
      const sec = document.getElementById('tx-more-section');
      const btn = document.getElementById('tx-more-toggle');
      sec.classList.toggle('hidden', !showMore);
      btn.querySelector('span').textContent = showMore
        ? 'Hide extra options'
        : 'More options (method, status, warranty, tags)';
    };

    document.querySelectorAll('.tx-tag-btn').forEach((btn) => {
      btn.onclick = () => {
        syncDraftFromDom();
        const id = btn.dataset.id;
        if (selectedTags.has(id)) selectedTags.delete(id);
        else selectedTags.add(id);
        renderBody();
      };
    });

    const amtInput = document.getElementById('tx-amount');
    const amtPreview = document.getElementById('tx-amount-preview');
    const calcPad = enhanceAmountCalc(amtInput, document.getElementById('tx-amount-group'));
    document.getElementById('tx-calc-toggle').onclick = () => {
      calcPad.classList.toggle('hidden');
    };
    amtInput.oninput = () => {
      const val = evalArithmetic(amtInput.value);
      amtPreview.textContent = Number.isFinite(val) ? `= ${val}` : '';
    };

    if (tx) {
      document.getElementById('tx-delete').onclick = () => {
        openConfirmModal({
          title: 'Delete Transaction',
          message: 'Delete this transaction and revert its account balance impact?',
          confirmLabel: 'Delete',
          onConfirm: async () => {
            await invoke('delete_transaction', { id: tx.id });
            toast('Transaction deleted', 'success');
            await refresh();
          },
        });
      };
    }

    document.getElementById('tx-form').onsubmit = async (e) => {
      e.preventDefault();
      const amount = evalArithmetic(amtInput.value);
      if (!Number.isFinite(amount) || amount <= 0) {
        toast('Please enter a valid positive amount', 'error');
        return;
      }
      const account_id = document.getElementById('tx-account').value;
      const to_account_id = txType === 'transfer' ? document.getElementById('tx-to-account').value : null;
      if (txType === 'transfer' && account_id === to_account_id) {
        toast('Source and destination accounts must be different', 'error');
        return;
      }
      const category_id = txType === 'transfer' ? null : (document.getElementById('tx-category').value || null);
      const date = document.getElementById('tx-date').value;
      const time = document.getElementById('tx-time').value || null;
      const payee = document.getElementById('tx-payee').value.trim() || null;
      const note = document.getElementById('tx-note').value.trim() || null;
      const payment_type = document.getElementById('tx-payment-type').value;
      const status = document.getElementById('tx-status').value;
      const warranty_in_month = parseInt(document.getElementById('tx-warranty').value || '0', 10) || 0;
      const tag_ids = Array.from(selectedTags);

      try {
        if (tx) {
          await invoke('update_transaction', {
            id: tx.id,
            input: {
              account_id,
              to_account_id,
              category_id,
              tx_type: txType,
              amount,
              date,
              time,
              payee,
              note,
              payment_type,
              status,
              warranty_in_month,
              tag_ids,
            },
          });
          toast('Transaction updated', 'success');
        } else {
          await invoke('create_transaction', {
            input: {
              account_id,
              to_account_id,
              category_id,
              tx_type: txType,
              amount,
              date,
              time,
              payee,
              note,
              payment_type,
              status,
              warranty_in_month,
              tag_ids,
            },
          });
          toast('Transaction recorded', 'success');
        }
        closeModal();
        await refresh();
      } catch (err) {
        toast(String(err), 'error');
      }
    };
  };

  renderBody();
}

export function openAccountModal(state, refresh, existing = null) {
  let color = existing?.color || '#10B981';
  const baseCurr = state.settings.base_currency || 'BDT';

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${existing ? 'Edit Account' : 'New Account'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="acc-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Account Name</label>
        <input id="acc-name" class="input" required value="${esc(existing?.name || '')}" placeholder="e.g. bKash, Chase Checking" />
      </div>
      <div class="form-group">
        <label class="form-label">Account Type</label>
        <select id="acc-type" class="select">
          ${ACCOUNT_TYPES.map((t) => `<option value="${t.value}" ${(existing?.account_type || 'bank') === t.value ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Currency</label>
        <select id="acc-curr" class="select">
          ${CURRENCIES.map((c) => `<option value="${c.code}" ${(existing?.currency || baseCurr) === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Initial Balance</label>
        <input id="acc-initial" class="input tnum" type="number" step="0.01" value="${existing ? existing.initial_balance : 0}" />
      </div>
      <div class="form-group">
        <label class="form-label">Current Balance</label>
        <input id="acc-balance" class="input tnum" type="number" step="0.01" value="${existing ? existing.balance : 0}" />
      </div>
      <div class="form-group full">
        <label class="form-label">Color</label>
        <div class="swatch-row">
          ${SWATCH_COLORS.map((c) => `<button type="button" class="swatch ${color === c ? 'selected' : ''}" data-color="${c}" style="background:${c};"></button>`).join('')}
        </div>
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${existing ? `<button type="button" class="btn btn-danger-soft" id="acc-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Create Account'}</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.querySelectorAll('.swatch').forEach((s) => {
    s.onclick = () => {
      color = s.dataset.color;
      document.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('selected', x === s));
    };
  });

  if (existing) {
    document.getElementById('acc-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Account',
        message: `Delete "${existing.name}" and all its associated transactions?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          await invoke('delete_account', { id: existing.id });
          toast('Account deleted', 'success');
          await refresh();
        },
      });
    };
  }

  document.getElementById('acc-form').onsubmit = async (e) => {
    e.preventDefault();
    const name = document.getElementById('acc-name').value.trim();
    const account_type = document.getElementById('acc-type').value;
    const currency = document.getElementById('acc-curr').value;
    const initial_balance = parseFloat(document.getElementById('acc-initial').value || '0') || 0;
    const balance = parseFloat(document.getElementById('acc-balance').value || '0') || 0;

    try {
      if (existing) {
        await invoke('update_account', {
          id: existing.id,
          input: { name, account_type, currency, initial_balance, balance, color },
        });
        toast('Account updated', 'success');
      } else {
        await invoke('create_account', {
          input: { name, account_type, currency, initial_balance, balance: balance || initial_balance, color },
        });
        toast('Account created', 'success');
      }
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openBudgetModal(state, refresh, existing = null) {
  const b = existing?.budget || null;
  const baseCurr = state.settings.base_currency || 'BDT';
  const selectedCats = new Set(b?.category_ids?.length ? b.category_ids : b?.category_id ? [b.category_id] : []);
  const expenseCats = state.categories.filter((c) => c.category_type === 'expense');
  const today = todayIso();
  const ym = today.slice(0, 7);

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${b ? 'Edit Budget' : 'New Budget'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="budget-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Budget Name</label>
        <input id="b-name" class="input" required value="${esc(b?.name || '')}" placeholder="e.g. Monthly Groceries" />
      </div>
      <div class="form-group">
        <label class="form-label">Amount</label>
        <input id="b-amount" class="input tnum" type="number" step="0.01" required value="${b ? b.amount : ''}" />
      </div>
      <div class="form-group">
        <label class="form-label">Period</label>
        <select id="b-period" class="select">
          <option value="monthly" ${(b?.period || 'monthly') === 'monthly' ? 'selected' : ''}>Monthly</option>
          <option value="weekly" ${b?.period === 'weekly' ? 'selected' : ''}>Weekly</option>
          <option value="yearly" ${b?.period === 'yearly' ? 'selected' : ''}>Yearly</option>
          <option value="one_time" ${b?.period === 'one_time' ? 'selected' : ''}>One Time</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Start Date</label>
        <input id="b-start" class="input" type="date" required value="${esc(b?.start_date || `${ym}-01`)}" />
      </div>
      <div class="form-group">
        <label class="form-label">End Date</label>
        <input id="b-end" class="input" type="date" required value="${esc(b?.end_date || `${ym}-31`)}" />
      </div>
      <div class="form-group full">
        <label class="form-label">Categories (leave empty to track all expenses)</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px;max-height:140px;overflow-y:auto;">
          ${expenseCats
            .map(
              (c) => `<label class="tag-chip" style="cursor:pointer;">
                <input type="checkbox" class="b-cat-cb" value="${esc(c.id)}" ${selectedCats.has(c.id) ? 'checked' : ''} />
                <span>${esc(c.name)}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${b ? `<button type="button" class="btn btn-danger-soft" id="b-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${b ? 'Save Changes' : 'Create Budget'}</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;

  if (b) {
    document.getElementById('b-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Budget',
        message: `Delete budget "${b.name}"?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          await invoke('delete_budget', { id: b.id });
          toast('Budget deleted', 'success');
          await refresh();
        },
      });
    };
  }

  document.getElementById('budget-form').onsubmit = async (e) => {
    e.preventDefault();
    const name = document.getElementById('b-name').value.trim();
    const amount = parseFloat(document.getElementById('b-amount').value);
    const period = document.getElementById('b-period').value;
    const start_date = document.getElementById('b-start').value;
    const end_date = document.getElementById('b-end').value;
    const category_ids = Array.from(document.querySelectorAll('.b-cat-cb:checked')).map((el) => el.value);

    try {
      if (b) {
        await invoke('update_budget', {
          id: b.id,
          input: { name, amount, currency: baseCurr, period, category_id: category_ids[0] || null, category_ids, start_date, end_date },
        });
        toast('Budget updated', 'success');
      } else {
        await invoke('create_budget', {
          input: { name, amount, currency: baseCurr, period, category_id: category_ids[0] || null, category_ids, start_date, end_date },
        });
        toast('Budget created', 'success');
      }
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openBillModal(state, refresh, existing = null) {
  const b = existing?.bill || null;
  const activeAccounts = state.accounts.filter((a) => !a.is_archived);
  const defaultBillAccId = b?.account_id || findDefaultCashAccount(activeAccounts)?.id || '';

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${b ? 'Edit Recurring Bill' : 'New Recurring Bill'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="bill-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Bill / Subscription Name</label>
        <input id="bill-name" class="input" required value="${esc(b?.name || '')}" placeholder="e.g. Apartment Rent, Netflix" />
      </div>
      <div class="form-group">
        <label class="form-label">Amount</label>
        <input id="bill-amount" class="input tnum" type="number" step="0.01" required value="${b ? b.amount : ''}" />
      </div>
      <div class="form-group">
        <label class="form-label">Type</label>
        <select id="bill-type" class="select">
          <option value="expense" ${(b?.bill_type || 'expense') === 'expense' ? 'selected' : ''}>Expense</option>
          <option value="income" ${b?.bill_type === 'income' ? 'selected' : ''}>Income</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Account</label>
        <select id="bill-account" class="select" required>
          ${activeAccounts.map((a) => `<option value="${esc(a.id)}" ${defaultBillAccId === a.id ? 'selected' : ''}>${esc(a.name)} (${esc(a.currency)})</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Category</label>
        <select id="bill-category" class="select">
          <option value="">Uncategorized</option>
          ${state.categories.map((c) => `<option value="${esc(c.id)}" ${b?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Frequency</label>
        <select id="bill-freq" class="select">
          <option value="daily" ${b?.frequency === 'daily' ? 'selected' : ''}>Daily</option>
          <option value="weekly" ${b?.frequency === 'weekly' ? 'selected' : ''}>Weekly</option>
          <option value="monthly" ${(b?.frequency || 'monthly') === 'monthly' ? 'selected' : ''}>Monthly</option>
          <option value="yearly" ${b?.frequency === 'yearly' ? 'selected' : ''}>Yearly</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Next Due Date</label>
        <input id="bill-date" class="input" type="date" required value="${esc(b?.next_date || todayIso())}" />
      </div>
      <div class="form-group">
        <label class="form-label">Next Due Time</label>
        <input id="bill-time" class="input" type="time" value="${esc(b?.next_time || '09:00')}" />
      </div>
      <div class="form-group">
        <label class="form-label">Payee</label>
        <input id="bill-payee" class="input" value="${esc(b?.payee || '')}" placeholder="Optional payee" />
      </div>
      <div class="form-group full" style="display:flex;flex-direction:row;gap:20px;align-items:center;padding-top:4px;">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input id="bill-auto" type="checkbox" ${b?.auto_record ? 'checked' : ''} />
          <span>Auto-Record via Background Cron</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input id="bill-active" type="checkbox" ${b ? (b.is_active ? 'checked' : '') : 'checked'} />
          <span>Active</span>
        </label>
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${b ? `<button type="button" class="btn btn-danger-soft" id="bill-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${b ? 'Save Changes' : 'Create Bill'}</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;

  if (b) {
    document.getElementById('bill-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Recurring Bill',
        message: `Delete "${b.name}"?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          await invoke('delete_bill', { id: b.id });
          toast('Bill deleted', 'success');
          await refresh();
        },
      });
    };
  }

  document.getElementById('bill-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById('bill-name').value.trim(),
      amount: parseFloat(document.getElementById('bill-amount').value),
      bill_type: document.getElementById('bill-type').value,
      account_id: document.getElementById('bill-account').value,
      category_id: document.getElementById('bill-category').value || null,
      frequency: document.getElementById('bill-freq').value,
      next_date: document.getElementById('bill-date').value,
      next_time: document.getElementById('bill-time').value || '09:00',
      payee: document.getElementById('bill-payee').value.trim() || null,
      auto_record: document.getElementById('bill-auto').checked,
      is_active: document.getElementById('bill-active').checked,
    };

    try {
      if (b) {
        await invoke('update_bill', { id: b.id, input: payload });
        toast('Bill updated', 'success');
      } else {
        await invoke('create_bill', { input: payload });
        toast('Bill created', 'success');
      }
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openGoalModal(state, refresh, existing = null) {
  let color = existing?.color || '#10B981';
  const baseCurr = state.settings.base_currency || 'BDT';

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${existing ? 'Edit Goal' : 'New Savings Goal'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="goal-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Goal Name</label>
        <input id="g-name" class="input" required value="${esc(existing?.name || '')}" placeholder="e.g. Emergency Fund" />
      </div>
      <div class="form-group">
        <label class="form-label">Target Amount</label>
        <input id="g-target" class="input tnum" type="number" step="0.01" required value="${existing ? existing.target_amount : ''}" />
      </div>
      <div class="form-group">
        <label class="form-label">Current Saved</label>
        <input id="g-current" class="input tnum" type="number" step="0.01" value="${existing ? existing.current_amount : 0}" />
      </div>
      <div class="form-group">
        <label class="form-label">Currency</label>
        <select id="g-curr" class="select">
          ${CURRENCIES.map((c) => `<option value="${c.code}" ${(existing?.currency || baseCurr) === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Deadline</label>
        <input id="g-deadline" class="input" type="date" value="${esc(existing?.deadline || '')}" />
      </div>
      <div class="form-group">
        <label class="form-label">Status</label>
        <select id="g-status" class="select">
          <option value="active" ${(existing?.status || 'active') === 'active' ? 'selected' : ''}>Active</option>
          <option value="paused" ${existing?.status === 'paused' ? 'selected' : ''}>Paused</option>
          <option value="completed" ${existing?.status === 'completed' ? 'selected' : ''}>Completed</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Color</label>
        <div class="swatch-row">
          ${SWATCH_COLORS.map((c) => `<button type="button" class="swatch ${color === c ? 'selected' : ''}" data-color="${c}" style="background:${c};"></button>`).join('')}
        </div>
      </div>
      <div class="form-group full">
        <label class="form-label">Note</label>
        <input id="g-note" class="input" value="${esc(existing?.note || '')}" placeholder="Optional note" />
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${existing ? `<button type="button" class="btn btn-danger-soft" id="g-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Create Goal'}</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.querySelectorAll('.swatch').forEach((s) => {
    s.onclick = () => {
      color = s.dataset.color;
      document.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('selected', x === s));
    };
  });

  if (existing) {
    document.getElementById('g-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Goal',
        message: `Delete goal "${existing.name}"?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          await invoke('delete_goal', { id: existing.id });
          toast('Goal deleted', 'success');
          await refresh();
        },
      });
    };
  }

  document.getElementById('goal-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById('g-name').value.trim(),
      target_amount: parseFloat(document.getElementById('g-target').value),
      current_amount: parseFloat(document.getElementById('g-current').value || '0') || 0,
      currency: document.getElementById('g-curr').value,
      deadline: document.getElementById('g-deadline').value || null,
      status: document.getElementById('g-status').value,
      note: document.getElementById('g-note').value.trim() || null,
      color,
    };

    try {
      if (existing) {
        await invoke('update_goal', { id: existing.id, input: payload });
        toast('Goal updated', 'success');
      } else {
        await invoke('create_goal', { input: payload });
        toast('Goal created', 'success');
      }
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openFundGoalModal(refresh, goal) {
  showModal(`
    <div class="modal-header">
      <div class="modal-title">Fund "${esc(goal.name)}"</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="fund-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Contribution Amount (supports math like 500+250)</label>
        <input id="fund-amt" data-kind="math" class="input tnum" type="text" required autofocus placeholder="0.00" />
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Add Funds</button>
      </div>
    </form>
  `);
  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.getElementById('fund-form').onsubmit = async (e) => {
    e.preventDefault();
    const amt = evalArithmetic(document.getElementById('fund-amt').value);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast('Enter a valid amount', 'error');
      return;
    }
    try {
      await invoke('add_goal_contribution', { id: goal.id, amount: amt });
      toast('Contribution added', 'success');
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openDebtModal(state, refresh, existing = null) {
  const baseCurr = state.settings.base_currency || 'BDT';
  const activeAccounts = state.accounts.filter((a) => !a.is_archived);

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${existing ? 'Edit Debt / Loan' : 'New Debt / Loan'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="debt-form" class="form-grid">
      <div class="form-group">
        <label class="form-label">Direction</label>
        <select id="d-type" class="select">
          <option value="loan_owed_to_me" ${(existing?.debt_type || 'loan_owed_to_me') === 'loan_owed_to_me' ? 'selected' : ''}>Owed to Me (Loan)</option>
          <option value="debt_i_owe" ${existing?.debt_type === 'debt_i_owe' ? 'selected' : ''}>I Owe (Debt)</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Person / Counterparty</label>
        <input id="d-person" class="input" required value="${esc(existing?.person_name || '')}" placeholder="e.g. Alex" />
      </div>
      <div class="form-group">
        <label class="form-label">Total Amount</label>
        <input id="d-amount" class="input tnum" type="number" step="0.01" required value="${existing ? existing.amount : ''}" />
      </div>
      <div class="form-group">
        <label class="form-label">Currency</label>
        <select id="d-curr" class="select">
          ${CURRENCIES.map((c) => `<option value="${c.code}" ${(existing?.currency || baseCurr) === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
        </select>
      </div>
      ${
        !existing
          ? `<div class="form-group">
              <label class="form-label">Linked Account (auto-records tx)</label>
              <select id="d-account" class="select">
                <option value="">None (track only)</option>
                ${activeAccounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
              </select>
            </div>`
          : ''
      }
      <div class="form-group">
        <label class="form-label">Due Date</label>
        <input id="d-due" class="input" type="date" value="${esc(existing?.due_date || '')}" />
      </div>
      <div class="form-group full">
        <label class="form-label">Notes</label>
        <input id="d-notes" class="input" value="${esc(existing?.notes || '')}" placeholder="Optional details" />
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${existing ? `<button type="button" class="btn btn-danger-soft" id="d-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Record'}</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;

  if (existing) {
    document.getElementById('d-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Debt/Loan',
        message: `Delete record for "${existing.person_name}"?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          await invoke('delete_debt', { id: existing.id });
          toast('Record deleted', 'success');
          await refresh();
        },
      });
    };
  }

  document.getElementById('debt-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      debt_type: document.getElementById('d-type').value,
      person_name: document.getElementById('d-person').value.trim(),
      amount: parseFloat(document.getElementById('d-amount').value),
      currency: document.getElementById('d-curr').value,
      due_date: document.getElementById('d-due').value || null,
      notes: document.getElementById('d-notes').value.trim() || null,
    };
    if (!existing) {
      payload.account_id = document.getElementById('d-account').value || null;
    }

    try {
      if (existing) {
        await invoke('update_debt', { id: existing.id, input: payload });
        toast('Updated', 'success');
      } else {
        await invoke('create_debt', { input: payload });
        toast('Created', 'success');
      }
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openRepayDebtModal(state, refresh, debt) {
  const remaining = Math.max(0, debt.amount - debt.settled_amount);
  const activeAccounts = state.accounts.filter((a) => !a.is_archived);

  showModal(`
    <div class="modal-header">
      <div class="modal-title">Repay: ${esc(debt.person_name)}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="repay-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Payment Amount (Remaining: ${esc(formatMoney(remaining, debt.currency, false))})</label>
        <input id="r-amt" class="input tnum" type="number" step="0.01" required value="${remaining.toFixed(2)}" />
      </div>
      <div class="form-group full">
        <label class="form-label">Account (optional — updates balance)</label>
        <select id="r-acc" class="select">
          <option value="">None (update debt only)</option>
          ${activeAccounts.map((a) => `<option value="${esc(a.id)}" ${debt.account_id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
        </select>
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Record Payment</button>
      </div>
    </form>
  `);
  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.getElementById('repay-form').onsubmit = async (e) => {
    e.preventDefault();
    const amount = parseFloat(document.getElementById('r-amt').value);
    const accountId = document.getElementById('r-acc').value || null;
    try {
      await invoke('record_debt_payment', { id: debt.id, amount, accountId });
      toast('Payment recorded', 'success');
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openCategoryModal(refresh, existing = null, defaultType = 'expense') {
  let color = existing?.color || '#10B981';

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${existing ? 'Edit Category' : 'New Category'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="cat-form" class="form-grid">
      <div class="form-group full">
        <label class="form-label">Category Name</label>
        <input id="c-name" class="input" required value="${esc(existing?.name || '')}" />
      </div>
      <div class="form-group full">
        <label class="form-label">Type</label>
        <select id="c-type" class="select">
          <option value="expense" ${(existing?.category_type || defaultType) === 'expense' ? 'selected' : ''}>Expense</option>
          <option value="income" ${(existing?.category_type || defaultType) === 'income' ? 'selected' : ''}>Income</option>
        </select>
      </div>
      <div class="form-group full">
        <label class="form-label">Color</label>
        <div class="swatch-row">
          ${SWATCH_COLORS.map((c) => `<button type="button" class="swatch ${color === c ? 'selected' : ''}" data-color="${c}" style="background:${c};"></button>`).join('')}
        </div>
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${existing ? `<button type="button" class="btn btn-danger-soft" id="c-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Create Category'}</button>
      </div>
    </form>
  `);
  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.querySelectorAll('.swatch').forEach((s) => {
    s.onclick = () => {
      color = s.dataset.color;
      document.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('selected', x === s));
    };
  });

  if (existing) {
    document.getElementById('c-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Category',
        message: `Delete category "${existing.name}"? (Blocked if transactions still reference it.)`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          try {
            await invoke('delete_category', { id: existing.id });
            toast('Category deleted', 'success');
            await refresh();
          } catch (err) {
            toast(String(err), 'error');
          }
        },
      });
    };
  }

  document.getElementById('cat-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById('c-name').value.trim(),
      category_type: document.getElementById('c-type').value,
      color,
    };
    try {
      if (existing) await invoke('update_category', { id: existing.id, input: payload });
      else await invoke('create_category', { input: payload });
      toast(existing ? 'Category updated' : 'Category created', 'success');
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export function openTagModal(refresh, existing = null) {
  let color = existing?.color || '#10B981';

  showModal(`
    <div class="modal-header">
      <div class="modal-title">${existing ? 'Edit Tag' : 'New Tag'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="tag-form" class="form-grid">
      <div class="form-group">
        <label class="form-label">Tag Name</label>
        <input id="tg-name" class="input" required value="${esc(existing?.name || '')}" />
      </div>
      <div class="form-group">
        <label class="form-label">Status</label>
        <select id="tg-status" class="select">
          <option value="active" ${(existing?.status || 'active') === 'active' ? 'selected' : ''}>Active</option>
          <option value="archived" ${existing?.status === 'archived' ? 'selected' : ''}>Archived</option>
        </select>
      </div>
      <div class="form-group full">
        <label class="form-label">Note</label>
        <input id="tg-note" class="input" value="${esc(existing?.note || '')}" placeholder="Optional description" />
      </div>
      <div class="form-group full">
        <label class="form-label">Color</label>
        <div class="swatch-row">
          ${SWATCH_COLORS.map((c) => `<button type="button" class="swatch ${color === c ? 'selected' : ''}" data-color="${c}" style="background:${c};"></button>`).join('')}
        </div>
      </div>
      <div class="modal-footer full" style="grid-column:1/-1;">
        ${existing ? `<button type="button" class="btn btn-danger-soft" id="tg-delete" style="margin-right:auto;">Delete</button>` : ''}
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Create Tag'}</button>
      </div>
    </form>
  `);
  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.querySelectorAll('.swatch').forEach((s) => {
    s.onclick = () => {
      color = s.dataset.color;
      document.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('selected', x === s));
    };
  });

  if (existing) {
    document.getElementById('tg-delete').onclick = () => {
      openConfirmModal({
        title: 'Delete Tag',
        message: `Delete tag "${existing.name}" and remove it from all transactions?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          await invoke('delete_tag', { id: existing.id });
          toast('Tag deleted', 'success');
          await refresh();
        },
      });
    };
  }

  document.getElementById('tag-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById('tg-name').value.trim(),
      status: document.getElementById('tg-status').value,
      note: document.getElementById('tg-note').value.trim() || null,
      color,
    };
    try {
      if (existing) await invoke('update_tag', { id: existing.id, input: payload });
      else await invoke('create_tag', { input: payload });
      toast(existing ? 'Tag updated' : 'Tag created', 'success');
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}

export async function openGDriveModal(refresh) {
  const gd = await invoke('get_gdrive_state');

  const renderGDrive = async (backups = null) => {
    showModal(`
      <div class="modal-header">
        <div class="modal-title">Google Drive Cloud Sync</div>
        <button class="icon-btn" id="m-close">${icon('close')}</button>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <span class="badge ${gd.connected ? 'badge-primary' : 'badge-neutral'}">
          ${gd.connected ? 'Connected' : 'Not Connected'}
        </span>
        <span class="muted" style="font-size:12px;">
          ${gd.last_backup_at ? `Last backup: ${esc(gd.last_backup_at)}` : 'No backups yet'}
        </span>
      </div>
      ${gd.last_backup_error ? `<div class="badge badge-danger" style="margin-bottom:12px;width:100%;">${esc(gd.last_backup_error)}</div>` : ''}
      <form id="gd-form" class="form-grid">
        <div class="form-group full">
          <label class="form-label">OAuth Client ID</label>
          <input id="gd-cid" class="input" value="${esc(gd.client_id)}" placeholder="xxx.apps.googleusercontent.com" />
        </div>
        <div class="form-group full">
          <label class="form-label">OAuth Client Secret</label>
          <input id="gd-csec" class="input" type="password" value="${esc(gd.client_secret)}" placeholder="GOCSPX-..." />
        </div>
        <div class="form-group">
          <label class="form-label">Auto-Sync Schedule</label>
          <select id="gd-sync" class="select">
            <option value="manual" ${gd.auto_sync === 'manual' ? 'selected' : ''}>Manual Only</option>
            <option value="hourly" ${gd.auto_sync === 'hourly' ? 'selected' : ''}>Every Hour</option>
            <option value="every_6h" ${gd.auto_sync === 'every_6h' ? 'selected' : ''}>Every 6 Hours</option>
            <option value="daily" ${gd.auto_sync === 'daily' ? 'selected' : ''}>Daily</option>
            <option value="weekly" ${gd.auto_sync === 'weekly' ? 'selected' : ''}>Weekly</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Retention Count</label>
          <input id="gd-ret" data-kind="digits" class="input tnum" type="text" maxlength="2" value="${gd.retention_count || 5}" />
        </div>
        <div class="form-group full" style="display:flex;flex-direction:row;flex-wrap:wrap;gap:8px;margin-top:4px;">
          <button type="submit" class="btn btn-ghost btn-sm">Save Config</button>
          ${
            !gd.connected
              ? `<button type="button" id="gd-connect" class="btn btn-primary btn-sm">Connect Google Drive</button>`
              : `<button type="button" id="gd-upload" class="btn btn-primary btn-sm">Backup Now</button>
                 <button type="button" id="gd-list" class="btn btn-info-soft btn-sm">List Backups</button>
                 <button type="button" id="gd-disconnect" class="btn btn-danger-soft btn-sm">Disconnect</button>`
          }
        </div>
      </form>
      <div id="gd-backups-list" style="margin-top:16px;">
        ${
          backups
            ? `<div class="card-title" style="margin-bottom:8px;">Remote Backups (${backups.length})</div>
               <div class="list-stack">
                 ${
                   backups.length
                     ? backups
                         .map(
                           (f) => `<div class="list-row">
                             <div>
                               <div class="row-title">${esc(f.name)}</div>
                               <div class="row-sub">${esc(f.created_time || '')} ${f.size ? `• ${esc(f.size)}` : ''}</div>
                             </div>
                             <div class="row-right">
                               <button class="btn btn-primary-soft btn-sm gd-restore" data-id="${esc(f.id)}">Restore</button>
                               <button class="btn btn-danger-soft btn-sm gd-del" data-id="${esc(f.id)}">Delete</button>
                             </div>
                           </div>`
                         )
                         .join('')
                     : '<div class="muted">No backup files found in urpwallet_backups.</div>'
                 }
               </div>`
            : gd.connected
              ? '<div class="muted" style="font-size:12px;">Loading remote backups from urpwallet_backups...</div>'
              : ''
        }
      </div>
      <details ${!gd.connected ? 'open' : ''} style="margin-top:16px;border:1px solid var(--border);border-radius:12px;padding:12px 14px;background:var(--surface-2, rgba(255,255,255,0.02));">
        <summary style="cursor:pointer;font-weight:600;font-size:13px;">Google Drive Setup &amp; Cross-Device Sync Guide</summary>
        <ol style="margin:10px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:6px;font-size:12px;line-height:1.5;color:var(--text-muted);">
          <li>Open <strong>Google Cloud Console</strong> and select the <strong>same project</strong> used by your Android app (required so both apps share the <code>urpwallet_backups</code> folder under the <code>drive.file</code> scope).</li>
          <li>Ensure the <strong>Google Drive API</strong> is enabled for that project.</li>
          <li>Under <strong>OAuth consent screen (Audience)</strong>, add your Google email as a <strong>Test User</strong> if the app is in Testing mode.</li>
          <li>Create an OAuth 2.0 Client ID of type <strong>Desktop app</strong> (loopback redirect <code>http://127.0.0.1:9008</code> is handled automatically).</li>
          <li>Paste your Desktop <strong>Client ID</strong> and <strong>Client Secret</strong> above and click <strong>Connect Google Drive</strong>.</li>
          <li>If Google warns <em>"Google hasn't verified this app"</em>, click <strong>Advanced → Go to urpwallet (unsafe)</strong> and check the box allowing <strong>Google Drive file access</strong>.</li>
          <li>Once connected, backups from both Desktop and Android appear in <code>urpwallet_backups</code> and can be restored on either device.</li>
        </ol>
      </details>
    `);

    document.getElementById('m-close').onclick = closeModal;

    const saveCfg = async () => {
      await invoke('save_gdrive_settings', {
        clientId: document.getElementById('gd-cid').value,
        clientSecret: document.getElementById('gd-csec').value,
        autoSync: document.getElementById('gd-sync').value,
        retentionCount: parseInt(document.getElementById('gd-ret').value || '5', 10),
      });
    };

    document.getElementById('gd-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await saveCfg();
        toast('Google Drive config saved', 'success');
      } catch (err) {
        toast(String(err), 'error');
      }
    };

    if (!gd.connected) {
      document.getElementById('gd-connect').onclick = async () => {
        try {
          await saveCfg();
          await invoke('start_gdrive_oauth');
          toast('Opened browser for Google authorization...', 'info');
        } catch (err) {
          toast(String(err), 'error');
        }
      };
    } else {
      document.getElementById('gd-upload').onclick = async () => {
        try {
          toast('Uploading backup...', 'info');
          await invoke('gdrive_upload_now');
          toast('Backup uploaded to Google Drive', 'success');
          const list = await invoke('gdrive_list_backups');
          await renderGDrive(list);
          await refresh();
        } catch (err) {
          toast(String(err), 'error');
        }
      };

      document.getElementById('gd-list').onclick = async () => {
        try {
          const list = await invoke('gdrive_list_backups');
          await renderGDrive(list);
        } catch (err) {
          toast(String(err), 'error');
        }
      };

      document.getElementById('gd-disconnect').onclick = async () => {
        await invoke('disconnect_gdrive');
        toast('Disconnected Google Drive', 'info');
        closeModal();
        await refresh();
      };

      document.querySelectorAll('.gd-restore').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await invoke('gdrive_restore_backup', { fileId: btn.dataset.id });
            toast('Backup restored successfully', 'success');
            closeModal();
            await refresh();
          } catch (err) {
            toast(String(err), 'error');
          }
        };
      });

      document.querySelectorAll('.gd-del').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await invoke('gdrive_delete_backup', { fileId: btn.dataset.id });
            toast('Backup deleted', 'success');
            const list = await invoke('gdrive_list_backups');
            await renderGDrive(list);
          } catch (err) {
            toast(String(err), 'error');
          }
        };
      });
    }
  };

  await renderGDrive();

  if (gd.connected) {
    try {
      const list = await invoke('gdrive_list_backups');
      if (document.getElementById('gd-backups-list')) {
        await renderGDrive(list);
      }
    } catch (err) {
      const listEl = document.getElementById('gd-backups-list');
      if (listEl) {
        listEl.innerHTML = `<div class="muted" style="font-size:12px;">Could not load remote backups: ${esc(String(err))}</div>`;
      }
    }
  }
}

export function openPinSetupModal(refresh, pinEnabled) {
  showModal(`
    <div class="modal-header">
      <div class="modal-title">${pinEnabled ? 'Disable Master PIN' : 'Enable Master PIN'}</div>
      <button class="icon-btn" id="m-close">${icon('close')}</button>
    </div>
    <form id="pin-setup-form" class="form-grid">
      <div class="form-group full" style="text-align:center;margin-bottom:4px;">
        <div class="pin-icon" style="margin-bottom:10px;">${icon('lock')}</div>
        <p class="muted" style="font-size:12.5px;">
          ${pinEnabled
            ? 'Enter your current Master PIN to disable startup & auto-lock protection.'
            : 'Choose a 4–12 digit numeric PIN (hashed locally with Argon2id).'}
        </p>
      </div>
      <div class="form-group full">
        <label class="form-label">${pinEnabled ? 'Current Master PIN' : 'New Master PIN (digits only)'}</label>
        <div class="pin-input-wrap">
          <input id="ps-pin" data-kind="digits" class="pin-input" type="password" maxlength="12" required autofocus placeholder="••••" autocomplete="off" />
          <button type="button" class="pin-eye-btn" data-target="ps-pin" title="Show PIN" aria-label="Show PIN">${icon('eye')}</button>
        </div>
      </div>
      ${
        !pinEnabled
          ? `<div class="form-group full">
              <label class="form-label">Confirm Master PIN</label>
              <div class="pin-input-wrap">
                <input id="ps-pin-confirm" data-kind="digits" class="pin-input" type="password" maxlength="12" required placeholder="••••" autocomplete="off" />
                <button type="button" class="pin-eye-btn" data-target="ps-pin-confirm" title="Show PIN" aria-label="Show PIN">${icon('eye')}</button>
              </div>
            </div>`
          : ''
      }
      <div class="modal-footer full" style="grid-column:1/-1;">
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" class="btn ${pinEnabled ? 'btn-danger' : 'btn-primary'}">
          ${pinEnabled ? 'Disable PIN' : 'Enable PIN'}
        </button>
      </div>
    </form>
  `);

  document.querySelectorAll('#pin-setup-form .pin-eye-btn').forEach((btn) => {
    btn.onclick = () => {
      const target = document.getElementById(btn.dataset.target);
      if (!target) return;
      const show = target.type === 'password';
      target.type = show ? 'text' : 'password';
      btn.innerHTML = show ? icon('eyeOff') : icon('eye');
      btn.title = show ? 'Hide PIN' : 'Show PIN';
      target.focus();
    };
  });

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;

  document.getElementById('pin-setup-form').onsubmit = async (e) => {
    e.preventDefault();
    const pin = document.getElementById('ps-pin').value.trim();
    if (pin.length < 4) {
      toast('PIN must be at least 4 digits', 'error');
      return;
    }
    if (!pinEnabled) {
      const confirmPin = document.getElementById('ps-pin-confirm').value.trim();
      if (pin !== confirmPin) {
        toast('PINs do not match', 'error');
        return;
      }
    }
    try {
      if (pinEnabled) {
        await invoke('disable_master_pin', { currentPin: pin });
        toast('Master PIN disabled', 'info');
      } else {
        await invoke('set_master_pin', { pin });
        toast('Master PIN enabled', 'success');
      }
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };
}
