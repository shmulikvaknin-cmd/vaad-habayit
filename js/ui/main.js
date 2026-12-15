/* ועד הבית: הממשק, חלק 7 מתוך 7: אירועים, הפעלה ראשונה ו-PWA. נטען אחרון.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
'use strict';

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
