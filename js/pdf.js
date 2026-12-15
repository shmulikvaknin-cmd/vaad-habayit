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

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function box(ctx, x, y, w, h, r, { fill, stroke, dash } = {}) {
    roundRect(ctx, x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 3; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]); }
  }

  function line(ctx, x1, y1, x2, y2, color, dash) {
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.setLineDash(dash || []);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
  }

  function text(ctx, str, x, y, { size = 32, weight = 400, color = '#0f172a', align = 'right' } = {}) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(String(str), x, y);
    return ctx.measureText(String(str)).width;
  }

  // אותם סמלים כמו בקבלה שעל המסך, כנתיבי SVG בגריד של 24
  const ICONS = {
    building: ['M3 21h18', 'M3 7v1a3 3 0 0 0 6 0V7m0 1a3 3 0 0 0 6 0V7m0 1a3 3 0 0 0 6 0V7H3', 'M5 21V10.85', 'M19 21V10.85', 'M9 21v-4a2 2 0 0 1 4 0v4'],
    file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8'],
    calendar: ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M16 2v4', 'M8 2v4', 'M3 10h18'],
    user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M16 7a4 4 0 1 1-8 0a4 4 0 1 1 8 0'],
    check: ['M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0', 'm9 12 2 2 4-4'],
    x: ['M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0', 'm15 9-6 6', 'm9 9 6 6'],
  };
  function icon(ctx, name, x, y, size, color) {
    if (typeof Path2D === 'undefined') return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const d of ICONS[name]) ctx.stroke(new Path2D(d));
    ctx.restore();
  }

  // ציור הקבלה, באותו עיצוב כמו על המסך. מחזיר canvas.
  function draw(r, settings) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.direction = 'rtl';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const cancelled = r.status === 'cancelled';
    const partial = !cancelled && r.fullyPaid === false;
    const title = settings.address ? `ועד בית – ${settings.address}` : settings.buildingName || 'ועד בית';
    const L = 120, R = W - 120, CX = W / 2;

    // סמל בניין וכותרת ממורכזים
    ctx.beginPath(); ctx.arc(CX, 165, 72, 0, Math.PI * 2);
    ctx.fillStyle = '#eff6ff'; ctx.fill(); ctx.strokeStyle = '#dbeafe'; ctx.lineWidth = 3; ctx.stroke();
    icon(ctx, 'building', CX - 40, 125, 80, '#2563eb');
    text(ctx, title, CX, 305, { size: 52, weight: 800, color: '#1e3a8a', align: 'center' });
    ctx.font = `600 34px ${FONT}`;
    const pw = ctx.measureText('קבלה על תשלום').width + 70;
    box(ctx, CX - pw / 2, 332, pw, 64, 32, { fill: '#eff6ff' });
    text(ctx, 'קבלה על תשלום', CX, 376, { size: 34, weight: 600, color: '#2563eb', align: 'center' });
    line(ctx, L, 440, R, 440, '#f1f5f9');

    // מספר קבלה ותאריך
    box(ctx, L, 472, R - L, 112, 28, { fill: '#f8fafc', stroke: '#f1f5f9' });
    const mid = CX;
    line(ctx, mid, 494, mid, 562, '#e2e8f0');
    const meta = [['file', "קבלה מס':", r.no, R - 34, mid + 34], ['calendar', 'תאריך:', fmtDate(r.date || r.issuedAt), mid - 34, L + 34]];
    for (const [ic, label, value, right, left] of meta) {
      icon(ctx, ic, right - 40, 508, 40, '#3b82f6');
      text(ctx, label, right - 56, 540, { size: 34, weight: 500, color: '#334155' });
      text(ctx, value, left, 540, { size: 36, weight: 700, color: '#0f172a', align: 'left' });
    }

    // כרטיס הפרטים
    const detail = r.kind === 'special' ? String(r.period || '').replace(/^גבייה חריגה:\s*/, '') : r.period;
    const floor = r.floor !== undefined && r.floor !== null && r.floor !== '' ? ` (קומה ${r.floor})` : '';
    const rows = [
      ['שם הדייר:', r.name || '—', 700, '#0f172a'],
      ['דירה:', `${r.aptNumber}${floor}`, 700, '#0f172a'],
      ['כתובת:', settings.address || '—', 500, '#1e293b'],
      ['סוג הגבייה:', r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית', 500, '#1e293b'],
      ['פירוט:', detail || '—', 700, '#1e3a8a'],
      ['צורת תשלום:', r.method || '—', 500, '#1e293b'],
    ];
    const cardY = 616, headH = 80, rowH = 88;
    const cardH = headH + rows.length * rowH;
    box(ctx, L, cardY, R - L, cardH, 28, { stroke: '#f1f5f9' });
    ctx.save(); roundRect(ctx, L, cardY, R - L, cardH, 28); ctx.clip();
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(L, cardY, R - L, headH);
    ctx.restore();
    line(ctx, L, cardY + headH, R, cardY + headH, '#f1f5f9');
    icon(ctx, 'user', R - 70, cardY + 24, 32, '#2563eb');
    text(ctx, 'פרטי התשלום והדייר', R - 82, cardY + 52, { size: 30, weight: 700, color: '#1e3a8a' });
    let y = cardY + headH;
    rows.forEach(([k, v, weight, color], i) => {
      if (i) line(ctx, L + 2, y, R - 2, y, '#f1f5f9');
      text(ctx, k, R - 36, y + 56, { size: 34, weight: 500, color: '#64748b' });
      text(ctx, v, L + 36, y + 56, { size: 36, weight, color, align: 'left' });
      y += rowH;
    });

    // סכום וסטטוס
    const ay = cardY + cardH + 40, ah = 290;
    box(ctx, L, ay, R - L, ah, 28, cancelled ? { fill: '#fef2f2', stroke: '#fecaca' } : { fill: '#f0fdf4', stroke: '#d1fae5' });
    if (!cancelled) {
      const badge = partial ? 'התקבל חלקית' : 'התקבל בהצלחה';
      ctx.font = `700 24px ${FONT}`;
      const bw = ctx.measureText(badge).width + 36;
      box(ctx, L + 22, ay + 22, bw, 44, 22, { fill: partial ? '#fef3c7' : '#d1fae5' });
      text(ctx, badge, L + 22 + bw / 2, ay + 53, { size: 24, weight: 700, color: partial ? '#92400e' : '#065f46', align: 'center' });
    }
    text(ctx, 'סכום ששולם', CX, ay + 72, { size: 30, weight: 600, color: '#64748b', align: 'center' });
    const amountColor = cancelled ? '#b91c1c' : '#064e3b';
    const aw = text(ctx, money(r.amount), CX, ay + 165, { size: 84, weight: 800, color: amountColor, align: 'center' });
    if (cancelled) line(ctx, CX - aw / 2, ay + 138, CX + aw / 2, ay + 138, amountColor);
    const status = cancelled ? 'הקבלה בוטלה' : partial ? 'שולם חלקית' : 'שולם במלואו';
    ctx.font = `700 30px ${FONT}`;
    const sw = ctx.measureText(status).width + 110;
    box(ctx, CX - sw / 2, ay + 200, sw, 66, 33, { fill: cancelled ? '#dc2626' : partial ? '#d97706' : '#059669' });
    icon(ctx, cancelled ? 'x' : 'check', CX + sw / 2 - 66, ay + 216, 34, '#ffffff');
    text(ctx, status, CX + sw / 2 - 80, ay + 244, { size: 30, weight: 700, color: '#ffffff' });

    // חותמת תחתונה
    const fy = ay + ah + 50;
    line(ctx, L, fy, R, fy, '#e2e8f0', [14, 10]);
    text(ctx, title.replace(/^ועד בית/, 'ועד הבית'), CX, fy + 60, { size: 30, weight: 700, color: '#334155', align: 'center' });
    text(ctx, 'קבלה זו הופקה אוטומטית • תודה רבה!', CX, fy + 106, { size: 24, weight: 400, color: '#94a3b8', align: 'center' });
    if (fy + 120 > H) console.warn('receipt PDF: content taller than the page');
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
