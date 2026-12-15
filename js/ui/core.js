/* ועד הבית: הממשק, חלק 1 מתוך 7: מצב, פורמט, טווח חודשים, חישובי חובות וגבייה חריגה, סיכומים וקבלות.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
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
