/*
 * שכבת הנתונים של ועד הבית: טעינה, שמירה, Migration, גיבוי ושחזור.
 *
 * עיקרון מנחה: אף רשומה לא נמחקת ולא נדרסת באופן אוטומטי.
 * - נתונים ישנים (מפתחות localStorage של גרסאות קודמות) רק מתמזגים פנימה;
 *   המפתחות הישנים עצמם נשארים במקומם.
 * - לפני כל Migration וכל ייבוא נשמר צילום מצב (snapshot) של מה שהיה.
 */
(function () {
  'use strict';

  const SCHEMA_VERSION = 2;
  const PREFIX = 'vaad-habayit:';
  const STORAGE_KEY = PREFIX + 'data';
  const SNAPSHOT_PREFIX = PREFIX + 'snapshot:';
  const MAX_SNAPSHOTS = 8;
  const APARTMENT_COUNT = 16;

  // אפליקציות אחרות שמתארחות באותו דומיין של GitHub Pages משתמשות ב-localStorage המשותף.
  // את המפתחות שלהן לא נוגעים ולא מייבאים, גם אם יש בהן "expenses".
  const FOREIGN_KEYS = [/^expenses-v\d+$/i, /^habits_/i, /^aquarium/i];
  // מפתח נחשב "של ועד הבית" רק אם השם שלו מעיד על כך, או שיש בתוכו רשימת דירות.
  const VAAD_KEY_RE = /vaad|va'ad|ועד|house[-_ ]?committee|building|binyan|בניין|דיירים|dayarim|tenants?|apartments?|dirot|דירות/i;

  // ---------- עזרי נרמול ----------

  const uid = (p) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

  function pick(o, names) {
    if (!isObj(o)) return undefined;
    for (const n of names) {
      if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n];
    }
    // התאמה לא תלויה ברישיות
    const lower = Object.keys(o).reduce((m, k) => { m[k.toLowerCase()] = k; return m; }, {});
    for (const n of names) {
      const k = lower[String(n).toLowerCase()];
      if (k && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
    }
    return undefined;
  }

  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (typeof v === 'boolean') return 0;
    const s = str(v).replace(/[₪,\s]|ש"ח|שח|NIS|ILS/gi, '');
    const n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }

  const pad = (n) => String(n).padStart(2, '0');

  function toDate(v) {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v === 'number') {
      const d = new Date(v);
      return isNaN(d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    const s = str(v);
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/); // DD/MM/YYYY
    if (m) {
      const y = m[3].length === 2 ? '20' + m[3] : m[3];
      return `${y}-${pad(m[2])}-${pad(m[1])}`;
    }
    m = s.match(/^(\d{4})-(\d{1,2})$/);
    if (m) return `${m[1]}-${pad(m[2])}-01`;
    const d = new Date(s);
    return isNaN(d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function toMonth(v) {
    if (v === undefined || v === null || v === '') return '';
    const s = str(v);
    let m = s.match(/^(\d{4})-(\d{1,2})$/);
    if (m) return `${m[1]}-${pad(m[2])}`;
    m = s.match(/^(\d{1,2})[./-](\d{4})$/); // MM/YYYY
    if (m) return `${m[2]}-${pad(m[1])}`;
    const d = toDate(v);
    return d ? d.slice(0, 7) : '';
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  // ---------- מבנה ברירת מחדל ----------

  function emptyState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      settings: {
        buildingName: 'ועד הבית',
        address: 'ראשון לציון',
        monthlyFee: 0,
        openingBalance: 0,
        openingBalanceDate: '',
        dueDay: 10,
      },
      apartments: [],
      payments: [],
      expenses: [],
      vendors: [],
      quotes: [],
      inspections: [],
      meta: { createdAt: new Date().toISOString(), migrated: {}, seeded: false },
    };
  }

  function ensureApartments(state) {
    const have = new Set(state.apartments.map((a) => a.number));
    for (let i = 1; i <= APARTMENT_COUNT; i++) {
      if (!have.has(i)) {
        state.apartments.push({ id: 'apt_' + i, number: i, owner: '', phone: '', email: '', tenant: '', monthlyFee: null, notes: '' });
      }
    }
    state.apartments.sort((a, b) => a.number - b.number);
  }

  function seed(state) {
    if (state.meta.seeded) return;
    state.meta.seeded = true;
    if (!state.quotes.some((q) => /זיפות|איטום/.test(q.title))) {
      state.quotes.push({
        id: uid('q'), title: 'זיפות הגג', vendor: '', amount: 0, date: todayStr(),
        status: 'pending', validUntil: '', notes: 'להשוות לפחות 3 הצעות לפני ההחלטה',
      });
    }
    if (!state.inspections.some((x) => /מעלית/.test(x.title))) {
      state.inspections.push({
        id: uid('i'), title: 'בדיקת בטיחות למעלית (בודק מוסמך)', lastDate: '', intervalMonths: 6,
        nextDate: '', vendor: '', notes: 'בדיקה תקופתית של בודק מוסמך, בדרך כלל אחת לחצי שנה',
      });
    }
  }

  // ---------- נרמול רשומות בודדות ----------

  function normApartment(o, fallbackNumber) {
    if (!isObj(o)) return null;
    let n = aptNumberOf(pick(o, ['number', 'apt', 'aptNumber', 'apartment', 'apartmentNumber', 'unit', 'dira', 'diraNumber', 'מספר', 'דירה', 'id']));
    if (!n && fallbackNumber) n = fallbackNumber;
    if (!n || n < 1) return null;
    const fee = pick(o, ['monthlyFee', 'fee', 'monthly', 'amount', 'dmei', 'דמי ועד']);
    return {
      id: 'apt_' + n,
      number: n,
      owner: str(pick(o, ['owner', 'ownerName', 'name', 'resident', 'family', 'בעלים', 'שם'])),
      tenant: str(pick(o, ['tenant', 'renter', 'שוכר'])),
      phone: str(pick(o, ['phone', 'tel', 'mobile', 'טלפון'])),
      email: str(pick(o, ['email', 'mail', 'אימייל'])),
      monthlyFee: fee === undefined ? null : num(fee),
      notes: str(pick(o, ['notes', 'note', 'comments', 'הערות'])),
    };
  }

  function aptNumberOf(v) {
    if (isObj(v)) v = pick(v, ['number', 'apt', 'id']);
    if (typeof v === 'number') return v > 0 && v < 1000 ? Math.floor(v) : 0;
    // "3", "apt_3", "דירה 3", "Apt 3" — אבל לא מזהים אקראיים כמו "a3f9-12"
    const m = str(v).match(/^(?:apt[_\s-]?|apartment\s*|דירה\s*|unit\s*)?(\d{1,3})$/i);
    const n = m ? parseInt(m[1], 10) : 0;
    return n > 0 ? n : 0;
  }

  function normPayment(o) {
    if (!isObj(o)) return null;
    const apt = aptNumberOf(pick(o, ['aptId', 'apt', 'apartment', 'apartmentId', 'apartmentNumber', 'aptNumber', 'unit', 'dira', 'דירה']));
    const date = toDate(pick(o, ['date', 'paidAt', 'paidDate', 'paymentDate', 'createdAt', 'תאריך']));
    const month = toMonth(pick(o, ['month', 'forMonth', 'period', 'monthKey', 'חודש'])) || (date ? date.slice(0, 7) : '');
    if (!apt || !month) return null;
    return {
      id: str(pick(o, ['id'])) || uid('p'),
      aptId: 'apt_' + apt,
      month,
      amount: num(pick(o, ['amount', 'sum', 'paid', 'value', 'סכום'])),
      date: date || month + '-01',
      method: str(pick(o, ['method', 'paymentMethod', 'אמצעי'])),
      note: str(pick(o, ['note', 'notes', 'comment', 'הערה'])),
    };
  }

  function normExpense(o) {
    if (!isObj(o)) return null;
    const amount = num(pick(o, ['amount', 'sum', 'cost', 'total', 'price', 'סכום']));
    const date = toDate(pick(o, ['date', 'paidAt', 'createdAt', 'month', 'תאריך']));
    const description = str(pick(o, ['description', 'desc', 'title', 'name', 'details', 'item', 'תיאור']));
    if (!amount && !description) return null;
    return {
      id: str(pick(o, ['id'])) || uid('e'),
      date: date || todayStr(),
      amount,
      category: str(pick(o, ['category', 'type', 'cat', 'קטגוריה'])) || 'כללי',
      vendor: str(pick(o, ['vendor', 'vendorName', 'supplier', 'payee', 'ספק'])),
      description,
      notes: str(pick(o, ['notes', 'note', 'הערות'])),
    };
  }

  function normVendor(o) {
    if (typeof o === 'string') o = { name: o };
    if (!isObj(o)) return null;
    const name = str(pick(o, ['name', 'vendor', 'company', 'title', 'שם']));
    if (!name) return null;
    return {
      id: str(pick(o, ['id'])) || uid('v'),
      name,
      category: str(pick(o, ['category', 'service', 'type', 'תחום'])),
      phone: str(pick(o, ['phone', 'tel', 'mobile', 'טלפון'])),
      email: str(pick(o, ['email', 'mail'])),
      notes: str(pick(o, ['notes', 'note', 'הערות'])),
    };
  }

  const QUOTE_STATUS = {
    pending: 'pending', waiting: 'pending', open: 'pending', new: 'pending', 'ממתין': 'pending', 'ממתינה': 'pending', 'פתוח': 'pending',
    approved: 'approved', accepted: 'approved', done: 'approved', 'אושר': 'approved', 'אושרה': 'approved', 'מאושר': 'approved',
    rejected: 'rejected', declined: 'rejected', 'נדחה': 'rejected', 'נדחתה': 'rejected',
  };

  function normQuote(o) {
    if (!isObj(o)) return null;
    const title = str(pick(o, ['title', 'subject', 'description', 'name', 'job', 'עבודה', 'נושא']));
    if (!title) return null;
    const rawStatus = str(pick(o, ['status', 'state', 'סטטוס'])).toLowerCase();
    return {
      id: str(pick(o, ['id'])) || uid('q'),
      title,
      vendor: str(pick(o, ['vendor', 'vendorName', 'supplier', 'ספק'])),
      amount: num(pick(o, ['amount', 'price', 'sum', 'total', 'סכום', 'מחיר'])),
      date: toDate(pick(o, ['date', 'receivedAt', 'createdAt', 'תאריך'])) || todayStr(),
      status: QUOTE_STATUS[rawStatus] || 'pending',
      validUntil: toDate(pick(o, ['validUntil', 'expires', 'deadline', 'בתוקף עד'])),
      notes: str(pick(o, ['notes', 'note', 'הערות'])),
    };
  }

  function normInspection(o) {
    if (!isObj(o)) return null;
    const title = str(pick(o, ['title', 'name', 'type', 'description', 'נושא']));
    if (!title) return null;
    return {
      id: str(pick(o, ['id'])) || uid('i'),
      title,
      lastDate: toDate(pick(o, ['lastDate', 'last', 'lastInspection', 'date', 'doneAt', 'תאריך אחרון'])),
      intervalMonths: Math.max(0, Math.round(num(pick(o, ['intervalMonths', 'interval', 'everyMonths', 'תדירות'])))) || 6,
      nextDate: toDate(pick(o, ['nextDate', 'next', 'due', 'dueDate', 'תאריך הבא'])),
      vendor: str(pick(o, ['vendor', 'inspector', 'company', 'ספק', 'בודק'])),
      notes: str(pick(o, ['notes', 'note', 'הערות'])),
    };
  }

  // ---------- זיהוי מבנה ישן ----------

  // ממפה אובייקט (מצב מלא של גרסה קודמת או קובץ גיבוי) לאוספים מנורמלים.
  function extract(raw, keyHint) {
    const out = { apartments: [], payments: [], expenses: [], vendors: [], quotes: [], inspections: [], settings: {} };
    if (raw === null || raw === undefined) return out;

    // עטיפות נפוצות: { data: {...} }, { state: {...} }
    if (isObj(raw) && !looksLikeState(raw)) {
      const inner = pick(raw, ['data', 'state', 'db', 'store', 'vaad']);
      if (isObj(inner) && looksLikeState(inner)) raw = inner;
    }

    if (Array.isArray(raw)) {
      // מערך בודד: מסיקים את הסוג משם המפתח
      const k = str(keyHint).toLowerCase();
      const route =
        /apartment|dirot|דירות|tenant|dayar|דייר/.test(k) ? 'apartments' :
        /payment|tashlum|תשלומ/.test(k) ? 'payments' :
        /expense|hotza|הוצא/.test(k) ? 'expenses' :
        /vendor|supplier|sapak|ספק/.test(k) ? 'vendors' :
        /quote|offer|bid|הצע/.test(k) ? 'quotes' :
        /inspect|elevator|maalit|מעלית|בדיק/.test(k) ? 'inspections' : '';
      if (route) collect(out, route, raw);
      return out;
    }
    if (!isObj(raw)) return out;

    collect(out, 'apartments', pick(raw, ['apartments', 'apts', 'units', 'dirot', 'flats', 'tenants', 'residents', 'דירות']));
    collect(out, 'payments', pick(raw, ['payments', 'income', 'incomes', 'collections', 'receipts', 'תשלומים']));
    collect(out, 'expenses', pick(raw, ['expenses', 'costs', 'outgoings', 'spending', 'הוצאות']));
    collect(out, 'vendors', pick(raw, ['vendors', 'suppliers', 'contractors', 'ספקים']));
    collect(out, 'quotes', pick(raw, ['quotes', 'offers', 'bids', 'proposals', 'הצעות']));
    collect(out, 'inspections', pick(raw, ['inspections', 'maintenance', 'checks', 'safety', 'elevator', 'בדיקות']));

    const s = pick(raw, ['settings', 'config', 'building']);
    if (isObj(s)) {
      const name = str(pick(s, ['buildingName', 'name', 'title']));
      const address = str(pick(s, ['address', 'city']));
      const fee = pick(s, ['monthlyFee', 'fee', 'defaultFee']);
      const ob = pick(s, ['openingBalance', 'initialBalance', 'startBalance', 'balance']);
      if (name) out.settings.buildingName = name;
      if (address) out.settings.address = address;
      if (fee !== undefined) out.settings.monthlyFee = num(fee);
      if (ob !== undefined) out.settings.openingBalance = num(ob);
      const obd = toDate(pick(s, ['openingBalanceDate']));
      if (obd) out.settings.openingBalanceDate = obd;
      const dd = num(pick(s, ['dueDay']));
      if (dd) out.settings.dueDay = dd;
    }
    const topFee = pick(raw, ['monthlyFee', 'fee']);
    if (topFee !== undefined && out.settings.monthlyFee === undefined) out.settings.monthlyFee = num(topFee);
    return out;
  }

  function looksLikeState(o) {
    return isObj(o) && ['apartments', 'apts', 'dirot', 'units', 'payments', 'expenses', 'vendors', 'suppliers', 'quotes', 'inspections', 'דירות', 'תשלומים', 'הוצאות']
      .some((k) => o[k] !== undefined);
  }

  function collect(out, kind, value) {
    if (value === undefined || value === null) return;
    // אוסף שנשמר כאובייקט ממופה: { "1": {...}, "2": {...} }
    const entries = Array.isArray(value) ? value.map((v, i) => [String(i + 1), v]) : isObj(value) ? Object.entries(value) : [];
    for (const [key, item] of entries) {
      if (kind === 'apartments') {
        // במערך: המיקום (1..n); באובייקט ממופה: המפתח עצמו ("3" או "apt_3")
        const a = normApartment(isObj(item) ? item : { owner: item }, aptNumberOf(key));
        if (!a) continue;
        out.apartments.push(a);
        // תשלומים שנשמרו בתוך הדירה עצמה
        const nested = isObj(item) ? pick(item, ['payments', 'paid', 'paidMonths', 'history', 'תשלומים']) : undefined;
        if (nested) collectNestedPayments(out, a, nested);
      } else {
        const fn = { payments: normPayment, expenses: normExpense, vendors: normVendor, quotes: normQuote, inspections: normInspection }[kind];
        const rec = fn(item);
        if (rec) out[kind].push(rec);
      }
    }
  }

  // { "2026-01": true } / { "2026-01": 250 } / [{ month, amount }] / ["2026-01", ...]
  function collectNestedPayments(out, apt, nested) {
    const push = (month, val) => {
      const m = toMonth(month);
      if (!m || val === false || val === null || val === 0 || val === '') return;
      const o = isObj(val) ? val : {};
      out.payments.push({
        id: str(o.id) || uid('p'),
        aptId: apt.id,
        month: m,
        amount: typeof val === 'number' ? val : isObj(val) ? num(pick(val, ['amount', 'sum', 'paid'])) : (apt.monthlyFee || 0),
        date: toDate(isObj(val) ? pick(val, ['date', 'paidAt']) : '') || m + '-01',
        method: str(isObj(val) ? pick(val, ['method']) : ''),
        note: str(isObj(val) ? pick(val, ['note', 'notes']) : ''),
        _needsFee: typeof val !== 'number' && !(isObj(val) && pick(val, ['amount', 'sum', 'paid']) !== undefined),
      });
    };
    if (Array.isArray(nested)) {
      for (const x of nested) {
        if (isObj(x)) push(pick(x, ['month', 'forMonth', 'period']) || pick(x, ['date']), x);
        else push(x, true);
      }
    } else if (isObj(nested)) {
      for (const [m, v] of Object.entries(nested)) push(m, v);
    }
  }

  // ---------- מיזוג בלי לדרוס ----------

  const SIG = {
    payments: (p) => `${p.aptId}|${p.month}|${p.amount}|${p.date}`,
    expenses: (e) => `${e.date}|${e.amount}|${e.description}|${e.vendor}`.toLowerCase(),
    vendors: (v) => v.name.toLowerCase(),
    quotes: (q) => `${q.title}|${q.vendor}|${q.amount}`.toLowerCase(),
    inspections: (i) => `${i.title}|${i.lastDate}`.toLowerCase(),
  };

  function mergeInto(state, ext) {
    const added = { apartments: 0, payments: 0, expenses: 0, vendors: 0, quotes: 0, inspections: 0, filled: 0 };

    // דירות: לפי מספר; ממלאים רק שדות ריקים, לא דורסים
    for (const a of ext.apartments) {
      const cur = state.apartments.find((x) => x.number === a.number);
      if (!cur) { state.apartments.push(a); added.apartments++; continue; }
      for (const f of ['owner', 'tenant', 'phone', 'email', 'notes']) {
        if (!cur[f] && a[f]) { cur[f] = a[f]; added.filled++; }
      }
      if ((cur.monthlyFee === null || cur.monthlyFee === undefined) && a.monthlyFee !== null && a.monthlyFee !== undefined) {
        cur.monthlyFee = a.monthlyFee; added.filled++;
      }
    }

    for (const kind of ['payments', 'expenses', 'vendors', 'quotes', 'inspections']) {
      const ids = new Set(state[kind].map((r) => r.id));
      const sigs = new Set(state[kind].map(SIG[kind]));
      for (const r of ext[kind]) {
        if (kind === 'payments' && r._needsFee) {
          const apt = state.apartments.find((x) => x.id === r.aptId);
          r.amount = (apt && apt.monthlyFee) || state.settings.monthlyFee || ext.settings.monthlyFee || 0;
        }
        delete r._needsFee;
        if (ids.has(r.id) || sigs.has(SIG[kind](r))) continue;
        state[kind].push(r);
        ids.add(r.id);
        sigs.add(SIG[kind](r));
        added[kind]++;
      }
    }

    // ספקים שמופיעים רק בשם בתוך הוצאות, הצעות או בדיקות נוספים לרשימת הספקים
    const known = new Set(state.vendors.map((v) => v.name.toLowerCase()));
    for (const name of [...ext.expenses, ...ext.quotes, ...ext.inspections].map((r) => r.vendor).filter(Boolean)) {
      if (known.has(name.toLowerCase())) continue;
      state.vendors.push({ id: uid('v'), name, category: '', phone: '', email: '', notes: '' });
      known.add(name.toLowerCase());
      added.vendors++;
    }

    // הגדרות: ממלאים רק מה שעדיין בברירת מחדל
    const d = emptyState().settings;
    for (const [k, v] of Object.entries(ext.settings)) {
      if (state.settings[k] === d[k] || state.settings[k] === undefined) state.settings[k] = v;
    }

    ensureApartments(state);
    return added;
  }

  const total = (a) => a.apartments + a.payments + a.expenses + a.vendors + a.quotes + a.inspections + a.filled;

  // ---------- snapshots ----------

  function snapshot(reason, payload) {
    try {
      const key = SNAPSHOT_PREFIX + new Date().toISOString() + ':' + reason;
      localStorage.setItem(key, typeof payload === 'string' ? payload : JSON.stringify(payload));
      const keys = listSnapshots().map((s) => s.key);
      // שומרים רק את צילומי המצב האחרונים של האפליקציה הזו עצמה
      while (keys.length > MAX_SNAPSHOTS) localStorage.removeItem(keys.shift());
    } catch (e) {
      console.warn('snapshot failed', e);
    }
  }

  function listSnapshots() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(SNAPSHOT_PREFIX)) {
        const rest = k.slice(SNAPSHOT_PREFIX.length);
        const cut = rest.lastIndexOf(':');
        out.push({ key: k, at: rest.slice(0, cut), reason: rest.slice(cut + 1) });
      }
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  // ---------- טעינה, שדרוג ו-Migration ----------

  function upgrade(state) {
    const base = emptyState();
    const s = Object.assign(base, state);
    s.settings = Object.assign(emptyState().settings, state.settings || {});
    s.meta = Object.assign({ migrated: {}, seeded: true }, state.meta || {});
    for (const k of ['apartments', 'payments', 'expenses', 'vendors', 'quotes', 'inspections']) {
      if (!Array.isArray(s[k])) s[k] = [];
    }
    // כאן ייכנסו שדרוגי סכימה עתידיים: if (s.schemaVersion < 3) {...}
    s.schemaVersion = SCHEMA_VERSION;
    ensureApartments(s);
    return s;
  }

  function scanLegacy() {
    const found = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key.startsWith(PREFIX)) continue;
      if (FOREIGN_KEYS.some((re) => re.test(key))) continue;
      const raw = localStorage.getItem(key);
      if (!raw || raw.length < 2) continue;
      let parsed;
      try { parsed = JSON.parse(raw); } catch { continue; }
      const nameMatches = VAAD_KEY_RE.test(key);
      const shapeMatches = isObj(parsed) && (pick(parsed, ['apartments', 'apts', 'dirot', 'דירות']) !== undefined ||
        (isObj(pick(parsed, ['data', 'state'])) && pick(pick(parsed, ['data', 'state']), ['apartments', 'apts', 'dirot', 'דירות']) !== undefined));
      if (!nameMatches && !shapeMatches) continue;
      found.push({ key, raw, parsed });
    }
    return found;
  }

  function load() {
    let state = null;
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { /* פרטיות / מצב גלישה מוגבל */ }
    if (raw) {
      try { state = upgrade(JSON.parse(raw)); } catch (e) {
        // קובץ פגום: שומרים עותק ולא מוחקים
        snapshot('corrupt', raw);
        state = null;
      }
    }
    const fresh = !state;
    if (!state) state = upgrade(emptyState());

    const report = { fresh, keys: [], added: null };
    const legacy = scanLegacy();
    for (const item of legacy) {
      const h = hash(item.raw);
      if (state.meta.migrated[item.key] === h) continue; // כבר מוזג בעבר וללא שינוי
      const ext = extract(item.parsed, item.key);
      const empty = ['apartments', 'payments', 'expenses', 'vendors', 'quotes', 'inspections'].every((k) => !ext[k].length);
      if (empty && !Object.keys(ext.settings).length) continue;
      if (!report.added) snapshot('before-migration', state);
      snapshot('legacy-' + item.key.replace(/[^\w-]/g, '_').slice(0, 40), item.raw);
      const added = mergeInto(state, ext);
      state.meta.migrated[item.key] = h;
      report.keys.push(item.key);
      report.added = report.added || { apartments: 0, payments: 0, expenses: 0, vendors: 0, quotes: 0, inspections: 0, filled: 0 };
      for (const k of Object.keys(added)) report.added[k] += added[k];
    }

    if (fresh && !report.keys.length) seed(state);
    else state.meta.seeded = true;
    ensureApartments(state);
    save(state);
    return { state, report };
  }

  function save(state) {
    state.meta.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      console.error('save failed', e);
      return false;
    }
  }

  // ---------- ייבוא / ייצוא ----------

  function exportJSON(state) {
    return JSON.stringify({ app: 'vaad-habayit', exportedAt: new Date().toISOString(), ...state }, null, 2);
  }

  // mode: 'merge' (ברירת מחדל, לא מוחק כלום) או 'replace' (מחליף, אחרי צילום מצב)
  function importJSON(state, text, mode) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw new Error('הקובץ אינו JSON תקין'); }
    const ext = extract(parsed, 'vaad-import');
    const count = ['apartments', 'payments', 'expenses', 'vendors', 'quotes', 'inspections'].reduce((n, k) => n + ext[k].length, 0);
    if (!count) throw new Error('לא נמצאו בקובץ דירות, תשלומים או הוצאות');
    snapshot(mode === 'replace' ? 'before-replace' : 'before-import', state);
    let target = state;
    if (mode === 'replace') {
      target = upgrade(emptyState());
      target.meta.seeded = true;
      target.meta.migrated = state.meta.migrated; // שלא ימוזגו שוב מפתחות ישנים
      target.apartments = [];
    }
    const added = mergeInto(target, ext);
    if (mode === 'replace') {
      // בהחלפה מלאה ההגדרות מגיעות מהקובץ
      Object.assign(target.settings, ext.settings);
    }
    save(target);
    return { state: target, added, total: total(added) };
  }

  function restoreSnapshot(key) {
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('צילום המצב לא נמצא');
    return raw;
  }

  window.Store = {
    APARTMENT_COUNT, STORAGE_KEY, SCHEMA_VERSION,
    load, save, exportJSON, importJSON, listSnapshots, restoreSnapshot,
    uid, num, toDate, toMonth, todayStr, pad,
    // לבדיקות
    _extract: extract, _mergeInto: mergeInto, _emptyState: emptyState, _upgrade: upgrade,
  };
})();
