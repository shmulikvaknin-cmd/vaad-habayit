/* ועד הבית: הממשק, חלק 6 מתוך 7: ייצוא וייבוא, גיבוי ושחזור, ותור תזכורות בוואטסאפ.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
'use strict';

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
