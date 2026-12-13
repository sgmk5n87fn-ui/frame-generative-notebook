import { useState } from 'react';
import { ArrowUpRight, BookOpen, Check, CheckCheck, FlaskConical, Plus, Search, Trash2, X } from 'lucide-react';
import type { Entry, Insight, Library, Notice } from '../types';
import { shortDate } from '../types';
import { api, errorMessage } from '../api';
import { Busy, EntryImage, IconButton, Modal, Tags } from './UI';

export function InsightCards({ notes, library, onEdit, onNew, onSelect }: { notes: Insight[]; library: Library; onEdit: (note: Insight) => void; onNew: () => void; onSelect: (id: string) => void }) {
  if (!notes.length) return <div className="empty-state"><div className="empty-icon"><BookOpen size={32} strokeWidth={1.3} /></div><h2>気づきを、次の作例に。</h2><p>作例を見て分かったことを、根拠と一緒に残しましょう。</p><button className="button primary" onClick={onNew}><Plus size={17} />知見を記録</button></div>;
  return <div className="insight-grid">{notes.map(note => {
    const related = note.relatedIds.map(id => library.entries.find(entry => entry.id === id && !entry.deletedAt)).filter((entry): entry is Entry => Boolean(entry));
    return <article className="insight-card" key={note.id}><button className="insight-card-main" onClick={() => onEdit(note)}><div className="insight-card-top"><span className={`insight-status ${note.status}`}>{note.status === 'verified' ? <CheckCheck size={14} /> : <FlaskConical size={14} />}{note.status === 'verified' ? '確認済み' : '仮説・検証中'}</span><ArrowUpRight size={17} /></div><h2>{note.title}</h2><p>{note.content}</p><Tags values={note.tags} /></button><div className="insight-card-bottom"><div className="related-thumbnails">{related.slice(0, 4).map(entry => <button key={entry.id} aria-label={entry.title} title={entry.title} onClick={() => onSelect(entry.id)}><EntryImage entry={entry} /></button>)}<span>{related.length ? `${related.length}件の関連作例` : '関連作例なし'}</span></div><time>{shortDate(note.updatedAt)}</time></div></article>;
  })}<button className="add-insight-card" onClick={onNew}><Plus size={25} strokeWidth={1.4} /><span>新しい知見を記録</span></button></div>;
}

export function InsightEditor({ note, source, sources, library, onClose, onSaved, notice, onDelete }: { note?: Insight; source?: Entry; sources?: Entry[]; library: Library; onClose: () => void; onSaved: () => void; notice: Notice; onDelete?: () => void }) {
  const [title, setTitle] = useState(note?.title || (source ? `${source.title}での気づき` : ''));
  const [content, setContent] = useState(note?.content || source?.observation || '');
  const [status, setStatus] = useState<'hypothesis' | 'verified'>(note?.status || 'hypothesis');
  const [model, setModel] = useState(note?.model || (source?.sourceKind !== 'sample' ? source?.model : '') || '');
  const [tags, setTags] = useState(note?.tags.join(', ') || source?.tags.join(', ') || '');
  const [relatedIds, setRelated] = useState<string[]>(note?.relatedIds || sources?.map(entry => entry.id) || (source ? [source.id] : []));
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!busy && (!dirty || window.confirm('入力中の知見を破棄して閉じますか？'))) onClose(); };
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api(note ? `/notes/${note.id}` : '/notes', { method: note ? 'PATCH' : 'POST', body: JSON.stringify({ title, content, status, model, tags: [...new Set(tags.split(/[,、]/).map(tag => tag.trim()).filter(Boolean))], relatedIds }) });
      notice(note ? '知見を更新しました' : '知見を保存しました'); onSaved();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  const related = library.entries.filter(entry => !entry.deletedAt && `${entry.title} ${entry.model} ${entry.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(relatedIds.includes(b.id)) - Number(relatedIds.includes(a.id)));
  return <Modal title={note ? '知見を編集' : '新しい知見を記録'} eyebrow="SMALL DISCOVERIES, BETTER CREATIONS" onClose={close} className="insight-editor-dialog"><form onSubmit={save} onChange={() => setDirty(true)}><div className="modal-body form-stack">
    <label className="field">タイトル<input aria-label="タイトル" required autoFocus value={title} maxLength={200} onChange={event => setTitle(event.target.value)} placeholder="何が分かりましたか？" /></label>
    <div className="insight-status-picker"><button type="button" className={status === 'hypothesis' ? 'selected' : ''} onClick={() => { setStatus('hypothesis'); setDirty(true); }}><FlaskConical size={17} /><span>仮説・検証中<small>これから確かめたい気づき</small></span></button><button type="button" className={status === 'verified' ? 'selected' : ''} onClick={() => { setStatus('verified'); setDirty(true); }}><CheckCheck size={17} /><span>確認済み<small>作例で確かめたこと</small></span></button></div>
    <label className="field">観察・考察<textarea aria-label="観察・考察" rows={7} value={content} onChange={event => setContent(event.target.value)} placeholder={'どんな条件で、何が起きたか。\n有効だった指示、苦手な条件、次に試すことなど。'} /></label>
    <div className="field-row"><label className="field">対象モデル<input aria-label="対象モデル" value={model} maxLength={200} onChange={event => setModel(event.target.value)} placeholder="特定のモデルに関する場合" /></label><label className="field">タグ<input aria-label="タグ" value={tags} onChange={event => setTags(event.target.value)} placeholder="カンマ区切りで入力" /></label></div>
    <section className="related-picker"><div className="field-heading"><label>根拠となる作例</label><span>{relatedIds.length}件を選択中</span></div><div className="mini-search"><Search size={15} /><input aria-label="関連作例を検索" value={search} onChange={event => setSearch(event.target.value)} placeholder="作例を検索" /></div><div className="related-picker-list">{related.map(entry => <button className={relatedIds.includes(entry.id) ? 'selected' : ''} key={entry.id} type="button" onClick={() => { setRelated(relatedIds.includes(entry.id) ? relatedIds.filter(id => id !== entry.id) : [...relatedIds, entry.id]); setDirty(true); }}><EntryImage entry={entry} /><span>{entry.title}<small>{entry.model || 'モデル未設定'}</small></span><span className="checkbox-mark">{relatedIds.includes(entry.id) && <Check size={13} />}</span></button>)}{!related.length && <p className="muted">該当する作例がありません。</p>}</div></section>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div><footer className="modal-footer">{note && onDelete && <IconButton label="知見を削除" onClick={onDelete}><Trash2 size={17} /></IconButton>}<span className="footer-hint" /><button type="button" className="button" onClick={close} disabled={busy}>キャンセル</button><button type="submit" className="button primary" disabled={busy}>{busy ? <Busy label="保存中" /> : <><Check size={16} />知見を保存</>}</button></footer></form></Modal>;
}
