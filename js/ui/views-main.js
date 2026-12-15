/* ועד הבית: הממשק, חלק 3 מתוך 7: רכיבים, ומסכי לוח הבקרה, התשלומים החודשיים, הקבלות והמטלות.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
'use strict';

  // ---------- רכיבים ----------
  const kindTag = (k) => (k === 'special' ? '<span class="kind-tag special">חריגה</span>' : '<span class="kind-tag monthly">חודשי</span>');
  const statusSub = (st) => (st.key === 'partial' ? `${money(st.paid)} מתוך ${money(st.due)}` : st.key === 'paid' ? money(st.paid) : st.key === 'unpaid' ? money(st.due) : '');
  const emptyRow = (text, cols) => `<tr><td colspan="${cols}" class="empty">${text}</td></tr>`;
  const metric = (icon, label, value, sub, tone, action) => `<button type="button" class="metric ${tone}" ${action ? `data-action="${action}"` : 'disabled'}>
      <span class="metric-icon" aria-hidden="true">${icon}</span><span class="metric-label">${esc(label)}</span>
      <strong class="metric-value">${value}</strong>${sub ? `<span class="metric-sub">${sub}</span>` : ''}</button>`;

  function aptTile(a) {
    const st = statusFor(a, month);
    return `<button type="button" class="apt-tile ${st.key}" data-action="toggle-pay" data-id="${a.id}" ${st.key === 'exempt' ? 'disabled' : ''}
      aria-label="דירה ${a.label}, ${st.label}${nameOf(a) ? ', ' + esc(nameOf(a)) : ''}">
      <span class="apt-num">${a.label}${splitTag(a)}</span><span class="apt-owner">${esc(nameOf(a)) || '&nbsp;'}</span>
      <span class="apt-status">${st.key === 'paid' ? '✓ ' : ''}${st.label}</span><span class="apt-sub">${statusSub(st)}${feeNote(a)}</span></button>`;
  }
  const splitTag = (a) => (a.split ? ' <span class="split-tag">דירה מחולקת</span>' : '');
  // תעריף שונה מברירת המחדל מוצג על כרטיס הדירה
  const feeNote = (a) => (!a.exempt && hasOwnFee(a) && num(a.monthlyFee) !== num(state.settings.monthlyFee) ? `<small class="fee-note">תעריף ${money(a.monthlyFee)}</small>` : '');
  const excludedLabel = (x) => { const a = state.apartments.find((u) => u.id === x); return a ? a.label : String(x); };
  // "12, 4ב" ← מזהי יחידות. מספר של דירה מחולקת מוציא את כל היחידות שלה.
  function parseExcluded(text) {
    const out = [];
    for (const tok of String(text || '').split(/[,\s]+/).filter(Boolean)) {
      const m = tok.match(/^(\d{1,2})([אב])?$/);
      if (!m) continue;
      const units = state.apartments.filter((a) => a.number === Number(m[1]) && (!m[2] || a.unit === m[2]));
      for (const a of units) if (!out.includes(a.id)) out.push(a.id);
    }
    return out;
  }

  function waButtons(apt, text, subject, extra = '') {
    return `<button type="button" class="btn small wa" data-action="send-wa" data-id="${apt.id}" data-text="${esc(text)}" ${extra}>💬 וואטסאפ</button>
      <button type="button" class="btn small ghost" data-action="send-mail" data-id="${apt.id}" data-text="${esc(text)}" data-subject="${esc(subject)}" title="${apt.email ? esc(apt.email) : 'אין אימייל לדירה'}">✉️</button>
      <button type="button" class="btn small ghost" data-action="copy-text" data-text="${esc(text)}" aria-label="העתקה">📋</button>`;
  }

  // ---------- לוח בקרה ----------
  function renderDashboard() {
    const t = totals(month);
    const items = assistantItems();
    const today = new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const openTasks = state.tasks.filter((x) => x.status !== 'done').length;
    const openSpecials = state.specials.filter((s) => s.status !== 'closed');
    const ring = `conic-gradient(#10b981 ${t.pct * 3.6}deg, rgba(255,255,255,.25) 0)`;
    const waiting = t.billable - t.paidCount;

    return `
    <section class="hero">
      <div class="hero-date"><span>${esc(today)}</span><strong>לוח בקרה · ${monthName(month)}</strong></div>
      <div class="hero-main">
        <div class="ring" style="background:${ring}" role="img" aria-label="${t.pct}% מהדירות שילמו"><div><strong>${t.pct}%</strong><small>גבייה</small></div></div>
        <div class="hero-text">
          <h2>מצב גבייה: ${monthName(month)}</h2>
          <p class="hero-big">${t.paidCount} מתוך ${t.billable} יחידות שילמו</p>
          <p>נגבו ${money(t.collectedMonth)} מתוך ${money(t.expected)}${t.monthDebt ? ` · חסרים ${money(t.monthDebt)}` : ''}${t.exempt ? ` · ${countLabel(t.exempt, 'דירה פטורה', 'דירות פטורות')}` : ''}</p>
          <div class="hero-actions">
            ${waiting ? `<button type="button" class="btn light" data-action="goto-debtors">💬 תזכורת ל-${countLabel(waiting, 'דירה אחת', 'דירות')}</button>` : '<span class="hero-ok">✓ כולם שילמו</span>'}
            <button type="button" class="btn light ghosted" data-action="goto" data-id="payments">לכל הדירות</button>
          </div>
        </div>
      </div>
    </section>

    <section class="quick" aria-label="פעולות מהירות">
      <button type="button" class="quick-btn indigo" data-action="new-payment"><span aria-hidden="true">+</span>גבייה חדשה</button>
      <button type="button" class="quick-btn pink" data-action="goto" data-id="specials"><span aria-hidden="true">⚠</span>גבייה חריגה${openSpecials.length ? `<small>${openSpecials.length} פתוחות</small>` : ''}</button>
      <button type="button" class="quick-btn green" data-action="goto" data-id="receipts"><span aria-hidden="true">🧾</span>קבלות</button>
      <button type="button" class="quick-btn amber" data-action="goto" data-id="tasks"><span aria-hidden="true">✓</span>מטלות${openTasks ? `<small>${openTasks} פתוחות</small>` : ''}</button>
    </section>

    <section class="metrics" aria-label="מדדים">
      ${metric('💰', `גבייה ל${monthName(month)}`, money(t.collectedMonth), t.expected ? `מתוך ${money(t.expected)} צפויים` : 'לא הוגדרו דמי ועד', 'green', 'goto-payments')}
      ${metric('🏦', 'יתרה בקופה', money(t.balance), state.specials.length ? `+ ${money(t.specialsBalance)} בקופות חריגות` : 'קופה שוטפת', t.balance < 0 ? 'red' : 'indigo', 'goto-expenses')}
      ${metric('⚠️', 'סך חובות מצטברים', money(t.totalDebt), `חודשי ${money(t.monthlyDebt)}${t.specialDebt ? ` · חריגה ${money(t.specialDebt)}` : ''}`, t.totalDebt ? 'coral' : 'green', 'goto-debtors-total')}
      ${metric('🏠', 'דירות ששילמו', `${t.paidCount}/${t.billable}`, t.partialCount ? `${t.partialCount} שילמו חלקית` : `${monthName(month)}`, 'amber', 'goto-payments')}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>דירות: ${monthName(month)}</h2><span class="hint">לחיצה על דירה מסמנת "שולם" (או מבטלת)</span></div>
      <div class="apt-grid">${state.apartments.map(aptTile).join('')}</div>
      <div class="legend-row"><span class="lg paid">שולם</span><span class="lg partial">חלקי</span><span class="lg unpaid">לא שולם</span><span class="lg nofee">לא הוגדר סכום</span><span class="lg exempt">פטור</span></div>
    </section>

    ${openSpecials.length ? `<section class="panel">
      <div class="panel-head"><h2>🏗️ גבייה חריגה</h2><span class="hint">קופות נפרדות מהקופה השוטפת</span></div>
      <div class="special-mini">${openSpecials.map((sp) => { const st = specialTotals(sp); return `
        <button type="button" class="mini-card" data-action="open-special" data-id="${sp.id}">
          <strong>${kindTag('special')} ${esc(sp.title)}</strong><span>${money(st.collected)} מתוך ${money(st.expected)}</span>
          <span class="bar-line"><span style="width:${st.pct}%"></span></span><small>${st.paidCount}/${st.participants} דירות · ${st.pct}%</small>
        </button>`; }).join('')}</div>
    </section>` : ''}

    <section class="assistant" aria-labelledby="assistant-h">
      <div class="assistant-head"><span class="assistant-avatar" aria-hidden="true">🤖</span>
        <div><h2 id="assistant-h">עוזר הוועד: מה דורש טיפול</h2><p>${items.filter((i) => i.tone === 'danger' || i.tone === 'warn').length || 'אין'} נושאים דחופים</p></div></div>
      <ul class="assistant-list">${assistantList(items.slice(0, 5))}</ul>
      ${items.length > 5 ? `<button type="button" class="btn small ghost" data-action="goto" data-id="tasks">עוד ${items.length - 5} נושאים</button>` : ''}
    </section>`;
  }

  function assistantList(items) {
    return items.length ? items.map((it) => `
      <li class="ai-item ${it.tone}"><span class="ai-icon" aria-hidden="true">${it.icon}</span>
        <div class="ai-body"><strong>${esc(it.title)}</strong>${it.text ? `<p>${esc(it.text)}</p>` : ''}
          ${it.chips ? `<div class="chips">${it.chips.map((c) => `<button type="button" class="chip ${c.tone || ''}" data-action="${c.action}" data-id="${esc(c.id)}">${esc(c.label)} <span aria-hidden="true">＋</span></button>`).join('')}</div>` : ''}
          ${it.actions && it.actions.length ? `<div class="ai-actions">${it.actions.map((a) => `<button type="button" class="btn small ghost" data-action="${a.action}" data-id="${esc(a.id || '')}">${esc(a.label)}</button>`).join('')}</div>` : ''}
        </div></li>`).join('') : '<li class="ai-item ok"><span class="ai-icon">🎉</span><div class="ai-body"><strong>הכול מטופל</strong></div></li>';
  }

  // ---------- תשלומים חודשיים ----------
  function renderPayments() {
    const f = filters.payments;
    const q = f.q.trim().toLowerCase();
    const rows = state.apartments.filter((a) => {
      const st = statusFor(a, month);
      if (f.status === 'paid' && st.key !== 'paid') return false;
      if (f.status === 'debt' && !isDebtor(st)) return false;
      return !q || `${a.label} ${a.owner} ${a.tenant} ${a.phone} ${a.email}`.toLowerCase().includes(q);
    });
    const all = state.apartments.map((a) => statusFor(a, month));
    const counts = { all: all.length, paid: all.filter((s) => s.key === 'paid').length, debt: all.filter(isDebtor).length };
    const year = month.slice(0, 4);
    const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);

    return `
    <section class="panel">
      <div class="panel-head">
        <h2>${kindTag('monthly')} תשלומים: ${monthName(month)}</h2>
        <div class="row-actions"><button type="button" class="btn primary" data-action="new-payment">➕ גבייה חדשה</button>
          <button type="button" class="btn small ghost" data-action="pay-all-remaining">סימון כל החייבים כשילמו</button></div>
      </div>
      <div class="filters">
        <div class="seg big" role="group" aria-label="סינון">
          ${[['all', 'כל הדירות'], ['paid', 'שילמו החודש'], ['debt', 'חייבים החודש']].map(([v, l]) => `<button type="button" class="${f.status === v ? 'on' : ''}" data-action="pay-filter" data-id="${v}" aria-pressed="${f.status === v}">${l} <span class="count">${counts[v]}</span></button>`).join('')}
        </div>
        <label class="grow">חיפוש דירה / שם<input type="search" data-filter="payments.q" value="${esc(f.q)}" placeholder="למשל: 7 או כהן"></label>
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>דירה</th><th>דייר</th><th>לתשלום</th><th>שולם</th><th>תאריך</th><th>סטטוס</th><th class="actions-col">פעולות</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map((a) => {
              const st = statusFor(a, month);
              const lp = lastPayment(a.id, month);
              const rc = lp && validReceipt(lp.id);
              return `<tr class="row-${st.key}">
                <td class="num-cell">${a.label}${splitTag(a)}</td>
                <td>${esc(nameOf(a)) || '<span class="muted">לא הוזן</span>'}${a.phone ? `<small class="block"><a href="tel:${esc(a.phone)}" dir="ltr" class="phone">${esc(a.phone)}</a></small>` : ''}</td>
                <td>${st.key === 'exempt' ? '—' : st.key === 'nofee' ? '<span class="muted">לא הוגדר</span>' : money(st.due)}</td>
                <td>${st.paid ? money(st.paid) : '—'}${lp && lp.method ? `<small class="block muted">${esc(lp.method)}</small>` : ''}${lp && lp.group ? '<small class="block muted">חלק מטווח חודשים</small>' : ''}</td>
                <td>${lp ? fmtDate(lp.date) : '—'}</td>
                <td><span class="badge ${st.key}">${st.label}</span></td>
                <td class="actions-col">
                  ${st.key === 'exempt' ? '' : st.key === 'paid'
                    ? `<button type="button" class="btn small ghost" data-action="toggle-pay" data-id="${a.id}">✗ לא שולם</button>`
                    : `<button type="button" class="btn small primary" data-action="quick-pay" data-id="${a.id}">✓ שולם</button>`}
                  ${st.key === 'exempt' ? '' : `<button type="button" class="btn small ghost" data-action="new-payment" data-id="${a.id}">₪ סכום, תאריך, טווח</button>`}
                  ${rc ? `<button type="button" class="btn small ghost" data-action="open-receipt" data-id="${rc.id}">🧾 ${rc.no}</button>` : lp ? `<button type="button" class="btn small ghost" data-action="issue-receipt" data-id="${lp.id}">🧾 הפקה</button>` : ''}
                  <button type="button" class="btn small ghost" data-action="edit-apartment" data-id="${a.id}" aria-label="עריכת דירה ${a.label}">✏️</button>
                </td></tr>`;
            }).join('') : emptyRow('אין דירות שמתאימות לסינון', 7)}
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
            ${state.apartments.map((a) => `<tr><th scope="row">${a.label}</th>${yearMonths.map((m) => {
              const st = statusFor(a, m);
              const mark = st.key === 'paid' ? '✓' : st.key === 'partial' ? '½' : st.key === 'exempt' ? '–' : '';
              return `<td><button type="button" class="cell ${st.key}" data-action="toggle-pay" data-id="${a.id}" data-month="${m}" ${st.key === 'exempt' ? 'disabled' : ''} aria-label="דירה ${a.label}, ${monthName(m)}: ${st.label}">${mark}</button></td>`;
            }).join('')}<td class="sum">${money(yearMonths.reduce((s, m) => s + paidFor(a.id, m), 0))}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
  }

  // ---------- קבלות ושליחה בוואטסאפ ----------
  // שורה לכל תשלום: תשלום חודשי בודד, תשלום לטווח חודשים, או תשלום גבייה חריגה
  function paymentRows() {
    const rows = [];
    const groups = new Map();
    for (const p of state.payments) {
      const k = p.group || p.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    }
    for (const [key, list] of groups) {
      const months = list.map((p) => p.month).sort();
      rows.push({ key, kind: 'monthly', payments: list, aptId: list[0].aptId, months, range: months.length > 1,
        amount: sum(list), date: list.map((p) => p.date).sort().pop(), method: list[0].method, label: periodLabel(months) });
    }
    for (const p of state.specialPayments) {
      const sp = specialById(p.specialId);
      rows.push({ key: p.id, kind: 'special', payments: [p], aptId: p.aptId, months: [(p.date || '').slice(0, 7)], range: false,
        amount: num(p.amount), date: p.date, method: p.method, label: sp ? sp.title : 'גבייה חריגה', special: sp });
    }
    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || aptNum(a.aptId) - aptNum(b.aptId));
  }
  const rowReceipt = (row) => validReceipt(row.payments[0].id);

  function renderReceipts() {
    const f = filters.receipts;
    const s = state.settings;
    const q = f.q.trim().toLowerCase();
    const rows = paymentRows().filter((r) => {
      if (f.type === 'single' && (r.range || r.kind === 'special')) return false;
      if (f.type === 'range' && !r.range) return false;
      if (f.kind !== 'all' && r.kind !== f.kind) return false;
      if (f.period === 'month' && !r.months.includes(month)) return false;
      if (f.period === 'range' && !r.months.some(inRange)) return false;
      if (q) { const a = aptById(r.aptId) || {}; if (!`${a.label} ${nameOf(a)} ${a.phone}`.toLowerCase().includes(q)) return false; }
      return true;
    });
    const notSent = rows.filter((r) => { const rc = rowReceipt(r); return !rc || !rc.sentAt; }).length;
    const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" class="${f[key] === v ? 'on' : ''}" data-action="rc-filter" data-id="${key}:${v}" aria-pressed="${f[key] === v}">${l}</button>`).join('')}</div>`;

    return `
    <section class="panel">
      <div class="panel-head"><h2>🧾 שליחת קבלות בוואטסאפ</h2><button type="button" class="btn primary" data-action="new-payment">➕ גבייה חדשה</button></div>
      <div class="toggles">
        <label class="switch"><input type="checkbox" data-setting="autoReceipt" ${s.autoReceipt ? 'checked' : ''}><span class="slider" aria-hidden="true"></span>
          <span><strong>הפקת קבלה אוטומטית</strong><small>בכל סימון תשלום תופק קבלה עם מספר רץ</small></span></label>
        <label class="switch"><input type="checkbox" data-setting="autoOpenReceipt" ${s.autoOpenReceipt ? 'checked' : ''} ${s.autoReceipt ? '' : 'disabled'}><span class="slider" aria-hidden="true"></span>
          <span><strong>פתיחת הקבלה מיד</strong><small>עם כפתורי וואטסאפ, מייל והדפסה</small></span></label>
      </div>
      <div class="filters">
        <label>סוג תשלום${seg('type', [['all', 'הכל'], ['single', 'חודש בודד'], ['range', 'טווח חודשים']])}</label>
        <label>סוג גבייה${seg('kind', [['all', 'הכל'], ['monthly', 'חודשי'], ['special', 'חריגה']])}</label>
        <label>חודש${seg('period', [['month', monthName(month)], ['range', 'מחודש עד חודש'], ['all', 'כל החודשים']])}</label>
        <label class="grow">חיפוש<input type="search" data-filter="receipts.q" value="${esc(f.q)}" placeholder="דירה, שם או טלפון"></label>
      </div>
      ${f.period === 'range' ? rangePicker() : ''}
      <p class="total-line">${countLabel(rows.length, 'תשלום אחד', 'תשלומים')} · ${money(rows.reduce((t, r) => t + r.amount, 0))}${notSent ? ` · <span class="badge unpaid">${notSent} עוד לא נשלחו</span>` : ''}</p>
      <div class="table-wrap">
        <table class="data receipts-table">
          <thead><tr><th>דירה</th><th>שם</th><th>טלפון</th><th>סוג</th><th>עבור</th><th>סכום</th><th>קבלה</th><th>סטטוס</th><th class="actions-col"></th></tr></thead>
          <tbody>${rows.length ? rows.map((r) => {
            const a = aptById(r.aptId) || {};
            const rc = rowReceipt(r);
            return `<tr>
              <td class="num-cell">${a.label}${splitTag(a)}</td><td>${esc(nameOf(a)) || '<span class="muted">—</span>'}</td>
              <td>${a.phone ? `<span dir="ltr" class="phone">${esc(a.phone)}</span>` : '<button type="button" class="btn small ghost" data-action="edit-apartment" data-id="' + a.id + '">+ טלפון</button>'}</td>
              <td>${kindTag(r.kind)}${r.range ? ' <span class="kind-tag range">טווח</span>' : ''}</td>
              <td>${esc(r.label)}<small class="block muted">שולם ${fmtDate(r.date)}${r.method ? ' · ' + esc(r.method) : ''}</small></td>
              <td class="amount in">${money(r.amount)}</td>
              <td>${rc ? `<button type="button" class="btn small ghost" data-action="open-receipt" data-id="${rc.id}">${rc.no}</button>${rc.file ? `<button type="button" class="btn small ghost" data-action="receipt-file" data-id="${rc.id}" title="${esc(rc.file.name)}">📎</button>` : ''}` : '<span class="muted">לא הופקה</span>'}</td>
              <td>${rc && rc.sentAt ? '<span class="badge paid">✓ נשלחה</span>' : rc ? '<span class="badge ready">מוכן לשליחה</span>' : '<span class="badge nofee">טרם הופקה</span>'}</td>
              <td class="actions-col"><div class="row-actions">
                <button type="button" class="btn small ghost" data-action="receipt-pdf" data-id="${esc(r.key)}" data-kind="${r.kind}">📄 PDF</button>
                <button type="button" class="btn small ghost" data-action="receipt-upload" data-id="${esc(r.key)}" data-kind="${r.kind}">📎 העלאת קבלה</button>
                <button type="button" class="btn small wa" data-action="send-receipt" data-id="${esc(r.key)}" data-kind="${r.kind}">💬 שליחת קבלה</button></div></td>
            </tr>`;
          }).join('') : emptyRow(f.period === 'month' ? `אין תשלומים ב${monthName(month)} בסינון הזה` : f.period === 'range' ? `אין תשלומים ב${rangeLabel()} בסינון הזה` : 'אין תשלומים בסינון הזה', 9)}</tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>קבלות אחרונות</h2><span class="hint">${countLabel(state.receipts.length, 'קבלה אחת', 'קבלות')} · אחרונה: ${num(s.receiptCounter) ? String(s.receiptCounter).padStart(6, '0') : '—'}</span></div>
      <ul class="simple-list">${[...state.receipts].reverse().slice(0, 20).map((r) => `<li data-action="open-receipt" data-id="${r.id}" tabindex="0" role="button">
        <span><strong>${esc(r.no)} · דירה ${esc(r.aptNumber)}${r.name ? ' · ' + esc(r.name) : ''}</strong><small>${kindTag(r.kind)} ${esc(r.period)} · ${fmtDate(r.date)}${r.status === 'cancelled' ? ' · בוטלה' : ''}${r.sentAt ? ' · נשלחה' : ''}</small></span>
        <span class="amount ${r.status === 'cancelled' ? 'muted' : 'in'}">${money(r.amount)}</span></li>`).join('') || '<li class="empty">עוד לא הופקו קבלות</li>'}</ul>
    </section>`;
  }

  // ---------- מטלות ותזכורות ----------
  function debtorsList() {
    const scope = filters.debt.scope;
    return state.apartments.map((a) => {
      if (scope === 'month') {
        const st = statusFor(a, month);
        return { a, amount: st.debt, months: isDebtor(st) ? [month] : [], nofee: st.key === 'nofee' };
      }
      if (scope === 'range') {
        // חוב בחודשי הטווח בלבד; לא לפני תחילת המעקב ולא אחרי החודש הנוכחי
        const r = rangeFT();
        const start = trackingStart();
        const from = start && start > r.from ? start : r.from;
        const end = r.to < curMonth() ? r.to : curMonth();
        const out = { a, amount: 0, months: [], nofee: false };
        if (a.exempt || from > end) return out;
        for (const m of monthsBetween(from, end)) { const st = statusFor(a, m); if (st.debt > 0) { out.amount += st.debt; out.months.push(m); } }
        out.amount = round2(out.amount);
        return out;
      }
      const d = cumulativeDebt(a, month);
      return { a, amount: d.amount, months: d.months, nofee: false };
    }).filter((x) => x.amount > 0 || x.nofee);
  }
  const debtPeriod = (x) => (x.months.length === 1 ? monthName(x.months[0]) : `${x.months.length} חודשים (${x.months.map(shortMonth).join(', ')})`);
  const debtText = (x) => M.reminderText({ name: nameOf(x.a), aptNumber: x.a.label, period: debtPeriod(x), amount: x.amount, kind: 'monthly', dueDay: state.settings.dueDay, settings: state.settings });

  function renderTasks() {
    const scope = filters.debt.scope;
    const list = debtorsList();
    const sendable = list.filter((x) => x.amount > 0);
    const allText = sendable.map((x) => `דירה ${x.a.label}${nameOf(x.a) ? ' (' + nameOf(x.a) + ')' : ''}: ${money(x.amount)} · ${debtPeriod(x)}`).join('\n');
    const start = trackingStart();
    const specialsOpen = state.specials.filter((s) => s.status !== 'closed' && specialTotals(s).debt > 0);
    const cols = [['todo', 'לביצוע'], ['doing', 'בתהליך'], ['done', 'הושלם']];
    const today = todayStr();

    return `
    <section class="panel" id="debtors">
      <div class="panel-head">
        <h2>🔔 תזכורות לדיירים שלא שילמו</h2>
        <div class="seg" role="group" aria-label="תקופה">
          <button type="button" class="${scope === 'month' ? 'on' : ''}" data-action="debt-scope" data-id="month">${monthName(month)}</button>
          <button type="button" class="${scope === 'range' ? 'on' : ''}" data-action="debt-scope" data-id="range">מחודש עד חודש</button>
          <button type="button" class="${scope === 'total' ? 'on' : ''}" data-action="debt-scope" data-id="total">חוב מצטבר</button>
        </div>
      </div>
      ${scope === 'range' ? rangePicker(start && start > rangeFT().from ? ` · החוב נספר מ${monthName(start)} (תחילת המעקב)` : '') : ''}
      ${scope === 'total' ? `<p class="hint">חוב מצטבר מ${start ? monthName(start) : 'תחילת המעקב'} ועד ${monthName(month < curMonth() ? month : curMonth())}. את חודש ההתחלה אפשר לשנות בהגדרות.</p>` : ''}
      ${list.length ? `
        <p class="total-line">${countLabel(list.length, 'דירה אחת חייבת', 'דירות חייבות')} · סה"כ <strong>${money(list.reduce((s, x) => s + x.amount, 0))}</strong></p>
        <div class="row-actions">
          ${sendable.length ? `<button type="button" class="btn wa" data-action="wa-queue">💬 שליחה לכולם בתור (${sendable.length})</button>` : ''}
          <button type="button" class="btn small ghost" data-action="copy-text" data-text="${esc(`חייבים לוועד הבית, ${scope === 'month' ? monthName(month) : scope === 'range' ? rangeLabel() : 'חוב מצטבר'}:\n` + allText)}">📋 העתקת רשימת החייבים</button>
        </div>
        <ul class="debtors">
          ${list.map((x) => `<li>
            <div class="debtor-info"><strong>דירה ${x.a.label}${nameOf(x.a) ? ' · ' + esc(nameOf(x.a)) : ''}</strong>
              <small>${x.nofee ? 'לא הוגדר סכום לדירה' : `${money(x.amount)} · ${esc(debtPeriod(x))}`}${x.a.phone ? ` · <span dir="ltr" class="phone">${esc(x.a.phone)}</span>` : ' · אין טלפון'}</small></div>
            <div class="row-actions">${x.nofee ? '<button type="button" class="btn small ghost" data-action="edit-settings">הגדרת סכום</button>' : waButtons(x.a, debtText(x), `תזכורת תשלום ועד הבית, דירה ${x.a.label}`)}
              ${scope === 'month' && !x.nofee ? `<button type="button" class="btn small primary" data-action="quick-pay" data-id="${x.a.id}">✓ שולם</button>` : ''}</div>
          </li>`).join('')}
        </ul>` : '<p class="empty">אין חייבים 🎉</p>'}
      ${specialsOpen.length ? `<div class="sub-block"><h3 class="sub-h">${kindTag('special')} חייבים בגבייה חריגה</h3><ul class="simple-list">${specialsOpen.map((sp) => { const st = specialTotals(sp); return `<li data-action="open-special" data-id="${sp.id}" tabindex="0" role="button"><span><strong>${esc(sp.title)}</strong><small>${st.participants - st.paidCount} דירות עוד לא שילמו</small></span><span class="amount out">${money(st.debt)}</span></li>`; }).join('')}</ul></div>` : ''}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>✅ מטלות הוועד</h2><button type="button" class="btn primary" data-action="add-task">+ מטלה</button></div>
      <div class="task-board">${cols.map(([k, l]) => {
        const items = state.tasks.filter((t) => t.status === k).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
        return `<div class="task-col ${k}"><div class="task-col-head"><span>${l}</span><span class="count">${items.length}</span></div>
          ${items.map((t) => { const late = t.status !== 'done' && t.due && t.due < today; return `<div class="task ${late ? 'late' : ''}">
            <button type="button" class="task-title" data-action="edit-task" data-id="${t.id}">${esc(t.title)}</button>
            ${t.due ? `<small class="${late ? 'late-txt' : 'muted'}">${late ? 'באיחור · ' : ''}${fmtDate(t.due)}</small>` : ''}
            <div class="task-move">${cols.filter(([c]) => c !== k).map(([c, cl]) => `<button type="button" class="btn small ghost" data-action="task-move" data-id="${t.id}" data-status="${c}">→ ${cl}</button>`).join('')}</div>
          </div>`; }).join('') || '<p class="empty small">אין</p>'}</div>`;
      }).join('')}</div>
    </section>

    <section class="assistant">
      <div class="assistant-head"><span class="assistant-avatar" aria-hidden="true">🤖</span><div><h2>עוזר הוועד: כל מה שדורש טיפול</h2></div></div>
      <ul class="assistant-list">${assistantList(assistantItems())}</ul>
    </section>`;
  }
