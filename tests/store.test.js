// בדיקות לשכבת הנתונים של ועד הבית (js/store.js). הרצה: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadStore, plain } = require('./harness');

const DATA_KEY = 'vaad-habayit:data';

// מצב בסיסי: טעינה ראשונה + כמה רשומות. נתונים מומצאים בלבד (המאגר ציבורי).
function sampleState(Store) {
  const { state } = Store.load();
  state.payments.push(
    { id: 'p1', aptId: 'apt_1', month: '2026-01', amount: 125, date: '2026-01-05', method: 'מזומן', note: '', group: 'g1' },
    { id: 'p2', aptId: 'apt_1', month: '2026-02', amount: 125, date: '2026-02-05', method: 'מזומן', note: '', group: 'g2' },
    { id: 'p3', aptId: 'apt_7', month: '2026-01', amount: 120, date: '2026-01-07', method: 'העברה', note: '', group: 'g3' },
  );
  state.expenses.push({ id: 'e1', date: '2026-01-10', amount: 350, category: 'ניקיון', vendor: 'ספק לדוגמה', description: 'ניקיון חדר מדרגות', notes: '', fund: 'monthly' });
  state.specials.push({ id: 's1', title: 'פרויקט לדוגמה', purpose: '', amountPerApt: 500, overrides: {}, excluded: [], dueDate: '', createdAt: '2026-03-01', status: 'open' });
  state.specialPayments.push({ id: 'sp1', specialId: 's1', aptId: 'apt_2', amount: 500, date: '2026-03-05', method: '', note: '' });
  state.receipts.push({ id: 'r1', no: '000091', kind: 'monthly', paymentId: 'p1', paymentIds: ['p1'], specialId: '', aptId: 'apt_1', amount: 125, date: '2026-01-05', status: 'valid' });
  Store.save(state);
  return state;
}

const counts = (s) => ({
  apartments: s.apartments.length, payments: s.payments.length, expenses: s.expenses.length,
  specials: s.specials.length, specialPayments: s.specialPayments.length, receipts: s.receipts.length,
});

// ---------- עזרי נרמול ----------

test('num: מספרים בכתיב עברי וכספי', () => {
  const { Store } = loadStore();
  assert.equal(Store.num('125 ₪'), 125);
  assert.equal(Store.num('1,250'), 1250);
  assert.equal(Store.num('300 ש"ח'), 300);
  assert.equal(Store.num(''), 0);
  assert.equal(Store.num('לא מספר'), 0);
  assert.equal(Store.num(NaN), 0);
});

test('toMonth: חודש בפורמטים שונים', () => {
  const { Store } = loadStore();
  assert.equal(Store.toMonth('2026-3'), '2026-03');
  assert.equal(Store.toMonth('03/2026'), '2026-03');
  assert.equal(Store.toMonth(12, 2026), '2026-12');
  assert.equal(Store.toMonth('מרץ', 2026), '2026-03');
  assert.equal(Store.toMonth(13, 2026), '');
  assert.equal(Store.toMonth(''), '');
});

// ---------- טעינה ראשונה ----------

test('טעינה ראשונה: 16 דירות, ודירה 4 מחולקת ל-4א ו-4ב', () => {
  const { Store, localStorage } = loadStore();
  const { state, report } = Store.load();
  assert.equal(report.fresh, true);
  assert.equal(state.apartments.length, 17);
  assert.deepEqual(plain(state.apartments.filter((a) => a.number === 4).map((a) => a.label)), ['4א', '4ב']);
  for (let n = 1; n <= 16; n++) assert.ok(state.apartments.some((a) => a.number === n), `חסרה דירה ${n}`);
  assert.ok(localStorage.getItem(DATA_KEY), 'הנתונים נשמרו');
  assert.ok(Store.num(state.settings.receiptCounter) >= Store.RECEIPT_FLOOR, 'מספור הקבלות ממשיך מהאפליקציה הקודמת');
});

test('טעינה חוזרת לא משנה נתונים שמורים', () => {
  const { Store } = loadStore();
  const before = plain(sampleState(Store));
  const { state } = Store.load();
  assert.deepEqual(counts(state), counts(before));
  assert.deepEqual(plain(state.payments), before.payments);
});

// ---------- הפרדה מאפליקציות אחרות ----------

test('מפתחות של אפליקציות אחרות לא נקראים ולא משתנים', () => {
  const foreign = {
    'expenses-v2': JSON.stringify({ expenses: [{ amount: 999, date: '2026-01-01', description: 'אישי' }] }),
    habits_data: JSON.stringify({ x: 1 }),
    aquarium_state: JSON.stringify({ fish: 3 }),
    'assistant-memory': JSON.stringify({ payments: [{ aptId: 'apt_1', month: '2026-01', amount: 1 }] }),
    // שמות שמזכירים את ועד הבית, אבל שייכים לאפליקציות אחרות
    habits_vaad: JSON.stringify({ payments: [{ aptId: 'apt_2', month: '2026-01', amount: 2 }] }),
    'assistant-vaad-notes': JSON.stringify({ payments: [{ aptId: 'apt_3', month: '2026-01', amount: 3 }] }),
    'vaad-expenses-v2': 'x',
  };
  const { Store, localStorage } = loadStore(foreign);
  const { state, report } = Store.load();
  assert.equal(state.expenses.length, 0, 'הוצאות אישיות לא נכנסו לוועד');
  assert.equal(state.payments.length, 0);
  assert.ok(!report.keys.some((k) => k in foreign && !/vaad/.test(k)), 'לא יובא מפתח זר');
  for (const [k, v] of Object.entries(foreign)) assert.equal(localStorage.getItem(k), v, `המפתח ${k} השתנה`);
  for (const s of Store.diagnose(state).sources) assert.match(s.key, /vaad|ועד/i);
});

test('כל הכתיבה של שכבת הנתונים היא תחת vaad-habayit:', () => {
  const { Store, localStorage } = loadStore({ other: '1' });
  const state = sampleState(Store);
  Store.importJSON(state, Store.exportJSON(state), 'merge', 'בדיקה');
  for (const k of localStorage.map.keys()) assert.ok(k === 'other' || k.startsWith('vaad-habayit:'), `נכתב מפתח זר: ${k}`);
});

// ---------- גיבוי ושחזור ----------

test('גיבוי ושחזור מלא מחזירים את אותם נתונים', () => {
  const a = loadStore();
  const state = sampleState(a.Store);
  const json = a.Store.exportJSON(state);
  const parsed = JSON.parse(json);
  assert.equal(parsed.app, 'vaad-habayit');
  assert.ok(parsed.exportedAt);

  const b = loadStore();
  const res = b.Store.importJSON(b.Store.load().state, json, 'replace', 'בדיקה');
  for (const k of ['apartments', 'payments', 'expenses', 'specials', 'specialPayments', 'receipts']) {
    assert.deepEqual(plain(res.state[k]), plain(state[k]), `${k} השתנה בשחזור`);
  }
  assert.deepEqual(plain(res.state.settings), plain(state.settings));
});

test('שחזור מלא מחליף: רשומה שלא בקובץ לא נשארת', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  const json = Store.exportJSON(state);
  state.payments.push({ id: 'extra', aptId: 'apt_3', month: '2026-05', amount: 125, date: '2026-05-01', method: '', note: '', group: 'gx' });
  Store.save(state);
  const res = Store.importJSON(state, json, 'replace', 'בדיקה');
  assert.ok(!res.state.payments.some((p) => p.id === 'extra'));
  assert.equal(res.state.payments.length, 3);
});

test('מיזוג לא מוחק כלום, ומיזוג חוזר של אותו קובץ לא מוסיף כפילויות', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  const json = Store.exportJSON(state);
  state.payments.push({ id: 'local', aptId: 'apt_3', month: '2026-05', amount: 125, date: '2026-05-01', method: '', note: '', group: 'gl' });
  const r1 = Store.importJSON(state, json, 'merge', 'בדיקה');
  for (const k of ['payments', 'expenses', 'specials', 'specialPayments', 'receipts']) assert.equal(r1.added[k], 0, `נוספו ${k}`);
  assert.ok(r1.state.payments.some((p) => p.id === 'local'), 'הרשומה המקומית נשארה');
  const r2 = Store.importJSON(r1.state, json, 'merge', 'בדיקה');
  assert.equal(r2.total, 0, 'מיזוג חוזר לא הוסיף כלום');
  assert.deepEqual(counts(r2.state), counts(r1.state));
});

test('מיזוג מוסיף רשומות חדשות מהקובץ', () => {
  const a = loadStore();
  const src = sampleState(a.Store);
  src.payments.push({ id: 'new1', aptId: 'apt_9', month: '2026-06', amount: 125, date: '2026-06-02', method: '', note: '', group: 'gn' });
  const json = a.Store.exportJSON(src);

  const b = loadStore();
  const target = sampleState(b.Store);
  const res = b.Store.importJSON(target, json, 'merge', 'בדיקה');
  assert.equal(res.added.payments, 1);
  assert.ok(res.state.payments.some((p) => p.aptId === 'apt_9' && p.month === '2026-06'));
});

test('קובץ גיבוי עם קבצים מצורפים נטען, והקבצים לא נכנסים לנתונים', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  const json = Store.exportJSON(state, { attachments: { r1: { no: '000091', name: 'a.pdf', type: 'application/pdf', data: 'data:application/pdf;base64,JVBERg==' } } });
  assert.ok(JSON.parse(json).attachments.r1);
  const res = Store.importJSON(state, json, 'replace', 'בדיקה');
  assert.equal(res.state.attachments, undefined);
  assert.equal(res.state.payments.length, 3);
});

test('לפני כל ייבוא נשמר צילום מצב, ונשמרים לכל היותר 10', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  const json = Store.exportJSON(state);
  let s = state;
  for (let i = 0; i < 12; i++) s = Store.importJSON(s, json, i % 2 ? 'merge' : 'replace', 'בדיקה').state;
  const snaps = Store.listSnapshots();
  assert.ok(snaps.length > 0 && snaps.length <= 10, `נמצאו ${snaps.length} צילומי מצב`);
  assert.ok(snaps.some((x) => x.reason === 'before-replace'));
  assert.ok(snaps.some((x) => x.reason === 'before-import'));
  const restored = JSON.parse(Store.restoreSnapshot(snaps[snaps.length - 1].key));
  assert.equal(restored.payments.length, 3);
});

test('קובץ לא תקין או ריק נדחה, והנתונים לא משתנים', () => {
  const { Store, localStorage } = loadStore();
  const state = sampleState(Store);
  const before = localStorage.getItem(DATA_KEY);
  assert.throws(() => Store.importJSON(state, '{ לא json', 'replace'), /JSON/);
  assert.throws(() => Store.importJSON(state, '{}', 'replace'), /לא נמצאו/);
  assert.equal(localStorage.getItem(DATA_KEY), before);
});

// ---------- תיקון אוטומטי ----------

test('תשלום כפול זהה לגמרי בקובץ מיובא לא נכנס פעמיים', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  const json = JSON.parse(Store.exportJSON(state));
  json.payments.push({ ...json.payments[0], id: 'dup' });
  const res = Store.importJSON(state, JSON.stringify(json), 'replace', 'בדיקה');
  assert.equal(res.state.payments.length, 3);
});

test('תשלום כפול זהה לגמרי בנתונים השמורים מוסר בטעינה ונרשם ביומן', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  state.payments.push({ ...state.payments[0], id: 'dup' });
  Store.save(state);
  const { state: s2, report } = Store.load();
  assert.equal(s2.payments.length, 3);
  assert.ok(report.repairs.some((c) => c.includes('תשלום כפול')));
  assert.ok(s2.meta.repairLog.some((l) => l.text.includes('תשלום כפול')));
  assert.ok(Store.listSnapshots().some((x) => x.reason === 'before-repair'), 'נשמר צילום מצב לפני התיקון');
});

test('שני תשלומים שונים לאותו חודש נשארים, ומסומנים לבדיקה ידנית', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  state.payments.push({ id: 'p1b', aptId: 'apt_1', month: '2026-01', amount: 83.33, date: '2026-12-14', method: 'מזומן', note: '', group: 'g9' });
  Store.save(state);
  const { state: s2 } = Store.load();
  assert.equal(s2.payments.filter((p) => p.aptId === 'apt_1' && p.month === '2026-01').length, 2, 'לא נמחק שום תשלום');
  const suspects = Store.diagnose(s2).suspects;
  assert.equal(suspects.length, 1);
  assert.deepEqual([suspects[0].aptId, suspects[0].month, suspects[0].count], ['apt_1', '2026-01', 2]);
  assert.ok(Math.abs(suspects[0].total - 208.33) < 0.005);
});

test('קבלה של תשלום שנמחק מסומנת כמבוטלת ולא נמחקת', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  state.payments = state.payments.filter((p) => p.id !== 'p1');
  Store.save(state);
  const { state: s2 } = Store.load();
  const r = s2.receipts.find((x) => x.id === 'r1');
  assert.ok(r, 'הקבלה נשארה');
  assert.equal(r.status, 'cancelled');
});

test('נתונים שמורים פגומים נשמרים בצד ולא אובדים', () => {
  const { Store, localStorage } = loadStore({ [DATA_KEY]: '{ פגום' });
  const { state } = Store.load();
  assert.equal(state.apartments.length, 17);
  const corrupt = Store.listSnapshots().find((s) => s.reason === 'corrupt');
  assert.ok(corrupt, 'נשמר צילום מצב של הנתונים הפגומים');
  assert.equal(localStorage.getItem(corrupt.key), '{ פגום');
});

test('דירה 4 שנשמרה כיחידה אחת עוברת ל-4א עם ההיסטוריה שלה', () => {
  const { Store } = loadStore();
  const state = sampleState(Store);
  const json = JSON.parse(Store.exportJSON(state));
  json.apartments = json.apartments.filter((a) => a.number !== 4);
  json.apartments.push({ id: 'apt_4', number: 4, owner: '', tenant: '', phone: '', email: '', monthlyFee: null, notes: '' });
  json.payments.push({ id: 'p4', aptId: 'apt_4', month: '2026-01', amount: 100, date: '2026-01-03', method: '', note: '', group: 'g4' });
  const res = Store.importJSON(state, JSON.stringify(json), 'replace', 'בדיקה');
  assert.ok(!res.state.apartments.some((a) => a.id === 'apt_4'));
  assert.equal(res.state.payments.find((p) => p.id === 'p4').aptId, 'apt_4a');
});

test('ייבוא CSV של דירה 4: התשלום משויך ליחידה לפי השם ששמור בה', () => {
  const { Store } = loadStore();
  const { state } = Store.load();
  state.apartments.find((a) => a.id === 'apt_4a').owner = 'דייר לדוגמה א';
  state.apartments.find((a) => a.id === 'apt_4b').owner = 'דייר לדוגמה ב';
  const csv = 'דירה,דייר,שנה,חודש,סכום,תאריך תשלום\n4,דייר לדוגמה ב,2026,1,100,2026-01-05\n4,דייר לדוגמה א,2026,1,100,2026-01-06\n';
  const res = Store.importCSV(state, csv, 'payments.csv');
  assert.equal(res.state.payments.find((p) => p.date === '2026-01-05').aptId, 'apt_4b');
  assert.equal(res.state.payments.find((p) => p.date === '2026-01-06').aptId, 'apt_4a');
});
