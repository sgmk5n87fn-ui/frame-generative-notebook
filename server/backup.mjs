import yauzl from 'yauzl';
import fs from 'node:fs/promises';
import { createWriteStream, constants } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { UserError, cleanText, entryFields, characterFields, noteFields } from './store.mjs';
import { BACKUP_LIMIT, VIDEO_LIMIT, IMAGE_LIMIT, mediaPath, imagePath, inspectFile } from './media.mjs';
import { samplePictures } from './samples.mjs';

export async function restoreBackup(filename, store, stagingRoot) {
  const working = await fs.mkdtemp(path.join(stagingRoot, 'restore-'));
  let zip;
  try {
    zip = await yauzl.openPromise(filename, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true });
    const entries = []; const names = new Set(); let total = 0;
    for await (const entry of zip.eachEntry()) {
      total += entry.uncompressedSize;
      if (total > BACKUP_LIMIT || entry.uncompressedSize > (entry.fileName === 'library.json' ? 32 * 1024 * 1024 : VIDEO_LIMIT) || names.size >= 100000) throw new UserError('バックアップの展開サイズが上限を超えています（合計16GB・1ファイル1GBまで）。');
      if (names.has(entry.fileName)) throw new UserError('バックアップ内のファイル名が重複しています。');
      names.add(entry.fileName);
      if (entry.fileName === 'library.json' || mediaPath.test(`/${entry.fileName}`)) {
        if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) throw new UserError('バックアップ内のリンクには対応していません。');
        entries.push(entry);
      }
    }
    if (!names.has('library.json')) throw new UserError('バックアップにライブラリ情報がありません。');
    await fs.mkdir(path.join(working, 'media'), { mode: 0o700 });
    for (const entry of entries) {
      const stream = await zip.openReadStreamPromise(entry);
      await pipeline(stream, createWriteStream(path.join(working, entry.fileName), { flags: 'wx', mode: 0o600 }));
    }
    let incoming;
    try { incoming = JSON.parse(await fs.readFile(path.join(working, 'library.json'), 'utf8')); }
    catch { throw new UserError('バックアップのライブラリ情報を読み込めません。'); }
    if (![1, 2, 3].includes(incoming.schemaVersion) || !Array.isArray(incoming.entries) || !Array.isArray(incoming.notes) || !Array.isArray(incoming.collections) || (incoming.schemaVersion >= 3 && !Array.isArray(incoming.characters)) || (incoming.characters !== undefined && !Array.isArray(incoming.characters)) || incoming.entries.length > 50000 || incoming.notes.length > 50000 || incoming.collections.length > 50000 || (incoming.characters?.length ?? 0) > 50000) throw new UserError('対応していないバックアップ形式です。');
    const ids = new Set();
    const validId = id => { if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) || ids.has(id)) throw new UserError('バックアップのIDが正しくありません。'); ids.add(id); return id; };
    const safeDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : new Date().toISOString();
    const dimension = value => Number.isFinite(value) ? Math.max(0, Math.min(value, 100000)) : 0;
    const checked = new Map();
    const inspect = async url => {
      if (typeof url !== 'string' || !mediaPath.test(url) || !names.has(url.slice(1))) throw new UserError('バックアップの素材が欠けているか、パスが正しくありません。');
      if (!checked.has(url)) {
        const result = await inspectFile(path.join(working, url.slice(1)));
        if (!result || url !== `/media/${result.hash}.${result.type[0]}`) throw new UserError('バックアップの素材が破損しています。');
        if (result.size > (result.type[2] === 'video' ? VIDEO_LIMIT : IMAGE_LIMIT)) throw new UserError('バックアップの素材が上限サイズを超えています。');
        checked.set(url, result);
      }
      return checked.get(url);
    };
    const sampleUrls = new Set(samplePictures.map(([name]) => `/samples/${name}.jpg`));
    const assetFor = async (asset, isSample) => {
      if (!asset || typeof asset !== 'object') throw new UserError('素材の形式が正しくありません。');
      if (isSample && sampleUrls.has(asset.url)) return { id: cleanText(asset.id, 100), url: asset.url, originalName: cleanText(asset.originalName, 500), mime: 'image/jpeg', kind: 'image', size: 0, width: dimension(asset.width), height: dimension(asset.height) };
      const result = await inspect(asset.url);
      const restored = { id: result.hash, url: asset.url, originalName: cleanText(asset.originalName, 500), mime: result.type[1], kind: result.type[2], size: result.size, width: dimension(asset.width), height: dimension(asset.height) };
      if (restored.kind === 'video') {
        restored.duration = Number.isFinite(asset.duration) ? Math.max(0, Math.min(asset.duration, 86400)) : 0;
        if (asset.posterUrl) {
          if (!imagePath.test(asset.posterUrl)) throw new UserError('サムネイルのパスが正しくありません。');
          const poster = await inspect(asset.posterUrl);
          if (poster.type[2] !== 'image' || poster.size > 2 * 1024 * 1024) throw new UserError('サムネイルの形式が正しくありません。');
          restored.posterUrl = asset.posterUrl;
        }
      }
      return restored;
    };
    const collections = incoming.collections.map(collection => ({ id: validId(collection.id), name: cleanText(collection.name, 80), color: 'sage' }));
    const restoredCharacters = [];
    for (const character of incoming.characters ?? []) {
      if (!character || typeof character !== 'object' || !Array.isArray(character.images) || character.images.length > 16) throw new UserError('人物・キャラの素材件数が正しくありません。');
      const images = [];
      for (const asset of character.images) images.push(await assetFor(asset, false));
      const fields = characterFields(character);
      restoredCharacters.push({ ...fields, id: validId(character.id), images, createdAt: safeDate(character.createdAt), updatedAt: safeDate(character.updatedAt) });
    }
    const restoredEntries = [];
    for (const entry of incoming.entries) {
      if (!Array.isArray(entry.images) || entry.images.length > 16 || !Array.isArray(entry.references) || entry.references.length > 8) throw new UserError('素材の件数が正しくありません。');
      const images = []; const references = [];
      for (const asset of entry.images) images.push(await assetFor(asset, entry.sourceKind === 'sample'));
      for (const asset of entry.references) references.push(await assetFor(asset, false));
      const fields = entryFields(entry);
      if (images.some(asset => asset.kind === 'video')) fields.mediaType = 'video';
      restoredEntries.push({ ...fields, id: validId(entry.id), images, references, createdAt: safeDate(entry.createdAt), updatedAt: safeDate(entry.updatedAt), deletedAt: entry.deletedAt ? safeDate(entry.deletedAt) : null });
    }
    const notes = incoming.notes.map(note => ({ ...noteFields(note, { entries: restoredEntries }), id: validId(note.id), createdAt: safeDate(note.createdAt), updatedAt: safeDate(note.updatedAt), isSample: note.isSample === true }));
    // Copy verified files only after the entire archive and all records pass validation.
    return await store.mutate(async library => {
      for (const url of checked.keys()) await fs.copyFile(path.join(working, url.slice(1)), path.join(store.directory, url.slice(1)), constants.COPYFILE_EXCL).catch(error => { if (error.code !== 'EEXIST') throw error; });
      let addedEntries = 0; let addedNotes = 0; let addedCharacters = 0;
      for (const collection of collections) if (!library.collections.some(item => item.id === collection.id)) library.collections.push(collection);
      for (const character of restoredCharacters) if (!library.characters.some(item => item.id === character.id)) { library.characters.push(character); addedCharacters++; }
      for (const entry of restoredEntries) if (!library.entries.some(item => item.id === entry.id)) { library.entries.push(entry); addedEntries++; }
      for (const note of notes) if (!library.notes.some(item => item.id === note.id)) { library.notes.push(note); addedNotes++; }
      const validCharacterIds = new Set(library.characters.map(character => character.id));
      for (const entry of library.entries) {
        if (entry.collectionId && !library.collections.some(item => item.id === entry.collectionId)) entry.collectionId = '';
        if (entry.parentId && !library.entries.some(item => item.id === entry.parentId)) entry.parentId = '';
        entry.characterIds = (entry.characterIds || []).filter(id => validCharacterIds.has(id));
      }
      return { addedEntries, addedNotes, addedCharacters };
    });
  } catch (error) {
    if (error instanceof UserError || ['ENOSPC', 'EACCES', 'EROFS'].includes(error.code)) throw error;
    throw new UserError('ZIPを読み込めません。破損していないFrameのバックアップを選んでください。');
  } finally { zip?.close(); await fs.rm(working, { recursive: true, force: true }); }
}
