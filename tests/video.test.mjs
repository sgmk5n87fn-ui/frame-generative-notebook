import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { startServer } from '../server/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const settings = { mode: 'image-to-video', duration: 5, fps: 24, aspectRatio: '16:9', audio: 'on' };
const fixtures = await Promise.all(['mp4', 'mov', 'webm'].map(extension => fs.readFile(path.join(root, `tests/fixtures/motion.${extension}`))));
const poster = await fs.readFile(path.join(root, 'public/samples/abstract.jpg'));

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-video-'));
  const server = await startServer({ directory }); const url = `http://127.0.0.1:${server.port}`;
  t.after(async () => { await server.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const request = async (route, method = 'GET', body) => {
    const response = await fetch(`${url}/api${route}`, { method, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined, headers: body instanceof FormData ? {} : { 'Content-Type': 'application/json' } });
    return { response, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : new Uint8Array(await response.arrayBuffer()) };
  };
  return { ...server, directory, url, request };
}
function form(bytes, extension = 'mp4', data = {}, reference = false) {
  const result = new FormData();
  result.append(reference ? 'references' : 'images', new Blob([bytes]), `カメラの動き.${extension}`);
  result.append('poster-0', new Blob([poster]), 'poster.jpg');
  result.append('data', JSON.stringify({ title: 'カメラの動きの実験', prompt: 'Slow camera movement.', tags: ['カメラ'], videoSettings: settings, negativePrompt: 'flicker, distortion', dimensions: [{ width: 320, height: 180, duration: 2 }], ...data }));
  return result;
}
async function restore(app, bytes) { const data = new FormData(); data.append('backup', new Blob([bytes]), 'backup.zip'); return app.request('/restore', 'POST', data); }

test('MP4・MOV・WebMの原本、サムネイル、動画条件を保存し、範囲指定で再生・シークできる', async t => {
  const app = await fixture(t);
  for (const [index, extension] of ['mp4', 'mov', 'webm'].entries()) {
    const { data, response } = await app.request('/entries', 'POST', form(fixtures[index], extension));
    assert.equal(response.status, 201); assert.equal(data.mediaType, 'video');
    const asset = data.images[0];
    assert.equal(asset.kind, 'video'); assert.equal(asset.duration, 2); assert.equal(asset.width, 320);
    assert.equal(asset.originalName, `カメラの動き.${extension}`); assert.ok(asset.posterUrl);
    assert.deepEqual(data.videoSettings, settings); assert.equal(data.negativePrompt, 'flicker, distortion');
    assert.deepEqual(Buffer.from(await (await fetch(`${app.url}${asset.url}`)).arrayBuffer()), fixtures[index]);
    assert.deepEqual(Buffer.from(await (await fetch(`${app.url}${asset.posterUrl}`)).arrayBuffer()), poster);
    const range = await fetch(`${app.url}${asset.url}`, { headers: { Range: 'bytes=0-127' } });
    assert.equal(range.status, 206); assert.equal(range.headers.get('content-range'), `bytes 0-127/${fixtures[index].length}`);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), fixtures[index].subarray(0, 128));
  }
});

test('32MBを超える動画と参照動画を取り込み、動画とサムネイルをZIPで復元する', async t => {
  const app = await fixture(t); const target = await fixture(t);
  const largeVideo = Buffer.concat([fixtures[0], Buffer.alloc(33 * 1024 * 1024)]);
  const { data: entry, response } = await app.request('/entries', 'POST', form(largeVideo));
  assert.equal(response.status, 201); assert.ok(entry.images[0].size > 32 * 1024 * 1024);
  const referenceForm = form(fixtures[2], 'webm', { ...entry, keepImageIds: entry.images.map(asset => asset.id), keepReferenceIds: [] }, true);
  const { data: updated } = await app.request(`/entries/${entry.id}`, 'PATCH', referenceForm);
  assert.equal(updated.references[0].kind, 'video'); assert.ok(updated.references[0].posterUrl);
  const { data: backup } = await app.request('/backup');
  const restored = await restore(target, backup);
  assert.equal(restored.response.status, 200); assert.equal(restored.data.addedEntries, 1);
  const data = (await target.request('/library')).data.entries.find(item => item.id === entry.id);
  assert.equal(data.images[0].size, largeVideo.length);
  assert.deepEqual(data.videoSettings, settings); assert.equal(data.references[0].kind, 'video');
  const bytes = await fs.readFile(path.join(target.directory, data.images[0].url.slice(1)));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), data.images[0].id);
  assert.deepEqual(await fs.readFile(path.join(target.directory, data.references[0].posterUrl.slice(1))), poster);
  await target.close();
  const reopened = await startServer({ directory: target.directory });
  try { assert.equal(reopened.store.state.entries.find(item => item.id === entry.id).images[0].duration, 2); }
  finally { await reopened.close(); }
});

test('旧版ライブラリと旧ZIPを引き継ぎ、移行前の管理情報を保持する', async t => {
  const app = await fixture(t);
  const image = new FormData(); image.append('images', new Blob([poster]), '画像.jpg'); image.append('data', JSON.stringify({ title: '旧版の記録', prompt: 'Legacy prompt.', tags: ['既存'], favorite: true }));
  const { data: entry } = await app.request('/entries', 'POST', image);
  const legacy = structuredClone(app.store.state); legacy.schemaVersion = 1;
  legacy.entries.forEach(item => { delete item.mediaType; delete item.negativePrompt; delete item.videoSettings; [...item.images, ...item.references].forEach(asset => delete asset.kind); });
  await app.close(); await fs.unlink(path.join(app.directory, 'library.sqlite')); await fs.writeFile(path.join(app.directory, 'library.json'), JSON.stringify(legacy));
  const reopened = await startServer({ directory: app.directory });
  try {
    const current = reopened.store.state.entries.find(item => item.id === entry.id);
    assert.equal(reopened.store.state.schemaVersion, 4); assert.equal(current.mediaType, 'image');
    assert.equal(current.favorite, true); assert.deepEqual(current.tags, ['既存']); assert.equal(current.images[0].kind, 'image');
    assert.equal(JSON.parse(await fs.readFile(path.join(app.directory, 'library.before-video.json'), 'utf8')).schemaVersion, 1);
  } finally { await reopened.close(); }
  const target = await fixture(t);
  const oldZip = zipSync({ 'library.json': strToU8(JSON.stringify(legacy)), [entry.images[0].url.slice(1)]: new Uint8Array(poster) });
  const imported = await restore(target, oldZip);
  assert.equal(imported.response.status, 200); assert.equal(imported.data.addedEntries, 1);
  const oldRecord = (await target.request('/library')).data.entries.find(item => item.id === entry.id);
  assert.equal(oldRecord.mediaType, 'image'); assert.equal(oldRecord.title, '旧版の記録'); assert.equal(oldRecord.images[0].kind, 'image');
});

test('動画条件の不正値と、欠けたサムネイルのZIPを拒否して記録を保護する', async t => {
  const app = await fixture(t);
  assert.equal((await app.request('/entries', 'POST', form(fixtures[0], 'mp4', { videoSettings: { ...settings, fps: 1000 } }))).response.status, 400);
  const { data: entry } = await app.request('/entries', 'POST', form(fixtures[0]));
  const library = structuredClone(app.store.state);
  const invalid = zipSync({ 'library.json': strToU8(JSON.stringify(library)), [entry.images[0].url.slice(1)]: new Uint8Array(fixtures[0]) });
  const before = JSON.stringify(app.store.state);
  assert.equal((await restore(app, invalid)).response.status, 400); assert.equal(JSON.stringify(app.store.state), before);
});
