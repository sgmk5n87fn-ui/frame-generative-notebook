import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';

export const IMAGE_LIMIT = 32 * 1024 * 1024;
export const VIDEO_LIMIT = 1024 * 1024 * 1024;
export const BACKUP_LIMIT = 16 * 1024 * 1024 * 1024;
export const mediaPath = /^\/media\/([a-f0-9]{64})\.(png|jpg|webp|gif|avif|mp4|mov|webm)$/;
export const imagePath = /^\/media\/[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/;

export function imageType(bytes) {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ['png', 'image/png'];
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ['jpg', 'image/jpeg'];
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) return ['gif', 'image/gif'];
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return ['webp', 'image/webp'];
  if (bytes.subarray(4, 8).toString() === 'ftyp' && /avif|avis/.test(bytes.subarray(8, 40).toString())) return ['avif', 'image/avif'];
  return null;
}

export function mediaType(bytes) {
  const image = imageType(bytes);
  if (image) return [...image, 'image'];
  if (bytes.length < 12) return null;
  if (bytes.subarray(4, 8).toString() === 'ftyp') {
    const brands = bytes.subarray(8, 64).toString('ascii');
    if (/qt  /.test(brands)) return ['mov', 'video/quicktime', 'video'];
    if (/(isom|iso[2-9]|mp4[12]|avc1|M4V |dash|MSNV)/.test(brands)) return ['mp4', 'video/mp4', 'video'];
  }
  if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && bytes.subarray(0, 4096).includes(Buffer.from('webm'))) return ['webm', 'video/webm', 'video'];
  return null;
}

export async function inspectFile(filename) {
  const handle = await fs.open(filename, 'r');
  let header;
  try { const result = await handle.read(Buffer.alloc(4096), 0, 4096, 0); header = result.buffer.subarray(0, result.bytesRead); }
  finally { await handle.close(); }
  const type = mediaType(header);
  if (!type) return null;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return { type, hash: hash.digest('hex'), size: (await fs.stat(filename)).size };
}

export const assetKind = asset => asset.kind === 'video' || asset.mime?.startsWith('video/') ? 'video' : 'image';
export const defaultVideoSettings = () => ({ mode: '', duration: null, fps: null, aspectRatio: '', audio: 'unspecified' });

export function upgradeLibrary(library) {
  const characters = Array.isArray(library.characters)
    ? library.characters.map(character => ({
      ...character,
      summary: character.summary || '',
      prompt: character.prompt || '',
      negativePrompt: character.negativePrompt || '',
      model: character.model || '',
      conditions: character.conditions || '',
      profile: character.profile || '',
      tags: Array.isArray(character.tags) ? character.tags : [],
      favorite: character.favorite === true,
      images: Array.isArray(character.images) ? character.images.map(asset => ({ ...asset, kind: assetKind(asset) })) : [],
    }))
    : [];
  const characterIds = new Set(characters.map(character => character.id));
  return {
    ...library, schemaVersion: 3, characters,
    entries: library.entries.map(entry => ({
      ...entry,
      mediaType: entry.mediaType === 'video' || entry.images.some(asset => assetKind(asset) === 'video') ? 'video' : 'image',
      negativePrompt: entry.negativePrompt || '', videoSettings: { ...defaultVideoSettings(), ...entry.videoSettings },
      characterIds: Array.isArray(entry.characterIds) ? [...new Set(entry.characterIds.filter(id => characterIds.has(id)))] : [],
      images: entry.images.map(asset => ({ ...asset, kind: assetKind(asset) })),
      references: entry.references.map(asset => ({ ...asset, kind: assetKind(asset) })),
    })),
  };
}
