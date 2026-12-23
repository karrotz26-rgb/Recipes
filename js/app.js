/* Recipe Box: the app itself (views, import, editing, sharing). */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#app');

  const SETTINGS_KEY = 'recipe-box-settings';
  let settings = Object.assign({ footer: '', pageSize: 'letter' },
    JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));

  let recipes = [];
  let draft = null;              // a parsed import waiting to be reviewed
  const view = { q: '', filter: 'all', sort: 'recent' };
  let shownIds = [];             // what the list is currently showing

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function isGroup(s) { return /:$/.test(s) && s.length < 70; }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  async function load() {
    recipes = await RecipeDB.all();
  }

  function categories() {
    const set = new Map();
    recipes.forEach(r => {
      const c = (r.category || '').trim();
      if (c && !set.has(c.toLowerCase())) set.set(c.toLowerCase(), c);
    });
    return [...set.values()].sort((a, b) => a.localeCompare(b));
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function toText(r) {
    const out = ['# ' + (r.title || 'Untitled recipe')];
    if (r.description) out.push('', r.description);
    const meta = [['Serves', r.servings], ['Prep', r.prepTime], ['Cook', r.cookTime], ['Total', r.totalTime]]
      .filter(([, v]) => v).map(([k, v]) => k + ': ' + v);
    if (meta.length) out.push('', meta.join(' | '));
    if (r.ingredients && r.ingredients.length) {
      out.push('', '## Ingredients');
      r.ingredients.forEach(i => out.push(isGroup(i) ? '\n' + i : '- ' + i));
    }
    if (r.steps && r.steps.length) {
      out.push('', '## Instructions');
      let n = 0;
      r.steps.forEach(s => out.push(isGroup(s) ? '\n' + s : (++n) + '. ' + s));
    }
    if (r.notes) out.push('', '## Notes', r.notes);
    if (r.source) out.push('', 'Source: ' + r.source);
    return out.join('\n');
  }

  /* ---------- PDF ---------- */
  function makePdf(list) {
    const doc = RecipePDF.build(list, settings);
    return { blob: doc.output('blob'), name: RecipePDF.filename(list) };
  }

  async function sharePdf(list) {
    let pdf;
    try { pdf = makePdf(list); } catch (e) { console.error(e); toast('Sorry, the PDF could not be made.'); return; }
    const file = new File([pdf.blob], pdf.name, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: list.length === 1 ? list[0].title : 'Recipes' });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    downloadBlob(pdf.blob, pdf.name);
    toast('PDF downloaded. Attach it to an email or message to share.');
  }

  function downloadPdf(list) {
    try {
      const pdf = makePdf(list);
      downloadBlob(pdf.blob, pdf.name);
    } catch (e) { console.error(e); toast('Sorry, the PDF could not be made.'); }
  }

  /* ---------- picture card ---------- */
  const pictureDialog = $('#picture-dialog');
  let picture = null;   // { file, url }

  async function openPicture(r) {
    const frame = $('#picture-frame');
    frame.innerHTML = '<span class="muted">Making picture…</span>';
    $('#picture-share').disabled = true;
    $('#picture-save').disabled = true;
    pictureDialog.showModal();
    try {
      const img = await RecipeImage.render(r, settings);
      const name = RecipePDF.filename([r]).replace(/\.pdf$/, '.' + img.ext);
      if (picture) URL.revokeObjectURL(picture.url);
      picture = { file: new File([img.blob], name, { type: img.type }), url: URL.createObjectURL(img.blob), title: r.title };
      frame.innerHTML = `<img src="${picture.url}" alt="Recipe card for ${esc(r.title)}">`;
      const shareable = navigator.canShare && navigator.share && navigator.canShare({ files: [picture.file] });
      $('#picture-share').hidden = !shareable;
      $('#picture-share').disabled = false;
      $('#picture-save').disabled = false;
    } catch (e) {
      console.error(e);
      frame.innerHTML = '<span class="muted">Sorry, the picture could not be made.</span>';
    }
  }

  // Share happens on its own button press: phones only allow sharing
  // straight after a tap.
  $('#picture-share').addEventListener('click', async () => {
    if (!picture) return;
    try { await navigator.share({ files: [picture.file], title: picture.title }); }
    catch (e) { if (!e || e.name !== 'AbortError') downloadBlob(picture.file, picture.file.name); }
  });
  $('#picture-save').addEventListener('click', () => {
    if (picture) downloadBlob(picture.file, picture.file.name);
  });
  $('#picture-close').addEventListener('click', () => pictureDialog.close());

  /* ---------- list view ---------- */
  function matches(r, q) {
    if (!q) return true;
    const hay = [r.title, r.description, r.category, (r.tags || []).join(' '),
      (r.ingredients || []).join(' '), r.notes].join(' ').toLowerCase();
    return q.toLowerCase().split(/\s+/).every(w => hay.includes(w));
  }

  function renderList() {
    document.title = 'Recipe Box';
    if (!recipes.length) {
      app.innerHTML = `
        <section class="empty">
          <div class="empty-card">
            <h1>Your recipe box is empty</h1>
            <p>Add a family favourite by hand, or paste in a recipe Claude made for you.</p>
            <div class="empty-actions">
              <a class="btn btn-primary" href="#/new">+ Write a recipe</a>
              <button class="btn" type="button" data-act="import">Import from Claude</button>
            </div>
            <p class="muted small">Have a backup file? Use ⋯ → Restore from backup.</p>
          </div>
        </section>`;
      return;
    }

    const cats = categories();
    app.innerHTML = `
      <section class="toolbar">
        <input type="search" id="search" placeholder="Search recipes, ingredients, tags…" value="${esc(view.q)}" aria-label="Search recipes">
        <select id="sort" aria-label="Sort">
          <option value="recent">Newest first</option>
          <option value="az">A to Z</option>
          <option value="updated">Recently edited</option>
        </select>
      </section>
      <section class="chips" role="tablist" aria-label="Filter">
        <button class="chip" data-filter="all">All <span>${recipes.length}</span></button>
        <button class="chip" data-filter="fav">★ Favourites</button>
        ${cats.map(c => `<button class="chip" data-filter="cat:${esc(c)}">${esc(c)}</button>`).join('')}
      </section>
      <section class="grid" id="grid"></section>`;

    $('#sort').value = view.sort;
    $('#search').addEventListener('input', e => { view.q = e.target.value; drawGrid(); });
    $('#sort').addEventListener('change', e => { view.sort = e.target.value; drawGrid(); });
    app.querySelectorAll('.chip').forEach(ch => ch.addEventListener('click', () => {
      view.filter = ch.dataset.filter; drawGrid();
    }));
    drawGrid();
  }

  function drawGrid() {
    let list = recipes.filter(r => matches(r, view.q));
    if (view.filter === 'fav') list = list.filter(r => r.favorite);
    else if (view.filter.startsWith('cat:')) {
      const c = view.filter.slice(4).toLowerCase();
      list = list.filter(r => (r.category || '').trim().toLowerCase() === c);
    }
    if (view.sort === 'az') list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    else if (view.sort === 'updated') list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    else list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    shownIds = list.map(r => r.id);

    app.querySelectorAll('.chip').forEach(ch => ch.classList.toggle('active', ch.dataset.filter === view.filter));
    const grid = $('#grid');
    if (!list.length) { grid.innerHTML = '<p class="muted none">No recipes match.</p>'; return; }
    grid.innerHTML = list.map(r => {
      const times = [r.totalTime && ('⏱ ' + r.totalTime), r.servings && ('Serves ' + r.servings)].filter(Boolean).join(' · ');
      const initial = (r.title || '?').trim().charAt(0).toUpperCase();
      return `
        <a class="card" href="#/r/${encodeURIComponent(r.id)}">
          <div class="card-img ${r.photo ? '' : 'no-photo'}" ${r.photo ? `style="background-image:url('${r.photo}')"` : ''}>
            ${r.photo ? '' : `<span>${esc(initial)}</span>`}
            ${r.favorite ? '<b class="fav" aria-label="Favourite">★</b>' : ''}
          </div>
          <div class="card-body">
            ${r.category ? `<div class="kicker">${esc(r.category)}</div>` : ''}
            <h3>${esc(r.title || 'Untitled recipe')}</h3>
            ${times ? `<div class="muted small">${esc(times)}</div>` : ''}
          </div>
        </a>`;
    }).join('');
  }

  /* ---------- detail view ---------- */
  function renderDetail(id) {
    const r = recipes.find(x => x.id === id);
    if (!r) { app.innerHTML = '<p class="muted none">That recipe wasn\'t found. <a href="#/">Back to the box</a></p>'; return; }
    document.title = (r.title || 'Recipe') + ' · Recipe Box';
    const meta = [['Serves', r.servings], ['Prep', r.prepTime], ['Cook', r.cookTime], ['Total', r.totalTime]].filter(([, v]) => v);
    let n = 0;
    const canShareFiles = !!(navigator.canShare && navigator.share);

    app.innerHTML = `
      <div class="detail-actions no-print">
        <a href="#/" class="btn btn-ghost" aria-label="All recipes">← <span class="hide-sm">All recipes</span></a>
        <div class="spacer"></div>
        <button class="btn btn-primary" data-act="picture">Share picture</button>
        <button class="btn" data-act="share" title="${canShareFiles ? 'Share as a PDF' : 'Download a PDF'}">PDF</button>
        <button class="btn btn-icon" data-act="fav" aria-label="Favourite" title="Favourite">${r.favorite ? '★' : '☆'}</button>
        <button class="btn btn-icon" data-act="more" aria-label="More" title="More">⋯</button>
        <div class="menu menu-detail" id="detail-menu" hidden>
          <button type="button" data-act="edit">Edit</button>
          <button type="button" data-act="copy">Copy as text</button>
          <button type="button" data-act="download">Download PDF</button>
          <button type="button" data-act="print">Print</button>
          <button type="button" data-act="duplicate">Duplicate</button>
          <button type="button" data-act="delete" class="danger">Delete</button>
        </div>
      </div>
      <article class="recipe">
        ${r.photo ? `<img class="recipe-photo" src="${r.photo}" alt="">` : ''}
        <header>
          ${(r.category || (r.tags && r.tags.length)) ? `<div class="kicker">${esc([r.category, ...(r.tags || [])].filter(Boolean).join(' · '))}</div>` : ''}
          <h1>${esc(r.title || 'Untitled recipe')}</h1>
          ${r.description ? `<p class="lede">${esc(r.description)}</p>` : ''}
        </header>
        ${meta.length ? `<dl class="meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
        <div class="recipe-cols">
          ${r.ingredients && r.ingredients.length ? `
          <section class="ingredients">
            <h2>Ingredients</h2>
            <ul>${r.ingredients.map((i, idx) => isGroup(i)
              ? `<li class="group">${esc(i)}</li>`
              : `<li><label><input type="checkbox" data-i="${idx}"> <span>${esc(i)}</span></label></li>`).join('')}</ul>
          </section>` : ''}
          ${r.steps && r.steps.length ? `
          <section class="steps">
            <h2>Instructions</h2>
            <ol>${r.steps.map(s => isGroup(s)
              ? `<li class="group">${esc(s)}</li>`
              : `<li><span class="num">${++n}</span>${stepHtml(s)}</li>`).join('')}</ol>
          </section>` : ''}
        </div>
        ${r.notes ? `<section class="notes"><h2>Notes</h2>${notesHtml(r.notes)}</section>` : ''}
        ${r.source ? `<p class="source">Source: ${esc(r.source)}</p>` : ''}
      </article>`;

    const menu = $('#detail-menu');
    app.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async e => {
      const act = b.dataset.act;
      if (act === 'more') { e.stopPropagation(); menu.hidden = !menu.hidden; return; }
      menu.hidden = true;
      if (act === 'picture') openPicture(r);
      else if (act === 'share') sharePdf([r]);
      else if (act === 'download') downloadPdf([r]);
      else if (act === 'print') window.print();
      else if (act === 'edit') location.hash = '#/edit/' + encodeURIComponent(r.id);
      else if (act === 'fav') {
        const saved = await RecipeDB.put(Object.assign({}, r, { favorite: !r.favorite }));
        await load(); renderDetail(saved.id);
      } else if (act === 'copy') {
        try { await navigator.clipboard.writeText(toText(r)); toast('Recipe copied as text.'); }
        catch (err) { toast('Copying isn\'t allowed here.'); }
      } else if (act === 'duplicate') {
        const copy = Object.assign({}, r, { title: r.title + ' (copy)', favorite: false });
        delete copy.id; delete copy.createdAt;
        const saved = await RecipeDB.put(copy);
        await load();
        location.hash = '#/edit/' + encodeURIComponent(saved.id);
      } else if (act === 'delete') {
        if (!confirm('Delete "' + (r.title || 'this recipe') + '"? This can\'t be undone.')) return;
        await RecipeDB.remove(r.id);
        await load();
        toast('Recipe deleted.');
        location.hash = '#/';
      }
    }));
    app.querySelectorAll('.ingredients input[type=checkbox]').forEach(cb =>
      cb.addEventListener('change', () => cb.closest('li').classList.toggle('done', cb.checked)));
  }

  // "Heat the iron (5 min): Preheat..." shows the title in bold with the time beside it.
  function stepHtml(step) {
    const part = RecipeParser.splitStep(step);
    if (!part) return `<p>${esc(step)}</p>`;
    return `<p><span class="step-title">${esc(part.title)}</span>${part.time ? `<span class="step-time">${esc(part.time)}</span>` : ''}<br>${esc(part.text)}</p>`;
  }

  function notesHtml(notes) {
    const lines = notes.split('\n');
    let html = '', inList = false;
    lines.forEach(l => {
      const t = l.trim();
      if (!t) { if (inList) { html += '</ul>'; inList = false; } return; }
      if (/^[-*•]\s+/.test(t)) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += `<li>${esc(t.replace(/^[-*•]\s+/, ''))}</li>`;
      } else {
        if (inList) { html += '</ul>'; inList = false; }
        html += /:$/.test(t) && t.length < 60 ? `<h3>${esc(t)}</h3>` : `<p>${esc(t)}</p>`;
      }
    });
    if (inList) html += '</ul>';
    return html;
  }

  /* ---------- edit view ---------- */
  function renderEdit(id) {
    let r;
    let isNew = false;
    if (id) {
      r = recipes.find(x => x.id === id);
      if (!r) { app.innerHTML = '<p class="muted none">That recipe wasn\'t found. <a href="#/">Back</a></p>'; return; }
    } else if (draft) {
      r = draft; isNew = true;
    } else {
      r = RecipeParser.emptyRecipe(); isNew = true;
    }
    const fromImport = isNew && draft === r;
    document.title = (isNew ? 'New recipe' : 'Edit ' + (r.title || 'recipe')) + ' · Recipe Box';
    let photo = r.photo || '';
    const cats = categories();

    app.innerHTML = `
      <form class="editor" id="editor" autocomplete="off">
        <div class="editor-head">
          <h1>${fromImport ? 'Check the imported recipe' : isNew ? 'New recipe' : 'Edit recipe'}</h1>
          ${fromImport ? '<p class="muted">Here\'s what was found. Fix anything that landed in the wrong box, then save.</p>' : ''}
        </div>
        <label class="field"><span>Title *</span>
          <input name="title" required value="${esc(r.title)}" placeholder="Grandma's apple pie"></label>
        <label class="field"><span>Short description</span>
          <textarea name="description" rows="2" placeholder="Flaky crust, cinnamon apples, the one everyone asks for.">${esc(r.description)}</textarea></label>

        <div class="row">
          <label class="field"><span>Category</span>
            <input name="category" list="cat-list" value="${esc(r.category)}" placeholder="Dessert">
            <datalist id="cat-list">${['Breakfast', 'Lunch', 'Dinner', 'Side', 'Soup', 'Salad', 'Dessert', 'Baking', 'Snack', 'Drink', ...cats]
              .filter((c, i, a) => a.findIndex(x => x.toLowerCase() === c.toLowerCase()) === i)
              .map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
          <label class="field"><span>Tags (comma separated)</span>
            <input name="tags" value="${esc((r.tags || []).join(', '))}" placeholder="holiday, vegetarian"></label>
        </div>
        <div class="row row-4">
          <label class="field"><span>Serves / makes</span><input name="servings" value="${esc(r.servings)}" placeholder="4"></label>
          <label class="field"><span>Prep time</span><input name="prepTime" value="${esc(r.prepTime)}" placeholder="15 min"></label>
          <label class="field"><span>Cook time</span><input name="cookTime" value="${esc(r.cookTime)}" placeholder="45 min"></label>
          <label class="field"><span>Total time</span><input name="totalTime" value="${esc(r.totalTime)}" placeholder="1 hr"></label>
        </div>

        <label class="field"><span>Ingredients <em>one per line. End a line with a colon for a subheading, like "For the sauce:"</em></span>
          <textarea name="ingredients" rows="10" placeholder="2 cups flour&#10;1 tsp salt&#10;For the filling:&#10;6 apples, sliced">${esc((r.ingredients || []).join('\n'))}</textarea></label>
        <label class="field"><span>Instructions <em>one step per line; numbers are added for you</em></span>
          <textarea name="steps" rows="10" placeholder="Heat the oven to 375°F.&#10;Mix the dry ingredients…">${esc((r.steps || []).join('\n'))}</textarea></label>
        <label class="field"><span>Notes <em>tips, substitutions, who it came from</em></span>
          <textarea name="notes" rows="4">${esc(r.notes)}</textarea></label>
        <label class="field"><span>Source</span>
          <input name="source" value="${esc(r.source)}" placeholder="Claude, Aunt Linda, a website…"></label>

        <div class="field">
          <span>Photo</span>
          <div class="photo-edit">
            <div class="photo-preview" id="photo-preview"></div>
            <div>
              <label class="btn btn-small file-btn">Choose photo<input type="file" accept="image/*" id="photo-input" hidden></label>
              <button type="button" class="btn btn-small btn-ghost" id="photo-remove">Remove</button>
            </div>
          </div>
        </div>

        <div class="editor-actions">
          <button type="button" class="btn btn-ghost" id="cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save recipe</button>
        </div>
      </form>`;

    const preview = $('#photo-preview');
    function showPhoto() {
      preview.innerHTML = photo ? `<img src="${photo}" alt="">` : '<span class="muted small">No photo</span>';
      $('#photo-remove').hidden = !photo;
    }
    showPhoto();
    $('#photo-input').addEventListener('change', async e => {
      const f = e.target.files[0];
      if (!f) return;
      try { photo = await resizeImage(f, 1200, 0.82); showPhoto(); }
      catch (err) { toast('That image couldn\'t be read.'); }
    });
    $('#photo-remove').addEventListener('click', () => { photo = ''; showPhoto(); });
    $('#cancel').addEventListener('click', () => {
      draft = null;
      location.hash = isNew ? '#/' : '#/r/' + encodeURIComponent(r.id);
    });

    $('#editor').addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const lines = name => String(f.get(name) || '').split('\n').map(s => RecipeParser.toFractions(s.trim())).filter(Boolean);
      const updated = Object.assign({}, isNew ? {} : r, {
        title: String(f.get('title')).trim(),
        description: String(f.get('description')).trim(),
        category: String(f.get('category')).trim(),
        tags: String(f.get('tags')).split(',').map(s => s.trim()).filter(Boolean),
        servings: String(f.get('servings')).trim(),
        prepTime: String(f.get('prepTime')).trim(),
        cookTime: String(f.get('cookTime')).trim(),
        totalTime: String(f.get('totalTime')).trim(),
        ingredients: lines('ingredients'),
        steps: RecipeParser.tidySteps(lines('steps')),
        notes: RecipeParser.toFractions(String(f.get('notes')).trim()),
        source: String(f.get('source')).trim(),
        photo,
        favorite: !!r.favorite
      });
      if (isNew) { delete updated.id; delete updated.createdAt; }
      try {
        const saved = await RecipeDB.put(updated);
        draft = null;
        await load();
        toast('Saved.');
        location.hash = '#/r/' + encodeURIComponent(saved.id);
      } catch (err) {
        console.error(err);
        toast('Couldn\'t save. Your browser may be out of storage space.');
      }
    });
  }

  function resizeImage(file, max, quality) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  /* ---------- import ---------- */
  const importDialog = $('#import-dialog');

  function openImport() {
    $('#import-text').value = '';
    pastedUrl = ''; pastedName = '';
    $('#import-files').value = '';
    importDialog.showModal();
    setTimeout(() => $('#import-text').focus(), 30);
  }

  /* Pasting. Some apps (including Claude's copy button) put formatted
     text on the clipboard; turn that into plain lines the importer reads. */
  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,img,svg,iframe,object,embed,video,audio,link,meta,button,input').forEach(n => n.remove());
    doc.querySelectorAll('*').forEach(el => [...el.attributes].forEach(a => el.removeAttribute(a.name)));
    // Put the list number or bullet in front of the item's first words
    // (not on a line of its own when the item holds several blocks).
    const mark = (li, label) => {
      const walker = doc.createTreeWalker(li, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
      const first = walker.nextNode();
      if (first) first.nodeValue = label + first.nodeValue.replace(/^\s+/, ''); else li.prepend(label);
    };
    doc.querySelectorAll('ol').forEach(ol => [...ol.children].filter(c => c.tagName === 'LI').forEach((li, i) => mark(li, (i + 1) + '. ')));
    doc.querySelectorAll('ul > li').forEach(li => mark(li, '• '));
    // innerText gives proper line breaks, but only for text that's on the page.
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;white-space:normal';
    box.append(...doc.body.childNodes);
    document.body.appendChild(box);
    const text = box.innerText;
    box.remove();
    return text.replace(/\n{3,}/g, '\n\n').trim();
  }

  function insertText(el, text) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.focus();
  }

  // Reads a file (or clipboard blob) as recipe text: PDFs through the PDF
  // reader, web pages through htmlToText, anything else as plain text.
  async function blobToRecipeText(blob, name) {
    name = name || '';
    const type = (blob.type || '').toLowerCase();
    if (type === 'application/pdf' || /\.pdf$/i.test(name)) {
      const pdf = await RecipePDFImport.extract(blob);
      return { text: pdf.text, url: pdf.url };
    }
    if (type.startsWith('image/') || type.startsWith('video/') || type.startsWith('audio/')) return { text: '' };
    const raw = await blob.text();
    if (/\u0000/.test(raw.slice(0, 2000))) return { text: '' };        // not a text file
    if (type === 'text/html' || /\.html?$/i.test(name)) return { text: htmlToText(raw) };
    return { text: raw };
  }

  let pastedUrl = '';   // web address found in a pasted PDF, used as the source
  let pastedName = '';  // name of a pasted file, used as the title if none is found

  async function pasteFiles(files, box) {
    for (const f of files) {
      try {
        toast('Reading pasted file…');
        const res = await blobToRecipeText(f, f.name);
        if (res.text && res.text.trim()) {
          box.value = res.text.trim();
          pastedUrl = res.url || '';
          pastedName = (f.name || '').replace(/\.[a-z0-9]{1,8}$/i, '').trim();
          box.focus(); box.scrollTop = 0;
          toast('Pasted. Tap Continue.');
          return true;
        }
      } catch (err) { console.error(err); }
    }
    toast('That pasted item has no text the app can read.');
    return false;
  }

  function filesFrom(dt) {
    if (!dt) return [];
    const list = [...(dt.files || [])];
    if (!list.length && dt.items) {
      [...dt.items].forEach(it => { if (it.kind === 'file') { const f = it.getAsFile(); if (f) list.push(f); } });
    }
    return list;
  }

  function handlePaste(e, dt) {
    if (!dt) return;
    const plain = dt.getData('text/plain');
    if (plain && plain.trim()) return;               // ordinary text paste
    const html = dt.getData('text/html');
    const files = filesFrom(dt);
    if (!html && !files.length) return;
    e.preventDefault();
    if (html && html.trim()) insertText(e.target, htmlToText(html));
    else pasteFiles(files, e.target);
  }

  // Claude's copy button can put the recipe on the clipboard as a file.
  $('#import-text').addEventListener('paste', e => handlePaste(e, e.clipboardData));
  $('#import-text').addEventListener('beforeinput', e => {
    if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop' || e.inputType === 'insertReplacementText') handlePaste(e, e.dataTransfer);
  });
  $('#import-text').addEventListener('drop', e => handlePaste(e, e.dataTransfer));

  $('#paste-btn').addEventListener('click', async () => {
    const box = $('#import-text');
    try {
      let text = '';
      if (navigator.clipboard && navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        const blobs = [];
        for (const item of items) for (const type of item.types) blobs.push({ type, get: () => item.getType(type) });
        const pick = async re => { for (const b of blobs) if (re.test(b.type)) return b.get(); return null; };
        const plain = await pick(/^text\/plain$/);
        if (plain) text = await plain.text();
        if (!text.trim()) { const h = await pick(/^text\/html$/); if (h) text = htmlToText(await h.text()); }
        if (!text.trim()) {
          // Anything else that's a file: a PDF, Markdown, JSON…
          const other = await pick(/^(application\/pdf|text\/.+|application\/json)$/);
          if (other) { const res = await blobToRecipeText(other, ''); text = res.text || ''; pastedUrl = res.url || ''; }
        }
      } else if (navigator.clipboard && navigator.clipboard.readText) {
        text = await navigator.clipboard.readText();
      }
      if (!text.trim()) {
        box.focus();
        toast('Claude copied this as a file. Tap and hold in the box and choose Paste, or tap the suggestion above the keyboard.');
        return;
      }
      box.value = text.trim();
      box.focus();
      box.scrollTop = 0;
    } catch (e) {
      box.focus();
      toast('Tap and hold in the box, then choose Paste.');
    }
  });

  $('#copy-prompt').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#claude-prompt').textContent); toast('Copied. Paste it into Claude with your recipe request.'); }
    catch (e) { toast('Select the text and copy it manually.'); }
  });

  importDialog.addEventListener('close', async () => {
    if (importDialog.returnValue !== 'go') return;
    const texts = [];
    const pasted = $('#import-text').value.trim();
    if (pasted) texts.push(pasted);
    const sources = texts.map(() => pastedUrl);
    const names = texts.map(() => pastedName);
    pastedUrl = ''; pastedName = '';
    for (const file of $('#import-files').files) {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        toast('Reading PDF…');
        try {
          const pdf = await RecipePDFImport.extract(file);
          if (!pdf.text.trim()) { toast('That PDF has no readable text (it may be a scanned picture).'); continue; }
          texts.push(pdf.text);
          sources.push(pdf.url);
          names.push(file.name.replace(/\.pdf$/i, ''));
        } catch (e) {
          console.error(e);
          toast('That PDF couldn\'t be read.');
        }
      } else {
        try {
          const res = await blobToRecipeText(file, file.name);
          if (!res.text.trim()) { toast(file.name + ' isn\'t a recipe file the app can read.'); continue; }
          texts.push(res.text);
          sources.push(res.url || '');
          names.push(file.name.replace(/\.[a-z0-9]{1,8}$/i, ''));
        } catch (e) { toast(file.name + ' couldn\'t be read.'); }
      }
    }
    if (!texts.length) { toast('Paste a recipe or choose a file first.'); return; }

    let found = [];
    let backup = false;
    texts.forEach((t, i) => {
      const res = RecipeParser.parse(t);
      backup = backup || res.fromBackup;
      res.recipes.forEach(r => {
        addSourceSite(r, sources[i]);
        // No title in the text: use the file's name (if it isn't a generic one).
        if (!r.title && names[i] && !/^(recipe|untitled|document|text|paste|clipboard|image)\b/i.test(names[i])) r.title = names[i];
      });
      found.push(...res.recipes);
    });
    found = found.filter(r => r.title || r.ingredients.length || r.steps.length);
    if (!found.length) { toast('No recipe found in that text.'); return; }

    if (found.length === 1 && !backup) {
      draft = found[0];
      delete draft.id;
      location.hash = '#/new';
      if (location.hash === '#/new') route();
      return;
    }
    await saveImported(found, backup);
  });

  // Credit the website a printed recipe came from, e.g. "By Ali Slagle, NYT Cooking".
  function addSourceSite(r, url) {
    if (!url) return;
    let site = '';
    try { site = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return; }
    if (/nytimes\.com$/.test(site)) site = 'NYT Cooking';
    if (r.source && r.source.includes(site)) return;
    r.source = (r.source ? r.source + ', ' : '') + site + ' (' + url + ')';
  }

  async function saveImported(list, keepIds) {
    const now = new Date().toISOString();
    const ready = list.map(r => {
      const x = Object.assign({}, r);
      if (!keepIds || !x.id) x.id = RecipeDB.newId();
      x.createdAt = x.createdAt || now;
      x.updatedAt = now;
      if (!x.title) x.title = 'Untitled recipe';
      return x;
    });
    await RecipeDB.putMany(ready);
    await load();
    toast(`Added ${ready.length} recipe${ready.length === 1 ? '' : 's'}.`);
    location.hash = '#/';
    route();
  }

  /* ---------- backup / restore / settings ---------- */
  function backup() {
    const data = { app: 'recipe-box', version: 1, exportedAt: new Date().toISOString(), recipes };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(blob, 'recipe-box-backup-' + new Date().toISOString().slice(0, 10) + '.json');
  }

  $('#restore-file').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const res = RecipeParser.parse(await f.text());
      if (!res.recipes.length) { toast('No recipes found in that file.'); return; }
      if (!confirm(`Add ${res.recipes.length} recipe(s) from this backup? Recipes with the same ID will be replaced by the backup's version.`)) return;
      await saveImported(res.recipes, true);
    } catch (err) { console.error(err); toast('That file couldn\'t be read.'); }
  });

  const settingsDialog = $('#settings-dialog');
  function openSettings() {
    $('#set-footer').value = settings.footer || '';
    $('#set-page').value = settings.pageSize || 'letter';
    settingsDialog.showModal();
  }
  settingsDialog.addEventListener('close', () => {
    if (settingsDialog.returnValue !== 'save') return;
    settings = { footer: $('#set-footer').value.trim(), pageSize: $('#set-page').value };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    toast('Settings saved.');
  });

  /* ---------- top bar & menu ---------- */
  const menu = $('#menu');
  $('#btn-menu').addEventListener('click', e => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', () => {
    menu.hidden = true;
    const dm = $('#detail-menu'); if (dm) dm.hidden = true;
  });
  menu.addEventListener('click', e => {
    const act = e.target.dataset.action;
    if (!act) return;
    menu.hidden = true;
    if (act === 'backup') { if (!recipes.length) toast('Nothing to back up yet.'); else backup(); }
    else if (act === 'restore') $('#restore-file').click();
    else if (act === 'settings') openSettings();
    else if (act === 'drive') openDrive();
    else if (act === 'pdf-all') {
      const list = (location.hash === '' || location.hash === '#/')
        ? shownIds.map(id => recipes.find(r => r.id === id)).filter(Boolean)
        : recipes;
      if (!list.length) { toast('No recipes to include.'); return; }
      downloadPdf(list);
    }
  });
  $('#btn-import').addEventListener('click', openImport);
  app.addEventListener('click', e => {
    const b = e.target.closest('[data-act="import"]');
    if (b) openImport();
  });

  /* ---------- Google Drive sync ---------- */
  const driveDialog = $('#drive-dialog');
  const syncBtn = $('#sync-btn');

  function timeAgo(iso) {
    if (!iso) return '';
    const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    const d = new Date(iso);
    return d.toLocaleDateString() === new Date().toLocaleDateString()
      ? 'at ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function syncText(st) {
    switch (st.state) {
      case 'synced': return ['Synced with Google Drive', 'Last synced ' + timeAgo(st.lastSync) + '.'];
      case 'syncing': return ['Syncing…', ''];
      case 'needs-auth': return ['Sign-in needed', 'Google asks you to sign in again now and then. Tap Sync now.'];
      case 'offline': return ['Offline', 'Changes are saved on this device and will sync when you\'re back online.'];
      case 'error': return ['Sync problem', st.message];
      default: return ['Not connected', 'Recipes are only saved on this device.'];
    }
  }

  function updateSyncUi(st) {
    const on = DriveSync.enabled;
    syncBtn.hidden = !on;
    syncBtn.dataset.state = st.state;
    const label = { synced: 'Synced', syncing: 'Syncing…', 'needs-auth': 'Tap to sync', offline: 'Offline', error: 'Sync error' }[st.state] || 'Drive';
    syncBtn.querySelector('.sync-label').textContent = label;
    syncBtn.title = syncText(st).join(' ');
    syncBtn.setAttribute('aria-label', 'Google Drive: ' + label);
    if (driveDialog.open) renderDriveDialog();
  }

  function renderDriveDialog() {
    const st = DriveSync.status;
    const [head, detail] = syncText(st);
    $('#drive-status').innerHTML = `<b>${esc(head)}</b>${detail ? `<span class="muted">${esc(detail)}</span>` : ''}`;
    const fromConfig = DriveSync.clientIdFromConfig();
    $('#drive-setup').hidden = DriveSync.enabled || fromConfig;
    $('#drive-origin').textContent = location.origin;
    $('#drive-disconnect').hidden = !DriveSync.enabled;
    const btn = $('#drive-connect');
    btn.textContent = DriveSync.enabled ? 'Sync now' : 'Connect Google Drive';
    btn.disabled = st.state === 'syncing';
  }

  function openDrive() {
    $('#drive-client').value = DriveSync.clientIdFromConfig() ? '' : DriveSync.clientId();
    DriveSync.preload();
    renderDriveDialog();
    driveDialog.showModal();
  }

  async function driveAction() {
    if (!DriveSync.enabled && !DriveSync.clientIdFromConfig()) {
      const id = $('#drive-client').value.trim();
      if (!/\.apps\.googleusercontent\.com$/.test(id)) {
        toast('That doesn\'t look like a Google client ID (it ends in .apps.googleusercontent.com).');
        return;
      }
      if (id !== DriveSync.clientId()) { DriveSync.setClientId(id); DriveSync.preload(); }
    }
    try {
      const first = !DriveSync.enabled;
      await DriveSync.syncNow();
      if (first && DriveSync.status.state === 'synced') toast('Connected. Your recipes are now in Google Drive.');
    } catch (e) {
      toast(e.message || 'Couldn\'t connect to Google Drive.');
    }
  }

  $('#drive-connect').addEventListener('click', driveAction);
  $('#drive-close').addEventListener('click', () => driveDialog.close());
  $('#drive-disconnect').addEventListener('click', () => {
    if (!confirm('Stop syncing with Google Drive? Your recipes stay on this device and in Drive; they just stop syncing.')) return;
    DriveSync.disconnect();
    renderDriveDialog();
    toast('Disconnected from Google Drive.');
  });
  syncBtn.addEventListener('click', () => {
    const st = DriveSync.status.state;
    if (st === 'needs-auth') DriveSync.syncNow().catch(e => { toast(e.message); openDrive(); });
    else if (st === 'error') openDrive();
    else if (st !== 'syncing') DriveSync.syncNow().catch(e => toast(e.message));
  });

  /* ---------- router ---------- */
  // Redraw after a sync brought in changes, without disturbing someone
  // who is in the middle of editing.
  function refreshAfterSync() {
    const name = location.hash.replace(/^#\/?/, '').split('/')[0];
    if (name === 'edit' || name === 'new') return;
    const y = window.scrollY;
    route();
    window.scrollTo(0, y);
  }

  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    const [name, rawId] = h.split('/');
    const id = rawId ? decodeURIComponent(rawId) : '';
    if (name !== 'new') draft = null;   // an unsaved import is dropped once you leave the form
    if (name === 'r') renderDetail(id);
    else if (name === 'edit') renderEdit(id);
    else if (name === 'new') renderEdit('');
    else renderList();
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', route);

  DriveSync.onStatus(updateSyncUi);

  load().then(() => {
    route();
    DriveSync.init({ onRemoteChange: async () => { await load(); refreshAfterSync(); } });
  }).catch(err => {
    console.error(err);
    app.innerHTML = '<p class="none">This browser blocked storage, so recipes can\'t be saved. Try a normal (not private) window.</p>';
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
