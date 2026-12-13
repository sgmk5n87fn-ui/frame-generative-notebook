import fs from 'node:fs/promises';
import { ZipArchive } from 'archiver';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { mediaUrls, groups } from './database.mjs';
import { BACKUP_LIMIT, inspectFile, mediaPath } from './media.mjs';
import { UserError } from './store.mjs';

export const JSON_LIMIT = 256 * 1024 ** 2;
export const digest = value => createHash('sha256').update(value).digest('hex');

export async function backupPlan(store, { split = false, base = [], partSize = 2 * 1024 ** 3 } = {}) {
  const state = store.state;
  const revision = store.revision;
  if (groups.some(group => state[group].length > 50000)) throw new UserError('記録の種類ごとに5万件まで書き出せます。');
  const json = JSON.stringify(state);
  const bytes = Buffer.byteLength(json);
  if (bytes > JSON_LIMIT) throw new UserError('管理情報が256MBを超えています。');
  const urls = [...mediaUrls(state)];
  const previous = new Set(base);
  const parts = [[]];
  const limit = (split ? partSize : BACKUP_LIMIT) - 1024 ** 2;
  let used = bytes;
  for (const url of urls) {
    if (!mediaPath.test(url)) throw new UserError('素材のパスを確認してください。');
    const inspected = await inspectFile(path.join(store.directory, url.slice(1))).catch(() => null);
    if (!inspected || url !== '/media/' + inspected.hash + '.' + inspected.type[0]) throw new UserError('原本が見つからないか破損しています。' + url);
    if (previous.has(url)) continue;
    const cost = inspected.size + 512;
    if (used + cost > limit || parts.at(-1).length >= 99998) {
      if (!split) throw new UserError('一括保存の上限を超えます。分割して書き出してください。');
      parts.push([]);
      used = 0;
    }
    parts.at(-1).push(url);
    used += cost;
  }
  if (parts.length > 64) throw new UserError('分割数が64を超えています。');
  return { revision, id: randomUUID(), parts, json, urls, hash: digest(json), incremental: previous.size > 0 };
}

export function registerBackups(app, store) {
  let current;
  const filename = path.join(store.directory, 'backup-base.json');
  async function readBase() {
    return JSON.parse(await fs.readFile(filename, 'utf8').catch(() => 'null'));
  }
  app.get('/api/backup/base', async (_, res) => res.json({ id: (await readBase())?.id }));
  app.post('/api/backup/base', async (req, res) => {
    if (!current || current.incremental || current.id !== req.body.id) throw new UserError('フルバックアップを作り直してください。');
    const base = { id: current.id, urls: current.urls };
    const temp = filename + '.' + randomUUID();
    await fs.writeFile(temp, JSON.stringify(base), { mode: 0o600 });
    await fs.rename(temp, filename);
    res.json({ id: base.id });
  });
  app.post('/api/backup/plan', async (req, res) => {
    const base = req.body.incremental ? await readBase() : null;
    if (req.body.incremental && !base) throw new UserError('先にフルバックアップを登録してください。');
    const plan = await backupPlan(store, { split: req.body.split === true, base: base?.urls });
    plan.incremental = !!base;
    plan.baseId = base?.id;
    current = plan;
    res.json({ id: plan.id, count: plan.parts.length, incremental: plan.incremental });
  });
  app.get('/api/backup', async (req, res, next) => {
    const plan = req.query.id ? current : await backupPlan(store);
    const index = Number(req.query.part || 0);
    if (!plan || (req.query.id && req.query.id !== plan.id) || plan.revision !== store.revision || !Number.isInteger(index) || !plan.parts[index])
      throw new UserError('内容が変わりました。書き出しをやり直してください。', 409);
    store.inUse++;
    const archive = new ZipArchive({ zlib: { level: 6 } });
    res.once('close', () => { store.inUse--; if (!res.writableEnded) archive.abort(); });
    const suffix = (plan.incremental ? '-diff' : '') + '-' + plan.id.slice(0, 8) + '-' + (index + 1) + 'of' + plan.parts.length;
    res.attachment('Frame-backup-' + new Date().toISOString().slice(0, 10) + suffix + '.zip');
    archive.on('error', next);
    archive.on('warning', next);
    archive.pipe(res);
    archive.append(JSON.stringify({ id: plan.id, count: plan.parts.length, index, baseId: plan.baseId, hash: plan.hash, incremental: plan.incremental }), { name: 'frame.json' });
    if (!index) archive.append(plan.json, { name: 'library.json' });
    for (const url of plan.parts[index]) archive.file(path.join(store.directory, url.slice(1)), { name: url.slice(1), store: true });
    await archive.finalize();
  });
}
