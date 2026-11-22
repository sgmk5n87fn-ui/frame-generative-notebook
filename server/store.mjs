import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { initialLibrary } from './samples.mjs';
import { inspectFile, IMAGE_LIMIT, VIDEO_LIMIT, upgradeLibrary } from './media.mjs';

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

export function cleanIds(value, max = 40) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) throw new UserError('関連付けの指定が正しくありません。');
  return [...new Set(value.map(id => cleanText(id, 100)).filter(Boolean))];
}

export function entryFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UserError('作例の形式が正しくありません。');
  const sourceKind = ['own', 'found', 'sample'].includes(value.sourceKind) ? value.sourceKind : 'own';
  const sourceUrl = cleanText(value.sourceUrl, 2000);
  if (sourceUrl && !/^https?:\/\/[^\s]+$/i.test(sourceUrl)) throw new UserError('出典URLは http または https で入力してください。');
  return {
    title: cleanText(value.title, 200), prompt: cleanText(value.prompt, 100000),
    mediaType: value.mediaType === 'video' ? 'video' : 'image',
    negativePrompt: cleanText(value.negativePrompt, 50000), videoSettings: videoFields(value.videoSettings),
    model: cleanText(value.model, 200), collectionId: cleanText(value.collectionId, 100),
    characterIds: cleanIds(value.characterIds),
    tags: cleanTags(value.tags ?? []), observation: cleanText(value.observation, 50000),
    conditions: cleanText(value.conditions, 10000), parentId: cleanText(value.parentId, 100),
    sourceKind, sourceUrl, favorite: value.favorite === true,
    status: ['keep', 'retry', 'unreviewed'].includes(value.status) ? value.status : 'unreviewed',
  };
}

export function characterFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UserError('人物・キャラの形式が正しくありません。');
  const name = cleanText(value.name, 200);
  if (!name) throw new UserError('人物・キャラの名前を入力してください。');
  return {
    name,
    summary: cleanText(value.summary, 400),
    prompt: cleanText(value.prompt, 100000),
    negativePrompt: cleanText(value.negativePrompt, 50000),
    model: cleanText(value.model, 200),
    conditions: cleanText(value.conditions, 20000),
    profile: cleanText(value.profile, 100000),
    tags: cleanTags(value.tags ?? []),
    favorite: value.favorite === true,
  };
}

export function videoFields(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UserError('動画の生成条件が正しくありません。');
  const optionalNumber = (input, max) => {
    if (input === '' || input === undefined || input === null) return null;
    if (typeof input !== 'number' || !Number.isFinite(input) || input <= 0 || input > max) throw new UserError('秒数は3600秒、FPSは240までの正の数で入力してください。');
    return input;
  };
  return {
    mode: ['', 'text-to-video', 'image-to-video', 'frames-to-video', 'reference-to-video', 'video-to-video', 'other'].includes(value.mode) ? value.mode : '',
    duration: optionalNumber(value.duration, 3600), fps: optionalNumber(value.fps, 240),
    aspectRatio: cleanText(value.aspectRatio, 40), audio: ['on', 'off'].includes(value.audio) ? value.audio : 'unspecified',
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

export class LibraryStore {
  constructor(directory) { this.directory = directory; this.file = path.join(directory, 'library.json'); this.queue = Promise.resolve(); }
  async init() {
    await fs.mkdir(path.join(this.directory, 'media'), { recursive: true, mode: 0o700 });
    await this.acquireLock();
    try {
      let fresh = false;
      try { this.state = JSON.parse(await fs.readFile(this.file, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw new Error(`ライブラリを読み込めません。元のファイルは保持しています: ${this.file}`, { cause: error });
        this.state = initialLibrary(); fresh = true;
      }
      if (![1, 2, 3].includes(this.state.schemaVersion) || !Array.isArray(this.state.entries) || !Array.isArray(this.state.notes) || !Array.isArray(this.state.collections) || (this.state.schemaVersion >= 3 && !Array.isArray(this.state.characters))) throw new Error('対応していないライブラリ形式です。');
      const migrating = this.state.schemaVersion < 3;
      if (!fresh && migrating) {
        const snapshotName = this.state.schemaVersion === 1 ? 'library.before-video.json' : 'library.before-characters.json';
        await fs.copyFile(this.file, path.join(this.directory, snapshotName), constants.COPYFILE_EXCL).catch(error => { if (error.code !== 'EEXIST') throw error; });
      }
      this.state = upgradeLibrary(this.state);
      if (fresh || migrating) await this.write(this.state);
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
  async saveMedia(file, dimensions = {}, poster = false) {
    const inspected = await inspectFile(file.path);
    if (!inspected || (poster && inspected.type[2] !== 'image')) throw new UserError('PNG・JPEG・WebP・GIF・AVIF、MP4・MOV・WebMを選んでください。');
    const { type, hash: id, size } = inspected;
    if (size > (poster ? 2 * 1024 * 1024 : type[2] === 'video' ? VIDEO_LIMIT : IMAGE_LIMIT)) throw new UserError(poster ? 'サムネイルが大きすぎます。' : '画像は32MB、動画は1GBまで保存できます。');
    const filename = `${id}.${type[0]}`;
    await fs.chmod(file.path, 0o600);
    await fs.copyFile(file.path, path.join(this.directory, 'media', filename), constants.COPYFILE_EXCL).catch(error => { if (error.code !== 'EEXIST') throw error; });
    // Multipart names are sent as UTF-8 by browsers; busboy exposes latin1 strings.
    const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return { id, url: `/media/${filename}`, originalName: cleanText(decoded, 500), mime: type[1], kind: type[2], size,
      width: Number.isFinite(dimensions.width) ? Math.max(0, Math.min(dimensions.width, 100000)) : 0,
      height: Number.isFinite(dimensions.height) ? Math.max(0, Math.min(dimensions.height, 100000)) : 0,
      ...(type[2] === 'video' ? { duration: Number.isFinite(dimensions.duration) ? Math.max(0, Math.min(dimensions.duration, 86400)) : 0 } : {}) };
  }
  async info() {
    const files = await fs.readdir(path.join(this.directory, 'media'));
    const sizes = await Promise.all(files.map(file => fs.stat(path.join(this.directory, 'media', file)).then(stat => stat.size)));
    return { directory: this.directory, mediaBytes: sizes.reduce((sum, size) => sum + size, 0), mediaCount: files.length };
  }
}
