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

  function buildingLine(settings) {
    return [settings.buildingName || 'ועד הבית', settings.address].filter(Boolean).join(', ');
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

  function receiptHTML(r, settings) {
    return `
      <div class="receipt-doc ${r.status === 'cancelled' ? 'cancelled' : ''}" dir="rtl">
        <div class="r-head">
          <div>
            <div class="r-eyebrow">ועד הבית</div>
            <div class="r-building">${esc(settings.buildingName || 'ועד הבית')}</div>
            <div class="r-addr">${esc(settings.address || '')} · 16 דירות</div>
          </div>
          <div class="r-meta">
            <div>קבלה מס' <strong>${esc(r.no)}</strong></div>
            <div>הופקה: ${fmtDate((r.issuedAt || '').slice(0, 10))}</div>
          </div>
        </div>
        <div class="r-title">קבלה על תשלום</div>
        <dl class="r-rows">
          <div><dt>דירה</dt><dd>${esc(r.aptNumber)}</dd></div>
          <div><dt>שם הדייר</dt><dd>${esc(r.name) || '—'}</dd></div>
          <div><dt>סוג הגבייה</dt><dd>${r.kind === 'special' ? 'גבייה חריגה' : 'דמי ועד חודשיים'}</dd></div>
          <div><dt>עבור</dt><dd>${esc(r.period)}</dd></div>
          <div><dt>אמצעי תשלום</dt><dd>${esc(r.method) || '—'}</dd></div>
          <div><dt>תאריך תשלום</dt><dd>${fmtDate(r.date)}</dd></div>
        </dl>
        <div class="r-amount"><span>סכום ששולם</span><strong>${money(r.amount)}</strong></div>
        <div class="r-stamp">${r.status === 'cancelled' ? 'הקבלה בוטלה' : '✓ שולם'}</div>
        <div class="r-foot">${esc(buildingLine(settings))}${settings.committeeName ? ' · ' + esc(settings.committeeName) : ''} · קבלה זו הופקה באפליקציית ועד הבית</div>
      </div>`;
  }

  // קובץ HTML עצמאי של הקבלה, לשמירה או לצירוף
  function receiptFile(r, settings, css) {
    return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>קבלה ${esc(r.no)}</title>
<style>body{font-family:"Segoe UI",Arial,sans-serif;background:#f4f6fb;margin:0;padding:24px;color:#1f2440}${css}</style></head>
<body>${receiptHTML(r, settings)}</body></html>`;
  }

  window.Messages = { monthLabel, money, intlPhone, whatsappLink, mailLink, receiptText, reminderText, receiptHTML, receiptFile, buildingLine };
})();
