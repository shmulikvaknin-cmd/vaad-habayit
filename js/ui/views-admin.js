/* ועד הבית: הממשק, חלק 4 מתוך 7: מסכי הגבייה החריגה, ההוצאות, הספקים, ההגדרות ודוח בדיקת הנתונים.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
'use strict';

  // ---------- גבייה חריגה ----------
  function renderSpecials() {
    const sp = specialById(activeSpecial);
    if (sp) return renderSpecialDetail(sp);
    const f = filters.specials;
    const list = state.specials.filter((s) => f.status === 'all' || s.status === f.status)
      .sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || (b.createdAt || '').localeCompare(a.createdAt || ''));
    return `
    <section class="panel">
      <div class="panel-head"><h2>${kindTag('special')} גבייה חריגה</h2><button type="button" class="btn primary" data-action="add-special">+ גבייה חריגה חדשה</button></div>
      <p class="hint">גבייה חד-פעמית מעבר לוועד החודשי, למשל זיפות הגג או תיקון חריג. הכסף נשמר בקופה נפרדת ולא נכנס ליתרת הקופה השוטפת.</p>
      <div class="filters"><div class="seg" role="group">${[['all', 'הכל'], ['open', 'פתוחות'], ['closed', 'סגורות']].map(([v, l]) => `<button type="button" class="${f.status === v ? 'on' : ''}" data-action="sp-filter" data-id="${v}">${l}</button>`).join('')}</div></div>
      <div class="cards">
        ${list.length ? list.map((s) => { const st = specialTotals(s); return `
          <article class="quote special ${s.status}">
            <header><strong>${esc(s.title)}</strong><span class="badge ${s.status === 'closed' ? 'exempt' : 'pending'}">${s.status === 'closed' ? 'סגורה' : 'פתוחה'}</span></header>
            ${s.purpose ? `<p class="muted">${esc(s.purpose)}</p>` : ''}
            <p class="quote-amount">${money(st.collected)} <small class="muted">מתוך ${money(st.expected)}</small></p>
            <span class="bar-line big"><span style="width:${st.pct}%"></span></span>
            <p class="muted">${st.paidCount}/${st.participants} דירות שילמו · ${st.pct}%${num(s.amountPerApt) ? ` · ${money(s.amountPerApt)} לדירה` : ''}${s.dueDate ? ` · עד ${fmtDate(s.dueDate)}` : ''}</p>
            ${st.spent ? `<p class="muted">הוצאות מהקופה: ${money(st.spent)} · יתרה: ${money(st.balance)}</p>` : ''}
            <div class="row-actions"><button type="button" class="btn small primary" data-action="open-special" data-id="${s.id}">פתיחה</button>
              <button type="button" class="btn small ghost" data-action="edit-special" data-id="${s.id}">עריכה</button></div>
          </article>`; }).join('') : '<p class="empty">אין גביות חריגות</p>'}
      </div>
    </section>`;
  }

  function renderSpecialDetail(sp) {
    const st = specialTotals(sp);
    const rows = state.apartments.map((a) => ({ a, s: specialStatus(sp, a) }));
    const f = filters.payments;
    const shown = rows.filter((x) => f.status === 'all' || (f.status === 'paid' ? x.s.key === 'paid' : x.s.debt > 0 || x.s.key === 'nofee'));
    const debtors = rows.filter((x) => x.s.debt > 0);
    const textFor = (x) => M.reminderText({ name: nameOf(x.a), aptNumber: x.a.label, period: `גבייה חריגה: ${sp.title}`, amount: x.s.debt, kind: 'special', settings: state.settings });
    const spent = state.expenses.filter((e) => e.fund === sp.id);
    const counts = { all: rows.length, paid: rows.filter((x) => x.s.key === 'paid').length, debt: rows.filter((x) => x.s.debt > 0 || x.s.key === 'nofee').length };
    return `
    <section class="panel">
      <div class="panel-head">
        <button type="button" class="btn small ghost" data-action="close-special-view">→ כל הגביות</button>
        <div class="row-actions"><button type="button" class="btn small ghost" data-action="edit-special" data-id="${sp.id}">עריכה</button>
          <button type="button" class="btn small ghost" data-action="add-expense" data-id="${sp.id}">+ הוצאה מהקופה</button></div>
      </div>
      <h2 class="special-title">${kindTag('special')} ${esc(sp.title)}</h2>
      ${sp.purpose ? `<p class="muted">${esc(sp.purpose)}</p>` : ''}
      <div class="metrics small">
        ${metric('💰', 'נאסף', money(st.collected), `מתוך ${money(st.expected)}`, 'green')}
        ${metric('📊', 'אחוז גבייה', `${st.pct}%`, `${st.paidCount}/${st.participants} דירות`, 'amber')}
        ${metric('⚠️', 'עוד חסר', money(st.debt), countLabel(debtors.length, 'דירה אחת', 'דירות'), 'coral')}
        ${metric('🏦', 'יתרת הקופה', money(st.balance), st.spent ? `הוצאות ${money(st.spent)}` : sp.dueDate ? `עד ${fmtDate(sp.dueDate)}` : '', 'indigo')}
      </div>
      <div class="apt-grid">${rows.map(({ a, s }) => `
        <button type="button" class="apt-tile ${s.key}" data-action="toggle-special-pay" data-id="${a.id}" ${s.key === 'exempt' ? 'disabled' : ''} aria-label="דירה ${a.label}: ${s.label}">
          <span class="apt-num">${a.label}</span><span class="apt-owner">${esc(nameOf(a)) || '&nbsp;'}</span>
          <span class="apt-status">${s.key === 'paid' ? '✓ ' : ''}${s.label}</span><span class="apt-sub">${statusSub(s)}</span></button>`).join('')}</div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>משלמים וחייבים</h2>
        <div class="seg" role="group">${[['all', 'הכל'], ['paid', 'שילמו'], ['debt', 'חייבים']].map(([v, l]) => `<button type="button" class="${f.status === v ? 'on' : ''}" data-action="pay-filter" data-id="${v}">${l} <span class="count">${counts[v]}</span></button>`).join('')}</div></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>דירה</th><th>דייר</th><th>לתשלום</th><th>שולם</th><th>סטטוס</th><th class="actions-col">פעולות</th></tr></thead>
        <tbody>${shown.map(({ a, s }) => {
          const p = specialPaymentsFor(sp, a.id).slice(-1)[0];
          const rc = p && validReceipt(p.id);
          return `<tr><td class="num-cell">${a.label}${splitTag(a)}</td><td>${esc(nameOf(a))}</td><td>${s.key === 'exempt' ? '—' : money(s.due)}</td><td>${s.paid ? money(s.paid) : '—'}${p ? `<small class="block muted">${fmtDate(p.date)}</small>` : ''}</td>
            <td><span class="badge ${s.key}">${s.label}</span></td>
            <td class="actions-col">
              ${s.key === 'exempt' ? '' : s.key === 'paid' ? `<button type="button" class="btn small ghost" data-action="toggle-special-pay" data-id="${a.id}">✗ לא שולם</button>` : `<button type="button" class="btn small primary" data-action="new-payment" data-id="${a.id}" data-kind="${sp.id}">₪ תשלום</button>`}
              ${s.debt > 0 ? waButtons(a, textFor({ a, s }), `תזכורת: ${sp.title}, דירה ${a.label}`) : ''}
              ${rc ? `<button type="button" class="btn small ghost" data-action="open-receipt" data-id="${rc.id}">🧾 ${rc.no}</button>` : p ? `<button type="button" class="btn small ghost" data-action="issue-special-receipt" data-id="${p.id}">🧾 הפקה</button>` : ''}
              <button type="button" class="btn small ghost" data-action="special-apt-edit" data-id="${a.id}" aria-label="סכום לדירה ${a.label}">⚙️</button>
            </td></tr>`;
        }).join('') || emptyRow('אין דירות בסינון הזה', 6)}</tbody>
      </table></div>
      ${debtors.length ? `<div class="row-actions"><button type="button" class="btn small ghost" data-action="copy-text" data-text="${esc(`גבייה חריגה: ${sp.title}. טרם שילמו:\n` + debtors.map((x) => `דירה ${x.a.label}${nameOf(x.a) ? ' (' + nameOf(x.a) + ')' : ''}: ${money(x.s.debt)}`).join('\n'))}">📋 העתקת רשימת החייבים</button></div>` : ''}
    </section>

    ${spent.length ? `<section class="panel"><div class="panel-head"><h2>הוצאות מהקופה</h2></div><ul class="simple-list">${spent.map((e) => `<li data-action="edit-expense" data-id="${e.id}" tabindex="0" role="button"><span><strong>${esc(e.description)}</strong><small>${fmtDate(e.date)}${e.vendor ? ' · ' + esc(e.vendor) : ''}</small></span><span class="amount out">${money(e.amount)}</span></li>`).join('')}</ul></section>` : ''}`;
  }

  // ---------- הוצאות ----------
  const fundLabel = (f) => (!f || f === 'monthly' ? 'קופה שוטפת' : (specialById(f) || {}).title || 'גבייה חריגה');

  function renderExpenses() {
    const f = filters.expenses;
    const q = f.q.trim().toLowerCase();
    const inScope = (d) => (f.scope === 'month' ? (d || '').startsWith(month) : f.scope === 'range' ? inRange((d || '').slice(0, 7)) : f.scope === 'year' ? (d || '').startsWith(month.slice(0, 4)) : true);
    const vendors = [...new Set([...state.vendors.map((v) => v.name), ...state.expenses.map((e) => e.vendor)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
    const cats = [...new Set(state.expenses.map((e) => e.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
    const list = state.expenses.filter((e) => inScope(e.date)).filter((e) => !f.vendor || e.vendor === f.vendor).filter((e) => !f.category || e.category === f.category)
      .filter((e) => !f.fund || (e.fund || 'monthly') === f.fund).filter((e) => !q || `${e.description} ${e.vendor} ${e.category} ${e.notes}`.toLowerCase().includes(q))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const incomes = state.incomes.filter((i) => inScope(i.date)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const byCat = {};
    list.forEach((e) => { byCat[e.category || 'כללי'] = (byCat[e.category || 'כללי'] || 0) + num(e.amount); });
    const catMax = Math.max(1, ...Object.values(byCat));
    const scopeLabel = f.scope === 'month' ? monthName(month) : f.scope === 'range' ? rangeLabel() : f.scope === 'year' ? `שנת ${month.slice(0, 4)}` : 'כל התקופה';
    const t = totals(month);
    return `
    <div class="metrics small">
      ${metric('🏦', 'יתרה בקופה השוטפת', money(t.balance), num(state.settings.openingBalance) ? `כולל יתרת פתיחה ${money(state.settings.openingBalance)}` : '', t.balance < 0 ? 'red' : 'indigo')}
      ${metric('📥', `הכנסות ${monthName(month)}`, money(t.income), '', 'green')}
      ${metric('📤', `הוצאות ${monthName(month)}`, money(t.expenses), '', 'coral')}
      ${metric('🏗️', 'קופות גבייה חריגה', money(t.specialsBalance), 'נפרדות מהקופה השוטפת', 'amber')}
    </div>
    <section class="panel">
      <div class="panel-head"><h2>הוצאות · ${scopeLabel}</h2><button type="button" class="btn primary" data-action="add-expense">+ הוצאה חדשה</button></div>
      <div class="filters">
        <label>תקופה<select data-filter="expenses.scope">${[['month', 'החודש הנבחר'], ['range', 'מחודש עד חודש'], ['year', 'כל השנה'], ['all', 'הכול']].map(([v, l]) => `<option value="${v}" ${f.scope === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>קופה<select data-filter="expenses.fund"><option value="">כל הקופות</option><option value="monthly" ${f.fund === 'monthly' ? 'selected' : ''}>קופה שוטפת</option>${state.specials.map((s) => `<option value="${s.id}" ${f.fund === s.id ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select></label>
        <label>ספק<select data-filter="expenses.vendor"><option value="">כל הספקים</option>${vendors.map((v) => `<option ${f.vendor === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>קטגוריה<select data-filter="expenses.category"><option value="">הכול</option>${cats.map((c) => `<option ${f.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="grow">חיפוש<input type="search" data-filter="expenses.q" value="${esc(f.q)}" placeholder="תיאור, ספק…"></label>
      </div>
      ${f.scope === 'range' ? rangePicker() : ''}
      <p class="total-line">סה"כ: <strong>${money(sum(list))}</strong> · ${countLabel(list.length, 'הוצאה אחת', 'הוצאות')}</p>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>תאריך</th><th>תיאור</th><th>קטגוריה</th><th>ספק</th><th>קופה</th><th>סכום</th><th class="actions-col"></th></tr></thead>
        <tbody>${list.length ? list.map((e) => `<tr><td>${fmtDate(e.date)}</td><td>${esc(e.description)}${e.notes ? `<small class="block muted">${esc(e.notes)}</small>` : ''}</td>
          <td><span class="tag">${esc(e.category)}</span></td><td>${esc(e.vendor)}</td><td>${e.fund && e.fund !== 'monthly' ? kindTag('special') + ' ' : ''}<small>${esc(fundLabel(e.fund))}</small></td>
          <td class="amount out">${money(e.amount)}</td><td class="actions-col"><button type="button" class="btn small ghost" data-action="edit-expense" data-id="${e.id}" aria-label="עריכה">✏️</button></td></tr>`).join('') : emptyRow('אין הוצאות בתקופה או בסינון הזה', 7)}</tbody>
      </table></div>
    </section>
    ${Object.keys(byCat).length ? `<section class="panel"><div class="panel-head"><h2>לפי קטגוריה</h2></div><ul class="cat-bars">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<li><span class="cat-name">${esc(c)}</span><span class="cat-bar"><span style="width:${(v / catMax) * 100}%"></span></span><span class="cat-val">${money(v)}</span></li>`).join('')}</ul></section>` : ''}
    <section class="panel">
      <div class="panel-head"><h2>הכנסות נוספות · ${scopeLabel}</h2><button type="button" class="btn small ghost" data-action="add-income">+ הכנסה</button></div>
      <p class="hint">הכנסות שאינן דמי ועד, למשל החזר ביטוח. נכנסות לקופה השוטפת.</p>
      <ul class="simple-list">${incomes.length ? incomes.map((i) => `<li data-action="edit-income" data-id="${i.id}" tabindex="0" role="button"><span><strong>${esc(i.description || i.category)}</strong><small>${fmtDate(i.date)} · ${esc(i.category)}</small></span><span class="amount in">${money(i.amount)}</span></li>`).join('') : '<li class="empty">אין הכנסות נוספות בתקופה</li>'}</ul>
    </section>`;
  }

  // ---------- ספקים, הצעות ובדיקות ----------
  const QUOTE_LABEL = { pending: 'ממתינה', approved: 'אושרה', rejected: 'נדחתה' };

  function renderVendors() {
    const f = filters.quotes;
    const today = todayStr();
    const quotes = state.quotes.filter((q) => f.status === 'all' || q.status === f.status)
      .sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || (b.date || '').localeCompare(a.date || ''));
    const spentBy = (name) => sum(state.expenses.filter((e) => e.vendor === name));
    const insp = [...state.inspections].sort((a, b) => (inspectionNext(a) || '9999').localeCompare(inspectionNext(b) || '9999'));
    return `
    <section class="panel">
      <div class="panel-head"><h2>📝 הצעות מחיר</h2><button type="button" class="btn primary" data-action="add-quote">+ הצעה חדשה</button></div>
      <div class="filters"><label>סטטוס<select data-filter="quotes.status">${[['all', 'הכול'], ['pending', 'ממתינות'], ['approved', 'אושרו'], ['rejected', 'נדחו']].map(([v, l]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="cards">${quotes.length ? quotes.map((q) => `
        <article class="quote ${q.status}">
          <header><strong>${esc(q.title)}</strong><span class="badge ${q.status}">${QUOTE_LABEL[q.status]}</span></header>
          <p class="quote-amount">${num(q.amount) ? money(q.amount) : '<span class="muted">ללא סכום</span>'}</p>
          <p class="muted">${esc(q.vendor) || 'ספק לא צוין'} · ${fmtDate(q.date)}${q.validUntil ? ` · בתוקף עד ${fmtDate(q.validUntil)}` : ''}</p>
          ${q.notes ? `<p>${esc(q.notes)}</p>` : ''}
          <div class="row-actions">
            ${q.status === 'pending' ? `<button type="button" class="btn small primary" data-action="quote-status" data-id="${q.id}" data-status="approved">אישור</button><button type="button" class="btn small ghost" data-action="quote-status" data-id="${q.id}" data-status="rejected">דחייה</button>` : ''}
            ${q.status === 'approved' ? `<button type="button" class="btn small primary" data-action="quote-to-special" data-id="${q.id}">גבייה חריגה לעבודה</button><button type="button" class="btn small ghost" data-action="quote-to-expense" data-id="${q.id}">רישום כהוצאה</button>` : ''}
            <button type="button" class="btn small ghost" data-action="edit-quote" data-id="${q.id}">עריכה</button>
          </div></article>`).join('') : '<p class="empty">אין הצעות מחיר בסינון הזה</p>'}</div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>🛗 בדיקות בטיחות ותחזוקה</h2><button type="button" class="btn primary" data-action="add-inspection">+ בדיקה</button></div>
      <div class="cards">${insp.length ? insp.map((i) => {
        const next = inspectionNext(i);
        const d = next ? daysBetween(today, next) : null;
        const tone = d === null ? 'info' : d < 0 ? 'danger' : d <= 14 ? 'warn' : d <= 45 ? 'info' : 'ok';
        const when = d === null ? 'חסר תאריך' : d < 0 ? `באיחור של ${-d} ימים` : d === 0 ? 'היום' : `בעוד ${d} ימים`;
        return `<article class="inspection ${tone}"><header><strong>${esc(i.title)}</strong><span class="badge ${tone}">${when}</span></header>
          <dl><div><dt>בדיקה אחרונה</dt><dd>${fmtDate(i.lastDate) || '—'}</dd></div><div><dt>הבדיקה הבאה</dt><dd>${fmtDate(next) || '—'}</dd></div>
          <div><dt>תדירות</dt><dd>כל ${i.intervalMonths} חודשים</dd></div>${i.vendor ? `<div><dt>בודק / ספק</dt><dd>${esc(i.vendor)}</dd></div>` : ''}</dl>
          ${i.notes ? `<p class="muted">${esc(i.notes)}</p>` : ''}
          <div class="row-actions"><button type="button" class="btn small primary" data-action="inspection-done" data-id="${i.id}">בוצעה היום</button><button type="button" class="btn small ghost" data-action="edit-inspection" data-id="${i.id}">עריכה</button></div></article>`;
      }).join('') : '<p class="empty">אין בדיקות. הוסף למשל את בדיקת הבטיחות של המעלית.</p>'}</div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>🤝 ספקים</h2><button type="button" class="btn primary" data-action="add-vendor">+ ספק חדש</button></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>שם</th><th>תחום</th><th>טלפון</th><th>שולם עד היום</th><th class="actions-col"></th></tr></thead>
        <tbody>${state.vendors.length ? [...state.vendors].sort((a, b) => a.name.localeCompare(b.name, 'he')).map((v) => `<tr>
          <td><strong>${esc(v.name)}</strong>${v.notes ? `<small class="block muted">${esc(v.notes)}</small>` : ''}</td><td>${esc(v.category)}</td>
          <td>${v.phone ? `<a href="tel:${esc(v.phone)}" dir="ltr" class="phone">${esc(v.phone)}</a>` : ''}</td><td>${money(spentBy(v.name))}</td>
          <td class="actions-col"><button type="button" class="btn small ghost" data-action="vendor-expenses" data-id="${esc(v.name)}">הוצאות</button><button type="button" class="btn small ghost" data-action="edit-vendor" data-id="${v.id}" aria-label="עריכה">✏️</button></td></tr>`).join('') : emptyRow('עוד אין ספקים', 5)}</tbody></table></div>
    </section>`;
  }

  // ---------- הגדרות ----------
  function renderSettings() {
    const s = state.settings;
    return `
    <section class="panel">
      <div class="panel-head"><h2>פרטי הבניין והגבייה</h2><button type="button" class="btn primary" data-action="edit-settings">עריכה</button></div>
      <dl class="settings-list">
        <div><dt>שם (מופיע בקבלות)</dt><dd>${esc(s.buildingName)}</dd></div>
        <div><dt>כתובת</dt><dd>${esc(s.address)}</dd></div>
        <div><dt>דמי ועד חודשיים (ברירת מחדל)</dt><dd>${num(s.monthlyFee) ? money(s.monthlyFee) : '<span class="muted">לא הוגדר</span>'}</dd></div>
        <div><dt>יום אחרון לתשלום</dt><dd>${esc(s.dueDay)} בחודש</dd></div>
        <div><dt>חוב מצטבר מחושב מ</dt><dd>${trackingStart() ? monthName(trackingStart()) : '—'}${s.trackingStart ? '' : ' <small class="muted">(אוטומטי)</small>'}</dd></div>
        <div><dt>יתרת פתיחה</dt><dd>${money(s.openingBalance)}${s.openingBalanceDate ? ` (נכון ל-${fmtDate(s.openingBalanceDate)})` : ''}</dd></div>
        <div><dt>הפקת קבלה אוטומטית</dt><dd>${s.autoReceipt ? 'כן' : 'לא'}${s.autoReceipt && s.autoOpenReceipt ? ', ונפתחת מיד' : ''}</dd></div>
        <div><dt>חתימה בקבלות ובתזכורות</dt><dd>${esc(s.committeeName) || '<span class="muted">ועד הבית</span>'}</dd></div>
      </dl>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>דיירים: דירות 1–16 (${state.apartments.length} יחידות)</h2><span class="hint">סכום ריק = ברירת המחדל של הבניין</span></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>דירה</th><th>קומה</th><th>בעלים</th><th>שוכר</th><th>טלפון</th><th>אימייל</th><th>דמי ועד</th><th class="actions-col"></th></tr></thead>
        <tbody>${state.apartments.map((a) => `<tr><td class="num-cell">${a.label}${splitTag(a)}</td><td>${esc(a.floor)}</td><td>${esc(a.owner)}</td><td>${esc(a.tenant)}</td><td><span dir="ltr" class="phone">${esc(a.phone)}</span></td><td><small>${esc(a.email)}</small></td>
          <td>${a.exempt ? '<span class="badge exempt">פטור</span>' : hasOwnFee(a) ? money(a.monthlyFee) : `<span class="muted">${num(s.monthlyFee) ? money(s.monthlyFee) : '—'}</span>`}</td>
          <td class="actions-col"><button type="button" class="btn small ghost" data-action="edit-apartment" data-id="${a.id}" aria-label="עריכת דירה ${a.label}">✏️</button></td></tr>`).join('')}</tbody>
      </table></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>🔎 בדיקת נתונים, ייבוא ושחזור</h2><button type="button" class="btn primary" data-action="goto" data-id="report">לדוח בדיקת הנתונים</button></div>
      <p class="muted">מה נמצא במקור הישן, מה תוקן, מצב כל דירה בחודש הנבחר, ייבוא מהאפליקציה הקודמת וצילומי מצב לשחזור.</p>
    </section>`;
  }

  // ---------- דוח בדיקת נתונים ----------
  function renderReport() {
    const d = S.diagnose(state);
    const statuses = state.apartments.map((a) => ({ a, st: statusFor(a, month), lp: lastPayment(a.id, month) }));
    const paid = statuses.filter((x) => x.st.key === 'paid');
    const owe = statuses.filter((x) => isDebtor(x.st));
    const reasonLabel = (r) => (r.startsWith('legacy-') ? 'נתונים ישנים: ' + r.slice(7)
      : { 'before-migration': 'לפני Migration', 'before-remap': 'לפני מיפוי מחדש', 'before-repair': 'לפני תיקון', 'before-import': 'לפני ייבוא', 'before-replace': 'לפני החלפה', corrupt: 'קובץ פגום' }[r] || r);
    const counts = [['דירות', state.apartments.length], ['דיירים עם שם', state.apartments.filter((a) => nameOf(a)).length], ['עם טלפון', state.apartments.filter((a) => a.phone).length],
      ['תשלומים חודשיים', state.payments.length], ['הוצאות', state.expenses.length], ['הכנסות נוספות', state.incomes.length], ['גביות חריגות', state.specials.length],
      ['תשלומי גבייה חריגה', state.specialPayments.length], ['קבלות', state.receipts.length], ['מטלות', state.tasks.length], ['ספקים', state.vendors.length], ['הצעות מחיר', state.quotes.length],
      ...Object.entries(state.archive || {}).map(([k, l]) => [`ארכיון: ${{ minutes: 'פרוטוקולים', receiptFiles: 'קובצי קבלות' }[k] || k}`, l.length])];
    return `
    <section class="panel">
      <div class="panel-head"><h2>🔎 דוח בדיקת נתונים</h2><div class="row-actions"><button type="button" class="btn small ghost" data-action="goto" data-id="settings">→ הגדרות</button><button type="button" class="btn small ghost" data-action="print-report">🖨️ הדפסה</button></div></div>
      <p class="muted">הדוח נבנה מהנתונים שבמכשיר הזה: מה נמצא במקורות הישנים, מה מוזג, מה תוקן, ומה מצב הגבייה בחודש הנבחר.</p>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>1. מקורות ישנים שנמצאו במכשיר</h2></div>
      ${d.sources.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>מפתח</th><th>סוג</th><th>דירות</th><th>תשלומים</th><th>הוצאות</th><th>גבייה חריגה</th><th>חסרים כאן</th></tr></thead><tbody>
        ${d.sources.map((s) => `<tr><td><code>${esc(s.key)}</code></td><td>${esc(s.format)}</td>${s.counts ? `<td>${s.counts.apartments}</td><td>${s.counts.payments}</td><td>${s.counts.expenses}</td><td>${s.counts.specialPayments}</td><td>${s.missing ? `<span class="badge unpaid">${s.missing}</span>` : '<span class="badge paid">0</span>'}</td>` : '<td colspan="5">לא ניתן לקרוא</td>'}</tr>`).join('')}
      </tbody></table></div>` : `<div class="notice">
        <p><strong>במכשיר הזה לא נמצאו נתונים של האפליקציה הקודמת.</strong></p>
        <p>האפליקציה הקודמת של ועד הבית שמרה את הנתונים בתוך Claude ולא בדפדפן, ולכן האפליקציה הזו לא יכולה לקרוא אותם ישירות. כדי להעביר אותם:</p>
        <ol><li>פותחים את האפליקציה הקודמת ונכנסים ללשונית "דוחות וייצוא".</li>
          <li>מורידים את שלושת הקבצים: רשימת דיירים, היסטוריית תשלומים, הכנסות והוצאות.</li>
          <li>לוחצים כאן על "ייבוא קובצי CSV" ובוחרים את שלושתם יחד.</li></ol>
        <p>הייבוא רק ממזג: לא מוחק ולא דורס, ותשלום שכבר קיים לא ייכנס פעמיים.</p></div>`}
      <div class="row-actions"><button type="button" class="btn primary" data-action="import-csv">📥 ייבוא קובצי CSV מהאפליקציה הקודמת</button><button type="button" class="btn ghost" data-action="import-json">📥 ייבוא קובץ JSON</button></div>
    </section>
    <section class="panel"><div class="panel-head"><h2>2. מה יש כרגע באפליקציה</h2></div>
      <div class="count-grid">${counts.map(([l, n]) => `<div><strong>${n}</strong><span>${esc(l)}</span></div>`).join('')}</div></section>
    <section class="panel">
      <div class="panel-head"><h2>3. יומן מיזוג ותיקונים</h2></div>
      <h3 class="sub-h">ייבוא ומיזוג</h3>
      <ul class="log">${state.meta.importLog.slice().reverse().map((l) => `<li><small>${new Date(l.at).toLocaleString('he-IL')}</small> ${esc(l.text)}</li>`).join('') || '<li class="muted">עוד לא בוצע ייבוא</li>'}</ul>
      <h3 class="sub-h">תיקונים שבוצעו בנתונים</h3>
      <ul class="log">${state.meta.repairLog.slice().reverse().map((l) => `<li><small>${new Date(l.at).toLocaleString('he-IL')}</small> ${esc(l.text)}</li>`).join('') || '<li class="muted">לא נדרשו תיקונים</li>'}</ul>
      <h3 class="sub-h">מה תוקן במיפוי</h3>
      <ul class="log fixed">
        <li>תשלומים מהאפליקציה הקודמת נשמרו לפי מזהה דייר (t1–t16) ושנה וחודש נפרדים. המיפוי הקודם דילג עליהם, ולכן חודשים כמו דצמבר הוצגו כלא משולמים. עכשיו כל תשלום ממופה לדירה ולחודש הנכונים.</li>
        <li>דירה עם דמי ועד 0 באפליקציה הקודמת היא דירה פטורה. קודם היא הוצגה בטעות כ"לא שולם"; עכשיו היא "פטור" ולא נספרת בחובות.</li>
        <li>דירה בלי סכום מוגדר ובלי תשלום מוצגת "לא הוגדר סכום" במקום "לא שולם" שגוי.</li>
        <li>גבייה חריגה מהאפליקציה הקודמת (שנשמרה כהכנסה) עוברת ללשונית "גבייה חריגה", בקופה נפרדת.</li>
        <li>מטלות מהאפליקציה הקודמת עוברות למסך "מטלות ותזכורות".</li>
        <li>שמות ברירת מחדל כמו "דייר דירה 5" לא נחשבים שם אמיתי.</li>
        <li>תשלום כפול ממיזוג קודם מוסר רק כשהוא זהה לגמרי (דירה, חודש, סכום ותאריך), וכל הסרה נרשמת ביומן.</li>
      </ul>
      ${d.suspects.length ? `<h3 class="sub-h">לבדיקה ידנית: יותר מתשלום אחד לאותה דירה באותו חודש</h3>
        <ul class="log">${d.suspects.map((x) => `<li>דירה ${aptNum(x.aptId)}, ${monthName(x.month)}: ${x.count} תשלומים, סה"כ ${money(x.total)} <button type="button" class="btn small ghost" data-action="edit-apartment" data-id="${x.aptId}">פתיחה</button></li>`).join('')}</ul>` : ''}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>4. מצב הגבייה: ${monthName(month)}</h2><span class="hint">אפשר להחליף חודש בבורר למעלה</span></div>
      <p class="total-line"><span class="badge paid">שילמו: ${paid.length}</span> <span class="badge unpaid">חייבות: ${owe.length}</span> ${statuses.some((x) => x.st.key === 'exempt') ? `<span class="badge exempt">פטורות: ${statuses.filter((x) => x.st.key === 'exempt').length}</span>` : ''}</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>דירה</th><th>דייר</th><th>סטטוס</th><th>לתשלום</th><th>שולם</th><th>תאריך</th><th>קבלה</th></tr></thead><tbody>
        ${statuses.map(({ a, st, lp }) => { const rc = lp && validReceipt(lp.id); return `<tr class="row-${st.key}"><td class="num-cell">${a.label}${splitTag(a)}</td><td>${esc(nameOf(a))}</td><td><span class="badge ${st.key}">${st.label}</span></td>
          <td>${st.due ? money(st.due) : '—'}</td><td>${st.paid ? money(st.paid) : '—'}</td><td>${lp ? fmtDate(lp.date) : '—'}</td>
          <td>${rc ? `<button type="button" class="btn small ghost" data-action="open-receipt" data-id="${rc.id}">${rc.no}</button>` : '—'}</td></tr>`; }).join('')}
      </tbody></table></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>5. צילומי מצב לשחזור</h2></div>
      <p class="muted">לפני כל Migration, תיקון, ייבוא או שחזור נשמר צילום מצב בדפדפן (10 אחרונים).</p>
      <ul class="simple-list">${d.snapshots.length ? d.snapshots.slice().reverse().map((sn) => `<li><span><strong>${esc(reasonLabel(sn.reason))}</strong><small>${new Date(sn.at).toLocaleString('he-IL')}</small></span>
        <span><button type="button" class="btn small ghost" data-action="download-snapshot" data-id="${esc(sn.key)}">הורדה</button> <button type="button" class="btn small ghost" data-action="restore-snapshot" data-id="${esc(sn.key)}">שחזור</button></span></li>`).join('') : '<li class="empty">אין עדיין צילומי מצב</li>'}</ul>
    </section>`;
  }

  const VIEWS = { dashboard: renderDashboard, payments: renderPayments, specials: renderSpecials, receipts: renderReceipts, tasks: renderTasks, expenses: renderExpenses, vendors: renderVendors, settings: renderSettings, report: renderReport };
  const TAB_OF = { report: 'settings' };
  const NO_MONTH = ['specials', 'settings', 'vendors'];

  function render() {
    if (!VIEWS[view]) view = 'dashboard';
    const tab = TAB_OF[view] || view;
    document.querySelectorAll('.tabs button').forEach((b) => {
      const on = b.dataset.view === tab;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('#month-input').value = month;
    $('#month-label').textContent = monthName(month);
    $('#month-bar').hidden = NO_MONTH.includes(view) && !(view === 'specials' && false);
    $('#building-title').textContent = state.settings.buildingName || 'ועד בית';
    $('#building-sub').textContent = `16 דירות · ${state.apartments.length} יחידות ·${state.settings.address || ''}`;
    document.title = state.settings.buildingName || 'ועד בית';
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.filter : null;
    const caret = focusKey && active.selectionStart;
    viewEl.innerHTML = VIEWS[view]();
    if (focusKey) {
      const el = viewEl.querySelector(`[data-filter="${focusKey}"]`);
      if (el) { el.focus(); if (caret !== null && el.setSelectionRange) try { el.setSelectionRange(caret, caret); } catch (e) { /* select */ } }
    }
  }
