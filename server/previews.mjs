import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { imagePath, mediaPath } from './media.mjs';
import { mediaUrls } from './database.mjs';
import { UserError } from './store.mjs';

export function registerPreviews(app, store) {
  const cache = path.join(store.directory, 'previews');
  const media = path.join(store.directory, 'media');
  const pending = new Map();
  const fileFor = (name, size) => path.join(cache, name + '-' + size + '.webp');
  async function render(name, size, target) {
    await fs.mkdir(cache, { recursive: true, mode: 0o700 });
    const temp = target + '.' + randomUUID();
    try {
      const { default: sharp } = await import('sharp');
      await sharp(path.join(media, name), { limitInputPixels: 120000000 }).rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: size === 512 ? 82 : 92 }).toFile(temp);
      await fs.rename(temp, target);
    } finally { await fs.rm(temp, { force: true }); }
  }
  app.get('/api/preview/:size/:name', async (req, res) => {
    const { name } = req.params;
    const size = Number(req.params.size);
    const url = '/media/' + name;
    if (!imagePath.test(url) || ![512, 1536].includes(size)) return res.sendStatus(404);
    const target = fileFor(name, size);
    try {
      if (!await fs.access(target).then(() => true, () => false)) {
        if (!pending.has(target)) pending.set(target, render(name, size, target).finally(() => pending.delete(target)));
        await pending.get(target);
      }
      res.sendFile(target, { immutable: true, maxAge: '1y' });
    } catch { res.redirect(url); }
  });

  async function unused() {
    const used = mediaUrls(store.state);
    const result = [];
    for (const name of await fs.readdir(media)) {
      const url = '/media/' + name;
      if (!mediaPath.test(url) || used.has(url)) continue;
      const stat = await fs.lstat(path.join(media, name));
      if (stat.isFile()) result.push({ name, size: stat.size });
    }
    return result;
  }
  app.get('/api/media/unused', async (_, res) => res.json(await store.enqueue(unused)));
  app.post('/api/media/clean', async (req, res) => {
    const names = req.body.names;
    if (!Array.isArray(names) || !names.length) throw new UserError('削除する素材を選択してください。');
    await store.enqueue(async () => {
      const candidates = new Set((await unused()).map(item => item.name));
      if (store.inUse || names.some(name => !candidates.has(name))) throw new UserError('使用状況が変わりました。再確認してください。', 409);
      store.stats = null;
      try {
        for (const name of new Set(names)) {
          await fs.unlink(path.join(media, name));
          for (const size of [512, 1536]) await fs.rm(fileFor(name, size), { force: true });
          store.database.db.prepare('DELETE FROM assets WHERE url=?').run('/media/' + name);
        }
      } finally { store.stats = null; }
    });
    res.json({ ok: true });
  });
}
