/* ועד הבית: הממשק. אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
(function () {
  'use strict';

  const S = window.Store;
  const M = window.Messages;
  // קבצי קבלות שהועלו נשמרים בנפרד מהנתונים, כדי שהגיבוי לא יתנפח
  const RECEIPT_FILE_PREFIX = 'vaad-habayit:receipt-file:';
  // הקבצים עצמם נשמרים ב-IndexedDB ולא ב-localStorage: ב-localStorage יש רק כ-5MB לכל האתר,
  // ושני קבצים מצורפים מילאו אותו עד שלא נשאר מקום לשמור את נתוני הוועד.
  const FileDB = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('vaad-habayit-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
    }));
    const run = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('files', mode);
        const req = fn(t.objectStore('files'));
        t.oncomplete = () => res(req ? req.result : undefined);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('abort'));
      });
    };
    return {
      put: (k, v) => run('readwrite', (st) => st.put(v, k)),
      get: (k) => run('readonly', (st) => st.get(k)),
      // כל הקבצים, כזוגות [מזהה קבלה, קובץ]
      all: async () => {
        const db = await open();
        return new Promise((res, rej) => {
          const t = db.transaction('files', 'readonly');
          const st = t.objectStore('files');
          const keys = st.getAllKeys();
          const vals = st.getAll();
          t.oncomplete = () => res(keys.result.map((k, i) => [k, vals.result[i]]));
          t.onerror = () => rej(t.error);
        });
      },
    };
  })();
  const SAFE_FILE_URL = /^data:(application\/pdf|image\/)/;
  const blobToDataUrl = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
  const dataUrlToBlob = (url) => {
    const [head, b64] = String(url).split(',');
    const type = (head.match(/^data:([^;]+)/) || [])[1] || 'application/octet-stream';
    const bin = atob(b64 || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  };
  // העברה חד-פעמית של קבצים ישנים מ-localStorage ל-IndexedDB (נמחקים רק אחרי שנשמרו)
  async function migrateReceiptFiles() {
    if (!window.indexedDB) return;
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(RECEIPT_FILE_PREFIX)) keys.push(k); }
    for (const k of keys) {
      try {
        const f = JSON.parse(localStorage.getItem(k) || 'null');
        if (!f || !f.data) continue;
        await FileDB.put(k.slice(RECEIPT_FILE_PREFIX.length), { name: f.name, type: f.type, blob: dataUrlToBlob(f.data) });
        localStorage.removeItem(k);
      } catch (e) { console.warn('receipt file migration failed', k, e); }
    }
  }
  const { num, todayStr, pad } = S;
  const rIds = S.receiptPaymentIds;

  // ---------- מצב ----------
  const loaded = S.load();
  let state = loaded.state;
  let view = sessionStorage.getItem('vaad:view') || 'dashboard';
  let month = sessionStorage.getItem('vaad:month') || todayStr().slice(0, 7);
  let activeSpecial = sessionStorage.getItem('vaad:special') || '';
  const filters = {
    payments: { status: 'all', q: '' },
    debt: { scope: 'month' },
    receipts: { type: 'all', kind: 'all', period: 'month', q: '' },
    specials: { status: 'all' },
    expenses: { scope: 'month', vendor: '', category: '', fund: '', q: '' },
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
  const HE = S.HE_MONTHS;
  const monthName = (m) => { const [y, mo] = m.split('-').map(Number); return `${HE[mo - 1]} ${y}`; };
  const shortMonth = (m) => HE[Number(m.split('-')[1]) - 1].slice(0, 3);
  const fmtDate = (d) => (d ? d.split('-').reverse().join('/') : '');
  const countLabel = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const round2 = (n) => Math.round(n * 100) / 100;

  function addMonths(m, n) {
    const [y, mo] = m.split('-').map(Number);
    const d = new Date(y, mo - 1 + n, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }
  function monthsBetween(from, to) {
    const out = [];
    for (let m = from; m <= to && out.length < 60; m = addMonths(m, 1)) out.push(m);
    return out;
  }
  function periodLabel(months) {
    const ms = [...months].sort();
    if (ms.length === 1) return monthName(ms[0]);
    const a = ms[0], b = ms[ms.length - 1];
    return a.slice(0, 4) === b.slice(0, 4) ? `${HE[Number(a.slice(5)) - 1]}–${HE[Number(b.slice(5)) - 1]} ${a.slice(0, 4)}` : `${monthName(a)} – ${monthName(b)}`;
  }
  // ---------- טווח "מחודש עד חודש" ----------
  // משותף לכל המסכים שיש בהם בחירת טווח (קבלות, תזכורות, הוצאות), כדי לבחור פעם אחת
  let range = (() => { try { const r = JSON.parse(sessionStorage.getItem('vaad:range')); if (r && /^\d{4}-\d{2}$/.test(r.from) && /^\d{4}-\d{2}$/.test(r.to)) return r; } catch (e) { /* ignore */ } return null; })()
    || { from: `${month.slice(0, 4)}-01`, to: month };
  const rangeFT = () => (range.from <= range.to ? { from: range.from, to: range.to } : { from: range.to, to: range.from });
  const inRange = (m) => { const r = rangeFT(); return !!m && m >= r.from && m <= r.to; };
  const rangeLabel = () => { const r = rangeFT(); return r.from === r.to ? monthName(r.from) : periodLabel([r.from, r.to]); };
  const rangePicker = (extra = '') => `<div class="range-pick" role="group" aria-label="טווח חודשים">
      <label>מחודש<input type="month" data-range="from" value="${range.from}"></label>
      <label>עד חודש<input type="month" data-range="to" value="${range.to}"></label>
      <span class="range-sum">${esc(rangeLabel())}${extra}</span></div>`;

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
  const curMonth = () => todayStr().slice(0, 7);
  const sum = (list) => list.reduce((s, x) => s + num(x.amount), 0);

  // ---------- דירות ותשלומים חודשיים ----------
  const aptById = (id) => state.apartments.find((a) => a.id === id);
  const aptNum = (id) => (aptById(id) || {}).number || Number(String(id).replace('apt_', ''));
  const nameOf = (a) => (a ? a.tenant || a.owner || '' : '');
  const aptLabel = (a) => `דירה ${a.label}${nameOf(a) ? ' · ' + nameOf(a) : ''}`;
  const hasOwnFee = (a) => a.monthlyFee !== null && a.monthlyFee !== undefined && a.monthlyFee !== '';
  const feeFor = (a) => (a.exempt ? 0 : hasOwnFee(a) ? num(a.monthlyFee) : num(state.settings.monthlyFee));
  const paymentsFor = (aptId, m) => state.payments.filter((p) => p.aptId === aptId && p.month === m);
  const paidFor = (aptId, m) => sum(paymentsFor(aptId, m));
  const lastPayment = (aptId, m) => paymentsFor(aptId, m).sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];

  // המצב האמיתי של דירה בחודש, בלי הנחות ברירת מחדל:
  // paid | partial | unpaid | exempt | nofee (לא הוגדר סכום ואין תשלום)
  function statusFor(apt, m) {
    const paid = paidFor(apt.id, m);
    if (apt.exempt) return { key: 'exempt', label: 'פטור', due: 0, paid, debt: 0 };
    const due = feeFor(apt);
    if (due <= 0) return paid > 0 ? { key: 'paid', label: 'שולם', due: paid, paid, debt: 0 } : { key: 'nofee', label: 'לא הוגדר סכום', due: 0, paid: 0, debt: 0 };
    if (paid >= due) return { key: 'paid', label: 'שולם', due, paid, debt: 0 };
    if (paid > 0) return { key: 'partial', label: 'שולם חלקית', due, paid, debt: round2(due - paid) };
    return { key: 'unpaid', label: 'לא שולם', due, paid: 0, debt: due };
  }
  const isDebtor = (st) => st.key === 'unpaid' || st.key === 'partial' || st.key === 'nofee';

  function trackingStart() {
    if (state.settings.trackingStart) return state.settings.trackingStart;
    return state.payments.map((p) => p.month).filter(Boolean).sort()[0] || '';
  }

  // חוב מצטבר מתחילת המעקב ועד החודש הנתון (לא כולל חודשים עתידיים)
  function cumulativeDebt(apt, upto) {
    const start = trackingStart();
    const end = upto < curMonth() ? upto : curMonth();
    const out = { amount: 0, months: [] };
    if (!start || apt.exempt) return out;
    for (let m = start; m <= end; m = addMonths(m, 1)) {
      const st = statusFor(apt, m);
      if (st.debt > 0) { out.amount += st.debt; out.months.push(m); }
    }
    return out;
  }

  // ---------- גבייה חריגה ----------
  const specialById = (id) => state.specials.find((s) => s.id === id);
  // הגדרות לכל יחידה נשמרות לפי מזהה היחידה; הגדרות ישנות לפי מספר דירה חלות על דירה לא מחולקת בלבד
  const spExcluded = (sp, apt) => (sp.excluded || []).includes(apt.id) || (!apt.split && (sp.excluded || []).includes(apt.number));
  const spOverride = (sp, apt) => {
    const o = sp.overrides || {};
    if (o[apt.id] !== undefined) return o[apt.id];
    return apt.split ? undefined : o[apt.number];
  };
  const specialDueFor = (sp, apt) => {
    if (spExcluded(sp, apt)) return 0;
    const o = spOverride(sp, apt);
    return o !== undefined && o !== null && o !== '' ? num(o) : num(sp.amountPerApt);
  };
  const specialPaymentsFor = (sp, aptId) => state.specialPayments.filter((p) => p.specialId === sp.id && p.aptId === aptId);
  function specialStatus(sp, apt) {
    const due = specialDueFor(sp, apt);
    const paid = sum(specialPaymentsFor(sp, apt.id));
    if (spExcluded(sp, apt)) return { key: 'exempt', label: 'לא משתתף', due: 0, paid, debt: 0 };
    if (due <= 0) return paid > 0 ? { key: 'paid', label: 'שולם', due: paid, paid, debt: 0 } : { key: 'nofee', label: 'לא הוגדר סכום', due: 0, paid: 0, debt: 0 };
    if (paid >= due) return { key: 'paid', label: 'שולם', due, paid, debt: 0 };
    if (paid > 0) return { key: 'partial', label: 'שולם חלקית', due, paid, debt: round2(due - paid) };
    return { key: 'unpaid', label: 'לא שולם', due, paid: 0, debt: due };
  }
  function specialTotals(sp) {
    const st = state.apartments.map((a) => specialStatus(sp, a));
    const part = st.filter((s) => s.key !== 'exempt');
    const collected = sum(state.specialPayments.filter((p) => p.specialId === sp.id));
    const spent = sum(state.expenses.filter((e) => e.fund === sp.id));
    const expected = part.reduce((s, x) => s + x.due, 0);
    return {
      collected, spent, expected, balance: collected - spent,
      debt: part.reduce((s, x) => s + x.debt, 0),
      paidCount: part.filter((s) => s.key === 'paid').length, participants: part.length,
      pct: expected ? Math.min(100, Math.round((collected / expected) * 100)) : 0,
    };
  }

  // ---------- סיכומים ----------
  const monthlyExpenses = () => state.expenses.filter((e) => !e.fund || e.fund === 'monthly');

  function totals(m) {
    const statuses = state.apartments.map((a) => statusFor(a, m));
    const billable = statuses.filter((s) => s.key !== 'exempt');
    const paidCount = billable.filter((s) => s.key === 'paid').length;
    const monthlyDebt = state.apartments.reduce((s, a) => s + cumulativeDebt(a, m).amount, 0);
    const specialDebt = state.specials.filter((s) => s.status !== 'closed').reduce((s, sp) => s + specialTotals(sp).debt, 0);
    const collectedMonth = sum(state.payments.filter((p) => p.month === m));
    return {
      balance: num(state.settings.openingBalance) + sum(state.payments) + sum(state.incomes) - sum(monthlyExpenses()),
      specialsBalance: state.specials.reduce((s, sp) => s + specialTotals(sp).balance, 0),
      collectedMonth,
      income: collectedMonth + sum(state.incomes.filter((i) => (i.date || '').startsWith(m))),
      expenses: sum(monthlyExpenses().filter((e) => (e.date || '').startsWith(m))),
      paidCount, billable: billable.length,
      partialCount: billable.filter((s) => s.key === 'partial').length,
      exempt: statuses.length - billable.length,
      expected: billable.reduce((s, x) => s + x.due, 0),
      monthDebt: billable.reduce((s, x) => s + x.debt, 0),
      pct: billable.length ? Math.round((paidCount / billable.length) * 100) : 0,
      monthlyDebt, specialDebt, totalDebt: monthlyDebt + specialDebt,
    };
  }

  function inspectionNext(i) {
    if (i.nextDate) return i.nextDate;
    if (i.lastDate && i.intervalMonths) return addMonthsToDate(i.lastDate, i.intervalMonths);
    return '';
  }

  // ---------- קבלות ----------
  // קבלה אחת יכולה לכסות כמה תשלומים (טווח חודשים)
  function issueReceipt({ kind, payments, special }) {
    const first = payments[0];
    const apt = aptById(first.aptId);
    state.settings.receiptCounter = num(state.settings.receiptCounter) + 1;
    const months = payments.map((p) => p.month).filter(Boolean);
    const r = {
      id: S.uid('r'),
      no: String(state.settings.receiptCounter).padStart(6, '0'),
      kind, paymentId: first.id, paymentIds: payments.map((p) => p.id), specialId: special ? special.id : '',
      aptId: first.aptId, aptNumber: apt ? apt.label : aptNum(first.aptId), floor: apt ? apt.floor : '', name: nameOf(apt), phone: apt ? apt.phone : '',
      // "שולם במלואו" רק כשהתשלום מכסה את כל החיוב של התקופה
      fullyPaid: apt ? (kind === 'special' ? (special ? specialStatus(special, apt).debt <= 0 : true) : months.every((m) => statusFor(apt, m).debt <= 0)) : true,
      period: kind === 'special' ? `גבייה חריגה: ${special ? special.title : ''}` : `דמי ועד ${periodLabel(months)}`,
      months: kind === 'special' ? [] : [...months].sort(),
      amount: round2(sum(payments)), method: first.method || '',
      date: payments.map((p) => p.date).sort().pop(),
      issuedAt: new Date().toISOString(), status: 'valid', sentAt: '',
    };
    state.receipts.push(r);
    return r;
  }
  const validReceipt = (pid) => state.receipts.filter((r) => r.status !== 'cancelled' && rIds(r).includes(pid)).pop();
  function cancelReceiptsFor(pids) {
    const set = new Set(pids);
    const changed = [];
    state.receipts.forEach((r) => {
      if (r.status !== 'cancelled' && rIds(r).some((id) => set.has(id))) { r.status = 'cancelled'; changed.push(r); }
    });
    return changed;
  }
  const restoreReceipts = (list) => list.forEach((r) => { r.status = 'valid'; });

  // תשלום ששייך לקבוצה (טווח חודשים) מפיק קבלה על כל הקבוצה
  function groupOf(p) {
    return p.group ? state.payments.filter((x) => x.group === p.group) : [p];
  }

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

  // ---------- טוסט ----------
  let toastTimer;
  function toast(msg, ms = 3500, undo, extra) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${extra ? '<button type="button" class="btn small ghost" id="toast-extra"></button>' : ''}${undo ? '<button type="button" class="btn small ghost" id="toast-undo">ביטול</button>' : ''}`;
    el.classList.add('show');
    clearTimeout(toastTimer);
    if (undo) $('#toast-undo').onclick = () => { undo(); el.classList.remove('show'); };
    if (extra) { $('#toast-extra').textContent = extra.label; $('#toast-extra').onclick = () => { el.classList.remove('show'); extra.fn(); }; }
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------- טפסים ----------
  const modal = $('#modal');
  let modalHandlers = null;
  let afterSave = null;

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
      return `<label class="check" data-field="${f.name}"><input type="checkbox" id="${id}" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
    } else {
      input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${req}
        ${f.type === 'number' ? `inputmode="decimal" step="${f.step || 'any'}" min="${f.min !== undefined ? f.min : ''}"` : ''}
        ${f.list ? `list="${id}_list"` : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.dir ? `dir="${f.dir}"` : ''}>
        ${f.list ? `<datalist id="${id}_list">${f.list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
    }
    return `<label class="field ${f.wide ? 'wide' : ''}" data-field="${f.name}"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.help ? `<small>${esc(f.help)}</small>` : ''}</label>`;
  }

  function openForm({ title, fields, onSave, onDelete, saveLabel, intro, onOpen }) {
    if (modal.open) modal.close();
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = `${intro ? `<p class="muted">${esc(intro)}</p>` : ''}<div class="form-grid">${fields.map(field).join('')}</div>`;
    $('#modal-error').textContent = '';
    $('#modal-save').textContent = saveLabel || 'שמירה';
    $('#modal-delete').hidden = !onDelete;
    modalHandlers = { onSave, onDelete, fields };
    modal.showModal();
    if (onOpen) onOpen($('#modal-body'));
    else { const first = modal.querySelector('#modal-body input:not([type=checkbox]), #modal-body select, #modal-body textarea'); if (first) first.focus(); }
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
      const wrap = modal.querySelector(`[data-field="${f.name}"]`);
      if (f.required && !values[f.name] && !(wrap && wrap.hidden)) { $('#modal-error').textContent = `נא למלא: ${f.label}`; return; }
    }
    afterSave = null;
    const err = modalHandlers.onSave(values);
    if (typeof err === 'string') { $('#modal-error').textContent = err; return; }
    modal.close();
    persist();
    render();
    if (afterSave) { const fn = afterSave; afterSave = null; fn(); }
  });
  $('#modal-cancel').addEventListener('click', () => modal.close());
  $('#modal-delete').addEventListener('click', () => {
    if (!modalHandlers || !modalHandlers.onDelete) return;
    if (!confirm('למחוק את הרשומה? אפשר יהיה לשחזר רק מגיבוי או מצילום מצב.')) return;
    if (modalHandlers.onDelete() === false) return;
    modal.close();
    persist();
    render();
  });

  const vendorNames = () => [...new Set([...state.vendors.map((v) => v.name), ...state.expenses.map((e) => e.vendor), ...state.quotes.map((q) => q.vendor)].filter(Boolean))];
  const categoryList = () => [...new Set(['ניקיון', 'חשמל חדר מדרגות', 'מים', 'מעלית', 'גינון', 'תיקונים', 'ביטוח', 'איטום וזיפות', 'כללי', ...state.expenses.map((e) => e.category)].filter(Boolean))];
  const METHODS = [['', '—'], 'מזומן', 'העברה בנקאית', 'ביט', 'פייבוקס', 'צ׳ק', 'הוראת קבע', 'אחר'];

  function ensureVendor(name) {
    if (name && !state.vendors.some((v) => v.name === name)) state.vendors.push({ id: S.uid('v'), name, category: '', phone: '', email: '', notes: '' });
  }

  // ---------- חלון קבלה ----------
  const rmodal = $('#receipt-modal');
  let currentReceipt = null;

  function openReceipt(r) {
    currentReceipt = r;
    const apt = aptById(r.aptId) || {};
    $('#receipt-body').innerHTML = M.receiptHTML(r, state.settings);
    $('#receipt-to').textContent = apt.phone ? `לשליחה ל-${apt.phone}${apt.email ? ' · ' + apt.email : ''}` : 'אין טלפון לדירה: וואטסאפ ייפתח עם בחירת איש קשר. אפשר להוסיף טלפון בעריכת הדירה.';
    $('#receipt-cancel').hidden = r.status === 'cancelled';
    if (!rmodal.open) rmodal.showModal();
  }
  // ביטול קבלה בלבד: התשלום נשאר רשום, והקבלה מסומנת "בוטלה" ולא נמחקת.
  // אחרי הביטול אפשר להפיק לאותו תשלום קבלה חדשה (עם מספר חדש).
  function cancelReceipt(r) {
    if (!r || r.status === 'cancelled') return;
    if (!confirm(`לבטל את קבלה מס' ${r.no} (דירה ${r.aptNumber}, ${money(r.amount)})?\nהתשלום נשאר רשום. הקבלה תסומן "בוטלה", ואפשר להפיק במקומה קבלה חדשה.`)) return;
    r.status = 'cancelled';
    r.cancelledAt = new Date().toISOString();
    persist(); render(); openReceipt(r);
    toast(`קבלה ${r.no} בוטלה`, 6000, () => {
      if (rIds(r).some((pid) => validReceipt(pid))) { toast('כבר הופקה קבלה חדשה לתשלום הזה, ולכן הקבלה הישנה נשארת מבוטלת'); return; }
      r.status = 'valid'; delete r.cancelledAt;
      persist(); render();
      if (rmodal.open && currentReceipt === r) openReceipt(r);
    });
  }
  // שליחת הקבלה כקובץ PDF.
  // בטלפון: חלון השיתוף של המכשיר נפתח עם הקובץ מצורף, ובוחרים בו את וואטסאפ ואת הדייר.
  // במחשב (אין שיתוף קבצים): הקובץ יורד, ווואטסאפ נפתח עם ההודעה; את הקובץ מצרפים בגרירה.
  function sendReceiptWA(r) {
    const apt = aptById(r.aptId) || {};
    const markSent = () => { r.sentAt = new Date().toISOString(); persist(); render(); };
    let file;
    try { file = window.ReceiptPDF.file(r, state.settings); }
    catch (e) { console.error(e); toast('יצירת קובץ ה-PDF נכשלה. נשלחת הודעה בלי קובץ.'); window.open(M.whatsappLink(apt.phone, M.receiptText(r, state.settings)), '_blank', 'noopener'); markSent(); return; }
    const text = M.receiptShareText(r, state.settings);
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: `קבלה מס' ${r.no}`, text })
        .then(markSent)
        .catch((e) => { if (e && e.name !== 'AbortError') toast('השיתוף נכשל. אפשר להוריד את ה-PDF ולצרף אותו ידנית.'); });
      return;
    }
    download(file.name, file, 'application/pdf');
    window.open(M.whatsappLink(apt.phone, text), '_blank', 'noopener');
    toast('קובץ ה-PDF ירד למחשב. גררו אותו לשיחה בוואטסאפ כדי לצרף אותו.', 9000);
    markSent();
  }
  const downloadReceiptPDF = (r) => { const f = window.ReceiptPDF.file(r, state.settings); download(f.name, f, 'application/pdf'); };
  $('#receipt-close').addEventListener('click', () => rmodal.close());
  $('#receipt-wa').addEventListener('click', () => sendReceiptWA(currentReceipt));
  $('#receipt-mail').addEventListener('click', () => {
    const apt = aptById(currentReceipt.aptId) || {};
    location.href = M.mailLink(apt.email, `קבלה מס' ${currentReceipt.no}, ${state.settings.buildingName}`, M.receiptText(currentReceipt, state.settings));
  });
  $('#receipt-print').addEventListener('click', () => printHTML($('#receipt-body').innerHTML));
  $('#receipt-save').addEventListener('click', () => {
    downloadReceiptPDF(currentReceipt);
    toast('הקבלה נשמרה כקובץ PDF.');
  });
  $('#receipt-copy').addEventListener('click', () => copyText(M.receiptText(currentReceipt, state.settings)));
  $('#receipt-cancel').addEventListener('click', () => cancelReceipt(currentReceipt));

  function printHTML(html) {
    const area = $('#print-area');
    area.innerHTML = html;
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); area.innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('הועתק'); }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('הועתק'); } catch (err) { toast('ההעתקה נכשלה'); }
      ta.remove();
    }
  }

  // ---------- גבייה חריגה: פעולות ----------
  function toggleSpecialPay(aptId) {
    const sp = specialById(activeSpecial);
    const apt = aptById(aptId);
    if (!sp || !apt) return;
    const st = specialStatus(sp, apt);
    if (st.key === 'exempt') return;
    if (st.key === 'paid') {
      const recs = specialPaymentsFor(sp, aptId);
      if (!confirm(`לסמן שדירה ${apt.label} לא שילמה עבור "${sp.title}"? ${money(st.paid)} יימחקו והקבלה תסומן כמבוטלת.`)) return;
      state.specialPayments = state.specialPayments.filter((p) => !recs.includes(p));
      const cancelled = cancelReceiptsFor(recs.map((p) => p.id));
      persist(); render();
      toast(`דירה ${apt.label} סומנה כלא שילמה`, 5000, () => { state.specialPayments.push(...recs); restoreReceipts(cancelled); persist(); render(); });
      return;
    }
    if (st.key === 'nofee') return openPaymentForm({ aptId, kind: sp.id });
    const { payments, r } = recordSpecial(sp, aptId, st.debt);
    afterPaid(apt, 'special', payments, r, sp.title);
  }

  function editSpecial(id, preset) {
    const s0 = id ? specialById(id) : null;
    const base = s0 || Object.assign({ title: '', purpose: '', amountPerApt: '', dueDate: '', excluded: [], status: 'open' }, preset || {});
    openForm({
      title: s0 ? 'עריכת גבייה חריגה' : 'גבייה חריגה חדשה',
      fields: [
        { name: 'title', label: 'שם הגבייה', value: base.title, required: true, wide: true, placeholder: 'למשל: זיפות הגג', list: ['זיפות הגג', 'צביעת חדר מדרגות', 'תיקון חריג', 'החלפת אינטרקום'] },
        { name: 'purpose', label: 'מטרה / פירוט', type: 'textarea', value: base.purpose, wide: true },
        { name: 'amountPerApt', label: 'סכום לכל דירה (₪)', type: 'number', value: num(base.amountPerApt) || '', min: 0, help: 'אפשר לשנות לדירה מסוימת במסך הגבייה' },
        { name: 'dueDate', label: 'לתשלום עד', type: 'date', value: base.dueDate },
        { name: 'excluded', label: 'דירות שלא משתתפות', value: (base.excluded || []).map(excludedLabel).join(', '), placeholder: 'למשל: 12 או 4ב', help: 'מספרי דירות או יחידות (4א, 4ב) מופרדים בפסיק' },
        { name: 'status', label: 'מצב', type: 'select', value: base.status, options: [['open', 'פתוחה'], ['closed', 'סגורה']] },
      ],
      onSave: (v) => {
        const excluded = parseExcluded(v.excluded);
        const rec = { title: v.title, purpose: v.purpose, amountPerApt: num(v.amountPerApt), dueDate: v.dueDate, excluded, status: v.status };
        if (s0) Object.assign(s0, rec);
        else {
          const sp = Object.assign({ id: S.uid('s'), overrides: {}, createdAt: todayStr() }, rec);
          state.specials.push(sp);
          activeSpecial = sp.id;
          sessionStorage.setItem('vaad:special', sp.id);
          view = 'specials';
        }
      },
      onDelete: s0 ? () => {
        const paid = state.specialPayments.filter((p) => p.specialId === s0.id);
        if (paid.length && !confirm(`בגבייה הזו רשומים ${paid.length} תשלומים. למחוק גם אותם? הקבלות יסומנו כמבוטלות.`)) return false;
        cancelReceiptsFor(paid.map((p) => p.id));
        state.specialPayments = state.specialPayments.filter((p) => p.specialId !== s0.id);
        state.expenses.forEach((e) => { if (e.fund === s0.id) e.fund = 'monthly'; });
        state.specials = state.specials.filter((x) => x.id !== s0.id);
        activeSpecial = '';
      } : null,
    });
  }

  function specialAptEdit(aptId) {
    const sp = specialById(activeSpecial);
    const apt = aptById(aptId);
    const o = spOverride(sp, apt);
    openForm({
      title: `${sp.title}: דירה ${apt.label}`,
      fields: [
        { name: 'amount', label: 'סכום לדירה הזו (₪)', type: 'number', value: o !== undefined ? o : '', min: 0, help: `ריק = הסכום הרגיל (${money(sp.amountPerApt)})` },
        { name: 'excluded', label: 'הדירה לא משתתפת בגבייה הזו', type: 'checkbox', value: spExcluded(sp, apt) },
      ],
      onSave: (v) => {
        sp.overrides = sp.overrides || {};
        sp.overrides = sp.overrides || {};
        if (!apt.split) delete sp.overrides[apt.number];
        if (v.amount === '') delete sp.overrides[apt.id]; else sp.overrides[apt.id] = num(v.amount);
        sp.excluded = (sp.excluded || []).filter((n) => n !== apt.id && n !== apt.number);
        if (v.excluded) sp.excluded.push(apt.id);
      },
    });
  }

  // ---------- עריכות ----------
  function editApartment(id) {
    const a = aptById(id);
    const history = state.payments.filter((p) => p.aptId === id).sort((x, y) => y.month.localeCompare(x.month) || (y.date || '').localeCompare(x.date || '')).slice(0, 24);
    openForm({
      title: `דירה ${a.label}`,
      fields: [
        { name: 'owner', label: 'בעלים', value: a.owner },
        { name: 'tenant', label: 'שוכר (אם יש)', value: a.tenant },
        { name: 'phone', label: 'טלפון (לוואטסאפ)', type: 'tel', value: a.phone, dir: 'ltr' },
        { name: 'email', label: 'אימייל', type: 'email', value: a.email, dir: 'ltr' },
        { name: 'floor', label: 'קומה', type: 'number', value: a.floor, min: 0, step: 1 },
        { name: 'monthlyFee', label: 'דמי ועד לדירה (₪)', type: 'number', value: hasOwnFee(a) ? a.monthlyFee : '', min: 0, help: `ריק = ברירת המחדל (${num(state.settings.monthlyFee) ? money(state.settings.monthlyFee) : 'לא הוגדרה'})` },
        { name: 'exempt', label: 'הדירה פטורה מדמי ועד', type: 'checkbox', value: a.exempt },
        { name: 'notes', label: 'הערות', type: 'textarea', value: a.notes, wide: true },
      ],
      onSave: (v) => {
        Object.assign(a, { owner: v.owner, tenant: v.tenant, phone: v.phone, email: v.email, notes: v.notes, floor: num(v.floor) || a.floor, exempt: !!v.exempt, monthlyFee: v.monthlyFee === '' ? null : num(v.monthlyFee) });
      },
    });
    if (history.length) {
      $('#modal-body').insertAdjacentHTML('beforeend', `<div class="history"><h3>תשלומים</h3><ul>${history.map((p) => {
        const rc = validReceipt(p.id);
        return `<li><span>${monthName(p.month)}</span><span>${money(p.amount)} · ${fmtDate(p.date)}${p.method ? ' · ' + esc(p.method) : ''}</span>
          <span>${rc ? `<button type="button" class="btn small ghost" data-action="open-receipt" data-id="${rc.id}">🧾 ${rc.no}</button>` : `<button type="button" class="btn small ghost" data-action="issue-receipt" data-id="${p.id}">🧾 הפקה</button>`}
          <button type="button" class="btn small ghost" data-action="delete-payment" data-id="${p.id}">מחיקה</button></span></li>`;
      }).join('')}</ul></div>`);
    }
  }

  function editExpense(id, preset) {
    const e = id ? state.expenses.find((x) => x.id === id) : null;
    const base = e || Object.assign({ date: month === curMonth() ? todayStr() : month + '-01', amount: '', category: '', vendor: '', description: '', notes: '', fund: 'monthly' }, preset || {});
    openForm({
      title: e ? 'עריכת הוצאה' : 'הוצאה חדשה',
      fields: [
        { name: 'description', label: 'תיאור', value: base.description, required: true, wide: true, placeholder: 'למשל: ניקיון חדר מדרגות' },
        { name: 'amount', label: 'סכום (₪)', type: 'number', value: base.amount, required: true, min: 0 },
        { name: 'date', label: 'תאריך', type: 'date', value: base.date, required: true },
        { name: 'category', label: 'קטגוריה', value: base.category, list: categoryList() },
        { name: 'vendor', label: 'ספק', value: base.vendor, list: vendorNames() },
        { name: 'fund', label: 'מאיזו קופה', type: 'select', value: base.fund || 'monthly', options: [['monthly', 'קופה שוטפת (ועד חודשי)'], ...state.specials.map((s) => [s.id, `גבייה חריגה: ${s.title}`])], wide: true },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => {
        const amount = num(v.amount);
        if (amount <= 0) return 'הסכום צריך להיות גדול מאפס';
        const rec = { description: v.description, amount, date: v.date, category: v.category || 'כללי', vendor: v.vendor, notes: v.notes, fund: v.fund || 'monthly' };
        if (e) Object.assign(e, rec); else state.expenses.push({ id: S.uid('e'), ...rec });
        ensureVendor(v.vendor);
      },
      onDelete: e ? () => { state.expenses = state.expenses.filter((x) => x.id !== e.id); } : null,
    });
  }

  function editIncome(id) {
    const i0 = id ? state.incomes.find((x) => x.id === id) : null;
    const base = i0 || { date: todayStr(), amount: '', category: 'אחר', description: '' };
    openForm({
      title: i0 ? 'עריכת הכנסה' : 'הכנסה נוספת',
      fields: [
        { name: 'description', label: 'תיאור', value: base.description, required: true, wide: true },
        { name: 'amount', label: 'סכום (₪)', type: 'number', value: base.amount, required: true, min: 0 },
        { name: 'date', label: 'תאריך', type: 'date', value: base.date, required: true },
        { name: 'category', label: 'קטגוריה', value: base.category, list: ['תרומה', 'החזר ביטוח', 'ריבית', 'אחר'] },
      ],
      onSave: (v) => {
        const amount = num(v.amount);
        if (amount <= 0) return 'הסכום צריך להיות גדול מאפס';
        const rec = { description: v.description, amount, date: v.date, category: v.category || 'אחר' };
        if (i0) Object.assign(i0, rec); else state.incomes.push({ id: S.uid('in'), ...rec });
      },
      onDelete: i0 ? () => { state.incomes = state.incomes.filter((x) => x.id !== i0.id); } : null,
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
        { name: 'phone', label: 'טלפון', type: 'tel', value: base.phone, dir: 'ltr' },
        { name: 'email', label: 'אימייל', type: 'email', value: base.email, dir: 'ltr' },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => {
        if (state.vendors.find((x) => x.name === v.name && x !== v0)) return 'כבר קיים ספק בשם הזה';
        if (v0 && v0.name !== v.name) {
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

  function editTask(id) {
    const t0 = id ? state.tasks.find((x) => x.id === id) : null;
    const base = t0 || { title: '', due: '', status: 'todo', notes: '' };
    openForm({
      title: t0 ? 'עריכת מטלה' : 'מטלה חדשה',
      fields: [
        { name: 'title', label: 'מה צריך לעשות', value: base.title, required: true, wide: true, placeholder: 'למשל: לתאם בודק מעלית' },
        { name: 'due', label: 'עד תאריך', type: 'date', value: base.due },
        { name: 'status', label: 'מצב', type: 'select', value: base.status, options: [['todo', 'לביצוע'], ['doing', 'בתהליך'], ['done', 'הושלם']] },
        { name: 'notes', label: 'הערות', type: 'textarea', value: base.notes, wide: true },
      ],
      onSave: (v) => { if (t0) Object.assign(t0, v); else state.tasks.push({ id: S.uid('t'), ...v }); },
      onDelete: t0 ? () => { state.tasks = state.tasks.filter((x) => x.id !== t0.id); } : null,
    });
  }

  function editSettings() {
    const s = state.settings;
    openForm({
      title: 'הגדרות הבניין',
      fields: [
        { name: 'buildingName', label: 'שם (מופיע בקבלות)', value: s.buildingName, required: true },
        { name: 'address', label: 'כתובת', value: s.address },
        { name: 'monthlyFee', label: 'דמי ועד חודשיים (₪)', type: 'number', value: s.monthlyFee || '', min: 0, help: 'ברירת המחדל לכל דירה' },
        { name: 'dueDay', label: 'יום אחרון לתשלום בחודש', type: 'number', value: s.dueDay, min: 1, step: 1 },
        { name: 'trackingStart', label: 'חוב מצטבר מחושב מחודש', type: 'month', value: s.trackingStart, help: 'ריק = מהחודש הראשון שיש בו תשלום' },
        { name: 'openingBalance', label: 'יתרת פתיחה בקופה (₪)', type: 'number', value: s.openingBalance || '', help: 'הכסף שהיה בקופה לפני שהתחלת לרשום כאן' },
        { name: 'openingBalanceDate', label: 'נכון לתאריך', type: 'date', value: s.openingBalanceDate },
        { name: 'committeeName', label: 'חתימה בקבלות ובתזכורות', value: s.committeeName, placeholder: 'למשל: יוסי, גזבר הוועד' },
        { name: 'autoReceipt', label: 'להפיק קבלה אוטומטית בכל סימון תשלום', type: 'checkbox', value: s.autoReceipt },
        { name: 'autoOpenReceipt', label: 'לפתוח את הקבלה מיד אחרי ההפקה', type: 'checkbox', value: s.autoOpenReceipt },
      ],
      onSave: (v) => {
        Object.assign(s, {
          buildingName: v.buildingName, address: v.address, monthlyFee: num(v.monthlyFee),
          dueDay: Math.min(28, Math.max(1, Math.round(num(v.dueDay)) || 10)), trackingStart: v.trackingStart,
          openingBalance: num(v.openingBalance), openingBalanceDate: v.openingBalanceDate,
          committeeName: v.committeeName, autoReceipt: !!v.autoReceipt, autoOpenReceipt: !!v.autoOpenReceipt,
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

  // הקבצים המצורפים לקבלות, לקובץ הגיבוי: { מזהה קבלה: { no, name, type, data } }
  async function collectAttachments() {
    const out = {};
    const add = (id, name, type, data) => {
      if (!SAFE_FILE_URL.test(data || '')) return;
      const r = state.receipts.find((x) => x.id === id);
      out[id] = { no: r ? r.no : '', name: name || 'receipt', type: type || '', data };
    };
    if (window.indexedDB) {
      for (const [id, f] of await FileDB.all()) if (f && f.blob) add(id, f.name, f.type, await blobToDataUrl(f.blob));
    }
    // קבצים ישנים שעוד לא הועברו מ-localStorage
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(RECEIPT_FILE_PREFIX)) continue;
      const id = k.slice(RECEIPT_FILE_PREFIX.length);
      if (out[id]) continue;
      try { const f = JSON.parse(localStorage.getItem(k) || 'null'); if (f) add(id, f.name, f.type, f.data); } catch (e) { /* קובץ פגום */ }
    }
    return out;
  }

  async function exportJSON() {
    let attachments = {};
    let filesFailed = false;
    try { attachments = await collectAttachments(); } catch (e) { filesFailed = true; console.warn('attachments export failed', e); }
    const count = Object.keys(attachments).length;
    state.meta.lastExportAt = new Date().toISOString();
    persist();
    download(`vaad-habayit-backup-${todayStr()}.json`, S.exportJSON(state, count ? { attachments } : null), 'application/json');
    toast(filesFailed
      ? 'קובץ הגיבוי ירד, אבל בלי הקבצים המצורפים לקבלות: לא הצלחתי לקרוא אותם מהמכשיר'
      : `קובץ הגיבוי ירד (דיירים, תשלומים, קבלות, גבייה חריגה ומטלות${count === 1 ? ', וקובץ מצורף אחד' : count ? `, ו-${count} קבצים מצורפים` : ''})`, filesFailed ? 7000 : undefined);
    render();
  }

  // שחזור הקבצים המצורפים מקובץ גיבוי. לא דורס קובץ שכבר קיים במכשיר.
  async function restoreAttachments(attachments) {
    const res = { restored: 0, kept: 0, skipped: 0 };
    if (!attachments || typeof attachments !== 'object' || !window.indexedDB) return res;
    for (const [id, a] of Object.entries(attachments)) {
      if (!a || !SAFE_FILE_URL.test(a.data || '')) { res.skipped++; continue; }
      const r = state.receipts.find((x) => x.id === id) || (a.no !== '' && a.no !== undefined && state.receipts.find((x) => String(x.no) === String(a.no)));
      if (!r) { res.skipped++; continue; }
      try {
        if (await FileDB.get(r.id)) { res.kept++; continue; }
        await FileDB.put(r.id, { name: a.name, type: a.type, blob: dataUrlToBlob(a.data) });
        if (!r.file) r.file = { name: a.name, uploadedAt: new Date().toISOString() };
        res.restored++;
      } catch (e) { res.skipped++; console.warn('attachment restore failed', id, e); }
    }
    if (res.restored) { persist(); render(); }
    return res;
  }

  function csvCell(v) {
    const s = String(v === undefined || v === null ? '' : v);
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }

  function exportCSV() {
    const year = month.slice(0, 4);
    const ms = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);
    const rows = [];
    const t = totals(curMonth());
    rows.push([`${state.settings.buildingName} · ${state.settings.address}`, `הופק ${fmtDate(todayStr())}`]);
    rows.push(['יתרת קופה שוטפת', t.balance, 'קופות גבייה חריגה', t.specialsBalance, 'סך חובות מצטברים', t.totalDebt]);
    rows.push([]);
    rows.push([`גבייה חודשית ${year}`]);
    rows.push(['דירה', 'בעלים', 'שוכר', 'טלפון', 'דמי ועד', ...ms.map(shortMonth), 'סה"כ', 'חוב מצטבר']);
    for (const a of state.apartments) {
      const vals = ms.map((m) => paidFor(a.id, m));
      rows.push([a.label, a.owner, a.tenant, a.phone, a.exempt ? 'פטור' : feeFor(a), ...vals.map((v) => v || ''), vals.reduce((s, v) => s + v, 0), cumulativeDebt(a, curMonth()).amount]);
    }
    rows.push([]);
    rows.push(['כל התשלומים']);
    rows.push(['סוג', 'דירה', 'עבור', 'סכום', 'תאריך תשלום', 'אמצעי', 'קבלה']);
    paymentRows().reverse().forEach((r) => { const rc = rowReceipt(r); rows.push([r.kind === 'special' ? 'חריגה' : 'חודשי', aptNum(r.aptId), r.label, r.amount, fmtDate(r.date), r.method, rc ? rc.no : '']); });
    for (const sp of state.specials) {
      const st = specialTotals(sp);
      rows.push([]);
      rows.push([`גבייה חריגה: ${sp.title}`, `נאסף ${st.collected} מתוך ${st.expected}`, `${st.pct}%`, `הוצאות ${st.spent}`, `יתרה ${st.balance}`]);
      rows.push(['דירה', 'דייר', 'לתשלום', 'שולם', 'סטטוס']);
      state.apartments.forEach((a) => { const s = specialStatus(sp, a); rows.push([a.label, nameOf(a), s.due, s.paid, s.label]); });
    }
    rows.push([]);
    rows.push(['הוצאות']);
    rows.push(['תאריך', 'תיאור', 'קטגוריה', 'ספק', 'קופה', 'סכום', 'הערות']);
    [...state.expenses].sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach((e) => rows.push([fmtDate(e.date), e.description, e.category, e.vendor, fundLabel(e.fund), e.amount, e.notes]));
    rows.push([]);
    rows.push(['הכנסות נוספות']);
    state.incomes.forEach((i) => rows.push([fmtDate(i.date), i.description, i.category, i.amount]));
    rows.push([]);
    rows.push(['קבלות']);
    rows.push(['מספר', 'סוג', 'דירה', 'שם', 'עבור', 'סכום', 'אמצעי', 'תאריך תשלום', 'סטטוס', 'נשלחה']);
    state.receipts.forEach((r) => rows.push([r.no, r.kind === 'special' ? 'חריגה' : 'חודשי', r.aptNumber, r.name, r.period, r.amount, r.method, fmtDate(r.date), r.status === 'cancelled' ? 'בוטלה' : 'תקפה', r.sentAt ? 'כן' : '']));
    rows.push([]);
    rows.push(['הצעות מחיר']);
    state.quotes.forEach((q) => rows.push([q.title, q.vendor, q.amount, fmtDate(q.date), QUOTE_LABEL[q.status], q.notes]));
    rows.push([]);
    rows.push(['בדיקות תקופתיות']);
    state.inspections.forEach((i) => rows.push([i.title, fmtDate(i.lastDate), fmtDate(inspectionNext(i)), i.intervalMonths, i.vendor]));
    rows.push([]);
    rows.push(['מטלות']);
    state.tasks.forEach((x) => rows.push([x.title, fmtDate(x.due), { todo: 'לביצוע', doing: 'בתהליך', done: 'הושלם' }[x.status]]));

    download(`vaad-habayit-${year}.csv`, '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    toast('קובץ CSV ירד. אפשר לפתוח אותו באקסל או ב-Google Sheets');
  }

  function importReport(res) {
    const a = res.added;
    const parts = [['payments', 'תשלומים'], ['expenses', 'הוצאות'], ['incomes', 'הכנסות'], ['specialPayments', 'תשלומי גבייה חריגה'], ['tasks', 'מטלות'], ['quotes', 'הצעות'], ['vendors', 'ספקים'], ['receipts', 'קבלות']]
      .filter(([k]) => a[k]).map(([k, l]) => `${a[k]} ${l}`);
    if (a.filled) parts.push(`${a.filled} פרטי דיירים`);
    return parts.length ? 'יובאו: ' + parts.join(', ') : 'לא נמצאו רשומות חדשות. כל מה שבקובץ כבר קיים.';
  }

  function importJSONFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result);
      openForm({
        title: `ייבוא: ${file.name}`,
        saveLabel: 'ייבוא',
        fields: [{
          name: 'mode', label: 'איך לייבא?', type: 'select', value: 'merge', wide: true,
          options: [['merge', 'מיזוג: להוסיף רשומות חדשות בלי לגעת בקיימות (מומלץ)'], ['replace', 'שחזור מלא: להחליף את הנתונים הנוכחיים בתוכן הקובץ']],
          help: 'בשני המקרים נשמר קודם צילום מצב של הנתונים הנוכחיים, ואפשר לחזור אליו מדוח בדיקת הנתונים.',
        }],
        onSave: (v) => {
          if (v.mode === 'replace' && !confirm('להחליף את כל הנתונים הנוכחיים בתוכן הקובץ? צילום מצב יישמר לפני כן.')) return 'בוטל';
          try {
            const res = S.importJSON(state, text, v.mode, `ייבוא ${file.name}`);
            state = res.state;
            let attachments = null;
            try { attachments = JSON.parse(text).attachments; } catch (e) { /* כבר נקרא למעלה */ }
            afterSave = async () => {
              let msg = importReport(res);
              if (attachments) {
                const f = await restoreAttachments(attachments);
                const parts = [];
                if (f.restored) parts.push(f.restored === 1 ? 'שוחזר קובץ מצורף אחד' : `שוחזרו ${f.restored} קבצים מצורפים`);
                if (f.kept) parts.push(f.kept === 1 ? 'קובץ מצורף אחד כבר היה במכשיר ונשאר כמו שהוא' : `${f.kept} קבצים מצורפים כבר היו במכשיר ונשארו כמו שהם`);
                if (f.skipped) parts.push(f.skipped === 1 ? 'קובץ מצורף אחד לא שוחזר, כי הקבלה שלו לא נמצאה' : `${f.skipped} קבצים מצורפים לא שוחזרו, כי הקבלות שלהם לא נמצאו`);
                if (parts.length) msg = msg.replace(/\.$/, '') + '. ' + parts.join(', ') + '.';
              }
              toast(msg, 7000, null, { label: 'לדוח', fn: () => go('report') });
            };
          } catch (err) { return err.message; }
        },
      });
    };
    reader.onerror = () => toast('לא הצלחתי לקרוא את הקובץ');
    reader.readAsText(file);
  }

  async function importFiles(files) {
    const list = [...files];
    const json = list.filter((f) => /\.json$/i.test(f.name));
    const csv = list.filter((f) => !/\.json$/i.test(f.name));
    if (json.length && !csv.length) return importJSONFile(json[0]);
    const order = (f) => (/דייר|tenant/i.test(f.name) ? 0 : /תשלומ|payment/i.test(f.name) ? 1 : 2);
    const msgs = [];
    for (const f of csv.sort((a, b) => order(a) - order(b))) {
      try { const res = S.importCSV(state, await f.text(), f.name); state = res.state; msgs.push(`${f.name}: ${importReport(res)}`); }
      catch (err) { msgs.push(`${f.name}: ${err.message}`); }
    }
    render();
    alert(msgs.join('\n'));
  }

  // ---------- תור תזכורות בוואטסאפ ----------
  function waQueue() {
    const queue = debtorsList().filter((x) => x.amount > 0);
    let i = 0;
    const next = () => {
      if (i >= queue.length) return toast('נשלחו כל התזכורות');
      const x = queue[i++];
      window.open(M.whatsappLink(x.a.phone, debtText(x)), '_blank', 'noopener');
      if (i < queue.length) toast(`נפתחה תזכורת לדירה ${x.a.label} (${i}/${queue.length})`, 60000, null, { label: `הבא: דירה ${queue[i].a.label}`, fn: next });
      else toast(`נפתחה התזכורת האחרונה (דירה ${x.a.label})`);
    };
    next();
  }

  // ---------- אירועים ----------
  function goDebtors(scope) {
    filters.debt.scope = scope === 'total' || scope === 'range' ? scope : 'month';
    go('tasks');
  }
  function findRow(key, kind) { return paymentRows().find((r) => r.key === key && r.kind === kind); }

  const ACTIONS = {
    'new-payment': (id, el) => openPaymentForm({ aptId: id || '', kind: el.dataset.kind || 'monthly', from: month, to: month }),
    'toggle-pay': (id, el) => togglePay(id, el.dataset.month || month),
    'quick-pay': (id) => markPaid(id, month),
    'pay-filter': (id) => { filters.payments.status = id; render(); },
    'rc-filter': (id) => { const [k, v] = id.split(':'); filters.receipts[k] = v; render(); },
    'sp-filter': (id) => { filters.specials.status = id; render(); },
    'debt-scope': (id) => { filters.debt.scope = id; render(); },
    'goto-debtors': (id) => goDebtors(id),
    'goto-debtors-total': () => goDebtors('total'),
    'goto-payments': () => go('payments'),
    'goto-expenses': () => go('expenses'),
    'wa-queue': () => waQueue(),
    'delete-payment': (id, el) => {
      const p = state.payments.find((x) => x.id === id);
      if (!p || !confirm(`למחוק את התשלום של ${money(p.amount)} על ${monthName(p.month)}? הקבלה תסומן כמבוטלת.`)) return;
      state.payments = state.payments.filter((x) => x.id !== id);
      cancelReceiptsFor([id]);
      persist();
      el.closest('li').remove();
      render();
    },
    'issue-receipt': (id) => {
      const p = state.payments.find((x) => x.id === id);
      if (!p) return;
      const open = groupOf(p).filter((x) => !validReceipt(x.id));
      const r = issueReceipt({ kind: 'monthly', payments: open.length ? open : [p] });
      persist(); render(); openReceipt(r);
    },
    'issue-special-receipt': (id) => {
      const p = state.specialPayments.find((x) => x.id === id);
      if (!p) return;
      const r = issueReceipt({ kind: 'special', payments: [p], special: specialById(p.specialId) });
      persist(); render(); openReceipt(r);
    },
    'send-receipt': (key, el) => {
      const row = findRow(key, el.dataset.kind);
      if (!row) return;
      let r = rowReceipt(row);
      if (!r) { r = issueReceipt({ kind: row.kind, payments: row.payments, special: row.special }); persist(); }
      sendReceiptWA(r);
    },
    // PDF: הקבלה נפתחת בחלון ההדפסה, ושם בוחרים "שמירה כ-PDF"
    'receipt-pdf': (key, el) => {
      const row = findRow(key, el.dataset.kind);
      if (!row) return;
      let r = rowReceipt(row);
      if (!r) { r = issueReceipt({ kind: row.kind, payments: row.payments, special: row.special }); persist(); render(); }
      downloadReceiptPDF(r);
    },
    // העלאת קובץ קבלה (PDF או תמונה) שהופק מחוץ לאפליקציה; נשמר במכשיר בלבד
    'receipt-upload': (key, el) => {
      const row = findRow(key, el.dataset.kind);
      if (!row) return;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/pdf,image/*';
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) { toast('הקובץ גדול מדי (עד 10MB)'); return; }
        if (!/^(application\/pdf|image\/)/.test(file.type)) { toast('אפשר לצרף רק PDF או תמונה'); return; }
        let r = rowReceipt(row);
        const fresh = !r;
        if (fresh) r = issueReceipt({ kind: row.kind, payments: row.payments, special: row.special });
        FileDB.put(r.id, { name: file.name, type: file.type, blob: file }).then(() => {
          r.file = { name: file.name, uploadedAt: new Date().toISOString() };
          persist(); render();
          toast(`הקובץ ${file.name} צורף לקבלה ${r.no}`);
        }).catch(() => {
          // אם השמירה נכשלה, לא משאירים קבלה חדשה שנוצרה רק בשביל הקובץ
          if (fresh) { state.receipts = state.receipts.filter((x) => x !== r); state.settings.receiptCounter = num(state.settings.receiptCounter) - 1; }
          toast('לא הצלחתי לשמור את הקובץ במכשיר');
        });
      });
      input.click();
    },
    'receipt-file': async (id) => {
      let f = null;
      try { f = await FileDB.get(id); } catch (e) { /* אין IndexedDB */ }
      let href = '';
      if (f && f.blob) href = URL.createObjectURL(f.blob);
      else {
        const old = JSON.parse(localStorage.getItem(RECEIPT_FILE_PREFIX + id) || 'null');
        if (old && /^data:(application\/pdf|image\/)/.test(old.data || '')) { f = old; href = old.data; }
      }
      if (!href) { toast('הקובץ לא נמצא במכשיר הזה'); return; }
      const a = document.createElement('a');
      a.href = href; a.download = f.name || 'receipt'; a.click();
      if (href.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(href), 30000);
    },
    'open-receipt': (id) => { const r = state.receipts.find((x) => x.id === id); if (r) { if (modal.open) modal.close(); openReceipt(r); } },
    'send-wa': (id, el) => window.open(M.whatsappLink((aptById(id) || {}).phone, el.dataset.text), '_blank', 'noopener'),
    'send-mail': (id, el) => { location.href = M.mailLink((aptById(id) || {}).email, el.dataset.subject || 'ועד הבית', el.dataset.text); },
    'copy-text': (id, el) => copyText(el.dataset.text),
    'pay-all-remaining': () => {
      const list = state.apartments.filter((a) => { const st = statusFor(a, month); return st.key === 'unpaid' || st.key === 'partial'; });
      if (!list.length) return toast('אין דירות לסמן (או שלא הוגדרו דמי ועד)');
      if (!confirm(`לסמן ${list.length} דירות כמשלמות על ${monthName(month)}?${state.settings.autoReceipt ? ' לכל דירה תופק קבלה.' : ''}`)) return;
      const added = [];
      list.forEach((a) => { const { payments } = recordMonthly(a.id, [month], statusFor(a, month).debt); added.push(...payments.map((p) => p.id)); });
      persist(); render();
      toast(`סומנו ${list.length} דירות`, 6000, () => { state.payments = state.payments.filter((p) => !added.includes(p.id)); cancelReceiptsFor(added); persist(); render(); });
    },
    'edit-apartment': (id) => editApartment(id),
    'add-expense': (fund) => editExpense(null, fund ? { fund } : null),
    'edit-expense': (id) => editExpense(id),
    'add-income': () => editIncome(null),
    'edit-income': (id) => editIncome(id),
    'add-vendor': () => editVendor(null),
    'edit-vendor': (id) => editVendor(id),
    'vendor-expenses': (name) => { filters.expenses = { scope: 'all', vendor: name, category: '', fund: '', q: '' }; go('expenses'); },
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
      const sp = state.specials.find((s) => s.title.trim() === q.title.trim());
      editExpense(null, { description: q.title, amount: q.amount || '', vendor: q.vendor, category: /זיפות|איטום|גג/.test(q.title) ? 'איטום וזיפות' : '', notes: 'לפי הצעת מחיר מ-' + fmtDate(q.date), fund: sp ? sp.id : 'monthly' });
    },
    'quote-to-special': (id) => {
      const q = state.quotes.find((x) => x.id === id);
      const billable = state.apartments.filter((a) => !a.exempt).length || 16;
      editSpecial(null, { title: q.title, purpose: `לפי הצעת מחיר של ${q.vendor || 'הספק'} בסך ${money(q.amount)}`, amountPerApt: num(q.amount) ? Math.ceil(num(q.amount) / billable) : '' });
    },
    'add-special': () => editSpecial(null),
    'edit-special': (id) => editSpecial(id),
    'open-special': (id) => { activeSpecial = id; filters.payments.status = 'all'; sessionStorage.setItem('vaad:special', id); go('specials'); },
    'close-special-view': () => { activeSpecial = ''; sessionStorage.removeItem('vaad:special'); render(); },
    'toggle-special-pay': (id) => toggleSpecialPay(id),
    'special-apt-edit': (id) => specialAptEdit(id),
    'add-inspection': () => editInspection(null),
    'edit-inspection': (id) => editInspection(id),
    'inspection-done': (id) => {
      const i = state.inspections.find((x) => x.id === id);
      const prev = { lastDate: i.lastDate, nextDate: i.nextDate };
      i.lastDate = todayStr(); i.nextDate = '';
      persist(); render();
      toast(`${i.title}: נרשם שבוצעה היום. הבאה: ${fmtDate(inspectionNext(i))}`, 6000, () => { Object.assign(i, prev); persist(); render(); });
    },
    'add-task': () => editTask(null),
    'edit-task': (id) => editTask(id),
    'task-move': (id, el) => { const t = state.tasks.find((x) => x.id === id); t.status = el.dataset.status; persist(); render(); },
    'task-done': (id) => { const t = state.tasks.find((x) => x.id === id); t.status = 'done'; persist(); render(); toast(`"${t.title}" סומנה כבוצעה`); },
    'edit-settings': () => editSettings(),
    'export-json': () => exportJSON(),
    'import-json': () => $('#import-file').click(),
    'import-csv': () => $('#import-file').click(),
    'print-report': () => printHTML(viewEl.innerHTML),
    goto: (id) => go(id),
    'download-snapshot': (key) => download(`vaad-snapshot-${key.slice(key.indexOf('snapshot:') + 9).replace(/[^\w-]/g, '-')}.json`, S.restoreSnapshot(key), 'application/json'),
    'restore-snapshot': (key) => {
      if (!confirm('לשחזר את צילום המצב הזה? הנתונים הנוכחיים יישמרו קודם כצילום מצב נוסף.')) return;
      try { const res = S.importJSON(state, S.restoreSnapshot(key), 'replace', 'שחזור צילום מצב'); state = res.state; render(); toast('השחזור הושלם'); }
      catch (e) { toast(e.message); }
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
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
  viewEl.addEventListener('change', (e) => {
    const rk = e.target.dataset.range;
    if (rk) {
      if (!/^\d{4}-\d{2}$/.test(e.target.value)) return;
      range = Object.assign({}, range, { [rk]: e.target.value });
      sessionStorage.setItem('vaad:range', JSON.stringify(range));
      render();
      return;
    }
    const k = e.target.dataset.setting;
    if (!k) return;
    state.settings[k] = e.target.checked;
    persist(); render();
    toast(k === 'autoReceipt' ? (e.target.checked ? 'מעכשיו תופק קבלה בכל סימון תשלום' : 'הפקת קבלה אוטומטית כובתה') : (e.target.checked ? 'הקבלה תיפתח מיד אחרי ההפקה' : 'הקבלה לא תיפתח אוטומטית'));
  });

  function go(v) {
    view = v;
    sessionStorage.setItem('vaad:view', v);
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.view === 'specials' && view === 'specials') { activeSpecial = ''; sessionStorage.removeItem('vaad:special'); }
    go(b.dataset.view);
  }));

  function setMonth(m) {
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    month = m;
    sessionStorage.setItem('vaad:month', m);
    render();
  }
  $('#month-prev').addEventListener('click', () => setMonth(addMonths(month, -1)));
  $('#month-next').addEventListener('click', () => setMonth(addMonths(month, 1)));
  $('#month-today').addEventListener('click', () => setMonth(curMonth()));
  $('#month-input').addEventListener('change', (e) => setMonth(e.target.value));

  $('#btn-export-json').addEventListener('click', exportJSON);
  $('#btn-export-csv').addEventListener('click', exportCSV);
  $('#btn-import-json').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => { if (e.target.files.length) importFiles(e.target.files); e.target.value = ''; });

  window.addEventListener('storage', (e) => {
    if (e.key === S.STORAGE_KEY && e.newValue) {
      try { state = S._upgrade(JSON.parse(e.newValue)); render(); } catch (err) { /* ignore */ }
    }
  });

  render();

  if (loaded.report.keys.length || loaded.report.repairs.length) {
    const parts = [];
    if (loaded.report.keys.length) parts.push(loaded.report.keys.length === 1 ? 'מוזגו נתונים ממקור ישן אחד' : `מוזגו נתונים מ-${loaded.report.keys.length} מקורות ישנים`);
    if (loaded.report.repairs.length) parts.push(countLabel(loaded.report.repairs.length, 'תיקון אחד', 'תיקונים'));
    toast(`הנתונים נבדקו: ${parts.join(', ')}. שום נתון לא נמחק.`, 9000, null, { label: 'לדוח', fn: () => go('report') });
  }

  migrateReceiptFiles();
  // בקשה מהדפדפן לא למחוק את נתוני האתר כשחסר מקום (אם הדפדפן תומך)
  if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});

  // ---------- PWA ----------
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed', err));
    });
  }
})();
