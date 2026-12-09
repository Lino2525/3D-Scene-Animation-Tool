// Speicher-Schicht.
//
// Zwei Backends mit derselben Schnittstelle (snapshot / readBlob / commit):
//   • GitHubBackend – Daten liegen in einem (privaten) GitHub-Repo. Jede Änderung ist ein
//     atomarer Commit über die Git-Data-API. Bei gleichzeitigen Änderungen (PC + iPad)
//     wird die Änderung auf den neuesten Stand neu angewendet.
//   • LocalBackend – alles im Browser (IndexedDB), nur auf diesem Gerät.
//
// Ablage:
//   scenes/<sceneId>/scene.json
//   scenes/<sceneId>/drawings/<paketId>_<ansicht>.png

const CONFIG_KEY = 'sat.config';
const enc = new TextEncoder();
const dec = new TextDecoder();

export class Conflict extends Error {}
export class StoreError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

// ------------------------------------------------------------------ Konfiguration
export function getConfig() {
  try { return JSON.parse(localStorage.getItem(CONFIG_KEY)) || null; } catch { return null; }
}
export function setConfig(cfg) {
  if (cfg) localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  else localStorage.removeItem(CONFIG_KEY);
}

export function createBackend(cfg = getConfig()) {
  if (!cfg) return null;
  if (cfg.mode === 'github') return new GitHubBackend(cfg);
  if (cfg.mode === 'local') return new LocalBackend();
  return null;
}

/** Store für die aktuelle Seite, oder Weiterleitung zur Einrichtung */
export function requireStore() {
  const be = createBackend();
  if (!be) {
    location.href = 'setup.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search);
    throw new Error('nicht eingerichtet');
  }
  return new Store(be);
}

// ------------------------------------------------------------------ IndexedDB-Helfer
function idb(name, stores) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => stores.forEach((s) => r.result.objectStoreNames.contains(s) || r.result.createObjectStore(s));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function idbReq(req) {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

const blobCache = {
  mem: new Map(),
  db: null,
  async open() { return (this.db ||= idb('sat-cache', ['blobs']).catch(() => null)); },
  async get(sha) {
    if (this.mem.has(sha)) return this.mem.get(sha);
    const db = await this.open();
    if (!db) return null;
    const v = await idbReq(db.transaction('blobs').objectStore('blobs').get(sha)).catch(() => null);
    if (v) this.mem.set(sha, v);
    return v || null;
  },
  async put(sha, bytes) {
    this.mem.set(sha, bytes);
    const db = await this.open();
    if (db) db.transaction('blobs', 'readwrite').objectStore('blobs').put(bytes, sha);
  },
};

// ------------------------------------------------------------------ base64
function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64.replace(/\s/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ------------------------------------------------------------------ GitHub
export class GitHubBackend {
  constructor({ owner, repo, token, branch, apiBase }) {
    this.owner = owner;
    this.repo = repo;
    this.token = token;
    this.branch = branch || null;
    this.api = apiBase || 'https://api.github.com';
    this.kind = 'github';
    this.pollMs = 12000;
    this._snap = null;
  }

  get base() { return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`; }

  async req(method, path, body) {
    let res;
    try {
      res = await fetch(this.api + path, {
        method,
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new StoreError('Keine Verbindung zu GitHub', 0);
    }
    if (res.status === 422 && method === 'PATCH' && path.includes('/git/refs/')) throw new Conflict('Ref bewegt');
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      const msg = {
        401: 'Token ungültig oder abgelaufen',
        403: data?.message?.includes('rate limit') ? 'GitHub-Limit erreicht, bitte kurz warten' : 'Keine Berechtigung (Token braucht „Contents: Read and write“)',
        404: 'Repo nicht gefunden (Name prüfen / Token hat keinen Zugriff)',
        409: 'Das Daten-Repo ist leer: bitte einmal mit README anlegen',
      }[res.status] || data?.message || `GitHub-Fehler ${res.status}`;
      throw new StoreError(msg, res.status);
    }
    return data;
  }

  async init() {
    if (this.branch) return;
    const info = await this.req('GET', this.base);
    this.branch = info.default_branch;
    this.canWrite = info.permissions ? !!info.permissions.push : true;
  }

  async version() {
    await this.init();
    const ref = await this.req('GET', `${this.base}/git/ref/heads/${encodeURIComponent(this.branch)}`);
    return ref.object.sha;
  }

  async snapshot() {
    const version = await this.version();
    if (this._snap?.version === version) return this._snap;
    const commit = await this.req('GET', `${this.base}/git/commits/${version}`);
    const tree = await this.req('GET', `${this.base}/git/trees/${commit.tree.sha}?recursive=1`);
    const entries = new Map(tree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
    this._snap = { version, tree: commit.tree.sha, entries };
    return this._snap;
  }

  async readBlob(sha) {
    const cached = await blobCache.get(sha);
    if (cached) return cached;
    const b = await this.req('GET', `${this.base}/git/blobs/${sha}`);
    const bytes = fromB64(b.content);
    await blobCache.put(sha, bytes);
    return bytes;
  }

  /** changes: [{path, data: Uint8Array | null}] → neuer Snapshot */
  async commit(snap, changes, message) {
    const tree = [];
    const entries = new Map(snap.entries);
    for (const ch of changes) {
      if (ch.data == null) {
        if (entries.has(ch.path)) {
          tree.push({ path: ch.path, mode: '100644', type: 'blob', sha: null });
          entries.delete(ch.path);
        }
        continue;
      }
      const blob = await this.req('POST', `${this.base}/git/blobs`, { content: toB64(ch.data), encoding: 'base64' });
      blobCache.put(blob.sha, ch.data);
      tree.push({ path: ch.path, mode: '100644', type: 'blob', sha: blob.sha });
      entries.set(ch.path, blob.sha);
    }
    if (!tree.length) return snap;
    const newTree = await this.req('POST', `${this.base}/git/trees`, { base_tree: snap.tree, tree });
    const newCommit = await this.req('POST', `${this.base}/git/commits`, { message, tree: newTree.sha, parents: [snap.version] });
    await this.req('PATCH', `${this.base}/git/refs/heads/${encodeURIComponent(this.branch)}`, { sha: newCommit.sha, force: false });
    this._snap = { version: newCommit.sha, tree: newTree.sha, entries };
    return this._snap;
  }
}

// ------------------------------------------------------------------ Lokal (IndexedDB)
export class LocalBackend {
  constructor() {
    this.kind = 'local';
    this.pollMs = 3000;
    this.db = idb('sat-local', ['blobs', 'meta']);
  }

  async head(tx) {
    return (await idbReq(tx.objectStore('meta').get('head'))) || { version: 'leer', entries: {} };
  }

  async version() {
    const db = await this.db;
    return (await this.head(db.transaction('meta'))).version;
  }

  async snapshot() {
    const db = await this.db;
    const h = await this.head(db.transaction('meta'));
    return { version: h.version, entries: new Map(Object.entries(h.entries)) };
  }

  async readBlob(sha) {
    const db = await this.db;
    return idbReq(db.transaction('blobs').objectStore('blobs').get(sha));
  }

  async commit(snap, changes) {
    const db = await this.db;
    const tx = db.transaction(['blobs', 'meta'], 'readwrite');
    const h = await this.head(tx);
    if (h.version !== snap.version) { tx.abort(); throw new Conflict(); }
    const entries = { ...h.entries };
    for (const ch of changes) {
      const old = entries[ch.path];
      if (old) tx.objectStore('blobs').delete(old);
      if (ch.data == null) { delete entries[ch.path]; continue; }
      const sha = crypto.randomUUID();
      tx.objectStore('blobs').put(ch.data, sha);
      entries[ch.path] = sha;
    }
    const next = { version: crypto.randomUUID(), entries };
    tx.objectStore('meta').put(next, 'head');
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Conflict()); });
    return { version: next.version, entries: new Map(Object.entries(entries)) };
  }
}

// ------------------------------------------------------------------ Szenen
export const scenePath = (sid) => `scenes/${sid}/scene.json`;
export const SKELETON_PATH = 'skeleton/active.json';
export const REFERENCE_MESH_PATH = 'skeleton/reference.glb';
/** Third-Person-Körper zum Referenz-Skelett (gleiche Knochen), z. B. DENSK_TP_Koerper_UE5.glb */
export const REFERENCE_TP_MESH_PATH = 'skeleton/reference_tp.glb';
export const drawingPath = (sid, pkgId, view) => `scenes/${sid}/drawings/${pkgId}_${view}.png`;
const SCENE_RE = /^scenes\/([^/]+)\/scene\.json$/;

export class Store {
  constructor(backend) {
    this.backend = backend;
    this.jsonCache = new Map();
  }

  async readJson(sha) {
    if (this.jsonCache.has(sha)) return structuredClone(this.jsonCache.get(sha));
    const v = JSON.parse(dec.decode(await this.backend.readBlob(sha)));
    this.jsonCache.set(sha, v);
    return structuredClone(v);
  }

  async listScenes() {
    const snap = await this.backend.snapshot();
    const out = [];
    for (const [path, sha] of snap.entries) {
      const m = path.match(SCENE_RE);
      if (!m) continue;
      try {
        const s = await this.readJson(sha);
        out.push({ id: m[1], name: s.name, updated: s.updated || 0, count: s.packages?.length || 0, scene: s });
      } catch { /* kaputte Datei überspringen */ }
    }
    return out.sort((a, b) => b.updated - a.updated);
  }

  drawingsOf(snap, sid) {
    const pre = `scenes/${sid}/drawings/`;
    const map = {};
    for (const [path, sha] of snap.entries) {
      if (path.startsWith(pre)) map[path.slice(pre.length).replace(/\.png$/, '')] = sha;
    }
    return map;
  }

  async loadScene(sid) {
    const snap = await this.backend.snapshot();
    const sha = snap.entries.get(scenePath(sid));
    if (!sha) return null;
    return { scene: await this.readJson(sha), drawings: this.drawingsOf(snap, sid), version: snap.version };
  }

  /**
   * Ändert eine Szene atomar. fn(scene) bekommt den neuesten Stand und gibt den neuen zurück
   * (null = Szene löschen, fn = null = scene.json nicht anfassen).
   * files: [{path, blob: Blob | null}]
   */
  async mutate(sid, fn, files = [], message = 'Änderung') {
    const fileData = await Promise.all(files.map(async (f) => ({
      path: f.path, data: f.blob ? new Uint8Array(await f.blob.arrayBuffer()) : null,
    })));
    for (let attempt = 0; attempt < 6; attempt++) {
      const snap = await this.backend.snapshot();
      const path = scenePath(sid);
      const curSha = snap.entries.get(path);
      const cur = curSha ? await this.readJson(curSha) : null;
      const changes = [];
      let next = cur;
      if (fn) {
        next = fn(cur ? structuredClone(cur) : null);
        if (next === null) {
          changes.push({ path, data: null });
          for (const p of snap.entries.keys()) if (p.startsWith(`scenes/${sid}/`) && p !== path) changes.push({ path: p, data: null });
        } else {
          next.updated = Date.now();
          changes.push({ path, data: enc.encode(JSON.stringify(next, null, 1)) });
        }
      }
      changes.push(...fileData);
      try {
        const after = await this.backend.commit(snap, changes, `${message} (${next?.name || sid})`);
        return { scene: next, drawings: this.drawingsOf(after, sid), version: after.version, parent: snap.version };
      } catch (e) {
        if (e instanceof Conflict) { await sleep(200 + Math.random() * 600); continue; }
        throw e;
      }
    }
    throw new StoreError('Zu viele gleichzeitige Änderungen – bitte nochmal versuchen');
  }

  // ---------------------------------------------------------------- Projekt-Skelett
  /** Skelett für neue Szenen: aus dem Speicher (skeleton/active.json) oder das Standard-UE5-Skelett */
  async projectSkeleton() {
    const snap = await this.backend.snapshot();
    const sha = snap.entries.get(SKELETON_PATH);
    if (sha) {
      try { return await this.readJson(sha); } catch { /* fällt auf Standard zurück */ }
    }
    const { defaultSkeleton } = await import('./skeleton.js');
    return defaultSkeleton();
  }

  /** Rohdaten einer Datei im Speicher (oder null) */
  async readFile(path) {
    const snap = await this.backend.snapshot();
    const sha = snap.entries.get(path);
    return sha ? this.backend.readBlob(sha) : null;
  }

  /** Pfade aller Dateien unter einem Präfix (z. B. 'weapons/') */
  async listFiles(prefix) {
    const snap = await this.backend.snapshot();
    return [...snap.entries.keys()].filter((p) => p.startsWith(prefix));
  }

  /** Dateien schreiben/löschen. changes: [{ path, data: Uint8Array | null }] */
  async putFiles(changes, message) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const snap = await this.backend.snapshot();
      try { await this.backend.commit(snap, changes, message); return; } catch (e) {
        if (e instanceof Conflict) { await sleep(300); continue; }
        throw e;
      }
    }
    throw new StoreError('Zu viele gleichzeitige Änderungen – bitte nochmal versuchen');
  }

  /**
   * def = null → zurück zum Standard. meshBytes (optional): die Referenzdatei selbst (GLB),
   * damit das Tool die echten Meshes (z. B. Ich-Arme) anzeigen kann. Bleibt im privaten Daten-Repo.
   */
  async setProjectSkeleton(def, meshBytes = null) {
    if (def && meshBytes) def = { ...def, mesh: REFERENCE_MESH_PATH };
    for (let attempt = 0; attempt < 5; attempt++) {
      const snap = await this.backend.snapshot();
      try {
        const changes = [{ path: SKELETON_PATH, data: def ? enc.encode(JSON.stringify(def)) : null }];
        if (meshBytes || !def) changes.push({ path: REFERENCE_MESH_PATH, data: meshBytes || null });
        if (!def) changes.push({ path: REFERENCE_TP_MESH_PATH, data: null });
        await this.backend.commit(snap, changes, def ? `Referenz-Skelett: ${def.name}` : 'Standard-Skelett');
        return;
      } catch (e) {
        if (e instanceof Conflict) { await sleep(300); continue; }
        throw e;
      }
    }
  }

  /** Third-Person-Körper zum Referenz-Skelett speichern (GLB) */
  async setReferenceBody(meshBytes) {
    await this.putFiles([{ path: REFERENCE_TP_MESH_PATH, data: meshBytes }], 'Referenz-Körper (Third Person)');
  }

  async readDrawing(sha) {
    return new Blob([await this.backend.readBlob(sha)], { type: 'image/png' });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ Live-Szene mit Warteschlange
/**
 * Hält eine Szene im Speicher. Änderungen erscheinen sofort (optimistisch) und werden
 * im Hintergrund der Reihe nach gespeichert. Events: 'change', 'status'.
 */
export class SceneSync extends EventTarget {
  constructor(store, sid) {
    super();
    this.store = store;
    this.sid = sid;
    this.scene = null;
    this.drawings = {};      // key "<pkg>_<view>" → sha (Server-Stand)
    this.local = new Map();  // key → Blob | null (noch nicht gespeichert)
    this.queue = [];
    this.status = 'loading';
    this.version = null;
    this.urlCache = new Map();
    this.old = new Set(); // ältere Stände (GitHub liefert kurz nach einem Commit manchmal noch den alten)
  }

  setStatus(s) {
    if (this.status === s) return;
    this.status = s;
    this.dispatchEvent(new Event('status'));
  }

  emit(detail = {}) { this.dispatchEvent(new CustomEvent('change', { detail })); }

  async load() {
    const r = await this.store.loadScene(this.sid);
    if (!r) throw new StoreError('Szene nicht gefunden', 404);
    if (!r.scene.skeleton) {
      // Szene aus der Zeit vor dem UE5-Skelett: Posen umrechnen und gleich speichern
      const { upgradeScene } = await import('./retarget.js');
      const def = await this.store.projectSkeleton();
      r.scene = upgradeScene(r.scene, def);
      if (!this.upgradeQueued) {
        this.upgradeQueued = true;
        this.queue.push({ fn: (s) => (s && !s.skeleton ? upgradeScene(s, def) : s), files: [], message: 'Auf UE5-Skelett umgestellt' });
        setTimeout(() => this.flush(), 0);
      }
    }
    this.scene = r.scene;
    this.drawings = r.drawings;
    this.version = r.version;
    this.setStatus('idle');
    return this;
  }

  /** fn: (scene) => scene | null; files: [{pkgId, view, blob|null}] */
  change(fn, { files = [], message = 'Änderung' } = {}) {
    if (fn) this.scene = fn(structuredClone(this.scene)) || this.scene;
    const f2 = files.map((f) => {
      const key = `${f.pkgId}_${f.view}`;
      this.local.set(key, f.blob);
      return { key, blob: f.blob, path: drawingPath(this.sid, f.pkgId, f.view) };
    });
    this.queue.push({ fn, files: f2, message });
    this.emit({ local: true });
    this.flush();
  }

  async flush() {
    if (this.running) return;
    this.running = true;
    this.setStatus('saving');
    while (this.queue.length) {
      const op = this.queue[0];
      try {
        const r = await this.store.mutate(this.sid, op.fn, op.files, op.message);
        this.queue.shift();
        this.old.add(r.parent);
        this.version = r.version;
        this.drawings = r.drawings;
        for (const f of op.files) if (this.local.get(f.key) === f.blob) this.local.delete(f.key);
        if (!this.queue.length && r.scene) {
          this.scene = r.scene;
          this.emit({ saved: true });
        }
      } catch (e) {
        console.warn('Speichern fehlgeschlagen', e);
        this.lastError = e;
        this.setStatus('error');
        await sleep(e.status === 401 || e.status === 404 ? 15000 : 4000);
        this.setStatus('saving');
      }
    }
    this.running = false;
    this.setStatus('idle');
    this._idleResolvers?.forEach((r) => r());
    this._idleResolvers = [];
  }

  idle() {
    if (!this.queue.length && !this.running) return Promise.resolve();
    return new Promise((r) => (this._idleResolvers ||= []).push(r));
  }

  /** Andere Geräte: neuen Stand holen, wenn nichts mehr in der Warteschlange ist */
  async poll() {
    if (this.queue.length || this.running || document.hidden) return false;
    try {
      const v = await this.store.backend.version();
      if (v === this.version || this.old.has(v)) return false;
      this.old.add(this.version);
      await this.load();
      this.emit({ remote: true });
      return true;
    } catch { return false; }
  }

  startPolling() {
    clearInterval(this._poll);
    this._poll = setInterval(() => this.poll(), this.store.backend.pollMs);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.poll(); });
  }

  hasDrawing(pkgId, view) {
    const key = `${pkgId}_${view}`;
    return this.local.has(key) ? !!this.local.get(key) : !!this.drawings[key];
  }

  /** Blob der Zeichnung oder null */
  async drawingBlob(pkgId, view) {
    const key = `${pkgId}_${view}`;
    if (this.local.has(key)) return this.local.get(key);
    const sha = this.drawings[key];
    return sha ? this.store.readDrawing(sha) : null;
  }

  /** Objekt-URL der Zeichnung oder null */
  async drawingURL(pkgId, view) {
    const key = `${pkgId}_${view}`;
    const id = this.local.has(key) ? this.local.get(key) : this.drawings[key];
    if (!id) return null;
    if (!this.urlCache.has(id)) {
      const blob = typeof id === 'string' ? await this.store.readDrawing(id) : id;
      this.urlCache.set(id, URL.createObjectURL(blob));
    }
    return this.urlCache.get(id);
  }

  pkg(id) { return this.scene?.packages.find((p) => p.id === id) || null; }
}

/** Neue Szene – startet immer freihändig; Waffen kommen im Editor dazu (scene.weapon) */
export function newScene(name, perspective = 'tp', _unused = null, skeleton = null) {
  const s = { version: 3, name, perspective, fps: 24, defaultFrames: 12, packages: [], created: Date.now(), updated: Date.now(), poseFormat: 2 };
  if (skeleton) s.skeleton = skeleton;
  return s;
}
