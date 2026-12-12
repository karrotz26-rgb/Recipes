/* Reads the text out of a recipe PDF (for example a recipe printed to PDF
   from NYT Cooking or a website) so the recipe parser can sort it.
   Uses PDF.js (vendor/pdfjs), loaded only when a PDF is chosen. */
(function () {
  'use strict';

  let loading = null;

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/pdfjs/pdf.min.js';
      s.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => { loading = null; reject(new Error('Could not load the PDF reader.')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  // Header/footer lines that browsers add when printing, and page clutter.
  const JUNK = [
    /^https?:\/\/\S+$/i,
    /^\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(\s*[AP]M)?\b/i,   // "12/9/25, 8:55 PM  Title - Site"
    /^page \d+ of \d+$/i,
    /^advertisement$/i,
    /^(save( to recipe box)?|saved|print( options)?|share|rate( this recipe)?|add to grocery list|add your private note|leave a private note|private notes?|ingredient substitution guide|go to all notes|read all notes|cook mode)$/i,
    /^featured in:/i,
    /for the new york times\b/i,                                  // photo credits
    /\bfood stylist:/i,
    /\bprop stylist:/i
  ];

  const median = arr => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  // Groups a page's text pieces into lines, handling two-column layouts.
  function pageLines(items, pageWidth, pageHeight) {
    const pieces = items
      .filter(i => typeof i.str === 'string' && i.str.trim())
      .map(i => ({
        x: i.transform[4], y: i.transform[5], w: i.width || 0,
        h: Math.abs(i.transform[3]) || i.height || 10, s: i.str
      }))
      // Skip the small print in the top and bottom margins: that's where
      // browsers put the date, page title, web address and page numbers.
      .filter(p => !(p.h < 10.5 && (p.y > pageHeight * 0.95 || p.y < pageHeight * 0.05)))
      .sort((a, b) => b.y - a.y || a.x - b.x);

    // Rows: pieces sharing a baseline.
    const rows = [];
    pieces.forEach(p => {
      const row = rows.find(r => Math.abs(r.y - p.y) < Math.max(2, p.h * 0.4));
      if (row) row.items.push(p); else rows.push({ y: p.y, items: [p] });
    });

    // Split each row into segments where there's a wide gap.
    rows.forEach(r => {
      r.items.sort((a, b) => a.x - b.x);
      r.segs = [];
      let seg = null;
      r.items.forEach(p => {
        const gap = seg ? p.x - seg.x2 : 0;
        if (!seg || gap > Math.max(24, p.h * 2.2)) {
          seg = { x: p.x, x2: p.x + p.w, y: r.y, h: p.h, parts: [p.s], mainLen: p.s.length };
          r.segs.push(seg);
        } else {
          const space = gap > p.h * 0.15 && !/\s$/.test(seg.parts[seg.parts.length - 1]) && !/^\s/.test(p.s);
          seg.parts.push((space ? ' ' : '') + p.s);
          seg.x2 = p.x + p.w;
          // Size of the line = size of its longest piece (a big step number
          // next to normal text shouldn't count as a size change).
          if (p.s.length > seg.mainLen) { seg.h = p.h; seg.mainLen = p.s.length; }
        }
      });
    });
    rows.sort((a, b) => b.y - a.y);

    // Look for a column gutter: an x position where lines of a second
    // column keep starting, which no line crosses.
    const near = (a, b) => Math.abs(a - b) <= 4;
    const starts = {};
    rows.forEach(r => r.segs.forEach(sg => {
      if (sg.x > pageWidth * 0.2 && sg.x < pageWidth * 0.75) {
        const k = Math.round(sg.x / 4) * 4;
        starts[k] = (starts[k] || 0) + 1;
      }
    }));
    let gutter = null, best = 0;
    Object.keys(starts).map(Number).forEach(c => {
      const crossing = rows.filter(r => r.segs.some(sg => sg.x < c - 6 && sg.x2 > c + 6)).length;
      const score = rows.filter(r => r.segs.some(sg => near(sg.x, c))).length;
      if (score >= 4 && score > best && crossing < rows.length * 0.6) { best = score; gutter = c; }
    });

    // Cut the page into streams: full-width parts read top to bottom, and
    // column parts read left column first, then right column.
    const streams = [];
    let cur = null;
    const push = (kind) => { cur = { kind, left: [], right: [] }; streams.push(cur); };
    rows.forEach(r => {
      const crosses = gutter == null || r.segs.some(sg => sg.x < gutter - 6 && sg.x2 > gutter + 6);
      const kind = crosses ? 'full' : 'cols';
      if (!cur || cur.kind !== kind) push(kind);
      r.segs.forEach(sg => (kind === 'cols' && sg.x >= gutter - 6 ? cur.right : cur.left).push(sg));
    });
    // A short "column" run (like a row of labels) is really part of the text flow.
    const flat = [];
    streams.forEach(st => {
      const rightRows = st.right.length;
      if (st.kind === 'cols' && rightRows >= 3) {
        // Lines on the left that sit above or below the right column are
        // ordinary full-width text (the end of a paragraph, a heading after
        // the columns), not part of the left column.
        const top = Math.max(...st.right.map(sg => sg.y));
        const bottom = Math.min(...st.right.map(sg => sg.y));
        const head = st.left.filter(sg => sg.y > top + 2);
        const tail = st.left.filter(sg => sg.y < bottom - sg.h * 2.5);
        const body = st.left.filter(sg => !head.includes(sg) && !tail.includes(sg));
        if (head.length) {
          if (flat.length && flat[flat.length - 1].full) flat[flat.length - 1].push(...head);
          else { head.full = true; flat.push(head); }
        }
        flat.push(body, st.right);
        if (tail.length) { tail.full = true; flat.push(tail); }
      }
      else {
        const all = st.left.concat(st.right).sort((a, b) => b.y - a.y || a.x - b.x);
        if (flat.length && flat[flat.length - 1].full) flat[flat.length - 1].push(...all);
        else { const a = all; a.full = true; flat.push(a); }
      }
    });

    const out = [];
    flat.forEach(stream => {
      stream.sort((a, b) => b.y - a.y || a.x - b.x);
      const gaps = [];
      for (let i = 1; i < stream.length; i++) gaps.push(stream[i - 1].y - stream[i].y);
      const normal = median(gaps.filter(g => g > 0)) || 14;
      const rightEdge = Math.max(...stream.map(s => s.x2));
      let prev = null;
      stream.forEach((seg, i) => {
        const text = seg.parts.join('').replace(/\s+/g, ' ').trim()
          .replace(/^(?:[A-Z] ){2,}[A-Z]$/, m => m.replace(/ /g, ''));   // "N O T E S" -> "NOTES"
        if (!text) return;
        let breakBefore = false;
        if (i > 0) {
          const gap = stream[i - 1].y - seg.y;
          const sizeChange = Math.abs(seg.h - stream[i - 1].h) > Math.max(1.5, seg.h * 0.18);
          breakBefore = gap > normal * 1.45 || sizeChange;
          if (breakBefore) out.push({ text: '', h: 0 });
        }
        // The previous line ran to the right margin, so this one is the
        // rest of the same sentence: join them back together.
        const wrapped = prev && !breakBefore &&
          prev.x2 >= rightEdge - Math.max(30, seg.h * 4) &&
          !/^(?:[-*•▪◦►]|\d|step\s*\d)/i.test(text) &&
          !/^[A-Z][A-Z\s&]{3,}$/.test(text);           // all-caps headings stay separate
        if (wrapped) {
          const last = out[out.length - 1];
          last.text = /-$/.test(last.text) && /^[a-z]/.test(text) ? last.text + text : last.text + ' ' + text;
          prev = seg;
          return;
        }
        out.push({ text, h: seg.h });
        prev = seg;
      });
      out.push({ text: '', h: 0 });
    });
    return out;
  }

  // The page's web address, usually printed in the footer. Text there is
  // often split into many small pieces, so rebuild each line first.
  function findUrl(items) {
    const rows = [];
    items.filter(i => typeof i.str === 'string' && i.str).forEach(i => {
      const p = { x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.abs(i.transform[3]) || 10, s: i.str };
      const row = rows.find(r => Math.abs(r.y - p.y) < Math.max(2, p.h * 0.4));
      if (row) row.items.push(p); else rows.push({ y: p.y, items: [p] });
    });
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let text = '', end = null;
      r.items.forEach(p => {
        if (end !== null && p.x - end > p.h * 0.25) text += ' ';
        text += p.s; end = p.x + p.w;
      });
      const m = text.match(/https?:\/\/[^\s]+/);
      if (m) return m[0].replace(/[).,]+$/, '');
    }
    return '';
  }

  async function extract(file) {
    const pdfjs = await loadPdfJs();
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    let lines = [];
    let url = '';
    for (let n = 1; n <= Math.min(pdf.numPages, 12); n++) {
      const page = await pdf.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const pl = pageLines(tc.items, vp.width, vp.height);
      if (!url) url = findUrl(tc.items);
      lines.push(...pl.map(l => Object.assign(l, { page: n })));
    }

    lines = lines.filter(l => !l.text || !JUNK.some(re => re.test(l.text)));

    // Mark the biggest text on the first page as the title.
    const first = lines.filter(l => l.page === 1 && l.text);
    const biggest = Math.max(0, ...first.map(l => l.h));
    const bodySize = median(first.map(l => l.h));
    const isTitle = l => l.page === 1 && l.text && l.h === biggest && biggest > bodySize * 1.3 && l.text.length < 120;
    const out = [];
    let titleState = 0;   // 0 = not yet, 1 = in title, 2 = done
    lines.forEach(l => {
      if (titleState < 2 && isTitle(l)) {
        if (titleState === 0) { out.push('# ' + l.text); titleState = 1; }
        else out[out.length - 1] += ' ' + l.text;   // title over two lines
        return;
      }
      if (titleState === 1 && l.text) titleState = 2;
      if (titleState === 1 && !l.text) return;
      out.push(l.text);
    });
    const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();

    return { text, url, pages: pdf.numPages };
  }

  window.RecipePDFImport = { extract };
})();
