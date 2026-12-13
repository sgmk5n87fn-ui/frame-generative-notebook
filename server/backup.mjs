import yauzl from 'yauzl';
import fs from 'node:fs/promises';
import { createWriteStream, constants } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { UserError, cleanText, pinVersions, entryFields, characterFields, noteFields } from './store.mjs';
import { BACKUP_LIMIT, VIDEO_LIMIT, IMAGE_LIMIT, mediaPath, imagePath, inspectFile } from './media.mjs';
import { samplePictures } from './samples.mjs';

import { JSON_LIMIT, digest } from './export.mjs';

async function extract(filename, working, names, number) {
  const zip = await yauzl.openPromise(filename, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true });
  const local = new Set();
  let total = 0;
  const metadata = path.join(working, 'library-' + number);
  let header;
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      total += entry.uncompressedSize;
      const max = name === 'library.json' ? JSON_LIMIT : name === 'frame.json' ? 4096 : VIDEO_LIMIT;
      if (total > BACKUP_LIMIT || entry.uncompressedSize > max || local.size >= 100000) throw new UserError('バックアップの展開サイズが上限を超えています。');
      if (local.has(name)) throw new UserError('バックアップ内のファイル名が重複しています。');
      local.add(name);
      if (name !== 'library.json' && name !== 'frame.json' && !mediaPath.test('/' + name)) continue;
      if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) throw new UserError('バックアップ内のリンクには対応していません。');
      if (name === 'frame.json') {
        const chunks = [];
        for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk);
        header = JSON.parse(Buffer.concat(chunks));
        continue;
      }
      if (names.has(name)) throw new UserError('同じ素材を含むZIPが複数選択されています。');
      const target = name === 'library.json' ? metadata : path.join(working, name);
      await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(target, { flags: 'wx', mode: 0o600 }));
      if (name !== 'library.json') names.add(name);
    }
    const hasMetadata = local.has('library.json');
    if (!header && hasMetadata) return { id: 'legacy', index: 0, count: 1, metadata };
    if (!header || typeof header.id !== 'string' || !Number.isInteger(header.index) || !Number.isInteger(header.count) ||
        header.index < 0 || header.index >= header.count || hasMetadata !== (header.index === 0)) throw new UserError('分割ZIPの構成が正しくありません。');
    if (hasMetadata && digest(await fs.readFile(metadata)) !== header.hash) throw new UserError('管理情報のチェックサムが一致しません。');
    return { ...header, metadata };
  } finally { zip.close(); }
}

export async function restoreBackup(filenames, store, stagingRoot, verifyOnly = false) {
  const working = await fs.mkdtemp(path.join(stagingRoot, 'restore-'));
  try {
    const names = new Set();
    const sets = new Map();
    await fs.mkdir(path.join(working, 'media'), { mode: 0o700 });
    for (const [i, filename] of filenames.entries()) {
      const part = await extract(filename, working, names, i);
      if (!sets.has(part.id)) sets.set(part.id, new Map());
      const parts = sets.get(part.id);
      if (parts.has(part.index)) throw new UserError('同じ分割ZIPが選択されています。');
      parts.set(part.index, part);
    }
    const manifests = [];
    for (const parts of sets.values()) {
      const head = parts.get(0);
      if (!head || head.count !== parts.size || [...parts.values()].some(part => part.hash !== head.hash || part.count !== head.count))
        throw new UserError('分割ZIPが揃っていません。すべてのパートを選択してください。');
      manifests.push(head);
    }
    const chosen = manifests.find(m => m.incremental) ?? manifests[0];
    if (manifests.length !== (chosen.incremental ? 2 : 1) || manifests.filter(m => m.incremental).length > 1)
      throw new UserError('フルバックアップ一式と、必要なら差分一式を選んでください。');
    if (chosen.incremental && !manifests.some(m => !m.incremental && m.id === chosen.baseId))
      throw new UserError('この差分を作成したときのフルバックアップが必要です。');
    let incoming;
    try { incoming = JSON.parse(await fs.readFile(chosen.metadata, 'utf8')); }
    catch { throw new UserError('バックアップのライブラリ情報を読み込めません。'); }
    if (![1, 2, 3, 4].includes(incoming.schemaVersion) || !Array.isArray(incoming.entries) || !Array.isArray(incoming.notes) || !Array.isArray(incoming.collections) || (incoming.schemaVersion >= 3 && !Array.isArray(incoming.characters)) || (incoming.characters !== undefined && !Array.isArray(incoming.characters)) || incoming.entries.length > 50000 || incoming.notes.length > 50000 || incoming.collections.length > 50000 || (incoming.characters?.length ?? 0) > 50000) throw new UserError('対応していないバックアップ形式です。');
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
    async function readVersion(value, id, version) {
      if (!Array.isArray(value.images) || value.images.length > 16) throw new UserError('人物・キャラの素材件数が正しくありません。');
      const images = [];
      for (const asset of value.images) images.push({ ...await assetFor(asset, false), role: cleanText(asset.role, 60) });
      return { ...characterFields(value), id, images, version, change: cleanText(value.change, 400),
        createdAt: safeDate(value.createdAt), updatedAt: safeDate(value.updatedAt) };
    }
    const restoredCharacters = [];
    for (const character of incoming.characters ?? []) {
      const id = validId(character.id);
      const history = [];
      for (const version of character.history ?? []) history.push(await readVersion(version, id, history.length + 1));
      restoredCharacters.push({ ...await readVersion(character, id, history.length + 1), history });
    }
    const restoredEntries = [];
    for (const entry of incoming.entries) {
      if (!Array.isArray(entry.images) || entry.images.length > 16 || !Array.isArray(entry.references) || entry.references.length > 8) throw new UserError('素材の件数が正しくありません。');
      const images = []; const references = [];
      for (const asset of entry.images) images.push(await assetFor(asset, entry.sourceKind === 'sample'));
      for (const asset of entry.references) references.push(await assetFor(asset, false));
      const fields = entryFields(entry);
      fields.characterVersions = pinVersions(fields.characterIds, entry.characterVersions, restoredCharacters);
      if (images.some(asset => asset.kind === 'video')) fields.mediaType = 'video';
      restoredEntries.push({ ...fields, id: validId(entry.id), images, references, createdAt: safeDate(entry.createdAt), updatedAt: safeDate(entry.updatedAt), deletedAt: entry.deletedAt ? safeDate(entry.deletedAt) : null });
    }
    const entryIds = new Set(restoredEntries.map(item => item.id));
    const notes = incoming.notes.map(note => ({ ...noteFields(note, { entryIds }), id: validId(note.id), createdAt: safeDate(note.createdAt), updatedAt: safeDate(note.updatedAt), isSample: note.isSample === true }));
    if (verifyOnly) return { verified: true, files: checked.size };
    return await store.mutate(async library => {
      store.stats = null;
      for (const url of checked.keys()) {
        const target = path.join(store.directory, url.slice(1));
        await fs.copyFile(path.join(working, url.slice(1)), target, constants.COPYFILE_EXCL).catch(async error => {
          if (error.code !== 'EEXIST') throw error;
          if ((await inspectFile(target))?.hash !== checked.get(url).hash) throw new UserError('保存先に破損した素材があります。');
        });
      }
      store.stats = null;
      function merge(kind, items) {
        const seen = new Set(library[kind].map(item => item.id));
        const added = items.filter(item => !seen.has(item.id));
        library[kind] = [...library[kind], ...added];
        return added.length;
      }
      merge('collections', collections);
      const addedCharacters = merge('characters', restoredCharacters);
      const validCharacters = new Set(library.characters.map(item => item.id));
      const validCollections = new Set(library.collections.map(item => item.id));
      const validEntries = new Set([...library.entries, ...restoredEntries].map(item => item.id));
      for (const entry of restoredEntries) {
        if (!validCollections.has(entry.collectionId)) entry.collectionId = '';
        if (!validEntries.has(entry.parentId)) entry.parentId = '';
        entry.characterIds = entry.characterIds.filter(id => validCharacters.has(id));
        entry.characterVersions = pinVersions(entry.characterIds, entry.characterVersions, library.characters);
      }
      const addedEntries = merge('entries', restoredEntries);
      const addedNotes = merge('notes', notes);
      return { addedEntries, addedNotes, addedCharacters };
    });
  } catch (error) {
    if (error instanceof UserError || ['ENOSPC', 'EACCES', 'EROFS'].includes(error.code)) throw error;
    throw new UserError('ZIPを読み込めません。破損していないFrameのバックアップを選んでください。');
  } finally { await fs.rm(working, { recursive: true, force: true }); }
}
