/* Google Drive sync.

   Recipes always live in the browser first (so the app works offline).
   When connected, they are copied to a "Recipe Box" folder in your Drive:
     recipes.json          all recipes (without photos) + deleted ids
     photo-<id>.jpg        one file per recipe photo
   Each sync downloads recipes.json, keeps the newest version of every
   recipe (by updatedAt), applies deletions, and uploads the result.

   Permission used: drive.file, which only lets the app see files it
   created itself, nothing else in your Drive. */
(function () {
  'use strict';

  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const FOLDER_NAME = 'Recipe Box';
  const DATA_NAME = 'recipes.json';
  const STATE_KEY = 'recipe-box-drive';
  const CLIENT_KEY = 'recipe-box-google-client-id';
  const TOMBSTONE_DAYS = 365;

  let state = load();
  let tokenClient = null;
  let gisPromise = null;
  let pendingAuth = null;
  let running = null;
  let again = false;
  let timer = null;
  const listeners = [];
  let status = { state: 'off', message: '' };
  let onRemoteChange = () => {};

  class NeedsAuth extends Error {}

  function load() {
    try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch (e) { return {}; }
  }
  function save() { localStorage.setItem(STATE_KEY, JSON.stringify(state)); }

  function clientId() {
    const cfg = (window.RECIPE_BOX_CONFIG && window.RECIPE_BOX_CONFIG.googleClientId) || '';
    return (cfg || localStorage.getItem(CLIENT_KEY) || '').trim();
  }
  function setClientId(id) {
    if (id) localStorage.setItem(CLIENT_KEY, id.trim()); else localStorage.removeItem(CLIENT_KEY);
    tokenClient = null;
  }
  function clientIdFromConfig() {
    return !!(window.RECIPE_BOX_CONFIG && window.RECIPE_BOX_CONFIG.googleClientId);
  }

  function setStatus(s, message) {
    status = { state: s, message: message || '', lastSync: state.lastSync || null };
    listeners.forEach(fn => fn(status));
  }

  function tokenValid() {
    return state.token && state.expiresAt && Date.now() < state.expiresAt - 60000;
  }

  /* ---------- Google sign-in (Google Identity Services) ---------- */
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (gisPromise) return gisPromise;
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('Could not reach Google. Check your connection.')); };
      document.head.appendChild(s);
    });
    return gisPromise;
  }

  function ensureTokenClient() {
    if (tokenClient) return tokenClient;
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPE,
      callback: resp => {
        const p = pendingAuth; pendingAuth = null;
        if (resp.error) { if (p) p.reject(new Error(resp.error_description || resp.error)); return; }
        state.token = resp.access_token;
        state.expiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
        state.consented = true;
        save();
        if (p) p.resolve();
      },
      error_callback: err => {
        const p = pendingAuth; pendingAuth = null;
        if (p) p.reject(new Error(err && err.type === 'popup_closed' ? 'Sign-in was closed.' : 'Sign-in did not finish.'));
      }
    });
    return tokenClient;
  }

  // Must be called straight from a tap/click: Google opens a pop-up.
  function signIn() {
    if (!clientId()) return Promise.reject(new Error('Add your Google client ID first.'));
    if (!(window.google && google.accounts && google.accounts.oauth2)) {
      loadGis().catch(() => {});
      return Promise.reject(new Error('Still loading Google sign-in. Tap again in a moment.'));
    }
    return new Promise((resolve, reject) => {
      pendingAuth = { resolve, reject };
      ensureTokenClient().requestAccessToken({ prompt: state.consented ? '' : 'consent' });
    });
  }

  /* ---------- Drive requests ---------- */
  async function api(url, opts) {
    if (!tokenValid()) throw new NeedsAuth();
    opts = opts || {};
    const headers = Object.assign({}, opts.headers, { Authorization: 'Bearer ' + state.token });
    const res = await fetch(url, Object.assign({}, opts, { headers }));
    if (res.status === 401) { state.token = null; save(); throw new NeedsAuth(); }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).error.message; } catch (e) { /* ignore */ }
      const err = new Error('Google Drive error ' + res.status + (detail ? ': ' + detail : ''));
      err.status = res.status;
      throw err;
    }
    return res;
  }

  function q(params) {
    return Object.entries(params).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  }

  async function findOne(query) {
    const res = await api(API + '?' + q({ q: query, fields: 'files(id,name)', orderBy: 'createdTime', spaces: 'drive', pageSize: 10 }));
    const data = await res.json();
    return data.files && data.files[0] ? data.files[0].id : null;
  }

  function multipart(meta, blob) {
    const boundary = 'recipebox' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
      `--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`
    ]);
    return { body, type: 'multipart/related; boundary=' + boundary };
  }

  async function createFile(meta, blob) {
    const m = multipart(meta, blob);
    const res = await api(UPLOAD + '?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': m.type }, body: m.body
    });
    return (await res.json()).id;
  }

  async function ensureFolder() {
    if (state.folderId) return state.folderId;
    let id = await findOne(`name='${FOLDER_NAME}' and mimeType='${FOLDER_MIME}' and trashed=false`);
    if (!id) {
      const res = await api(API + '?fields=id', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME })
      });
      id = (await res.json()).id;
    }
    state.folderId = id; save();
    return id;
  }

  async function findDataFile(folderId) {
    if (state.fileId) return state.fileId;
    const id = await findOne(`name='${DATA_NAME}' and '${folderId}' in parents and trashed=false`);
    if (id) { state.fileId = id; save(); }
    return id;
  }

  async function trash(id) {
    try {
      await api(API + '/' + id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true })
      });
    } catch (e) { if (e instanceof NeedsAuth) throw e; /* already gone: fine */ }
  }

  /* ---------- helpers ---------- */
  // Fingerprint of a photo's data (ignores the "data:image/...;base64," label).
  function hash(dataUrl) {
    const str = dataUrl.slice(dataUrl.indexOf(',') + 1);
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return str.length + '-' + (h >>> 0).toString(16);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  async function uploadPhoto(dataUrl, id, folderId) {
    const blob = await (await fetch(dataUrl)).blob();
    const ext = blob.type === 'image/png' ? 'png' : 'jpg';
    return createFile({ name: `photo-${id}.${ext}`, parents: [folderId] }, blob);
  }

  async function downloadPhoto(fileId) {
    const res = await api(API + '/' + fileId + '?alt=media');
    let blob = await res.blob();
    if (!/^image\//.test(blob.type)) {
      // Sniff the file: PNGs start with 0x89 'P' 'N' 'G', otherwise assume JPEG.
      const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
      blob = new Blob([blob], { type: png ? 'image/png' : 'image/jpeg' });
    }
    return blobToDataUrl(blob);
  }

  function newer(a, b) {
    if (!a) return b;
    if (!b) return a;
    return (b.updatedAt || '') > (a.updatedAt || '') ? b : a;
  }

  /* ---------- the sync ---------- */
  async function syncOnce() {
    const folderId = await ensureFolder();
    let fileId = await findDataFile(folderId);

    let remote = { recipes: [], deleted: {} };
    if (fileId) {
      try {
        const res = await api(API + '/' + fileId + '?alt=media');
        remote = await res.json();
      } catch (e) {
        if (e.status === 404) { state.fileId = null; state.folderId = null; save(); return syncOnce(); }
        throw e;
      }
    }
    const remoteText = JSON.stringify({ recipes: remote.recipes || [], deleted: remote.deleted || {} });

    const local = await RecipeDB.all();
    const L = new Map(local.map(r => [r.id, r]));
    const R = new Map((remote.recipes || []).map(r => [r.id, r]));

    // Combine deletions from both sides, forgetting very old ones.
    const deleted = Object.assign({}, remote.deleted || {});
    Object.entries(RecipeDB.getDeleted()).forEach(([id, t]) => { if (!deleted[id] || t > deleted[id]) deleted[id] = t; });
    const cutoff = new Date(Date.now() - TOMBSTONE_DAYS * 864e5).toISOString();
    Object.keys(deleted).forEach(id => { if (deleted[id] < cutoff) delete deleted[id]; });

    const outRemote = [];
    const localPuts = [];
    const localRemoves = [];
    const oldPhotos = [];

    for (const id of new Set([...L.keys(), ...R.keys()])) {
      const l = L.get(id), r = R.get(id);
      const win = newer(l, r);
      const delAt = deleted[id];
      if (delAt && delAt >= (win.updatedAt || '')) {
        if (l) localRemoves.push(id);
        if (r && r.photoFileId) oldPhotos.push(r.photoFileId);
        continue;
      }
      if (delAt) delete deleted[id];   // edited after it was deleted elsewhere: keep it

      if (win === l) {
        const rec = Object.assign({}, l);
        delete rec.photo;
        if (l.photo) {
          const h = hash(l.photo);
          if (r && r.photoHash === h && r.photoFileId) {
            rec.photoFileId = r.photoFileId;
          } else {
            rec.photoFileId = await uploadPhoto(l.photo, id, folderId);
            if (r && r.photoFileId) oldPhotos.push(r.photoFileId);
          }
          rec.photoHash = h;
        } else if (r && r.photoFileId) {
          oldPhotos.push(r.photoFileId);
        }
        outRemote.push(rec);
      } else {
        const rec = Object.assign({}, r);
        delete rec.photoFileId; delete rec.photoHash;
        rec.photo = '';
        if (r.photoFileId) {
          if (l && l.photo && hash(l.photo) === r.photoHash) rec.photo = l.photo;
          else {
            try { rec.photo = await downloadPhoto(r.photoFileId); }
            catch (e) { if (e instanceof NeedsAuth) throw e; }
          }
        }
        localPuts.push(rec);
        outRemote.push(r);
      }
    }

    // Upload the combined list if it differs from what's in Drive.
    outRemote.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    const nextText = JSON.stringify({ recipes: outRemote, deleted });
    if (nextText !== remoteText || !fileId) {
      const doc = Object.assign({ app: 'recipe-box', version: 1, savedAt: new Date().toISOString() }, JSON.parse(nextText));
      const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
      if (fileId) {
        await api(UPLOAD + '/' + fileId + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: blob });
      } else {
        fileId = await createFile({ name: DATA_NAME, parents: [folderId], mimeType: 'application/json' }, blob);
        state.fileId = fileId; save();
      }
    }
    for (const id of oldPhotos) await trash(id);

    // Bring this device up to date, without overwriting anything edited
    // here while the sync was running.
    const safePuts = [];
    for (const rec of localPuts) {
      const cur = await RecipeDB.get(rec.id);
      const before = L.get(rec.id);
      if (cur && before && (cur.updatedAt || '') > (before.updatedAt || '')) { again = true; continue; }
      if (cur && !before) { again = true; continue; }
      safePuts.push(rec);
    }
    if (safePuts.length) await RecipeDB.putMany(safePuts, { silent: true });
    for (const id of localRemoves) await RecipeDB.remove(id, { silent: true });
    RecipeDB.setDeleted(deleted);

    state.lastSync = new Date().toISOString(); save();
    return safePuts.length + localRemoves.length;
  }

  async function sync() {
    if (!state.enabled) return;
    if (running) { again = true; return running; }
    if (!navigator.onLine) { setStatus('offline', 'Offline. Will sync when you\'re back online.'); return; }
    if (!tokenValid()) { setStatus('needs-auth', 'Tap to reconnect to Google Drive.'); return; }
    running = (async () => {
      setStatus('syncing', 'Syncing…');
      try {
        let changes = 0;
        do { again = false; changes += await syncOnce(); } while (again);
        setStatus('synced', 'Synced');
        if (changes) onRemoteChange();
      } catch (e) {
        if (e instanceof NeedsAuth) setStatus('needs-auth', 'Tap to reconnect to Google Drive.');
        else { console.error(e); setStatus('error', e.message || 'Sync failed.'); }
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function schedule(delay) {
    if (!state.enabled) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay == null ? 1500 : delay);
  }

  /* ---------- public ---------- */
  const DriveSync = {
    init(opts) {
      onRemoteChange = (opts && opts.onRemoteChange) || onRemoteChange;
      window.addEventListener('recipes-changed', () => schedule());
      window.addEventListener('online', () => schedule(0));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && state.enabled) {
          const last = state.lastSync ? Date.parse(state.lastSync) : 0;
          if (Date.now() - last > 60000) schedule(0);
        }
      });
      if (state.enabled) {
        loadGis().catch(() => {});
        schedule(0);
      } else {
        setStatus('off');
      }
    },
    // Call from a tap. Signs in if needed, then syncs.
    async connect() {
      if (!tokenValid()) await signIn();
      state.enabled = true; save();
      await sync();
    },
    syncNow() {
      if (!tokenValid()) return DriveSync.connect();
      return sync();
    },
    disconnect() {
      if (state.token && window.google && google.accounts && google.accounts.oauth2) {
        try { google.accounts.oauth2.revoke(state.token, () => {}); } catch (e) { /* ignore */ }
      }
      state = {};
      save();
      setStatus('off');
    },
    preload() { loadGis().catch(() => {}); },
    onStatus(fn) { listeners.push(fn); fn(status); },
    get status() { return status; },
    get enabled() { return !!state.enabled; },
    get lastSync() { return state.lastSync || null; },
    clientId,
    setClientId,
    clientIdFromConfig
  };

  window.DriveSync = DriveSync;
})();
