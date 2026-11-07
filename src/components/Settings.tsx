import { useRef, useState } from 'react';
import { Archive, ArrowDownToLine, Check, FolderOpen, HardDrive, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import type { Library, Notice } from '../types';
import { bytesLabel } from '../types';
import { api, errorMessage } from '../api';
import { Busy, Modal } from './UI';

export function Settings({ library, onClose, refresh, notice, onHideSamples }: { library: Library; onClose: () => void; refresh: () => Promise<void>; notice: Notice; onHideSamples: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  async function restore() {
    if (!file) return; setBusy(true); setError('');
    try {
      const data = new FormData(); data.append('backup', file);
      const result = await api<{ addedEntries: number; addedNotes: number }>('/restore', { method: 'POST', body: data });
      await refresh(); notice(`作例${result.addedEntries}件・知見${result.addedNotes}件を読み込みました`); setFile(null);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  async function exportBackup() {
    setExporting(true); setError('');
    try {
      const response = await fetch('/api/backup');
      if (!response.ok) throw new Error('バックアップを書き出せませんでした。');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `Frame-backup-${new Date().toLocaleDateString('sv-SE')}.zip`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000); notice('バックアップを書き出しました');
    } catch (err) { setError(errorMessage(err)); } finally { setExporting(false); }
  }
  return <Modal title="ライブラリの設定" eyebrow="YOUR OWN CREATIVE SPACE" onClose={busy || exporting ? () => {} : onClose} className="settings-dialog"><div className="modal-body settings-content">
    <div className="local-summary"><div className="local-icon"><HardDrive size={25} strokeWidth={1.5} /></div><div><h3>このMacに保存しています</h3><p>画像もプロンプトも、あなたの手元に。</p></div><span className="local-check"><ShieldCheck size={22} /></span></div>
    <section className="settings-section"><div className="section-heading"><h3>保存先</h3>{window.frameDesktop && <button className="text-button" onClick={async () => { const result = await window.frameDesktop!.openLibrary(); if (result) notice('保存先を開けませんでした', true); }}><FolderOpen size={15} />Finderで開く</button>}</div><code className="storage-path">{library.info.directory}</code><div className="storage-stats"><span>原本画像 <strong>{library.info.mediaCount}枚</strong></span><span>画像の使用容量 <strong>{bytesLabel(library.info.mediaBytes)}</strong></span><span>自分の記録 <strong>{library.entries.filter(entry => entry.sourceKind !== 'sample' && !entry.deletedAt).length}件</strong></span></div><p className="field-help">画像は取り込み時に原本をコピーします。元ファイルを移動しても、記録から参照できます。</p></section>
    <section className="settings-section"><div className="settings-section-heading"><Archive size={19} /><div><h3>バックアップ</h3><p>作例・知見・画像を、ひとつのZIPにまとめます。</p></div></div><button className="button full-width" onClick={exportBackup} disabled={exporting || busy}>{exporting ? <Busy label="書き出し中" /> : <><ArrowDownToLine size={16} />バックアップを書き出す</>}</button><div className="restore-block"><button className="text-button" onClick={() => input.current?.click()} disabled={busy}><Upload size={15} />バックアップZIPを選択</button><input ref={input} hidden type="file" accept=".zip,application/zip" onChange={event => { setFile(event.target.files?.[0] || null); setError(''); event.target.value = ''; }} />{file && <div className="restore-preview"><span>{file.name}<small>{bytesLabel(file.size)}</small></span><button className="button primary small" onClick={restore} disabled={busy || exporting}>{busy ? <Busy label="読み込み中" /> : '読み込む'}</button></div>}<p className="field-help">現在の記録に追加します。同じIDの作例・知見は、現在の内容を保持します。最大512MBのZIPに対応しています。</p></div></section>
    {library.entries.some(entry => entry.sourceKind === 'sample' && !entry.deletedAt) && <section className="settings-section"><div className="settings-section-heading"><Sparkles size={19} /><div><h3>表示用サンプル</h3><p>写真素材と説明用プロンプトのサンプルです。</p></div></div><button className="button full-width" onClick={onHideSamples} disabled={busy}>サンプルを片付けて使い始める</button><p className="field-help">サンプル作例はゴミ箱に移動し、サンプル知見は削除します。</p></section>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="settings-about"><span className="brand-mini">Frame</span><span>個人用の画像生成ノート · v0.1.0</span><span><Check size={12} />アカウント登録不要</span></div>
  </div></Modal>;
}
