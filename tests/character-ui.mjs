import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-char-ui-'));
const app = await startServer({ directory });
const browser = await chromium.launch({ ...(process.env.FRAME_CHROME ? { executablePath: process.env.FRAME_CHROME } : { channel: 'chrome' }), headless: true });
const context = await browser.newContext({ viewport: { width: 1480, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
await fs.mkdir(path.join(root, 'test-results'), { recursive: true });
const dialog = className => page.locator(`.${className} [role="dialog"]`);
const step = text => console.log(`✓ ${text}`);

try {
  await page.goto(`http://127.0.0.1:${app.port}`);
  await page.getByRole('button', { name: /^人物・キャラ/ }).click();
  await expect(page.getByRole('heading', { name: '最初の人物・キャラを、ここから。' })).toBeVisible();
  step('人物・キャラ画面の初期表示');

  await page.getByRole('button', { name: '人物・キャラを追加', exact: true }).first().click();
  const editor = dialog('character-editor-dialog');
  await editor.locator('input[type=file]').setInputFiles([
    path.join(root, 'public/samples/interior.jpg'),
    path.join(root, 'public/samples/portrait.jpg'),
    path.join(root, 'public/samples/botanical.jpg'),
  ]);
  await expect(editor.locator('.upload-preview')).toHaveCount(3);
  await editor.getByRole('button', { name: '2件目を代表画像にする', exact: true }).click();
  await editor.getByLabel('名前', { exact: true }).fill('アオイ / Aoi');
  await editor.getByLabel('一言メモ・役割', { exact: true }).fill('20代女性・カフェ店員・落ち着いた雰囲気');
  await editor.getByLabel('固定プロンプト', { exact: true }).fill('24yo Japanese woman, dark bob hair, warm brown eyes, soft daylight, natural skin texture.');
  await editor.getByLabel('キャラ設定・メモ', { exact: true }).fill('休日は古書店めぐりが趣味。服装は生成りのシャツやアースカラーが多い。');
  await editor.getByLabel('タグ', { exact: true }).fill('リアル系');
  await editor.getByLabel('タグ', { exact: true }).press('Enter');
  await editor.getByLabel('タグ', { exact: true }).fill('主人公');
  await editor.getByLabel('タグ', { exact: true }).press('Enter');
  await editor.getByLabel('主なモデル / バージョン', { exact: true }).fill('FLUX');
  await editor.getByRole('button', { name: 'お気に入り', exact: true }).click();
  await editor.locator('summary').filter({ hasText: 'ネガティブプロンプト' }).click();
  await editor.getByLabel('ネガティブプロンプト', { exact: true }).fill('heavy makeup, anime style');
  await editor.getByLabel('固定用メモ（LoRA・cref・シード等）', { exact: true }).fill('LoRA: aoi_v2 (0.75) / reference weight: high');
  await editor.locator('.editor-content').evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: path.join(root, 'test-results/character-editor.png'), fullPage: true, animations: 'disabled' });
  await editor.getByRole('button', { name: '人物・キャラを保存', exact: true }).click();

  const detail = page.locator('.character-detail-panel');
  await expect(detail.locator('h2')).toHaveText('アオイ / Aoi');
  await expect(detail.locator('.character-thumb-strip > button')).toHaveCount(3);
  await detail.locator('.detail-image-wrap img').evaluate(image => image.decode());
  assert.equal(await detail.locator('.detail-image-wrap img').evaluate(image => image.naturalWidth > 0), true);
  await page.screenshot({ path: path.join(root, 'test-results/character-detail.png'), fullPage: true, animations: 'disabled' });
  await detail.locator('.character-thumb-strip > button').nth(1).click();
  await expect(detail.locator('.image-pagination')).toContainText('2 / 3');
  await detail.locator('.character-thumb-strip > button').nth(0).click();
  await detail.getByRole('button', { name: 'コピー', exact: true }).first().click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '24yo Japanese woman, dark bob hair, warm brown eyes, soft daylight, natural skin texture.');
  await detail.getByRole('button', { name: '詳細を閉じる', exact: true }).click();
  step('人物・キャラの作成・代表画像変更・詳細表示・プロンプトコピー');

  await page.getByRole('button', { name: '人物・キャラを追加', exact: true }).first().click();
  const secondEditor = dialog('character-editor-dialog');
  await secondEditor.locator('input[type=file]').setInputFiles([
    path.join(root, 'public/samples/chair.jpg'),
    path.join(root, 'public/samples/architecture.jpg'),
  ]);
  await secondEditor.getByLabel('名前', { exact: true }).fill('レン / Ren');
  await secondEditor.getByLabel('一言メモ・役割', { exact: true }).fill('建築家・物静かな青年');
  await secondEditor.getByLabel('タグ', { exact: true }).fill('サブキャラ');
  await secondEditor.getByLabel('タグ', { exact: true }).press('Enter');
  await secondEditor.getByRole('button', { name: '人物・キャラを保存', exact: true }).click();
  await page.locator('.character-detail-panel').getByRole('button', { name: '詳細を閉じる', exact: true }).click();

  await expect(page.locator('.character-card')).toHaveCount(2);
  await page.screenshot({ path: path.join(root, 'test-results/characters-list.png'), fullPage: true, animations: 'disabled' });

  const search = page.getByRole('textbox', { name: '人物・キャラを検索', exact: true });
  await search.fill('古書店');
  await expect(page.locator('.character-card')).toHaveCount(1);
  await search.fill('');
  await page.getByRole('button', { name: 'お気に入りのみ', exact: true }).click();
  await expect(page.locator('.character-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'お気に入りのみ', exact: true }).click();
  await page.getByRole('button', { name: 'サブキャラ', exact: true }).click();
  await expect(page.locator('.character-card')).toHaveCount(1);
  await page.locator('.tag-filters > button').first().click();
  step('一覧表示・設定メモ検索・お気に入り絞り込み・タグ絞り込み');

  await page.getByRole('button', { name: 'アオイ / Aoiの詳細を開く', exact: true }).click();
  await page.locator('.character-detail-panel').getByRole('button', { name: 'このキャラで作例を追加', exact: true }).click();
  const entryEditor = dialog('editor-dialog');
  await expect(entryEditor.getByLabel('プロンプト', { exact: true })).toHaveValue('24yo Japanese woman, dark bob hair, warm brown eyes, soft daylight, natural skin texture.');
  await expect(entryEditor.locator('.upload-section').nth(1).locator('.upload-preview')).toHaveCount(3);
  await entryEditor.getByLabel('タイトル', { exact: true }).fill('朝のカフェで微笑むアオイ');
  await entryEditor.locator('input[type=file]').nth(0).setInputFiles(path.join(root, 'public/samples/portrait.jpg'));
  await entryEditor.getByRole('button', { name: '作例を保存', exact: true }).click();

  await expect(page.locator('.detail-panel h2')).toHaveText('朝のカフェで微笑むアオイ');
  await expect(page.locator('.detail-panel .reference-grid img')).toHaveCount(3);
  await expect(page.locator('.detail-character-links')).toContainText('アオイ / Aoi');
  await page.locator('.detail-character-links button').first().click();
  await expect(page.locator('.character-detail-panel h2')).toHaveText('アオイ / Aoi');
  await expect(page.locator('.character-entry-list')).toContainText('朝のカフェで微笑むアオイ');
  await page.locator('.character-detail-panel').getByRole('button', { name: '一覧で絞り込む', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(1);
  await expect(page.locator('.entry-card')).toContainText('アオイ / Aoi');
  step('キャラ起点の作例作成・相互遷移・作例一覧のキャラ絞り込み');

  await page.setViewportSize({ width: 700, height: 950 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, '作例画面（キャラ絞り込み有）で横溢れなし');
  await page.getByRole('button', { name: /^人物・キャラ/ }).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, '人物・キャラ画面で横溢れなし');
  await page.screenshot({ path: path.join(root, 'test-results/characters-narrow.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1480, height: 1000 });
  step('狭い画面でのレスポンシブ表示確認');

  await page.getByRole('button', { name: 'アオイ / Aoiの詳細を開く', exact: true }).click();
  await page.locator('.character-detail-panel').getByRole('button', { name: '人物・キャラを削除', exact: true }).click();
  await dialog('confirm-dialog').getByRole('button', { name: '人物・キャラを削除', exact: true }).click();
  await expect(page.locator('.character-card')).toHaveCount(1);
  await page.getByRole('button', { name: /^すべての作例/ }).click();
  await expect(page.locator('.entry-card').filter({ hasText: '朝のカフェで微笑むアオイ' })).toHaveCount(1);
  step('キャラ削除後も紐づいていた作例を保持');

  assert.deepEqual(errors, [], 'ブラウザーの実行エラーなし');
  console.log('Character UI workflows passed.');
} catch (error) {
  await page.screenshot({ path: path.join(root, 'test-results/character-failure.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await app.close();
  await fs.rm(directory, { recursive: true, force: true });
}
