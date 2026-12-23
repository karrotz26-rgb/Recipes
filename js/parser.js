/* Turns pasted recipe text (Markdown from Claude, plain text, JSON or
   schema.org JSON-LD) into recipe objects. */
(function () {
  'use strict';

  const SECTIONS = [
    ['ingredients', /^(ingredients?( list)?|what you('|’)?ll need|you('|’)?ll need|shopping list)$/],
    ['steps', /^(instructions?|directions?|method|steps?|preparation|how to make( it)?|procedure|cooking instructions)$/],
    // Reader comments and ratings on recipe sites: skipped.
    ['ignore', /^(cooking notes|community notes|private notes|reader notes|ratings?( and reviews)?|reviews?|comments?|most helpful( notes)?|most recent( notes)?|you might also like|related recipes|more recipes)$/],
    ['notes', /^(notes?|tips?( (and|&) tricks)?|chef('|’)?s notes?|cook('|’)?s notes?|recipe notes|variations?|substitutions?|storage|storing|make[- ]ahead|serving suggestions?|to serve|equipment|tools|nutrition( info(rmation)?| facts)?)$/]
  ];
  // Headings that get their own labelled block inside Notes.
  // (Letter-spaced headings like "N O T E S" are squeezed back together in headingKey.)
  const LABELLED_NOTES = /^(variations?|substitutions?|storage|storing|make[- ]ahead|serving suggestions?|to serve|equipment|tools|nutrition.*)$/;

  const CHATTER = /^(here('|’)?s|here is|sure|certainly|absolutely|of course|i('|’)?d be happy|great choice|enjoy|bon app[ée]tit|would you like|let me know|i hope|happy cooking|feel free)\b/i;

  function emptyRecipe() {
    return {
      title: '', description: '', category: '', tags: [],
      servings: '', prepTime: '', cookTime: '', totalTime: '',
      ingredients: [], steps: [], notes: '', source: '', photo: '', favorite: false
    };
  }

  function stripInline(s) {
    return s
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')            // images
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')         // links
      .replace(/(\*\*|__)(.+?)\1/g, '$2')              // bold
      .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,:;!?]|$)/g, '$1$2') // italics
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function headingKey(s) {
    return stripInline(s).replace(/^(?:[A-Z] )+[A-Z]$/, m => m.replace(/ /g, ''))
      .replace(/^#+\s*/, '')
      .replace(/^[^a-z0-9]+/i, '')        // leading emoji / symbols
      .replace(/\(.*?\)/g, '')            // "Ingredients (serves 4)"
      .replace(/[:.\s]+$/, '')
      .trim()
      .toLowerCase();
  }

  function sectionFor(text) {
    const key = headingKey(text);
    for (const [name, re] of SECTIONS) if (re.test(key)) return { name, key };
    return null;
  }

  const LIST_MARK = /^\s*(?:[-*+•–·▪◦►]\s+(?:\[\s?[xX]?\s?\]\s*)?|[•▪◦►](?=\S)|\[\s?[xX]?\s?\]\s*|\d{1,3}\s*[.)]\s+|step\s*\d+\s*[:.)\-–]?\s*)/i;

  function cleanItem(line) {
    return stripInline(line.replace(LIST_MARK, ''));
  }

  function isListItem(line) { return LIST_MARK.test(line); }

  function isHeadingLine(raw) {
    const t = raw.trim();
    if (/^#{1,6}\s+\S/.test(t)) return true;
    if (/^(\*\*|__)[^*_]+(\*\*|__):?$/.test(t)) return true; // **Ingredients**
    return false;
  }

  /* ---- metadata like "Prep time: 10 min | Serves 4" ---- */
  const META = [
    ['prepTime', /^prep(?:aration)?(?: time)?\s*[:\-–]?\s*(.*\d.*)$/i],
    ['cookTime', /^(?:cook(?:ing)?|bake|baking)(?: time)?\s*[:\-–]?\s*(.*\d.*)$/i],
    ['totalTime', /^(?:total(?: time)?|ready in|time)\s*[:\-–]\s*(.*\d.*)$/i],
    ['totalTime', /^total time\s+(.*\d.*)$/i],
    ['totalTime', /^time\s+(\d.*)$/i],
    ['servings', /^(?:servings?|serves|portions)\s*[:\-–]?\s*(.*\d.*)$/i],
    ['servings', /^(?:yield|yields|makes)\s*[:\-–]?\s*(.*\d.*)$/i],
    ['category', /^(?:category|course|meal(?: type)?)\s*[:\-–]\s*(.+)$/i],
    ['cuisine', /^cuisine\s*[:\-–]\s*(.+)$/i],
    ['tags', /^(?:tags?|keywords?)\s*[:\-–]\s*(.+)$/i],
    ['source', /^(?:source|adapted from|from)\s*[:\-–]\s*(.+)$/i]
  ];

  function parseMetaLine(raw) {
    const line = stripInline(raw.replace(LIST_MARK, ''));
    if (!line || line.length > 160) return null;
    const parts = line.split(/\s+[|•·]\s+|\s+\|\s*|\s*\|\s+|\s{2,}|;\s+/).filter(Boolean);
    const found = [];
    for (const part of parts) {
      let hit = null;
      for (const [key, re] of META) {
        const m = part.trim().match(re);
        if (m) { hit = [key, m[1].trim()]; break; }
      }
      if (!hit) return null; // every piece must be metadata
      found.push(hit);
    }
    return found.length ? found : null;
  }

  function applyMeta(recipe, pairs) {
    for (const [key, value] of pairs) {
      if (key === 'tags' || key === 'cuisine') {
        value.split(/[,;]/).map(s => s.trim()).filter(Boolean)
          .forEach(t => { if (!recipe.tags.includes(t)) recipe.tags.push(t); });
      } else if (!recipe[key]) {
        recipe[key] = value;
      }
    }
  }

  // "Yield" on one line and "4 servings" on the next (common on recipe
  // sites and in PDFs) become "Yield: 4 servings".
  function joinLabelLines(lines) {
    const LABEL = /^(yield|yields|makes|servings?|serves|time|total time|prep time|prep|cook time|active time|total)\s*:?$/i;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      // Labels side by side, then their values: "YIELD", "TIME", "4 servings", "50 minutes"
      if (LABEL.test(t) && i + 1 < lines.length && LABEL.test(lines[i + 1].trim())) {
        let n = i; const labels = [];
        while (n < lines.length && LABEL.test(lines[n].trim())) labels.push(lines[n++].trim());
        while (n < lines.length && !lines[n].trim()) n++;
        const values = lines.slice(n, n + labels.length).map(v => v.trim());
        if (values.length === labels.length && values.every(v => /\d/.test(v) && v.length < 40)) {
          labels.forEach((l, k) => out.push(l.replace(/:$/, '') + ': ' + values[k]));
          i = n + labels.length - 1;
          continue;
        }
      }
      if (LABEL.test(t)) {
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && /\d/.test(lines[j]) && lines[j].trim().length < 40) {
          out.push(t.replace(/:$/, '') + ': ' + lines[j].trim());
          i = j;
          continue;
        }
      }
      out.push(lines[i]);
    }
    return out;
  }

  // A line that is only an amount, like "2" or "1 ½" (sites often put the
  // amount and the ingredient on separate lines).
  const QTY_ONLY = /^(?:\d+(?:[.,/]\d+)?|[½¼¾⅓⅔⅛⅜⅝⅞⅕]|\s|to|or|-|–)+$/;
  const LONE_STEP = /^(?:step\s*\d+|\d{1,2})\s*[:.)]?$/i;
  const BYLINE = /^[Bb][Yy]\s+([A-Z][\w.'’-]*(?:\s+(?:and\s+|&\s+)?[A-Z][\w.'’-]*){0,5})$/;
  const DATELINE = /^(updated|published|posted)\b.*\d{4}$/i;
  // Buttons and links that come along when copying from recipe websites.
  const SITE_CLUTTER = /^(.{1,120} \(continued\)|advertisement|rating|ratings|\d(\.\d)?\s*\([\d,]+\)|\(?[\d,]+ ratings?\)?|read (all |community )?notes|go to all notes|ingredient substitution guide|leave a private note.*|add your private note|private notes?|save( to recipe box)?|saved|print( options)?|share( this recipe)?|rate( this recipe)?|add to grocery list|cook mode|jump to recipe|print recipe|pin( it)?|featured in:.*|nutritional analysis per serving.*|nutrition information powered by.*)$/i;

  /* ---- steps written as a short title, a time, then the instructions ----
     e.g. "Heat the iron" / "5m" / "Preheat your waffle iron..." becomes
     "Heat the iron (5 min): Preheat your waffle iron..." */
  const DURATION = /^(?:about\s+|~\s*)?\d+(?:\.\d+)?(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)(?:\s*\d+\s*(?:m|mins?|minutes?))?\.?$/i;

  function formatDuration(d) {
    return d.replace(/\.$/, '')
      .replace(/(\d)\s*(?:h|hrs?|hours?)\b/gi, '$1 hr')
      .replace(/(\d)\s*(?:m|mins?|minutes?)\b/gi, '$1 min')
      .replace(/(\d)\s*(?:s|secs?|seconds?)\b/gi, '$1 sec')
      .replace(/\s+/g, ' ').trim();
  }

  const isDur = x => DURATION.test(x);
  const isTitle = x => x.length <= 40 && x.split(/\s+/).length <= 6 && !/[.!?:;,]$/.test(x) && !isDur(x) && /^[A-Z]/.test(x);
  const isSentence = x => !!x && !isDur(x) && (x.length >= 30 || /[.!?]$/.test(x));
  const GROUP_SEP = '\u0001';   // joins the lines under one "Step 3" heading until tidied

  // The lines under one numbered step: "Heat the iron", "5m", "Preheat..."
  function mergeGroup(parts) {
    if (parts.length >= 2 && isTitle(parts[0])) {
      let j = 1, time = '';
      if (isDur(parts[1])) { time = formatDuration(parts[1]); j = 2; }
      const rest = parts.slice(j).join(' ');
      if (isSentence(rest)) return parts[0] + (time ? ' (' + time + ')' : '') + ': ' + rest;
    }
    return parts.join(' ');
  }

  function mergeStepParts(steps) {
    let found = 0, durs = 0;
    for (let i = 0; i < steps.length; i++) {
      if (!isTitle(steps[i])) continue;
      if (isDur(steps[i + 1] || '') && isSentence(steps[i + 2])) { found++; durs++; }
      else if (isSentence(steps[i + 1])) found++;
    }
    // Only when the whole method is written this way, so ordinary short
    // steps ("Preheat the oven") are never glued to the next one.
    if (!(found >= 2 && (durs >= 1 || found * 2 >= steps.length * 0.8))) return steps;
    const out = [];
    for (let i = 0; i < steps.length; i++) {
      const cur = steps[i];
      if (isTitle(cur)) {
        let j = i + 1, time = '';
        if (isDur(steps[j] || '')) { time = formatDuration(steps[j]); j++; }
        if (isSentence(steps[j])) {
          out.push(cur + (time ? ' (' + time + ')' : '') + ': ' + steps[j]);
          i = j;
          continue;
        }
      }
      if (isDur(cur) && out.length) continue;   // a stray time on its own
      out.push(cur);
    }
    return out;
  }

  // Steps numbered "1 ...", "2 ..." without a dot (e.g. from a PDF): drop the numbers.
  function stripStepNumbers(steps) {
    let expect = 1, hits = 0;
    steps.forEach(x => { const m = x.match(/^(\d{1,3})\s+\S/); if (m && +m[1] === expect) { hits++; expect++; } });
    if (hits < 3 || hits < steps.length * 0.6) return steps;
    expect = 1;
    return steps.map(x => {
      const m = x.match(/^(\d{1,3})\s+(?=\S)/);
      if (m && +m[1] === expect) { expect++; return x.slice(m[0].length); }
      return x;
    });
  }

  function tidySteps(steps) {
    const grouped = steps.filter(Boolean).map(x => x.includes(GROUP_SEP) ? mergeGroup(x.split(GROUP_SEP)) : x);
    return mergeStepParts(stripStepNumbers(grouped));
  }

  // Splits "Heat the iron (5 min): Preheat..." into its parts for display.
  function splitStep(step) {
    const m = String(step).match(/^([^:()]{2,48}?)(?:\s*\(([^()]{1,24})\))?:\s+(\S[\s\S]*)$/);
    if (!m || m[1].trim().split(/\s+/).length > 7) return null;
    const time = m[2] && /\d/.test(m[2]) ? m[2].trim() : '';
    const title = m[2] && !time ? m[1].trim() + ' (' + m[2] + ')' : m[1].trim();
    return { title, time, text: m[3].trim() };
  }

  /* ---- plain text / Markdown ---- */
  function parseText(text) {
    const r = emptyRecipe();
    const lines = joinLabelLines(text.replace(/\r\n?/g, '\n').split('\n'));

    // Title: first heading that isn't a section name; otherwise first real line.
    let titleIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (isHeadingLine(t) && !sectionFor(t)) { titleIdx = i; break; }
      if (isHeadingLine(t) && sectionFor(t)) break;
    }
    if (titleIdx === -1) {
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim();
        if (!t || /^[-=*_]{3,}$/.test(t)) continue;
        if (CHATTER.test(stripInline(t))) continue;
        if (sectionFor(t) || parseMetaLine(t)) break;
        if (isListItem(t) || /^[•·▪◦►]/.test(t)) break;     // an ingredient or step is never the title
        titleIdx = i; break;
      }
    }
    if (titleIdx >= 0) {
      r.title = headingKeyKeepCase(lines[titleIdx]);
      // One short line just above the title, like "BREAKFAST" or
      // "DINNER · ITALIAN", is the category (and tags).
      const above = lines.slice(0, titleIdx).map(l => l.trim()).filter(Boolean);
      if (above.length === 1 && above[0].length <= 50 && !CHATTER.test(above[0]) && !/[.!?]$/.test(above[0])) {
        const parts = headingKeyKeepCase(above[0]).split(/\s*[·|•]\s*/).filter(Boolean)
          .map(x => x === x.toUpperCase() ? x.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : x);
        if (parts.length) { r.category = parts[0]; r.tags = parts.slice(1); }
      }
    }

    let section = 'intro';
    const intro = [];
    const notes = [];
    const start = titleIdx >= 0 ? titleIdx + 1 : 0;
    let pendingQty = '';      // an amount waiting for its ingredient
    let stepOpen = false;     // after a lone "Step 3" line, text joins that step

    for (let i = start; i < lines.length; i++) {
      const raw = lines[i];
      const t = raw.trim();
      if (!t || /^[-=*_]{3,}$/.test(t) || /^\|?\s*:?-{3,}/.test(t)) continue;
      if (SITE_CLUTTER.test(stripInline(t))) continue;

      const heading = isHeadingLine(t);
      const sec = sectionFor(t);
      // A short plain line like "Ingredients:" also counts as a section header.
      const plainHeader = !heading && sec && !isListItem(t) && t.length < 40;

      if ((heading || plainHeader) && sec) {
        // A bare "Notes" link near the top of a web page isn't the recipe's notes.
        if (sec.name === 'notes' && section === 'intro' && plainHeader && !r.ingredients.length && !r.steps.length &&
            lines.slice(i + 1).some(l => { const x = sectionFor(l.trim()); return x && x.name === 'ingredients'; })) continue;
        section = sec.name;
        stepOpen = false;
        if (section === 'notes' && LABELLED_NOTES.test(sec.key)) {
          notes.push(capitalize(sec.key) + ':');
        }
        continue;
      }

      if (heading) {
        const label = headingKeyKeepCase(t);
        if (section === 'ingredients' || section === 'steps') {
          (section === 'ingredients' ? r.ingredients : r.steps).push(label.replace(/:?$/, ':'));
        } else if (section === 'notes') {
          notes.push(label.replace(/:?$/, ':'));
        } else {
          intro.push(label);
        }
        continue;
      }

      if (section === 'ignore') continue;

      if (section === 'intro') {
        const meta = parseMetaLine(t);
        if (meta) { applyMeta(r, meta); continue; }
        const plain = stripInline(t);
        if (CHATTER.test(plain)) continue;
        const by = plain.match(BYLINE);
        if (by) { if (!r.source) r.source = 'By ' + by[1]; continue; }
        if (DATELINE.test(plain)) continue;
        intro.push(plain);
        continue;
      }

      if (section === 'ingredients') {
        let item = cleanItem(t);
        if (!item) continue;
        if (QTY_ONLY.test(item) && item.length < 12) { pendingQty = (pendingQty ? pendingQty + ' ' : '') + item; continue; }
        if (pendingQty) { item = pendingQty + ' ' + item; pendingQty = ''; }
        // Sub-group like "For the sauce:" (not a bullet, ends in a colon).
        if (!isListItem(t) && /:$/.test(item) && item.length < 60) { r.ingredients.push(item); continue; }
        if (!isListItem(t)) {
          const meta = parseMetaLine(t);
          if (meta) { applyMeta(r, meta); continue; }
        }
        r.ingredients.push(item);
        continue;
      }

      if (section === 'steps') {
        // "Step 1" (or just "1") on its own line: the text below belongs to it.
        if (LONE_STEP.test(stripInline(t))) { r.steps.push(''); stepOpen = true; continue; }
        const item = cleanItem(t);
        if (!item) continue;
        if (stepOpen && !isListItem(t) && !(/:$/.test(item) && item.length < 60)) {
          const last = r.steps.length - 1;
          r.steps[last] = r.steps[last] ? r.steps[last] + GROUP_SEP + item : item;
          continue;
        }
        if (isListItem(t)) stepOpen = false;
        if (!isListItem(t) && /^(enjoy|bon app[ée]tit|happy cooking)\b[!. ]*$/i.test(item)) continue;
        if (!isListItem(t) && CHATTER.test(item) && /\?$|let me know|would you like|i hope/i.test(item)) continue;
        if (!isListItem(t) && /:$/.test(item) && item.length < 60) { r.steps.push(item); continue; }
        r.steps.push(item);
        continue;
      }

      if (section === 'notes') {
        const plain = stripInline(t);
        if (CHATTER.test(plain) && !isListItem(t)) continue;
        const meta = !isListItem(t) && parseMetaLine(t);
        if (meta && meta.some(([k]) => k !== 'source')) { applyMeta(r, meta); continue; }
        notes.push(isListItem(t) ? '- ' + cleanItem(t) : plain);
      }
    }

    // If no Ingredients/Instructions headings were found, fall back:
    // bulleted intro lines are ingredients, numbered ones are steps.
    if (!r.ingredients.length && !r.steps.length && intro.length) {
      const rest = [];
      lines.slice(start).forEach(raw => {
        const t = raw.trim();
        if (!t) return;
        if (/^\s*\d{1,3}\s*[.)]\s+/.test(t) || /^step\s*\d+/i.test(t)) r.steps.push(cleanItem(t));
        else if (/^\s*[-*+•]\s+/.test(t)) r.ingredients.push(cleanItem(t));
        else if (!parseMetaLine(t) && !CHATTER.test(stripInline(t))) rest.push(stripInline(t));
      });
      if (r.ingredients.length || r.steps.length) { intro.length = 0; intro.push(...rest); }
    }

    r.steps = tidySteps(r.steps);
    r.description = intro.join(' ').trim();
    r.notes = notes.join('\n').trim();
    return r;
  }

  function headingKeyKeepCase(s) {
    return stripInline(s.trim().replace(/^#+\s*/, ''))
      .replace(/^(?:[A-Z] )+[A-Z]$/, m => m.replace(/ /g, ''))
      .replace(/^recipe\s*[:\-–]\s*/i, '')
      .replace(/[:]\s*$/, '')
      .trim();
  }

  function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  /* ---- JSON (our backups, simple objects, schema.org Recipe) ---- */
  function isoDuration(v) {
    if (typeof v !== 'string') return v ? String(v) : '';
    const m = v.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
    if (!m) return v;
    const parts = [];
    if (+m[1]) parts.push(m[1] + (m[1] === '1' ? ' day' : ' days'));
    if (+m[2]) parts.push(m[2] + (m[2] === '1' ? ' hr' : ' hrs'));
    if (+m[3]) parts.push(m[3] + ' min');
    return parts.join(' ') || '';
  }

  function textList(v) {
    if (!v) return [];
    if (typeof v === 'string') return v.split(/\n+/).map(s => cleanItem(s)).filter(Boolean);
    if (Array.isArray(v)) {
      const out = [];
      v.forEach(item => {
        if (!item) return;
        if (typeof item === 'string') { out.push(...textList(item)); return; }
        if (item['@type'] === 'HowToSection' || item.itemListElement) {
          if (item.name) out.push(String(item.name).replace(/:?$/, ':'));
          out.push(...textList(item.itemListElement));
          return;
        }
        const t = item.text || item.name || item.description;
        if (t) out.push(String(t).trim());
      });
      return out;
    }
    if (typeof v === 'object') return textList([v]);
    return [String(v)];
  }

  function str(v) {
    if (v == null) return '';
    if (Array.isArray(v)) return v.map(str).filter(Boolean).join(', ');
    if (typeof v === 'object') return str(v.name || v.text || v['@id'] || '');
    return String(v).trim();
  }

  function normalize(o) {
    const r = emptyRecipe();
    if (!o || typeof o !== 'object') return r;
    r.title = str(o.title || o.name);
    r.description = str(o.description);
    r.category = str(o.category || o.recipeCategory || o.course);
    let tags = o.tags || o.keywords || [];
    if (typeof tags === 'string') tags = tags.split(',');
    r.tags = (Array.isArray(tags) ? tags : []).map(str).filter(Boolean);
    if (o.recipeCuisine) str(o.recipeCuisine).split(',').map(s => s.trim()).filter(Boolean)
      .forEach(t => { if (!r.tags.includes(t)) r.tags.push(t); });
    r.servings = str(o.servings || o.recipeYield || o.yield || o.serves);
    r.prepTime = isoDuration(o.prepTime);
    r.cookTime = isoDuration(o.cookTime);
    r.totalTime = isoDuration(o.totalTime);
    r.ingredients = textList(o.ingredients || o.recipeIngredient);
    r.steps = tidySteps(textList(o.steps || o.instructions || o.directions || o.recipeInstructions));
    r.notes = Array.isArray(o.notes) ? o.notes.map(str).join('\n') : str(o.notes || o.tips);
    r.source = str(o.source || o.url || (o.author && ('By ' + str(o.author))));
    if (typeof o.photo === 'string' && o.photo.startsWith('data:image/')) r.photo = o.photo;
    r.favorite = !!o.favorite;
    if (o.id) r.id = String(o.id);
    if (o.createdAt) r.createdAt = o.createdAt;
    if (o.updatedAt) r.updatedAt = o.updatedAt;
    return r;
  }

  function findRecipesInJSON(data) {
    if (!data) return [];
    if (Array.isArray(data)) return data.flatMap(findRecipesInJSON);
    if (typeof data !== 'object') return [];
    if (Array.isArray(data.recipes)) return data.recipes.flatMap(findRecipesInJSON);
    if (Array.isArray(data['@graph'])) return data['@graph'].flatMap(findRecipesInJSON);
    const type = data['@type'];
    const isLd = type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'));
    if (isLd || data.title || data.name || data.ingredients || data.recipeIngredient) {
      if (type && !isLd) return [];
      return [normalize(data)];
    }
    return [];
  }

  /* Returns { recipes: [...], fromBackup: bool } */
  /* ---- decimals to kitchen fractions: "2.62 cups" -> "2⅝ cups",
     "0.75 teaspoons" -> "¾ teaspoon" ---- */
  const FRACTIONS = [[0, ''], [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
    [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'], [1, '']];
  const PLURAL_UNITS = /^(cups|tablespoons|teaspoons|pounds|ounces|quarts|pints|gallons|sticks|cloves|cans|slices|pieces|handfuls|sprigs|heads|stalks|hours|minutes|inches|pinches|dashes|bunches|packages|jars|bottles|containers)$/i;

  // Metric amounts read better as decimals: leave them alone.
  const METRIC = /^(g|kg|mg|ml|l|cl|dl|cm|mm|grams?|kilograms?|milligrams?|millilit(er|re)s?|centilit(er|re)s?|decilit(er|re)s?|lit(er|re)s?|centimet(er|re)s?|millimet(er|re)s?)$/i;

  function singular(word) {
    if (/(ch|sh|x)es$/i.test(word)) return word.slice(0, -2);   // pinches, dashes, inches
    return word.slice(0, -1);
  }

  function toFractions(text) {
    if (!text) return text;
    return String(text).replace(/(^|[^\d.,$£€\w\/])(\d*)\.(\d+)(?![\d.\/])(\s*([A-Za-z]+))?/g,
      (all, pre, whole, dec, gap, unit) => {
        if (unit && METRIC.test(unit)) return all;
        const n = parseFloat((whole || '0') + '.' + dec);
        let w = Math.floor(n);
        const f = n - w;
        let best = FRACTIONS[0];
        FRACTIONS.forEach(fr => { if (Math.abs(fr[0] - f) < Math.abs(best[0] - f)) best = fr; });
        if (Math.abs(best[0] - f) > 0.04) return all;         // e.g. 1.2: leave it
        if (best[0] === 1) { w += 1; best = FRACTIONS[0]; }
        const value = best[1] ? (w ? w + best[1] : best[1]) : String(w);
        const amount = w + best[0];
        let tail = gap || '';
        if (unit && amount <= 1 && amount > 0 && PLURAL_UNITS.test(unit)) tail = gap.replace(unit, singular(unit));
        return pre + value + tail;
      });
  }

  function fractionize(r) {
    r.ingredients = (r.ingredients || []).map(toFractions);
    r.steps = (r.steps || []).map(toFractions);
    r.notes = toFractions(r.notes || '');
    r.description = toFractions(r.description || '');
    return r;
  }

  function parse(text) {
    const t = (text || '').trim();
    if (!t) return { recipes: [], fromBackup: false };
    // Strip a ```json fence if the whole thing is fenced.
    const fenced = t.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
    const candidate = fenced ? fenced[1].trim() : t;
    if (/^[\[{]/.test(candidate)) {
      try {
        const data = JSON.parse(candidate);
        const recipes = findRecipesInJSON(data);
        if (recipes.length) {
          const backup = !!(data && data.app === 'recipe-box');
          return { recipes: backup ? recipes : recipes.map(fractionize), fromBackup: backup };
        }
      } catch (e) { /* not JSON; treat as text */ }
    }
    const textOnly = t.replace(/^```\w*\s*$/gm, '');
    return { recipes: [fractionize(parseText(textOnly))], fromBackup: false };
  }

  window.RecipeParser = { parse, parseText, normalize, emptyRecipe, splitStep, tidySteps, toFractions };
})();
