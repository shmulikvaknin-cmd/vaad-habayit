/* ועד הבית: הממשק, חלק 5 מתוך 7: טוסט, טפסים, חלון קבלה, פעולות גבייה חריגה ועריכות.
 * כל קובצי js/ui נטענים לפי הסדר ב-index.html וחולקים את אותם משתנים (למשל state).
 * אפליקציה עצמאית, לא קשורה לאפליקציות אחרות. */
'use strict';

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
