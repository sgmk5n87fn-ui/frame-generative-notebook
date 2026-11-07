import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { initialLibrary } from './samples.mjs';

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function cleanText(value, max = 10000) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new UserError('入力内容が長すぎるか、形式が正しくありません。');
  return value.trim();
}

export function cleanTags(value) {
  if (!Array.isArray(value) || value.length > 40) throw new UserError('タグは40個までにしてください。');
  return [...new Set(value.map(tag => cleanText(tag, 80)).filter(Boolean))];
}

export function entryFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UserError('作例の形式が正しくありません。');
  const sourceKind = ['own', 'found', 'sample'].includes(value.sourceKind) ? value.sourceKind : 'own';
  const sourceUrl = cleanText(value.sourceUrl, 2000);
  if (sourceUrl && !/^https?:\/\/[^\s]+$/i.test(sourceUrl)) throw new UserError('出典URLは http または https で入力してください。');
  return {
    title: cleanText(value.title, 200), prompt: cleanText(value.prompt, 100000),
    model: cleanText(value.model, 200), collectionId: cleanText(value.collectionId, 100),
    tags: cleanTags(value.tags ?? []), observation: cleanText(value.observation, 50000),
    conditions: cleanText(value.conditions, 10000), parentId: cleanText(value.parentId, 100),
    sourceKind, sourceUrl, favorite: value.favorite === true,
    status: ['keep', 'retry', 'unreviewed'].includes(value.status) ? value.status : 'unreviewed',
  };
}

export function noteFields(value, library) {
  if (!value || typeof value !== 'object') throw new UserError('知見の形式が正しくありません。');
  const title = cleanText(value.title, 200);
  if (!title) throw new UserError('知見のタイトルを入力してください。');
  if (!Array.isArray(value.relatedIds) || value.relatedIds.length > 100) throw new UserError('関連作例の形式が正しくありません。');
  return {
    title, content: cleanText(value.content, 100000), model: cleanText(value.model, 200),
    tags: cleanTags(value.tags ?? []), status: value.status === 'verified' ? 'verified' : 'hypothesis',
    relatedIds: [...new Set(value.relatedIds.filter(id => library.entries.some(entry => entry.id === id)))],
  };
}

export function imageType(bytes) {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ['png', 'image/png'];
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ['jpg', 'image/jpeg'];
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) return ['gif', 'image/gif'];
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return ['webp', 'image/webp'];
  if (bytes.subarray(4, 8).toString() === 'ftyp' && /avif|avis/.test(bytes.subarray(8, 32).toString())) return ['avif', 'image/avif'];
  return null;
}

export class LibraryStore {
  constructor(directory) { this.directory = directory; this.file = path.join(directory, 'library.json'); this.queue = Promise.resolve(); }
  async init() {
    await fs.mkdir(path.join(this.directory, 'media'), { recursive: true, mode: 0o700 });
    await this.acquireLock();
    try {
      try { this.state = JSON.parse(await fs.readFile(this.file, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw new Error(`ライブラリを読み込めません。元のファイルは保持しています: ${this.file}`, { cause: error });
        this.state = initialLibrary(); await this.write(this.state);
      }
      if (this.state.schemaVersion !== 1 || !Array.isArray(this.state.entries) || !Array.isArray(this.state.notes) || !Array.isArray(this.state.collections)) throw new Error('対応していないライブラリ形式です。');
      return this;
    } catch (error) { await this.releaseLock(); throw error; }
  }
  async acquireLock() {
    this.lockFile = path.join(this.directory, '.frame-lock');
    this.lockToken = randomUUID();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const handle = await fs.open(this.lockFile, 'wx', 0o600);
        try { await handle.writeFile(JSON.stringify({ pid: process.pid, token: this.lockToken })); }
        finally { await handle.close(); }
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const lock = await fs.readFile(this.lockFile, 'utf8').then(JSON.parse).catch(() => null);
        let alive = true;
        if (Number.isInteger(lock?.pid)) {
          try { process.kill(lock.pid, 0); }
          catch (reason) { if (reason.code === 'ESRCH') alive = false; }
        } else {
          const stat = await fs.stat(this.lockFile).catch(() => null);
          alive = Boolean(stat && Date.now() - stat.mtimeMs < 30000);
        }
        if (alive) throw new Error('このライブラリは別のFrameで開いています。先にそちらを終了してください。');
        await fs.unlink(this.lockFile).catch(reason => { if (reason.code !== 'ENOENT') throw reason; });
      }
    }
    throw new Error('ライブラリの起動を完了できませんでした。');
  }
  async releaseLock() {
    const lock = await fs.readFile(this.lockFile, 'utf8').then(JSON.parse).catch(() => null);
    if (lock?.token === this.lockToken) await fs.unlink(this.lockFile).catch(() => {});
  }
  async write(value) {
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    const handle = await fs.open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value, null, 2)); await handle.sync(); }
    finally { await handle.close(); }
    try { await fs.copyFile(this.file, `${this.file}.previous`); }
    catch (error) { if (error.code !== 'ENOENT') { await fs.unlink(temporary).catch(() => {}); throw error; } }
    await fs.rename(temporary, this.file);
  }
  mutate(fn) {
    const task = this.queue.catch(() => {}).then(async () => {
      const next = structuredClone(this.state);
      const result = await fn(next);
      await this.write(next);
      this.state = next;
      return result;
    });
    this.queue = task;
    return task;
  }
  async saveImage(file, dimensions = {}) {
    const type = imageType(file.buffer);
    if (!type) throw new UserError('PNG・JPEG・WebP・GIF・AVIFの画像を選んでください。');
    const id = createHash('sha256').update(file.buffer).digest('hex');
    const filename = `${id}.${type[0]}`;
    await fs.writeFile(path.join(this.directory, 'media', filename), file.buffer, { flag: 'wx', mode: 0o600 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    // Multipart names are sent as UTF-8 by browsers; busboy exposes latin1 strings.
    const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return { id, url: `/media/${filename}`, originalName: cleanText(decoded, 500), mime: type[1], size: file.size,
      width: Number.isFinite(dimensions.width) ? Math.max(0, Math.min(dimensions.width, 100000)) : 0,
      height: Number.isFinite(dimensions.height) ? Math.max(0, Math.min(dimensions.height, 100000)) : 0 };
  }
  async info() {
    const files = await fs.readdir(path.join(this.directory, 'media'));
    const sizes = await Promise.all(files.map(file => fs.stat(path.join(this.directory, 'media', file)).then(stat => stat.size)));
    return { directory: this.directory, mediaBytes: sizes.reduce((sum, size) => sum + size, 0), mediaCount: files.length };
  }
}
