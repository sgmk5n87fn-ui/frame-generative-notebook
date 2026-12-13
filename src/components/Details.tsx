import { TrialTree } from './Trials';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Columns2, Copy, CornerDownRight, Edit3, Expand, GitBranch, RotateCcw, Star, Trash2, X, Image as ImageIcon, Film, Download, UserRound } from 'lucide-react';
import type { Asset, Character, Entry, Library, Notice } from '../types';
import { bytesLabel, longDate, statusLabels } from '../types';
import { EntryImage, AssetPreview, MediaViewer, IconButton, Modal, SourceLink, Tags, useDialogFocus } from './UI';
import { assetKind, entryKind, durationLabel, videoSettingsLabels } from '../media';

export function Details({ onComparePair, entry, library, onClose, onEdit, onDuplicate, onFavorite, onDelete, onRestore, onCompare, onInsight, onSelect, onSelectCharacter, notice }: {
  onComparePair: (ids: string[]) => void; entry: Entry; library: Library; onClose: () => void; onEdit: () => void; onDuplicate: () => void;
  onFavorite: () => void; onDelete: () => void; onRestore: () => void; onCompare: () => void;
  onInsight: () => void; onSelect: (id: string) => void; onSelectCharacter: (id: string) => void; notice: Notice;
}) {
  const [imageIndex, setImageIndex] = useState(0);
  const [lightbox, setLightbox] = useState<Asset | null>(null);
  const [copied, setCopied] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useDialogFocus(panel, onClose);
  useEffect(() => { setImageIndex(0); setLightbox(null); }, [entry.id]);
  const collection = library.collections.find(item => item.id === entry.collectionId);
  const characters = (entry.characterIds || []).map(id => {
    const current = library.characters.find(character => character.id === id);
    return current?.history?.find(version => version.version === entry.characterVersions?.[id]) ?? current;
  }).filter((character): character is Character => Boolean(character));
  const parent = library.entries.find(item => item.id === entry.parentId && !item.deletedAt);
  const children = library.entries.filter(item => item.parentId === entry.id && !item.deletedAt);
  const relatedNotes = library.notes.filter(note => note.relatedIds.includes(entry.id));
  const currentAsset = entry.images[imageIndex];
  const currentIsVideo = currentAsset && assetKind(currentAsset) === 'video';
  const pausePlayback = () => panel.current?.querySelectorAll('video').forEach(video => video.pause());
  async function copy() {
    try { await navigator.clipboard.writeText(entry.prompt); setCopied(true); notice('プロンプトをコピーしました'); setTimeout(() => setCopied(false), 2000); }
    catch { notice('コピーできませんでした。プロンプトを選択してコピーしてください。', true); }
  }
  return <>
    <div className="detail-shade" onClick={onClose} />
    <aside ref={panel} className="detail-panel" role="dialog" aria-modal="true" aria-label="作例の詳細">
      <header className="detail-topbar"><span className="eyebrow">FRAME / DETAIL</span><div className="inline-actions"><IconButton label={entry.favorite ? 'お気に入りを解除' : 'お気に入りに追加'} onClick={onFavorite} className={entry.favorite ? 'is-favorite' : ''}><Star size={18} fill={entry.favorite ? 'currentColor' : 'none'} /></IconButton><IconButton label="詳細を閉じる" onClick={onClose}><X size={20} /></IconButton></div></header>
      <div className="detail-scroll"><div className={`detail-image-wrap ${currentIsVideo ? 'has-video' : ''}`}>{currentIsVideo ? <><MediaViewer asset={currentAsset} title={entry.title} className="detail-image" /><button className="video-expand" aria-label="動画を拡大" onClick={() => { pausePlayback(); setLightbox(currentAsset); }}><Expand size={15} /></button></> : <button className="detail-image-button" onClick={() => currentAsset && setLightbox(currentAsset)} aria-label="画像を拡大"><EntryImage entry={entry} index={imageIndex} className="detail-image" />{entry.images.length > 0 && <span className="expand-label"><Expand size={15} /></span>}</button>}{entry.images.length > 1 && <div className="image-pagination"><IconButton label="前の素材" onClick={() => setImageIndex((imageIndex - 1 + entry.images.length) % entry.images.length)}><ArrowLeft size={14} /></IconButton><span>{imageIndex + 1} / {entry.images.length}</span><IconButton label="次の素材" onClick={() => setImageIndex((imageIndex + 1) % entry.images.length)}><ArrowRight size={14} /></IconButton></div>}</div>
        <div className={`detail-content ${entry.status === 'keep' ? 'is-keep' : ''}`}>{entry.status === 'keep' && <span className="keep-stamp" aria-hidden="true">採</span>}<div className="detail-badges">{entryKind(entry) === 'video' && <span className="media-kind-pill"><Film size={12} />動画</span>}<span className={`status-pill ${entry.status}`}>{statusLabels[entry.status]}</span>{entry.sourceKind === 'sample' ? <span className="subtle-badge">サンプル</span> : entry.sourceKind === 'found' ? <span className="subtle-badge">見つけた作例 · 未検証</span> : <span className="subtle-badge">自分の生成記録</span>}</div>
          <h2>{entry.title}</h2><div className="detail-meta"><span>{entry.model || 'モデル未設定'}</span><span>·</span><span>{collection?.name || '未整理'}</span></div><Tags values={entry.tags} limit={40} />
          {entry.sourceKind === 'sample' && <div className="sample-disclaimer">表示確認用の写真素材です。下のプロンプトは使い方の例として作成したもので、この写真を生成したものではありません。</div>}
          {entry.deletedAt ? <div className="detail-main-actions"><button className="button primary" onClick={onRestore}><RotateCcw size={16} />作例を復元</button><button className="button danger-ghost" onClick={onDelete}><Trash2 size={16} />完全に削除</button></div> : <div className="detail-main-actions"><button className="button primary" onClick={() => { pausePlayback(); onDuplicate(); }}><GitBranch size={16} />複製して試す</button><button className="button" onClick={() => { pausePlayback(); onEdit(); }}><Edit3 size={16} />編集</button></div>}
          {characters.length > 0 && <section className="detail-section"><h3>登場する人物・キャラ</h3><div className="detail-character-links">{characters.map(character => <button key={character.id} className="character-link-pill" onClick={() => { pausePlayback(); onSelectCharacter(character.id); }}><span className="character-chip-avatar">{character.images[0] ? <AssetPreview asset={character.images[0]} title={character.name} /> : <UserRound size={14} />}</span><span><strong>{character.name} · v{entry.characterVersions?.[character.id] ?? character.version}</strong>{character.summary && <small>{character.summary}</small>}</span><ArrowRight size={14} /></button>)}</div></section>}
          <section className="detail-section"><div className="section-heading"><h3>プロンプト</h3><button className="text-button" onClick={copy} disabled={!entry.prompt}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'コピー済み' : 'コピー'}</button></div><div className={`prompt-display ${!entry.prompt ? 'muted' : ''}`}>{entry.prompt || 'プロンプトはまだ記録されていません。'}</div></section>
          {entry.negativePrompt && <section className="detail-section"><h3>ネガティブプロンプト</h3><div className="prompt-display">{entry.negativePrompt}</div></section>}
          {entryKind(entry) === 'video' && videoSettingsLabels(entry.videoSettings).length > 0 && <section className="detail-section"><h3>動画の生成条件</h3><div className="video-condition-tags">{videoSettingsLabels(entry.videoSettings).map(label => <span key={label}>{label}</span>)}</div></section>}
          {entry.conditions && <section className="detail-section"><h3>生成条件</h3><p className="multiline detail-body-text">{entry.conditions}</p></section>}
          {entry.references.length > 0 && <section className="detail-section"><h3>参照画像・動画 <span className="muted">{entry.references.length}</span></h3><div className="reference-grid">{entry.references.map(asset => <button key={asset.id} onClick={() => { pausePlayback(); setLightbox(asset); }} aria-label={`${asset.originalName}を拡大`}><AssetPreview asset={asset} title={asset.originalName} /></button>)}</div></section>}
          <section className="detail-section"><div className="section-heading"><h3>観察・気づき</h3>{!entry.deletedAt && <button className="text-button" onClick={() => { pausePlayback(); onInsight(); }}><BookOpen size={14} />知見に残す</button>}</div><p className={`multiline detail-body-text ${!entry.observation ? 'muted' : ''}`}>{entry.observation || '良かったところ、気になるところを記録してみましょう。'}</p></section>
          {(parent || children.length > 0) && <section className="detail-section"><h3>試行のつながり</h3>{parent && <button className="linked-entry" onClick={() => onSelect(parent.id)}><CornerDownRight size={16} /><span><small>元の作例</small>{parent.title}</span><ArrowRight size={15} /></button>}{children.map(child => <button className="linked-entry" key={child.id} onClick={() => onSelect(child.id)}><GitBranch size={16} /><span><small>この作例からの試行</small>{child.title}</span><ArrowRight size={15} /></button>)}</section>}
          <TrialTree entry={entry} entries={library.entries} open={onSelect} compare={onComparePair} />
          {relatedNotes.length > 0 && <section className="detail-section"><h3>関連する知見</h3>{relatedNotes.map(note => <div className="linked-note" key={note.id}><BookOpen size={15} /><div><strong>{note.title}</strong><p>{note.content.slice(0, 160)}</p></div></div>)}</section>}
          {entry.sourceUrl && <section className="detail-section"><h3>出典</h3><SourceLink url={entry.sourceUrl} /></section>}
          <div className="record-info"><span>作成：{longDate(entry.createdAt)}</span><span>更新：{longDate(entry.updatedAt)}</span>{currentAsset && entry.sourceKind !== 'sample' && <><span>{currentIsVideo ? <Film size={12} /> : <ImageIcon size={12} />}{currentAsset.width > 0 && `${currentAsset.width} × ${currentAsset.height} px · `}{currentIsVideo && `${durationLabel(currentAsset.duration)} · `}{bytesLabel(currentAsset.size)} · 原本を保存</span><a className="source-link" href={currentAsset.url} download={currentAsset.originalName}><Download size={13} />原本を書き出す</a></>}</div>
        </div>
      </div>
      {!entry.deletedAt && <footer className="detail-footer"><button className="text-button" onClick={onCompare}><Columns2 size={16} />比較に追加</button><IconButton label="ゴミ箱に移動" onClick={onDelete}><Trash2 size={17} /></IconButton></footer>}
    </aside>
    {lightbox && <Modal title={lightbox.originalName || entry.title} onClose={() => setLightbox(null)} className="lightbox-dialog" wide><div className="lightbox-content"><MediaViewer asset={lightbox} title={entry.title} /></div></Modal>}
  </>;
}
