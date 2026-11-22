import express from 'express';
import multer from 'multer';
import { ZipArchive } from 'archiver';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { LibraryStore, UserError, cleanText, entryFields, characterFields, noteFields } from './store.mjs';
import { VIDEO_LIMIT, BACKUP_LIMIT, mediaPath } from './media.mjs';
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
  const restoreUpload = multer({ storage, limits: { fileSize: BACKUP_LIMIT, files: 1 } });
  const withUpload = (middleware, handler) => (req, res, next) => middleware(req, res, async error => {
    try { if (error) throw error; await handler(req, res); }
    catch (reason) { next(reason); }
    finally { await Promise.all([...(req.files ?? []), ...(req.file ? [req.file] : [])].map(file => fs.unlink(file.path).catch(() => {}))); }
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
  app.get('/api/library', async (_req, res) => res.json({ ...store.state, info: await store.info() }));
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
        : [...(original?.references ?? []), ...(parent?.references ?? []), ...store.state.characters.flatMap(character => character.images)];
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
      const asset = await store.saveMedia(file, dimensions[index] ?? {});
      const posters = files.filter(item => item.fieldname === `poster-${index}`);
      if (posters.length > 1 || (posters.length && asset.kind !== 'video')) throw new UserError('サムネイルの指定が正しくありません。');
      if (posters[0]) asset.posterUrl = (await store.saveMedia(posters[0], {}, true)).url;
      if (!target.some(item => item.id === asset.id)) target.push(asset);
    }
    if (images.length > 16 || references.length > 8) throw new UserError('生成素材は16件、参照素材は8件まで保存できます。');
    if (!fields.prompt && images.length === 0) throw new UserError('画像・動画かプロンプトを追加してください。');
    if (images.some(asset => asset.kind === 'video')) fields.mediaType = 'video';
    const now = new Date().toISOString();
    const entry = await store.mutate(library => {
      if (fields.collectionId && !library.collections.some(collection => collection.id === fields.collectionId)) throw new UserError('コレクションが見つかりません。');
      if (fields.parentId && !library.entries.some(item => item.id === fields.parentId)) fields.parentId = '';
      const validCharacterIds = new Set(library.characters.map(character => character.id));
      fields.characterIds = fields.characterIds.filter(id => validCharacterIds.has(id));
      const result = { ...fields, title: fields.title || fields.prompt.slice(0, 40) || images[0]?.originalName || '新しい作例',
        id: original?.id ?? randomUUID(), images, references, createdAt: original?.createdAt ?? now, updatedAt: now, deletedAt: null };
      if (original) library.entries[library.entries.findIndex(item => item.id === original.id)] = result;
      else library.entries.unshift(result);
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
      entry.favorite = req.body.favorite === true; entry.updatedAt = new Date().toISOString(); return entry;
    }); res.json(result);
  });
  app.delete('/api/entries/:id', async (req, res) => {
    await store.mutate(library => {
      const entry = library.entries.find(item => item.id === req.params.id);
      if (!entry) throw new UserError('作例が見つかりません。', 404);
      if (req.query.permanent === '1') {
        if (!entry.deletedAt) throw new UserError('先に作例をゴミ箱に移動してください。');
        library.entries = library.entries.filter(item => item.id !== entry.id);
        library.notes.forEach(note => { note.relatedIds = note.relatedIds.filter(id => id !== entry.id); });
        library.entries.forEach(item => { if (item.parentId === entry.id) item.parentId = ''; });
      } else { entry.deletedAt = new Date().toISOString(); entry.updatedAt = entry.deletedAt; }
    }); res.json({ ok: true });
  });
  app.post('/api/entries/:id/restore', async (req, res) => {
    await store.mutate(library => {
      const entry = library.entries.find(item => item.id === req.params.id);
      if (!entry) throw new UserError('作例が見つかりません。', 404);
      entry.deletedAt = null; entry.updatedAt = new Date().toISOString();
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
      const asset = await store.saveMedia(file, dimensions[index] ?? {});
      const posters = files.filter(item => item.fieldname === `poster-${index}`);
      if (posters.length > 1 || (posters.length && asset.kind !== 'video')) throw new UserError('サムネイルの指定が正しくありません。');
      if (posters[0]) asset.posterUrl = (await store.saveMedia(posters[0], {}, true)).url;
      uploaded.push(asset);
    }
    const images = [];
    const addUnique = asset => { if (asset && !images.some(item => item.id === asset.id)) images.push(asset); };
    if (Array.isArray(data.imageOrder) && data.imageOrder.length <= 40) {
      for (const slot of data.imageOrder) {
        if (slot && typeof slot.existingId === 'string') addUnique(keptMap.get(slot.existingId));
        else if (slot && Number.isInteger(slot.newIndex) && slot.newIndex >= 0 && slot.newIndex < uploaded.length) addUnique(uploaded[slot.newIndex]);
      }
      for (const asset of kept) addUnique(asset);
      for (const asset of uploaded) addUnique(asset);
    } else {
      for (const asset of kept) addUnique(asset);
      for (const asset of uploaded) addUnique(asset);
    }
    if (images.length > 16) throw new UserError('参照画像は16件まで保存できます。');
    const now = new Date().toISOString();
    const character = await store.mutate(library => {
      const result = { ...fields, id: original?.id ?? randomUUID(), images, createdAt: original?.createdAt ?? now, updatedAt: now };
      if (original) library.characters[library.characters.findIndex(item => item.id === original.id)] = result;
      else library.characters.unshift(result);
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
      character.favorite = req.body.favorite === true; character.updatedAt = new Date().toISOString(); return character;
    }); res.json(result);
  });
  app.delete('/api/characters/:id', async (req, res) => {
    await store.mutate(library => {
      const exists = library.characters.some(item => item.id === req.params.id);
      if (!exists) throw new UserError('人物・キャラが見つかりません。', 404);
      library.characters = library.characters.filter(item => item.id !== req.params.id);
      library.entries.forEach(entry => { entry.characterIds = (entry.characterIds || []).filter(id => id !== req.params.id); });
    }); res.json({ ok: true });
  });
  app.post('/api/notes', async (req, res) => {
    const result = await store.mutate(library => {
      const now = new Date().toISOString();
      const note = { ...noteFields(req.body, library), id: randomUUID(), createdAt: now, updatedAt: now, isSample: false };
      library.notes.unshift(note); return note;
    }); res.status(201).json(result);
  });
  app.patch('/api/notes/:id', async (req, res) => {
    const result = await store.mutate(library => {
      const index = library.notes.findIndex(note => note.id === req.params.id);
      if (index === -1) throw new UserError('知見が見つかりません。', 404);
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
      library.collections.push(collection);
    }); res.status(201).json(collection);
  });
  app.delete('/api/collections/:id', async (req, res) => {
    await store.mutate(library => {
      library.collections = library.collections.filter(collection => collection.id !== req.params.id);
      library.entries.forEach(entry => { if (entry.collectionId === req.params.id) entry.collectionId = ''; });
    }); res.json({ ok: true });
  });
  app.post('/api/samples/hide', async (_req, res) => {
    await store.mutate(library => {
      const now = new Date().toISOString();
      library.entries.forEach(entry => { if (entry.sourceKind === 'sample' && !entry.deletedAt) entry.deletedAt = now; });
      library.notes = library.notes.filter(note => !note.isSample);
      library.settings.samplesHidden = true;
    }); res.json({ ok: true });
  });
  app.get('/api/backup', async (_req, res, next) => {
    await store.queue.catch(() => {});
    const snapshot = structuredClone(store.state);
    res.attachment(`Frame-backup-${new Date().toISOString().slice(0, 10)}.zip`);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', next);
    archive.pipe(res);
    archive.append(JSON.stringify(snapshot, null, 2), { name: 'library.json' });
    const urls = new Set([
      ...snapshot.entries.flatMap(entry => [...entry.images, ...entry.references]),
      ...(snapshot.characters || []).flatMap(character => character.images || []),
    ].flatMap(asset => [asset.url, asset.posterUrl]).filter(url => typeof url === 'string' && mediaPath.test(url)));
    res.once('close', () => { if (!res.writableEnded) archive.abort(); });
    archive.on('warning', next);
    for (const url of urls) archive.file(path.join(directory, url.slice(1)), { name: url.slice(1) });
    await archive.finalize();
  });
  app.post('/api/restore', withUpload(restoreUpload.single('backup'), async (req, res) => {
    if (!req.file) throw new UserError('バックアップZIPを選んでください。');
    res.json(await restoreBackup(req.file.path, store, staging));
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
