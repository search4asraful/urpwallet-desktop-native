import { esc, evalArithmetic } from './utils.js';

let activePopoverCleanup = null;

export function closeActivePopover() {
  if (activePopoverCleanup) {
    activePopoverCleanup();
    activePopoverCleanup = null;
  }
}

document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.urp-popover') && !e.target.closest('.urp-control-btn')) {
    closeActivePopover();
  }
});

function positionPopover(trigger, pop, preferredWidth = null) {
  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = preferredWidth || Math.max(rect.width, 200);
  pop.style.width = `${width}px`;

  let left = rect.left;
  if (left + width > vw - 12) left = Math.max(12, vw - width - 12);
  pop.style.left = `${left}px`;

  // Measure height after appending
  const popRect = pop.getBoundingClientRect();
  if (rect.bottom + popRect.height + 8 > vh && rect.top - popRect.height - 8 > 12) {
    pop.style.top = `${rect.top - popRect.height - 6}px`;
  } else {
    pop.style.top = `${rect.bottom + 6}px`;
  }
}

// ============================================================================
// 1. CUSTOM THEMED SELECT (replaces native <select>)
// ============================================================================
export function enhanceSelects(container = document) {
  const selects = container.querySelectorAll('select.select:not([data-urp-enhanced])');
  selects.forEach((sel) => {
    sel.dataset.urpEnhanced = '1';
    sel.style.display = 'none';

    const wrap = document.createElement('div');
    wrap.className = 'urp-select-wrap';
    if (sel.style.width === 'auto') wrap.style.width = 'auto';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'urp-control-btn urp-select-btn';

    const updateLabel = () => {
      const opt = sel.options[sel.selectedIndex];
      btn.innerHTML = `
        <span class="urp-select-text">${esc(opt ? opt.text : '')}</span>
        <svg class="urp-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
      `;
    };
    updateLabel();

    btn.onclick = (e) => {
      e.stopPropagation();
      const wasOpen = btn.classList.contains('open');
      closeActivePopover();
      if (wasOpen) return;

      btn.classList.add('open');
      const pop = document.createElement('div');
      pop.className = 'urp-popover urp-select-menu';

      const options = Array.from(sel.options);
      const showSearch = options.length > 7;

      pop.innerHTML = `
        ${showSearch ? `<input type="text" class="urp-menu-search" placeholder="Filter..." />` : ''}
        <div class="urp-menu-list">
          ${options
            .map(
              (o, idx) => `
              <button type="button" class="urp-menu-item ${idx === sel.selectedIndex ? 'active' : ''}" data-idx="${idx}">
                <span>${esc(o.text)}</span>
                ${idx === sel.selectedIndex ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
              </button>`
            )
            .join('')}
        </div>
      `;

      document.body.appendChild(pop);
      positionPopover(btn, pop, Math.max(btn.getBoundingClientRect().width, 190));

      const wireItems = () => {
        pop.querySelectorAll('.urp-menu-item').forEach((item) => {
          item.onclick = () => {
            const idx = parseInt(item.dataset.idx, 10);
            sel.selectedIndex = idx;
            updateLabel();
            closeActivePopover();
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          };
        });
      };
      wireItems();

      if (showSearch) {
        const searchInput = pop.querySelector('.urp-menu-search');
        searchInput.focus();
        searchInput.oninput = () => {
          const q = searchInput.value.toLowerCase();
          pop.querySelectorAll('.urp-menu-item').forEach((item) => {
            item.style.display = item.textContent.toLowerCase().includes(q) ? '' : 'none';
          });
        };
      }

      activePopoverCleanup = () => {
        btn.classList.remove('open');
        pop.remove();
      };
    };

    sel.parentNode.insertBefore(wrap, sel.nextSibling);
    wrap.appendChild(btn);
  });
}

// ============================================================================
// 2. CUSTOM THEMED CALENDAR DATE PICKER (replaces <input type="date">)
// ============================================================================
export function enhanceDatePickers(container = document) {
  const inputs = container.querySelectorAll('input[type="date"].input:not([data-urp-enhanced])');
  inputs.forEach((inp) => {
    inp.dataset.urpEnhanced = '1';
    inp.style.display = 'none';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'urp-control-btn urp-date-btn';
    if (inp.style.width === 'auto') btn.style.width = 'auto';

    const updateLabel = () => {
      const val = inp.value;
      btn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="18" height="18" x="3" y="4" rx="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/></svg>
        <span class="tnum">${esc(val || inp.title || 'Select date')}</span>
      `;
    };
    updateLabel();

    btn.onclick = (e) => {
      e.stopPropagation();
      const wasOpen = btn.classList.contains('open');
      closeActivePopover();
      if (wasOpen) return;
      btn.classList.add('open');

      const parsed = inp.value ? new Date(`${inp.value}T00:00:00`) : new Date();
      let viewYear = Number.isNaN(parsed.getTime()) ? new Date().getFullYear() : parsed.getFullYear();
      let viewMonth = Number.isNaN(parsed.getTime()) ? new Date().getMonth() : parsed.getMonth();

      const pop = document.createElement('div');
      pop.className = 'urp-popover urp-calendar-pop';
      document.body.appendChild(pop);

      const renderCal = () => {
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        const firstDay = new Date(viewYear, viewMonth, 1).getDay();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
        const todayStr = new Date().toISOString().slice(0, 10);

        let cells = '';
        for (let i = 0; i < firstDay; i++) cells += '<span></span>';
        for (let d = 1; d <= daysInMonth; d++) {
          const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          const isSel = inp.value === iso;
          const isToday = iso === todayStr;
          cells += `<button type="button" class="urp-cal-day ${isSel ? 'selected' : ''} ${isToday ? 'today' : ''}" data-iso="${iso}">${d}</button>`;
        }

        pop.innerHTML = `
          <div class="urp-cal-header">
            <button type="button" class="icon-btn urp-cal-prev" style="width:28px;height:28px;">‹</button>
            <strong>${monthNames[viewMonth]} ${viewYear}</strong>
            <button type="button" class="icon-btn urp-cal-next" style="width:28px;height:28px;">›</button>
          </div>
          <div class="urp-cal-weekdays">
            <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
          </div>
          <div class="urp-cal-grid">${cells}</div>
          <div class="urp-cal-footer">
            <button type="button" class="btn btn-ghost btn-sm urp-cal-clear">Clear</button>
            <button type="button" class="btn btn-primary-soft btn-sm urp-cal-today">Today</button>
          </div>
        `;

        pop.querySelector('.urp-cal-prev').onclick = () => {
          viewMonth -= 1;
          if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
          renderCal();
        };
        pop.querySelector('.urp-cal-next').onclick = () => {
          viewMonth += 1;
          if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
          renderCal();
        };
        pop.querySelector('.urp-cal-today').onclick = () => {
          const now = new Date();
          inp.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          updateLabel();
          closeActivePopover();
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
        pop.querySelector('.urp-cal-clear').onclick = () => {
          inp.value = '';
          updateLabel();
          closeActivePopover();
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
        pop.querySelectorAll('.urp-cal-day').forEach((dayBtn) => {
          dayBtn.onclick = () => {
            inp.value = dayBtn.dataset.iso;
            updateLabel();
            closeActivePopover();
            inp.dispatchEvent(new Event('change', { bubbles: true }));
          };
        });
      };

      renderCal();
      positionPopover(btn, pop, 276);

      activePopoverCleanup = () => {
        btn.classList.remove('open');
        pop.remove();
      };
    };

    inp.parentNode.insertBefore(btn, inp.nextSibling);
  });
}

// ============================================================================
// 3. ANALOG CLOCK TIME DIALER (replaces <input type="time">, matches Android UrpClockTimePicker)
// ============================================================================
export function enhanceTimePickers(container = document) {
  const inputs = container.querySelectorAll('input[type="time"].input:not([data-urp-enhanced])');
  inputs.forEach((inp) => {
    inp.dataset.urpEnhanced = '1';
    inp.style.display = 'none';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'urp-control-btn urp-date-btn';

    const formatDisplay12h = (hm) => {
      if (!hm || !hm.includes(':')) return 'Select time';
      const [hh, mm] = hm.split(':').map((n) => parseInt(n, 10));
      const ampm = hh >= 12 ? 'PM' : 'AM';
      const h12 = hh % 12 === 0 ? 12 : hh % 12;
      return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${ampm}`;
    };

    const updateLabel = () => {
      btn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        <span class="tnum">${esc(formatDisplay12h(inp.value))}</span>
      `;
    };
    updateLabel();

    btn.onclick = (e) => {
      e.stopPropagation();
      const wasOpen = btn.classList.contains('open');
      closeActivePopover();
      if (wasOpen) return;
      btn.classList.add('open');

      const [initH, initM] = (inp.value || '09:00').split(':').map((n) => parseInt(n, 10) || 0);
      let isPm = initH >= 12;
      let hour12 = initH % 12 === 0 ? 12 : initH % 12;
      let minute = initM;
      let mode = 'hour'; // 'hour' | 'minute'

      const pop = document.createElement('div');
      pop.className = 'urp-popover urp-clock-pop';
      document.body.appendChild(pop);

      let dragging = false;

      const pickFromPointer = (ev) => {
        const svgEl = pop.querySelector('#clk-svg');
        if (!svgEl) return;
        const rect = svgEl.getBoundingClientRect();
        const dx = ev.clientX - (rect.left + rect.width / 2);
        const dy = ev.clientY - (rect.top + rect.height / 2);
        if (Math.hypot(dx, dy) < 16) return;
        let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
        if (deg < 0) deg += 360;
        if (mode === 'hour') {
          const h = Math.round(deg / 30) % 12;
          const nextHour = h === 0 ? 12 : h;
          if (nextHour === hour12) return;
          hour12 = nextHour;
        } else {
          const nextMinute = Math.round(deg / 6) % 60;
          if (nextMinute === minute) return;
          minute = nextMinute;
        }
        renderClock();
      };

      const onWindowPointerMove = (ev) => {
        if (!dragging) return;
        ev.preventDefault();
        pickFromPointer(ev);
      };

      const onWindowPointerUp = () => {
        if (!dragging) return;
        dragging = false;
        if (mode === 'hour') {
          mode = 'minute';
          renderClock();
        }
      };

      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerUp);

      const renderClock = () => {
        const size = 216;
        const cx = 108;
        const cy = 108;
        const rNum = 78;

        const angleDeg = mode === 'hour' ? (hour12 % 12) * 30 : minute * 6;
        const angleRad = ((angleDeg - 90) * Math.PI) / 180;
        const handX = cx + rNum * Math.cos(angleRad);
        const handY = cy + rNum * Math.sin(angleRad);

        const numbers = mode === 'hour'
          ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
          : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

        const exactMarker = mode === 'minute' && minute % 5 !== 0
          ? `<circle cx="${handX.toFixed(1)}" cy="${handY.toFixed(1)}" r="10" fill="var(--primary)" opacity="0.9" />
             <circle cx="${handX.toFixed(1)}" cy="${handY.toFixed(1)}" r="3" fill="#022c22" />`
          : '';

        const numsHtml = numbers
          .map((n, idx) => {
            const rad = ((idx * 30 - 90) * Math.PI) / 180;
            const nx = cx + rNum * Math.cos(rad);
            const ny = cy + rNum * Math.sin(rad);
            const isActive = mode === 'hour' ? n === hour12 : n === minute;
            return `
              <g class="urp-dial-num" data-val="${n}" style="cursor:pointer;">
                <circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="16" fill="${isActive ? 'var(--primary)' : 'transparent'}" />
                <text x="${nx.toFixed(1)}" y="${(ny + 4).toFixed(1)}" text-anchor="middle" font-size="12.5" font-weight="${isActive ? '700' : '600'}" fill="${isActive ? '#022c22' : 'var(--text-primary)'}">
                  ${mode === 'minute' ? String(n).padStart(2, '0') : n}
                </text>
              </g>
            `;
          })
          .join('');

        pop.innerHTML = `
          <div class="urp-clock-readout">
            <div style="display:flex;align-items:center;gap:4px;">
              <button type="button" class="urp-clock-seg ${mode === 'hour' ? 'active' : ''}" id="clk-mode-h">${String(hour12).padStart(2, '0')}</button>
              <span style="font-size:22px;font-weight:700;opacity:0.5;">:</span>
              <button type="button" class="urp-clock-seg ${mode === 'minute' ? 'active' : ''}" id="clk-mode-m">${String(minute).padStart(2, '0')}</button>
            </div>
            <div class="urp-ampm-pill">
              <button type="button" class="${!isPm ? 'active' : ''}" id="clk-am">AM</button>
              <button type="button" class="${isPm ? 'active' : ''}" id="clk-pm">PM</button>
            </div>
          </div>
          <div style="display:flex;justify-content:center;padding:8px 0;">
            <svg id="clk-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="touch-action:none;user-select:none;cursor:pointer;">
              <circle cx="${cx}" cy="${cy}" r="98" fill="var(--bg-elevated)" stroke="var(--border)" stroke-width="1" />
              <line x1="${cx}" y1="${cy}" x2="${handX.toFixed(1)}" y2="${handY.toFixed(1)}" stroke="var(--primary)" stroke-width="2.5" stroke-linecap="round" />
              <circle cx="${cx}" cy="${cy}" r="4" fill="var(--primary)" />
              ${exactMarker}
              ${numsHtml}
            </svg>
          </div>
          <div class="urp-cal-footer">
            <button type="button" class="btn btn-ghost btn-sm" id="clk-now">Now</button>
            <button type="button" class="btn btn-primary btn-sm" id="clk-ok">Set Time</button>
          </div>
        `;

        pop.querySelector('#clk-mode-h').onclick = () => { mode = 'hour'; renderClock(); };
        pop.querySelector('#clk-mode-m').onclick = () => { mode = 'minute'; renderClock(); };
        pop.querySelector('#clk-am').onclick = () => { isPm = false; renderClock(); };
        pop.querySelector('#clk-pm').onclick = () => { isPm = true; renderClock(); };

        const svgEl = pop.querySelector('#clk-svg');
        svgEl.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0 && ev.pointerType === 'mouse') return;
          ev.preventDefault();
          dragging = true;
          pickFromPointer(ev);
        });

        pop.querySelector('#clk-now').onclick = () => {
          const d = new Date();
          inp.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          updateLabel();
          closeActivePopover();
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        };

        pop.querySelector('#clk-ok').onclick = () => {
          let h24 = hour12 % 12;
          if (isPm) h24 += 12;
          inp.value = `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
          updateLabel();
          closeActivePopover();
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
      };

      renderClock();
      positionPopover(btn, pop, 260);

      activePopoverCleanup = () => {
        dragging = false;
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerUp);
        btn.classList.remove('open');
        pop.remove();
      };
    };

    inp.parentNode.insertBefore(btn, inp.nextSibling);
  });
}

// ============================================================================
// 4. INLINE ARITHMETIC KEYPAD TOGGLE (for Amount inputs)
// ============================================================================
export function enhanceAmountCalc(inputEl, hostEl) {
  if (!inputEl || !hostEl) return;
  const pad = document.createElement('div');
  pad.className = 'urp-calc-pad hidden';
  const keys = [
    '7', '8', '9', '/',
    '4', '5', '6', '*',
    '1', '2', '3', '-',
    '0', '.', '⌫', '+',
    'C', '=',
  ];
  pad.innerHTML = keys
    .map((k) => `<button type="button" class="urp-calc-key ${['/', '*', '-', '+'].includes(k) ? 'op' : ''} ${k === '=' ? 'eq' : ''}" data-k="${k}">${k}</button>`)
    .join('');

  hostEl.appendChild(pad);

  pad.querySelectorAll('.urp-calc-key').forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.k;
      if (k === 'C') inputEl.value = '';
      else if (k === '⌫') inputEl.value = inputEl.value.slice(0, -1);
      else if (k === '=') {
        const res = evalArithmetic(inputEl.value);
        if (Number.isFinite(res)) inputEl.value = String(res);
      } else {
        inputEl.value += k;
      }
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.focus();
    };
  });

  return pad;
}

export function enforceInputTypes(container = document) {
  container.querySelectorAll('input[data-kind="digits"]:not([data-urp-typed])').forEach((inp) => {
    inp.dataset.urpTyped = '1';
    inp.setAttribute('inputmode', 'numeric');
    inp.addEventListener('input', () => {
      const cleaned = inp.value.replace(/\D/g, '');
      if (inp.value !== cleaned) inp.value = cleaned;
    });
  });

  container.querySelectorAll('input[data-kind="math"]:not([data-urp-typed])').forEach((inp) => {
    inp.dataset.urpTyped = '1';
    inp.setAttribute('inputmode', 'decimal');
    inp.addEventListener('input', () => {
      const cleaned = inp.value.replace(/[^0-9+\-*/.() ]/g, '');
      if (inp.value !== cleaned) inp.value = cleaned;
    });
  });

  container.querySelectorAll('input[data-kind="decimal"]:not([data-urp-typed])').forEach((inp) => {
    inp.dataset.urpTyped = '1';
    inp.setAttribute('inputmode', 'decimal');
    inp.addEventListener('input', () => {
      let cleaned = inp.value.replace(/[^0-9.-]/g, '');
      // Keep only leading minus and first dot
      cleaned = cleaned.replace(/(?!^)-/g, '');
      const parts = cleaned.split('.');
      if (parts.length > 2) cleaned = `${parts[0]}.${parts.slice(1).join('')}`;
      if (inp.value !== cleaned) inp.value = cleaned;
    });
  });

  container.querySelectorAll('input[type="number"]:not([data-urp-typed])').forEach((inp) => {
    inp.dataset.urpTyped = '1';
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'e' || e.key === 'E' || e.key === '+') e.preventDefault();
    });
  });
}

export function enhanceAllControls(container = document) {
  enhanceSelects(container);
  enhanceDatePickers(container);
  enhanceTimePickers(container);
  enforceInputTypes(container);
}
