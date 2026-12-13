import { Gallery } from './components/Gallery';
import { readLibrary, indexEntries } from './library';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ArrowRight, BookOpen, Check, ChevronDown, Columns2, FolderPlus, HardDrive, ImagePlus, Inbox, LayoutGrid, MoreHorizontal, Plus, Rows3, Search, Settings2, SlidersHorizontal, Sparkles, Star, Trash2, UserRound, Users, X, Film, Image as ImageIcon } from 'lucide-react';
import type { Character, Entry, Insight, Library, Notice } from './types';
import { shortDate, statusLabels } from './types';
import { entryKind, fileKind, fileTooLarge } from './media';
import { api, errorMessage } from './api';
import { Busy, Confirm, EntryImage, IconButton, Modal, Tags } from './components/UI';
import { EntryEditor } from './components/EntryEditor';
import type { EditorConfig } from './components/EntryEditor';
import { Details } from './components/Details';
import { Compare } from './components/Compare';
import { InsightCards, InsightEditor } from './components/Insights';
import { CharacterCards, CharacterDetails, CharacterEditor } from './components/Characters';
import type { CharacterEditorConfig } from './components/Characters';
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
  const [characterFilter, setCharacterFilter] = useState('all');
  const [characterFavoriteOnly, setCharacterFavoriteOnly] = useState(false);
  const [characterSort, setCharacterSort] = useState<'updated' | 'newest' | 'name'>('updated');
  const [sort, setSort] = useState('newest');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video'>('all');
  const [layout, setLayout] = useState(() => localStorage.getItem('frame-layout') === 'list' ? 'list' : 'grid');
  const [editor, setEditor] = useState<EditorConfig | null>(null);
  const [characterEditor, setCharacterEditor] = useState<CharacterEditorConfig | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [characterVersion, setCharacterVersion] = useState<number>();
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparison, setShowComparison] = useState(false);
  const [insightEditor, setInsightEditor] = useState<{ note?: Insight; source?: Entry; sources?: Entry[] } | null>(null);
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
  const snapshot = useRef<Library | null>(null);
  const pending = useRef(Promise.resolve());
  const refresh = useCallback(() => {
    pending.current = pending.current.catch(() => {}).then(async () => {
      const result = await readLibrary(snapshot.current);
      snapshot.current = result;
      setLibrary(result);
      setLoadError('');
    });
    return pending.current;
  }, []);
  useEffect(() => { refresh().catch(error => setLoadError(errorMessage(error))); }, [refresh]);
  useEffect(() => { localStorage.setItem('frame-layout', layout); }, [layout]);
  useEffect(() => {
    const modalOpen = () => Boolean(editor || characterEditor || insightEditor || settings || collectionEditor || confirmation || showComparison);
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !modalOpen()) { event.preventDefault(); searchInput.current?.focus(); searchInput.current?.select(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n' && !modalOpen()) {
        event.preventDefault();
        if (nav === 'characters') setCharacterEditor({});
        else setEditor({ collectionId: nav.startsWith('collection:') ? nav.slice(11) : '', mediaType: mediaFilter === 'video' ? 'video' : 'image' });
      }
      if (event.key === 'Escape' && !modalOpen()) {
        if (selectedId || selectedCharacterId) { setSelectedId(null); setSelectedCharacterId(null); }
        else { setCompareMode(false); setCompareIds([]); }
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement;
      if (modalOpen() || ['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return;
      const files = Array.from(event.clipboardData?.files || []).filter(file => Boolean(fileKind(file)));
      if (files.length) {
        event.preventDefault();
        if (nav === 'characters') setCharacterEditor({ files: files.slice(0, 16) });
        else setEditor({ files: files.slice(0, 16), collectionId: nav.startsWith('collection:') ? nav.slice(11) : '' });
      }
    };
    document.addEventListener('keydown', onKey); document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); };
  }, [editor, characterEditor, insightEditor, settings, collectionEditor, confirmation, showComparison, selectedId, selectedCharacterId, nav, mediaFilter]);

  async function perform(action: () => Promise<unknown>, message?: string) {
    try { await action(); await refresh(); if (message) notice(message); }
    catch (error) { notice(errorMessage(error), true); }
  }
  function openEntryDetail(id: string) { setSelectedCharacterId(null); setSelectedId(id); }
  function openCharacterDetail(id: string, version?: number) { setCharacterVersion(version); setSelectedId(null); setSelectedCharacterId(id); }
  function navigate(value: string, nextCharacterFilter = 'all') {
    setNav(value); setQuery(''); setTag('all'); setModel('all'); setStatus('all');
    setCharacterFilter(nextCharacterFilter); setCharacterFavoriteOnly(false); setMediaFilter('all');
    setSelectedId(null); setSelectedCharacterId(null);
  }
  function toggleCompare(id: string) {
    setCompareMode(true);
    setCompareIds(previous => {
      if (previous.includes(id)) return previous.filter(item => item !== id);
      if (previous.length >= 4) { notice('一度に比較できる作例は4件までです'); return previous; }
      return [...previous, id];
    });
  }
  const active = useMemo(() => library?.entries.filter(entry => !entry.deletedAt) || [], [library?.entries]);
  const collectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { collectionId } of active) counts.set(collectionId, (counts.get(collectionId) ?? 0) + 1);
    return counts;
  }, [active]);
  const allCharacters = library?.characters || [];
  const characterMap = useMemo(() => new Map(allCharacters.map(character => [character.id, character])), [allCharacters]);
  const currentCollection = library?.collections.find(collection => nav === `collection:${collection.id}`);
  const selected = library?.entries.find(entry => entry.id === selectedId);
  const selectedCharacter = allCharacters.find(character => character.id === selectedCharacterId);
  const comparing = compareIds.map(id => library?.entries.find(entry => entry.id === id && !entry.deletedAt)).filter((entry): entry is Entry => Boolean(entry));
  const models = useMemo(() => [...new Set(active.map(entry => entry.model).filter(Boolean))].sort(), [active]);
  const isEntryView = nav !== 'notes' && nav !== 'characters';
  const scopedEntries = useMemo(() => (library?.entries || []).filter(entry => {
    if (nav === 'trash' ? !entry.deletedAt : entry.deletedAt) return false;
    if (nav === 'inbox' && entry.collectionId) return false;
    if (nav === 'favorites' && !entry.favorite) return false;
    if (nav.startsWith('collection:') && entry.collectionId !== nav.slice(11)) return false;
    return true;
  }), [library, nav]);
  const typedEntries = useMemo(() => scopedEntries.filter(entry => mediaFilter === 'all' || entryKind(entry) === mediaFilter), [scopedEntries, mediaFilter]);
  const index = useMemo(() => indexEntries(library?.entries ?? [], characterMap), [library?.entries, characterMap]);
  const entries = useMemo(() => {
    const term = query.toLocaleLowerCase().trim();
    return typedEntries.filter(entry => {
      if (tag !== 'all' && !entry.tags.includes(tag)) return false;
      if (model !== 'all' && entry.model !== model) return false;
      if (status !== 'all' && entry.status !== status) return false;
      if (characterFilter !== 'all' && !(entry.characterIds || []).includes(characterFilter)) return false;
      if (term && !index.get(entry.id)?.includes(term)) return false;
      return true;
    }).sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title, 'ja') : sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt));
  }, [typedEntries, query, tag, model, status, characterFilter, index, sort]);
  const characters = useMemo(() => {
    const term = query.toLocaleLowerCase().trim();
    return allCharacters.filter(character => {
      if (characterFavoriteOnly && !character.favorite) return false;
      if (tag !== 'all' && !character.tags.includes(tag)) return false;
      if (term && ![character.name, character.summary, character.prompt, character.negativePrompt, character.model, character.conditions, character.profile, character.tags.join(' ')].join(' ').toLocaleLowerCase().includes(term)) return false;
      return true;
    }).sort((a, b) => characterSort === 'name' ? a.name.localeCompare(b.name, 'ja') : characterSort === 'newest' ? b.createdAt.localeCompare(a.createdAt) : b.updatedAt.localeCompare(a.updatedAt));
  }, [allCharacters, characterFavoriteOnly, tag, query, characterSort]);
  const notes = library?.notes.filter(note => `${note.title} ${note.content} ${note.model} ${note.tags.join(' ')}`.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())) || [];
  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    typedEntries.forEach(entry => entry.tags.forEach(value => counts.set(value, (counts.get(value) || 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [typedEntries]);
  const availableCharacterTags = useMemo(() => {
    const counts = new Map<string, number>();
    allCharacters.forEach(character => character.tags.forEach(value => counts.set(value, (counts.get(value) || 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [allCharacters]);
  const pageTitle = nav === 'notes' ? '知見ノート' : nav === 'characters' ? '人物・キャラ' : nav === 'inbox' ? '未整理の受け箱' : nav === 'favorites' ? 'お気に入り' : nav === 'trash' ? 'ゴミ箱' : currentCollection?.name || '作例ライブラリ';
  const pageDescription = nav === 'notes' ? '小さな気づきを、次の一枚のヒントに。' : nav === 'characters' ? '固定したい人物やキャラクターの参照画像・プロンプト・設定をまとめて。' : nav === 'inbox' ? 'まずはここに。整理は、あとからゆっくり。' : nav === 'favorites' ? 'また使いたい、好きな表現を手元に。' : nav === 'trash' ? '必要な作例は、いつでも元に戻せます。' : currentCollection ? '同じテーマの作例と、試行錯誤をまとめて。' : 'ひらめきも、試行錯誤も。あなたの表現をここに。';
  const countFor = (filter: (entry: Entry) => boolean) => active.filter(filter).length;
  const modalOpen = Boolean(editor || characterEditor || insightEditor || settings || collectionEditor || confirmation || showComparison);
  const hasEntryFilters = Boolean(query || tag !== 'all' || model !== 'all' || status !== 'all' || characterFilter !== 'all');
  const hasCharacterFilters = Boolean(query || tag !== 'all' || characterFavoriteOnly);
  function dropFiles(event: React.DragEvent) {
    event.preventDefault(); dragDepth.current = 0; setDragging(false);
    if (modalOpen) return;
    const all = Array.from(event.dataTransfer.files); const files = all.filter(file => fileKind(file));
    if (!files.length) { notice('画像・動画ファイルをドロップしてください', true); return; }
    if (files.length > 16 || files.some(fileTooLarge)) { notice('素材は16件まで、画像は32MB・動画は1GBまで追加できます', true); return; }
    if (nav === 'characters') setCharacterEditor({ files });
    else setEditor({ files, collectionId: currentCollection?.id });
  }
  function deleteEntry(entry: Entry) {
    if (entry.deletedAt) setConfirmation({ title: '作例を完全に削除しますか？', message: '作例の記録と、知見からの関連付けを削除します。この操作は元に戻せません。原本の画像・動画はバックアップ保護のため保存先に残ります。', label: '完全に削除', action: async () => { await api(`/entries/${entry.id}?permanent=1`, { method: 'DELETE' }); setSelectedId(null); await refresh(); notice('作例を完全に削除しました'); } });
    else perform(async () => { await api(`/entries/${entry.id}`, { method: 'DELETE' }); setSelectedId(null); setCompareIds(ids => ids.filter(id => id !== entry.id)); }, '作例をゴミ箱に移動しました');
  }
  function deleteCharacter(character: Character) {
    const linkedCount = active.filter(entry => entry.characterIds?.includes(character.id)).length;
    const linkedNote = linkedCount > 0 ? `紐づいている${linkedCount}件の作例と、` : '';
    setConfirmation({
      title: `「${character.name}」を削除しますか？`,
      message: `人物・キャラの記録を削除します。${linkedNote}原本の画像・動画ファイルはそのまま残ります。`,
      label: '人物・キャラを削除',
      action: async () => {
        await api(`/characters/${character.id}`, { method: 'DELETE' });
        setSelectedCharacterId(current => current === character.id ? null : current);
        setCharacterEditor(current => current?.character?.id === character.id ? null : current);
        setCharacterFilter(current => current === character.id ? 'all' : current);
        await refresh();
        notice('人物・キャラを削除しました');
      },
    });
  }
  function removeSamples() { perform(async () => { await api('/samples/hide', { method: 'POST' }); setSelectedId(null); setCompareIds([]); }, 'サンプルを片付けました。自分の作例を追加してみましょう'); }

  return <div className={`app-shell ${window.frameDesktop ? 'desktop' : ''}`} onDragEnter={event => { if (event.dataTransfer.types.includes('Files') && !modalOpen) { event.preventDefault(); dragDepth.current++; setDragging(true); } }} onDragOver={event => { event.preventDefault(); }} onDragLeave={event => { event.preventDefault(); dragDepth.current--; if (dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }} onDrop={dropFiles}>
    {window.frameDesktop && <div className="window-drag-area" />}
    <aside className="sidebar"><button className="brand" onClick={() => navigate('all')} aria-label="Frame ホーム"><FrameMark size={33} /><span>Frame<span className="brand-dot">.</span></span></button>
      <div className="workspace-label"><span className="workspace-avatar">P</span><div>Personal workspace<small>あなただけの生成ノート</small></div></div>
      <div className="sidebar-section-label">ライブラリ</div><nav className="main-nav" aria-label="メインナビゲーション">
        <button className={nav === 'all' ? 'active' : ''} title="すべての作例" onClick={() => navigate('all')}><LayoutGrid size={18} /><span>すべての作例</span><em>{active.length}</em></button>
        <button className={nav === 'inbox' ? 'active' : ''} title="未整理の受け箱" onClick={() => navigate('inbox')}><Inbox size={18} /><span>未整理の受け箱</span><em>{countFor(entry => !entry.collectionId)}</em></button>
        <button className={nav === 'favorites' ? 'active' : ''} title="お気に入り" onClick={() => navigate('favorites')}><Star size={18} /><span>お気に入り</span><em>{countFor(entry => entry.favorite)}</em></button>
        <button className={nav === 'characters' ? 'active' : ''} title="人物・キャラ" onClick={() => navigate('characters')}><Users size={18} /><span>人物・キャラ</span><em>{allCharacters.length}</em></button>
        <button className={nav === 'notes' ? 'active' : ''} title="知見ノート" onClick={() => navigate('notes')}><BookOpen size={18} /><span>知見ノート</span><em>{library?.notes.length || 0}</em></button>
      </nav>
      <div className="sidebar-section-label collection-label"><span>コレクション</span><IconButton label="コレクションを追加" onClick={() => setCollectionEditor(true)}><Plus size={15} /></IconButton></div><nav className="collection-nav" aria-label="コレクション">{library?.collections.map(collection => <button key={collection.id} className={nav === `collection:${collection.id}` ? 'active' : ''} onClick={() => navigate(`collection:${collection.id}`)}><span className={`collection-dot ${collection.color}`} /><span>{collection.name}</span><em>{collectionCounts.get(collection.id) ?? 0}</em></button>)}<button className="new-collection" onClick={() => setCollectionEditor(true)}><Plus size={15} /><span>コレクションを作成</span></button></nav>
      <div className="sidebar-bottom"><button className={`sidebar-utility ${nav === 'trash' ? 'active' : ''}`} title="ゴミ箱" onClick={() => navigate('trash')}><Trash2 size={16} /><span>ゴミ箱</span>{library && <em>{library.entries.filter(entry => entry.deletedAt).length || ''}</em>}</button><button className="sidebar-utility" title="設定とバックアップ" onClick={() => setSettings(true)}><Settings2 size={16} /><span>設定とバックアップ</span></button><div className="local-indicator"><span className="local-dot" /><span>このMacに保存</span><HardDrive size={14} /></div><div className="sidebar-footnote">Your ideas, kept close.</div></div>
    </aside>
    <main className="main-content"><div className="topbar"><div className="breadcrumb">WORKSPACE<span>/</span><span>{nav === 'notes' ? 'INSIGHTS' : nav === 'characters' ? 'CHARACTERS' : 'LIBRARY'}</span></div><div className="topbar-right"><span className="private-label"><span />PERSONAL</span><button className="keyboard-hint" title="検索：⌘ K / 新規追加：⌘ N" onClick={() => searchInput.current?.focus()}>⌘ K</button></div></div>
      <div className="page-content"><header className="page-header"><div><div className="eyebrow">{nav === 'notes' ? 'COLLECT WHAT YOU LEARN' : nav === 'characters' ? 'KEEP YOUR CAST CONSISTENT' : 'A LITTLE SPACE FOR YOUR BIG IDEAS'}</div><div className="page-title-row"><h1>{pageTitle}</h1><span className="title-count">{nav === 'notes' ? notes.length : nav === 'characters' ? characters.length : entries.length}</span>{currentCollection && <IconButton label="このコレクションを削除" onClick={() => setConfirmation({ title: 'コレクションを削除しますか？', message: `「${currentCollection.name}」を削除します。中の作例は未整理の受け箱に移動します。`, label: 'コレクションを削除', action: async () => { await api(`/collections/${currentCollection.id}`, { method: 'DELETE' }); navigate('inbox'); await refresh(); notice('コレクションを削除しました'); } })}><MoreHorizontal size={20} /></IconButton>}</div><p>{pageDescription}</p></div><div className="header-actions">{isEntryView && nav !== 'trash' && <button className={`button compare-button ${compareMode ? 'selected' : ''}`} onClick={() => { setCompareMode(!compareMode); if (compareMode) setCompareIds([]); }}><Columns2 size={16} />{compareMode ? '選択を終了' : '作例を比較'}</button>}<button className="button primary" onClick={() => nav === 'notes' ? setInsightEditor({}) : nav === 'characters' ? setCharacterEditor({}) : setEditor({ collectionId: currentCollection?.id, mediaType: mediaFilter === 'video' ? 'video' : 'image' })}><Plus size={18} />{nav === 'notes' ? '知見を記録' : nav === 'characters' ? '人物・キャラを追加' : '作例を追加'}</button></div></header>
      {!library ? <div className="loading-state">{loadError ? <><h2>ライブラリに接続できません</h2><p>{loadError}</p><button className="button" onClick={() => refresh().catch(error => setLoadError(errorMessage(error)))}>再読み込み</button></> : <Busy label="ライブラリを開いています" />}</div> : <>
        <div className="library-controls"><div className="search-field"><Search size={17} strokeWidth={1.7} /><input ref={searchInput} aria-label={nav === 'notes' ? '知見を検索' : nav === 'characters' ? '人物・キャラを検索' : '作例を検索'} placeholder={nav === 'notes' ? '知見・メモ・モデルを検索…' : nav === 'characters' ? '名前・設定・プロンプト・タグで検索…' : 'プロンプト、タグ、モデルで検索…'} value={query} onChange={event => setQuery(event.target.value)} />{query ? <button aria-label="検索をクリア" onClick={() => setQuery('')}><X size={14} /></button> : <kbd>⌘ K</kbd>}</div>
          {nav === 'characters' && <div className="filter-actions"><button type="button" className={`button character-favorite-filter ${characterFavoriteOnly ? 'selected' : ''}`} aria-pressed={characterFavoriteOnly} onClick={() => setCharacterFavoriteOnly(!characterFavoriteOnly)}><Star size={15} fill={characterFavoriteOnly ? 'currentColor' : 'none'} />お気に入りのみ</button></div>}
          {isEntryView && <div className="filter-actions">{allCharacters.length > 0 && <div className="select-wrap character-select"><Users size={14} /><select aria-label="人物・キャラで絞り込み" value={characterFilter} onChange={event => setCharacterFilter(event.target.value)}><option value="all">すべての人物・キャラ</option>{allCharacters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}</select><ChevronDown size={13} /></div>}<div className="select-wrap model-select"><SlidersHorizontal size={14} /><select aria-label="モデルで絞り込み" value={model} onChange={event => setModel(event.target.value)}><option value="all">すべてのモデル</option>{models.map(value => <option key={value} value={value}>{value}</option>)}</select><ChevronDown size={13} /></div><div className="select-wrap status-select"><select aria-label="評価で絞り込み" value={status} onChange={event => setStatus(event.target.value)}><option value="all">すべての評価</option><option value="unreviewed">未評価</option><option value="keep">採用</option><option value="retry">要改善</option></select><ChevronDown size={13} /></div><div className="layout-toggle" aria-label="表示形式"><button className={layout === 'grid' ? 'active' : ''} aria-label="グリッド表示" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><LayoutGrid size={16} /></button><button className={layout === 'list' ? 'active' : ''} aria-label="リスト表示" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><Rows3 size={17} /></button></div></div>}
        </div>
        {nav === 'characters' && allCharacters.length > 0 && <div className="tags-toolbar"><div className="tag-filters"><button className={tag === 'all' ? 'active' : ''} onClick={() => setTag('all')}>すべて<span>{allCharacters.length}</span></button>{availableCharacterTags.slice(0, 5).map(([name]) => <button key={name} className={tag === name ? 'active' : ''} onClick={() => setTag(tag === name ? 'all' : name)}>{name}</button>)}{availableCharacterTags.length > 5 && <div className="extra-tags"><select aria-label="その他のタグ" value={availableCharacterTags.slice(5).some(([name]) => name === tag) ? tag : ''} onChange={event => { if (event.target.value) setTag(event.target.value); }}><option value="">その他のタグ</option>{availableCharacterTags.slice(5).map(([name]) => <option key={name} value={name}>{name}</option>)}</select><ChevronDown size={12} /></div>}</div><div className="select-wrap sort-select"><ArrowDownUp size={13} /><select aria-label="人物・キャラの並び順" value={characterSort} onChange={event => setCharacterSort(event.target.value as 'updated' | 'newest' | 'name')}><option value="updated">更新日の新しい順</option><option value="newest">作成日の新しい順</option><option value="name">名前順</option></select><ChevronDown size={12} /></div></div>}
        {isEntryView && <div className="media-filter-row"><div className="media-filter-tabs" role="group" aria-label="作例の種類で絞り込み">{([['all', 'すべて', null], ['image', '画像', ImageIcon], ['video', '動画', Film]] as const).map(([value, label, Icon]) => <button key={value} aria-label={value === 'all' ? 'すべての種類' : `${label}の作例`} aria-pressed={mediaFilter === value} className={mediaFilter === value ? 'active' : ''} onClick={() => { setMediaFilter(value); setTag('all'); }}>{Icon && <Icon size={14} />}{label}<span>{value === 'all' ? scopedEntries.length : scopedEntries.filter(entry => entryKind(entry) === value).length}</span></button>)}</div><span className="media-filter-caption">画像も、動画も。同じライブラリに。</span></div>}
        {isEntryView && <div className="tags-toolbar"><div className="tag-filters"><button className={tag === 'all' ? 'active' : ''} onClick={() => setTag('all')}>すべて<span>{typedEntries.length}</span></button>{availableTags.slice(0, 5).map(([name]) => <button key={name} className={tag === name ? 'active' : ''} onClick={() => setTag(tag === name ? 'all' : name)}>{name}</button>)}{availableTags.length > 5 && <div className="extra-tags"><select aria-label="その他のタグ" value={availableTags.slice(5).some(([name]) => name === tag) ? tag : ''} onChange={event => { if (event.target.value) setTag(event.target.value); }}><option value="">その他のタグ</option>{availableTags.slice(5).map(([name]) => <option key={name} value={name}>{name}</option>)}</select><ChevronDown size={12} /></div>}</div><div className="select-wrap sort-select"><ArrowDownUp size={13} /><select aria-label="並び順" value={sort} onChange={event => setSort(event.target.value)}><option value="newest">作成日の新しい順</option><option value="oldest">作成日の古い順</option><option value="title">タイトル順</option></select><ChevronDown size={12} /></div></div>}
        {nav === 'all' && !hasEntryFilters && active.some(entry => entry.sourceKind === 'sample') && <div className="welcome-banner"><span className="welcome-icon"><Sparkles size={17} /></span><span><strong>あなたの生成ノートへ、ようこそ。</strong><span>表示用サンプルで、保存・比較・知見の流れを試せます。</span></span><button onClick={removeSamples}>使い始める <ArrowRight size={14} /></button></div>}
        {compareMode && isEntryView && nav !== 'trash' && <div className="selection-hint"><Columns2 size={15} />比較したい作例を2〜4件選んでください。<button onClick={() => { setCompareMode(false); setCompareIds([]); }}>キャンセル</button></div>}
        {nav === 'notes' ? <InsightCards notes={notes} library={library} onEdit={note => setInsightEditor({ note })} onNew={() => setInsightEditor({})} onSelect={openEntryDetail} /> : nav === 'characters' ? <CharacterCards characters={characters} library={library} hasFilters={hasCharacterFilters} onResetFilters={() => { setQuery(''); setTag('all'); setCharacterFavoriteOnly(false); }} onSelect={openCharacterDetail} onFavorite={character => perform(() => api(`/characters/${character.id}/favorite`, { method: 'PATCH', body: JSON.stringify({ favorite: !character.favorite }) }))} onNew={() => setCharacterEditor({})} /> : entries.length ? <Gallery entries={entries} layout={layout}>
          {entry => {
            const linkedCharacters = (entry.characterIds || []).map(id => characterMap.get(id)).filter((character): character is Character => Boolean(character));
            return <article className={`entry-card ${compareMode && compareIds.includes(entry.id) ? 'is-selected' : ''}`} key={entry.id}>
              <button className="card-open" onClick={() => compareMode && nav !== 'trash' ? toggleCompare(entry.id) : openEntryDetail(entry.id)} aria-label={compareMode ? `${entry.title}を比較に${compareIds.includes(entry.id) ? '選択解除' : '選択'}` : `${entry.title}の詳細を開く`}>
                <div className="card-image"><EntryImage entry={entry} />{entryKind(entry) === 'video' && <span className="video-image-badge"><Film size={11} />動画</span>}{entry.sourceKind === 'sample' && <span className="sample-image-badge">SAMPLE</span>}{entry.images.length > 1 && <span className={`image-count ${entryKind(entry) === 'video' ? 'video-count' : ''}`}>{entry.images.length}{entryKind(entry) === 'video' ? '件' : '枚'}</span>}{compareMode && nav !== 'trash' && <span className={`card-checkbox ${compareIds.includes(entry.id) ? 'checked' : ''}`}>{compareIds.includes(entry.id) && <Check size={14} />}</span>}</div>
                <div className="card-info"><div className="card-model"><span>{entry.sourceKind === 'sample' ? '表示用サンプル' : entry.model || 'モデル未設定'}</span><span className={`status-dot ${entry.status}`} title={statusLabels[entry.status]} /></div><h2>{entry.title}</h2>{linkedCharacters.length > 0 && <div className="card-characters">{linkedCharacters.slice(0, 2).map(character => <span key={character.id} className="card-character-badge"><UserRound size={11} />{character.name}</span>)}{linkedCharacters.length > 2 && <span className="card-character-badge">+{linkedCharacters.length - 2}</span>}</div>}{layout === 'list' && <p className="card-prompt-preview">{entry.prompt || 'プロンプトなし'}</p>}<div className="card-bottom"><Tags values={entry.tags} limit={2} /><time>{shortDate(entry.createdAt)}</time></div></div>
              </button>
              {!compareMode && !entry.deletedAt && <button className={`card-favorite ${entry.favorite ? 'active' : ''}`} aria-label={entry.favorite ? `${entry.title}のお気に入りを解除` : `${entry.title}をお気に入りに追加`} onClick={() => perform(() => api(`/entries/${entry.id}/favorite`, { method: 'PATCH', body: JSON.stringify({ favorite: !entry.favorite }) }))}><Star size={15} fill={entry.favorite ? 'currentColor' : 'none'} /></button>}
            </article>;
          }}
        </Gallery> : <div className="empty-state"><div className="empty-icon">{nav === 'trash' ? <Trash2 size={32} strokeWidth={1.3} /> : hasEntryFilters ? <Search size={32} strokeWidth={1.3} /> : <ImagePlus size={32} strokeWidth={1.3} />}</div><h2>{hasEntryFilters ? '条件に合う作例がありません' : nav === 'trash' ? 'ゴミ箱は空です' : nav === 'favorites' ? '好きな一枚を、お気に入りに。' : '最初の作例を、ここから。'}</h2><p>{hasEntryFilters ? 'キーワードや絞り込み条件を変えてみてください。' : nav === 'trash' ? '削除した作例はここに保管されます。' : nav === 'favorites' ? '作例の星マークを押すと、ここに集まります。' : '画像・動画をドロップするか、プロンプトを貼って保存しましょう。'}</p>{hasEntryFilters ? <button className="button" onClick={() => { setQuery(''); setTag('all'); setModel('all'); setStatus('all'); setCharacterFilter('all'); }}>条件をクリア</button> : !['trash', 'favorites'].includes(nav) && <button className="button primary" onClick={() => setEditor({ collectionId: currentCollection?.id, mediaType: mediaFilter === 'video' ? 'video' : 'image' })}><Plus size={17} />作例を追加</button>}</div>}
        <footer className="library-footer"><span>{nav === 'notes' ? `${notes.length}件の知見` : nav === 'characters' ? `${characters.length}名の人物・キャラ` : `${entries.length}件の作例`}</span><span>{nav === 'notes' ? '小さな発見を、積み重ねる。' : nav === 'characters' ? '参照画像をドロップ / ⌘ V で貼り付け / ⌘ N で新規追加' : '画像・動画をドロップ / ⌘ V で貼り付け / ⌘ N で新規作例'}</span></footer>
      </>}
      </div>
    </main>
    {compareMode && comparing.length > 0 && !showComparison && <div className="compare-tray"><div className="tray-thumbnails">{comparing.map(entry => <div key={entry.id}><EntryImage entry={entry} /><button aria-label={`${entry.title}を比較から外す`} onClick={() => setCompareIds(ids => ids.filter(id => id !== entry.id))}><X size={11} /></button></div>)}</div><span><strong>{comparing.length}件</strong>を選択中<small>最大4件まで比較できます</small></span><button className="button primary" disabled={comparing.length < 2} onClick={() => { setSelectedId(null); setShowComparison(true); }}><Columns2 size={16} />比較する</button><IconButton label="比較選択を終了" onClick={() => { setCompareMode(false); setCompareIds([]); }}><X size={18} /></IconButton></div>}
    {selected && library && <Details onComparePair={ids => { setSelectedId(null); setCompareIds(ids); setCompareMode(true); setShowComparison(true); }} key={`detail-${selected.id}`} entry={selected} library={library} onClose={() => setSelectedId(null)} onEdit={() => setEditor({ entry: selected })} onDuplicate={() => setEditor({ parent: selected })} onFavorite={() => perform(() => api(`/entries/${selected.id}/favorite`, { method: 'PATCH', body: JSON.stringify({ favorite: !selected.favorite }) }))} onDelete={() => deleteEntry(selected)} onRestore={() => perform(async () => { await api(`/entries/${selected.id}/restore`, { method: 'POST' }); setSelectedId(null); }, '作例を復元しました')} onCompare={() => { toggleCompare(selected.id); setSelectedId(null); }} onInsight={() => setInsightEditor({ source: selected })} onSelect={openEntryDetail} onSelectCharacter={id => openCharacterDetail(id, selected.characterVersions?.[id])} notice={notice} />}
    {selectedCharacter && library && <CharacterDetails initialVersion={characterVersion} key={`character-${selectedCharacter.id}-${selectedCharacter.version}`} character={selectedCharacter} library={library} onClose={() => setSelectedCharacterId(null)} onEdit={() => setCharacterEditor({ character: selectedCharacter })} onFavorite={() => perform(() => api(`/characters/${selectedCharacter.id}/favorite`, { method: 'PATCH', body: JSON.stringify({ favorite: !selectedCharacter.favorite }) }))} onDelete={() => deleteCharacter(selectedCharacter)} onCreateEntry={character => setEditor({ character })} onSelectEntry={openEntryDetail} onFilterEntries={() => navigate('all', selectedCharacter.id)} notice={notice} />}
    {editor && library && <EntryEditor key={`editor-${editor.entry?.id || editor.parent?.id || editor.character?.id || 'new'}`} config={editor} library={library} onClose={() => setEditor(null)} onSaved={entry => { setEditor(null); refresh().catch(error => notice(errorMessage(error), true)); openEntryDetail(entry.id); }} notice={notice} />}
    {characterEditor && library && <CharacterEditor key={`character-editor-${characterEditor.character?.id || 'new'}`} config={characterEditor} library={library} onClose={() => setCharacterEditor(null)} onSaved={character => { setCharacterEditor(null); refresh().catch(error => notice(errorMessage(error), true)); openCharacterDetail(character.id); }} notice={notice} onDelete={characterEditor.character ? () => deleteCharacter(characterEditor.character!) : undefined} />}
    {showComparison && comparing.length >= 2 && <Compare onInsight={sources => { setShowComparison(false); setInsightEditor({ sources }); }} entries={comparing} onClose={() => setShowComparison(false)} notice={notice} />}
    {insightEditor && library && <InsightEditor key={`insight-${insightEditor.note?.id || 'new'}`} {...insightEditor} library={library} onClose={() => setInsightEditor(null)} onSaved={() => { setInsightEditor(null); refresh().catch(error => notice(errorMessage(error), true)); }} notice={notice} onDelete={insightEditor.note ? () => setConfirmation({ title: '知見を削除しますか？', message: 'この知見メモを削除します。関連する作例はそのまま残ります。', label: '知見を削除', action: async () => { await api(`/notes/${insightEditor.note!.id}`, { method: 'DELETE' }); setInsightEditor(null); await refresh(); notice('知見を削除しました'); } }) : undefined} />}
    {settings && library && <Settings library={library} onClose={() => setSettings(false)} refresh={refresh} notice={notice} onHideSamples={removeSamples} />}
    {collectionEditor && <CollectionEditor onClose={() => setCollectionEditor(false)} onSaved={async id => { setCollectionEditor(false); await refresh(); navigate(`collection:${id}`); notice('コレクションを作成しました'); }} />}
    {confirmation && <Confirm {...confirmation} busy={confirmBusy} onClose={() => setConfirmation(null)} onConfirm={async () => { setConfirmBusy(true); try { await confirmation.action(); setConfirmation(null); } catch (error) { notice(errorMessage(error), true); } finally { setConfirmBusy(false); } }} />}
    {dragging && <div className="global-drop-overlay"><div><ImagePlus size={47} strokeWidth={1.1} /><h2>{nav === 'characters' ? '参照画像を、ここに。' : '作例を、ここに。'}</h2><p>{nav === 'characters' ? '画像・動画をドロップして、新しい人物・キャラを追加' : '画像・動画をドロップして、新しい記録を作成'}</p></div></div>}
    {toast && <div className={`toast ${toast.error ? 'error' : ''}`} role={toast.error ? 'alert' : 'status'}>{toast.error ? <X size={16} /> : <Check size={16} />}<span>{toast.text}</span><button aria-label="通知を閉じる" onClick={() => setToast(null)}><X size={14} /></button></div>}
  </div>;
}

function CollectionEditor({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <Modal title="コレクションを作成" eyebrow="MAKE ROOM FOR AN IDEA" onClose={busy ? () => {} : onClose} className="collection-editor-dialog"><form onSubmit={async event => { event.preventDefault(); setBusy(true); setError(''); try { const result = await api<{ id: string }>('/collections', { method: 'POST', body: JSON.stringify({ name }) }); await onSaved(result.id); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); } }}><div className="modal-body"><div className="collection-editor-icon"><FolderPlus size={28} strokeWidth={1.4} /></div><label className="field">コレクション名<input aria-label="コレクション名" required autoFocus maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="例：次に試したい表現" /></label><p className="field-help">テーマや用途ごとに、作例をまとめておけます。</p>{error && <p className="form-error" role="alert">{error}</p>}</div><footer className="modal-footer"><button type="button" className="button" onClick={onClose} disabled={busy}>キャンセル</button><button type="submit" className="button primary" disabled={busy}>{busy ? <Busy label="作成中" /> : 'コレクションを作成'}</button></footer></form></Modal>;
}
