import { useInspection } from './Inspection';
import { useRef, useState, useMemo } from 'react';
import { diffChars } from 'diff';
import { ArrowRight, Copy, Play, Pause } from 'lucide-react';
import type { Entry, Notice } from '../types';
import { statusLabels } from '../types';
import { EntryImage, MediaViewer, Modal, Tags } from './UI';
import { assetKind, entryKind, videoSettingsLabels, durationLabel } from '../media';

function BlockChanges({ baseline, entry }: { baseline: Entry; entry: Entry }) {
  function rows(e: Entry) {
    const blocks = e.blocks?.length ? e.blocks : [{ label: '本文', text: e.prompt }];
    const counts = new Map<string, number>();
    const result = new Map<string, {label: string; text: string}>();
    for (const block of blocks) {
      const n = counts.get(block.label) ?? 0;
      result.set(JSON.stringify([block.label, n]), block);
      counts.set(block.label, n + 1);
    }
    result.set('negative', { label: 'ネガティブ', text: e.negativePrompt });
    return result;
  }
  const before = rows(baseline);
  const after = rows(entry);
  return <section className="comparison-section"><h4>変更したブロック</h4>
    {[...new Set([...before.keys(), ...after.keys()])].map(i => {
      const a = before.get(i), b = after.get(i);
      if (a?.label === b?.label && a?.text === b?.text) return null;
      return <div key={i} className="block-diff">
        {a?.text && <del className="diff-removed">{a.label} · {a.text}</del>}
        {b?.text && <mark className="diff-added">{b.label} · {b.text}</mark>}
      </div>;
    })}
  </section>;
}

export function Compare({ entries: input, onClose, notice, onInsight }: {
  entries: Entry[]; onClose: () => void; notice: Notice; onInsight: (entries: Entry[]) => void;
}) {
  const [pinned, pin] = useState(input[0].id);
  const entries = useMemo(() => [...input].sort((a, b) => Number(b.id === pinned) - Number(a.id === pinned)), [input, pinned]);
  const inspect = useInspection();
  const [difference, setDifference] = useState(true);
  const [imageIndices, setImageIndices] = useState<Record<string, number>>({});
  const baseline = entries[0];
  const assets = entries.map(entry => entry.images[imageIndices[entry.id] || 0]);
  const canInspect = assets.every(asset => asset && assetKind(asset) === 'image');
  const diffs = useMemo(() => entries.map((entry, i) =>
    difference && i && baseline.prompt.length + entry.prompt.length < 20000 ?
      diffChars(baseline.prompt, entry.prompt, { timeout: 50 }) : null), [entries, baseline, difference]);
  const players = useRef<Record<string, HTMLVideoElement | null>>({});
  const videoCount = entries.filter(entry => entry.images.some(asset => assetKind(asset) === 'video')).length;
  async function playTogether() {
    const videos = Object.values(players.current).filter((video): video is HTMLVideoElement => Boolean(video));
    const results = await Promise.allSettled(videos.map(video => { video.currentTime = 0; return video.play(); }));
    if (results.some(result => result.status === 'rejected')) notice('一部の動画を再生できませんでした。各プレーヤーの表示を確認してください。', true);
  }
  return <Modal title="作例を見比べる" eyebrow="COMPARE & LEARN" onClose={onClose} className="compare-dialog" wide>
    <div className="compare-toolbar"><button className="text-button" onClick={() => onInsight(entries)}>比較を知見に残す</button>{videoCount > 1 && <div className="compare-playback"><button className="text-button" onClick={playTogether}><Play size={13} />先頭から同時再生</button><button className="text-button" onClick={() => Object.values(players.current).forEach(video => video?.pause())}><Pause size={13} />一時停止</button></div>}<label className="toggle-label"><input type="checkbox" checked={difference} onChange={event => setDifference(event.target.checked)} /><span className="switch" />プロンプトの差分を表示</label></div>
    {canInspect && inspect.controls(entries, assets)}
    <div className="comparison-grid" data-overlay={canInspect && inspect.mode !== 'side'} style={{ '--compare-columns': entries.length } as React.CSSProperties}>
      {entries.map((entry, index) => {
        const parts = diffs[index];
        const asset = entry.images[imageIndices[entry.id] || 0];
        return <article className="comparison-column" key={entry.id}><div className="comparison-image">{asset && assetKind(asset) === 'video' ? <MediaViewer asset={asset} title={entry.title} muted videoRef={video => { players.current[entry.id] = video; }} /> : asset ? inspect.surface(asset, entry.title) : <EntryImage entry={entry} index={imageIndices[entry.id] || 0} />}{entry.images.length > 1 && <button className="comparison-next" onClick={() => setImageIndices({ ...imageIndices, [entry.id]: ((imageIndices[entry.id] || 0) + 1) % entry.images.length })}>{(imageIndices[entry.id] || 0) + 1} / {entry.images.length}<ArrowRight size={13} /></button>}</div>
          <div className="comparison-title">{index > 0 && <button className="text-button pin-button" onClick={() => pin(entry.id)}>基準に固定</button>}<span className="comparison-index">{String(index + 1).padStart(2, '0')}{index === 0 && ' / 基準'}</span><h3>{entry.title}</h3><p>{entry.model || 'モデル未設定'} <span className={`status-pill ${entry.status}`}>{statusLabels[entry.status]}</span></p><Tags values={entry.tags} /></div>
          <section className="comparison-section"><div className="section-heading"><h4>プロンプト</h4><button className="text-button" aria-label={`${entry.title}のプロンプトをコピー`} onClick={async () => { try { await navigator.clipboard.writeText(entry.prompt); notice('プロンプトをコピーしました'); } catch { notice('コピーできませんでした', true); } }}><Copy size={14} /></button></div><div className="comparison-prompt">{parts ? parts.map((part, partIndex) => part.added ? <mark key={partIndex} className="diff-added">{part.value}</mark> : part.removed ? <del key={partIndex} className="diff-removed">{part.value}</del> : <span key={partIndex}>{part.value}</span>) : entry.prompt || '記録なし'}</div></section>
          {index > 0 && difference && !!(baseline.blocks?.length || entry.blocks?.length) && <BlockChanges baseline={baseline} entry={entry} />}
          {entry.negativePrompt && <section className="comparison-section"><h4>ネガティブプロンプト</h4><p className="multiline">{entry.negativePrompt}</p></section>}
          {entryKind(entry) === 'video' && <section className="comparison-section"><h4>動画の生成条件</h4><div className="video-condition-tags">{videoSettingsLabels(entry.videoSettings).map(label => <span key={label}>{label}</span>)}{asset?.duration ? <span>実際の長さ {durationLabel(asset.duration)}</span> : null}</div></section>}
          <section className="comparison-section"><h4>生成条件</h4><p className="multiline">{entry.conditions || '記録なし'}</p></section><section className="comparison-section"><h4>観察・気づき</h4><p className="multiline">{entry.observation || 'まだメモはありません。'}</p></section>{entry.sourceKind === 'sample' && <div className="sample-disclaimer">サンプル：写真素材と説明用プロンプトです。</div>}
        </article>;
      })}
    </div><footer className="compare-legend"><span><i className="legend-added" />追加した指示</span><span><i className="legend-removed" />削除した指示</span><span className="muted">モデル・参照画像・生成条件の違いも合わせて確認しましょう。</span></footer>
  </Modal>;
}
