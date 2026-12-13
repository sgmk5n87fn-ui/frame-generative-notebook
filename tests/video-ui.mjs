import { chromium, _electron, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-video-ui-'));
const native = process.argv.includes('--desktop');
await fs.mkdir(path.join(directory, 'user-data'));
let application; let browser; let server;
const errors = [];
let page;
try {
  if (native) {
    application = await _electron.launch({ executablePath: path.join(root, 'release', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Frame.app/Contents/MacOS/Frame'), env: { ...process.env, FRAME_LIBRARY_DIR: directory, FRAME_USER_DATA_DIR: path.join(directory, 'user-data') }, timeout: 30000 });
    page = await application.firstWindow();
  } else {
    server = await startServer({ directory });
    browser = await chromium.launch({ ...(process.env.FRAME_CHROME ? { executablePath: process.env.FRAME_CHROME } : { channel: 'chrome' }), headless: true });
    page = await browser.newPage({ viewport: { width: 1480, height: 1000 } });
    await page.goto(`http://127.0.0.1:${server.port}`);
  }
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const screenshot = async name => page.screenshot({ path: path.join(root, `test-results/video-${name}${native ? '-desktop' : ''}.png`), animations: 'disabled' });
  const library = () => page.evaluate(() => fetch('/api/library').then(response => response.json()));
  await expect(page.locator('.entry-card')).toHaveCount(8);
  await page.getByRole('button', { name: '動画の作例', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(0);
  await page.getByRole('button', { name: '作例を追加', exact: true }).first().click();
  let editor = page.locator('.editor-dialog [role=dialog]');
  await expect(editor.getByRole('button', { name: '動画', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await editor.getByLabel('タイトル', { exact: true }).fill('カメラの動き・MP4');
  await editor.getByLabel('モデル / バージョン', { exact: true }).fill('動画テストモデル v1');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A slow camera move across a quiet landscape.');
  await editor.locator('input[type=file]').nth(0).setInputFiles(path.join(root, 'tests/fixtures/motion.mp4'));
  await editor.locator('input[type=file]').nth(1).setInputFiles([path.join(root, 'public/samples/interior.jpg'), path.join(root, 'tests/fixtures/motion.webm')]);
  await editor.getByLabel('生成方式', { exact: true }).selectOption('image-to-video');
  await editor.getByLabel('指定秒数', { exact: true }).fill('5');
  await editor.getByLabel('FPS', { exact: true }).fill('24');
  await editor.getByLabel('縦横比', { exact: true }).fill('16:9');
  await editor.getByLabel('音声', { exact: true }).selectOption('on');
  await editor.locator('summary').click();
  await editor.getByLabel('ネガティブプロンプト', { exact: true }).fill('flicker, distortion');
  await screenshot('editor');
  await editor.getByRole('button', { name: '作例を保存', exact: true }).click();
  await expect(page.locator('.detail-panel h2')).toHaveText('カメラの動き・MP4', { timeout: 20000 });
  let saved = (await library()).entries.find(entry => entry.title === 'カメラの動き・MP4');
  assert.equal(saved.mediaType, 'video'); assert.ok(saved.images[0].posterUrl); assert.equal(saved.images[0].width, 320);
  assert.ok(saved.images[0].duration >= 1.9); assert.equal(saved.references.length, 2); assert.ok(saved.references[1].posterUrl);
  assert.equal(saved.videoSettings.fps, 24); assert.equal(saved.videoSettings.mode, 'image-to-video');
  assert.equal(saved.negativePrompt, 'flicker, distortion');
  const video = page.locator('.detail-panel .media-viewer video');
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(element => { element.muted = true; return element.play(); });
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(.1);
  await video.evaluate(element => { element.pause(); element.currentTime = 1.2; });
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(1);
  await screenshot('detail');
  await page.getByRole('button', { name: '動画を拡大', exact: true }).click();
  await expect(page.locator('.lightbox-dialog video')).toBeVisible();
  await page.locator('.lightbox-dialog').getByRole('button', { name: '閉じる', exact: true }).click();
  console.log('✓ 動画の保存・自動サムネイル・実寸と長さ・条件・再生・シーク・拡大');

  await page.locator('.detail-panel').getByRole('button', { name: '編集', exact: true }).click();
  editor = page.locator('.editor-dialog [role=dialog]');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A slow camera move across a quiet landscape. Warm light.');
  await editor.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(page.locator('.detail-panel .prompt-display').first()).toContainText('Warm light.');
  assert.equal((await library()).entries.find(entry => entry.id === saved.id).images[0].posterUrl, saved.images[0].posterUrl);
  await page.locator('.detail-panel').getByRole('button', { name: '複製して試す', exact: true }).click();
  editor = page.locator('.editor-dialog [role=dialog]');
  await expect(editor.locator('.upload-section').first().locator('.upload-preview')).toHaveCount(0);
  await expect(editor.locator('.upload-section').nth(1).locator('.upload-preview')).toHaveCount(2);
  await expect(editor.getByLabel('指定秒数', { exact: true })).toHaveValue('5');
  await editor.getByLabel('タイトル', { exact: true }).fill('カメラの動き・WebM');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A fast camera move across a quiet landscape. Cool light.');
  await editor.locator('input[type=file]').first().setInputFiles(path.join(root, 'tests/fixtures/motion.webm'));
  await editor.getByRole('button', { name: '作例を保存', exact: true }).click();
  await expect(page.locator('.detail-panel h2')).toHaveText('カメラの動き・WebM', { timeout: 20000 });
  await page.locator('.detail-panel').getByRole('button', { name: '比較に追加', exact: true }).click();
  await page.getByRole('button', { name: 'カメラの動き・MP4を比較に選択', exact: true }).click();
  await page.locator('.compare-tray').getByRole('button', { name: '比較する', exact: true }).click();
  const compare = page.locator('.compare-dialog');
  await expect(compare.locator('video')).toHaveCount(2);
  await compare.getByRole('button', { name: '先頭から同時再生', exact: true }).click();
  await expect.poll(() => compare.locator('video').evaluateAll(elements => elements.every(element => !element.paused && element.currentTime > .05))).toBe(true);
  await compare.getByRole('button', { name: '一時停止', exact: true }).click();
  assert.equal(await compare.locator('video').evaluateAll(elements => elements.every(element => element.paused)), true);
  await screenshot('compare');
  await compare.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '比較選択を終了', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(2);
  await expect(page.locator('.entry-gallery video')).toHaveCount(0);
  await page.locator('.video-preview > img').first().evaluate(image => image.decode());
  await screenshot('library');
  console.log('✓ 動画を保持した編集・参照動画と条件の複製・同時再生・軽量な一覧');

  await page.getByRole('button', { name: '画像の作例', exact: true }).click();
  await expect(page.locator('.entry-card')).toHaveCount(8);
  await page.getByRole('button', { name: '動画の作例', exact: true }).click();
  await page.reload();
  await expect(page.locator('.entry-card')).toHaveCount(10);
  await page.getByRole('button', { name: '設定とバックアップ', exact: true }).click();
  const backupPath = path.join(directory, 'video-backup.zip');
  if (native) {
    // Electron uses a native save dialog. Choose a test-only path in its download event.
    await application.evaluate(({ session }, destination) => {
      globalThis.frameTestDownloadState = 'waiting';
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(destination);
        item.once('done', (_done, state) => { globalThis.frameTestDownloadState = state; });
      });
    }, backupPath);
    await page.getByRole('button', { name: 'バックアップを書き出す', exact: true }).click();
    await expect.poll(() => application.evaluate(() => globalThis.frameTestDownloadState), { timeout: 30000 }).toBe('completed');
  } else {
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'バックアップを書き出す', exact: true }).click();
    const download = await downloadPromise; await download.saveAs(backupPath);
  }
  assert.ok((await fs.stat(backupPath)).size > 0);
  await page.locator('.settings-dialog input[type=file]').setInputFiles(backupPath);
  await page.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('作例0件・知見0件');
  await page.locator('.settings-dialog').getByRole('button', { name: '閉じる', exact: true }).click();
  saved = (await library()).entries.find(entry => entry.id === saved.id);
  assert.ok(saved.images[0].posterUrl); assert.equal(saved.references[1].kind, 'video');
  assert.deepEqual(errors, []);
  console.log(`✓ 画像・動画フィルター・再読み込み後の保持・ZIP移行（${native ? 'Macアプリ' : 'ブラウザー'}）`);
} catch (error) {
  if (page) await page.screenshot({ path: path.join(root, 'test-results/video-failure.png'), animations: 'disabled' }).catch(() => {});
  throw error;
} finally {
  if (application) await application.close(); if (browser) await browser.close(); if (server) await server.close();
  await fs.rm(directory, { recursive: true, force: true });
}
