import { useRef, useState } from 'react';
import { diffChars } from 'diff';
import { ArrowRight, Copy, Play, Pause } from 'lucide-react';
import type { Entry, Notice } from '../types';
import { statusLabels } from '../types';
import { EntryImage, MediaViewer, Modal, Tags } from './UI';
import { assetKind, entryKind, videoSettingsLabels, durationLabel } from '../media';

export function Compare({ entries, onClose, notice }: { entries: Entry[]; onClose: () => void; notice: Notice }) {
  const [difference, setDifference] = useState(true);
  const [imageIndices, setImageIndices] = useState<Record<string, number>>({});
  const baseline = entries[0];
  const players = useRef<Record<string, HTMLVideoElement | null>>({});
  const videoCount = entries.filter(entry => entry.images.some(asset => assetKind(asset) === 'video')).length;
  async function playTogether() {
    const videos = Object.values(players.current).filter((video): video is HTMLVideoElement => Boolean(video));
    const results = await Promise.allSettled(videos.map(video => { video.currentTime = 0; return video.play(); }));
    if (results.some(result => result.status === 'rejected')) notice('一部の動画を再生できませんでした。各プレーヤーの表示を確認してください。', true);
  }
  return <Modal title="作例を見比べる" eyebrow="COMPARE & LEARN" onClose={onClose} className="compare-dialog" wide>
    <div className="compare-toolbar"><span>先頭の作例を基準に比較</span>{videoCount > 1 && <div className="compare-playback"><button className="text-button" onClick={playTogether}><Play size={13} />先頭から同時再生</button><button className="text-button" onClick={() => Object.values(players.current).forEach(video => video?.pause())}><Pause size={13} />一時停止</button></div>}<label className="toggle-label"><input type="checkbox" checked={difference} onChange={event => setDifference(event.target.checked)} /><span className="switch" />プロンプトの差分を表示</label></div>
    <div className="comparison-grid" style={{ '--compare-columns': entries.length } as React.CSSProperties}>
      {entries.map((entry, index) => {
        const parts = difference && index > 0 && baseline.prompt.length + entry.prompt.length < 20000 ? diffChars(baseline.prompt, entry.prompt) : null;
        const asset = entry.images[imageIndices[entry.id] || 0];
        return <article className="comparison-column" key={entry.id}><div className="comparison-image">{asset && assetKind(asset) === 'video' ? <MediaViewer asset={asset} title={entry.title} muted videoRef={video => { players.current[entry.id] = video; }} /> : <EntryImage entry={entry} index={imageIndices[entry.id] || 0} />}{entry.images.length > 1 && <button className="comparison-next" onClick={() => setImageIndices({ ...imageIndices, [entry.id]: ((imageIndices[entry.id] || 0) + 1) % entry.images.length })}>{(imageIndices[entry.id] || 0) + 1} / {entry.images.length}<ArrowRight size={13} /></button>}</div>
          <div className="comparison-title"><span className="comparison-index">{String(index + 1).padStart(2, '0')}{index === 0 && ' / 基準'}</span><h3>{entry.title}</h3><p>{entry.model || 'モデル未設定'} <span className={`status-pill ${entry.status}`}>{statusLabels[entry.status]}</span></p><Tags values={entry.tags} /></div>
          <section className="comparison-section"><div className="section-heading"><h4>プロンプト</h4><button className="text-button" aria-label={`${entry.title}のプロンプトをコピー`} onClick={async () => { try { await navigator.clipboard.writeText(entry.prompt); notice('プロンプトをコピーしました'); } catch { notice('コピーできませんでした', true); } }}><Copy size={14} /></button></div><div className="comparison-prompt">{parts ? parts.map((part, partIndex) => part.added ? <mark key={partIndex} className="diff-added">{part.value}</mark> : part.removed ? <del key={partIndex} className="diff-removed">{part.value}</del> : <span key={partIndex}>{part.value}</span>) : entry.prompt || '記録なし'}</div></section>
          {entry.negativePrompt && <section className="comparison-section"><h4>ネガティブプロンプト</h4><p className="multiline">{entry.negativePrompt}</p></section>}
          {entryKind(entry) === 'video' && <section className="comparison-section"><h4>動画の生成条件</h4><div className="video-condition-tags">{videoSettingsLabels(entry.videoSettings).map(label => <span key={label}>{label}</span>)}{asset?.duration ? <span>実際の長さ {durationLabel(asset.duration)}</span> : null}</div></section>}
          <section className="comparison-section"><h4>生成条件</h4><p className="multiline">{entry.conditions || '記録なし'}</p></section><section className="comparison-section"><h4>観察・気づき</h4><p className="multiline">{entry.observation || 'まだメモはありません。'}</p></section>{entry.sourceKind === 'sample' && <div className="sample-disclaimer">サンプル：写真素材と説明用プロンプトです。</div>}
        </article>;
      })}
    </div><footer className="compare-legend"><span><i className="legend-added" />追加した指示</span><span><i className="legend-removed" />削除した指示</span><span className="muted">モデル・参照画像・生成条件の違いも合わせて確認しましょう。</span></footer>
  </Modal>;
}
