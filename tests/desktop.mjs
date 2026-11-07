import { _electron, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-desktop-'));
const executablePath = process.argv.includes('--packaged') ? path.join(root, 'release', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Frame.app/Contents/MacOS/Frame') : undefined;
const options = { executablePath, args: executablePath ? [] : [root], env: { ...process.env, FRAME_LIBRARY_DIR: directory }, timeout: 30000 };
let instance;
try {
  instance = await _electron.launch(options);
  let page = await instance.firstWindow();
  await expect(page.locator('.entry-card')).toHaveCount(8);
  assert.equal(await page.evaluate(() => window.frameDesktop?.isDesktop), true);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  await page.getByRole('button', { name: '作例を追加', exact: true }).click();
  const editor = page.locator('.editor-dialog [role=dialog]');
  await editor.getByLabel('タイトル', { exact: true }).fill('デスクトップでの保存確認');
  await editor.getByLabel('プロンプト', { exact: true }).fill('A quiet landscape, warm light.');
  await editor.getByRole('button', { name: '作例を保存', exact: true }).click();
  await expect(page.locator('.detail-panel h2')).toHaveText('デスクトップでの保存確認');
  await instance.close(); instance = null;
  await fs.access(path.join(directory, 'library.json'));
  await assert.rejects(fs.access(path.join(directory, '.frame-lock')));
  instance = await _electron.launch(options);
  page = await instance.firstWindow();
  await expect(page.locator('.entry-card')).toHaveCount(9);
  await page.getByRole('textbox', { name: '作例を検索', exact: true }).fill('デスクトップでの保存確認');
  await expect(page.locator('.entry-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'デスクトップでの保存確認の詳細を開く', exact: true }).click();
  await expect(page.locator('.prompt-display')).toHaveText('A quiet landscape, warm light.');
  await page.getByRole('button', { name: '詳細を閉じる', exact: true }).click();
  await page.getByRole('textbox', { name: '作例を検索', exact: true }).fill('');
  await page.screenshot({ path: path.join(root, 'test-results/desktop.png'), animations: 'disabled' });
  console.log(`Desktop passed: ${executablePath ? 'packaged app' : 'development app'} / save / clean shutdown / relaunch / persistence / isolated renderer`);
} finally { if (instance) await instance.close(); await fs.rm(directory, { recursive: true, force: true }); }
