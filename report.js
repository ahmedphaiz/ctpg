// Builds the daily PDF. makeReport(date, trips) returns a Blob.
const Report = (() => {
  const L = 14, W = 269, BOTTOM = 192, LH = 5;
  const COLS = [['Trip', 11], ['Start', 34], ['Stops', 50], ['End', 34], ['Duration', 22], ['Requested by', 28], ['Driver', 28], ['LP officer', 28], ['Details', 34]];
  const plain = s => /^[\x20-\x7e\xa0-\xff]*$/.test(s);
  const tidy = s => String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\t/g, ' ');
  const cv = document.createElement('canvas').getContext('2d');
  const mm = pt => pt * 25.4 / 72;

  function build(date, trips) {
    const doc = new jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
    const title = longDate(date);
    doc.setProperties({ title: 'CTPG Daily Trip Report ' + date });
    // Text the built-in PDF font can't write (Thaana, emoji) is drawn as a picture, so nothing goes missing.
    const font = (size, bold) => `${bold ? 700 : 400} ${size * 10}px system-ui,sans-serif`;
    const width = (s, size, bold) => {
      if (plain(s)) { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); return doc.getTextWidth(s); }
      cv.font = font(size, bold); return mm(cv.measureText(s).width / 10);
    };
    const put = (s, x, y, size, bold, color = '#14202b') => {
      if (!s) return;
      if (plain(s)) { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color); doc.text(s, x, y); return; }
      cv.font = font(size, bold);
      const w = Math.ceil(cv.measureText(s).width) + 4, h = size * 16;
      cv.canvas.width = w; cv.canvas.height = h;
      cv.font = font(size, bold); cv.fillStyle = color; cv.textBaseline = 'alphabetic';
      cv.fillText(s, /[\u0590-\u08ff]/.test(s) && cv.direction === 'rtl' ? w : 0, size * 11);
      doc.addImage(cv.canvas.toDataURL('image/png'), 'PNG', x, y - mm(size * 1.1), mm(w / 10), mm(h / 10));
    };
    const wrap = (s, max, size, bold) => {
      const out = [];
      for (const para of tidy(s).split(/\r?\n/)) {
        let line = '';
        for (let word of para.split(' ')) {
          if (line && width(line + ' ' + word, size, bold) <= max) { line += ' ' + word; continue; }
          if (line) out.push(line);
          line = '';
          for (const ch of word) { if (line && width(line + ch, size, bold) > max) { out.push(line); line = ''; } line += ch; }
        }
        out.push(line);
      }
      return out;
    };
    const cell = (parts, w) => parts.flatMap(([s, bold]) => wrap(s, w - 4, 10, bold).map(t => [t, bold]));

    let y;
    const tableHead = () => {
      doc.setFillColor('#0a4a8f'); doc.rect(L, y, W, 8, 'F');
      let x = L; for (const [n, w] of COLS) { put(n, x + 2, y + 5.5, 10, true, '#ffffff'); x += w; }
      y += 8;
    };
    put('CTPG', L, 22, 24, true, '#0a4a8f');
    put('Daily Trip Report', L, 30, 14, false);
    put(title, L + W - 1 - width(title, 12, true), 30, 12, true);
    y = 37; tableHead();

    trips.forEach((t, i) => {
      const p = t.points, a = p[0], z = p[p.length - 1];
      const cells = [
        [[String(i + 1), true]], [[a.time, true], [a.place]],
        p.length > 2 ? p.slice(1, -1).map(s => [s.time + '  ' + s.place]) : [['-']],
        [[z.time, true], [z.place]], [[duration(t)]], [[t.requester || '-']], [[t.driver || '-']], [[t.officer || '-']], [[t.details || '-']]
      ].map((c, k) => cell(c, COLS[k][1]));
      let from = 0; const rows = Math.max(...cells.map(c => c.length));
      if (y + rows * LH + 4 > BOTTOM && rows * LH < 160) { doc.addPage(); y = 16; tableHead(); }
      while (from < rows) {
        let n = Math.min(rows - from, Math.floor((BOTTOM - y - 4) / LH));
        if (n < 1) { doc.addPage(); y = 16; tableHead(); continue; }
        let x = L;
        cells.forEach((c, k) => { c.slice(from, from + n).forEach(([s, b], j) => put(s, x + 2, y + 5.5 + j * LH, 10, b)); x += COLS[k][1]; });
        y += n * LH + 4; from += n;
        doc.setDrawColor('#b9c3cc'); doc.setLineWidth(.2); doc.line(L, y, L + W, y);
      }
    });
    if (y + 16 > BOTTOM) { doc.addPage(); y = 16; }
    y += 9;
    put('Total trips: ' + trips.length, L + 2, y, 12, true);
    put('Total trip time: ' + span(trips.reduce((n, t) => n + tripMinutes(t), 0)), L + 60, y, 12, true);
    const pages = doc.getNumberOfPages();
    if (pages > 1) for (let i = 1; i <= pages; i++) { doc.setPage(i); put(`${title}, page ${i} of ${pages}`, L, 201, 9, false, '#566472'); }
    return doc.output('blob');
  }
  return { build };
})();
