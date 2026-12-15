// טוען את js/store.js בסביבה מבודדת, עם localStorage בזיכרון. בלי דפדפן ובלי תלויות.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'js', 'store.js'), 'utf8');

class MemoryStorage {
  constructor(entries) { this.map = new Map(Object.entries(entries || {})); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

// כל קריאה מחזירה Store חדש עם אחסון נפרד, כך שהבדיקות לא משפיעות זו על זו
function loadStore(entries) {
  const localStorage = new MemoryStorage(entries);
  const window = {};
  const context = vm.createContext({ window, localStorage, console: { warn() {}, error() {}, log() {} }, Date, Math, JSON });
  vm.runInContext(SOURCE, context, { filename: 'store.js' });
  return { Store: window.Store, localStorage };
}

// העתקה נקייה מחוץ להקשר המבודד, כדי ש-deepStrictEqual ישווה רק ערכים
const plain = (v) => JSON.parse(JSON.stringify(v));

module.exports = { loadStore, plain };
