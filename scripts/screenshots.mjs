// Regenerates the README screenshots in docs/images/ from the bundled sample library.
// Run `npm run build` first. Uses a throwaway library folder and the installed Google Chrome.
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs/images');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-shots-'));
const app = await startServer({ directory });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
const page = await context.newPage();
const dialog = className => page.locator(`.${className} [role="dialog"]`);
await fs.mkdir(out, { recursive: true });

async function shot(name) {
  await page.mouse.move(2, 2);
  const toast = page.locator('.toast');
  if (await toast.count()) await toast.getByRole('button', { name: '通知を閉じる' }).click();
  await page.evaluate(() => Promise.all([...document.images].filter(image => image.complete === false || image.naturalWidth === 0).map(image => image.decode().catch(() => {}))));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: 86, animations: 'disabled' });
  console.log(`✓ docs/images/${name}.jpg`);
}

// A blue-hour grade of the bundled interior photo stands in for a second generation attempt.
async function gradedVariant() {
  const source = await fs.readFile(path.join(root, 'public/samples/interior.jpg'));
  const art = await context.newPage();
  const dataUrl = await art.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/jpeg;base64,${base64}`; await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    const ctx = canvas.getContext('2d');
    ctx.filter = 'brightness(.82) contrast(1.06) saturate(.8)'; ctx.drawImage(image, 0, 0); ctx.filter = 'none';
    ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = 'rgb(150, 172, 214)'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'soft-light'; const glow = ctx.createRadialGradient(canvas.width * .72, canvas.height * .38, 10, canvas.width * .72, canvas.height * .38, canvas.width * .55);
    glow.addColorStop(0, 'rgba(255, 196, 120, .75)'); glow.addColorStop(1, 'rgba(255, 196, 120, 0)'); ctx.fillStyle = glow; ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', .9);
  }, source.toString('base64'));
  await art.close();
  const file = path.join(directory, 'interior-blue-hour.jpg');
  await fs.writeFile(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return file;
}

try {
  await page.goto(`http://127.0.0.1:${app.port}`);
  await expect(page.locator('.entry-card')).toHaveCount(8);
  await shot('library');

  // Detail of a kept entry: the 採 stamp.
  await page.getByRole('button', { name: '午後の光が差し込むリビングの詳細を開く' }).click();
  await expect(page.locator('.keep-stamp')).toBeVisible();
  await shot('detail');

  // A second attempt made with "複製して試す", then compared against the original.
  await page.locator('.detail-panel').getByRole('button', { name: '複製して試す', exact: true }).click();
  const editor = dialog('editor-dialog');
  await editor.locator('input[type=file]').nth(0).setInputFiles(await gradedVariant());
  await editor.getByLabel('タイトル', { exact: true }).fill('ブルーアワーのリビング');
  await editor.getByLabel('モデル / バージョン', { exact: true }).fill('デモ（サンプル写真を色調補正）');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A quiet, dusk-lit living room with cool neutral tones, soft linen textures and carefully chosen furniture. Blue-hour light enters from the left, creating gentle shadows, with warm table lamps glowing inside. Architectural interior photography, natural materials, restrained styling, realistic proportions. No people, no text.');
  await editor.getByLabel('結果の評価', { exact: true }).selectOption('retry');
  await editor.getByLabel('観察・気づき', { exact: true }).fill('時間帯を変えると、家具の素材感より照明の色が主役になった。次はランプを消して比べる。');
  await editor.getByRole('button', { name: '作例を保存', exact: true }).click();
  await expect(page.locator('.detail-panel h2')).toHaveText('ブルーアワーのリビング');
  await page.locator('.detail-panel').getByRole('button', { name: '詳細を閉じる', exact: true }).click();
  // The original goes first so the diff reads as "what changed in the new attempt".
  await page.getByRole('button', { name: '作例を比較', exact: true }).click();
  await page.getByRole('button', { name: '午後の光が差し込むリビングを比較に選択', exact: true }).click();
  await page.getByRole('button', { name: 'ブルーアワーのリビングを比較に選択', exact: true }).click();
  await page.locator('.compare-tray').getByRole('button', { name: '比較する', exact: true }).click();
  await expect(page.locator('.comparison-column')).toHaveCount(2);
  // Scroll the columns so the prompt diff sits at the bottom of the frame, keeping the same aspect as the other shots.
  await page.locator('.comparison-section').first().evaluate(node => node.scrollIntoView({ block: 'end' }));
  await expect(page.locator('.diff-added').first()).toBeInViewport();
  await shot('compare');
  await dialog('compare-dialog').getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '比較選択を終了', exact: true }).click();

  // A verified insight that cites both attempts.
  const library = await page.evaluate(() => fetch('/api/library').then(response => response.json()));
  const trial = library.entries.find(entry => entry.title === 'ブルーアワーのリビング');
  await page.evaluate(body => fetch('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), {
    title: '時間帯は、光の向きと分けて変える', status: 'verified', model: '', tags: ['光', '比較'], relatedIds: ['sample-interior', trial.id],
    content: '時間帯と光の向きを同時に変えると、どちらが効いたのか分からなくなる。1回の試行で変える指示は1つに絞り、差分表示で確認してから知見にする。',
  });
  await page.reload();
  await page.getByRole('button', { name: /^知見ノート/ }).click();
  await expect(page.locator('.insight-card')).toHaveCount(2);
  await shot('insights');

  // A character kept consistent across entries.
  await page.getByRole('button', { name: /^人物・キャラ/ }).click();
  await page.getByRole('button', { name: '人物・キャラを追加', exact: true }).first().click();
  const character = dialog('character-editor-dialog');
  await character.locator('input[type=file]').setInputFiles([path.join(root, 'public/samples/portrait.jpg')]);
  await character.getByLabel('名前', { exact: true }).fill('アオイ / Aoi');
  await character.getByLabel('一言メモ・役割', { exact: true }).fill('ポートレート連作の主人公');
  await character.getByLabel('固定プロンプト', { exact: true }).fill('Young woman with dark slicked-back hair, calm gaze, natural skin texture, soft diffused daylight, editorial portrait.');
  await character.getByLabel('キャラ設定・メモ', { exact: true }).fill('表情は落ち着いたまま、光と色で印象を変える。');
  for (const tag of ['ポートレート', '主人公']) { await character.getByLabel('タグ', { exact: true }).fill(tag); await character.getByLabel('タグ', { exact: true }).press('Enter'); }
  await character.getByRole('button', { name: '人物・キャラを保存', exact: true }).click();
  await expect(page.locator('.character-detail-panel h2')).toHaveText('アオイ / Aoi');
  await shot('characters');
} finally {
  await browser.close(); await app.close(); await fs.rm(directory, { recursive: true, force: true });
}
