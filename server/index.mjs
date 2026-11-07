import express from 'express';
import multer from 'multer';
import { ZipArchive } from 'archiver';
import { unzipSync } from 'fflate';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { LibraryStore, UserError, cleanText, entryFields, noteFields, imageType } from './store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 32 * 1024 * 1024, files: 24, fieldSize: 2 * 1024 * 1024 } });
const restoreUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 512 * 1024 * 1024, files: 1 } });
const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;

export async function startServer({ directory, port = 0, dev = false }) {
  const store = await new LibraryStore(directory).init();
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const hostname = req.hostname;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return res.status(403).json({ error: 'このアプリはローカルでのみ利用できます。' });
    const origin = req.get('origin');
    if (origin && origin !== `http://${req.get('host')}` && !(dev && ['http://127.0.0.1:5173', 'http://localhost:5173'].includes(origin))) return res.status(403).json({ error: '許可されていないリクエストです。' });
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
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
    const fields = entryFields(data);
    if (fields.sourceKind === 'sample' && original?.sourceKind !== 'sample') fields.sourceKind = 'own';
    const parent = !original && fields.parentId ? store.state.entries.find(entry => entry.id === fields.parentId && !entry.deletedAt) : null;
    const keep = key => {
      const ids = data[key] ?? [];
      if (!Array.isArray(ids) || ids.length > 24) throw new UserError('画像の指定が正しくありません。');
      const assets = key === 'keepImageIds' ? original?.images ?? [] : original?.references ?? parent?.references ?? [];
      return ids.map(id => assets.find(asset => asset.id === id)).filter(Boolean);
    };
    const images = keep('keepImageIds');
    const references = keep('keepReferenceIds');
    const dimensions = Array.isArray(data.dimensions) ? data.dimensions : [];
    for (const [index, file] of (req.files ?? []).entries()) {
      const target = file.fieldname === 'references' ? references : file.fieldname === 'images' ? images : null;
      if (!target) throw new UserError('画像の項目が正しくありません。');
      const asset = await store.saveImage(file, dimensions[index] ?? {});
      if (!target.some(item => item.id === asset.id)) target.push(asset);
    }
    if (images.length > 16 || references.length > 8) throw new UserError('生成画像は16枚、参照画像は8枚まで保存できます。');
    if (!fields.prompt && images.length === 0) throw new UserError('画像かプロンプトを追加してください。');
    const now = new Date().toISOString();
    const entry = await store.mutate(library => {
      if (fields.collectionId && !library.collections.some(collection => collection.id === fields.collectionId)) throw new UserError('コレクションが見つかりません。');
      if (fields.parentId && !library.entries.some(item => item.id === fields.parentId)) fields.parentId = '';
      const result = { ...fields, title: fields.title || fields.prompt.slice(0, 40) || images[0]?.originalName || '新しい作例',
        id: original?.id ?? randomUUID(), images, references, createdAt: original?.createdAt ?? now, updatedAt: now, deletedAt: null };
      if (original) library.entries[library.entries.findIndex(item => item.id === original.id)] = result;
      else library.entries.unshift(result);
      return result;
    });
    res.status(original ? 200 : 201).json(entry);
  };
  app.post('/api/entries', upload.any(), saveEntry);
  app.patch('/api/entries/:id', upload.any(), saveEntry);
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
    const urls = new Set(snapshot.entries.flatMap(entry => [...entry.images, ...entry.references]).map(asset => asset.url).filter(url => /^\/media\/[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/.test(url)));
    for (const url of urls) archive.file(path.join(directory, url.slice(1)), { name: url.slice(1) });
    await archive.finalize();
  });
  app.post('/api/restore', restoreUpload.single('backup'), async (req, res) => {
    if (!req.file) throw new UserError('バックアップZIPを選んでください。');
    let files;
    let total = 0;
    try {
      files = unzipSync(req.file.buffer, { filter: file => {
        total += file.originalSize;
        if (total > 1024 * 1024 * 1024 || file.originalSize > 128 * 1024 * 1024) throw new UserError('バックアップの展開サイズが上限を超えています。');
        return file.name === 'library.json' || /^media\/[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/.test(file.name);
      } });
    } catch (error) { throw error instanceof UserError ? error : new UserError('ZIPを読み込めません。Frameのバックアップを選んでください。'); }
    let incoming;
    try { incoming = JSON.parse(Buffer.from(files['library.json']).toString('utf8')); }
    catch { throw new UserError('バックアップにライブラリ情報がありません。'); }
    if (incoming.schemaVersion !== 1 || !Array.isArray(incoming.entries) || !Array.isArray(incoming.notes) || !Array.isArray(incoming.collections) || incoming.entries.length > 50000) throw new UserError('対応していないバックアップ形式です。');
    const ids = new Set();
    const validId = id => { if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id)) throw new UserError('バックアップのIDが正しくありません。'); ids.add(id); return id; };
    const safeDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : new Date().toISOString();
    const assetFor = asset => {
      if (!asset || typeof asset !== 'object') throw new UserError('画像データが正しくありません。');
      if (/^\/samples\/[a-z]+\.jpg$/.test(asset.url) && incoming.entries.some(entry => entry.sourceKind === 'sample' && entry.images?.some(image => image.url === asset.url))) return { ...asset, id: cleanText(asset.id, 100), originalName: cleanText(asset.originalName, 500) };
      if (!/^\/media\/[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/.test(asset.url)) throw new UserError('画像のパスが正しくありません。');
      const bytes = files[asset.url.slice(1)];
      const type = bytes && imageType(Buffer.from(bytes));
      const hash = bytes && createHash('sha256').update(bytes).digest('hex');
      if (!type || asset.url !== `/media/${hash}.${type[0]}`) throw new UserError('バックアップの画像が欠けているか、破損しています。');
      return { id: hash, url: asset.url, originalName: cleanText(asset.originalName, 500), mime: type[1], size: bytes.length,
        width: Number.isFinite(asset.width) ? asset.width : 0, height: Number.isFinite(asset.height) ? asset.height : 0 };
    };
    const collections = incoming.collections.map(collection => ({ id: validId(collection.id), name: cleanText(collection.name, 80), color: 'sage' }));
    const entries = incoming.entries.map(entry => {
      if (!Array.isArray(entry.images) || entry.images.length > 16 || !Array.isArray(entry.references) || entry.references.length > 8) throw new UserError('画像の枚数が正しくありません。');
      return { ...entryFields(entry), id: validId(entry.id), images: entry.images.map(assetFor), references: entry.references.map(assetFor), createdAt: safeDate(entry.createdAt), updatedAt: safeDate(entry.updatedAt), deletedAt: entry.deletedAt ? safeDate(entry.deletedAt) : null };
    });
    const notes = incoming.notes.map(note => ({ ...noteFields(note, { entries }), id: validId(note.id), createdAt: safeDate(note.createdAt), updatedAt: safeDate(note.updatedAt), isSample: note.isSample === true }));
    // Validation completes before any library records are changed. Existing IDs always win.
    const result = await store.mutate(async library => {
      for (const [name, bytes] of Object.entries(files)) {
        if (!name.startsWith('media/')) continue;
        await fs.writeFile(path.join(directory, name), bytes, { flag: 'wx', mode: 0o600 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      }
      let addedEntries = 0; let addedNotes = 0;
      for (const collection of collections) if (!library.collections.some(item => item.id === collection.id)) library.collections.push(collection);
      for (const entry of entries) if (!library.entries.some(item => item.id === entry.id)) { library.entries.push(entry); addedEntries++; }
      for (const note of notes) if (!library.notes.some(item => item.id === note.id)) { library.notes.push(note); addedNotes++; }
      library.entries.forEach(entry => { if (entry.collectionId && !library.collections.some(item => item.id === entry.collectionId)) entry.collectionId = ''; });
      return { addedEntries, addedNotes };
    }); res.json(result);
  });
  app.use(express.static(path.join(root, 'dist')));
  if (dev) app.use('/samples', express.static(path.join(root, 'public', 'samples')));
  app.use('/api', (_req, res) => res.status(404).json({ error: '操作が見つかりません。' }));
  app.get('/', (_req, res) => res.sendFile(path.join(root, 'dist', 'index.html')));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) { res.destroy(); return; }
    if (!(error instanceof UserError)) console.error(error);
    const message = error instanceof multer.MulterError ? 'ファイルが大きすぎるか、枚数が上限を超えています。画像は1枚32MBまでです。' : error instanceof UserError ? error.message : '保存できませんでした。ディスクの空き容量とアクセス権を確認してください。';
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
