import { useRef, useState, useEffect } from 'react';
import { Archive, ArrowDownToLine, Check, FolderOpen, HardDrive, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import type { Library, Notice } from '../types';
import { bytesLabel } from '../types';
import { api, errorMessage } from '../api';
import { Busy, Modal } from './UI';

export function Settings({ library, onClose, refresh, notice, onHideSamples }: { library: Library; onClose: () => void; refresh: () => Promise<void>; notice: Notice; onHideSamples: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stats, setStats] = useState<{ mediaCount: number; mediaBytes: number }>();
  const [unused, setUnused] = useState<{ name: string; size: number }[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [base, setBase] = useState<string>();
  const [plan, setPlan] = useState<{ id: string; count: number; incremental: boolean }>();
  const [split, setSplit] = useState(false);
  const [incremental, setIncremental] = useState(false);
  const [result, setResult] = useState('');
  const loadStats = async () => setStats(await api('/storage'));
  useEffect(() => {
    loadStats().catch(err => setError(errorMessage(err)));
    api<{ id?: string }>('/backup/base').then(data => setBase(data.id)).catch(err => setError(errorMessage(err)));
  }, [library.revision]);
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setResult('');
    try { await action(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  async function restore(check: boolean) {
    const data = new FormData();
    for (const file of files) data.append('backup', file);
    const response = await api<{ addedEntries: number; addedNotes: number; addedCharacters: number; files: number }>(
      '/restore' + (check ? '?check=1' : ''), { method: 'POST', body: data });
    if (check) { setResult('検証完了 · 記録と参照ファイル' + response.files + '件を確認しました。'); return; }
    await refresh();
    notice(`作例${response.addedEntries}件・知見${response.addedNotes}件・人物・キャラ${response.addedCharacters}件を読み込みました`);
    setFiles([]); setUnused(undefined); setPlan(undefined);
  }
  const url = (id: string, part: number) => '/api/backup?id=' + id + '&part=' + part;
  async function exportBackup() {
    setPlan(undefined);
    const next = await api<{ id: string; count: number; incremental: boolean }>('/backup/plan',
      { method: 'POST', body: JSON.stringify({ split, incremental }) });
    setPlan(next);
    if (next.count === 1) {
      const anchor = document.createElement('a');
      anchor.href = url(next.id, 0); anchor.download = ''; anchor.click();
      notice('バックアップの書き出しを開始しました');
    }
  }
  async function registerBase() {
    const value = await api<{ id: string }>('/backup/base', { method: 'POST', body: JSON.stringify({ id: plan?.id }) });
    setBase(value.id); setPlan(undefined); setResult('差分の基準を登録しました。');
  }
  async function scan() { setUnused(await api('/media/unused')); setSelected([]); }
  async function clean() {
    if (!window.confirm('選択した未使用素材' + selected.length + '件を完全に削除します。元に戻せません。')) return;
    await api('/media/clean', { method: 'POST', body: JSON.stringify({ names: selected }) });
    await scan(); await loadStats();
  }
  return <Modal title="ライブラリの設定" eyebrow="YOUR OWN CREATIVE SPACE" onClose={busy ? () => {} : onClose} className="settings-dialog"><div className="modal-body settings-content">
    <div className="local-summary"><div className="local-icon"><HardDrive size={25} strokeWidth={1.5} /></div><div><h3>このMacに保存しています</h3><p>画像も動画も、プロンプトも、あなたの手元に。</p></div><span className="local-check"><ShieldCheck size={22} /></span></div>
    <section className="settings-section"><div className="section-heading"><h3>保存先</h3>{window.frameDesktop && <button className="text-button" onClick={async () => { const result = await window.frameDesktop!.openLibrary(); if (result) notice('保存先を開けませんでした', true); }}><FolderOpen size={15} />Finderで開く</button>}</div><code className="storage-path">{library.info.directory}</code><div className="storage-stats"><span>保存ファイル <strong>{stats ? stats.mediaCount + '件' : '集計中'}</strong></span><span>使用容量 <strong>{stats ? bytesLabel(stats.mediaBytes) : '集計中'}</strong></span><span>自分の記録 <strong>{library.entries.filter(entry => entry.sourceKind !== 'sample' && !entry.deletedAt).length}件</strong></span><span>人物・キャラ <strong>{library.characters.length}件</strong></span></div><p className="field-help">画像・動画は取り込み時に原本をコピーします。元ファイルを移動しても、記録から参照できます。</p></section>
    <section className="settings-section backup-controls">
      <div className="settings-section-heading"><Archive size={19} /><div><h3>バックアップ</h3>
        <p>記録と原本を検証してからZIPに保存します。キャラの過去の版も含みます。</p></div></div>
      <label><input type="checkbox" checked={split} onChange={e => setSplit(e.target.checked)} /> 約2GBずつ分割する</label>
      {base && <label><input type="checkbox" checked={incremental} onChange={e => setIncremental(e.target.checked)} /> 差分のみ（基準 {base.slice(0, 8)}）</label>}
      <button className="button full-width" onClick={() => run(exportBackup)} disabled={busy}><ArrowDownToLine size={16} />バックアップを書き出す</button>
      {plan && <div className="backup-plan">
        <p>{plan.incremental ? '差分' : 'フル'} · {plan.id.slice(0, 8)} · {plan.count}個のZIPをすべて保存してください。</p>
        {Array.from({ length: plan.count }, (_, i) => <a key={i} href={url(plan.id, i)} download>ZIP {i + 1} / {plan.count}</a>)}
        {!plan.incremental && <button className="text-button" disabled={busy} onClick={() => run(registerBase)}>全ファイル保存済み · 差分の基準にする</button>}
      </div>}
      <div className="restore-block">
        <button className="text-button" onClick={() => input.current?.click()} disabled={busy}><Upload size={15} />バックアップZIPを選択</button>
        <input ref={input} hidden type="file" multiple accept=".zip,application/zip" onChange={event => {
          setFiles(Array.from(event.target.files ?? [])); setError(''); setResult(''); event.target.value = '';
        }} />
        {files.length > 0 && <div className="restore-preview"><span>{files.length === 1 ? files[0].name : files.length + '件'}
          <small>{bytesLabel(files.reduce((sum, f) => sum + f.size, 0))}</small></span>
          <button className="text-button" disabled={busy} onClick={() => run(() => restore(true))}>検証のみ</button>
          <button className="button primary small" disabled={busy} onClick={() => run(() => restore(false))}>読み込む</button></div>}
        <p className="field-help">フル一式と必要な差分一式を同時に選択。1ファイル16GBまで。既存のIDは上書きしません。</p>
      </div>
      {busy && <Busy label="処理中" />}
      {result && <p role="status">{result}</p>}
    </section>
    <section className="settings-section">
      <div className="section-heading"><h3>素材の整理</h3><button className="text-button" disabled={busy} onClick={() => run(scan)}>未使用素材を調べる</button></div>
      <p className="field-help">ゴミ箱・参照画像・過去のキャラ設定で使う素材は残ります。</p>
      {unused && <><p>{unused.length}件 · {bytesLabel(unused.reduce((n, file) => n + file.size, 0))}</p>
        <div className="unused-list">{unused.map(({ name, size }) => <label key={name}>
          <input type="checkbox" checked={selected.includes(name)} onChange={e => setSelected(e.target.checked ? [...selected, name] : selected.filter(n => n !== name))} />
          {/\.(mp4|webm|mov)$/.test(name) ? <video src={'/media/' + name} preload="metadata" controls /> : <img loading="lazy" src={'/api/preview/512/' + name} alt="" />}
          <span title={name}>{name.slice(0, 10)}…{name.slice(-4)} · {bytesLabel(size)}</span>
        </label>)}</div>
        {!!unused.length && <button className="button danger-ghost" disabled={!selected.length || busy} onClick={() => run(clean)}>選択した{selected.length}件を削除</button>}
      </>}
    </section>
    {library.entries.some(entry => entry.sourceKind === 'sample' && !entry.deletedAt) && <section className="settings-section"><div className="settings-section-heading"><Sparkles size={19} /><div><h3>表示用サンプル</h3><p>写真素材と説明用プロンプトのサンプルです。</p></div></div><button className="button full-width" onClick={onHideSamples} disabled={busy}>サンプルを片付けて使い始める</button><p className="field-help">サンプル作例はゴミ箱に移動し、サンプル知見は削除します。</p></section>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="settings-about"><span className="brand-mini">Frame</span><span>個人用の画像・動画生成ノート · v0.6.0</span><span><Check size={12} />アカウント登録不要</span></div>
  </div></Modal>;
}
