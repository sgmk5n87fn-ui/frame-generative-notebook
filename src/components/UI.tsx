import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { X, Image as ImageIcon, LoaderCircle, ArrowUpRight } from 'lucide-react';
import type { Entry } from '../types';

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
        const elements = Array.from(node.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')).filter(element => element.getClientRects().length);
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
  return asset ? <img className={className} src={asset.url} alt={entry.title} loading="lazy" /> : <div className={`image-placeholder ${className}`}><ImageIcon size={28} strokeWidth={1.3} /><span>プロンプトのアイデア</span></div>;
}

export function Busy({ label = '読み込み中' }: { label?: string }) { return <span className="busy"><LoaderCircle size={17} className="spin" />{label}</span>; }
export function Tags({ values, limit = 3 }: { values: string[]; limit?: number }) { return <div className="tags">{values.slice(0, limit).map(tag => <span className="tag" key={tag}>{tag}</span>)}{values.length > limit && <span className="tag">+{values.length - limit}</span>}</div>; }
export function SourceLink({ url }: { url: string }) { return <a className="source-link" href={url} target="_blank" rel="noreferrer">出典を開く <ArrowUpRight size={14} /></a>; }

export function Confirm({ title, message, label, onConfirm, onClose, busy = false }: { title: string; message: string; label: string; onConfirm: () => void; onClose: () => void; busy?: boolean }) {
  return <Modal title={title} onClose={busy ? () => {} : onClose} className="confirm-dialog"><div className="modal-body"><p className="muted multiline">{message}</p></div><footer className="modal-footer"><button className="button" onClick={onClose} disabled={busy}>キャンセル</button><button className="button danger" onClick={onConfirm} disabled={busy}>{busy ? <Busy label="処理中" /> : label}</button></footer></Modal>;
}
