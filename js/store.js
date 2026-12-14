/*
 * ועד הבית: שכבת הנתונים. טעינה, שמירה, Migration, תיקון, גיבוי ושחזור.
 *
 * ועד הבית היא אפליקציה עצמאית. היא קוראת וכותבת רק מפתחות שלה (vaad-habayit:*),
 * ובקריאת נתונים ישנים רק מפתחות שהשם שלהם שייך במפורש לוועד הבית.
 *
 * עיקרון מנחה: אף רשומה לא נמחקת ולא נדרסת באופן אוטומטי.
 * - נתונים ישנים רק מתמזגים פנימה; המפתחות הישנים נשארים במקומם.
 * - לפני כל Migration, תיקון וייבוא נשמר צילום מצב של מה שהיה.
 * - התיקון האוטומטי היחיד שמוחק הוא הסרת תשלום כפול זהה לגמרי
 *   (אותה דירה, אותו חודש, אותו סכום ואותו תאריך), וגם הוא נרשם ביומן.
 */
(function () {
  'use strict';

  const SCHEMA_VERSION = 3;
  const MAPPER_VERSION = 3;
  const PREFIX = 'vaad-habayit:';
  const STORAGE_KEY = PREFIX + 'data';
  const SNAPSHOT_PREFIX = PREFIX + 'snapshot:';
  const MAX_SNAPSHOTS = 10;
  const APARTMENT_COUNT = 16;
  const COLLECTIONS = ['apartments', 'payments', 'expenses', 'incomes', 'vendors', 'quotes', 'inspections', 'specials', 'specialPayments', 'receipts', 'tasks'];

  // אפליקציות אחרות שמתארחות באותו דומיין חולקות את אותו localStorage.
  // את המפתחות שלהן לא קוראים, לא מייבאים ולא משנים.
  const FOREIGN_KEYS = [/^expenses-v\d+$/i, /^habits_/i, /^aquarium/i, /^aq_/i, /^done_/i, /assistant|עוזר/i];
  // מפתח נחשב "של ועד הבית" רק אם השם שלו אומר זאת במפורש.
  const VAAD_KEY_RE = /vaad|va'ad|ועד[-_ ]?(ה)?בית|house[-_ ]?committee/i;

  const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  const HE_MONTHS_SHORT = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ', 'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
  // שם ברירת המחדל שהאפליקציה הישנה נתנה לדייר שלא הוזן ("דייר דירה 5"). לא שם אמיתי.
  const PLACEHOLDER_NAME = /^דייר\s+דירה\s+\d+$/;

  // ---------- עזרי נרמול ----------

  const uid = (p) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
  const pad = (n) => String(n).padStart(2, '0');

  function pick(o, names) {
    if (!isObj(o)) return undefined;
    for (const n of names) {
      if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n];
    }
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

  // חודש בעברית ("דצמבר", "דצמ") → 1..12
  function hebrewMonth(v) {
    const s = str(v);
    let i = HE_MONTHS.indexOf(s);
    if (i < 0) i = HE_MONTHS_SHORT.findIndex((x) => s.startsWith(x));
    return i >= 0 ? i + 1 : 0;
  }

  function toMonth(v, yearHint) {
    if (v === undefined || v === null || v === '') return '';
    // חודש מספרי (1..12) עם שנה נפרדת, כמו באפליקציה הישנה: { year: 2026, month: 12 }
    if ((typeof v === 'number' || /^\d{1,2}$/.test(str(v))) && yearHint) {
      const m = parseInt(v, 10);
      return m >= 1 && m <= 12 ? `${parseInt(yearHint, 10)}-${pad(m)}` : '';
    }
    const s = str(v);
    const hm = hebrewMonth(s);
    if (hm && yearHint) return `${parseInt(yearHint, 10)}-${pad(hm)}`;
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

  function aptNumberOf(v) {
    if (isObj(v)) v = pick(v, ['number', 'apt', 'id']);
    if (typeof v === 'number') return v > 0 && v < 1000 ? Math.floor(v) : 0;
    // "3", "apt_3", "דירה 3", "Apt 3", "t3" (מזהה הדייר באפליקציה הישנה). לא מזהים אקראיים.
    const m = str(v).match(/^(?:apt[_\s-]?|apartment\s*|דירה\s*|unit\s*|t)?(\d{1,3})$/i);
    const n = m ? parseInt(m[1], 10) : 0;
    return n > 0 ? n : 0;
  }

  const cleanName = (s) => (PLACEHOLDER_NAME.test(str(s)) ? '' : str(s));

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
        trackingStart: '',      // מאיזה חודש מחשבים חוב מצטבר
        receiptCounter: 0,
        autoReceipt: true,      // להפיק קבלה אוטומטית בכל סימון תשלום
        autoOpenReceipt: true,  // לפתוח קבלה מיד אחרי סימון תשלום
        committeeName: '',      // שם החותם על הקבלה, לא חובה
      },
      apartments: [],
      payments: [],
      expenses: [],
      incomes: [],
      vendors: [],
      quotes: [],
      inspections: [],
      specials: [],
      specialPayments: [],
      receipts: [],
      tasks: [],
      archive: {},
      meta: { createdAt: new Date().toISOString(), migrated: {}, mapperVersion: MAPPER_VERSION, seeded: false, repairLog: [], importLog: [] },
    };
  }

  function blankApartment(n) {
    return { id: 'apt_' + n, number: n, floor: Math.ceil(n / 4), owner: '', tenant: '', phone: '', email: '', monthlyFee: null, exempt: false, notes: '' };
  }

  function ensureApartments(state) {
    const have = new Set(state.apartments.map((a) => a.number));
    for (let i = 1; i <= APARTMENT_COUNT; i++) if (!have.has(i)) state.apartments.push(blankApartment(i));
    for (const a of state.apartments) {
      a.id = 'apt_' + a.number;
      if (a.exempt === undefined) a.exempt = false;
      if (a.floor === undefined) a.floor = Math.ceil(a.number / 4);
    }
    state.apartments.sort((a, b) => a.number - b.number);
  }

  function seed(state) {
    if (state.meta.seeded) return;
    state.meta.seeded = true;
    if (!state.quotes.some((q) => /זיפות|איטום/.test(q.title))) {
      state.quotes.push({ id: uid('q'), title: 'זיפות הגג', vendor: '', amount: 0, date: todayStr(), status: 'pending', validUntil: '', notes: 'להשוות לפחות 3 הצעות לפני ההחלטה' });
    }
    if (!state.inspections.some((x) => /מעלית/.test(x.title))) {
      state.inspections.push({ id: uid('i'), title: 'בדיקת בטיחות למעלית (בודק מוסמך)', lastDate: '', intervalMonths: 6, nextDate: '', vendor: '', notes: 'בדיקה תקופתית של בודק מוסמך, בדרך כלל אחת לחצי שנה' });
    }
  }

  // ---------- נרמול רשומות ----------

  function normApartment(o, fallbackNumber) {
    if (!isObj(o)) return null;
    let n = aptNumberOf(pick(o, ['number', 'apt', 'aptNumber', 'apartment', 'apartmentNumber', 'unit', 'dira', 'diraNumber', 'מספר', 'דירה']));
    if (!n) n = aptNumberOf(pick(o, ['id']));
    if (!n && fallbackNumber) n = fallbackNumber;
    if (!n || n < 1) return null;
    const name = cleanName(pick(o, ['name', 'ownerName', 'resident', 'family', 'שם']));
    const renter = /renter|tenant|שוכר/i.test(str(pick(o, ['ownership', 'status', 'type', 'סטטוס'])));
    const owner = cleanName(pick(o, ['owner', 'בעלים'])) || (renter ? '' : name);
    const tenant = cleanName(pick(o, ['tenant', 'renter', 'שוכר'])) || (renter ? name : '');
    const feeRaw = pick(o, ['monthlyFee', 'fee', 'monthly', 'dmei', 'דמי ועד', 'ועד חודשי']);
    const exemptRaw = pick(o, ['exempt', 'פטור']);
    const fee = feeRaw === undefined ? null : num(feeRaw);
    return {
      id: 'apt_' + n,
      number: n,
      floor: num(pick(o, ['floor', 'קומה'])) || Math.ceil(n / 4),
      owner, tenant,
      phone: str(pick(o, ['phone', 'tel', 'mobile', 'טלפון'])),
      email: str(pick(o, ['email', 'mail', 'אימייל'])),
      // סכום 0 באפליקציה הישנה פירושו דירה פטורה, לא "חייבת 0"
      monthlyFee: fee === 0 ? null : fee,
      exempt: exemptRaw !== undefined ? !!exemptRaw : fee === 0,
      notes: str(pick(o, ['notes', 'note', 'comments', 'הערות'])),
      _since: toDate(pick(o, ['leaseStart', 'since', 'תאריך תחילת מגורים'])),
    };
  }

  function normPayment(o, ctx) {
    if (!isObj(o)) return null;
    let apt = aptNumberOf(pick(o, ['aptId', 'apt', 'apartment', 'apartmentId', 'apartmentNumber', 'aptNumber', 'unit', 'dira', 'דירה']));
    const tid = pick(o, ['tenantId', 'tenant_id']);
    if (!apt && tid !== undefined) apt = (ctx && ctx.tenantApt && ctx.tenantApt[tid]) || aptNumberOf(tid);
    const date = toDate(pick(o, ['date', 'paidDate', 'paidAt', 'paymentDate', 'createdAt', 'תאריך', 'תאריך תשלום']));
    const year = pick(o, ['year', 'שנה']);
    const month = toMonth(pick(o, ['month', 'forMonth', 'period', 'monthKey', 'חודש']), year) || (date ? date.slice(0, 7) : '');
    if (!apt || !month) return null;
    return {
      id: str(pick(o, ['id'])) || uid('p'),
      aptId: 'apt_' + apt,
      month,
      amount: num(pick(o, ['amount', 'sum', 'paid', 'value', 'סכום'])),
      date: date || month + '-01',
      method: str(pick(o, ['method', 'paymentMethod', 'אמצעי'])),
      note: str(pick(o, ['note', 'notes', 'comment', 'הערה'])),
      group: str(pick(o, ['group'])) || undefined,
    };
  }

  function normExpense(o) {
    if (!isObj(o)) return null;
    const amount = num(pick(o, ['amount', 'sum', 'cost', 'total', 'price', 'סכום']));
    const date = toDate(pick(o, ['date', 'paidAt', 'createdAt', 'month', 'תאריך']));
    const description = str(pick(o, ['description', 'desc', 'title', 'name', 'details', 'item', 'note', 'תיאור']));
    if (!amount && !description) return null;
    return {
      id: str(pick(o, ['id'])) || uid('e'),
      date: date || todayStr(),
      amount,
      category: str(pick(o, ['category', 'cat', 'קטגוריה'])) || 'כללי',
      vendor: str(pick(o, ['vendor', 'vendorName', 'supplier', 'payee', 'ספק'])),
      description: description || str(pick(o, ['category', 'קטגוריה'])),
      notes: str(pick(o, ['notes', 'הערות'])),
      fund: str(pick(o, ['fund'])) || 'monthly',
    };
  }

  function normIncome(o) {
    if (!isObj(o)) return null;
    const amount = num(pick(o, ['amount', 'sum', 'סכום']));
    if (!amount) return null;
    return {
      id: str(pick(o, ['id'])) || uid('in'),
      date: toDate(pick(o, ['date', 'תאריך'])) || todayStr(),
      amount,
      category: str(pick(o, ['category', 'קטגוריה'])) || 'אחר',
      description: str(pick(o, ['description', 'note', 'notes', 'תיאור'])),
    };
  }

  function normVendor(o) {
    if (typeof o === 'string') o = { name: o };
    if (!isObj(o)) return null;
    const name = str(pick(o, ['name', 'vendor', 'company', 'title', 'שם']));
    if (!name) return null;
    return {
      id: str(pick(o, ['id'])) || uid('v'), name,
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
    return {
      id: str(pick(o, ['id'])) || uid('q'), title,
      vendor: str(pick(o, ['vendor', 'vendorName', 'supplier', 'ספק'])),
      amount: num(pick(o, ['amount', 'price', 'sum', 'total', 'סכום', 'מחיר'])),
      date: toDate(pick(o, ['date', 'receivedAt', 'createdAt', 'תאריך'])) || todayStr(),
      status: QUOTE_STATUS[str(pick(o, ['status', 'state', 'סטטוס'])).toLowerCase()] || 'pending',
      validUntil: toDate(pick(o, ['validUntil', 'expires', 'deadline', 'בתוקף עד'])),
      notes: str(pick(o, ['notes', 'note', 'הערות'])),
    };
  }

  function normInspection(o) {
    if (!isObj(o)) return null;
    const title = str(pick(o, ['title', 'name', 'type', 'description', 'נושא']));
    if (!title) return null;
    return {
      id: str(pick(o, ['id'])) || uid('i'), title,
      lastDate: toDate(pick(o, ['lastDate', 'last', 'lastInspection', 'date', 'doneAt', 'תאריך אחרון'])),
      intervalMonths: Math.max(0, Math.round(num(pick(o, ['intervalMonths', 'interval', 'everyMonths', 'תדירות'])))) || 6,
      nextDate: toDate(pick(o, ['nextDate', 'next', 'due', 'dueDate', 'תאריך הבא'])),
      vendor: str(pick(o, ['vendor', 'inspector', 'company', 'ספק', 'בודק'])),
      notes: str(pick(o, ['notes', 'note', 'הערות'])),
    };
  }

  function normSpecial(o) {
    if (!isObj(o)) return null;
    const title = str(pick(o, ['title', 'name', 'purpose', 'description']));
    if (!title) return null;
    return {
      id: str(pick(o, ['id'])) || uid('s'), title,
      purpose: str(pick(o, ['purpose', 'notes', 'description'])),
      amountPerApt: num(pick(o, ['amountPerApt', 'amount', 'perApt'])),
      overrides: isObj(o.overrides) ? o.overrides : {},
      excluded: Array.isArray(o.excluded) ? o.excluded.map(Number) : [],
      dueDate: toDate(pick(o, ['dueDate', 'due'])),
      createdAt: toDate(pick(o, ['createdAt', 'date'])) || todayStr(),
      status: str(pick(o, ['status'])) === 'closed' ? 'closed' : 'open',
    };
  }

  function normSpecialPayment(o) {
    if (!isObj(o)) return null;
    const apt = aptNumberOf(pick(o, ['aptId', 'apt', 'apartment']));
    const sid = str(pick(o, ['specialId']));
    if (!apt || !sid) return null;
    return {
      id: str(pick(o, ['id'])) || uid('sp'), specialId: sid, aptId: 'apt_' + apt,
      amount: num(pick(o, ['amount'])), date: toDate(pick(o, ['date'])) || todayStr(),
      method: str(pick(o, ['method'])), note: str(pick(o, ['note'])),
    };
  }

  function normReceipt(o) {
    if (!isObj(o) || !pick(o, ['no'])) return null;
    return Object.assign({ id: uid('r'), status: 'valid' }, o);
  }

  const TASK_STATUS = { todo: 'todo', doing: 'doing', done: 'done', 'לביצוע': 'todo', 'בתהליך': 'doing', 'הושלם': 'done' };
  function normTask(o) {
    if (typeof o === 'string') o = { title: o };
    if (!isObj(o)) return null;
    const title = str(pick(o, ['title', 'text', 'name', 'משימה', 'מטלה']));
    if (!title) return null;
    return {
      id: str(pick(o, ['id'])) || uid('t'), title,
      due: toDate(pick(o, ['due', 'dueDate', 'date'])),
      status: TASK_STATUS[str(pick(o, ['status'])).toLowerCase()] || (o.done ? 'done' : 'todo'),
      notes: str(pick(o, ['notes', 'note'])),
    };
  }

  // מזהי התשלומים שקבלה מכסה (קבלה אחת יכולה לכסות טווח חודשים)
  const receiptPaymentIds = (r) => (Array.isArray(r.paymentIds) && r.paymentIds.length ? r.paymentIds : [r.paymentId]).filter(Boolean);

  // ---------- זיהוי מבנה ----------

  function emptyExt() {
    return {
      format: 'unknown',
      apartments: [], payments: [], expenses: [], incomes: [], vendors: [], quotes: [], inspections: [],
      specials: [], specialPayments: [], receipts: [], tasks: [], archive: {}, settings: {},
      // גבייה חריגה מהאפליקציה הישנה: לפי שם הגבייה ולא לפי מזהה
      legacySpecialPayments: [],
    };
  }

  const isOldFormat = (raw) => isObj(raw) && Array.isArray(raw.tenants) && raw.tenants.some((t) => isObj(t) && t.apt !== undefined);

  // ממפה מצב מלא (של האפליקציה הישנה, של גרסה קודמת, או קובץ גיבוי) לאוספים מנורמלים.
  function extract(raw, keyHint) {
    const out = emptyExt();
    if (raw === null || raw === undefined) return out;

    if (isObj(raw) && !looksLikeState(raw)) {
      const inner = pick(raw, ['data', 'state', 'db', 'store', 'vaad']);
      if (isObj(inner) && looksLikeState(inner)) raw = inner;
    }

    if (Array.isArray(raw)) {
      const k = str(keyHint).toLowerCase();
      const route =
        /apartment|dirot|דירות|tenant|dayar|דייר/.test(k) ? 'apartments' :
        /payment|tashlum|תשלומ/.test(k) ? 'payments' :
        /expense|hotza|הוצא/.test(k) ? 'expenses' :
        /vendor|supplier|sapak|ספק/.test(k) ? 'vendors' :
        /quote|offer|bid|הצע/.test(k) ? 'quotes' :
        /inspect|elevator|maalit|מעלית|בדיק/.test(k) ? 'inspections' : '';
      if (route) collect(out, route, raw, {});
      out.format = 'array';
      return out;
    }
    if (!isObj(raw)) return out;

    if (isOldFormat(raw)) {
      extractOld(raw, out);
      return out;
    }

    out.format = raw.app === 'vaad-habayit' || raw.schemaVersion ? 'vaad-habayit' : 'generic';
    const ctx = {};
    collect(out, 'apartments', pick(raw, ['apartments', 'apts', 'units', 'dirot', 'flats', 'residents', 'דירות']), ctx);
    collect(out, 'payments', pick(raw, ['payments', 'collections', 'receipts_in', 'תשלומים']), ctx);
    collect(out, 'expenses', pick(raw, ['expenses', 'costs', 'outgoings', 'spending', 'הוצאות']), ctx);
    collect(out, 'incomes', pick(raw, ['incomes', 'otherIncome']), ctx);
    collect(out, 'vendors', pick(raw, ['vendors', 'suppliers', 'contractors', 'ספקים']), ctx);
    collect(out, 'quotes', pick(raw, ['quotes', 'offers', 'bids', 'proposals', 'הצעות']), ctx);
    collect(out, 'inspections', pick(raw, ['inspections', 'maintenance', 'checks', 'safety', 'elevator', 'בדיקות']), ctx);
    collect(out, 'specials', raw.specials, ctx);
    collect(out, 'specialPayments', raw.specialPayments, ctx);
    collect(out, 'receipts', raw.receipts, ctx);
    collect(out, 'tasks', pick(raw, ['tasks', 'todos', 'מטלות']), ctx);
    if (Array.isArray(raw.transactions)) extractTransactions(raw.transactions, out);
    if (isObj(raw.archive)) out.archive = raw.archive;
    readSettings(raw, out);
    return out;
  }

  // המבנה של אפליקציית ועד הבית הקודמת: tenants / payments(tenantId, year, month) / transactions / tasks / minutes
  function extractOld(raw, out) {
    out.format = 'old-vaad-app';
    const tenantApt = {};
    for (const t of raw.tenants) {
      const a = normApartment(t);
      if (!a) continue;
      if (t.id !== undefined) tenantApt[t.id] = a.number;
      out.apartments.push(a);
    }
    const ctx = { tenantApt };
    for (const p of raw.payments || []) {
      const rec = normPayment(p, ctx);
      if (rec) out.payments.push(rec);
    }
    if (Array.isArray(raw.transactions)) extractTransactions(raw.transactions, out);
    for (const t of raw.tasks || []) {
      const rec = normTask(t);
      if (rec) out.tasks.push(rec);
    }
    for (const k of ['minutes', 'receiptFiles']) {
      if (Array.isArray(raw[k]) && raw[k].length) out.archive[k] = raw[k];
    }
    const s = raw.settings || {};
    if (s.receiptCounter) out.settings.receiptCounter = num(s.receiptCounter);
    // האפליקציה הישנה חישבה חובות מינואר 2026
    if (out.payments.length) out.settings.trackingStart = out.payments.map((p) => p.month).sort()[0];
  }

  // transactions של האפליקציה הישנה: הוצאות, הכנסות אחרות וגבייה חריגה
  function extractTransactions(list, out) {
    for (const t of list) {
      if (!isObj(t)) continue;
      const type = str(pick(t, ['type', 'סוג']));
      if (/expense|הוצאה/.test(type)) {
        const e = normExpense(t);
        if (e) out.expenses.push(e);
      } else if (/חריג/.test(str(t.category))) {
        // "זיפות הגג (ישראל ישראלי, דירה 5)"
        const note = str(t.note || t.description);
        const m = note.match(/^(.*)\(([^()]*),\s*דירה\s*(\d+)\)\s*$/);
        const title = m ? m[1].trim() : (note || 'גבייה חריגה');
        const apt = m ? parseInt(m[3], 10) : 0;
        if (apt) out.legacySpecialPayments.push({ id: str(t.id) || uid('sp'), title, aptId: 'apt_' + apt, amount: num(t.amount), date: toDate(t.date) || todayStr(), method: '', note: '' });
        else { const i = normIncome(t); if (i) out.incomes.push(i); }
      } else {
        const i = normIncome(t);
        if (i) out.incomes.push(i);
      }
    }
  }

  function readSettings(raw, out) {
    const s = pick(raw, ['settings', 'config', 'building']);
    if (isObj(s)) {
      const name = str(pick(s, ['buildingName', 'name', 'title']));
      const address = str(pick(s, ['address', 'city']));
      const fee = pick(s, ['monthlyFee', 'fee', 'defaultFee']);
      const ob = pick(s, ['openingBalance', 'initialBalance', 'startBalance']);
      if (name) out.settings.buildingName = name;
      if (address) out.settings.address = address;
      if (fee !== undefined) out.settings.monthlyFee = num(fee);
      if (ob !== undefined) out.settings.openingBalance = num(ob);
      const obd = toDate(pick(s, ['openingBalanceDate']));
      if (obd) out.settings.openingBalanceDate = obd;
      const dd = num(pick(s, ['dueDay']));
      if (dd) out.settings.dueDay = dd;
      const ts = toMonth(pick(s, ['trackingStart']));
      if (ts) out.settings.trackingStart = ts;
      const rc = num(pick(s, ['receiptCounter']));
      if (rc) out.settings.receiptCounter = rc;
      if (s.autoOpenReceipt !== undefined) out.settings.autoOpenReceipt = !!s.autoOpenReceipt;
      if (s.committeeName) out.settings.committeeName = str(s.committeeName);
    }
    const topFee = pick(raw, ['monthlyFee', 'fee']);
    if (topFee !== undefined && out.settings.monthlyFee === undefined) out.settings.monthlyFee = num(topFee);
  }

  function looksLikeState(o) {
    return isObj(o) && ['apartments', 'apts', 'dirot', 'units', 'tenants', 'payments', 'expenses', 'transactions', 'vendors', 'suppliers', 'quotes', 'inspections', 'specials', 'דירות', 'תשלומים', 'הוצאות']
      .some((k) => o[k] !== undefined);
  }

  const NORM = { payments: normPayment, expenses: normExpense, incomes: normIncome, vendors: normVendor, quotes: normQuote, inspections: normInspection, specials: normSpecial, specialPayments: normSpecialPayment, receipts: normReceipt, tasks: normTask };

  function collect(out, kind, value, ctx) {
    if (value === undefined || value === null) return;
    const entries = Array.isArray(value) ? value.map((v, i) => [String(i + 1), v]) : isObj(value) ? Object.entries(value) : [];
    for (const [key, item] of entries) {
      if (kind === 'apartments') {
        const a = normApartment(isObj(item) ? item : { owner: item }, aptNumberOf(key));
        if (!a) continue;
        if (isObj(item) && item.id !== undefined) (ctx.tenantApt = ctx.tenantApt || {})[item.id] = a.number;
        out.apartments.push(a);
        const nested = isObj(item) ? pick(item, ['payments', 'paid', 'paidMonths', 'history', 'תשלומים']) : undefined;
        if (nested) collectNestedPayments(out, a, nested);
      } else {
        const rec = NORM[kind](item, ctx);
        if (rec) out[kind].push(rec);
      }
    }
  }

  function collectNestedPayments(out, apt, nested) {
    const push = (month, val) => {
      const m = toMonth(month);
      if (!m || val === false || val === null || val === 0 || val === '') return;
      const o = isObj(val) ? val : {};
      out.payments.push({
        id: str(o.id) || uid('p'), aptId: apt.id, month: m,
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

  // ---------- קובצי CSV של האפליקציה הישנה ----------

  function parseCSV(text) {
    const rows = [];
    let row = [], cell = '', q = false;
    text = String(text).replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => str(c) !== ''));
  }

  // מזהה את שלושת קובצי הייצוא של האפליקציה הישנה לפי הכותרות שלהם
  function extractCSV(text, fileName) {
    const out = emptyExt();
    const rows = parseCSV(text);
    if (!rows.length) return out;
    const h = rows[0].map(str);
    const col = (name) => h.indexOf(name);
    const body = rows.slice(1);
    if (col('דירה') >= 0 && col('שם') >= 0 && col('ועד חודשי') >= 0) {
      out.format = 'old-csv-tenants';
      for (const r of body) {
        const a = normApartment({ apt: r[col('דירה')], floor: r[col('קומה')], name: r[col('שם')], phone: r[col('טלפון')], email: r[col('אימייל')], ownership: r[col('סטטוס')] === 'שוכר' ? 'renter' : 'owner', monthlyFee: r[col('ועד חודשי')], leaseStart: r[col('תאריך תחילת מגורים')] });
        if (a) out.apartments.push(a);
      }
    } else if (col('דירה') >= 0 && col('שנה') >= 0 && col('חודש') >= 0 && col('סכום') >= 0) {
      out.format = 'old-csv-payments';
      for (const r of body) {
        const p = normPayment({ apt: r[col('דירה')], year: r[col('שנה')], month: r[col('חודש')], amount: r[col('סכום')], paidDate: r[col('תאריך תשלום')] });
        if (p) out.payments.push(p);
        const name = cleanName(r[col('דייר')]);
        if (p && name && name !== '—') out.apartments.push(Object.assign(blankApartment(aptNumberOf(p.aptId)), { owner: name, monthlyFee: undefined }));
      }
      if (out.payments.length) out.settings.trackingStart = out.payments.map((p) => p.month).sort()[0];
    } else if (col('תאריך') >= 0 && col('סוג') >= 0 && col('סכום') >= 0) {
      out.format = 'old-csv-finance';
      extractTransactions(body.map((r) => ({ date: r[col('תאריך')], type: r[col('סוג')] === 'הוצאה' ? 'expense' : 'income', category: r[col('קטגוריה')], note: r[col('תיאור')], amount: r[col('סכום')] })), out);
    } else {
      throw new Error(`הקובץ ${fileName || ''} לא מוכר. אפשר לייבא את קובצי ה-CSV של האפליקציה הישנה: דיירים, היסטוריית תשלומים, הכנסות והוצאות.`);
    }
    return out;
  }

  // ---------- מיזוג בלי לדרוס ----------

  const SIG = {
    payments: (p) => `${p.aptId}|${p.month}|${p.amount}|${p.date}`,
    expenses: (e) => `${e.date}|${e.amount}|${e.description}|${e.vendor}`.toLowerCase(),
    incomes: (i) => `${i.date}|${i.amount}|${i.description}`.toLowerCase(),
    vendors: (v) => v.name.toLowerCase(),
    quotes: (q) => `${q.title}|${q.vendor}|${q.amount}`.toLowerCase(),
    inspections: (i) => `${i.title}|${i.lastDate}`.toLowerCase(),
    specials: (s) => s.title.trim().toLowerCase(),
    specialPayments: (p) => `${p.specialId}|${p.aptId}|${p.amount}|${p.date}`,
    receipts: (r) => String(r.no),
    tasks: (t) => `${t.title}|${t.due}`.toLowerCase(),
  };

  function emptyCounts() {
    return COLLECTIONS.reduce((o, k) => { o[k] = 0; return o; }, { filled: 0 });
  }

  function mergeInto(state, ext) {
    const added = emptyCounts();

    // דירות: לפי מספר; ממלאים רק שדות ריקים
    for (const a of ext.apartments) {
      const cur = state.apartments.find((x) => x.number === a.number);
      delete a._since;
      if (!cur) { state.apartments.push(a); added.apartments++; continue; }
      for (const f of ['owner', 'tenant', 'phone', 'email', 'notes']) {
        if (!cur[f] && a[f]) { cur[f] = a[f]; added.filled++; }
      }
      if ((cur.monthlyFee === null || cur.monthlyFee === undefined) && a.monthlyFee !== null && a.monthlyFee !== undefined) { cur.monthlyFee = a.monthlyFee; added.filled++; }
      if (!cur.exempt && a.exempt && !state.payments.some((p) => p.aptId === cur.id && num(p.amount) > 0)) { cur.exempt = true; added.filled++; }
    }

    // גבייה חריגה מהאפליקציה הישנה: יוצרים גבייה לפי שם, ומשייכים אליה את התשלומים
    for (const lp of ext.legacySpecialPayments) {
      let sp = state.specials.find((s) => s.title.trim() === lp.title.trim()) || ext.specials.find((s) => s.title.trim() === lp.title.trim());
      if (!sp) {
        const same = ext.legacySpecialPayments.filter((x) => x.title === lp.title).map((x) => x.amount);
        const common = same.sort((a, b) => same.filter((v) => v === b).length - same.filter((v) => v === a).length)[0] || 0;
        sp = { id: uid('s'), title: lp.title, purpose: 'יובא מהאפליקציה הקודמת', amountPerApt: common, overrides: {}, excluded: [], dueDate: '', createdAt: lp.date, status: 'open' };
        ext.specials.push(sp);
      }
      ext.specialPayments.push({ id: lp.id, specialId: sp.id, aptId: lp.aptId, amount: lp.amount, date: lp.date, method: '', note: '' });
    }
    ext.legacySpecialPayments = [];

    // גבייה חריגה עם אותו שם שכבר קיימת: ממפים את המזהה הקיים
    const specialIdMap = {};
    for (const s of ext.specials) {
      const cur = state.specials.find((x) => SIG.specials(x) === SIG.specials(s));
      if (cur) specialIdMap[s.id] = cur.id;
    }
    for (const p of ext.specialPayments) if (specialIdMap[p.specialId]) p.specialId = specialIdMap[p.specialId];

    for (const kind of COLLECTIONS.filter((k) => k !== 'apartments')) {
      if (!Array.isArray(state[kind])) state[kind] = [];
      const ids = new Set(state[kind].map((r) => r.id));
      const sigs = new Set(state[kind].map(SIG[kind]));
      for (const r of ext[kind]) {
        if (kind === 'payments' && r._needsFee) {
          const apt = state.apartments.find((x) => x.id === r.aptId);
          r.amount = (apt && apt.monthlyFee) || state.settings.monthlyFee || ext.settings.monthlyFee || 0;
        }
        delete r._needsFee;
        if (r.group === undefined) delete r.group;
        if (ids.has(r.id) || sigs.has(SIG[kind](r))) continue;
        state[kind].push(r);
        ids.add(r.id); sigs.add(SIG[kind](r));
        added[kind]++;
      }
    }

    // ארכיון: נתונים שאין להם מסך באפליקציה (משימות, פרוטוקולים) נשמרים כמו שהם
    state.archive = state.archive || {};
    for (const [k, list] of Object.entries(ext.archive || {})) {
      const cur = state.archive[k] || [];
      const seen = new Set(cur.map((x) => JSON.stringify(x)));
      for (const x of list) if (!seen.has(JSON.stringify(x))) { cur.push(x); seen.add(JSON.stringify(x)); }
      state.archive[k] = cur;
    }

    // ספקים שמופיעים רק בשם נוספים לרשימת הספקים
    const known = new Set(state.vendors.map((v) => v.name.toLowerCase()));
    for (const name of [...ext.expenses, ...ext.quotes, ...ext.inspections].map((r) => r.vendor).filter(Boolean)) {
      if (known.has(name.toLowerCase())) continue;
      state.vendors.push({ id: uid('v'), name, category: '', phone: '', email: '', notes: '' });
      known.add(name.toLowerCase());
      added.vendors++;
    }

    // הגדרות: ממלאים רק מה שעדיין בברירת מחדל; מונה הקבלות רק עולה
    const d = emptyState().settings;
    for (const [k, v] of Object.entries(ext.settings)) {
      if (k === 'receiptCounter') { state.settings.receiptCounter = Math.max(num(state.settings.receiptCounter), num(v)); continue; }
      if (state.settings[k] === d[k] || state.settings[k] === undefined) state.settings[k] = v;
    }

    ensureApartments(state);
    return added;
  }

  const total = (a) => Object.values(a).reduce((s, n) => s + n, 0);

  // ---------- תיקון נתונים ----------

  // מתקן טעויות של מיזוגים קודמים. מחזיר רשימת שינויים לדוח.
  function repair(state) {
    const changes = [];

    // 1. תשלום כפול זהה לגמרי (אותה דירה, חודש, סכום ותאריך)
    const seen = new Map();
    const keep = [];
    for (const p of state.payments) {
      const k = SIG.payments(p);
      if (seen.has(k)) { changes.push(`הוסר תשלום כפול: דירה ${aptNumberOf(p.aptId)}, ${p.month}, ${p.amount} ₪`); continue; }
      seen.set(k, p); keep.push(p);
    }
    state.payments = keep;

    // 2. תשלום מיובא עם תאריך "מלאכותי" (ה-1 בחודש) שיש לו כפיל אמיתי עם תאריך: נשאר רק האמיתי
    const byKey = {};
    for (const p of state.payments) (byKey[`${p.aptId}|${p.month}|${p.amount}`] = byKey[`${p.aptId}|${p.month}|${p.amount}`] || []).push(p);
    const drop = new Set();
    for (const list of Object.values(byKey)) {
      if (list.length < 2) continue;
      const real = list.filter((p) => !p.date.endsWith('-01') || p.date.slice(0, 7) !== p.month);
      const synthetic = list.filter((p) => p.date === p.month + '-01' && !p.method && !p.note && !p.group && !state.receipts.some((r) => receiptPaymentIds(r).includes(p.id)));
      if (real.length && synthetic.length) {
        for (const p of synthetic) { drop.add(p.id); changes.push(`הוסר תשלום כפול ממיזוג קודם: דירה ${aptNumberOf(p.aptId)}, ${p.month}`); }
      }
    }
    if (drop.size) state.payments = state.payments.filter((p) => !drop.has(p.id));

    // 3. שמות ברירת מחדל ("דייר דירה 5") אינם שמות אמיתיים
    for (const a of state.apartments) {
      for (const f of ['owner', 'tenant']) {
        if (PLACEHOLDER_NAME.test(str(a[f]))) { a[f] = ''; changes.push(`דירה ${a.number}: הוסר שם ברירת מחדל`); }
      }
    }

    // 4. קבלה של תשלום שכבר לא קיים מסומנת כמבוטלת (לא נמחקת)
    const pIds = new Set(state.payments.map((p) => p.id));
    const spIds = new Set(state.specialPayments.map((p) => p.id));
    for (const r of state.receipts) {
      const ids = r.kind === 'special' ? spIds : pIds;
      const alive = receiptPaymentIds(r).some((id) => ids.has(id));
      if (r.status !== 'cancelled' && !alive) { r.status = 'cancelled'; changes.push(`קבלה ${r.no} סומנה כמבוטלת (התשלום שלה נמחק)`); }
    }

    // 5. הוצאות בלי קופה שייכות לקופה החודשית
    for (const e of state.expenses) if (!e.fund) e.fund = 'monthly';

    return changes;
  }

  // ---------- snapshots ----------

  function snapshot(reason, payload) {
    try {
      const key = SNAPSHOT_PREFIX + new Date().toISOString() + ':' + reason;
      localStorage.setItem(key, typeof payload === 'string' ? payload : JSON.stringify(payload));
      const keys = listSnapshots().map((s) => s.key);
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
        out.push({ key: k, at: rest.slice(0, cut), reason: rest.slice(cut + 1), size: (localStorage.getItem(k) || '').length });
      }
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  // ---------- טעינה, שדרוג ו-Migration ----------

  function upgrade(state) {
    const s = Object.assign(emptyState(), state);
    s.settings = Object.assign(emptyState().settings, state.settings || {});
    s.meta = Object.assign({ migrated: {}, seeded: true, repairLog: [], importLog: [] }, state.meta || {});
    if (!Array.isArray(s.meta.repairLog)) s.meta.repairLog = [];
    if (!Array.isArray(s.meta.importLog)) s.meta.importLog = [];
    for (const k of COLLECTIONS) if (!Array.isArray(s[k])) s[k] = [];
    if (!isObj(s.archive)) s.archive = {};
    // מטלות מהאפליקציה הקודמת שנשמרו בארכיון בגרסה קודמת עוברות למסך המטלות
    if (Array.isArray(s.archive.tasks) && s.archive.tasks.length) {
      const sigs = new Set(s.tasks.map(SIG.tasks));
      for (const t of s.archive.tasks) { const rec = normTask(t); if (rec && !sigs.has(SIG.tasks(rec))) { s.tasks.push(rec); sigs.add(SIG.tasks(rec)); } }
      delete s.archive.tasks;
    }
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
      if (!VAAD_KEY_RE.test(key)) continue;
      const raw = localStorage.getItem(key);
      if (!raw || raw.length < 2) continue;
      let parsed;
      try { parsed = JSON.parse(raw); } catch { found.push({ key, raw, parsed: null, error: 'לא JSON' }); continue; }
      found.push({ key, raw, parsed });
    }
    return found;
  }

  function log(state, list, text) {
    state.meta[list].push({ at: new Date().toISOString(), text });
    if (state.meta[list].length > 200) state.meta[list].splice(0, state.meta[list].length - 200);
  }

  function describeAdded(a) {
    const parts = [];
    const L = { apartments: 'דירות', filled: 'פרטי דירות', payments: 'תשלומים', expenses: 'הוצאות', incomes: 'הכנסות', vendors: 'ספקים', quotes: 'הצעות', inspections: 'בדיקות', specials: 'גביות חריגות', specialPayments: 'תשלומי גבייה חריגה', receipts: 'קבלות', tasks: 'מטלות' };
    for (const k of Object.keys(L)) if (a[k]) parts.push(`${a[k]} ${L[k]}`);
    return parts.join(', ') || 'לא נוסף דבר (הכול כבר קיים)';
  }

  function load() {
    let state = null;
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { /* מצב גלישה מוגבל */ }
    if (raw) {
      try { state = upgrade(JSON.parse(raw)); } catch (e) { snapshot('corrupt', raw); state = null; }
    }
    const fresh = !state;
    if (!state) state = upgrade(emptyState());

    const report = { fresh, keys: [], added: null, repairs: [] };
    // גרסת מיפוי חדשה: מריצים שוב את המיפוי על המקורות הישנים, כדי להשלים מה שהגרסה הקודמת פספסה
    const remap = (state.meta.mapperVersion || 0) < MAPPER_VERSION;
    let snapped = false;

    for (const item of scanLegacy()) {
      if (!item.parsed) continue;
      const h = hash(item.raw);
      if (!remap && state.meta.migrated[item.key] === h) continue;
      const ext = extract(item.parsed, item.key);
      if (!snapped) { snapshot(remap ? 'before-remap' : 'before-migration', state); snapped = true; }
      snapshot('legacy-' + item.key.replace(/[^\w-]/g, '_').slice(0, 40), item.raw);
      const added = mergeInto(state, ext);
      state.meta.migrated[item.key] = h;
      log(state, 'importLog', `מקור ${item.key} (${FORMAT_LABEL[ext.format] || ext.format}): ${describeAdded(added)}`);
      report.keys.push(item.key);
      report.added = report.added || emptyCounts();
      for (const k of Object.keys(added)) report.added[k] += added[k];
    }
    state.meta.mapperVersion = MAPPER_VERSION;

    if (fresh && !report.keys.length) seed(state);
    else state.meta.seeded = true;

    const before = JSON.stringify(state);
    const changes = repair(state);
    if (changes.length) {
      if (!snapped) snapshot('before-repair', before);
      changes.forEach((c) => log(state, 'repairLog', c));
      report.repairs = changes;
    }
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

  const FORMAT_LABEL = {
    'old-vaad-app': 'האפליקציה הקודמת של ועד הבית',
    'old-csv-tenants': 'CSV דיירים מהאפליקציה הקודמת',
    'old-csv-payments': 'CSV היסטוריית תשלומים מהאפליקציה הקודמת',
    'old-csv-finance': 'CSV הכנסות והוצאות מהאפליקציה הקודמת',
    'vaad-habayit': 'גיבוי של האפליקציה הזו',
    generic: 'קובץ JSON כללי',
    array: 'רשימה',
  };

  // mode: 'merge' (לא מוחק כלום) או 'replace' (מחליף, אחרי צילום מצב)
  function applyImport(state, ext, mode, label) {
    const count = COLLECTIONS.reduce((n, k) => n + ext[k].length, 0) + ext.legacySpecialPayments.length;
    if (!count) throw new Error('לא נמצאו בקובץ דירות, תשלומים או הוצאות');
    snapshot(mode === 'replace' ? 'before-replace' : 'before-import', state);
    let target = state;
    if (mode === 'replace') {
      target = upgrade(emptyState());
      target.meta.seeded = true;
      target.meta.migrated = state.meta.migrated;
      target.meta.importLog = state.meta.importLog;
      target.meta.repairLog = state.meta.repairLog;
      target.apartments = [];
    }
    const added = mergeInto(target, ext);
    if (mode === 'replace') Object.assign(target.settings, ext.settings);
    const changes = repair(target);
    changes.forEach((c) => log(target, 'repairLog', c));
    log(target, 'importLog', `${label} (${FORMAT_LABEL[ext.format] || ext.format}, ${mode === 'replace' ? 'החלפה' : 'מיזוג'}): ${describeAdded(added)}`);
    save(target);
    return { state: target, added, total: total(added), format: ext.format, repairs: changes };
  }

  function importJSON(state, text, mode, label) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw new Error('הקובץ אינו JSON תקין'); }
    return applyImport(state, extract(parsed, 'vaad-import'), mode, label || 'ייבוא קובץ');
  }

  function importCSV(state, text, fileName) {
    return applyImport(state, extractCSV(text, fileName), 'merge', `ייבוא ${fileName || 'CSV'}`);
  }

  function restoreSnapshot(key) {
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('צילום המצב לא נמצא');
    return raw;
  }

  // ---------- דוח בדיקת נתונים ----------

  function diagnose(state) {
    const sources = scanLegacy().map((item) => {
      if (!item.parsed) return { key: item.key, format: 'לא JSON', size: item.raw.length, counts: null };
      const ext = extract(item.parsed, item.key);
      return {
        key: item.key, size: item.raw.length, format: FORMAT_LABEL[ext.format] || ext.format,
        mergedHash: state.meta.migrated[item.key] === hash(item.raw),
        counts: {
          apartments: ext.apartments.length, payments: ext.payments.length, expenses: ext.expenses.length,
          incomes: ext.incomes.length, specialPayments: ext.legacySpecialPayments.length + ext.specialPayments.length,
          archive: Object.values(ext.archive).reduce((n, l) => n + l.length, 0),
        },
        // תשלומים מהמקור שלא נמצאים כרגע באפליקציה
        missing: ext.payments.filter((p) => !state.payments.some((x) => x.aptId === p.aptId && x.month === p.month)).length,
      };
    });
    // חודשים עם יותר מתשלום אחד לאותה דירה: לבדיקה ידנית
    const multi = {};
    for (const p of state.payments) (multi[`${p.aptId}|${p.month}`] = multi[`${p.aptId}|${p.month}`] || []).push(p);
    const suspects = Object.entries(multi).filter(([, l]) => l.length > 1).map(([k, l]) => {
      const [aptId, month] = k.split('|');
      return { aptId, month, count: l.length, total: l.reduce((s, p) => s + num(p.amount), 0) };
    });
    return { sources, snapshots: listSnapshots(), suspects };
  }

  window.Store = {
    APARTMENT_COUNT, STORAGE_KEY, SCHEMA_VERSION, HE_MONTHS, FORMAT_LABEL,
    load, save, exportJSON, importJSON, importCSV, listSnapshots, restoreSnapshot, diagnose,
    uid, num, toDate, toMonth, todayStr, pad, str, receiptPaymentIds,
    _extract: extract, _extractCSV: extractCSV, _mergeInto: mergeInto, _emptyState: emptyState, _upgrade: upgrade, _repair: repair,
  };
})();
