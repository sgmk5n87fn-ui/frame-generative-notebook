import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { startServer } from '../server/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-ui-'));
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
  await expect(page.locator('.entry-card')).toHaveCount(8);
  await page.locator('.card-image img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  assert.equal(await page.locator('.card-image img').evaluateAll(images => images.every(image => image.naturalWidth > 0)), true);
  await page.screenshot({ path: path.join(root, 'test-results/library.png'), fullPage: true, animations: 'disabled' });
  step('サンプル8件と全画像の表示');

  const search = page.getByRole('textbox', { name: '作例を検索', exact: true });
  await search.fill('botanical'); await expect(page.locator('.entry-card')).toHaveCount(1);
  await search.fill(''); await page.getByRole('button', { name: '自然光', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(3);
  await page.locator('.tag-filters > button').first().click();
  await page.getByRole('button', { name: /^お気に入り/ }).first().click();
  await expect(page.locator('.entry-card')).toHaveCount(3);
  step('プロンプト全文検索・タグ絞り込み・お気に入り');

  await page.getByRole('button', { name: 'コレクションを追加', exact: true }).click();
  const collection = dialog('collection-editor-dialog');
  await collection.getByLabel('コレクション名').fill('花の表現研究');
  await collection.getByRole('button', { name: 'コレクションを作成', exact: true }).click();
  await expect(page.getByRole('heading', { name: '花の表現研究', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '作例を追加', exact: true }).first().click();
  let editor = dialog('editor-dialog');
  await editor.getByLabel('タイトル', { exact: true }).fill('白い花のスタディ');
  await editor.getByLabel('モデル / バージョン', { exact: true }).fill('My Model v1');
  await editor.getByLabel('コレクション', { exact: true }).selectOption({ label: '花の表現研究' });
  await editor.getByLabel('プロンプト', { exact: true }).fill('A white flower in natural window light, soft shadow, editorial photograph.');
  await editor.locator('input[type=file]').nth(0).setInputFiles([path.join(root, 'public/samples/botanical.jpg'), path.join(root, 'public/samples/perfume.jpg')]);
  await editor.locator('input[type=file]').nth(1).setInputFiles(path.join(root, 'public/samples/interior.jpg'));
  await editor.getByLabel('タグ', { exact: true }).fill('花'); await editor.getByLabel('タグ', { exact: true }).press('Enter');
  await editor.getByLabel('結果の評価', { exact: true }).selectOption('keep');
  await editor.getByLabel('観察・気づき', { exact: true }).fill('左からの柔らかい光を試した。影の違いを次に比較する。');
  await editor.locator('summary').click();
  await editor.getByLabel('生成条件', { exact: true }).fill('1024 × 1024 / quality: high / seed: 123');
  await editor.getByRole('button', { name: 'お気に入り', exact: true }).click();
  await page.screenshot({ path: path.join(root, 'test-results/editor.png'), fullPage: true, animations: 'disabled' });
  await editor.getByRole('button', { name: '作例を保存', exact: true }).click();
  await expect(page.locator('.detail-panel h2')).toHaveText('白い花のスタディ');
  await expect(page.locator('.reference-grid img')).toHaveCount(1);
  await expect(page.locator('.image-pagination')).toContainText('1 / 2');
  await page.screenshot({ path: path.join(root, 'test-results/detail.png'), fullPage: true, animations: 'disabled' });
  step('複数の生成画像・参照画像・条件・タグを付けて原本を保存');

  await page.locator('.detail-panel').getByRole('button', { name: 'コピー', exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'A white flower in natural window light, soft shadow, editorial photograph.');
  await page.locator('.detail-panel').getByRole('button', { name: '編集', exact: true }).click();
  editor = dialog('editor-dialog');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A white flower in natural window light, soft shadow, editorial photograph. Warm tones.');
  await editor.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(page.locator('.prompt-display')).toContainText('Warm tones.');
  await expect(page.locator('.reference-grid img')).toHaveCount(1);
  await page.locator('.detail-panel').getByRole('button', { name: '複製して試す', exact: true }).click();
  editor = dialog('editor-dialog');
  await expect(editor.locator('.upload-section').first().locator('.upload-preview')).toHaveCount(0);
  await expect(editor.locator('.upload-section').nth(1).locator('.upload-preview')).toHaveCount(1);
  await editor.getByLabel('タイトル', { exact: true }).fill('白い花・光の比較');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A white flower in natural window light, hard shadow, editorial photograph. Cool tones.');
  await editor.getByRole('button', { name: '作例を保存', exact: true }).click();
  await expect(page.locator('.detail-panel h2')).toHaveText('白い花・光の比較');
  await expect(page.locator('.linked-entry')).toContainText('白い花のスタディ');
  step('コピー・編集・参照画像を引き継いだ新規試行');

  await page.locator('.detail-panel').getByRole('button', { name: '比較に追加', exact: true }).click();
  await page.getByRole('button', { name: '白い花のスタディを比較に選択', exact: true }).click();
  await page.locator('.compare-tray').getByRole('button', { name: '比較する', exact: true }).click();
  await expect(page.locator('.comparison-column')).toHaveCount(2);
  assert.ok(await page.locator('.diff-added').count() > 0);
  await page.screenshot({ path: path.join(root, 'test-results/compare.png'), fullPage: true, animations: 'disabled' });
  await dialog('compare-dialog').getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '比較選択を終了', exact: true }).click();
  step('作例2件の比較とプロンプトの差分');

  await page.getByRole('button', { name: '白い花のスタディの詳細を開く', exact: true }).click();
  await page.locator('.detail-panel').getByRole('button', { name: '知見に残す', exact: true }).click();
  let insight = dialog('insight-editor-dialog');
  await insight.getByLabel('タイトル', { exact: true }).fill('花の光についての仮説');
  await insight.getByLabel('観察・考察', { exact: true }).fill('柔らかい光と硬い光を並べて、花びらと影の見え方を確かめる。');
  await insight.getByRole('button', { name: /確認済み/ }).click();
  await insight.getByRole('button', { name: '知見を保存', exact: true }).click();
  await page.getByRole('button', { name: '詳細を閉じる', exact: true }).click();
  await page.getByRole('button', { name: /^知見ノート/ }).click();
  await expect(page.locator('.insight-card')).toHaveCount(2);
  await expect(page.locator('.insight-card').filter({ hasText: '花の光についての仮説' })).toContainText('確認済み');
  await page.screenshot({ path: path.join(root, 'test-results/insights.png'), fullPage: true, animations: 'disabled' });
  step('作例にひも付く知見ノートと検証状態');

  await page.getByRole('button', { name: /^すべての作例/ }).click();
  await search.fill('白い花'); await page.getByRole('button', { name: 'リスト表示', exact: true }).click();
  await expect(page.locator('.list-layout .entry-card')).toHaveCount(2);
  await page.reload();
  await expect(page.locator('.list-layout .entry-card')).toHaveCount(10);
  await search.fill('白い花');
  await page.getByRole('button', { name: '白い花のスタディの詳細を開く', exact: true }).click();
  await page.getByRole('button', { name: 'ゴミ箱に移動', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(1);
  await page.getByRole('button', { name: /^ゴミ箱/ }).click();
  await expect(page.locator('.entry-card')).toHaveCount(1);
  await page.getByRole('button', { name: '白い花のスタディの詳細を開く', exact: true }).click();
  await page.getByRole('button', { name: '作例を復元', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(0);
  step('再読み込み後の保持・リスト表示・ゴミ箱からの復元');

  await page.getByRole('button', { name: '設定とバックアップ', exact: true }).click();
  const settings = dialog('settings-dialog');
  const downloadPromise = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'バックアップを書き出す', exact: true }).click();
  const download = await downloadPromise;
  const backupPath = path.join(directory, 'test-backup.zip'); await download.saveAs(backupPath);
  const archive = unzipSync(new Uint8Array(await fs.readFile(backupPath)));
  assert.ok(archive['library.json']); assert.ok(Object.keys(archive).some(name => name.startsWith('media/')));
  await settings.locator('input[type=file]').setInputFiles(backupPath);
  await settings.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('作例0件・知見0件');
  await settings.getByRole('button', { name: '閉じる', exact: true }).click();
  step('画面からのZIP書き出し・重複を避けた読み込み');

  await page.getByRole('button', { name: /^すべての作例/ }).click();
  await page.getByRole('button', { name: 'グリッド表示', exact: true }).click();
  await page.setViewportSize({ width: 700, height: 950 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: path.join(root, 'test-results/narrow.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1480, height: 1000 });
  await page.getByRole('button', { name: '使い始める', exact: false }).click();
  await expect(page.locator('.entry-card')).toHaveCount(2);
  await page.getByRole('button', { name: /^知見ノート/ }).click();
  await expect(page.locator('.insight-card')).toHaveCount(1);
  step('狭い画面の表示・自分の作例を保持したサンプルの片付け');

  if (!(await fs.access(path.join(root, 'build/icon.png')).then(() => true).catch(() => false))) {
    const artPage = await context.newPage();
    await artPage.setViewportSize({ width: 1024, height: 1024 });
    const svg = (await fs.readFile(path.join(root, 'public/frame.svg'), 'utf8')).replace('<svg ', '<svg width="1024" height="1024" ');
    await artPage.setContent(`<style>html,body{margin:0;background:transparent;overflow:hidden}</style>${svg}`);
    await fs.mkdir(path.join(root, 'build'), { recursive: true });
    await artPage.screenshot({ path: path.join(root, 'build/icon.png'), omitBackground: true });
    await artPage.close();
  }
  assert.deepEqual(errors, [], 'ブラウザーの実行エラーなし');
  console.log('UI workflows passed. Screenshots: test-results/');
} catch (error) {
  await page.screenshot({ path: path.join(root, 'test-results/failure.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
  throw error;
} finally { await browser.close(); await app.close(); await fs.rm(directory, { recursive: true, force: true }); }
