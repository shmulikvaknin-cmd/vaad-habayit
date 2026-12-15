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
    file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8'],
    calendar: ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M16 2v4', 'M8 2v4', 'M3 10h18', 'M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01'],
    card: ['M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M2 10h20', 'M6 15h4', 'M12 15h2'],
    check: ['M20 6 9 17l-5-5'],
    x: ['M18 6 6 18', 'm6 6 12 12'],
  };
  function icon(ctx, name, x, y, size, color, width = 2) {
    if (typeof Path2D === 'undefined') return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const d of ICONS[name]) ctx.stroke(new Path2D(d));
    ctx.restore();
  }

  // בניין עם חלונות ירוקים, כמו בקבלה שעל המסך (גריד של 64)
  function building(ctx, x, y, size) {
    const k = size / 64;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    ctx.lineJoin = 'round';
    const shape = (fn, fill, stroke, w) => { ctx.beginPath(); fn(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = w; ctx.stroke(); };
    shape(() => ctx.rect(20, 6, 24, 54), '#e9eefb', '#1e3a8a', 2.5);
    shape(() => ctx.rect(8, 22, 12, 38), '#e9eefb', '#1e3a8a', 2.5);
    shape(() => { ctx.moveTo(44, 22); ctx.lineTo(56, 28); ctx.lineTo(56, 60); ctx.lineTo(44, 60); ctx.closePath(); }, '#e9eefb', '#1e3a8a', 2.5);
    for (const [wx, wy] of [[25, 12], [35, 12], [25, 22], [35, 22], [25, 32], [35, 32], [11, 28], [11, 38], [11, 48], [48, 33], [48, 43]]) shape(() => ctx.rect(wx, wy, 5, 6), '#10b981', '#1e3a8a', 1.5);
    shape(() => ctx.rect(29, 48, 6, 12), '#10b981', '#1e3a8a', 1.5);
    ctx.beginPath(); ctx.moveTo(4, 60); ctx.lineTo(60, 60); ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
    ctx.restore();
  }

  // כרטיס לבן עם צל עדין
  function card(ctx, x, y, w, h, r) {
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.07)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
    box(ctx, x, y, w, h, r, { fill: '#ffffff' });
    ctx.restore();
    box(ctx, x, y, w, h, r, { stroke: '#e2e8f0' });
  }

  // ציור הקבלה, באותו עיצוב כמו על המסך. מחזיר canvas.
  function draw(r, settings) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.direction = 'rtl';
    ctx.textBaseline = 'alphabetic';

    const NAVY = '#1e3a8a';
    const cancelled = r.status === 'cancelled';
    const partial = !cancelled && r.fullyPaid === false;
    const title = settings.address ? `ועד בית – ${settings.address}` : settings.buildingName || 'ועד בית';
    const CX = W / 2, L = 80, R = W - 80;

    // רקע, פס עליון וכותרת
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#f4f7fc'); bg.addColorStop(1, '#eef2f8');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const hg = ctx.createLinearGradient(0, 0, 0, 420);
    hg.addColorStop(0, '#f8fafd'); hg.addColorStop(1, '#e9eef6');
    ctx.fillStyle = hg; ctx.fillRect(0, 0, W, 420);
    ctx.fillStyle = NAVY; ctx.fillRect(0, 0, W, 14);
    building(ctx, CX - 85, 70, 170);
    text(ctx, title, CX, 330, { size: 62, weight: 800, color: '#1e293b', align: 'center' });

    // פס כחול ותגית "קבלה על תשלום"
    ctx.fillStyle = NAVY; ctx.fillRect(0, 413, W, 7);
    ctx.font = `800 50px ${FONT}`;
    const pw = ctx.measureText('קבלה על תשלום').width + 90;
    ctx.save(); ctx.shadowColor = 'rgba(30, 58, 138, 0.3)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
    box(ctx, CX - pw / 2, 368, pw, 100, 22, { fill: '#ffffff' });
    ctx.restore();
    box(ctx, CX - pw / 2 + 7, 375, pw - 14, 86, 16, { fill: NAVY });
    text(ctx, 'קבלה על תשלום', CX, 436, { size: 50, weight: 800, color: '#ffffff', align: 'center' });

    // מספר קבלה ותאריך
    card(ctx, L, 520, R - L, 116, 26);
    const metaItem = (ic, label, value, right) => {
      icon(ctx, ic, right - 40, 558, 40, '#64748b');
      const lw = text(ctx, label, right - 56, 592, { size: 36, weight: 700, color: '#0f172a' });
      text(ctx, value, right - 66 - lw, 592, { size: 36, weight: 400, color: '#0f172a' });
    };
    metaItem('file', "מס' קבלה:", r.no, R - 40);
    metaItem('calendar', 'תאריך:', fmtDate(r.date || r.issuedAt), CX - 10);

    // כרטיס הפרטים: שורות, סכום וחותמת תחתונה
    const detail = r.kind === 'special' ? String(r.period || '').replace(/^גבייה חריגה:\s*/, '') : r.period;
    const floor = r.floor !== undefined && r.floor !== null && r.floor !== '' ? ` (קומה ${r.floor})` : '';
    const rows = [
      ['שם הדייר:', r.name || '—'],
      ['דירה:', `${r.aptNumber}${floor}`],
      ['כתובת:', settings.address || '—'],
      ['סוג הגבייה:', r.kind === 'special' ? 'גבייה חריגה' : 'גבייה חודשית'],
      ['פירוט:', detail || '—'],
      ['צורת תשלום:', r.method || '—'],
    ];
    const cy = 670, rowH = 80;
    const IL = L + 50, IR = R - 50;
    const ay = cy + 110 + rows.length * rowH + 20, ah = 270;
    const fy = ay + ah + 40;
    card(ctx, L, cy, R - L, fy + 140 - cy, 26);
    icon(ctx, 'card', IR - 46, cy + 44, 46, '#10b981');
    text(ctx, 'פרטי התשלום והדייר', IR - 62, cy + 82, { size: 42, weight: 800, color: NAVY });
    let y = cy + 110;
    rows.forEach(([k, v], i) => {
      if (i) line(ctx, IL, y, IR, y, '#e2e8f0');
      text(ctx, k, IR, y + 54, { size: 36, weight: 700, color: '#0f172a' });
      text(ctx, v, IR - 290, y + 54, { size: 36, weight: 400, color: '#1e293b' });
      y += rowH;
    });

    const tone = cancelled ? { fill: '#fef2f2', stroke: '#f87171', pill: '#dc2626' }
      : partial ? { fill: '#fffbeb', stroke: '#fbbf24', pill: '#d97706' }
      : { fill: '#effbf4', stroke: '#34d399', pill: '#10b981' };
    roundRect(ctx, IL, ay, IR - IL, ah, 26);
    ctx.fillStyle = tone.fill; ctx.fill(); ctx.strokeStyle = tone.stroke; ctx.lineWidth = 4; ctx.stroke();
    if (!cancelled) {
      const badge = partial ? 'התקבל חלקית' : 'התקבל בהצלחה';
      ctx.font = `600 28px ${FONT}`;
      const bw = ctx.measureText(badge).width + 40;
      box(ctx, IR - 24 - bw, ay + 24, bw, 52, 12, { fill: partial ? '#fef3c7' : '#d1fae5' });
      text(ctx, badge, IR - 24 - bw / 2, ay + 60, { size: 28, weight: 600, color: partial ? '#92400e' : '#047857', align: 'center' });
    }
    text(ctx, 'סכום ששולם', CX, ay + 82, { size: 38, weight: 700, color: '#334155', align: 'center' });
    const amountColor = cancelled ? '#b91c1c' : '#0f172a';
    const aw = text(ctx, money(r.amount), CX, ay + 172, { size: 90, weight: 800, color: amountColor, align: 'center' });
    if (cancelled) line(ctx, CX - aw / 2, ay + 143, CX + aw / 2, ay + 143, amountColor);
    const status = cancelled ? 'הקבלה בוטלה' : partial ? 'שולם חלקית' : 'שולם במלואו';
    ctx.font = `700 34px ${FONT}`;
    const sw = ctx.measureText(status).width + 120;
    box(ctx, CX - sw / 2, ay + 192, sw, 64, 32, { fill: tone.pill });
    icon(ctx, cancelled ? 'x' : 'check', CX + sw / 2 - 74, ay + 205, 38, '#ffffff', 3);
    text(ctx, status, CX + sw / 2 - 90, ay + 236, { size: 34, weight: 700, color: '#ffffff' });

    line(ctx, IL, fy, IR, fy, '#e2e8f0');
    text(ctx, title.replace(/^ועד בית/, 'ועד הבית'), CX, fy + 56, { size: 34, weight: 700, color: '#0f172a', align: 'center' });
    text(ctx, 'קבלה זו הופקה אוטומטית • תודה רבה!', CX, fy + 102, { size: 28, weight: 400, color: '#64748b', align: 'center' });
    if (fy + 140 > H) console.warn('receipt PDF: content taller than the page');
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
