/* Builds recipe-card PDFs with jsPDF (bundled in /vendor). */
(function () {
  'use strict';

  const ACCENT = [168, 70, 47];
  const INK = [42, 34, 30];
  const MUTED = [118, 106, 96];
  const PAPER = [250, 244, 233];
  const RULE = [226, 211, 190];

  const PAGES = {
    letter: { format: 'letter', margin: 54, scale: 1 },
    a4: { format: 'a4', margin: 50, scale: 1 },
    card: { format: [360, 504], margin: 26, scale: 0.72 } // 5 x 7 in
  };

  // The built-in PDF fonts only cover Latin-1, so swap or drop anything else.
  const REPLACE = {
    '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'",
    '“': '"', '”': '"', '„': '"', '″': '"',
    '–': '-', '—': ' - ', '‒': '-', '−': '-', '‐': '-', '‑': '-',
    '…': '...', '•': '-', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
    '⅓': '1/3', '⅔': '2/3', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5',
    '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
    '⅐': '1/7', '⅑': '1/9', '⅒': '1/10', '⁄': '/',
    '℃': '°C', '℉': '°F', '™': '(TM)', '→': '->', '←': '<-', '≈': '~',
    '≤': '<=', '≥': '>=', '✕': 'x', '✖': 'x', '×': 'x'
  };

  function clean(s) {
    if (s == null) return '';
    let out = '';
    for (const ch of String(s).normalize('NFC')) {
      if (REPLACE[ch] !== undefined) {
        const rep = REPLACE[ch];
        out += (/^\d+\/\d+$/.test(rep) && /\d$/.test(out) ? ' ' : '') + rep;   // 2⅝ -> 2 5/8
        continue;
      }
      const code = ch.codePointAt(0);
      if (code === 9 || code === 10) { out += ' '; continue; }
      if (code >= 32 && code <= 126) { out += ch; continue; }
      if (code >= 160 && code <= 255) { out += ch; continue; }
      // Try stripping accents (e.g. letters from other Latin scripts).
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      if (base !== ch && [...base].every(c => c.codePointAt(0) < 256)) out += base;
      // Otherwise (emoji etc.) drop it.
    }
    return out.replace(/ {2,}/g, ' ').trim();
  }

  function build(recipes, settings) {
    const { jsPDF } = window.jspdf;
    const page = PAGES[(settings && settings.pageSize) || 'letter'] || PAGES.letter;
    const doc = new jsPDF({ unit: 'pt', format: page.format, compress: true });
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = page.margin;
    const S = page.scale;
    const left = M, right = W - M, width = right - left;
    const top = M + 6 * S, bottom = H - M - 14 * S;
    const footer = clean(settings && settings.footer);

    let y = top;
    let currentTitle = '';

    function setFont(family, style, size, color) {
      doc.setFont(family, style);
      doc.setFontSize(size * S);
      doc.setTextColor.apply(doc, color || INK);
    }
    const lh = size => size * S * 1.38;

    function frame() {
      const inset = Math.min(18, M * 0.55);
      doc.setDrawColor.apply(doc, RULE);
      doc.setLineWidth(1);
      doc.roundedRect(inset, inset, W - inset * 2, H - inset * 2, 8 * S, 8 * S, 'S');
      doc.setFillColor.apply(doc, ACCENT);
      doc.rect(inset, inset, W - inset * 2, 5 * S, 'F');
    }

    function newPage(continued) {
      doc.addPage();
      frame();
      y = top;
      if (continued && currentTitle) {
        setFont('helvetica', 'italic', 9, MUTED);
        doc.text(currentTitle + ' (continued)', left, y);
        y += lh(9) + 6 * S;
      }
    }

    function ensure(h) { if (y + h > bottom) newPage(true); }

    function wrap(text, w) { return doc.splitTextToSize(text, w); }

    function sectionHeading(label) {
      ensure(lh(13) + lh(10.5) * 2 + 14 * S);
      y += 14 * S;
      setFont('helvetica', 'bold', 10.5, ACCENT);
      doc.setCharSpace(1.2 * S);
      doc.text(label.toUpperCase(), left, y);
      doc.setCharSpace(0);
      y += 5 * S;
      doc.setDrawColor.apply(doc, RULE);
      doc.setLineWidth(0.8);
      doc.line(left, y, right, y);
      y += lh(10.5) + 1 * S;
    }

    function isGroup(s) { return /:$/.test(s) && s.length < 70; }

    function measureIngredient(item, colW) {
      const size = 10.5;
      if (isGroup(item)) { setFont('helvetica', 'bold', size); return wrap(item, colW).length * lh(size) + 4 * S; }
      setFont('helvetica', 'normal', size);
      return wrap(item, colW - 12 * S).length * lh(size) + 2 * S;
    }

    function drawIngredient(item, x, colW) {
      const size = 10.5;
      if (isGroup(item)) {
        y += 4 * S;
        setFont('helvetica', 'bold', size, INK);
        wrap(item, colW).forEach(line => { doc.text(line, x, y); y += lh(size); });
        return;
      }
      setFont('helvetica', 'normal', size, INK);
      const lines = wrap(item, colW - 12 * S);
      doc.setFillColor.apply(doc, ACCENT);
      doc.circle(x + 2.5 * S, y - 3.4 * S, 1.6 * S, 'F');
      lines.forEach(line => { doc.text(line, x + 12 * S, y); y += lh(size); });
      y += 2 * S;
    }

    function drawRecipe(r, first) {
      if (!first) doc.addPage();
      frame();
      y = top;
      currentTitle = clean(r.title) || 'Untitled recipe';

      // --- Header (with optional photo on the right) ---
      let photo = null;
      if (r.photo) {
        try {
          const p = doc.getImageProperties(r.photo);
          const maxW = width * 0.36, maxH = 150 * S;
          const k = Math.min(maxW / p.width, maxH / p.height);
          photo = { w: p.width * k, h: p.height * k, fmt: (p.fileType || 'JPEG').toUpperCase() };
        } catch (e) { photo = null; }
      }
      const headW = photo ? width - photo.w - 16 * S : width;
      const headTop = y;

      const kicker = [r.category, ...(r.tags || [])].map(clean).filter(Boolean).join('  ·  ');
      if (kicker) {
        setFont('helvetica', 'bold', 8.5, ACCENT);
        doc.setCharSpace(1 * S);
        wrap(kicker.toUpperCase(), headW).slice(0, 2).forEach(line => { doc.text(line, left, y); y += lh(8.5); });
        doc.setCharSpace(0);
        y += 4 * S;
      }

      setFont('times', 'bold', 26, INK);
      y += 18 * S;
      wrap(currentTitle, headW).forEach(line => { doc.text(line, left, y); y += lh(26) * 0.85; });
      y += 2 * S;

      const desc = clean(r.description);
      if (desc) {
        setFont('times', 'italic', 12, MUTED);
        wrap(desc, headW).forEach(line => { doc.text(line, left, y); y += lh(12); });
        y += 2 * S;
      }

      if (photo) {
        doc.addImage(r.photo, photo.fmt === 'PNG' ? 'PNG' : 'JPEG', right - photo.w, headTop - 4 * S, photo.w, photo.h);
        y = Math.max(y, headTop + photo.h + 6 * S);
      }

      // --- Meta strip ---
      const meta = [
        ['Serves', r.servings], ['Prep', r.prepTime], ['Cook', r.cookTime], ['Total', r.totalTime]
      ].map(([k, v]) => [k, clean(v)]).filter(([, v]) => v);
      if (meta.length) {
        y += 4 * S;
        const boxH = 30 * S;
        ensure(boxH + 8 * S);
        doc.setFillColor.apply(doc, PAPER);
        doc.roundedRect(left, y, width, boxH, 4 * S, 4 * S, 'F');
        const cell = width / meta.length;
        meta.forEach(([k, v], i) => {
          const cx = left + cell * i + 10 * S;
          setFont('helvetica', 'bold', 7.5, MUTED);
          doc.text(k.toUpperCase(), cx, y + 11 * S);
          setFont('helvetica', 'normal', 10, INK);
          doc.text(wrap(v, cell - 16 * S)[0], cx, y + 23 * S);
        });
        y += boxH + 6 * S;
      }

      // --- Ingredients (two columns on full pages when it fits) ---
      const ingredients = (r.ingredients || []).map(clean).filter(Boolean);
      if (ingredients.length) {
        sectionHeading('Ingredients');
        const gap = 22 * S;
        const colW = (width - gap) / 2;
        const twoCols = S === 1 && ingredients.length >= 6 && !ingredients.some(isGroup);
        if (twoCols) {
          const heights = ingredients.map(i => measureIngredient(i, colW));
          const total = heights.reduce((a, b) => a + b, 0);
          let acc = 0, split = ingredients.length;
          for (let i = 0; i < heights.length; i++) { acc += heights[i]; if (acc >= total / 2) { split = i + 1; break; } }
          const leftH = heights.slice(0, split).reduce((a, b) => a + b, 0);
          const rightH = total - leftH;
          if (y + Math.max(leftH, rightH) <= bottom) {
            const startY = y;
            ingredients.slice(0, split).forEach(i => drawIngredient(i, left, colW));
            const endLeft = y;
            y = startY;
            ingredients.slice(split).forEach(i => drawIngredient(i, left + colW + gap, colW));
            y = Math.max(endLeft, y);
          } else {
            ingredients.forEach(i => { ensure(measureIngredient(i, width)); drawIngredient(i, left, width); });
          }
        } else {
          ingredients.forEach(i => { ensure(measureIngredient(i, width)); drawIngredient(i, left, width); });
        }
      }

      // --- Instructions ---
      const steps = (r.steps || []).map(clean).filter(Boolean);
      if (steps.length) {
        y += 4 * S;
        sectionHeading('Instructions');
        let n = 0;
        const indent = 24 * S;
        steps.forEach(step => {
          const size = 10.5;
          if (isGroup(step)) {
            setFont('helvetica', 'bold', size, INK);
            const lines = wrap(step, width);
            ensure(lines.length * lh(size) + 6 * S);
            y += 4 * S;
            lines.forEach(line => { doc.text(line, left, y); y += lh(size); });
            return;
          }
          n++;
          const part = RecipeParser.splitStep(step);   // "Title (5 min): text"
          setFont('helvetica', 'normal', size, INK);
          const lines = wrap(part ? part.text : step, width - indent);
          ensure((Math.min(lines.length, 3) + (part ? 1 : 0)) * lh(size));
          setFont('times', 'bold', 13, ACCENT);
          doc.text(String(n), left + 6 * S, y + 0.5 * S, { align: 'center' });
          if (part) {
            setFont('helvetica', 'bold', size, INK);
            const title = wrap(part.title, width - indent)[0];
            doc.text(title, left + indent, y);
            if (part.time) {
              const x = left + indent + doc.getTextWidth(title) + 8 * S;
              setFont('helvetica', 'bold', 8.5, ACCENT);
              const label = clean(part.time);
              const w = doc.getTextWidth(label) + 10 * S;
              doc.setFillColor.apply(doc, PAPER);
              doc.roundedRect(x, y - 8 * S, w, 11 * S, 5.5 * S, 5.5 * S, 'F');
              doc.text(label, x + 5 * S, y);
            }
            y += lh(size);
          }
          setFont('helvetica', 'normal', size, INK);
          lines.forEach((line, idx) => {
            if (idx > 0) ensure(lh(size));
            doc.text(line, left + indent, y);
            y += lh(size);
          });
          y += 5 * S;
        });
      }

      // --- Notes ---
      const noteLines = (r.notes || '').split('\n').map(clean).filter(Boolean);
      if (noteLines.length) {
        y += 4 * S;
        sectionHeading('Notes');
        noteLines.forEach(line => {
          const size = 10;
          const bullet = /^[-*]\s+/.test(line);
          const text = line.replace(/^[-*]\s+/, '');
          const bold = !bullet && /:$/.test(text) && text.length < 60;
          setFont('helvetica', bold ? 'bold' : 'normal', size, bold ? INK : [70, 60, 54]);
          const x = bullet ? left + 12 * S : left;
          const lines = wrap(text, right - x);
          ensure(lh(size));
          if (bullet) {
            doc.setFillColor.apply(doc, MUTED);
            doc.circle(left + 2.5 * S, y - 3.2 * S, 1.4 * S, 'F');
          }
          lines.forEach((l, idx) => { if (idx) ensure(lh(size)); doc.text(l, x, y); y += lh(size); });
          y += 3 * S;
        });
      }

      const source = clean(r.source);
      if (source) {
        y += 6 * S;
        setFont('helvetica', 'italic', 9, MUTED);
        const lines = wrap('Source: ' + source, width);
        ensure(lines.length * lh(9));
        lines.forEach(l => { doc.text(l, left, y); y += lh(9); });
      }
    }

    recipes.forEach((r, i) => drawRecipe(r, i === 0));

    // Footer on every page.
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      setFont('helvetica', 'normal', 8, MUTED);
      const fy = H - Math.min(18, M * 0.55) - 8 * S;
      if (footer) doc.text(footer, left, fy);
      if (total > 1) doc.text(p + ' / ' + total, right, fy, { align: 'right' });
    }
    return doc;
  }

  function filename(recipes) {
    const base = recipes.length === 1
      ? (recipes[0].title || 'recipe')
      : 'recipes-' + new Date().toISOString().slice(0, 10);
    return clean(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) + '.pdf';
  }

  window.RecipePDF = { build, filename, clean };
})();
