import { DatabaseSync } from 'node:sqlite';

export const groups = ['entries', 'characters', 'notes', 'collections'];

// Media identity is shared. Captions, roles and file names belong to each use.
function mediaLists(item) {
  return [item.images, item.references, ...(item.history ?? []).map(version => version.images)].filter(Boolean);
}

export function mediaUrls(state) {
  const urls = new Set();
  for (const item of [...state.entries, ...state.characters]) {
    for (const list of mediaLists(item)) for (const asset of list) {
      if (asset.url.startsWith('/media/')) urls.add(asset.url);
      if (asset.posterUrl) urls.add(asset.posterUrl);
    }
  }
  return urls;
}

export class Database {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    try {
      const version = this.db.prepare('PRAGMA user_version').get().user_version;
      if (version > 1) throw new Error('このデータベースは新しいバージョンのFrameで開いてください。');
      this.db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS records(
          kind TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(kind,id)
        );
        CREATE TABLE IF NOT EXISTS assets(url TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS links(
          kind TEXT, id TEXT, list INTEGER, position INTEGER,
          url TEXT REFERENCES assets(url), detail TEXT NOT NULL,
          PRIMARY KEY(kind,id,list,position),
          FOREIGN KEY(kind,id) REFERENCES records(kind,id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS asset_usage ON links(url);
        PRAGMA user_version = 1;
      `);
      this.put = this.db.prepare('INSERT INTO records VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data');
      this.remove = this.db.prepare('DELETE FROM records WHERE kind=? AND id=?');
      this.unlink = this.db.prepare('DELETE FROM links WHERE kind=? AND id=?');
      this.asset = this.db.prepare('INSERT OR IGNORE INTO assets VALUES (?,?)');
      this.link = this.db.prepare('INSERT INTO links VALUES (?,?,?,?,?,?)');
      this.config = this.db.prepare('INSERT OR REPLACE INTO config VALUES (1,?)');
    } catch (error) { this.db.close(); throw error; }
  }

  load() {
    const row = this.db.prepare('SELECT data FROM config WHERE id=1').get();
    if (!row) return null;
    const state = JSON.parse(row.data);
    const byKind = new Map();
    for (const kind of groups) {
      const order = kind === 'collections' ? 'ASC' : 'DESC';
      state[kind] = this.db.prepare('SELECT data FROM records WHERE kind=? ORDER BY rowid ' + order)
        .all(kind).map(record => JSON.parse(record.data));
      byKind.set(kind, new Map(state[kind].map(item => [item.id, mediaLists(item)])));
    }
    const assets = new Map(this.db.prepare('SELECT * FROM assets').all().map(r => [r.url, JSON.parse(r.data)]));
    for (const link of this.db.prepare('SELECT * FROM links ORDER BY kind,id,list,position').iterate()) {
      const asset = assets.get(link.url);
      if (!asset) throw new Error('素材情報が欠落しています。');
      byKind.get(link.kind).get(link.id)[link.list].push({ ...asset, ...JSON.parse(link.detail) });
    }
    return state;
  }

  // The caller shares unchanged records by reference and publishes only after COMMIT.
  commit(previous, state) {
    const changes = {};
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (previous?.settings !== state.settings) this.config.run(JSON.stringify({ schemaVersion: 4, settings: state.settings }));
      for (const kind of groups) {
        if (previous?.[kind] === state[kind]) continue;
        const old = new Map(previous?.[kind].map(item => [item.id, item]));
        const updated = [];
        const items = previous || kind === 'collections' ? state[kind] : [...state[kind]].reverse();
        for (const item of items) {
          const prior = old.get(item.id);
          old.delete(item.id);
          if (item === prior) continue;
          updated.push(item);
          const data = { ...item };
          if (item.images) data.images = [];
          if (item.references) data.references = [];
          if (item.history) data.history = item.history.map(version => ({ ...version, images: [] }));
          this.put.run(kind, item.id, JSON.stringify(data));
          if (prior && prior.images === item.images && prior.references === item.references && prior.history === item.history) continue;
          this.unlink.run(kind, item.id);
          mediaLists(item).forEach((list, index) => list.forEach(({ id, url, mime, kind: type, size, ...detail }, position) => {
            this.asset.run(url, JSON.stringify({ id, url, mime, kind: type, size }));
            this.link.run(kind, item.id, index, position, url, JSON.stringify(detail));
          }));
        }
        for (const id of old.keys()) this.remove.run(kind, id);
        if (updated.length || old.size) changes[kind] = { updated, removed: [...old.keys()] };
      }
      this.db.exec('COMMIT');
      return changes;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  close() { this.db.close(); }
}
