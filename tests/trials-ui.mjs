import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-trials-'));
const app = await startServer({ directory });
const browser = await chromium.launch(process.env.FRAME_CHROME ? { executablePath: process.env.FRAME_CHROME } : { channel: 'chrome' });
try {
  const origin = 'http://127.0.0.1:' + app.port;
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  async function save(route, data, method = 'POST') {
    const body = new FormData();
    body.append('data', JSON.stringify(data));
    const result = await fetch(origin + '/api/' + route, { method, body });
    assert.ok(result.ok);
    return result.json();
  }
  const character = await save('characters', { name: '初版', prompt: 'blue' });
  await save('characters/' + character.id, { name: '新版', prompt: 'green' }, 'PATCH');
  await app.store.mutate(state => {
    const sample = state.entries[0];
    state.entries = Array.from({ length: 1000 }, (_, i) => ({
      ...sample, id: 'trial-' + i, title: '試行' + i, parentId: i === 1 ? 'trial-0' : '',
      images: state.entries[i % 8].images,
    }));
  });
  await page.goto(origin);
  const button = name => page.getByRole('button', { name, exact: true });
  await expect(page.locator('.library-footer')).toContainText('1000件');
  await expect(page.locator('.entry-card').first()).toBeVisible();
  assert.ok(await page.locator('.entry-card').count() < 100);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(button('試行999の詳細を開く')).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await button('試行0の詳細を開く').click();
  await page.getByLabel('試行1を選択', { exact: true }).check();
  await button('選んだ2件を比較').click();
  await button('スライダー').click();
  await expect(page.locator('.inspection-stage img')).toHaveCount(2);
  await page.locator('.inspection-stage .inspect-surface').dblclick();
  await expect(page.getByLabel('同期ズーム')).toHaveValue('3');
  await button('交互表示').click();
  const first = await page.locator('.inspection-stage img').getAttribute('src');
  await page.keyboard.press('Space');
  await expect(page.locator('.inspection-stage img')).not.toHaveAttribute('src', first);
  await button('基準に固定').click();
  await expect(page.locator('.comparison-column h3').first()).toHaveText('試行1');
  await fs.mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/inspection.png' });
  await button('比較を知見に残す').click();
  await expect(page.locator('.related-picker .field-heading')).toContainText('2件を選択中');
  await page.keyboard.press('Escape');
  await button('比較選択を終了').click();
  await page.getByRole('button', { name: /^人物・キャラ/ }).first().click();
  await button('新版の詳細を開く').click();
  await page.getByLabel('設定の履歴').selectOption('1');
  await button('このキャラで作例を追加').click();
  await expect(page.getByLabel('プロンプト', { exact: true })).toHaveValue('blue');
  await button('ブロックに分けて編集').click();
  await button('＋ ブロックを追加').click();
  await page.getByLabel('項目名 2').fill('照明');
  await page.getByLabel('ブロック本文 2').fill('曇天');
  await button('作例を保存').click();
  await expect(page.locator('.prompt-display').first()).toContainText('曇天');
  assert.equal(app.store.state.entries[0].characterVersions[character.id], 1);
  assert.deepEqual(errors, []);
  console.log('✓ 1000件の仮想一覧・試行ツリー・原本比較・知見への引き継ぎ・過去の版・ブロック編集');
} finally {
  await browser.close(); await app.close(); await fs.rm(directory, { recursive: true, force: true });
}
