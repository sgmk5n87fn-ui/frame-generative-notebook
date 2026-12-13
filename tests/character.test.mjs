import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { startServer } from '../server/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imgA = await fs.readFile(path.join(root, 'public/samples/portrait.jpg'));
const imgB = await fs.readFile(path.join(root, 'public/samples/botanical.jpg'));

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-char-'));
  const instance = await startServer({ directory });
  const base = `http://127.0.0.1:${instance.port}`;
  t.after(async () => { await instance.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const request = async (route, method = 'GET', body, headers = {}) => {
    const multipart = body instanceof FormData;
    const response = await fetch(`${base}/api${route}`, {
      method,
      body: multipart ? body : body ? JSON.stringify(body) : undefined,
      headers: multipart ? headers : { 'Content-Type': 'application/json', ...headers },
    });
    return { response, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.arrayBuffer() };
  };
  return { ...instance, directory, base, request };
}

function characterForm(fields = {}, files = []) {
  const form = new FormData();
  form.append('data', JSON.stringify({
    name: 'アオイ',
    summary: '20代女性・落ち着いた雰囲気',
    prompt: '24yo Japanese woman, dark bob hair, warm brown eyes, soft natural makeup.',
    negativePrompt: 'heavy makeup, cartoon',
    model: 'FLUX',
    conditions: '--cref weight 80 / seed 42',
    profile: 'カフェで働く主人公。普段はシンプルなリネンシャツ。',
    tags: ['リアル系', '主人公'],
    favorite: false,
    dimensions: files.map(() => ({ width: 900, height: 1000 })),
    ...fields,
  }));
  for (const [bytes, filename] of files) {
    form.append('images', new Blob([bytes], { type: 'image/jpeg' }), filename);
  }
  return form;
}

test('人物・キャラの複数参照画像・設定・並び替え・お気に入りを保存し、再起動後も維持する', async t => {
  const app = await fixture(t);
  const { response, data: created } = await app.request('/characters', 'POST', characterForm({}, [[imgA, '正面.jpg'], [imgB, '横顔.jpg']]));
  assert.equal(response.status, 201);
  assert.equal(created.name, 'アオイ');
  assert.equal(created.images.length, 2);
  assert.equal(created.images[0].originalName, '正面.jpg');
  assert.equal(created.images[1].originalName, '横顔.jpg');

  const secondId = created.images[1].id;
  const firstId = created.images[0].id;
  const { response: patchRes, data: updated } = await app.request(`/characters/${created.id}`, 'PATCH', characterForm({
    name: 'アオイ（改訂）',
    keepImageIds: [firstId, secondId],
    imageOrder: [{ existingId: secondId }, { existingId: firstId }],
  }));
  assert.equal(patchRes.status, 200);
  assert.equal(updated.name, 'アオイ（改訂）');
  assert.equal(updated.images[0].id, secondId, '代表画像の並び替えが保存される');
  assert.equal(updated.images[1].id, firstId);
  assert.equal(updated.createdAt, created.createdAt);

  await app.request(`/characters/${created.id}/favorite`, 'PATCH', { favorite: true });
  assert.equal((await app.request('/library')).data.characters[0].favorite, true);

  await app.close();
  const reopened = await startServer({ directory: app.directory });
  try {
    const persisted = reopened.store.state.characters.find(character => character.id === created.id);
    assert.equal(persisted.name, 'アオイ（改訂）');
    assert.equal(persisted.images[0].id, secondId);
    assert.equal(persisted.favorite, true);
  } finally { await reopened.close(); }
});

test('作例と人物・キャラを紐付け、キャラ参照画像を重複保存せず引き継ぎ、キャラ削除時も作例を保持する', async t => {
  const app = await fixture(t);
  const { data: charA } = await app.request('/characters', 'POST', characterForm({ name: 'アオイ' }, [[imgA, 'アオイ正面.jpg']]));
  const { data: charB } = await app.request('/characters', 'POST', characterForm({ name: 'レン' }, [[imgB, 'レン正面.jpg']]));

  const form = new FormData();
  form.append('data', JSON.stringify({
    title: 'カフェでの二人',
    prompt: 'Two friends chatting at a sunlit cafe.',
    model: 'FLUX',
    characterIds: [charA.id, charB.id, 'non-existent-id'],
    keepReferenceIds: [charA.images[0].id, charB.images[0].id],
    tags: ['人物'],
  }));
  const { response, data: entry } = await app.request('/entries', 'POST', form);
  assert.equal(response.status, 201);
  assert.deepEqual(entry.characterIds, [charA.id, charB.id]);
  assert.equal(entry.references.length, 2);
  assert.equal(entry.references[0].id, charA.images[0].id);
  assert.equal((await fs.readdir(path.join(app.directory, 'media'))).length, 2, '原本ファイルは重複保存しない');

  const delRes = await app.request(`/characters/${charA.id}`, 'DELETE');
  assert.equal(delRes.response.status, 200);
  const library = (await app.request('/library')).data;
  assert.equal(library.characters.some(item => item.id === charA.id), false);
  const remainingEntry = library.entries.find(item => item.id === entry.id);
  assert.ok(remainingEntry, '作例本体は残る');
  assert.deepEqual(remainingEntry.characterIds, [charB.id], '削除されたキャラIDのみ外れる');
});

test('人物・キャラと参照画像をZIPでバックアップ・復元でき、欠損ZIPは拒否して記録を守る', async t => {
  const app = await fixture(t);
  const target = await fixture(t);
  const { data: character } = await app.request('/characters', 'POST', characterForm({ name: 'サクラ' }, [[imgA, 'サクラ.jpg']]));
  const entryForm = new FormData();
  entryForm.append('data', JSON.stringify({ title: 'サクラの作例', prompt: 'Sakura under spring trees.', characterIds: [character.id], tags: [] }));
  await app.request('/entries', 'POST', entryForm);

  const { response, data: backup } = await app.request('/backup');
  assert.equal(response.status, 200);
  const zip = unzipSync(new Uint8Array(backup));
  assert.ok(zip[character.images[0].url.slice(1)], '作例未使用でもキャラ参照画像がZIPに含まれる');

  const restore = async (client, bytes) => {
    const form = new FormData();
    form.append('backup', new Blob([bytes]), 'backup.zip');
    return client.request('/restore', 'POST', form);
  };
  const firstRestore = await restore(target, backup);
  assert.equal(firstRestore.response.status, 200);
  assert.equal(firstRestore.data.addedCharacters, 1);
  assert.equal(firstRestore.data.addedEntries, 1);

  const restoredLib = (await target.request('/library')).data;
  const restoredChar = restoredLib.characters.find(item => item.id === character.id);
  assert.equal(restoredChar.name, 'サクラ');
  assert.deepEqual(Buffer.from(await (await fetch(`${target.base}${restoredChar.images[0].url}`)).arrayBuffer()), imgA);
  assert.deepEqual(restoredLib.entries.find(item => item.title === 'サクラの作例').characterIds, [character.id]);

  await target.request(`/characters/${character.id}`, 'PATCH', characterForm({ name: '移行先で編集', keepImageIds: [character.images[0].id] }));
  const secondRestore = await restore(target, backup);
  assert.equal(secondRestore.data.addedCharacters, 0);
  assert.equal((await target.request('/library')).data.characters.find(item => item.id === character.id).name, '移行先で編集');

  // Missing character reference file in backup must be rejected without mutating current state.
  const brokenFiles = unzipSync(new Uint8Array(backup));
  delete brokenFiles[character.images[0].url.slice(1)];
  const before = JSON.stringify((await app.request('/library')).data.characters);
  const brokenRes = await restore(app, zipSync(brokenFiles));
  assert.equal(brokenRes.response.status, 400);
  assert.equal(JSON.stringify((await app.request('/library')).data.characters), before);
});

test('v2ライブラリとv2バックアップをSQLiteへ安全に移行し、不正入力を拒否する', async t => {
  const app = await fixture(t);
  const legacyV2 = structuredClone(app.store.state);
  legacyV2.schemaVersion = 2;
  delete legacyV2.characters;
  legacyV2.entries.forEach(entry => { delete entry.characterIds; });
  await app.close();
  await fs.unlink(path.join(app.directory, 'library.sqlite'));
  await fs.writeFile(path.join(app.directory, 'library.json'), JSON.stringify(legacyV2));

  const reopened = await startServer({ directory: app.directory });
  try {
    assert.equal(reopened.store.state.schemaVersion, 4);
    assert.deepEqual(reopened.store.state.characters, []);
    assert.ok(reopened.store.state.entries.every(entry => Array.isArray(entry.characterIds)));
    assert.equal(JSON.parse(await fs.readFile(path.join(app.directory, 'library.before-characters.json'), 'utf8')).schemaVersion, 2);
  } finally { await reopened.close(); }

  const target = await fixture(t);
  const v2Zip = zipSync({ 'library.json': strToU8(JSON.stringify(legacyV2)) });
  const form = new FormData(); form.append('backup', new Blob([v2Zip]), 'v2.zip');
  const imported = await target.request('/restore', 'POST', form);
  assert.equal(imported.response.status, 200);
  assert.equal(imported.data.addedCharacters, 0);

  // Validation: empty name and invalid image
  const emptyName = characterForm({ name: '   ' });
  assert.equal((await target.request('/characters', 'POST', emptyName)).response.status, 400);
  const badImage = new FormData();
  badImage.append('data', JSON.stringify({ name: '壊れ画像テスト' }));
  badImage.append('images', new Blob(['not an image']), 'bad.png');
  assert.equal((await target.request('/characters', 'POST', badImage)).response.status, 400);
});

test('過去の版・役割・作例の版指定をSQLiteと差分ZIPで維持し、未使用素材から除外する', async t => {
  const app = await fixture(t);
  const target = await fixture(t);
  const initial = (await app.request('/characters', 'POST', characterForm({ roles: ['正面顔'] }, [[imgA, '初版.jpg']]))).data;
  const plan = (await app.request('/backup/plan', 'POST', {})).data;
  const full = (await app.request('/backup?id=' + plan.id)).data;
  await app.request('/backup/base', 'POST', { id: plan.id });
  const edited = (await app.request('/characters/' + initial.id, 'PATCH',
    characterForm({ name: '変更後', change: '資料を入れ替え' }, [[imgB, '新版.jpg']]))).data;
  assert.equal(edited.version, 2);
  assert.equal(edited.history[0].images[0].role, '正面顔');
  assert.deepEqual((await app.request('/media/unused')).data, []);
  const form = new FormData();
  form.append('data', JSON.stringify({ characterIds: [initial.id], characterVersions: { [initial.id]: 1 },
    prompt: initial.prompt, keepReferenceIds: [initial.images[0].id] }));
  const entry = (await app.request('/entries', 'POST', form)).data;
  assert.equal(entry.references[0].url, initial.images[0].url);
  assert.equal(app.store.database.load().characters[0].history[0].images[0].role, '正面顔');
  const diffPlan = (await app.request('/backup/plan', 'POST', { incremental: true })).data;
  const diff = (await app.request('/backup?id=' + diffPlan.id)).data;
  const files = unzipSync(new Uint8Array(diff));
  assert.ok(files[edited.images[0].url.slice(1)]);
  assert.ok(!files[initial.images[0].url.slice(1)]);
  const data = new FormData();
  data.append('backup', new Blob([diff]), 'diff.zip');
  assert.equal((await target.request('/restore', 'POST', data)).response.status, 400);
  data.append('backup', new Blob([full]), 'full.zip');
  assert.equal((await target.request('/restore?check=1', 'POST', data)).data.verified, true);
  assert.equal(target.store.state.characters.length, 0);
  assert.equal((await target.request('/restore', 'POST', data)).data.addedCharacters, 1);
  const restored = target.store.database.load();
  assert.equal(restored.characters[0].history[0].images[0].role, '正面顔');
  assert.equal(restored.entries.find(e => e.id === entry.id).characterVersions[initial.id], 1);
});
