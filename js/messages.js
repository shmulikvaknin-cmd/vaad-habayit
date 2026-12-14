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

  function receiptText(r, settings) {
    return [
      `שלום ${r.name || 'לדיירי דירה ' + r.aptNumber},`,
      `קבלה מס' ${r.no} מאת ${buildingLine(settings)}.`,
      '',
      `התקבל תשלום ${r.kind === 'special' ? 'גבייה חריגה' : 'ועד בית'} עבור דירה ${r.aptNumber}: ${r.period}.`,
      `סכום: ${money(r.amount)}${r.method ? ` (${r.method})` : ''}`,
      `תאריך תשלום: ${fmtDate(r.date)}`,
      '',
      'תודה רבה!',
      settings.committeeName ? `${settings.committeeName}, ועד הבית` : 'ועד הבית',
    ].join('\n');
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

  function receiptHTML(r, settings) {
    const { street, city } = addressParts(settings);
    const place = [street, city].filter(Boolean).join(', ');
    const detail = r.kind === 'special' ? String(r.period || '').replace(/^גבייה חריגה:\s*/, '') : r.period;
    const stamp = r.status === 'cancelled' ? 'הקבלה בוטלה' : r.fullyPaid === false ? '✓ שולם חלקית' : '✓ שולם במלואו';
    return `
      <div class="receipt-doc ${r.status === 'cancelled' ? 'cancelled' : ''}" dir="rtl">
        <div class="r-head">
          <div>
            <div class="r-eyebrow">ועד בית</div>
            <div class="r-building">${esc(street || settings.buildingName || 'ועד הבית')}</div>
            <div class="r-addr">${esc(city)}</div>
          </div>
          <div class="r-meta">
            <div>קבלה מס' <strong>${esc(r.no)}</strong></div>
            <div>תאריך: ${fmtDate(r.date || (r.issuedAt || '').slice(0, 10))}</div>
          </div>
        </div>
        <div class="r-title">קבלה על תשלום</div>
        <dl class="r-rows">
          <div><dt>שם הדייר</dt><dd>${esc(r.name) || '—'}</dd></div>
          <div><dt>דירה</dt><dd>${esc(r.aptNumber)}${r.floor !== undefined && r.floor !== '' ? ` · קומה ${esc(r.floor)}` : ''}</dd></div>
          <div><dt>סוג הגבייה</dt><dd>${r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית'}</dd></div>
          <div><dt>פירוט</dt><dd>${esc(detail)}</dd></div>
          <div><dt>צורת תשלום</dt><dd>${esc(r.method) || '—'}</dd></div>
        </dl>
        <div class="r-amount"><span>סכום ששולם</span><strong>${money(r.amount)}</strong></div>
        <div class="r-stamp">${stamp}</div>
        <div class="r-foot"><span>ועד הבית - ${esc(place || buildingLine(settings))}</span><span>קבלה זו הופקה אוטומטית</span></div>
      </div>`;
  }

  // קובץ HTML עצמאי של הקבלה, לשמירה או לצירוף
  function receiptFile(r, settings, css) {
    return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>קבלה ${esc(r.no)}</title>
<style>body{font-family:"Segoe UI",Arial,sans-serif;background:#f4f6fb;margin:0;padding:24px;color:#1f2440}${css}</style></head>
<body>${receiptHTML(r, settings)}</body></html>`;
  }

  window.Messages = { monthLabel, money, intlPhone, whatsappLink, mailLink, receiptText, receiptShareText, reminderText, receiptHTML, receiptFile, buildingLine };
})();
