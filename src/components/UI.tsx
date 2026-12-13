import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { X, Image as ImageIcon, LoaderCircle, ArrowUpRight, Film, Play } from 'lucide-react';
import type { Asset, Entry } from '../types';
import { assetKind, entryKind, durationLabel } from '../media';

export function IconButton({ children, label, onClick, className = '', disabled = false }: { children: ReactNode; label: string; onClick?: () => void; className?: string; disabled?: boolean }) {
  return <button type="button" className={`icon-button ${className}`} title={label} aria-label={label} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function useDialogFocus(container: React.RefObject<HTMLElement | null>, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = container.current;
    const timer = setTimeout(() => { (node?.querySelector('[autofocus], input, textarea, button') as HTMLElement)?.focus(); }, 50);
    const onKey = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== node) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); }
      if (event.key === 'Tab' && node) {
        const elements = Array.from(node.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], video[controls], [tabindex="0"]')).filter(element => element.getClientRects().length);
        const first = elements[0]; const last = elements.at(-1);
        if (event.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [container]);
}

export function Modal({ title, eyebrow, children, onClose, className = '', wide = false }: { title: string; eyebrow?: string; children: ReactNode; onClose: () => void; className?: string; wide?: boolean }) {
  const titleId = useId();
  const container = useRef<HTMLDivElement>(null);
  useDialogFocus(container, onClose);
  return <div className={`modal-backdrop ${className}`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={container} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`modal ${wide ? 'modal-wide' : ''}`}>
      <header className="modal-header"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2 id={titleId}>{title}</h2></div><IconButton label="閉じる" onClick={onClose}><X size={20} /></IconButton></header>
      {children}
    </div>
  </div>;
}

export function EntryImage({ entry, className = '', index = 0 }: { entry: Entry; className?: string; index?: number }) {
  const asset = entry.images[index];
  return asset ? <AssetPreview asset={asset} title={entry.title} className={className} /> : <div className={`image-placeholder ${className}`}>{entryKind(entry) === 'video' ? <Film size={28} strokeWidth={1.3} /> : <ImageIcon size={28} strokeWidth={1.3} />}<span>{entryKind(entry) === 'video' ? '動画プロンプトのアイデア' : 'プロンプトのアイデア'}</span></div>;
}

export function AssetPreview({ asset, title, className = '' }: { asset: Asset; title: string; className?: string }) {
  if (assetKind(asset) === 'image') return <img className={className} src={asset.url.startsWith('/media/') ? '/api/preview/' + (className === 'detail-image' ? 1536 : 512) + '/' + asset.url.slice(7) : asset.url} alt={title} loading="lazy" decoding="async"  />;
  return <div className={`video-preview ${className}`}>{asset.posterUrl ? <img src={asset.posterUrl} alt={title} loading="lazy" /> : <div className="image-placeholder"><Film size={28} strokeWidth={1.3} /></div>}<span className="video-play-mark"><Play size={16} fill="currentColor" /></span><span className="video-duration">{durationLabel(asset.duration)}</span></div>;
}

export function MediaViewer({ asset, title, className = '', muted = false, videoRef }: { asset: Asset; title: string; className?: string; muted?: boolean; videoRef?: (video: HTMLVideoElement | null) => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [asset.url]);
  if (assetKind(asset) !== 'video') return <img className={className} src={asset.url} alt={title} />;
  return <div className={`media-viewer ${className}`}><video key={asset.url} ref={videoRef} src={asset.url} poster={asset.posterUrl} controls playsInline preload="metadata" muted={muted} aria-label={title} onError={() => setFailed(true)} />{failed && <div className="video-error"><Film size={23} /><p>この環境では再生できない形式です。</p><small>原本は保存されています。MP4（H.264）やWebMに変換すると再生しやすくなります。</small></div>}</div>;
}

export function Busy({ label = '読み込み中' }: { label?: string }) { return <span className="busy"><LoaderCircle size={17} className="spin" />{label}</span>; }
export function Tags({ values, limit = 3 }: { values: string[]; limit?: number }) { return <div className="tags">{values.slice(0, limit).map(tag => <span className="tag" key={tag}>{tag}</span>)}{values.length > limit && <span className="tag">+{values.length - limit}</span>}</div>; }
export function SourceLink({ url }: { url: string }) { return <a className="source-link" href={url} target="_blank" rel="noreferrer">出典を開く <ArrowUpRight size={14} /></a>; }

export function Confirm({ title, message, label, onConfirm, onClose, busy = false }: { title: string; message: string; label: string; onConfirm: () => void; onClose: () => void; busy?: boolean }) {
  return <Modal title={title} onClose={busy ? () => {} : onClose} className="confirm-dialog"><div className="modal-body"><p className="muted multiline">{message}</p></div><footer className="modal-footer"><button className="button" onClick={onClose} disabled={busy}>キャンセル</button><button className="button danger" onClick={onConfirm} disabled={busy}>{busy ? <Busy label="処理中" /> : label}</button></footer></Modal>;
}
