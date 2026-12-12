/* Draws a recipe as a picture (a tall phone-friendly card) on a canvas. */
(function () {
  'use strict';

  const W = 1080;            // good width for phones and messaging apps
  const PAD = 72;
  const INNER = W - PAD * 2;
  const C = {
    accent: '#a8462f', ink: '#2a221e', muted: '#76695f',
    card: '#fffdf8', soft: '#f8efe1', rule: '#e6d6bf', note: '#4a3f38'
  };
  const SERIF = 'Georgia, "Iowan Old Style", "Times New Roman", serif';
  const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const MAX_PIXELS = 16000000; // iPhones refuse canvases bigger than ~16.7M pixels

  function isGroup(s) { return /:$/.test(s) && s.length < 70; }

  function loadImage(src) {
    return new Promise(resolve => {
      if (!src) return resolve(null);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function wrap(ctx, text, width) {
    const out = [];
    String(text).split('\n').forEach(para => {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      words.forEach(word => {
        const test = line ? line + ' ' + word : word;
        if (ctx.measureText(test).width <= width) { line = test; return; }
        if (line) out.push(line);
        // A single word wider than the line: break it up.
        while (ctx.measureText(word).width > width) {
          let i = word.length;
          while (i > 1 && ctx.measureText(word.slice(0, i)).width > width) i--;
          out.push(word.slice(0, i));
          word = word.slice(i);
        }
        line = word;
      });
      if (line) out.push(line);
    });
    return out;
  }

  // Lays out the card. With draw=false it only measures and returns the height.
  function layout(ctx, r, photo, settings, draw) {
    let y = 0;
    const font = (style, size, family) => { ctx.font = `${style} ${size}px ${family}`; };
    const text = (s, x, yy, color, align) => {
      if (!draw) return;
      ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.fillText(s, x, yy);
    };
    const spaced = (on) => { if ('letterSpacing' in ctx) ctx.letterSpacing = on ? '3px' : '0px'; };

    // Accent bar
    if (draw) { ctx.fillStyle = C.accent; ctx.fillRect(0, 0, W, 16); }
    y = 16;

    // Photo, cropped to fill
    if (photo) {
      const ph = Math.round(W * 0.62);
      if (draw) {
        const k = Math.max(W / photo.width, ph / photo.height);
        const sw = W / k, sh = ph / k;
        ctx.drawImage(photo, (photo.width - sw) / 2, (photo.height - sh) / 2, sw, sh, 0, y, W, ph);
      }
      y += ph;
    }
    y += 64;

    // Category / tags
    const kicker = [r.category, ...(r.tags || [])].filter(Boolean).join('  ·  ').toUpperCase();
    if (kicker) {
      font('700', 24, SANS); spaced(true);
      wrap(ctx, kicker, INNER).slice(0, 2).forEach(l => { text(l, PAD, y + 20, C.accent); y += 34; });
      spaced(false);
      y += 14;
    }

    // Title
    font('700', 68, SERIF);
    wrap(ctx, r.title || 'Untitled recipe', INNER).forEach(l => { y += 62; text(l, PAD, y, C.ink); y += 16; });
    y += 12;

    // Description
    if (r.description) {
      font('italic', 34, SERIF);
      wrap(ctx, r.description, INNER).forEach(l => { y += 30; text(l, PAD, y, C.muted); y += 16; });
      y += 18;
    }

    // Times / servings strip
    const meta = [['Serves', r.servings], ['Prep', r.prepTime], ['Cook', r.cookTime], ['Total', r.totalTime]]
      .filter(([, v]) => v);
    if (meta.length) {
      y += 12;
      const perRow = meta.length > 2 && meta.some(([, v]) => v.length > 12) ? 2 : meta.length;
      const rows = Math.ceil(meta.length / perRow);
      const cellW = INNER / perRow, cellH = 104;
      if (draw) {
        ctx.fillStyle = C.soft;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(PAD, y, INNER, cellH * rows, 18); else ctx.rect(PAD, y, INNER, cellH * rows);
        ctx.fill();
      }
      meta.forEach(([k, v], i) => {
        const cx = PAD + (i % perRow) * cellW + 28;
        const cy = y + Math.floor(i / perRow) * cellH;
        font('700', 21, SANS); spaced(true);
        text(k.toUpperCase(), cx, cy + 40, C.muted);
        spaced(false);
        font('600', 32, SANS);
        text(wrap(ctx, v, cellW - 40)[0] || '', cx, cy + 80, C.ink);
      });
      y += cellH * rows + 16;
    }

    function heading(label) {
      y += 50;
      font('700', 25, SANS); spaced(true);
      text(label.toUpperCase(), PAD, y, C.accent);
      spaced(false);
      y += 18;
      if (draw) { ctx.fillStyle = C.rule; ctx.fillRect(PAD, y, INNER, 2); }
      y += 22;
    }

    // Ingredients
    const ingredients = (r.ingredients || []).filter(Boolean);
    if (ingredients.length) {
      heading('Ingredients');
      ingredients.forEach(item => {
        if (isGroup(item)) {
          font('700', 32, SANS);
          y += 14;
          wrap(ctx, item, INNER).forEach(l => { y += 32; text(l, PAD, y, C.ink); y += 14; });
          return;
        }
        font('400', 32, SANS);
        const lines = wrap(ctx, item, INNER - 36);
        if (draw) {
          ctx.fillStyle = C.accent;
          ctx.beginPath(); ctx.arc(PAD + 8, y + 22, 6, 0, Math.PI * 2); ctx.fill();
        }
        lines.forEach(l => { y += 32; text(l, PAD + 36, y, C.ink); y += 13; });
        y += 6;
      });
    }

    // Instructions
    const steps = (r.steps || []).filter(Boolean);
    if (steps.length) {
      heading('Instructions');
      let n = 0;
      steps.forEach(step => {
        if (isGroup(step)) {
          font('700', 32, SANS);
          y += 14;
          wrap(ctx, step, INNER).forEach(l => { y += 32; text(l, PAD, y, C.ink); y += 14; });
          y += 6;
          return;
        }
        n++;
        const part = RecipeParser.splitStep(step);   // "Title (5 min): text"
        if (draw) {
          ctx.fillStyle = C.accent;
          ctx.beginPath(); ctx.arc(PAD + 24, y + 26, 24, 0, Math.PI * 2); ctx.fill();
          font('700', 26, SERIF);
          text(String(n), PAD + 24, y + 35, '#fff', 'center');
        }
        if (part) {
          font('700', 32, SANS);
          const titleLines = wrap(ctx, part.title, INNER - 76);
          titleLines.forEach((l, k) => {
            y += 34; text(l, PAD + 76, y, C.ink);
            if (part.time && k === titleLines.length - 1) {
              const x = PAD + 76 + ctx.measureText(l).width + 18;
              font('700', 24, SANS);
              const label = part.time;
              const w = ctx.measureText(label).width + 28;
              if (draw) {
                ctx.fillStyle = C.soft;
                ctx.beginPath();
                if (ctx.roundRect) ctx.roundRect(x, y - 27, w, 36, 18); else ctx.rect(x, y - 27, w, 36);
                ctx.fill();
              }
              text(label, x + 14, y, C.accent);
              font('700', 32, SANS);
            }
            y += 12;
          });
        }
        font('400', 32, SANS);
        wrap(ctx, part ? part.text : step, INNER - 76).forEach(l => { y += 34; text(l, PAD + 76, y, C.ink); y += 12; });
        y += 18;
      });
    }

    // Notes
    const notes = (r.notes || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (notes.length) {
      heading('Notes');
      notes.forEach(line => {
        const bullet = /^[-*•]\s+/.test(line);
        const t = line.replace(/^[-*•]\s+/, '');
        const bold = !bullet && /:$/.test(t) && t.length < 60;
        font(bold ? '700' : '400', 30, SANS);
        const x = bullet ? PAD + 32 : PAD;
        if (bullet && draw) {
          ctx.fillStyle = C.muted;
          ctx.beginPath(); ctx.arc(PAD + 7, y + 21, 5, 0, Math.PI * 2); ctx.fill();
        }
        wrap(ctx, t, W - PAD - x).forEach(l => { y += 30; text(l, x, y, bold ? C.ink : C.note); y += 12; });
        y += 6;
      });
    }

    if (r.source) {
      y += 30;
      font('italic', 26, SANS);
      wrap(ctx, 'Source: ' + r.source, INNER).forEach(l => { y += 26; text(l, PAD, y, C.muted); y += 10; });
    }

    // Footer
    y += 56;
    if (draw) { ctx.fillStyle = C.rule; ctx.fillRect(PAD, y, INNER, 2); }
    y += 50;
    font('400', 24, SANS);
    const footer = (settings && settings.footer) || '';
    if (footer) text(footer, PAD, y, C.muted);
    font('700', 24, SERIF);
    text('Recipe Box', W - PAD, y, C.accent, 'right');
    y += 50;
    return y;
  }

  async function render(recipe, settings) {
    const photo = await loadImage(recipe.photo);
    const measure = document.createElement('canvas').getContext('2d');
    const height = Math.ceil(layout(measure, recipe, photo, settings, false));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (W * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(W * scale);
    canvas.height = Math.floor(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = C.card;
    ctx.fillRect(0, 0, W, height);
    ctx.textBaseline = 'alphabetic';
    layout(ctx, recipe, photo, settings, true);
    // Photos compress far better as JPEG; text-only cards stay sharp as PNG.
    const type = photo ? 'image/jpeg' : 'image/png';
    const blob = await new Promise(res => canvas.toBlob(res, type, 0.9));
    return { blob, type, ext: photo ? 'jpg' : 'png', width: canvas.width, height: canvas.height };
  }

  window.RecipeImage = { render };
})();
