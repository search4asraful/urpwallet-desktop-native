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
  listen,
  nowTimeHm,
  renderPinBoxesHtml,
  toast,
  todayIso,
  wirePinBoxes,
} from './utils.js';

let activeModalCleanup = null;

function showModal(html, onCleanup = null) {
  if (activeModalCleanup && activeModalCleanup !== onCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
  activeModalCleanup = onCleanup;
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
  if (activeModalCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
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
  const isExistingExternalTransfer = tx?.tx_type === 'transfer' && !tx?.to_account_id;
  const draft = {
    amount: tx ? String(tx.amount) : '',
    accountId: tx?.account_id || defaultCash?.id || '',
    toAccountId: isExistingExternalTransfer
      ? ''
      : (tx?.to_account_id || activeAccounts.find((a) => a.id !== (tx?.account_id || defaultCash?.id))?.id || ''),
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
    if (draft.toAccountId === '') return;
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

      ${
        tx?.debt_id
          ? (() => {
              const isLoan = existing.debt_type === 'loan_owed_to_me';
              const isDebt = existing.debt_type === 'debt_i_owe';
              const baseLabel = isLoan ? 'Loan' : isDebt ? 'Debt' : 'Debt / Loan';
              const roleLabel = tx.debt_role === 'repayment' ? 'repayment' : 'principal';
              const cls = isLoan ? 'badge-purple' : isDebt ? 'badge-warning' : 'badge-purple';
              const person = existing.debt_person_name ? ` (${esc(existing.debt_person_name)})` : '';
              return `<div style="display:flex;align-items:center;gap:8px;padding:8px 12px;margin-bottom:10px;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border);font-size:12px;">
                <span class="badge ${cls}">${esc(tx.debt_role === 'repayment' ? `${baseLabel} Repayment` : baseLabel)}</span>
                <span class="muted">Linked ${roleLabel}${person} — editing will update the debt/loan record.</span>
              </div>`;
            })()
          : ''
      }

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
                  <select id="tx-to-account" class="select">
                    ${toAccounts.map((a) => `<option value="${esc(a.id)}" ${draft.toAccountId === a.id ? 'selected' : ''}>${esc(a.name)} (${esc(a.currency)})</option>`).join('')}
                    <option value="" ${draft.toAccountId === '' ? 'selected' : ''}>External / Outside Account</option>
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
            <label id="tx-payee-label" class="tx-m-label">${txType === 'transfer' && !draft.toAccountId ? 'Recipient / External Account' : 'Payee / Merchant'}</label>
            <input id="tx-payee" class="input" list="payee-suggestions" value="${esc(draft.payee)}" placeholder="${txType === 'transfer' && !draft.toAccountId ? 'e.g. Friend, Family, Bank' : 'e.g. Whole Foods'}" />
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
        const isExt = !draft.toAccountId;
        const lbl = document.getElementById('tx-payee-label');
        const payeeInp = document.getElementById('tx-payee');
        if (lbl) lbl.textContent = isExt ? 'Recipient / External Account' : 'Payee / Merchant';
        if (payeeInp) payeeInp.placeholder = isExt ? 'e.g. Friend, Family, Bank' : 'e.g. Whole Foods';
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
      const rawToAccountId = txType === 'transfer' ? document.getElementById('tx-to-account').value : '';
      const to_account_id = txType === 'transfer' ? (rawToAccountId || null) : null;
      if (txType === 'transfer' && to_account_id && account_id === to_account_id) {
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
        <div id="r-overpay-warn" style="display:none;margin-top:6px;padding:8px 10px;border-radius:8px;background:var(--warning-soft);color:var(--warning);border:1px solid var(--warning);font-size:12px;line-height:1.4;"></div>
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
  const amtInput = document.getElementById('r-amt');
  const overpayWarn = document.getElementById('r-overpay-warn');
  const isLoan = debt.debt_type === 'loan_owed_to_me';
  const kindLabel = isLoan ? 'loan' : 'debt';

  const updateOverpayWarning = () => {
    const val = parseFloat(amtInput.value);
    const overBy = val - remaining;
    if (Number.isFinite(val) && overBy > 0.005) {
      overpayWarn.textContent = `Over-repayment: this exceeds the remaining ${kindLabel} balance (${formatMoney(remaining, debt.currency, false)}) by ${formatMoney(overBy, debt.currency, false)}.`;
      overpayWarn.style.display = 'block';
    } else {
      overpayWarn.style.display = 'none';
      overpayWarn.textContent = '';
    }
  };
  amtInput.addEventListener('input', updateOverpayWarning);
  updateOverpayWarning();

  const submitPayment = async (amount, accountId) => {
    try {
      await invoke('record_debt_payment', { id: debt.id, amount, accountId });
      toast('Payment recorded', 'success');
      closeModal();
      await refresh();
    } catch (err) {
      toast(String(err), 'error');
    }
  };

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.getElementById('repay-form').onsubmit = async (e) => {
    e.preventDefault();
    const amount = parseFloat(amtInput.value);
    const accountId = document.getElementById('r-acc').value || null;
    if (!Number.isFinite(amount) || amount <= 0) {
      toast('Enter a valid amount', 'error');
      return;
    }
    const overBy = amount - remaining;
    if (overBy > 0.005) {
      openConfirmModal({
        title: 'Over-Repayment Warning',
        message: `You are recording ${formatMoney(amount, debt.currency, false)}, which is ${formatMoney(overBy, debt.currency, false)} more than the remaining ${kindLabel} amount of ${formatMoney(remaining, debt.currency, false)}. Total ${kindLabel} is ${formatMoney(debt.amount, debt.currency, false)}. Continue anyway?`,
        confirmLabel: 'Record Anyway',
        danger: false,
        onConfirm: () => submitPayment(amount, accountId),
      });
      return;
    }
    await submitPayment(amount, accountId);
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

function formatDriveTime(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatBackupDateTime(file) {
  if (file.created_time) return formatDriveTime(file.created_time);
  const m = String(file.name || '').match(/(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (m) {
    return formatDriveTime(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  }
  return file.name || 'Backup';
}

function formatDriveSize(raw) {
  if (!raw) return '';
  const bytes = Number(raw);
  if (!Number.isFinite(bytes) || bytes <= 0) return String(raw);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function openGDriveModal(refresh) {
  let unlistenUpdated = null;
  let unlistenError = null;
  let gd;
  let backups = null;
  let loadingBackups = false;
  let awaitingOAuth = false;
  let uploading = false;

  const cleanup = () => {
    if (unlistenUpdated) {
      unlistenUpdated();
      unlistenUpdated = null;
    }
    if (unlistenError) {
      unlistenError();
      unlistenError = null;
    }
  };

  [gd, unlistenUpdated, unlistenError] = await Promise.all([
    invoke('get_gdrive_state'),
    listen('gdrive-updated', async () => {
      const wasDisconnected = !gd.connected;
      gd = await invoke('get_gdrive_state');
      awaitingOAuth = false;
      if (document.getElementById('gd-modal-root')) {
        if (wasDisconnected && gd.connected) {
          toast('Google Drive connected', 'success');
        }
        render();
        if (gd.connected && !backups) fetchBackups();
      }
      await refresh();
    }),
    listen('gdrive-oauth-error', () => {
      awaitingOAuth = false;
      if (document.getElementById('gd-modal-root')) render();
    }),
  ]);

  loadingBackups = gd.connected;

  const persistConfig = async (overrides = {}) => {
    const cidEl = document.getElementById('gd-cid');
    const csecEl = document.getElementById('gd-csec');
    const syncEl = document.getElementById('gd-sync');
    const retEl = document.getElementById('gd-ret');
    const next = {
      clientId: overrides.clientId ?? (cidEl ? cidEl.value : gd.client_id),
      clientSecret: overrides.clientSecret ?? (csecEl ? csecEl.value : gd.client_secret),
      autoSync: overrides.autoSync ?? (syncEl ? syncEl.value : gd.auto_sync || 'daily'),
      retentionCount: overrides.retentionCount ?? parseInt((retEl ? retEl.value : gd.retention_count) || '10', 10),
    };
    await invoke('save_gdrive_settings', next);
    gd = await invoke('get_gdrive_state');
  };

  const bindTwoStep = (btn, armedHtml, onConfirmed) => {
    let timer = null;
    const origHtml = btn.innerHTML;
    btn.onclick = async () => {
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.innerHTML = armedHtml;
        clearTimeout(timer);
        timer = setTimeout(() => {
          btn.dataset.armed = '';
          btn.innerHTML = origHtml;
        }, 3000);
        return;
      }
      clearTimeout(timer);
      btn.disabled = true;
      await onConfirmed();
    };
  };

  const renderBackupsListHtml = () => {
    if (loadingBackups && !backups) {
      return '<div class="muted" style="font-size:12px;padding:10px 0;">Loading snapshots...</div>';
    }
    if (!backups || !backups.length) {
      return '<div class="muted" style="font-size:12px;padding:10px 0;">No snapshots in urpwallet_backups yet.</div>';
    }
    return `<div class="list-stack">
      ${backups
        .map(
          (f) => `<div class="list-row" title="${esc(f.name)}">
            <div style="min-width:0;">
              <div class="row-title" style="font-size:12.5px;">${esc(formatBackupDateTime(f))}</div>
              <div class="row-sub">${f.size ? esc(formatDriveSize(f.size)) : 'Snapshot'}</div>
            </div>
            <div class="row-right" style="flex-shrink:0;">
              <button type="button" class="btn btn-primary-soft btn-sm gd-restore" data-id="${esc(f.id)}" title="Restore snapshot" aria-label="Restore snapshot">${icon('restore')}</button>
              <button type="button" class="btn btn-danger-soft btn-sm gd-del" data-id="${esc(f.id)}" title="Delete snapshot" aria-label="Delete snapshot">${icon('trash')}</button>
            </div>
          </div>`
        )
        .join('')}
    </div>`;
  };

  const bindBackupRowActions = () => {
    document.querySelectorAll('.gd-restore').forEach((btn) => {
      bindTwoStep(btn, `${icon('check')}<span>Sure?</span>`, async () => {
        try {
          await invoke('gdrive_restore_backup', { fileId: btn.dataset.id });
          toast('Backup restored successfully', 'success');
          closeModal();
          await refresh();
        } catch (err) {
          btn.disabled = false;
          toast(String(err), 'error');
        }
      });
    });

    document.querySelectorAll('.gd-del').forEach((btn) => {
      bindTwoStep(btn, `${icon('check')}<span>Sure?</span>`, async () => {
        try {
          await invoke('gdrive_delete_backup', { fileId: btn.dataset.id });
          toast('Backup deleted', 'success');
          await fetchBackups();
        } catch (err) {
          btn.disabled = false;
          toast(String(err), 'error');
        }
      });
    });
  };

  const updateBackupsInPlace = () => {
    const listEl = document.getElementById('gd-backups-list');
    const countEl = document.getElementById('gd-backups-count');
    const refreshBtn = document.getElementById('gd-refresh');
    if (listEl) {
      listEl.innerHTML = renderBackupsListHtml();
      bindBackupRowActions();
    }
    if (countEl) {
      countEl.textContent = backups ? `(${backups.length})` : '';
    }
    if (refreshBtn) {
      refreshBtn.disabled = loadingBackups;
      refreshBtn.style.opacity = loadingBackups ? '0.5' : '1';
    }
  };

  const fetchBackups = async () => {
    loadingBackups = true;
    updateBackupsInPlace();
    try {
      backups = await invoke('gdrive_list_backups');
    } catch (err) {
      backups = [];
      toast(`Could not load Drive backups: ${err}`, 'error');
    } finally {
      loadingBackups = false;
      updateBackupsInPlace();
    }
  };

  const renderDisconnected = () => `
    <div id="gd-modal-root">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <span class="badge badge-neutral">Not Connected</span>
        <span class="muted" style="font-size:12px;"><code>urpwallet_backups</code></span>
      </div>
      ${gd.last_backup_error ? `<div class="badge badge-danger" style="margin-bottom:12px;width:100%;">${esc(gd.last_backup_error)}</div>` : ''}
      <form id="gd-connect-form" class="form-grid">
        <div class="form-group full">
          <label class="form-label">OAuth Client ID</label>
          <input id="gd-cid" class="input" value="${esc(gd.client_id)}" placeholder="xxx.apps.googleusercontent.com" autocomplete="off" />
        </div>
        <div class="form-group full">
          <label class="form-label">OAuth Client Secret</label>
          <input id="gd-csec" class="input" type="password" value="${esc(gd.client_secret)}" placeholder="GOCSPX-..." autocomplete="off" />
        </div>
        <div class="form-group full" style="margin-top:4px;">
          <button type="submit" id="gd-connect" class="btn btn-primary btn-full" ${awaitingOAuth ? 'disabled' : ''}>
            ${icon('cloud')}
            <span>${awaitingOAuth ? 'Waiting for browser...' : 'Connect Google Drive'}</span>
          </button>
        </div>
      </form>
      <details style="margin-top:14px;border:1px solid var(--border);border-radius:10px;padding:10px 12px;">
        <summary style="cursor:pointer;font-weight:600;font-size:12px;">Setup Guide (Desktop + Android Sync)</summary>
        <ol style="margin:8px 0 0 16px;padding:0;display:flex;flex-direction:column;gap:5px;font-size:12px;line-height:1.45;color:var(--text-muted);">
          <li>In <strong>Google Cloud Console</strong>, select the <strong>same project</strong> as your Android app so both share <code>urpwallet_backups</code> under <code>drive.file</code>.</li>
          <li>Enable <strong>Google Drive API</strong> and add your Google email as a <strong>Test User</strong> on the OAuth consent screen.</li>
          <li>Create a <strong>Desktop app</strong> OAuth 2.0 Client ID (<code>http://127.0.0.1:9008</code> loopback is automatic).</li>
          <li>Paste the Client ID &amp; Secret above, click <strong>Connect Google Drive</strong>, and allow <strong>Google Drive file access</strong>.</li>
        </ol>
      </details>
    </div>
  `;

  const renderConnected = () => `
    <div id="gd-modal-root">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <span class="badge badge-primary">Connected</span>
          <span class="muted" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${esc(formatDriveTime(gd.last_backup_at))}
          </span>
        </div>
        <button type="button" id="gd-disconnect" class="btn btn-danger-soft btn-sm" title="Disconnect Google Drive" aria-label="Disconnect Google Drive">${icon('unlink')}</button>
      </div>
      ${gd.last_backup_error ? `<div class="badge badge-danger" style="margin-bottom:12px;width:100%;">${esc(gd.last_backup_error)}</div>` : ''}
      <div class="form-grid" style="margin-bottom:14px;">
        <div class="form-group">
          <label class="form-label">Auto-Sync</label>
          <select id="gd-sync" class="select">
            <option value="manual" ${gd.auto_sync === 'manual' ? 'selected' : ''}>Manual Only</option>
            <option value="hourly" ${gd.auto_sync === 'hourly' ? 'selected' : ''}>Every Hour</option>
            <option value="every_6h" ${gd.auto_sync === 'every_6h' ? 'selected' : ''}>Every 6 Hours</option>
            <option value="daily" ${gd.auto_sync === 'daily' ? 'selected' : ''}>Daily</option>
            <option value="weekly" ${gd.auto_sync === 'weekly' ? 'selected' : ''}>Weekly</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Keep Snapshots</label>
          <input id="gd-ret" data-kind="digits" class="input tnum" type="text" maxlength="2" value="${gd.retention_count || 10}" />
        </div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <div class="card-title">Snapshots <span id="gd-backups-count" class="muted" style="font-weight:500;">${backups ? `(${backups.length})` : ''}</span></div>
        <div style="display:flex;gap:6px;">
          <button type="button" id="gd-refresh" class="btn btn-ghost btn-sm" title="Refresh snapshots" aria-label="Refresh snapshots" ${loadingBackups ? 'disabled' : ''}>${icon('refresh')}</button>
          <button type="button" id="gd-upload" class="btn btn-primary btn-sm" ${uploading ? 'disabled' : ''}>
            ${icon('upload')}
            <span>${uploading ? 'Uploading...' : 'Backup'}</span>
          </button>
        </div>
      </div>
      <div id="gd-backups-list" style="max-height:220px;overflow-y:auto;">
        ${renderBackupsListHtml()}
      </div>
    </div>
  `;

  const render = () => {
    showModal(
      `
        <div class="modal-header">
          <div class="modal-title" style="display:flex;align-items:center;gap:8px;">
            <span style="display:inline-flex;width:18px;height:18px;">${icon('cloud')}</span>
            <span>Google Drive</span>
          </div>
          <button class="icon-btn" id="m-close">${icon('close')}</button>
        </div>
        ${gd.connected ? renderConnected() : renderDisconnected()}
      `,
      cleanup
    );

    document.getElementById('m-close').onclick = closeModal;

    if (!gd.connected) {
      document.getElementById('gd-connect-form').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await persistConfig();
          awaitingOAuth = true;
          render();
          await invoke('start_gdrive_oauth');
          toast('Authorize in your browser to finish connecting', 'info');
        } catch (err) {
          awaitingOAuth = false;
          render();
          toast(String(err), 'error');
        }
      };
      return;
    }

    document.getElementById('gd-sync').onchange = async () => {
      try {
        await persistConfig();
        toast('Auto-sync schedule updated', 'success');
      } catch (err) {
        toast(String(err), 'error');
      }
    };

    document.getElementById('gd-ret').onchange = async () => {
      try {
        await persistConfig();
        toast('Retention count updated', 'success');
      } catch (err) {
        toast(String(err), 'error');
      }
    };

    document.getElementById('gd-refresh').onclick = fetchBackups;

    document.getElementById('gd-upload').onclick = async () => {
      uploading = true;
      const uploadBtn = document.getElementById('gd-upload');
      if (uploadBtn) {
        uploadBtn.disabled = true;
        uploadBtn.innerHTML = `${icon('upload')}<span>Uploading...</span>`;
      }
      try {
        await invoke('gdrive_upload_now');
        gd = await invoke('get_gdrive_state');
        toast('Backup uploaded to Google Drive', 'success');
        await fetchBackups();
        await refresh();
      } catch (err) {
        toast(String(err), 'error');
      } finally {
        uploading = false;
        if (document.getElementById('gd-modal-root')) render();
      }
    };

    bindTwoStep(document.getElementById('gd-disconnect'), `${icon('check')}<span>Sure?</span>`, async () => {
      await invoke('disconnect_gdrive');
      gd = await invoke('get_gdrive_state');
      backups = null;
      awaitingOAuth = false;
      toast('Disconnected Google Drive', 'info');
      render();
      await refresh();
    });

    bindBackupRowActions();
  };

  render();
  if (gd.connected) {
    fetchBackups();
  }
}

export function openPinSetupModal(refresh, pinEnabled) {
  showModal(`
    <form id="pin-setup-form" class="pin-modal-shell">
      <button type="button" class="icon-btn pin-modal-close" id="m-close">${icon('close')}</button>
      <div class="pin-hero ${pinEnabled ? 'danger' : 'primary'}">${icon('lock')}</div>
      <div>
        <h2 style="margin:0 0 6px;font-size:19px;font-weight:700;">${pinEnabled ? 'Disable Master PIN' : 'Enable Master PIN'}</h2>
        <p class="muted" style="margin:0;font-size:13px;line-height:1.45;">
          ${pinEnabled
            ? 'Enter your 4-digit Master PIN to remove lock protection.'
            : 'Choose a 4-digit numeric PIN for lock protection.'}
        </p>
      </div>
      <div>
        <div class="pin-field-label">${pinEnabled ? 'Current 4-Digit PIN' : 'New 4-Digit PIN'}</div>
        ${renderPinBoxesHtml('ps-pin-boxes', true).replace('class="pin-boxes"', `class="pin-boxes ${pinEnabled ? 'danger' : ''}"`)}
      </div>
      ${
        !pinEnabled
          ? `<div>
              <div class="pin-field-label">Confirm 4-Digit PIN</div>
              ${renderPinBoxesHtml('ps-pin-confirm-boxes', false)}
            </div>`
          : ''
      }
      <p id="ps-error" class="pin-error hidden" style="margin:0;"></p>
      <button type="button" id="ps-eye" class="pin-eye-link" title="Show PIN" aria-label="Show PIN">
        ${icon('eye')}<span>Show PIN</span>
      </button>
      <div class="pin-modal-actions">
        <button type="button" class="btn btn-ghost" id="m-cancel">Cancel</button>
        <button type="submit" id="ps-submit" class="btn ${pinEnabled ? 'btn-danger' : 'btn-primary'}" disabled>
          ${pinEnabled ? 'Disable PIN' : 'Enable PIN'}
        </button>
      </div>
    </form>
  `);

  const eyeIcons = { eye: icon('eye'), eyeOff: icon('eyeOff') };
  const eyeBtn = document.getElementById('ps-eye');
  const submitBtn = document.getElementById('ps-submit');
  const errEl = document.getElementById('ps-error');
  const pinBoxesEl = document.getElementById('ps-pin-boxes');
  const confirmBoxesEl = document.getElementById('ps-pin-confirm-boxes');

  const clearErr = () => {
    errEl.classList.add('hidden');
    pinBoxesEl.classList.remove('error');
    if (confirmBoxesEl) confirmBoxesEl.classList.remove('error');
  };

  let pinBoxes;
  let confirmBoxes = null;

  const updateSubmitState = () => {
    const p1 = pinBoxes ? pinBoxes.getValue() : '';
    const p2 = confirmBoxes ? confirmBoxes.getValue() : '';
    submitBtn.disabled = pinEnabled ? p1.length < 4 : p1.length < 4 || p2.length < 4;
  };

  if (confirmBoxesEl) {
    confirmBoxes = wirePinBoxes(confirmBoxesEl, {
      onChange: () => {
        clearErr();
        updateSubmitState();
      },
    });
  }

  pinBoxes = wirePinBoxes(pinBoxesEl, {
    onChange: () => {
      clearErr();
      updateSubmitState();
    },
    onComplete: () => {
      if (confirmBoxes) {
        confirmBoxes.focus(0);
      }
    },
  });

  eyeBtn.onclick = () => {
    const masked = pinBoxesEl.querySelector('.pin-box')?.type === 'password';
    pinBoxes.setMasked(!masked);
    if (confirmBoxes) confirmBoxes.setMasked(!masked);
    eyeBtn.innerHTML = `${!masked ? eyeIcons.eye : eyeIcons.eyeOff}<span>${!masked ? 'Show PIN' : 'Hide PIN'}</span>`;
    eyeBtn.title = !masked ? 'Show PIN' : 'Hide PIN';
  };

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  pinBoxes.focus(0);

  document.getElementById('pin-setup-form').onsubmit = async (e) => {
    e.preventDefault();
    const pin = pinBoxes.getValue();
    if (!/^\d{4}$/.test(pin)) {
      errEl.textContent = 'PIN must be exactly 4 digits.';
      errEl.classList.remove('hidden');
      pinBoxesEl.classList.add('error');
      pinBoxes.focus(0);
      return;
    }
    if (confirmBoxes) {
      const confirmPin = confirmBoxes.getValue();
      if (pin !== confirmPin) {
        errEl.textContent = 'PINs do not match.';
        errEl.classList.remove('hidden');
        confirmBoxesEl.classList.add('error');
        confirmBoxes.clear();
        confirmBoxes.focus(0);
        updateSubmitState();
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
      errEl.textContent = 'Incorrect PIN.';
      errEl.classList.remove('hidden');
      pinBoxesEl.classList.add('error');
      pinBoxes.clear();
      pinBoxes.focus(0);
      updateSubmitState();
    }
  };
}
