/* ועד הבית: נוסחי הודעות, קבלות וקישורי שליחה (וואטסאפ, מייל) */
(function () {
  'use strict';

  const HE_MONTHS = window.Store.HE_MONTHS;

  const monthLabel = (m) => {
    if (!m) return '';
    const [y, mo] = m.split('-').map(Number);
    return `${HE_MONTHS[mo - 1]} ${y}`;
  };
  const money = (n) => '₪' + Number(n || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 });
  const fmtDate = (d) => (d ? d.split('-').reverse().join('/') : '');

  // 050-1234567 → 972501234567
  function intlPhone(phone) {
    let digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('0')) digits = '972' + digits.slice(1);
    else if (!digits.startsWith('972')) digits = '972' + digits;
    return digits;
  }

  // בלי מספר טלפון וואטסאפ נפתח עם בחירת איש קשר
  const whatsappLink = (phone, text) => {
    const p = intlPhone(phone);
    return (p ? `https://wa.me/${p}` : 'https://wa.me/') + '?text=' + encodeURIComponent(text);
  };
  const mailLink = (email, subject, body) =>
    `mailto:${encodeURIComponent(email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  // "ועד הבית - הגדוד העברי 48, ראשון לציון"
  function buildingLine(settings) {
    return settings.address ? `ועד הבית - ${settings.address}` : settings.buildingName || 'ועד הבית';
  }

  // "ועד בית – הגדוד העברי 48, ראשון לציון"
  function receiptTitle(settings) {
    return settings.address ? `ועד בית – ${settings.address}` : settings.buildingName || 'ועד בית';
  }

  const receiptStatus = (r) => (r.status === 'cancelled' ? 'הקבלה בוטלה' : r.fullyPaid === false ? 'שולם חלקית' : 'שולם במלואו');
  const receiptDetail = (r) => (r.kind === 'special' ? String(r.period || '').replace(/^גבייה חריגה:\s*/, '') : r.period);
  const receiptApt = (r) => `${r.aptNumber}${r.floor !== undefined && r.floor !== null && r.floor !== '' ? ` (קומה ${r.floor})` : ''}`;

  // נוסח הקבלה בוואטסאפ ובמייל. הכוכביות מדגישות בוואטסאפ.
  function receiptText(r, settings) {
    const status = receiptStatus(r);
    return [
      `שלום ${r.name || 'לדיירי דירה ' + r.aptNumber},`,
      `אישור קבלת תשלום ${receiptTitle(settings).replace(/^ועד בית/, 'ועד הבית')} 🏢`,
      '',
      `*קבלה מס':* ${r.no}`,
      `*תאריך:* ${fmtDate(r.date || (r.issuedAt || '').slice(0, 10))}`,
      `*דירה:* ${receiptApt(r)}`,
      `*עבור:* ${receiptDetail(r)}`,
      `*סוג הגבייה:* ${r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית'}`,
      r.method ? `*אופן התשלום:* ${r.method}` : null,
      `*סכום ששולם:* ${money(r.amount)}`,
      '',
      `*סטטוס:* ${status}${r.status === 'cancelled' ? '' : ' ✔️'}`,
      '',
      'תודה רבה על שיתוף הפעולה! 🙏',
      settings.committeeName ? `${settings.committeeName}, ${receiptTitle(settings).replace(/^ועד בית/, 'ועד הבית')}` : receiptTitle(settings).replace(/^ועד בית/, 'ועד הבית'),
    ].filter((l) => l !== null).join('\n');
  }

  // הודעה קצרה שנשלחת יחד עם קובץ ה-PDF של הקבלה
  function receiptShareText(r, settings) {
    return [
      `שלום ${r.name || 'לדיירי דירה ' + r.aptNumber},`,
      `מצורפת קבלה מס' ${r.no} על תשלום ${r.period} בסך ${money(r.amount)}.`,
      'תודה רבה!',
      buildingLine(settings),
    ].join('\n');
  }

  function reminderText({ name, aptNumber, period, amount, kind, dueDay, settings }) {
    return [
      `שלום ${name || 'לדיירי דירה ' + aptNumber},`,
      `תזכורת ידידותית מאת ${buildingLine(settings)}:`,
      '',
      kind === 'special'
        ? `טרם התקבל תשלום עבור ${period} בסך ${money(amount)} עבור דירה ${aptNumber}.`
        : `טרם התקבל תשלום דמי ועד הבית עבור דירה ${aptNumber}, ${period}, בסך ${money(amount)}.`,
      dueDay && kind !== 'special' ? `התשלום החודשי הוא עד ה-${dueDay} בכל חודש.` : '',
      'אם כבר שילמתם, אפשר להתעלם מההודעה ותודה רבה.',
      '',
      'בברכה,',
      settings.committeeName ? `${settings.committeeName}, ועד הבית` : 'ועד הבית',
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  }

  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // "הגדוד העברי 48, ראשון לציון" → ['הגדוד העברי 48', 'ראשון לציון']
  function addressParts(settings) {
    const parts = String(settings.address || '').split(',').map((s) => s.trim()).filter(Boolean);
    return { street: parts[0] || '', city: parts.slice(1).join(', ') || (parts.length ? '' : 'ראשון לציון') };
  }

  // סמלים קטנים בתוך הקבלה (SVG בתוך הדף, בלי ספריות ובלי קבצים חיצוניים)
  const svg = (paths, size = 16) => `<svg class="r-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const ICONS = {
    building: '<path d="M3 21h18"/><path d="M3 7v1a3 3 0 0 0 6 0V7m0 1a3 3 0 0 0 6 0V7m0 1a3 3 0 0 0 6 0V7H3"/><path d="M5 21V10.85"/><path d="M19 21V10.85"/><path d="M9 21v-4a2 2 0 0 1 4 0v4"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    x: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  };

  // עיצוב הקבלה: כותרת ממורכזת עם סמל בניין, פרטים בכרטיס, וסכום בתיבה ירוקה
  function receiptHTML(r, settings) {
    const cancelled = r.status === 'cancelled';
    const partial = !cancelled && r.fullyPaid === false;
    const title = receiptTitle(settings);
    const rows = [
      ['שם הדייר', esc(r.name) || '—', 'strong'],
      ['דירה', esc(receiptApt(r)), 'strong'],
      ['כתובת', esc(settings.address) || '—', ''],
      ['סוג הגבייה', r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית', ''],
      ['פירוט', esc(receiptDetail(r)) || '—', 'accent'],
      ['צורת תשלום', esc(r.method) || '—', ''],
    ];
    return `
      <div class="receipt-doc ${cancelled ? 'cancelled' : partial ? 'partial' : ''}" dir="rtl">
        <div class="r-head">
          <div class="r-logo">${svg(ICONS.building, 32)}</div>
          <div class="r-building">${esc(title)}</div>
          <div class="r-pill">קבלה על תשלום</div>
        </div>
        <div class="r-meta">
          <div>${svg(ICONS.file)}<span>קבלה מס':</span><strong>${esc(r.no)}</strong></div>
          <div>${svg(ICONS.calendar)}<span>תאריך:</span><strong>${fmtDate(r.date || (r.issuedAt || '').slice(0, 10))}</strong></div>
        </div>
        <div class="r-card">
          <div class="r-card-h">${svg(ICONS.user, 14)}פרטי התשלום והדייר</div>
          <dl class="r-rows">
            ${rows.map(([k, v, cls]) => `<div><dt>${k}:</dt><dd${cls ? ` class="${cls}"` : ''}>${v}</dd></div>`).join('')}
          </dl>
        </div>
        <div class="r-amount">
          ${cancelled ? '' : `<span class="r-badge">${partial ? 'התקבל חלקית' : 'התקבל בהצלחה'}</span>`}
          <span class="r-amount-label">סכום ששולם</span>
          <strong>${money(r.amount)}</strong>
          <span class="r-stamp">${svg(cancelled ? ICONS.x : ICONS.check, 14)}${receiptStatus(r)}</span>
        </div>
        <div class="r-foot">
          <span>${esc(title.replace(/^ועד בית/, 'ועד הבית'))}</span>
          <small>קבלה זו הופקה אוטומטית • תודה רבה!</small>
        </div>
      </div>`;
  }

  // קובץ HTML עצמאי של הקבלה, לשמירה או לצירוף
  function receiptFile(r, settings, css) {
    return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>קבלה ${esc(r.no)}</title>
<style>body{font-family:"Segoe UI",Arial,sans-serif;background:#f4f6fb;margin:0;padding:24px;color:#1f2440}${css}</style></head>
<body>${receiptHTML(r, settings)}</body></html>`;
  }

  window.Messages = { monthLabel, money, intlPhone, whatsappLink, mailLink, receiptText, receiptShareText, reminderText, receiptHTML, receiptFile, buildingLine, receiptTitle, receiptStatus };
})();
