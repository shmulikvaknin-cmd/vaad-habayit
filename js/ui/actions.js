/* ועד הבית: הממשק, חלק 2 מתוך 7: רישום תשלומים, טופס גבייה חדשה, והעוזר: מה דורש טיפול.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
'use strict';

  // ---------- רישום תשלומים ----------
  // מחלק סכום כולל בין החודשים: כל חודש מקבל את החוב שלו, עודף לחודש האחרון
  function allocate(apt, months, total) {
    const debts = months.map((m) => statusFor(apt, m).debt);
    const sd = debts.reduce((s, d) => s + d, 0);
    if (sd <= 0) {
      const base = Math.floor((total / months.length) * 100) / 100;
      return months.map((_, i) => (i === months.length - 1 ? round2(total - base * (months.length - 1)) : base));
    }
    let rem = total;
    const out = debts.map((d) => { const a = Math.min(d, rem); rem = round2(rem - a); return a; });
    if (rem > 0) out[out.length - 1] = round2(out[out.length - 1] + rem);
    return out;
  }

  function recordMonthly(aptId, months, total, extra) {
    const apt = aptById(aptId);
    const alloc = allocate(apt, months, total);
    const group = months.length > 1 ? S.uid('g') : undefined;
    const payments = [];
    months.forEach((m, i) => {
      if (alloc[i] <= 0) return;
      const p = Object.assign({ id: S.uid('p'), aptId, month: m, amount: alloc[i], date: todayStr(), method: '', note: '' }, extra || {});
      if (group) p.group = group;
      payments.push(p);
    });
    if (payments.length === 1) delete payments[0].group;
    state.payments.push(...payments);
    const r = state.settings.autoReceipt && payments.length ? issueReceipt({ kind: 'monthly', payments }) : null;
    return { payments, r };
  }

  function recordSpecial(sp, aptId, amount, extra) {
    const p = Object.assign({ id: S.uid('sp'), specialId: sp.id, aptId, amount, date: todayStr(), method: '', note: '' }, extra || {});
    state.specialPayments.push(p);
    const r = state.settings.autoReceipt ? issueReceipt({ kind: 'special', payments: [p], special: sp }) : null;
    return { payments: [p], r };
  }

  function afterPaid(apt, kind, payments, r, what) {
    persist();
    render();
    const ids = payments.map((p) => p.id);
    const undo = () => {
      if (kind === 'special') state.specialPayments = state.specialPayments.filter((x) => !ids.includes(x.id));
      else state.payments = state.payments.filter((x) => !ids.includes(x.id));
      cancelReceiptsFor(ids);
      persist(); render();
    };
    const msg = `דירה ${apt.label}: נרשם ${money(sum(payments))} · ${what}${r ? ` · קבלה ${r.no}` : ''}`;
    if (r && state.settings.autoOpenReceipt) { openReceipt(r); toast(msg, 6000, undo); }
    else if (r) toast(msg, 6000, undo, { label: '🧾 קבלה', fn: () => openReceipt(r) });
    else toast(msg, 6000, undo, { label: '🧾 הפקת קבלה', fn: () => { const rr = issueReceipt({ kind, payments, special: kind === 'special' ? specialById(payments[0].specialId) : null }); persist(); render(); openReceipt(rr); } });
  }

  function markPaid(aptId, m) {
    const apt = aptById(aptId);
    if (!apt || apt.exempt) return;
    const st = statusFor(apt, m);
    if (st.key === 'nofee') return openPaymentForm({ aptId, from: m, to: m });
    if (st.debt <= 0) return;
    const { payments, r } = recordMonthly(aptId, [m], st.debt);
    afterPaid(apt, 'monthly', payments, r, monthName(m));
  }

  function togglePay(aptId, m) {
    const apt = aptById(aptId);
    if (!apt || apt.exempt) return;
    const st = statusFor(apt, m);
    if (st.key !== 'paid') return markPaid(aptId, m);
    const recs = paymentsFor(aptId, m);
    const grouped = recs.some((p) => p.group);
    if (!confirm(`לסמן שדירה ${apt.label} לא שילמה על ${monthName(m)}?\n${money(st.paid)} יימחקו והקבלה תסומן כמבוטלת.${grouped ? '\nהתשלום היה חלק מתשלום לטווח חודשים: הקבלה המשותפת תבוטל, ואפשר להפיק קבלה חדשה לשאר החודשים במסך הקבלות.' : ''}`)) return;
    state.payments = state.payments.filter((p) => !recs.includes(p));
    const cancelled = cancelReceiptsFor(recs.map((p) => p.id));
    persist(); render();
    toast(`דירה ${apt.label} סומנה כלא שילמה על ${monthName(m)}`, 5000, () => { state.payments.push(...recs); restoreReceipts(cancelled); persist(); render(); });
  }

  // ---------- טופס "גבייה חדשה" ----------
  function openPaymentForm(opts = {}) {
    const aptId = opts.aptId || '';
    const kind = opts.kind || 'monthly';
    const openSpecials = state.specials.filter((s) => s.status !== 'closed' || s.id === kind);
    openForm({
      title: 'גבייה חדשה',
      saveLabel: 'שמירה',
      fields: [
        { name: 'apt', label: 'דייר', type: 'select', value: aptId, required: true, wide: true, options: [['', 'בחירת דירה…'], ...state.apartments.map((a) => [a.id, `${aptLabel(a)}${a.exempt ? ' (פטור מוועד)' : ''}`])] },
        { name: 'kind', label: 'סוג הגבייה', type: 'select', value: kind, wide: true, options: [['monthly', 'חודשי: דמי ועד'], ...openSpecials.map((s) => [s.id, `חריגה: ${s.title}`])] },
        { name: 'from', label: 'מחודש', type: 'month', value: opts.from || month, required: true },
        { name: 'to', label: 'עד חודש', type: 'month', value: opts.to || opts.from || month, required: true, help: 'לחודש בודד: אותו חודש בשני השדות' },
        { name: 'amount', label: 'סכום כולל (₪)', type: 'number', value: '', required: true, min: 0 },
        { name: 'method', label: 'צורת תשלום', type: 'select', value: '', options: METHODS },
        { name: 'date', label: 'תאריך התשלום', type: 'date', value: todayStr(), required: true },
        { name: 'note', label: 'הערה', type: 'text' },
      ],
      onOpen: (body) => {
        const f = (n) => body.querySelector(`[name="${n}"]`);
        const wrap = (n) => body.querySelector(`[data-field="${n}"]`);
        let touched = false;
        f('amount').addEventListener('input', () => { touched = true; });
        body.insertAdjacentHTML('beforeend', '<p class="pay-summary" id="pay-summary"></p>');
        const refresh = () => {
          const apt = aptById(f('apt').value);
          const k = f('kind').value;
          const monthly = k === 'monthly';
          wrap('from').hidden = !monthly; wrap('to').hidden = !monthly;
          f('from').required = monthly; f('to').required = monthly;
          if (monthly && f('to').value < f('from').value) f('to').value = f('from').value;
          let summary = '', suggested = '';
          if (apt && monthly) {
            const ms = monthsBetween(f('from').value, f('to').value);
            if (apt.exempt) summary = 'הדירה פטורה מדמי ועד.';
            else {
              // הסכום מחושב לבד: מה שנשאר לשלם בכל חודש בטווח (תעריף היחידה פחות מה שכבר שולם)
              const fee = feeFor(apt);
              const open = ms.map((m) => ({ m, debt: statusFor(apt, m).debt })).filter((x) => x.debt > 0);
              const debt = round2(open.reduce((s, x) => s + x.debt, 0));
              const paidMonths = ms.length - open.length;
              suggested = debt || '';
              if (!fee) summary = 'לא הוגדרו דמי ועד ליחידה: יש להזין סכום';
              else {
                const allFull = open.every((x) => x.debt === fee);
                const calc = allFull && open.length ? `${open.length} × ${money(fee)} = ${money(debt)}` : `לתשלום ${money(debt)}`;
                summary = `${periodLabel(ms)} · ${calc}${paidMonths ? ` · ${countLabel(paidMonths, 'חודש אחד כבר שולם', 'חודשים כבר שולמו')}` : ''}`;
              }
            }
          } else if (apt && !monthly) {
            const sp = specialById(k);
            const st = specialStatus(sp, apt);
            suggested = st.debt || '';
            summary = st.key === 'exempt' ? 'הדירה לא משתתפת בגבייה הזו.' : `לתשלום ${money(st.due)} · שולם ${money(st.paid)} · יתרה ${money(st.debt)}`;
          }
          if (!touched) f('amount').value = suggested;
          $('#pay-summary').textContent = summary;
        };
        // כל שינוי בדייר, בסוג או בטווח מחשב מחדש את הסכום, גם אם הוזן סכום ידני קודם
        ['apt', 'kind', 'from', 'to'].forEach((n) => ['change', 'input'].forEach((ev) => f(n).addEventListener(ev, () => { touched = false; refresh(); })));
        refresh();
        if (aptId) f('amount').focus();
      },
      onSave: (v) => {
        const apt = aptById(v.apt);
        if (!apt) return 'נא לבחור דייר';
        const amount = round2(num(v.amount));
        if (amount <= 0) return 'הסכום צריך להיות גדול מאפס';
        if (v.kind === 'monthly') {
          if (apt.exempt) return 'הדירה פטורה מדמי ועד. אפשר לבטל את הפטור בעריכת הדירה.';
          if (v.to < v.from) return '"עד חודש" צריך להיות אחרי "מחודש"';
          const ms = monthsBetween(v.from, v.to);
          if (ms.length > 36) return 'אפשר לרשום עד 36 חודשים בתשלום אחד';
          const { payments, r } = recordMonthly(apt.id, ms, amount, { date: v.date, method: v.method, note: v.note });
          if (!payments.length) return 'לא נרשם תשלום';
          afterSave = () => afterPaid(apt, 'monthly', payments, r, periodLabel(ms));
        } else {
          const sp = specialById(v.kind);
          if (specialStatus(sp, apt).key === 'exempt') return 'הדירה לא משתתפת בגבייה הזו';
          const { payments, r } = recordSpecial(sp, apt.id, amount, { date: v.date, method: v.method, note: v.note });
          afterSave = () => afterPaid(apt, 'special', payments, r, sp.title);
        }
      },
    });
  }

  // ---------- העוזר: מה דורש טיפול ----------
  function assistantItems() {
    const items = [];
    const today = todayStr();

    if (!num(state.settings.monthlyFee) && !state.apartments.some((a) => num(a.monthlyFee) > 0)) {
      items.push({ tone: 'info', icon: '💡', title: 'כדאי להגדיר את דמי הוועד החודשיים',
        text: 'בלי סכום אי אפשר לדעת מי חייב. אחרי ההגדרה, לחיצה אחת על דירה מסמנת שהיא שילמה.',
        actions: [{ label: 'הגדרת דמי ועד', action: 'edit-settings' }] });
    }

    const debtors = state.apartments.filter((a) => isDebtor(statusFor(a, month)));
    if (debtors.length) {
      const beforeDue = month === curMonth() && Number(today.slice(8, 10)) <= num(state.settings.dueDay || 10);
      const total = debtors.reduce((s, a) => s + statusFor(a, month).debt, 0);
      items.push({
        tone: month < curMonth() ? 'danger' : beforeDue ? 'info' : 'warn', icon: '💳',
        title: `${countLabel(debtors.length, 'דירה אחת', 'דירות')} עוד לא שילמו על ${monthName(month)}${total ? ` (${money(total)})` : ''}`,
        text: beforeDue ? `התשלום הוא עד ה-${state.settings.dueDay} בחודש.` : 'לחיצה על דירה מסמנת תשלום.',
        chips: debtors.slice(0, debtors.length > 10 ? 8 : 10).map((a) => ({ label: aptLabel(a), action: 'quick-pay', id: a.id, tone: statusFor(a, month).key })),
        actions: [{ label: '💬 תזכורות לחייבים', action: 'goto-debtors' }],
      });
    }

    const arrears = state.apartments.map((a) => ({ a, d: cumulativeDebt(a, addMonths(month, -1)) })).filter((x) => x.d.amount > 0);
    if (arrears.length) {
      items.push({ tone: 'warn', icon: '📌', title: `חוב מחודשים קודמים: ${countLabel(arrears.length, 'דירה אחת', 'דירות')}, ${money(arrears.reduce((s, x) => s + x.d.amount, 0))}`,
        text: arrears.slice(0, 6).map((x) => `דירה ${x.a.label}: ${x.d.months.map(shortMonth).join(', ')}`).join(' · ') + (arrears.length > 6 ? ' ועוד' : ''),
        actions: [{ label: 'חוב מצטבר ותזכורות', action: 'goto-debtors', id: 'total' }] });
    }

    for (const sp of state.specials.filter((s) => s.status !== 'closed')) {
      const st = specialTotals(sp);
      const left = state.apartments.filter((a) => { const s = specialStatus(sp, a); return s.debt > 0; }).length;
      if (!left) continue;
      items.push({ tone: sp.dueDate && sp.dueDate < today ? 'danger' : 'info', icon: '🏗️', title: `גבייה חריגה: ${sp.title} (${st.pct}%)`,
        text: `נאספו ${money(st.collected)} מתוך ${money(st.expected)}. ${countLabel(left, 'דירה אחת', 'דירות')} עוד לא שילמו${sp.dueDate ? `, עד ${fmtDate(sp.dueDate)}` : ''}.`,
        actions: [{ label: 'לגבייה', action: 'open-special', id: sp.id }] });
    }

    const openTasks = state.tasks.filter((t) => t.status !== 'done' && t.due && t.due <= addMonthsToDate(today, 0));
    for (const t of openTasks.slice(0, 4)) {
      const d = daysBetween(today, t.due);
      items.push({ tone: d < 0 ? 'danger' : 'warn', icon: '✅', title: `מטלה: ${t.title}`, text: d < 0 ? `היה צריך עד ${fmtDate(t.due)}` : 'להיום',
        actions: [{ label: 'סימון כבוצע', action: 'task-done', id: t.id }] });
    }

    for (const q of state.quotes.filter((x) => x.status === 'pending')) {
      const same = state.quotes.filter((x) => x.title.trim() === q.title.trim() && x.status === 'pending');
      if (same[0] !== q) continue;
      const priced = same.filter((x) => num(x.amount) > 0).sort((a, b) => num(a.amount) - num(b.amount));
      let text = same.length > 1 ? `${same.length} הצעות ממתינות${priced.length ? `; הזולה: ${money(priced[0].amount)}${priced[0].vendor ? ' (' + priced[0].vendor + ')' : ''}` : ''}.` : `${q.vendor ? q.vendor + ' · ' : ''}${num(q.amount) ? money(q.amount) : 'עוד אין סכום'}.`;
      if (same.length < 3) text += ' מומלץ להשוות לפחות 3 הצעות.';
      items.push({ tone: 'info', icon: '📝', title: `הצעת מחיר ממתינה: ${q.title}`, text,
        actions: [{ label: 'להצעות', action: 'goto', id: 'vendors' }, { label: '+ הצעה נוספת', action: 'add-quote', id: q.title }] });
    }

    for (const i of state.inspections) {
      const next = inspectionNext(i);
      if (!next) {
        items.push({ tone: 'info', icon: '🛗', title: `${i.title}: חסר תאריך`, text: 'הזן את תאריך הבדיקה האחרונה, והעוזר יזכיר לפני המועד הבא.', actions: [{ label: 'עדכון', action: 'edit-inspection', id: i.id }] });
        continue;
      }
      const d = daysBetween(today, next);
      if (d < 0) items.push({ tone: 'danger', icon: '🛗', title: `${i.title}: המועד עבר`, text: `הבדיקה הייתה צריכה להתבצע ב-${fmtDate(next)}.`, actions: [{ label: 'בוצעה היום', action: 'inspection-done', id: i.id }] });
      else if (d <= 45) items.push({ tone: d <= 14 ? 'warn' : 'info', icon: '🛗', title: `${i.title} בעוד ${d} ימים`, text: `המועד: ${fmtDate(next)}${i.vendor ? ' · ' + i.vendor : ''}.`, actions: [{ label: 'בוצעה', action: 'inspection-done', id: i.id }] });
    }

    const last = state.meta.lastExportAt;
    if (state.payments.length + state.expenses.length > 0 && (!last || daysBetween(last.slice(0, 10), today) > 30)) {
      items.push({ tone: 'info', icon: '💾', title: last ? 'עבר יותר מחודש מהגיבוי האחרון' : 'עוד לא נשמר גיבוי', text: 'הנתונים שמורים רק בדפדפן הזה.', actions: [{ label: 'גיבוי JSON עכשיו', action: 'export-json' }] });
    }
    return items;
  }
