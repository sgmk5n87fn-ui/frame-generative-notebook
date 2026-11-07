import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { startServer } from '../server/index.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1kAAAAASUVORK5CYII=', 'base64');
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-test-'));
  const instance = await startServer({ directory });
  const base = `http://127.0.0.1:${instance.port}`;
  t.after(async () => { await instance.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const request = async (route, method = 'GET', body, headers = {}) => {
    const multipart = body instanceof FormData;
    const response = await fetch(`${base}/api${route}`, { method, body: multipart ? body : body ? JSON.stringify(body) : undefined, headers: multipart ? headers : { 'Content-Type': 'application/json', ...headers } });
    return { response, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.arrayBuffer() };
  };
  return { ...instance, directory, base, request };
}
function entryForm(fields = {}, withImages = true, withReference = false) {
  const form = new FormData();
  form.append('data', JSON.stringify({ title: '自然光の作例', prompt: '柔らかい自然光。背景は白。', model: '任意のモデル v1', tags: ['自然光', '比較'], dimensions: [{ width: 1, height: 1 }, { width: 1, height: 1 }], ...fields }));
  if (withImages) form.append('images', new Blob([png], { type: 'image/png' }), '生成画像.png');
  if (withReference) form.append('references', new Blob([png], { type: 'image/png' }), '参照画像.png');
  return form;
}

test('画像の原本・日本語ファイル名・参照画像・任意モデルを保存し、再起動後も読める', async t => {
  const app = await fixture(t);
  const { response, data } = await app.request('/entries', 'POST', entryForm({}, true, true));
  assert.equal(response.status, 201);
  assert.equal(data.images[0].originalName, '生成画像.png');
  assert.equal(data.references[0].originalName, '参照画像.png');
  assert.equal(data.images[0].width, 1);
  assert.equal(data.model, '任意のモデル v1');
  const original = Buffer.from(await (await fetch(`${app.base}${data.images[0].url}`)).arrayBuffer());
  assert.deepEqual(original, png);
  assert.equal((await fs.readdir(path.join(app.directory, 'media'))).length, 1, '同じ画像の原本は重複保存しない');
  await assert.rejects(startServer({ directory: app.directory }), /別のFrameで開いて/);
  await app.close();
  const second = await startServer({ directory: app.directory });
  try {
    assert.equal(second.store.state.entries.find(entry => entry.id === data.id).prompt, '柔らかい自然光。背景は白。');
  } finally { await second.close(); }
});

test('編集と複製：出力は複製せず、親の参照画像を引き継ぎ、試行のつながりを残す', async t => {
  const app = await fixture(t);
  const { data: parent } = await app.request('/entries', 'POST', entryForm({}, true, true));
  const { data: edited, response } = await app.request(`/entries/${parent.id}`, 'PATCH', entryForm({ title: '編集した作例', keepImageIds: parent.images.map(image => image.id), keepReferenceIds: parent.references.map(image => image.id) }, false));
  assert.equal(response.status, 200);
  assert.equal(edited.images.length, 1);
  assert.equal(edited.title, '編集した作例');
  assert.equal(edited.createdAt, parent.createdAt);
  assert.equal(edited.references[0].originalName, '参照画像.png');
  const { data: child } = await app.request('/entries', 'POST', entryForm({ title: '派生した試行', parentId: parent.id, keepReferenceIds: parent.references.map(image => image.id) }, false));
  assert.equal(child.parentId, parent.id);
  assert.equal(child.images.length, 0);
  assert.equal(child.references[0].id, parent.references[0].id);
  assert.equal(child.references[0].originalName, '参照画像.png');
});

test('コレクション・知見・お気に入り・ゴミ箱・復元を一貫して扱う', async t => {
  const app = await fixture(t);
  const { data: collection } = await app.request('/collections', 'POST', { name: '製品写真の実験' });
  const { data: entry } = await app.request('/entries', 'POST', entryForm({ collectionId: collection.id }));
  const { data: note, response } = await app.request('/notes', 'POST', { title: '光についての仮説', content: '左からの光を試す。', model: entry.model, status: 'hypothesis', tags: ['光'], relatedIds: [entry.id, 'missing'] });
  assert.equal(response.status, 201); assert.deepEqual(note.relatedIds, [entry.id]);
  await app.request(`/entries/${entry.id}/favorite`, 'PATCH', { favorite: true });
  assert.equal((await app.request('/library')).data.entries.find(item => item.id === entry.id).favorite, true);
  await app.request(`/collections/${collection.id}`, 'DELETE');
  assert.equal((await app.request('/library')).data.entries.find(item => item.id === entry.id).collectionId, '');
  await app.request(`/entries/${entry.id}`, 'DELETE');
  assert.ok((await app.request('/library')).data.entries.find(item => item.id === entry.id).deletedAt);
  await app.request(`/entries/${entry.id}/restore`, 'POST');
  assert.equal((await app.request('/library')).data.entries.find(item => item.id === entry.id).deletedAt, null);
  assert.equal((await app.request(`/entries/${entry.id}?permanent=1`, 'DELETE')).response.status, 400);
  await app.request(`/entries/${entry.id}`, 'DELETE');
  await app.request(`/entries/${entry.id}?permanent=1`, 'DELETE');
  const library = (await app.request('/library')).data;
  assert.equal(library.entries.some(item => item.id === entry.id), false);
  assert.deepEqual(library.notes.find(item => item.id === note.id).relatedIds, []);
});

test('ZIPで原本と記録を移行でき、重複の読み込みで既存の編集を上書きしない', async t => {
  const app = await fixture(t); const target = await fixture(t);
  const { data: entry } = await app.request('/entries', 'POST', entryForm({}, true, true));
  await app.request('/notes', 'POST', { title: '保存する知見', content: '根拠付きのメモ', relatedIds: [entry.id], tags: [], status: 'verified' });
  const { response, data: backup } = await app.request('/backup');
  assert.equal(response.status, 200);
  const zip = unzipSync(new Uint8Array(backup));
  assert.ok(zip['library.json']); assert.deepEqual(Buffer.from(zip[entry.images[0].url.slice(1)]), png);
  const restore = async bytes => { const form = new FormData(); form.append('backup', new Blob([bytes]), 'backup.zip'); return target.request('/restore', 'POST', form); };
  assert.equal((await restore(backup)).data.addedEntries, 1);
  const restored = (await target.request('/library')).data;
  assert.ok(restored.entries.some(item => item.id === entry.id));
  assert.ok(restored.notes.some(note => note.title === '保存する知見'));
  assert.deepEqual(Buffer.from(await (await fetch(`${target.base}${entry.images[0].url}`)).arrayBuffer()), png);
  await target.request(`/entries/${entry.id}`, 'PATCH', entryForm({ title: '移行先で変更', keepImageIds: entry.images.map(image => image.id), keepReferenceIds: entry.references.map(image => image.id) }, false));
  assert.equal((await restore(backup)).data.addedEntries, 0);
  assert.equal((await target.request('/library')).data.entries.find(item => item.id === entry.id).title, '移行先で変更');
});

test('壊れた画像・欠損したバックアップを拒否し、現在の記録を保持する', async t => {
  const app = await fixture(t);
  const invalid = new FormData(); invalid.append('data', JSON.stringify({ prompt: 'a', tags: [] })); invalid.append('images', new Blob(['not an image']), 'bad.png');
  assert.equal((await app.request('/entries', 'POST', invalid)).response.status, 400);
  const { data: entry } = await app.request('/entries', 'POST', entryForm());
  const { data: backup } = await app.request('/backup');
  const files = unzipSync(new Uint8Array(backup)); delete files[entry.images[0].url.slice(1)];
  const broken = new FormData(); broken.append('backup', new Blob([zipSync(files)]), 'broken.zip');
  const before = JSON.stringify((await app.request('/library')).data.entries);
  assert.equal((await app.request('/restore', 'POST', broken)).response.status, 400);
  assert.equal(JSON.stringify((await app.request('/library')).data.entries), before);
  const malicious = JSON.parse(Buffer.from(files['library.json']).toString());
  malicious.entries[0].images[0].url = '/media/../../outside.png';
  const unsafe = new FormData(); unsafe.append('backup', new Blob([zipSync({ 'library.json': strToU8(JSON.stringify(malicious)), '../../outside.png': new Uint8Array(png) })]), 'unsafe.zip');
  assert.equal((await app.request('/restore', 'POST', unsafe)).response.status, 400);
});

test('同時の保存を失わず、外部オリジンからの書き込みを拒否する', async t => {
  const app = await fixture(t);
  const results = await Promise.all(Array.from({ length: 12 }, (_, index) => app.request('/entries', 'POST', entryForm({ title: `同時保存 ${index}` }, false))));
  assert.ok(results.every(result => result.response.status === 201));
  const library = (await app.request('/library')).data;
  assert.equal(library.entries.filter(entry => entry.title.startsWith('同時保存')).length, 12);
  const { response } = await app.request('/collections', 'POST', { name: '外部の操作' }, { Origin: 'https://example.com' });
  assert.equal(response.status, 403);
  const onDisk = JSON.parse(await fs.readFile(path.join(app.directory, 'library.json'), 'utf8'));
  assert.equal(onDisk.entries.length, library.entries.length);
});

test('サンプルを片付けても自分の記録と知見を維持する', async t => {
  const app = await fixture(t);
  const { data: entry } = await app.request('/entries', 'POST', entryForm());
  await app.request('/notes', 'POST', { title: '自分の知見', content: 'sample', tags: [], relatedIds: [entry.id] });
  await app.request('/samples/hide', 'POST');
  await app.request('/samples/hide', 'POST');
  const { data: library } = await app.request('/library');
  assert.equal(library.entries.filter(item => !item.deletedAt).length, 1);
  assert.equal(library.entries.find(item => item.id === entry.id).deletedAt, null);
  assert.equal(library.notes.length, 1); assert.equal(library.notes[0].title, '自分の知見');
});

test('破損したライブラリを空データで上書きしない', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-corrupt-'));
  try {
    const file = path.join(directory, 'library.json'); await fs.writeFile(file, '{ broken');
    await assert.rejects(startServer({ directory }), /元のファイルは保持/);
    assert.equal(await fs.readFile(file, 'utf8'), '{ broken');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
