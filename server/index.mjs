import express from 'express';
import multer from 'multer';
import { registerPreviews } from './previews.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { LibraryStore, UserError, cleanText, pinVersions, entryFields, characterFields, noteFields } from './store.mjs';
import { VIDEO_LIMIT, BACKUP_LIMIT } from './media.mjs';
import { registerBackups } from './export.mjs';
import { restoreBackup } from './backup.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function startServer({ directory, port = 0, dev = false }) {
  const store = await new LibraryStore(directory).init();
  const staging = path.join(directory, 'staging');
  await fs.mkdir(staging, { recursive: true, mode: 0o700 });
  // Remove leftovers from an interrupted import; the library lock prevents concurrent owners.
  for (const name of await fs.readdir(staging)) await fs.rm(path.join(staging, name), { recursive: true, force: true });
  const storage = multer.diskStorage({ destination: staging, filename: (_req, _file, cb) => cb(null, randomUUID()) });
  const upload = multer({ storage, limits: { fileSize: VIDEO_LIMIT, files: 48, fields: 1, fieldSize: 2 * 1024 * 1024 } });
  const restoreUpload = multer({ storage, limits: { fileSize: BACKUP_LIMIT, files: 128 } });
  store.inUse = 0;
  const withUpload = (middleware, handler) => (req, res, next) => middleware(req, res, async error => {
    store.inUse++;
    try { if (error) throw error; await handler(req, res); }
    catch (reason) { next(reason); }
    finally { store.inUse--; await Promise.all([...(req.files ?? []), ...(req.file ? [req.file] : [])].map(file => fs.unlink(file.path).catch(() => {}))); }
  });
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const hostname = req.hostname;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return res.status(403).json({ error: 'このアプリはローカルでのみ利用できます。' });
    const origin = req.get('origin');
    if (origin && origin !== `http://${req.get('host')}` && !(dev && ['http://127.0.0.1:5173', 'http://localhost:5173'].includes(origin))) return res.status(403).json({ error: '許可されていないリクエストです。' });
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/library', (req, res) => res.json({ ...store.snapshot(req.query.since), info: { directory } }));
  app.get('/api/storage', async (_req, res) => res.json(await store.info()));
  registerPreviews(app, store);
  app.use('/media', express.static(path.join(directory, 'media'), { immutable: true, maxAge: '1y', dotfiles: 'deny' }));

  const saveEntry = async (req, res) => {
    let data;
    try { data = JSON.parse(req.body.data); } catch { throw new UserError('作例のデータを読み込めません。'); }
    const original = req.params.id ? store.state.entries.find(entry => entry.id === req.params.id) : null;
    if (req.params.id && !original) throw new UserError('作例が見つかりません。', 404);
    if (original?.deletedAt) throw new UserError('先にゴミ箱から復元してください。');
    const fields = entryFields({ ...original, ...data });
    if (fields.sourceKind === 'sample' && original?.sourceKind !== 'sample') fields.sourceKind = 'own';
    const parent = !original && fields.parentId ? store.state.entries.find(entry => entry.id === fields.parentId && !entry.deletedAt) : null;
    const keep = key => {
      const ids = data[key] ?? [];
      if (!Array.isArray(ids) || ids.length > 24) throw new UserError('画像の指定が正しくありません。');
      const assets = key === 'keepImageIds'
        ? original?.images ?? []
        : [...(original?.references ?? []), ...(parent?.references ?? []), ...store.state.characters.flatMap(character => [...character.images, ...character.history.flatMap(v => v.images)])];
      const result = [];
      for (const id of ids) {
        const asset = assets.find(item => item.id === id);
        if (asset && !result.some(item => item.id === asset.id)) result.push(asset);
      }
      return result;
    };
    const images = keep('keepImageIds');
    const references = keep('keepReferenceIds');
    const dimensions = Array.isArray(data.dimensions) ? data.dimensions : [];
    const files = req.files ?? [];
    const mediaFiles = files.filter(file => ['images', 'references'].includes(file.fieldname));
    if (files.some(file => !['images', 'references'].includes(file.fieldname) && !/^poster-\d+$/.test(file.fieldname))) throw new UserError('素材の項目が正しくありません。');
    for (const [index, file] of mediaFiles.entries()) {
      const target = file.fieldname === 'references' ? references : file.fieldname === 'images' ? images : null;
      if (!target) throw new UserError('画像の項目が正しくありません。');
      const asset = await store.enqueue(() => store.saveMedia(file, dimensions[index] ?? {}));
      const posters = files.filter(item => item.fieldname === `poster-${index}`);
      if (posters.length > 1 || (posters.length && asset.kind !== 'video')) throw new UserError('サムネイルの指定が正しくありません。');
      if (posters[0]) asset.posterUrl = (await store.enqueue(() => store.saveMedia(posters[0], {}, true))).url;
      if (!target.some(item => item.id === asset.id)) target.push(asset);
    }
    if (images.length > 16 || references.length > 8) throw new UserError('生成素材は16件、参照素材は8件まで保存できます。');
    if (fields.blocks.length) fields.prompt = fields.blocks.map(b => b.text).filter(Boolean).join('\n');
    if (!fields.prompt && images.length === 0) throw new UserError('画像・動画かプロンプトを追加してください。');
    if (images.some(asset => asset.kind === 'video')) fields.mediaType = 'video';
    const now = new Date().toISOString();
    const entry = await store.mutate(library => {
      if (fields.collectionId && !library.collections.some(collection => collection.id === fields.collectionId)) throw new UserError('コレクションが見つかりません。');
      if (fields.parentId && !library.entries.some(item => item.id === fields.parentId)) fields.parentId = '';
      const validCharacterIds = new Set(library.characters.map(character => character.id));
      fields.characterIds = fields.characterIds.filter(id => validCharacterIds.has(id));
      fields.characterVersions = pinVersions(fields.characterIds, data.characterVersions ?? original?.characterVersions, library.characters);
      const result = { ...fields, title: fields.title || fields.prompt.slice(0, 40) || images[0]?.originalName || '新しい作例',
        id: original?.id ?? randomUUID(), images, references, createdAt: original?.createdAt ?? now, updatedAt: now, deletedAt: null };
      if (original && !library.entries.some(item => item.id === original.id && !item.deletedAt)) throw new UserError('作例が削除されました。', 409);
      library.entries = original ? library.entries.map(item => item.id === result.id ? result : item) : [result, ...library.entries];
      return result;
    });
    res.status(original ? 200 : 201).json(entry);
  };
  app.post('/api/entries', withUpload(upload.any(), saveEntry));
  app.patch('/api/entries/:id', withUpload(upload.any(), saveEntry));
  app.patch('/api/entries/:id/favorite', async (req, res) => {
    const result = await store.mutate(library => {
      const entry = library.entries.find(item => item.id === req.params.id);
      if (!entry) throw new UserError('作例が見つかりません。', 404);
      const updated = { ...entry, favorite: req.body.favorite === true, updatedAt: new Date().toISOString() };
      library.entries = library.entries.map(item => item === entry ? updated : item);
      return updated;
    }); res.json(result);
  });
  app.delete('/api/entries/:id', async (req, res) => {
    await store.mutate(library => {
      const entry = library.entries.find(item => item.id === req.params.id);
      if (!entry) throw new UserError('作例が見つかりません。', 404);
      if (req.query.permanent === '1') {
        if (!entry.deletedAt) throw new UserError('先に作例をゴミ箱に移動してください。');
        library.entries = library.entries.filter(item => item.id !== entry.id);
        library.notes = library.notes.map(note => note.relatedIds.includes(entry.id) ? { ...note, relatedIds: note.relatedIds.filter(id => id !== entry.id) } : note);
        library.entries = library.entries.map(item => item.parentId === entry.id ? { ...item, parentId: '' } : item);
      } else { const now = new Date().toISOString(); library.entries = library.entries.map(item => item === entry ? { ...item, deletedAt: now, updatedAt: now } : item); }
    }); res.json({ ok: true });
  });
  app.post('/api/entries/:id/restore', async (req, res) => {
    await store.mutate(library => {
      const entry = library.entries.find(item => item.id === req.params.id);
      if (!entry) throw new UserError('作例が見つかりません。', 404);
      library.entries = library.entries.map(item => item === entry ? { ...item, deletedAt: null, updatedAt: new Date().toISOString() } : item);
    }); res.json({ ok: true });
  });
  const saveCharacter = async (req, res) => {
    let data;
    try { data = JSON.parse(req.body.data); } catch { throw new UserError('人物・キャラのデータを読み込めません。'); }
    const original = req.params.id ? store.state.characters.find(character => character.id === req.params.id) : null;
    if (req.params.id && !original) throw new UserError('人物・キャラが見つかりません。', 404);
    const fields = characterFields({ ...original, ...data });
    const keepIds = data.keepImageIds ?? [];
    if (!Array.isArray(keepIds) || keepIds.length > 24) throw new UserError('画像の指定が正しくありません。');
    const existingMap = new Map((original?.images ?? []).map(asset => [asset.id, asset]));
    const kept = keepIds.map(id => existingMap.get(id)).filter(Boolean);
    const keptMap = new Map(kept.map(asset => [asset.id, asset]));
    const dimensions = Array.isArray(data.dimensions) ? data.dimensions : [];
    const files = req.files ?? [];
    const mediaFiles = files.filter(file => file.fieldname === 'images');
    if (files.some(file => file.fieldname !== 'images' && !/^poster-\d+$/.test(file.fieldname))) throw new UserError('素材の項目が正しくありません。');
    const uploaded = [];
    for (const [index, file] of mediaFiles.entries()) {
      const asset = await store.enqueue(() => store.saveMedia(file, dimensions[index] ?? {}));
      const posters = files.filter(item => item.fieldname === `poster-${index}`);
      if (posters.length > 1 || (posters.length && asset.kind !== 'video')) throw new UserError('サムネイルの指定が正しくありません。');
      if (posters[0]) asset.posterUrl = (await store.enqueue(() => store.saveMedia(posters[0], {}, true))).url;
      uploaded.push(asset);
    }
    const images = [];
    const addUnique = (asset, slot) => {
      if (!asset || images.some(item => item.id === asset.id)) return;
      const role = cleanText(data.roles?.[slot] ?? asset.role, 60);
      images.push({ ...asset, role });
    };
    if (Array.isArray(data.imageOrder) && data.imageOrder.length <= 40) {
      for (const [position, slot] of data.imageOrder.entries()) {
        if (slot && typeof slot.existingId === 'string') addUnique(keptMap.get(slot.existingId), position);
        else if (slot && Number.isInteger(slot.newIndex) && slot.newIndex >= 0 && slot.newIndex < uploaded.length) addUnique(uploaded[slot.newIndex], position);
      }
      for (const asset of kept) addUnique(asset, images.length);
      for (const asset of uploaded) addUnique(asset, images.length);
    } else {
      for (const asset of kept) addUnique(asset, images.length);
      for (const asset of uploaded) addUnique(asset, images.length);
    }
    if (images.length > 16) throw new UserError('参照画像は16件まで保存できます。');
    const now = new Date().toISOString();
    const character = await store.mutate(library => {
      if (original && !library.characters.includes(original)) throw new UserError('人物情報が変更されました。開き直してください。', 409);
      const { history = [], ...prior } = original ?? {};
      const result = { ...fields, id: original?.id ?? randomUUID(),
        version: (original?.version ?? 0) + 1, history: original ? [...history, prior] : [],
        change: cleanText(data.change, 400),
        images,
        createdAt: original?.createdAt ?? now, updatedAt: now };
      library.characters = original ? library.characters.map(item => item === original ? result : item) : [result, ...library.characters];
      return result;
    });
    res.status(original ? 200 : 201).json(character);
  };
  app.post('/api/characters', withUpload(upload.any(), saveCharacter));
  app.patch('/api/characters/:id', withUpload(upload.any(), saveCharacter));
  app.patch('/api/characters/:id/favorite', async (req, res) => {
    const result = await store.mutate(library => {
      const character = library.characters.find(item => item.id === req.params.id);
      if (!character) throw new UserError('人物・キャラが見つかりません。', 404);
      const updated = { ...character, favorite: req.body.favorite === true, updatedAt: new Date().toISOString() };
      library.characters = library.characters.map(item => item === character ? updated : item);
      return updated;
    }); res.json(result);
  });
  app.delete('/api/characters/:id', async (req, res) => {
    await store.mutate(library => {
      const exists = library.characters.some(item => item.id === req.params.id);
      if (!exists) throw new UserError('人物・キャラが見つかりません。', 404);
      library.characters = library.characters.filter(item => item.id !== req.params.id);
      library.entries = library.entries.map(entry => {
        if (!entry.characterIds.includes(req.params.id)) return entry;
        const characterIds = entry.characterIds.filter(id => id !== req.params.id);
        return { ...entry, characterIds, characterVersions: pinVersions(characterIds, entry.characterVersions, library.characters) };
      });
    }); res.json({ ok: true });
  });
  app.post('/api/notes', async (req, res) => {
    const result = await store.mutate(library => {
      const now = new Date().toISOString();
      const note = { ...noteFields(req.body, library), id: randomUUID(), createdAt: now, updatedAt: now, isSample: false };
      library.notes = [note, ...library.notes]; return note;
    }); res.status(201).json(result);
  });
  app.patch('/api/notes/:id', async (req, res) => {
    const result = await store.mutate(library => {
      const index = library.notes.findIndex(note => note.id === req.params.id);
      if (index === -1) throw new UserError('知見が見つかりません。', 404);
      library.notes = library.notes.slice();
      library.notes[index] = { ...library.notes[index], ...noteFields(req.body, library), updatedAt: new Date().toISOString() };
      return library.notes[index];
    }); res.json(result);
  });
  app.delete('/api/notes/:id', async (req, res) => {
    await store.mutate(library => { library.notes = library.notes.filter(note => note.id !== req.params.id); }); res.json({ ok: true });
  });
  app.post('/api/collections', async (req, res) => {
    const name = cleanText(req.body.name, 80);
    if (!name) throw new UserError('コレクション名を入力してください。');
    const collection = { id: randomUUID(), name, color: 'sage' };
    await store.mutate(library => {
      if (library.collections.some(item => item.name === name)) throw new UserError('同じ名前のコレクションがあります。');
      library.collections = [...library.collections, collection];
    }); res.status(201).json(collection);
  });
  app.delete('/api/collections/:id', async (req, res) => {
    await store.mutate(library => {
      library.collections = library.collections.filter(collection => collection.id !== req.params.id);
      library.entries = library.entries.map(entry => entry.collectionId === req.params.id ? { ...entry, collectionId: '' } : entry);
    }); res.json({ ok: true });
  });
  app.post('/api/samples/hide', async (_req, res) => {
    await store.mutate(library => {
      const now = new Date().toISOString();
      library.entries = library.entries.map(entry => entry.sourceKind === 'sample' && !entry.deletedAt ? { ...entry, deletedAt: now } : entry);
      library.notes = library.notes.filter(note => !note.isSample);
      library.settings = { ...library.settings, samplesHidden: true };
    }); res.json({ ok: true });
  });
  registerBackups(app, store);
  app.post('/api/restore', withUpload(restoreUpload.array('backup'), async (req, res) => {
    if (!req.files.length) throw new UserError('バックアップZIPを選んでください。');
    res.json(await restoreBackup(req.files.map(file => file.path), store, staging, req.query.check === '1'));
  }));
  app.use(express.static(path.join(root, 'dist')));
  if (dev) app.use('/samples', express.static(path.join(root, 'public', 'samples')));
  app.use('/api', (_req, res) => res.status(404).json({ error: '操作が見つかりません。' }));
  app.get('/', (_req, res) => res.sendFile(path.join(root, 'dist', 'index.html')));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) { res.destroy(); return; }
    if (!(error instanceof UserError)) console.error(error);
    const message = error instanceof multer.MulterError ? 'ファイルが大きすぎるか、枚数が上限を超えています。画像は32MB、動画は1GB、バックアップZIPは16GBまでです。' : error instanceof UserError ? error.message : '保存できませんでした。ディスクの空き容量とアクセス権を確認してください。';
    res.status(error.status || 400).json({ error: message });
  });
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  }).catch(async error => { await store.releaseLock(); throw error; });
  let closing;
  return { port: server.address().port, close: () => {
    if (!closing) closing = new Promise(resolve => server.close(resolve)).then(async () => { await store.queue.catch(() => {}); await store.releaseLock(); });
    return closing;
  }, store };
}
