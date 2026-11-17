import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ArrowRight, BookOpen, Check, ChevronDown, Columns2, Folder, FolderPlus, HardDrive, ImagePlus, Inbox, LayoutGrid, MoreHorizontal, Plus, RotateCcw, Rows3, Search, Settings2, SlidersHorizontal, Sparkles, Star, Trash2, X, Film, Image as ImageIcon } from 'lucide-react';
import type { Entry, Insight, Library, Notice } from './types';
import { shortDate, statusLabels } from './types';
import { entryKind, fileKind, fileTooLarge } from './media';
import { api, errorMessage } from './api';
import { Busy, Confirm, EntryImage, IconButton, Modal, Tags } from './components/UI';
import { EntryEditor } from './components/EntryEditor';
import type { EditorConfig } from './components/EntryEditor';
import { Details } from './components/Details';
import { Compare } from './components/Compare';
import { InsightCards, InsightEditor } from './components/Insights';
import { Settings } from './components/Settings';

type Confirmation = { title: string; message: string; label: string; action: () => Promise<void> };

// 版ずれ: the kusumi fill sits a few px off the ink outline.
function FrameMark({ size = 30 }: { size?: number }) { return <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect className="mark-fill" x="7.5" y="7.5" width="30" height="30" rx="8" /><path d="M5 13V5H13M25 5H33V13M33 25V33H25M13 33H5V25" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /><circle cx="19" cy="19" r="2.8" fill="currentColor" /></svg>; }

export default function App() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [loadError, setLoadError] = useState('');
  const [nav, setNav] = useState('all');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('all');
  const [model, setModel] = useState('all');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('newest');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video'>('all');
  const [layout, setLayout] = useState(() => localStorage.getItem('frame-layout') === 'list' ? 'list' : 'grid');
  const [editor, setEditor] = useState<EditorConfig | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparison, setShowComparison] = useState(false);
  const [insightEditor, setInsightEditor] = useState<{ note?: Insight; source?: Entry } | null>(null);
  const [settings, setSettings] = useState(false);
  const [collectionEditor, setCollectionEditor] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const notice: Notice = useCallback((message, error = false) => {
    setToast({ text: message, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), error ? 6000 : 3400);
  }, []);
  const refresh = useCallback(async () => { const result = await api<Library>('/library'); setLibrary(result); setLoadError(''); }, []);
  useEffect(() => { refresh().catch(error => setLoadError(errorMessage(error))); }, [refresh]);
  useEffect(() => { localStorage.setItem('frame-layout', layout); }, [layout]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const modalOpen = Boolean(editor || insightEditor || settings || collectionEditor || confirmation || showComparison);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !modalOpen) { event.preventDefault(); searchInput.current?.focus(); searchInput.current?.select(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n' && !modalOpen) { event.preventDefault(); setEditor({ collectionId: nav.startsWith('collection:') ? nav.slice(11) : '', mediaType: mediaFilter === 'video' ? 'video' : 'image' }); }
      if (event.key === 'Escape' && !modalOpen) { setSelectedId(null); if (!selectedId) { setCompareMode(false); setCompareIds([]); } }
    };
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement;
      if (modalOpen() || ['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return;
      const files = Array.from(event.clipboardData?.files || []).filter(file => Boolean(fileKind(file)));
      if (files.length) { event.preventDefault(); setEditor({ files: files.slice(0, 16), collectionId: nav.startsWith('collection:') ? nav.slice(11) : '' }); }
    };
    const modalOpen = () => Boolean(editor || insightEditor || settings || collectionEditor || confirmation || showComparison);
    document.addEventListener('keydown', onKey); document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); };
  }, [editor, insightEditor, settings, collectionEditor, confirmation, showComparison, selectedId, nav, mediaFilter]);

  async function perform(action: () => Promise<unknown>, message?: string) {
    try { await action(); await refresh(); if (message) notice(message); }
    catch (error) { notice(errorMessage(error), true); }
  }
  function navigate(value: string) { setNav(value); setQuery(''); setTag('all'); setModel('all'); setStatus('all'); setMediaFilter('all'); setSelectedId(null); }
  function toggleCompare(id: string) {
    setCompareMode(true);
    setCompareIds(previous => {
      if (previous.includes(id)) return previous.filter(item => item !== id);
      if (previous.length >= 4) { notice('一度に比較できる作例は4件までです'); return previous; }
      return [...previous, id];
    });
  }
  const active = library?.entries.filter(entry => !entry.deletedAt) || [];
  const currentCollection = library?.collections.find(collection => nav === `collection:${collection.id}`);
  const selected = library?.entries.find(entry => entry.id === selectedId);
  const comparing = compareIds.map(id => library?.entries.find(entry => entry.id === id && !entry.deletedAt)).filter((entry): entry is Entry => Boolean(entry));
  const models = [...new Set(active.map(entry => entry.model).filter(Boolean))].sort();
  const scopedEntries = useMemo(() => (library?.entries || []).filter(entry => {
    if (nav === 'trash' ? !entry.deletedAt : entry.deletedAt) return false;
    if (nav === 'inbox' && entry.collectionId) return false;
    if (nav === 'favorites' && !entry.favorite) return false;
    if (nav.startsWith('collection:') && entry.collectionId !== nav.slice(11)) return false;
    return true;
  }), [library, nav]);
  const typedEntries = useMemo(() => scopedEntries.filter(entry => mediaFilter === 'all' || entryKind(entry) === mediaFilter), [scopedEntries, mediaFilter]);
  const entries = useMemo(() => {
    const term = query.toLocaleLowerCase().trim();
    return typedEntries.filter(entry => {
      if (tag !== 'all' && !entry.tags.includes(tag)) return false;
      if (model !== 'all' && entry.model !== model) return false;
      if (status !== 'all' && entry.status !== status) return false;
      if (term && ![entry.title, entry.prompt, entry.negativePrompt, entry.model, entry.observation, entry.conditions, entry.tags.join(' '), Object.values(entry.videoSettings).join(' ')].join(' ').toLocaleLowerCase().includes(term)) return false;
      return true;
    }).sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title, 'ja') : sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt));
  }, [typedEntries, query, tag, model, status, sort]);
  const notes = library?.notes.filter(note => `${note.title} ${note.content} ${note.model} ${note.tags.join(' ')}`.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())) || [];
  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    typedEntries.forEach(entry => entry.tags.forEach(value => counts.set(value, (counts.get(value) || 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [typedEntries]);
  const pageTitle = nav === 'notes' ? '知見ノート' : nav === 'inbox' ? '未整理の受け箱' : nav === 'favorites' ? 'お気に入り' : nav === 'trash' ? 'ゴミ箱' : currentCollection?.name || '作例ライブラリ';
  const pageDescription = nav === 'notes' ? '小さな気づきを、次の一枚のヒントに。' : nav === 'inbox' ? 'まずはここに。整理は、あとからゆっくり。' : nav === 'favorites' ? 'また使いたい、好きな表現を手元に。' : nav === 'trash' ? '必要な作例は、いつでも元に戻せます。' : currentCollection ? '同じテーマの作例と、試行錯誤をまとめて。' : 'ひらめきも、試行錯誤も。あなたの表現をここに。';
  const countFor = (filter: (entry: Entry) => boolean) => active.filter(filter).length;
  const modalOpen = Boolean(editor || insightEditor || settings || collectionEditor || confirmation || showComparison);
  function dropFiles(event: React.DragEvent) {
    event.preventDefault(); dragDepth.current = 0; setDragging(false);
    if (modalOpen) return;
    const all = Array.from(event.dataTransfer.files); const files = all.filter(file => fileKind(file));
    if (!files.length) { notice('画像・動画ファイルをドロップしてください', true); return; }
    if (files.length > 16 || files.some(fileTooLarge)) { notice('素材は16件まで、画像は32MB・動画は1GBまで追加できます', true); return; }
    setEditor({ files, collectionId: currentCollection?.id });
  }
  function deleteEntry(entry: Entry) {
    if (entry.deletedAt) setConfirmation({ title: '作例を完全に削除しますか？', message: '作例の記録と、知見からの関連付けを削除します。この操作は元に戻せません。原本の画像・動画はバックアップ保護のため保存先に残ります。', label: '完全に削除', action: async () => { await api(`/entries/${entry.id}?permanent=1`, { method: 'DELETE' }); setSelectedId(null); await refresh(); notice('作例を完全に削除しました'); } });
    else perform(async () => { await api(`/entries/${entry.id}`, { method: 'DELETE' }); setSelectedId(null); setCompareIds(ids => ids.filter(id => id !== entry.id)); }, '作例をゴミ箱に移動しました');
  }
  function removeSamples() { perform(async () => { await api('/samples/hide', { method: 'POST' }); setSelectedId(null); setCompareIds([]); }, 'サンプルを片付けました。自分の作例を追加してみましょう'); }

  return <div className={`app-shell ${window.frameDesktop ? 'desktop' : ''}`} onDragEnter={event => { if (event.dataTransfer.types.includes('Files') && !modalOpen) { event.preventDefault(); dragDepth.current++; setDragging(true); } }} onDragOver={event => { event.preventDefault(); }} onDragLeave={event => { event.preventDefault(); dragDepth.current--; if (dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }} onDrop={dropFiles}>
    {window.frameDesktop && <div className="window-drag-area" />}
    <aside className="sidebar"><button className="brand" onClick={() => navigate('all')} aria-label="Frame ホーム"><FrameMark size={33} /><span>Frame<span className="brand-dot">.</span></span></button>
      <div className="workspace-label"><span className="workspace-avatar">P</span><div>Personal workspace<small>あなただけの生成ノート</small></div></div>
      <div className="sidebar-section-label">ライブラリ</div><nav className="main-nav" aria-label="メインナビゲーション">
        <button className={nav === 'all' ? 'active' : ''} onClick={() => navigate('all')}><LayoutGrid size={18} /><span>すべての作例</span><em>{active.length}</em></button>
        <button className={nav === 'inbox' ? 'active' : ''} onClick={() => navigate('inbox')}><Inbox size={18} /><span>未整理の受け箱</span><em>{countFor(entry => !entry.collectionId)}</em></button>
        <button className={nav === 'favorites' ? 'active' : ''} onClick={() => navigate('favorites')}><Star size={18} /><span>お気に入り</span><em>{countFor(entry => entry.favorite)}</em></button>
        <button className={nav === 'notes' ? 'active' : ''} onClick={() => navigate('notes')}><BookOpen size={18} /><span>知見ノート</span><em>{library?.notes.length || 0}</em></button>
      </nav>
      <div className="sidebar-section-label collection-label"><span>コレクション</span><IconButton label="コレクションを追加" onClick={() => setCollectionEditor(true)}><Plus size={15} /></IconButton></div><nav className="collection-nav" aria-label="コレクション">{library?.collections.map(collection => <button key={collection.id} className={nav === `collection:${collection.id}` ? 'active' : ''} onClick={() => navigate(`collection:${collection.id}`)}><span className={`collection-dot ${collection.color}`} /><span>{collection.name}</span><em>{countFor(entry => entry.collectionId === collection.id)}</em></button>)}<button className="new-collection" onClick={() => setCollectionEditor(true)}><Plus size={15} /><span>コレクションを作成</span></button></nav>
      <div className="sidebar-bottom"><button className={`sidebar-utility ${nav === 'trash' ? 'active' : ''}`} onClick={() => navigate('trash')}><Trash2 size={16} /><span>ゴミ箱</span>{library && <em>{library.entries.filter(entry => entry.deletedAt).length || ''}</em>}</button><button className="sidebar-utility" onClick={() => setSettings(true)}><Settings2 size={16} /><span>設定とバックアップ</span></button><div className="local-indicator"><span className="local-dot" /><span>このMacに保存</span><HardDrive size={14} /></div><div className="sidebar-footnote">Your ideas, kept close.</div></div>
    </aside>
    <main className="main-content"><div className="topbar"><div className="breadcrumb">WORKSPACE<span>/</span><span>{nav === 'notes' ? 'INSIGHTS' : 'LIBRARY'}</span></div><div className="topbar-right"><span className="private-label"><span />PERSONAL</span><button className="keyboard-hint" title="検索：⌘ K / 新規作例：⌘ N" onClick={() => searchInput.current?.focus()}>⌘ K</button></div></div>
      <div className="page-content"><header className="page-header"><div><div className="eyebrow">{nav === 'notes' ? 'COLLECT WHAT YOU LEARN' : 'A LITTLE SPACE FOR YOUR BIG IDEAS'}</div><div className="page-title-row"><h1>{pageTitle}</h1><span className="title-count">{nav === 'notes' ? notes.length : entries.length}</span>{currentCollection && <IconButton label="このコレクションを削除" onClick={() => setConfirmation({ title: 'コレクションを削除しますか？', message: `「${currentCollection.name}」を削除します。中の作例は未整理の受け箱に移動します。`, label: 'コレクションを削除', action: async () => { await api(`/collections/${currentCollection.id}`, { method: 'DELETE' }); navigate('inbox'); await refresh(); notice('コレクションを削除しました'); } })}><MoreHorizontal size={20} /></IconButton>}</div><p>{pageDescription}</p></div><div className="header-actions">{nav !== 'notes' && nav !== 'trash' && <button className={`button compare-button ${compareMode ? 'selected' : ''}`} onClick={() => { setCompareMode(!compareMode); if (compareMode) setCompareIds([]); }}><Columns2 size={16} />{compareMode ? '選択を終了' : '作例を比較'}</button>}<button className="button primary" onClick={() => nav === 'notes' ? setInsightEditor({}) : setEditor({ collectionId: currentCollection?.id, mediaType: mediaFilter === 'video' ? 'video' : 'image' })}><Plus size={18} />{nav === 'notes' ? '知見を記録' : '作例を追加'}</button></div></header>
      {!library ? <div className="loading-state">{loadError ? <><h2>ライブラリに接続できません</h2><p>{loadError}</p><button className="button" onClick={() => refresh().catch(error => setLoadError(errorMessage(error)))}>再読み込み</button></> : <Busy label="ライブラリを開いています" />}</div> : <>
        <div className="library-controls"><div className="search-field"><Search size={17} strokeWidth={1.7} /><input ref={searchInput} aria-label={nav === 'notes' ? '知見を検索' : '作例を検索'} placeholder={nav === 'notes' ? '知見・メモ・モデルを検索…' : 'プロンプト、タグ、モデルで検索…'} value={query} onChange={event => setQuery(event.target.value)} />{query ? <button aria-label="検索をクリア" onClick={() => setQuery('')}><X size={14} /></button> : <kbd>⌘ K</kbd>}</div>
          {nav !== 'notes' && <div className="filter-actions"><div className="select-wrap model-select"><SlidersHorizontal size={14} /><select aria-label="モデルで絞り込み" value={model} onChange={event => setModel(event.target.value)}><option value="all">すべてのモデル</option>{models.map(value => <option key={value} value={value}>{value}</option>)}</select><ChevronDown size={13} /></div><div className="select-wrap status-select"><select aria-label="評価で絞り込み" value={status} onChange={event => setStatus(event.target.value)}><option value="all">すべての評価</option><option value="unreviewed">未評価</option><option value="keep">採用</option><option value="retry">要改善</option></select><ChevronDown size={13} /></div><div className="layout-toggle" aria-label="表示形式"><button className={layout === 'grid' ? 'active' : ''} aria-label="グリッド表示" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><LayoutGrid size={16} /></button><button className={layout === 'list' ? 'active' : ''} aria-label="リスト表示" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><Rows3 size={17} /></button></div></div>}
        </div>
        {nav !== 'notes' && <div className="media-filter-row"><div className="media-filter-tabs" role="group" aria-label="作例の種類で絞り込み">{([['all', 'すべて', null], ['image', '画像', ImageIcon], ['video', '動画', Film]] as const).map(([value, label, Icon]) => <button key={value} aria-label={value === 'all' ? 'すべての種類' : `${label}の作例`} aria-pressed={mediaFilter === value} className={mediaFilter === value ? 'active' : ''} onClick={() => { setMediaFilter(value); setTag('all'); }}>{Icon && <Icon size={14} />}{label}<span>{value === 'all' ? scopedEntries.length : scopedEntries.filter(entry => entryKind(entry) === value).length}</span></button>)}</div><span className="media-filter-caption">画像も、動画も。同じライブラリに。</span></div>}
        {nav !== 'notes' && <div className="tags-toolbar"><div className="tag-filters"><button className={tag === 'all' ? 'active' : ''} onClick={() => setTag('all')}>すべて<span>{typedEntries.length}</span></button>{availableTags.slice(0, 5).map(([name]) => <button key={name} className={tag === name ? 'active' : ''} onClick={() => setTag(tag === name ? 'all' : name)}>{name}</button>)}{availableTags.length > 5 && <div className="extra-tags"><select aria-label="その他のタグ" value={availableTags.slice(5).some(([name]) => name === tag) ? tag : ''} onChange={event => { if (event.target.value) setTag(event.target.value); }}><option value="">その他のタグ</option>{availableTags.slice(5).map(([name]) => <option key={name} value={name}>{name}</option>)}</select><ChevronDown size={12} /></div>}</div><div className="select-wrap sort-select"><ArrowDownUp size={13} /><select aria-label="並び順" value={sort} onChange={event => setSort(event.target.value)}><option value="newest">作成日の新しい順</option><option value="oldest">作成日の古い順</option><option value="title">タイトル順</option></select><ChevronDown size={12} /></div></div>}
        {nav === 'all' && !query && tag === 'all' && model === 'all' && status === 'all' && active.some(entry => entry.sourceKind === 'sample') && <div className="welcome-banner"><span className="welcome-icon"><Sparkles size={17} /></span><span><strong>あなたの生成ノートへ、ようこそ。</strong><span>表示用サンプルで、保存・比較・知見の流れを試せます。</span></span><button onClick={removeSamples}>使い始める <ArrowRight size={14} /></button></div>}
        {compareMode && nav !== 'notes' && nav !== 'trash' && <div className="selection-hint"><Columns2 size={15} />比較したい作例を2〜4件選んでください。<button onClick={() => { setCompareMode(false); setCompareIds([]); }}>キャンセル</button></div>}
        {nav === 'notes' ? <InsightCards notes={notes} library={library} onEdit={note => setInsightEditor({ note })} onNew={() => setInsightEditor({})} onSelect={setSelectedId} /> : entries.length ? <div className={`entry-gallery ${layout === 'list' ? 'list-layout' : ''}`}>
          {entries.map(entry => <article className={`entry-card ${compareMode && compareIds.includes(entry.id) ? 'is-selected' : ''}`} key={entry.id}>
            <button className="card-open" onClick={() => compareMode && nav !== 'trash' ? toggleCompare(entry.id) : setSelectedId(entry.id)} aria-label={compareMode ? `${entry.title}を比較に${compareIds.includes(entry.id) ? '選択解除' : '選択'}` : `${entry.title}の詳細を開く`}>
              <div className="card-image"><EntryImage entry={entry} />{entryKind(entry) === 'video' && <span className="video-image-badge"><Film size={11} />動画</span>}{entry.sourceKind === 'sample' && <span className="sample-image-badge">SAMPLE</span>}{entry.images.length > 1 && <span className={`image-count ${entryKind(entry) === 'video' ? 'video-count' : ''}`}>{entry.images.length}{entryKind(entry) === 'video' ? '件' : '枚'}</span>}{compareMode && nav !== 'trash' && <span className={`card-checkbox ${compareIds.includes(entry.id) ? 'checked' : ''}`}>{compareIds.includes(entry.id) && <Check size={14} />}</span>}</div>
              <div className="card-info"><div className="card-model"><span>{entry.sourceKind === 'sample' ? '表示用サンプル' : entry.model || 'モデル未設定'}</span><span className={`status-dot ${entry.status}`} title={statusLabels[entry.status]} /></div><h2>{entry.title}</h2>{layout === 'list' && <p className="card-prompt-preview">{entry.prompt || 'プロンプトなし'}</p>}<div className="card-bottom"><Tags values={entry.tags} limit={2} /><time>{shortDate(entry.createdAt)}</time></div></div>
            </button>
            {!compareMode && !entry.deletedAt && <button className={`card-favorite ${entry.favorite ? 'active' : ''}`} aria-label={entry.favorite ? `${entry.title}のお気に入りを解除` : `${entry.title}をお気に入りに追加`} onClick={() => perform(() => api(`/entries/${entry.id}/favorite`, { method: 'PATCH', body: JSON.stringify({ favorite: !entry.favorite }) }))}><Star size={15} fill={entry.favorite ? 'currentColor' : 'none'} /></button>}
          </article>)}
        </div> : <div className="empty-state"><div className="empty-icon">{nav === 'trash' ? <Trash2 size={32} strokeWidth={1.3} /> : query || tag !== 'all' || model !== 'all' || status !== 'all' ? <Search size={32} strokeWidth={1.3} /> : <ImagePlus size={32} strokeWidth={1.3} />}</div><h2>{query || tag !== 'all' || model !== 'all' || status !== 'all' ? '条件に合う作例がありません' : nav === 'trash' ? 'ゴミ箱は空です' : nav === 'favorites' ? '好きな一枚を、お気に入りに。' : '最初の作例を、ここから。'}</h2><p>{query || tag !== 'all' || model !== 'all' || status !== 'all' ? 'キーワードや絞り込み条件を変えてみてください。' : nav === 'trash' ? '削除した作例はここに保管されます。' : nav === 'favorites' ? '作例の星マークを押すと、ここに集まります。' : '画像・動画をドロップするか、プロンプトを貼って保存しましょう。'}</p>{query || tag !== 'all' || model !== 'all' || status !== 'all' ? <button className="button" onClick={() => { setQuery(''); setTag('all'); setModel('all'); setStatus('all'); }}>条件をクリア</button> : !['trash', 'favorites'].includes(nav) && <button className="button primary" onClick={() => setEditor({ collectionId: currentCollection?.id, mediaType: mediaFilter === 'video' ? 'video' : 'image' })}><Plus size={17} />作例を追加</button>}</div>}
        <footer className="library-footer"><span>{nav === 'notes' ? `${notes.length}件の知見` : `${entries.length}件の作例`}</span><span>{nav === 'notes' ? '小さな発見を、積み重ねる。' : '画像・動画をドロップ / ⌘ V で貼り付け / ⌘ N で新規作例'}</span></footer>
      </>}
      </div>
    </main>
    {compareMode && comparing.length > 0 && !showComparison && <div className="compare-tray"><div className="tray-thumbnails">{comparing.map(entry => <div key={entry.id}><EntryImage entry={entry} /><button aria-label={`${entry.title}を比較から外す`} onClick={() => setCompareIds(ids => ids.filter(id => id !== entry.id))}><X size={11} /></button></div>)}</div><span><strong>{comparing.length}件</strong>を選択中<small>最大4件まで比較できます</small></span><button className="button primary" disabled={comparing.length < 2} onClick={() => { setSelectedId(null); setShowComparison(true); }}><Columns2 size={16} />比較する</button><IconButton label="比較選択を終了" onClick={() => { setCompareMode(false); setCompareIds([]); }}><X size={18} /></IconButton></div>}
    {selected && library && <Details key={`detail-${selected.id}`} entry={selected} library={library} onClose={() => setSelectedId(null)} onEdit={() => setEditor({ entry: selected })} onDuplicate={() => setEditor({ parent: selected })} onFavorite={() => perform(() => api(`/entries/${selected.id}/favorite`, { method: 'PATCH', body: JSON.stringify({ favorite: !selected.favorite }) }))} onDelete={() => deleteEntry(selected)} onRestore={() => perform(async () => { await api(`/entries/${selected.id}/restore`, { method: 'POST' }); setSelectedId(null); }, '作例を復元しました')} onCompare={() => { toggleCompare(selected.id); setSelectedId(null); }} onInsight={() => setInsightEditor({ source: selected })} onSelect={setSelectedId} notice={notice} />}
    {editor && library && <EntryEditor key={`editor-${editor.entry?.id || editor.parent?.id || 'new'}`} config={editor} library={library} onClose={() => setEditor(null)} onSaved={entry => { setEditor(null); refresh().catch(error => notice(errorMessage(error), true)); setSelectedId(entry.id); }} notice={notice} />}
    {showComparison && comparing.length >= 2 && <Compare entries={comparing} onClose={() => setShowComparison(false)} notice={notice} />}
    {insightEditor && library && <InsightEditor key={`insight-${insightEditor.note?.id || 'new'}`} {...insightEditor} library={library} onClose={() => setInsightEditor(null)} onSaved={() => { setInsightEditor(null); refresh().catch(error => notice(errorMessage(error), true)); }} notice={notice} onDelete={insightEditor.note ? () => setConfirmation({ title: '知見を削除しますか？', message: 'この知見メモを削除します。関連する作例はそのまま残ります。', label: '知見を削除', action: async () => { await api(`/notes/${insightEditor.note!.id}`, { method: 'DELETE' }); setInsightEditor(null); await refresh(); notice('知見を削除しました'); } }) : undefined} />}
    {settings && library && <Settings library={library} onClose={() => setSettings(false)} refresh={refresh} notice={notice} onHideSamples={removeSamples} />}
    {collectionEditor && <CollectionEditor onClose={() => setCollectionEditor(false)} onSaved={async id => { setCollectionEditor(false); await refresh(); navigate(`collection:${id}`); notice('コレクションを作成しました'); }} />}
    {confirmation && <Confirm {...confirmation} busy={confirmBusy} onClose={() => setConfirmation(null)} onConfirm={async () => { setConfirmBusy(true); try { await confirmation.action(); setConfirmation(null); } catch (error) { notice(errorMessage(error), true); } finally { setConfirmBusy(false); } }} />}
    {dragging && <div className="global-drop-overlay"><div><ImagePlus size={47} strokeWidth={1.1} /><h2>作例を、ここに。</h2><p>画像・動画をドロップして、新しい記録を作成</p></div></div>}
    {toast && <div className={`toast ${toast.error ? 'error' : ''}`} role={toast.error ? 'alert' : 'status'}>{toast.error ? <X size={16} /> : <Check size={16} />}<span>{toast.text}</span><button aria-label="通知を閉じる" onClick={() => setToast(null)}><X size={14} /></button></div>}
  </div>;
}

function CollectionEditor({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <Modal title="コレクションを作成" eyebrow="MAKE ROOM FOR AN IDEA" onClose={busy ? () => {} : onClose} className="collection-editor-dialog"><form onSubmit={async event => { event.preventDefault(); setBusy(true); setError(''); try { const result = await api<{ id: string }>('/collections', { method: 'POST', body: JSON.stringify({ name }) }); await onSaved(result.id); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); } }}><div className="modal-body"><div className="collection-editor-icon"><FolderPlus size={28} strokeWidth={1.4} /></div><label className="field">コレクション名<input aria-label="コレクション名" required autoFocus maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="例：次に試したい表現" /></label><p className="field-help">テーマや用途ごとに、作例をまとめておけます。</p>{error && <p className="form-error" role="alert">{error}</p>}</div><footer className="modal-footer"><button type="button" className="button" onClick={onClose} disabled={busy}>キャンセル</button><button className="button primary" type="submit" disabled={busy}>{busy ? <Busy label="作成中" /> : 'コレクションを作成'}</button></footer></form></Modal>;
}
