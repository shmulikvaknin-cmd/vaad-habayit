/*
 * ועד הבית: קבלה כקובץ PDF.
 * הקבלה מצוירת על canvas (הדפדפן מטפל בעברית ובכיוון מימין לשמאל),
 * ונארזת כתמונה בתוך קובץ PDF בגודל A4. בלי ספריות חיצוניות, עובד גם בלי אינטרנט.
 */
(function () {
  'use strict';

  const W = 1240; // A4 ב-150 DPI
  const H = 1754;
  const FONT = '"Segoe UI", "Arial Hebrew", Arial, "Noto Sans Hebrew", sans-serif';
  const money = (n) => '₪' + Number(n || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 });
  const fmtDate = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

  function addressParts(settings) {
    const parts = String(settings.address || '').split(',').map((s) => s.trim()).filter(Boolean);
    return { street: parts[0] || settings.buildingName || 'ועד בית', city: parts.slice(1).join(', ') };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function text(ctx, str, x, y, { size = 32, weight = 400, color = '#1f2440', align = 'right' } = {}) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(String(str), x, y);
  }

  // ציור הקבלה. מחזיר canvas.
  function draw(r, settings) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.direction = 'rtl';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const M = 110; // שוליים
    const R = W - M;
    const L = M;
    const { street, city } = addressParts(settings);
    const cancelled = r.status === 'cancelled';

    // כותרת עליונה
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, '#4338ca');
    g.addColorStop(1, '#7c3aed');
    ctx.fillStyle = g;
    roundRect(ctx, L - 30, 90, R - L + 60, 250, 28);
    ctx.fill();
    text(ctx, 'ועד בית', R, 165, { size: 34, weight: 600, color: '#e0e7ff' });
    text(ctx, street, R, 240, { size: 62, weight: 800, color: '#ffffff' });
    if (city) text(ctx, city, R, 300, { size: 36, weight: 500, color: '#e0e7ff' });
    text(ctx, `קבלה מס' ${r.no}`, L, 190, { size: 40, weight: 700, color: '#ffffff', align: 'left' });
    text(ctx, `תאריך: ${fmtDate(r.date || r.issuedAt)}`, L, 250, { size: 32, weight: 500, color: '#e0e7ff', align: 'left' });

    // כותרת המסמך
    text(ctx, 'קבלה על תשלום', W / 2, 450, { size: 60, weight: 800, color: '#1f2440', align: 'center' });

    // שורות פרטים
    const detail = r.kind === 'special' ? String(r.period || '').replace(/^גבייה חריגה:\s*/, '') : r.period;
    const rows = [
      ['שם הדייר', r.name || '—'],
      ['דירה', `${r.aptNumber}${r.floor !== undefined && r.floor !== '' ? ` · קומה ${r.floor}` : ''}`],
      ['סוג הגבייה', r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית'],
      ['פירוט', detail || '—'],
      ['צורת תשלום', r.method || '—'],
    ];
    let y = 560;
    for (const [k, v] of rows) {
      text(ctx, k, R, y, { size: 34, weight: 500, color: '#6b7190' });
      text(ctx, v, L, y, { size: 38, weight: 700, color: '#1f2440', align: 'left' });
      ctx.strokeStyle = '#e6e8f2';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(L, y + 34); ctx.lineTo(R, y + 34); ctx.stroke();
      y += 100;
    }

    // סכום
    y += 20;
    ctx.fillStyle = cancelled ? '#f1f2f7' : '#e7f8ef';
    roundRect(ctx, L, y, R - L, 150, 24);
    ctx.fill();
    text(ctx, 'סכום ששולם', R - 40, y + 92, { size: 40, weight: 600, color: cancelled ? '#6b7190' : '#047857' });
    text(ctx, money(r.amount), L + 40, y + 98, { size: 66, weight: 800, color: cancelled ? '#6b7190' : '#047857', align: 'left' });

    // חותמת
    y += 290;
    const stamp = cancelled ? 'הקבלה בוטלה' : r.fullyPaid === false ? '✓ שולם חלקית' : '✓ שולם במלואו';
    ctx.save();
    ctx.translate(W / 2, y);
    ctx.rotate(-0.08);
    ctx.strokeStyle = cancelled ? '#e11d48' : '#059669';
    ctx.lineWidth = 6;
    roundRect(ctx, -250, -70, 500, 110, 20);
    ctx.stroke();
    text(ctx, stamp, 0, 8, { size: 50, weight: 800, color: cancelled ? '#e11d48' : '#059669', align: 'center' });
    ctx.restore();

    // תחתית
    ctx.strokeStyle = '#e6e8f2';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(L, H - 230); ctx.lineTo(R, H - 230); ctx.stroke();
    text(ctx, `ועד הבית - ${[street, city].filter(Boolean).join(', ')}`, W / 2, H - 165, { size: 32, weight: 600, color: '#4b5070', align: 'center' });
    text(ctx, 'קבלה זו הופקה אוטומטית', W / 2, H - 115, { size: 28, weight: 400, color: '#8a8fa8', align: 'center' });
    return c;
  }

  // ---------- קובץ PDF עם תמונת JPEG אחת בעמוד A4 ----------
  function jpegBytes(canvas) {
    const b64 = canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function buildPDF(jpeg, w, h) {
    const enc = (s) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff; return a; };
    const PW = 595.28, PH = 841.89;
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    const parts = [];
    const offsets = [];
    let len = 0;
    const push = (bytes) => { parts.push(bytes); len += bytes.length; };
    const obj = (n, body) => { offsets[n] = len; push(enc(`${n} 0 obj\n${body}\nendobj\n`)); };

    push(enc('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
    obj(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offsets[5] = len;
    push(enc(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`));
    push(jpeg);
    push(enc('\nendstream\nendobj\n'));
    const xref = len;
    let x = 'xref\n0 6\n0000000000 65535 f \n';
    for (let n = 1; n <= 5; n++) x += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
    push(enc(`${x}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
    return new Blob(parts, { type: 'application/pdf' });
  }

  // הכול סינכרוני, כדי שהשיתוף יקרה מיד אחרי הלחיצה (דרישה של הדפדפן)
  function blob(r, settings) {
    const c = draw(r, settings);
    return buildPDF(jpegBytes(c), c.width, c.height);
  }

  const fileName = (r) => `קבלה-${r.no}-דירה-${r.aptNumber}.pdf`;
  const file = (r, settings) => new File([blob(r, settings)], fileName(r), { type: 'application/pdf' });

  window.ReceiptPDF = { blob, file, fileName, draw };
})();
