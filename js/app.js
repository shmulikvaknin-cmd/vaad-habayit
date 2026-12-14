/* ועד הבית: הממשק והעוזר של הוועד. אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
(function () {
  'use strict';

  const S = window.Store;
  const { num, todayStr, pad } = S;

  // ---------- מצב ----------
  const loaded = S.load();
  let state = loaded.state;
  let view = sessionStorage.getItem('vaad:view') || 'dashboard';
  let month = sessionStorage.getItem('vaad:month') || todayStr().slice(0, 7);
  const filters = {
    payments: { status: 'all', q: '' },
    expenses: { scope: 'month', vendor: '', category: '', q: '' },
    quotes: { status: 'all' },
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const viewEl = $('#view');

  function persist() {
    if (!S.save(state)) toast('השמירה נכשלה: ייתכן שאחסון הדפדפן מלא. כדאי לייצא גיבוי JSON עכשיו.', 6000);
  }

  // ---------- פורמט ----------
  const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 2, minimumFractionDigits: 0 });
  const money = (n) => ILS.format(Math.round((n || 0) * 100) / 100);
  const monthName = (m) => {
    const [y, mo] = m.split('-').map(Number);
    return new Date(y, mo - 1, 1).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
  };
  const shortMonth = (m) => {
    const [y, mo] = m.split('-').map(Number);
    return new Date(y, mo - 1, 1).toLocaleDateString('he-IL', { month: 'short' });
  };
  const fmtDate = (d) => {
    if (!d) return '';
    const [y, m, day] = d.split('-');
    return `${day}/${m}/${y}`;
  };
  const countLabel = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function addMonths(m, n) {
    const [y, mo] = m.split('-').map(Number);
    const d = new Date(y, mo - 1 + n, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }
  function addMonthsToDate(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const target = new Date(y, m - 1 + n, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(d, last));
    return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`;
  }
  function daysBetween(a, b) {
    const pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  // ---------- חישובים ----------
  const aptById = (id) => state.apartments.find((a) => a.id === id);
  const feeFor = (apt) => (apt.monthlyFee !== null && apt.monthlyFee !== undefined && apt.monthlyFee !== '' ? num(apt.monthlyFee) : num(state.settings.monthlyFee));
  const paymentsFor = (aptId, m) => state.payments.filter((p) => p.aptId === aptId && p.month === m);
  const paidFor = (aptId, m) => paymentsFor(aptId, m).reduce((s, p) => s + num(p.amount), 0);

  function statusFor(apt, m) {
    const due = feeFor(apt);
    const paid = paidFor(apt.id, m);
    const hasRecord = paymentsFor(apt.id, m).length > 0;
    if (hasRecord && (due <= 0 || paid >= due)) return { key: 'paid', label: 'שולם', due, paid };
    if (paid > 0) return { key: 'partial', label: 'חלקי', due, paid };
    return { key: 'unpaid', label: 'לא שולם', due, paid };
  }

  function totals(m) {
    const allIn = state.payments.reduce((s, p) => s + num(p.amount), 0);
    const allOut = state.expenses.reduce((s, e) => s + num(e.amount), 0);
    const income = state.payments.filter((p) => p.month === m).reduce((s, p) => s + num(p.amount), 0);
    const expenses = state.expenses.filter((e) => (e.date || '').startsWith(m)).reduce((s, e) => s + num(e.amount), 0);
    const statuses = state.apartments.map((a) => statusFor(a, m));
    const paidCount = statuses.filter((s) => s.key === 'paid').length;
    const expected = statuses.reduce((s, x) => s + x.due, 0);
    return {
      balance: num(state.settings.openingBalance) + allIn - allOut,
      income, expenses, paidCount, expected,
      aptCount: state.apartments.length,
      pct: state.apartments.length ? Math.round((paidCount / state.apartments.length) * 100) : 0,
    };
  }

  function inspectionNext(i) {
    if (i.nextDate) return i.nextDate;
    if (i.lastDate && i.intervalMonths) return addMonthsToDate(i.lastDate, i.intervalMonths);
    return '';
  }

  // החודש הראשון שבו יש נתוני גבייה: חובות מחושבים רק ממנו והלאה
  function firstTrackedMonth() {
    const months = state.payments.map((p) => p.month).filter(Boolean).sort();
    return months[0] || '';
  }

  function arrearsFor(apt, uptoMonth, lookback = 6) {
    const start = firstTrackedMonth();
    if (!start) return [];
    const out = [];
    for (let i = lookback; i >= 1; i--) {
      const m = addMonths(uptoMonth, -i);
      if (m < start) continue;
      if (statusFor(apt, m).key !== 'paid') out.push(m);
    }
    return out;
  }

  // ---------- העוזר: מה דורש טיפול ----------
  function assistantItems() {
    const items = [];
    const today = todayStr();
    const t = totals(month);

    if (!num(state.settings.monthlyFee) && !state.apartments.some((a) => num(a.monthlyFee) > 0)) {
      items.push({
        tone: 'info', icon: '💡', title: 'כדאי להגדיר את דמי הוועד החודשיים',
        text: 'אחרי שמגדירים סכום, לחיצה אחת על דירה מסמנת אותה כמשלמת.',
        actions: [{ label: 'הגדרת דמי ועד', action: 'edit-settings' }],
      });
    }

    const unpaid = state.apartments.filter((a) => statusFor(a, month).key !== 'paid');
    if (unpaid.length) {
      const isCurrent = month === today.slice(0, 7);
      const beforeDue = isCurrent && Number(today.slice(8, 10)) < num(state.settings.dueDay || 10);
      items.push({
        tone: month < today.slice(0, 7) ? 'danger' : beforeDue ? 'info' : 'warn',
        icon: '💳',
        title: `${unpaid.length} דירות עוד לא שילמו על ${monthName(month)}`,
        text: beforeDue ? `מועד התשלום הוא עד ה-${state.settings.dueDay} בחודש. לחיצה על דירה מסמנת תשלום.` : 'לחיצה על דירה מסמנת שהיא שילמה את מלוא הסכום.',
        chips: unpaid.slice(0, unpaid.length > 10 ? 8 : 10).map((a) => ({ label: `דירה ${a.number}${a.owner ? ' · ' + a.owner : ''}`, action: 'quick-pay', id: a.id, tone: statusFor(a, month).key })),
        actions: unpaid.length > 10 ? [{ label: `ועוד ${unpaid.length - 8} דירות: לטבלת הגבייה`, action: 'goto', id: 'payments' }] : null,
      });
    } else if (state.apartments.length) {
      items.push({ tone: 'ok', icon: '✅', title: `כל ${state.apartments.length} הדירות שילמו על ${monthName(month)}`, text: `נגבו ${money(t.income)}.` });
    }

    const arrears = state.apartments
      .map((a) => ({ a, months: arrearsFor(a, month) }))
      .filter((x) => x.months.length);
    if (arrears.length) {
      items.push({
        tone: 'warn', icon: '📌', title: `חובות מחודשים קודמים ב-${arrears.length} דירות`,
        text: arrears.slice(0, 6).map((x) => `דירה ${x.a.number}: ${x.months.map(shortMonth).join(', ')}`).join(' · ') + (arrears.length > 6 ? ' ועוד' : ''),
        actions: [{ label: 'לטבלת הגבייה', action: 'goto', id: 'payments' }],
      });
    }

    const pending = state.quotes.filter((q) => q.status === 'pending');
    for (const q of pending) {
      const same = state.quotes.filter((x) => x.title.trim() === q.title.trim() && x.status === 'pending');
      if (same[0] !== q) continue; // הצעות לאותה עבודה מקובצות לשורה אחת
      const expiring = same.filter((x) => x.validUntil && x.validUntil >= today && daysBetween(today, x.validUntil) <= 14);
      const priced = same.filter((x) => num(x.amount) > 0).sort((a, b) => num(a.amount) - num(b.amount));
      let text = same.length > 1
        ? `${same.length} הצעות ממתינות${priced.length ? `; הזולה: ${money(priced[0].amount)}${priced[0].vendor ? ' (' + priced[0].vendor + ')' : ''}` : ''}.`
        : `${q.vendor ? q.vendor + ' · ' : ''}${num(q.amount) ? money(q.amount) : 'עוד אין סכום'}.`;
      if (same.length < 3) text += ' מומלץ להשוות לפחות 3 הצעות.';
      if (expiring.length) text += ` תוקף ההצעה פג ב-${fmtDate(expiring[0].validUntil)}.`;
      items.push({
        tone: expiring.length ? 'warn' : 'info', icon: '📝', title: `הצעת מחיר ממתינה: ${q.title}`, text,
        actions: [
          { label: 'להצעות', action: 'goto', id: 'vendors' },
          { label: '+ הצעה נוספת', action: 'add-quote', id: q.title },
        ],
      });
    }

    for (const i of state.inspections) {
      const next = inspectionNext(i);
      if (!next) {
        items.push({
          tone: 'info', icon: '🛗', title: `${i.title}: חסר תאריך`,
          text: 'הזן את תאריך הבדיקה האחרונה, והעוזר יזכיר לך לפני המועד הבא.',
          actions: [{ label: 'עדכון', action: 'edit-inspection', id: i.id }],
        });
        continue;
      }
      const d = daysBetween(today, next);
      if (d < 0) {
        items.push({ tone: 'danger', icon: '🛗', title: `${i.title}: המועד עבר`, text: `הבדיקה הייתה צריכה להתבצע ב-${fmtDate(next)} (לפני ${-d} ימים).`,
          actions: [{ label: 'בוצעה היום', action: 'inspection-done', id: i.id }, { label: 'עריכה', action: 'edit-inspection', id: i.id }] });
      } else if (d <= 45) {
        items.push({ tone: d <= 14 ? 'warn' : 'info', icon: '🛗', title: `${i.title} בעוד ${d} ימים`, text: `המועד: ${fmtDate(next)}${i.vendor ? ' · ' + i.vendor : ''}. כדאי לתאם מראש.`,
          actions: [{ label: 'בוצעה', action: 'inspection-done', id: i.id }] });
      }
    }

    const last = state.meta.lastExportAt;
    const hasData = state.payments.length + state.expenses.length > 0;
    if (hasData && (!last || daysBetween(last.slice(0, 10), today) > 30)) {
      items.push({ tone: 'info', icon: '💾', title: last ? 'עבר יותר מחודש מהגיבוי האחרון' : 'עוד לא נשמר גיבוי',
        text: 'הנתונים שמורים רק בדפדפן הזה. כדאי לשמור קובץ גיבוי.', actions: [{ label: 'גיבוי JSON עכשיו', action: 'export-json' }] });
    }
    return items;
  }

  // ---------- רכיבים ----------
  function card(label, value, sub, tone) {
    return `<div class="stat ${tone}"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${value}</strong>${sub ? `<span class="stat-sub">${sub}</span>` : ''}</div>`;
  }

  function aptTile(a) {
    const st = statusFor(a, month);
    const sub = st.key === 'partial' ? `${money(st.paid)} מתוך ${money(st.due)}` : st.key === 'paid' ? money(st.paid) : st.due ? money(st.due) : '';
    return `<button type="button" class="apt-tile ${st.key}" data-action="toggle-pay" data-id="${a.id}"
      aria-label="דירה ${a.number}, ${st.label}${a.owner ? ', ' + esc(a.owner) : ''}. ${st.key === 'paid' ? 'לחיצה תבטל את הסימון' : 'לחיצה תסמן כשולם'}">
      <span class="apt-num">${a.number}</span>
      <span class="apt-owner">${esc(a.owner) || '&nbsp;'}</span>
      <span class="apt-status">${st.key === 'paid' ? '✓ ' : ''}${st.label}</span>
      <span class="apt-sub">${sub}</span>
    </button>`;
  }

  function emptyRow(text, cols) {
    return `<tr><td colspan="${cols}" class="empty">${text}</td></tr>`;
  }

  // ---------- מסכים ----------
  function renderDashboard() {
    const t = totals(month);
    const items = assistantItems();
    const urgent = items.filter((i) => i.tone === 'danger' || i.tone === 'warn').length;
    const recent = [...state.expenses].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);

    // 6 חודשים אחרונים: הכנסות מול הוצאות
    const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5));
    const series = months.map((m) => ({
      m,
      inc: state.payments.filter((p) => p.month === m).reduce((s, p) => s + num(p.amount), 0),
      out: state.expenses.filter((e) => (e.date || '').startsWith(m)).reduce((s, e) => s + num(e.amount), 0),
    }));
    const max = Math.max(1, ...series.map((s) => Math.max(s.inc, s.out)));

    return `
    <section class="assistant" aria-labelledby="assistant-h">
      <div class="assistant-head">
        <span class="assistant-avatar" aria-hidden="true">🤖</span>
        <div>
          <h2 id="assistant-h">עוזר הוועד: מה דורש טיפול עכשיו</h2>
          <p>${urgent === 1 ? 'נושא דחוף אחד' : urgent ? `${urgent} נושאים דחופים` : 'אין נושאים דחופים'} · ${monthName(month)}</p>
        </div>
      </div>
      <ul class="assistant-list">
        ${items.length ? items.map((it) => `
          <li class="ai-item ${it.tone}">
            <span class="ai-icon" aria-hidden="true">${it.icon}</span>
            <div class="ai-body">
              <strong>${esc(it.title)}</strong>
              ${it.text ? `<p>${esc(it.text)}</p>` : ''}
              ${it.chips ? `<div class="chips">${it.chips.map((c) => `<button type="button" class="chip ${c.tone || ''}" data-action="${c.action}" data-id="${esc(c.id)}">${esc(c.label)} <span aria-hidden="true">＋</span></button>`).join('')}</div>` : ''}
              ${it.actions ? `<div class="ai-actions">${it.actions.map((a) => `<button type="button" class="btn small ${a.action === 'export-json' || a.action === 'inspection-done' ? 'primary' : 'ghost'}" data-action="${a.action}" data-id="${esc(a.id || '')}">${esc(a.label)}</button>`).join('')}</div>` : ''}
            </div>
          </li>`).join('') : '<li class="ai-item ok"><span class="ai-icon">🎉</span><div class="ai-body"><strong>הכול מטופל</strong></div></li>'}
      </ul>
    </section>

    <section class="stats" aria-label="סיכום">
      ${card('יתרת קופה', money(t.balance), 'כל ההכנסות פחות כל ההוצאות', t.balance < 0 ? 'red' : 'indigo')}
      ${card('הכנסות החודש', money(t.income), t.expected ? `צפוי: ${money(t.expected)}` : '', 'green')}
      ${card('הוצאות החודש', money(t.expenses), countLabel(state.expenses.filter((e) => (e.date || '').startsWith(month)).length, 'הוצאה אחת', 'הוצאות'), 'coral')}
      ${card('אחוז גבייה', `${t.pct}%`, `${t.paidCount} מתוך ${t.aptCount} דירות`, 'amber')}
      <div class="progress" role="progressbar" aria-valuenow="${t.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="אחוז גבייה"><span style="width:${t.pct}%"></span></div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>גבייה: ${monthName(month)}</h2>
        <span class="hint">לחיצה על דירה מסמנת שהיא שילמה</span>
      </div>
      <div class="apt-grid">${state.apartments.map(aptTile).join('')}</div>
    </section>

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>הכנסות והוצאות</h2><span class="hint">6 חודשים</span></div>
        <div class="bars" role="img" aria-label="גרף הכנסות מול הוצאות ב-6 החודשים האחרונים">
          ${series.map((s) => `
            <div class="bar-group" title="${monthName(s.m)}: הכנסות ${money(s.inc)}, הוצאות ${money(s.out)}">
              <div class="bar-pair">
                <span class="bar inc" style="height:${(s.inc / max) * 100}%"></span>
                <span class="bar out" style="height:${(s.out / max) * 100}%"></span>
              </div>
              <span class="bar-label ${s.m === month ? 'current' : ''}">${shortMonth(s.m)}</span>
            </div>`).join('')}
        </div>
        <div class="legend"><span><i class="dot inc"></i>הכנסות</span><span><i class="dot out"></i>הוצאות</span></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>הוצאות אחרונות</h2><button type="button" class="btn small primary" data-action="add-expense">+ הוצאה</button></div>
        <ul class="simple-list">
          ${recent.length ? recent.map((e) => `<li data-action="edit-expense" data-id="${e.id}" tabindex="0" role="button">
              <span><strong>${esc(e.description || e.category)}</strong><small>${fmtDate(e.date)}${e.vendor ? ' · ' + esc(e.vendor) : ''}</small></span>
              <span class="amount out">${money(e.amount)}</span></li>`).join('') : '<li class="empty">עוד אין הוצאות</li>'}
        </ul>
      </section>
    </div>`;
  }

  function renderPayments() {
    const f = filters.payments;
    const q = f.q.trim().toLowerCase();
    const rows = state.apartments.filter((a) => {
      const st = statusFor(a, month);
      if (f.status !== 'all' && st.key !== f.status) return false;
      if (q && !(`${a.number} ${a.owner} ${a.tenant} ${a.phone}`.toLowerCase().includes(q))) return false;
      return true;
    });
    const year = month.slice(0, 4);
    const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);

    return `
    <section class="panel">
      <div class="panel-head">
        <h2>דירות ותשלומים: ${monthName(month)}</h2>
        <button type="button" class="btn small ghost" data-action="pay-all-remaining">סמן את כל הנותרות כשולמו</button>
      </div>
      <div class="filters">
        <label>סטטוס
          <select data-filter="payments.status">
            ${[['all', 'הכול'], ['unpaid', 'לא שולם'], ['partial', 'חלקי'], ['paid', 'שולם']].map(([v, l]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <label class="grow">חיפוש דירה / שם
          <input type="search" data-filter="payments.q" value="${esc(f.q)}" placeholder="למשל: 7 או כהן">
        </label>
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>דירה</th><th>בעלים / דייר</th><th>לתשלום</th><th>שולם</th><th>סטטוס</th><th class="actions-col">פעולות</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map((a) => {
              const st = statusFor(a, month);
              return `<tr>
                <td class="num-cell">${a.number}</td>
                <td>${esc(a.owner) || '<span class="muted">לא הוזן</span>'}${a.tenant ? `<small class="block">שוכר: ${esc(a.tenant)}</small>` : ''}${a.phone ? `<small class="block"><a href="tel:${esc(a.phone)}" dir="ltr" class="phone">${esc(a.phone)}</a></small>` : ''}</td>
                <td>${money(st.due)}</td>
                <td>${money(st.paid)}</td>
                <td><span class="badge ${st.key}">${st.label}</span></td>
                <td class="actions-col">
                  ${st.key !== 'paid' ? `<button type="button" class="btn small primary" data-action="quick-pay" data-id="${a.id}">✓ שולם</button>` : `<button type="button" class="btn small ghost" data-action="toggle-pay" data-id="${a.id}">בטל</button>`}
                  <button type="button" class="btn small ghost" data-action="add-payment" data-id="${a.id}">+ תשלום</button>
                  <button type="button" class="btn small ghost" data-action="edit-apartment" data-id="${a.id}" aria-label="עריכת דירה ${a.number}">✏️</button>
                </td>
              </tr>`;
            }).join('') : emptyRow('אין דירות שמתאימות לסינון', 6)}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>טבלת גבייה שנתית ${year}</h2><span class="hint">לחיצה על תא מסמנת או מבטלת תשלום</span></div>
      <div class="table-wrap">
        <table class="matrix">
          <thead><tr><th>דירה</th>${yearMonths.map((m) => `<th class="${m === month ? 'current' : ''}">${shortMonth(m)}</th>`).join('')}<th>סה"כ</th></tr></thead>
          <tbody>
            ${state.apartments.map((a) => `<tr><th scope="row">${a.number}</th>${yearMonths.map((m) => {
              const st = statusFor(a, m);
              return `<td><button type="button" class="cell ${st.key}" data-action="toggle-pay" data-id="${a.id}" data-month="${m}" aria-label="דירה ${a.number}, ${monthName(m)}: ${st.label}">${st.key === 'paid' ? '✓' : st.key === 'partial' ? '½' : ''}</button></td>`;
            }).join('')}<td class="sum">${money(yearMonths.reduce((s, m) => s + paidFor(a.id, m), 0))}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
  }

  function expenseScopeMatch(e, scope) {
    if (scope === 'month') return (e.date || '').startsWith(month);
    if (scope === 'year') return (e.date || '').startsWith(month.slice(0, 4));
    return true;
  }

  function renderExpenses() {
    const f = filters.expenses;
    const q = f.q.trim().toLowerCase();
    const vendors = [...new Set([...state.vendors.map((v) => v.name), ...state.expenses.map((e) => e.vendor)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
    const cats = [...new Set(state.expenses.map((e) => e.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
    const list = state.expenses
      .filter((e) => expenseScopeMatch(e, f.scope))
      .filter((e) => !f.vendor || e.vendor === f.vendor)
      .filter((e) => !f.category || e.category === f.category)
      .filter((e) => !q || `${e.description} ${e.vendor} ${e.category} ${e.notes}`.toLowerCase().includes(q))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const sum = list.reduce((s, e) => s + num(e.amount), 0);
    const byCat = {};
    list.forEach((e) => { byCat[e.category || 'כללי'] = (byCat[e.category || 'כללי'] || 0) + num(e.amount); });
    const catMax = Math.max(1, ...Object.values(byCat));
    const scopeLabel = f.scope === 'month' ? monthName(month) : f.scope === 'year' ? `שנת ${month.slice(0, 4)}` : 'כל התקופה';

    return `
    <section class="panel">
      <div class="panel-head">
        <h2>הוצאות · ${scopeLabel}</h2>
        <button type="button" class="btn primary" data-action="add-expense">+ הוצאה חדשה</button>
      </div>
      <div class="filters">
        <label>תקופה
          <select data-filter="expenses.scope">
            ${[['month', 'החודש הנבחר'], ['year', 'כל השנה'], ['all', 'הכול']].map(([v, l]) => `<option value="${v}" ${f.scope === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <label>ספק
          <select data-filter="expenses.vendor"><option value="">כל הספקים</option>${vendors.map((v) => `<option ${f.vendor === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
        </label>
        <label>קטגוריה
          <select data-filter="expenses.category"><option value="">הכול</option>${cats.map((c) => `<option ${f.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        </label>
        <label class="grow">חיפוש
          <input type="search" data-filter="expenses.q" value="${esc(f.q)}" placeholder="תיאור, ספק…">
        </label>
      </div>
      <p class="total-line">סה"כ: <strong>${money(sum)}</strong> · ${countLabel(list.length, 'הוצאה אחת', 'הוצאות')}</p>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>תאריך</th><th>תיאור</th><th>קטגוריה</th><th>ספק</th><th>סכום</th><th class="actions-col"></th></tr></thead>
          <tbody>
            ${list.length ? list.map((e) => `<tr>
              <td>${fmtDate(e.date)}</td>
              <td>${esc(e.description)}${e.notes ? `<small class="block muted">${esc(e.notes)}</small>` : ''}</td>
              <td><span class="tag">${esc(e.category)}</span></td>
              <td>${esc(e.vendor)}</td>
              <td class="amount out">${money(e.amount)}</td>
              <td class="actions-col"><button type="button" class="btn small ghost" data-action="edit-expense" data-id="${e.id}" aria-label="עריכה">✏️</button></td>
            </tr>`).join('') : emptyRow('אין הוצאות בתקופה או בסינון הזה', 6)}
          </tbody>
        </table>
      </div>
    </section>
    ${Object.keys(byCat).length ? `<section class="panel"><div class="panel-head"><h2>לפי קטגוריה</h2></div>
      <ul class="cat-bars">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `
        <li><span class="cat-name">${esc(c)}</span><span class="cat-bar"><span style="width:${(v / catMax) * 100}%"></span></span><span class="cat-val">${money(v)}</span></li>`).join('')}
      </ul></section>` : ''}`;
  }

  const QUOTE_LABEL = { pending: 'ממתינה', approved: 'אושרה', rejected: 'נדחתה' };

  function renderVendors() {
    const f = filters.quotes;
    const quotes = state.quotes
      .filter((q) => f.status === 'all' || q.status === f.status)
      .sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || (b.date || '').localeCompare(a.date || ''));
    const spentBy = (name) => state.expenses.filter((e) => e.vendor === name).reduce((s, e) => s + num(e.amount), 0);

    return `
    <section class="panel">
      <div class="panel-head">
        <h2>הצעות מחיר</h2>
        <button type="button" class="btn primary" data-action="add-quote">+ הצעה חדשה</button>
      </div>
      <div class="filters">
        <label>סטטוס
          <select data-filter="quotes.status">
            ${[['all', 'הכול'], ['pending', 'ממתינות'], ['approved', 'אושרו'], ['rejected', 'נדחו']].map(([v, l]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="cards">
        ${quotes.length ? quotes.map((q) => `
          <article class="quote ${q.status}">
            <header><strong>${esc(q.title)}</strong><span class="badge ${q.status}">${QUOTE_LABEL[q.status]}</span></header>
            <p class="quote-amount">${num(q.amount) ? money(q.amount) : '<span class="muted">ללא סכום</span>'}</p>
            <p class="muted">${esc(q.vendor) || 'ספק לא צוין'} · ${fmtDate(q.date)}${q.validUntil ? ` · בתוקף עד ${fmtDate(q.validUntil)}` : ''}</p>
            ${q.notes ? `<p>${esc(q.notes)}</p>` : ''}
            <div class="row-actions">
              ${q.status === 'pending' ? `<button type="button" class="btn small primary" data-action="quote-status" data-id="${q.id}" data-status="approved">אישור</button>
              <button type="button" class="btn small ghost" data-action="quote-status" data-id="${q.id}" data-status="rejected">דחייה</button>` : ''}
              ${q.status === 'approved' ? `<button type="button" class="btn small primary" data-action="quote-to-expense" data-id="${q.id}">רישום כהוצאה</button>` : ''}
              <button type="button" class="btn small ghost" data-action="edit-quote" data-id="${q.id}">עריכה</button>
            </div>
          </article>`).join('') : '<p class="empty">אין הצעות מחיר בסינון הזה</p>'}
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>ספקים</h2>
        <button type="button" class="btn primary" data-action="add-vendor">+ ספק חדש</button>
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>שם</th><th>תחום</th><th>טלפון</th><th>שולם עד היום</th><th class="actions-col"></th></tr></thead>
          <tbody>
            ${state.vendors.length ? [...state.vendors].sort((a, b) => a.name.localeCompare(b.name, 'he')).map((v) => `<tr>
              <td><strong>${esc(v.name)}</strong>${v.notes ? `<small class="block muted">${esc(v.notes)}</small>` : ''}</td>
              <td>${esc(v.category)}</td>
              <td>${v.phone ? `<a href="tel:${esc(v.phone)}" dir="ltr" class="phone">${esc(v.phone)}</a>` : ''}</td>
              <td>${money(spentBy(v.name))}</td>
              <td class="actions-col">
                <button type="button" class="btn small ghost" data-action="vendor-expenses" data-id="${esc(v.name)}">הוצאות</button>
                <button type="button" class="btn small ghost" data-action="edit-vendor" data-id="${v.id}" aria-label="עריכה">✏️</button>
              </td>
            </tr>`).join('') : emptyRow('עוד אין ספקים', 5)}
          </tbody>
        </table>
      </div>
    </section>`;
  }

  function renderMaintenance() {
    const today = todayStr();
    const list = [...state.inspections].sort((a, b) => (inspectionNext(a) || '9999').localeCompare(inspectionNext(b) || '9999'));
    return `
    <section class="panel">
      <div class="panel-head">
        <h2>בדיקות בטיחות ותחזוקה תקופתית</h2>
        <button type="button" class="btn primary" data-action="add-inspection">+ בדיקה</button>
      </div>
      <div class="cards">
        ${list.length ? list.map((i) => {
          const next = inspectionNext(i);
          const d = next ? daysBetween(today, next) : null;
          const tone = d === null ? 'info' : d < 0 ? 'danger' : d <= 14 ? 'warn' : d <= 45 ? 'info' : 'ok';
          const when = d === null ? 'חסר תאריך' : d < 0 ? `באיחור של ${-d} ימים` : d === 0 ? 'היום' : `בעוד ${d} ימים`;
          return `<article class="inspection ${tone}">
            <header><strong>${esc(i.title)}</strong><span class="badge ${tone}">${when}</span></header>
            <dl>
              <div><dt>בדיקה אחרונה</dt><dd>${fmtDate(i.lastDate) || '—'}</dd></div>
              <div><dt>הבדיקה הבאה</dt><dd>${fmtDate(next) || '—'}</dd></div>
              <div><dt>תדירות</dt><dd>כל ${i.intervalMonths} חודשים</dd></div>
              ${i.vendor ? `<div><dt>בודק / ספק</dt><dd>${esc(i.vendor)}</dd></div>` : ''}
            </dl>
            ${i.notes ? `<p class="muted">${esc(i.notes)}</p>` : ''}
            <div class="row-actions">
              <button type="button" class="btn small primary" data-action="inspection-done" data-id="${i.id}">בוצעה היום</button>
              <button type="button" class="btn small ghost" data-action="edit-inspection" data-id="${i.id}">עריכה</button>
            </div>
          </article>`;
        }).join('') : '<p class="empty">אין בדיקות. הוסף למשל את בדיקת הבטיחות של המעלית.</p>'}
      </div>
    </section>`;
  }

  function renderSettings() {
    const s = state.settings;
    const snaps = S.listSnapshots().reverse();
    const migrated = Object.keys(state.meta.migrated || {});
    const reasonLabel = (r) => r.startsWith('legacy-') ? 'נתונים ישנים: ' + r.slice(7)
      : { 'before-migration': 'לפני Migration', 'before-import': 'לפני ייבוא', 'before-replace': 'לפני החלפה', 'before-restore': 'לפני שחזור', corrupt: 'קובץ פגום' }[r] || r;
    return `
    <section class="panel">
      <div class="panel-head"><h2>פרטי הבניין</h2><button type="button" class="btn primary" data-action="edit-settings">עריכה</button></div>
      <dl class="settings-list">
        <div><dt>שם</dt><dd>${esc(s.buildingName)}</dd></div>
        <div><dt>כתובת</dt><dd>${esc(s.address)}</dd></div>
        <div><dt>דמי ועד חודשיים (ברירת מחדל)</dt><dd>${money(s.monthlyFee)}</dd></div>
        <div><dt>יום אחרון לתשלום</dt><dd>${esc(s.dueDay)} בחודש</dd></div>
        <div><dt>יתרת פתיחה</dt><dd>${money(s.openingBalance)}${s.openingBalanceDate ? ` (נכון ל-${fmtDate(s.openingBalanceDate)})` : ''}</dd></div>
      </dl>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>דירות 1–${state.apartments.length}</h2><span class="hint">סכום ריק = ברירת המחדל של הבניין</span></div>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>דירה</th><th>בעלים</th><th>שוכר</th><th>טלפון</th><th>דמי ועד</th><th class="actions-col"></th></tr></thead>
          <tbody>${state.apartments.map((a) => `<tr>
            <td class="num-cell">${a.number}</td><td>${esc(a.owner)}</td><td>${esc(a.tenant)}</td><td><span dir="ltr" class="phone">${esc(a.phone)}</span></td>
            <td>${a.monthlyFee !== null && a.monthlyFee !== undefined && a.monthlyFee !== '' ? money(a.monthlyFee) : `<span class="muted">${money(s.monthlyFee)}</span>`}</td>
            <td class="actions-col"><button type="button" class="btn small ghost" data-action="edit-apartment" data-id="${a.id}" aria-label="עריכת דירה ${a.number}">✏️</button></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>גיבויים אוטומטיים</h2></div>
      <p class="muted">לפני כל Migration, ייבוא או שחזור נשמר כאן צילום מצב בדפדפן (עד 8 אחרונים). הם לא מחליפים גיבוי JSON לקובץ.</p>
      ${migrated.length ? `<p>מוזגו נתונים ישנים מהמפתחות: ${migrated.map((k) => `<code>${esc(k)}</code>`).join(', ')}. המפתחות הישנים לא נמחקו.</p>` : ''}
      <ul class="simple-list">
        ${snaps.length ? snaps.map((sn) => `<li><span><strong>${esc(reasonLabel(sn.reason))}</strong><small>${new Date(sn.at).toLocaleString('he-IL')}</small></span>
          <span><button type="button" class="btn small ghost" data-action="download-snapshot" data-id="${esc(sn.key)}">הורדה</button>
          <button type="button" class="btn small ghost" data-action="restore-snapshot" data-id="${esc(sn.key)}">שחזור</button></span></li>`).join('') : '<li class="empty">אין עדיין צילומי מצב</li>'}
      </ul>
    </section>`;
  }

  const VIEWS = { dashboard: renderDashboard, payments: renderPayments, expenses: renderExpenses, vendors: renderVendors, maintenance: renderMaintenance, settings: renderSettings };

  function render() {
    if (!VIEWS[view]) view = 'dashboard';
    document.querySelectorAll('.tabs button').forEach((b) => {
      const on = b.dataset.view === view;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('#month-input').value = month;
    $('#month-label').textContent = monthName(month);
    $('#building-title').textContent = state.settings.buildingName || 'ועד הבית';
    $('#building-sub').textContent = `${state.apartments.length} דירות · ${state.settings.address || ''}`;
    document.title = state.settings.buildingName || 'ועד הבית';
    // שמירת מיקום הפוקוס בשדות סינון בזמן הקלדה
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.filter : null;
    const caret = focusKey && active.selectionStart;
    viewEl.innerHTML = VIEWS[view]();
    if (focusKey) {
      const el = viewEl.querySelector(`[data-filter="${focusKey}"]`);
      if (el) { el.focus(); if (caret !== null && el.setSelectionRange) try { el.setSelectionRange(caret, caret); } catch (e) { /* select */ } }
    }
  }

  // ---------- טוסט ----------
  let toastTimer;
  function toast(msg, ms = 3500, undo) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" class="btn small ghost" id="toast-undo">ביטול</button>' : ''}`;
    el.classList.add('show');
    clearTimeout(toastTimer);
    if (undo) $('#toast-undo').onclick = () => { undo(); el.classList.remove('show'); };
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------- טפסים ----------
  const modal = $('#modal');
  let modalHandlers = null;

  function field(f) {
    const id = 'f_' + f.name;
    const v = f.value === undefined || f.value === null ? '' : f.value;
    const req = f.required ? 'required' : '';
    let input;
    if (f.type === 'select') {
      input = `<select id="${id}" name="${f.name}" ${req}>${f.options.map((o) => {
        const [val, lab] = Array.isArray(o) ? o : [o, o];
        return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`;
      }).join('')}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea id="${id}" name="${f.name}" rows="3">${esc(v)}</textarea>`;
    } else if (f.type === 'checkbox') {
      return `<label class="check"><input type="checkbox" id="${id}" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
    } else {
      input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${req}
        ${f.type === 'number' ? `inputmode="decimal" step="${f.step || 'any'}" min="${f.min !== undefined ? f.min : ''}"` : ''}
        ${f.list ? `list="${id}_list"` : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>
        ${f.list ? `<datalist id="${id}_list">${f.list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
    }
    return `<label class="field ${f.wide ? 'wide' : ''}"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.help ? `<small>${esc(f.help)}</small>` : ''}</label>`;
  }

  function openForm({ title, fields, onSave, onDelete, saveLabel }) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = `<div class="form-grid">${fields.map(field).join('')}</div>`;
    $('#modal-error').textContent = '';
    $('#modal-save').textContent = saveLabel || 'שמירה';
    $('#modal-delete').hidden = !onDelete;
    modalHandlers = { onSave, onDelete, fields };
    modal.showModal();
    const first = modal.querySelector('input:not([type=checkbox]), select, textarea');
    if (first) first.focus();
  }

  function readForm() {
    const out = {};
    for (const f of modalHandlers.fields) {
      const el = modal.querySelector(`[name="${f.name}"]`);
      if (!el) continue;
      out[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim();
    }
    return out;
  }

  $('#modal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!modalHandlers) return;
    const values = readForm();
    for (const f of modalHandlers.fields) {
      if (f.required && !values[f.name]) { $('#modal-error').textContent = `נא למלא: ${f.label}`; return; }
    }
    const err = modalHandlers.onSave(values);
    if (typeof err === 'string') { $('#modal-error').textContent = err; return; }
    modal.close();
    persist();
    render();
  });
  $('#modal-cancel').addEventListener('click', () => modal.close());
  $('#modal-delete').addEventListener('click', () => {
    if (!modalHandlers || !modalHandlers.onDelete) return;
    if (!confirm('למחוק את הרשומה? אפשר יהיה לשחזר רק מגיבוי.')) return;
    modalHandlers.onDelete();
    modal.close();
    persist();
    render();
  });

  const vendorNames = () => [...new Set([...state.vendors.map((v) => v.name), ...state.expenses.map((e) => e.vendor), ...state.quotes.map((q) => q.vendor)].filter(Boolean))];
  const categoryList = () => [...new Set(['ניקיון', 'חשמל', 'מים', 'מעלית', 'גינון', 'תיקונים', 'ביטוח', 'איטום וזיפות', 'כללי', ...state.expenses.map((e) => e.category)].filter(Boolean))];

  function ensureVendor(name) {
    if (name && !state.vendors.some((v) => v.name === name)) state.vendors.push({ id: S.uid('v'), name, category: '', phone: '', email: '', notes: '' });
  }

  // ---------- פעולות ----------
  function markPaid(aptId, m, silent) {
    const apt = aptById(aptId);
    if (!apt) return;
    const due = feeFor(apt);
    if (due <= 0) { addPayment(aptId, m); return; }
    const rest = Math.max(0, due - paidFor(aptId, m));
    if (rest <= 0) return;
    const p = { id: S.uid('p'), aptId, month: m, amount: rest, date: todayStr(), method: '', note: '' };
    state.payments.push(p);
    persist();
    render();
    if (!silent) toast(`דירה ${apt.number}: נרשם תשלום של ${money(rest)} על ${monthName(m)}`, 5000, () => {
      state.payments = state.payments.filter((x) => x.id !== p.id);
      persist();
      render();
    });
  }

  function togglePay(aptId, m) {
    const apt = aptById(aptId);
    const st = statusFor(apt, m);
    if (st.key === 'unpaid' || st.key === 'partial') return markPaid(aptId, m);
    const recs = paymentsFor(aptId, m);
    if (!confirm(`לבטל את התשלום של דירה ${apt.number} על ${monthName(m)}? (${recs.length > 1 ? recs.length + ' רשומות, ' : ''}${money(st.paid)})`)) return;
    const removed = recs.slice();
    state.payments = state.payments.filter((p) => !(p.aptId === aptId && p.month === m));
    persist();
    render();
    toast(`התשלום של דירה ${apt.number} בוטל`, 5000, () => { state.payments.push(...removed); persist(); render(); });
  }

  function addPayment(aptId, m) {
    const apt = aptById(aptId);
    const st = statusFor(apt, m || month);
    openForm({
      title: `תשלום: דירה ${apt.number}`,
      fields: [
        { name: 'month', label: 'עבור חודש', type: 'month', value: m || month, required: true },
        { name: 'amount', label: 'סכום (₪)', type: 'number', value: Math.max(0, st.due - st.paid) || '', required: true, min: 0 },
        { name: 'date', label: 'תאריך תשלום', type: 'date', value: todayStr() },
        { name: 'method', label: 'אמצעי תשלום', type: 'select', value: '', options: [['', '—'], 'מזומן', 'העברה בנקאית', 'צ׳ק', 'ביט', 'פייבוקס', 'הוראת קבע', 'אחר'] },
        { name: 'note', label: 'הערה', type: 'text', wide: true },
        ...(num(state.settings.monthlyFee) ? [] : [{ name: 'setDefault', label: 'להגדיר את הסכום כדמי הוועד החודשיים של הבניין', type: 'checkbox', value: true }]),
      ],
      onSave: (v) => {
        const amount = num(v.amount);
        if (amount <= 0) return 'הסכום צריך להיות גדול מאפס';
        state.payments.push({ id: S.uid('p'), aptId, month: v.month, amount, date: v.date || todayStr(), method: v.method, note: v.note });
        if (v.setDefault) state.settings.monthlyFee = amount;
      },
    });
  }

  function editApartment(id) {
    const a = aptById(id);
    const history = state.payments.filter((p) => p.aptId === id).sort((x, y) => y.month.localeCompare(x.month)).slice(0, 12);
    openForm({
      title: `דירה ${a.number}`,
      fields: [
        { name: 'owner', label: 'בעלים', value: a.owner },
        { name: 'tenant', label: 'שוכר (אם יש)', value: a.tenant },
        { name: 'phone', label: 'טלפון', type: 'tel', value: a.phone },
        { name: 'email', label: 'אימייל', type: 'email', value: a.email },
        { name: 'monthlyFee', label: 'דמי ועד לדירה (₪)', type: 'number', value: a.monthlyFee === null || a.monthlyFee === undefined ? '' : a.monthlyFee, min: 0, help: `ריק = ברירת המחדל (${money(state.settings.monthlyFee)})` },
        { name: 'notes', label: 'הערות', type: 'textarea', value: a.notes, wide: true },
      ],
      onSave: (v) => {
        Object.assign(a, { owner: v.owner, tenant: v.tenant, phone: v.phone, email: v.email, notes: v.notes, monthlyFee: v.monthlyFee === '' ? null : num(v.monthlyFee) });
      },
    });
    if (history.length) {
      $('#modal-body').insertAdjacentHTML('beforeend', `<div class="history"><h3>תשלומים אחרונים</h3><ul>${history.map((p) =>
        `<li><span>${monthName(p.month)}</span><span>${money(p.amount)}${p.method ? ' · ' + esc(p.method) : ''}</span><button type="button" class="btn small ghost" data-action="delete-payment" data-id="${p.id}">מחיקה</button></li>`).join('')}</ul></div>`);
    }
  }

  function editExpense(id, preset) {
    const e = id ? state.expenses.find((x) => x.id === id) : null;
    const base = e || Object.assign({ date: month === todayStr().slice(0, 7) ? todayStr() : month + '-01', amount: '', category: '', vendor: '', description: '', notes: '' }, preset || {});
    openForm({
      title: e ? 'עריכת הוצאה' : 'הוצאה חדשה',
      fields: [
        { name: 'description', label: 'תיאור', value: base.description, required: true, wide: true, placeholder: 'למשל: ניקיון חדר מדרגות' },
        { name: 'amount', label: 'סכום (₪)', type: 'number', value: base.amount, required: true, min: 0 },
        { name: 'date', label: 'תאריך', type: 'date', value: base.date, required: true },
        { name: 'category', label: 'קטגוריה', value: base.category, list: categoryList() },
        { name: 'vendor', label: 'ספק', value: base.vendor, list: vendorNames() },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => {
        const amount = num(v.amount);
        if (amount <= 0) return 'הסכום צריך להיות גדול מאפס';
        const rec = { description: v.description, amount, date: v.date, category: v.category || 'כללי', vendor: v.vendor, notes: v.notes };
        if (e) Object.assign(e, rec); else state.expenses.push({ id: S.uid('e'), ...rec });
        ensureVendor(v.vendor);
      },
      onDelete: e ? () => { state.expenses = state.expenses.filter((x) => x.id !== e.id); } : null,
    });
  }

  function editVendor(id) {
    const v0 = id ? state.vendors.find((x) => x.id === id) : null;
    const base = v0 || { name: '', category: '', phone: '', email: '', notes: '' };
    openForm({
      title: v0 ? 'עריכת ספק' : 'ספק חדש',
      fields: [
        { name: 'name', label: 'שם', value: base.name, required: true },
        { name: 'category', label: 'תחום', value: base.category, list: categoryList() },
        { name: 'phone', label: 'טלפון', type: 'tel', value: base.phone },
        { name: 'email', label: 'אימייל', type: 'email', value: base.email },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => {
        const dup = state.vendors.find((x) => x.name === v.name && x !== v0);
        if (dup) return 'כבר קיים ספק בשם הזה';
        if (v0 && v0.name !== v.name) {
          // שינוי שם: מעדכנים גם את ההוצאות וההצעות שמפנות אליו
          state.expenses.forEach((e) => { if (e.vendor === v0.name) e.vendor = v.name; });
          state.quotes.forEach((q) => { if (q.vendor === v0.name) q.vendor = v.name; });
          state.inspections.forEach((i) => { if (i.vendor === v0.name) i.vendor = v.name; });
        }
        if (v0) Object.assign(v0, v); else state.vendors.push({ id: S.uid('v'), ...v });
      },
      onDelete: v0 ? () => { state.vendors = state.vendors.filter((x) => x.id !== v0.id); } : null,
    });
  }

  function editQuote(id, presetTitle) {
    const q0 = id ? state.quotes.find((x) => x.id === id) : null;
    const base = q0 || { title: presetTitle || '', vendor: '', amount: '', date: todayStr(), status: 'pending', validUntil: '', notes: '' };
    openForm({
      title: q0 ? 'עריכת הצעת מחיר' : 'הצעת מחיר חדשה',
      fields: [
        { name: 'title', label: 'עבודה', value: base.title, required: true, list: [...new Set(['זיפות הגג', 'צביעת חדר מדרגות', 'החלפת אינטרקום', ...state.quotes.map((q) => q.title)])], placeholder: 'למשל: זיפות הגג' },
        { name: 'vendor', label: 'ספק', value: base.vendor, list: vendorNames() },
        { name: 'amount', label: 'סכום (₪)', type: 'number', value: num(base.amount) || '', min: 0 },
        { name: 'date', label: 'התקבלה בתאריך', type: 'date', value: base.date },
        { name: 'validUntil', label: 'בתוקף עד', type: 'date', value: base.validUntil },
        { name: 'status', label: 'סטטוס', type: 'select', value: base.status, options: [['pending', 'ממתינה'], ['approved', 'אושרה'], ['rejected', 'נדחתה']] },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => {
        const rec = { ...v, amount: num(v.amount) };
        if (q0) Object.assign(q0, rec); else state.quotes.push({ id: S.uid('q'), ...rec });
        ensureVendor(v.vendor);
      },
      onDelete: q0 ? () => { state.quotes = state.quotes.filter((x) => x.id !== q0.id); } : null,
    });
  }

  function editInspection(id) {
    const i0 = id ? state.inspections.find((x) => x.id === id) : null;
    const base = i0 || { title: '', lastDate: '', intervalMonths: 6, nextDate: '', vendor: '', notes: '' };
    openForm({
      title: i0 ? 'עריכת בדיקה' : 'בדיקה תקופתית חדשה',
      fields: [
        { name: 'title', label: 'שם הבדיקה', value: base.title, required: true, wide: true, list: ['בדיקת בטיחות למעלית (בודק מוסמך)', 'בדיקת מערכת כיבוי אש', 'בדיקת לוח חשמל', 'ניקוי מאגר מים', 'הדברה'] },
        { name: 'lastDate', label: 'בדיקה אחרונה', type: 'date', value: base.lastDate },
        { name: 'intervalMonths', label: 'כל כמה חודשים', type: 'number', value: base.intervalMonths, min: 1, step: 1 },
        { name: 'nextDate', label: 'מועד הבא (לא חובה)', type: 'date', value: base.nextDate, help: 'אם ריק, מחושב מהבדיקה האחרונה' },
        { name: 'vendor', label: 'בודק / ספק', value: base.vendor, list: vendorNames() },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => {
        const rec = { ...v, intervalMonths: Math.max(1, Math.round(num(v.intervalMonths)) || 6) };
        if (i0) Object.assign(i0, rec); else state.inspections.push({ id: S.uid('i'), ...rec });
        ensureVendor(v.vendor);
      },
      onDelete: i0 ? () => { state.inspections = state.inspections.filter((x) => x.id !== i0.id); } : null,
    });
  }

  function editSettings() {
    const s = state.settings;
    openForm({
      title: 'הגדרות הבניין',
      fields: [
        { name: 'buildingName', label: 'שם', value: s.buildingName, required: true },
        { name: 'address', label: 'כתובת', value: s.address },
        { name: 'monthlyFee', label: 'דמי ועד חודשיים (₪)', type: 'number', value: s.monthlyFee || '', min: 0, help: 'ברירת המחדל לכל דירה' },
        { name: 'dueDay', label: 'יום אחרון לתשלום בחודש', type: 'number', value: s.dueDay, min: 1, step: 1 },
        { name: 'openingBalance', label: 'יתרת פתיחה בקופה (₪)', type: 'number', value: s.openingBalance || '', help: 'הכסף שהיה בקופה לפני שהתחלת לרשום כאן' },
        { name: 'openingBalanceDate', label: 'נכון לתאריך', type: 'date', value: s.openingBalanceDate },
      ],
      onSave: (v) => {
        Object.assign(s, {
          buildingName: v.buildingName, address: v.address, monthlyFee: num(v.monthlyFee),
          dueDay: Math.min(28, Math.max(1, Math.round(num(v.dueDay)) || 10)),
          openingBalance: num(v.openingBalance), openingBalanceDate: v.openingBalanceDate,
        });
      },
    });
  }

  // ---------- ייצוא וייבוא ----------
  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJSON() {
    state.meta.lastExportAt = new Date().toISOString();
    persist();
    download(`vaad-habayit-backup-${todayStr()}.json`, S.exportJSON(state), 'application/json');
    toast('קובץ הגיבוי ירד למחשב');
    render();
  }

  function csvCell(v) {
    const s = String(v === undefined || v === null ? '' : v);
    // מונע הרצת נוסחאות באקסל (CSV injection)
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }

  function exportCSV() {
    const year = month.slice(0, 4);
    const ms = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);
    const rows = [];
    rows.push([`${state.settings.buildingName} · ${state.settings.address}`, `הופק ${fmtDate(todayStr())}`]);
    rows.push([]);
    rows.push([`גבייה ${year}`]);
    rows.push(['דירה', 'בעלים', 'שוכר', 'טלפון', 'דמי ועד', ...ms.map(shortMonth), 'סה"כ']);
    for (const a of state.apartments) {
      const vals = ms.map((m) => paidFor(a.id, m));
      rows.push([a.number, a.owner, a.tenant, a.phone, feeFor(a), ...vals.map((v) => v || ''), vals.reduce((s, v) => s + v, 0)]);
    }
    rows.push(['סה"כ', '', '', '', '', ...ms.map((m) => state.payments.filter((p) => p.month === m).reduce((s, p) => s + num(p.amount), 0)), state.payments.filter((p) => p.month.startsWith(year)).reduce((s, p) => s + num(p.amount), 0)]);
    rows.push([]);
    rows.push(['כל התשלומים']);
    rows.push(['דירה', 'עבור חודש', 'סכום', 'תאריך תשלום', 'אמצעי', 'הערה']);
    [...state.payments].sort((a, b) => a.month.localeCompare(b.month) || aptById(a.aptId)?.number - aptById(b.aptId)?.number)
      .forEach((p) => rows.push([aptById(p.aptId)?.number ?? p.aptId, p.month, p.amount, fmtDate(p.date), p.method, p.note]));
    rows.push([]);
    rows.push(['הוצאות']);
    rows.push(['תאריך', 'תיאור', 'קטגוריה', 'ספק', 'סכום', 'הערות']);
    [...state.expenses].sort((a, b) => (a.date || '').localeCompare(b.date || ''))
      .forEach((e) => rows.push([fmtDate(e.date), e.description, e.category, e.vendor, e.amount, e.notes]));
    rows.push([]);
    rows.push(['הצעות מחיר']);
    rows.push(['עבודה', 'ספק', 'סכום', 'תאריך', 'בתוקף עד', 'סטטוס', 'הערות']);
    state.quotes.forEach((q) => rows.push([q.title, q.vendor, q.amount, fmtDate(q.date), fmtDate(q.validUntil), QUOTE_LABEL[q.status], q.notes]));
    rows.push([]);
    rows.push(['ספקים']);
    rows.push(['שם', 'תחום', 'טלפון', 'אימייל', 'הערות']);
    state.vendors.forEach((v) => rows.push([v.name, v.category, v.phone, v.email, v.notes]));
    rows.push([]);
    rows.push(['בדיקות תקופתיות']);
    rows.push(['בדיקה', 'אחרונה', 'הבאה', 'כל (חודשים)', 'בודק', 'הערות']);
    state.inspections.forEach((i) => rows.push([i.title, fmtDate(i.lastDate), fmtDate(inspectionNext(i)), i.intervalMonths, i.vendor, i.notes]));

    // BOM כדי שאקסל יזהה עברית ב-UTF-8
    const csv = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    download(`vaad-habayit-${year}.csv`, csv, 'text/csv;charset=utf-8');
    toast('קובץ CSV ירד. אפשר לפתוח אותו באקסל או ב-Google Sheets');
  }

  function importFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result);
      openForm({
        title: `ייבוא: ${file.name}`,
        saveLabel: 'ייבוא',
        fields: [{
          name: 'mode', label: 'איך לייבא?', type: 'select', value: 'merge', wide: true,
          options: [['merge', 'מיזוג: להוסיף רשומות חדשות בלי לגעת בקיימות (מומלץ)'], ['replace', 'שחזור מלא: להחליף את הנתונים הנוכחיים בתוכן הקובץ']],
          help: 'בשני המקרים נשמר קודם צילום מצב של הנתונים הנוכחיים, ואפשר לחזור אליו מההגדרות.',
        }],
        onSave: (v) => {
          if (v.mode === 'replace' && !confirm('להחליף את כל הנתונים הנוכחיים בתוכן הקובץ? צילום מצב יישמר לפני כן.')) return 'בוטל';
          try {
            const res = S.importJSON(state, text, v.mode);
            state = res.state;
            const a = res.added;
            toast(res.total
              ? `יובאו: ${a.payments} תשלומים, ${a.expenses} הוצאות, ${a.quotes} הצעות, ${a.vendors} ספקים${a.filled ? `, ${a.filled} פרטי דירות` : ''}`
              : 'לא נמצאו רשומות חדשות. כל מה שבקובץ כבר קיים.', 6000);
          } catch (err) {
            return err.message;
          }
        },
      });
    };
    reader.onerror = () => toast('לא הצלחתי לקרוא את הקובץ');
    reader.readAsText(file);
  }

  // ---------- אירועים ----------
  const ACTIONS = {
    'toggle-pay': (id, el) => togglePay(id, el.dataset.month || month),
    'quick-pay': (id) => markPaid(id, month),
    'add-payment': (id) => addPayment(id, month),
    'delete-payment': (id, el) => {
      const p = state.payments.find((x) => x.id === id);
      if (!p || !confirm(`למחוק את התשלום של ${money(p.amount)} על ${monthName(p.month)}?`)) return;
      state.payments = state.payments.filter((x) => x.id !== id);
      persist();
      el.closest('li').remove();
      render();
    },
    'pay-all-remaining': () => {
      const list = state.apartments.filter((a) => statusFor(a, month).key !== 'paid' && feeFor(a) > 0);
      if (!list.length) return toast('אין דירות לסמן (או שלא הוגדרו דמי ועד)');
      if (!confirm(`לסמן ${list.length} דירות כמשלמות על ${monthName(month)}?`)) return;
      const added = [];
      list.forEach((a) => {
        const rest = feeFor(a) - paidFor(a.id, month);
        const p = { id: S.uid('p'), aptId: a.id, month, amount: rest, date: todayStr(), method: '', note: '' };
        state.payments.push(p); added.push(p.id);
      });
      persist(); render();
      toast(`סומנו ${list.length} דירות`, 6000, () => { state.payments = state.payments.filter((p) => !added.includes(p.id)); persist(); render(); });
    },
    'edit-apartment': (id) => editApartment(id),
    'add-expense': () => editExpense(null),
    'edit-expense': (id) => editExpense(id),
    'add-vendor': () => editVendor(null),
    'edit-vendor': (id) => editVendor(id),
    'vendor-expenses': (name) => { filters.expenses = { scope: 'all', vendor: name, category: '', q: '' }; go('expenses'); },
    'add-quote': (title) => editQuote(null, title),
    'edit-quote': (id) => editQuote(id),
    'quote-status': (id, el) => {
      const q = state.quotes.find((x) => x.id === id);
      q.status = el.dataset.status;
      persist(); render();
      toast(q.status === 'approved' ? `ההצעה "${q.title}" אושרה` : `ההצעה "${q.title}" נדחתה`);
    },
    'quote-to-expense': (id) => {
      const q = state.quotes.find((x) => x.id === id);
      editExpense(null, { description: q.title, amount: q.amount || '', vendor: q.vendor, category: /זיפות|איטום|גג/.test(q.title) ? 'איטום וזיפות' : '', notes: 'לפי הצעת מחיר מ-' + fmtDate(q.date) });
    },
    'add-inspection': () => editInspection(null),
    'edit-inspection': (id) => editInspection(id),
    'inspection-done': (id) => {
      const i = state.inspections.find((x) => x.id === id);
      const prev = { lastDate: i.lastDate, nextDate: i.nextDate };
      i.lastDate = todayStr(); i.nextDate = '';
      persist(); render();
      toast(`${i.title}: נרשם שבוצעה היום. הבאה: ${fmtDate(inspectionNext(i))}`, 6000, () => { Object.assign(i, prev); persist(); render(); });
    },
    'edit-settings': () => editSettings(),
    'export-json': () => exportJSON(),
    goto: (id) => go(id),
    'download-snapshot': (key) => download(`vaad-snapshot-${key.split(':').slice(2, -1).join('-').replace(/[^\w-]/g, '')}.json`, S.restoreSnapshot(key), 'application/json'),
    'restore-snapshot': (key) => {
      if (!confirm('לשחזר את צילום המצב הזה? הנתונים הנוכחיים יישמרו קודם כצילום מצב נוסף.')) return;
      try {
        const res = S.importJSON(state, S.restoreSnapshot(key), 'replace');
        state = res.state;
        render();
        toast('השחזור הושלם');
      } catch (e) { toast(e.message); }
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = ACTIONS[el.dataset.action];
    if (fn) { e.preventDefault(); fn(el.dataset.id, el); }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('li[data-action]')) { e.preventDefault(); e.target.click(); }
  });

  viewEl.addEventListener('input', (e) => {
    const key = e.target.dataset.filter;
    if (!key) return;
    const [grp, prop] = key.split('.');
    filters[grp][prop] = e.target.value;
    render();
  });

  function go(v) {
    view = v;
    sessionStorage.setItem('vaad:view', v);
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

  function setMonth(m) {
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    month = m;
    sessionStorage.setItem('vaad:month', m);
    render();
  }
  $('#month-prev').addEventListener('click', () => setMonth(addMonths(month, -1)));
  $('#month-next').addEventListener('click', () => setMonth(addMonths(month, 1)));
  $('#month-today').addEventListener('click', () => setMonth(todayStr().slice(0, 7)));
  $('#month-input').addEventListener('change', (e) => setMonth(e.target.value));

  $('#btn-export-json').addEventListener('click', exportJSON);
  $('#btn-export-csv').addEventListener('click', exportCSV);
  $('#btn-import-json').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) importFile(f);
    e.target.value = '';
  });

  // שינוי מלשונית אחרת של האפליקציה
  window.addEventListener('storage', (e) => {
    if (e.key === S.STORAGE_KEY && e.newValue) {
      try { state = S._upgrade(JSON.parse(e.newValue)); render(); } catch (err) { /* ignore */ }
    }
  });

  render();

  if (loaded.report.keys.length) {
    const a = loaded.report.added;
    toast(`נמצאו נתונים מגרסה קודמת ומוזגו: ${a.payments} תשלומים, ${a.expenses} הוצאות, ${a.apartments + a.filled} פרטי דירות. שום דבר לא נמחק.`, 8000);
  }

  // ---------- PWA ----------
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed', err));
    });
  }
})();
