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
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/><path d="M12 15h2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  };

  // בניין עם חלונות ירוקים: גוף מרכזי, שני אגפים ודלת. אותו ציור משמש גם ב-PDF.
  const BUILDING = {
    body: [[20, 6, 24, 54], [8, 22, 12, 38]],
    wing: 'M44 22 L56 28 L56 60 L44 60 Z',
    windows: [[25, 12], [35, 12], [25, 22], [35, 22], [25, 32], [35, 32], [11, 28], [11, 38], [11, 48], [48, 33], [48, 43]],
    door: [29, 48, 6, 12],
  };
  function buildingSVG(size) {
    const rects = BUILDING.body.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#e9eefb" stroke="#1e3a8a" stroke-width="2.5"/>`).join('');
    const win = BUILDING.windows.map(([x, y]) => `<rect x="${x}" y="${y}" width="5" height="6" fill="#10b981" stroke="#1e3a8a" stroke-width="1.5"/>`).join('');
    const [dx, dy, dw, dh] = BUILDING.door;
    return `<svg class="r-building-ico" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">${rects}<path d="${BUILDING.wing}" fill="#e9eefb" stroke="#1e3a8a" stroke-width="2.5" stroke-linejoin="round"/>${win}<rect x="${dx}" y="${dy}" width="${dw}" height="${dh}" fill="#10b981" stroke="#1e3a8a" stroke-width="1.5"/><path d="M4 60h56" stroke="#1e3a8a" stroke-width="3" stroke-linecap="round"/></svg>`;
  }

  // עיצוב הקבלה: כותרת עם בניין ופס כחול, ומתחת כרטיסים לבנים
  function receiptHTML(r, settings) {
    const cancelled = r.status === 'cancelled';
    const partial = !cancelled && r.fullyPaid === false;
    const title = receiptTitle(settings);
    const rows = [
      ['שם הדייר', esc(r.name) || '—'],
      ['דירה', esc(receiptApt(r))],
      ['כתובת', esc(settings.address) || '—'],
      ['סוג הגבייה', r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית'],
      ['פירוט', esc(receiptDetail(r)) || '—'],
      ['צורת תשלום', esc(r.method) || '—'],
    ];
    return `
      <div class="receipt-doc ${cancelled ? 'cancelled' : partial ? 'partial' : ''}" dir="rtl">
        <div class="r-head">
          ${buildingSVG(76)}
          <div class="r-building">${esc(title)}</div>
        </div>
        <div class="r-band"><span class="r-pill">קבלה על תשלום</span></div>
        <div class="r-body">
          <div class="r-meta">
            <div>${svg(ICONS.file, 18)}<b>מס' קבלה:</b><span>${esc(r.no)}</span></div>
            <div>${svg(ICONS.calendar, 18)}<b>תאריך:</b><span>${fmtDate(r.date || (r.issuedAt || '').slice(0, 10))}</span></div>
          </div>
          <div class="r-card">
            <div class="r-card-h">${svg(ICONS.card, 22)}<span>פרטי התשלום והדייר</span></div>
            <dl class="r-rows">
              ${rows.map(([k, v]) => `<div><dt>${k}:</dt><dd>${v}</dd></div>`).join('')}
            </dl>
            <div class="r-amount">
              ${cancelled ? '' : `<span class="r-badge">${partial ? 'התקבל חלקית' : 'התקבל בהצלחה'}</span>`}
              <span class="r-amount-label">סכום ששולם</span>
              <strong>${money(r.amount)}</strong>
              <span class="r-stamp">${svg(cancelled ? ICONS.x : ICONS.check, 16)}${receiptStatus(r)}</span>
            </div>
            <div class="r-foot">
              <span>${esc(title.replace(/^ועד בית/, 'ועד הבית'))}</span>
              <small>קבלה זו הופקה אוטומטית • תודה רבה!</small>
            </div>
          </div>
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
