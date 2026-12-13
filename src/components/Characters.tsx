import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, ArrowUpFromLine, Check, ChevronDown, Copy, Download,
  Edit3, Expand, Film, Image as ImageIcon, ImagePlus, Plus, Search, Sparkles,
  Star, Trash2, UserRound, Users, X,
} from 'lucide-react';
import type { Asset, Character, Entry, Library, MediaKind, Notice } from '../types';
import { bytesLabel, longDate } from '../types';
import { api, errorMessage, measureImage } from '../api';
import { assetKind, durationLabel, fileKind, fileTooLarge, inspectVideo, mediaAccept } from '../media';
import { AssetPreview, Busy, EntryImage, IconButton, MediaViewer, Modal, Tags, useDialogFocus } from './UI';

type UploadItem = { key: string; kind: MediaKind; file?: File; asset?: Asset; url: string };
export type CharacterEditorConfig = { character?: Character; files?: File[] };
const suggestedModels = ['GPT Image 2.6', 'GPT Image 2.5', 'Midjourney', 'FLUX', 'Stable Diffusion', 'Kling', 'Runway', 'Veo', 'その他'];

export function CharacterImage({ character, className = '', index = 0 }: { character: Character; className?: string; index?: number }) {
  const asset = character.images[index];
  return asset
    ? <AssetPreview asset={asset} title={character.name} className={className} />
    : <div className={`image-placeholder character-placeholder ${className}`}><UserRound size={30} strokeWidth={1.3} /><span>参照画像未登録</span></div>;
}

export function CharacterCards({
  characters, library, hasFilters, onResetFilters, onSelect, onFavorite, onNew,
}: {
  characters: Character[];
  library: Library;
  hasFilters: boolean;
  onResetFilters: () => void;
  onSelect: (id: string) => void;
  onFavorite: (character: Character) => void;
  onNew: () => void;
}) {
  if (!characters.length) {
    return <div className="empty-state">
      <div className="empty-icon">{hasFilters ? <Search size={32} strokeWidth={1.3} /> : <Users size={32} strokeWidth={1.3} />}</div>
      <h2>{hasFilters ? '条件に合う人物・キャラがありません' : '最初の人物・キャラを、ここから。'}</h2>
      <p>{hasFilters ? 'キーワードやタグ・絞り込み条件を変えてみてください。' : '参照画像や外見を固定するプロンプト、キャラ設定をまとめて保管できます。'}</p>
      {hasFilters
        ? <button className="button" onClick={onResetFilters}>条件をクリア</button>
        : <button className="button primary" onClick={onNew}><Plus size={17} />人物・キャラを追加</button>}
    </div>;
  }

  const counts = new Map<string, number>();
  for (const entry of library.entries) if (!entry.deletedAt) for (const id of entry.characterIds) counts.set(id, (counts.get(id) ?? 0) + 1);

  return <div className="character-grid">
    {characters.map(character => {
      const entryCount = counts.get(character.id) ?? 0;
      const extraImages = character.images.slice(1, 5);
      const overflowCount = Math.max(0, character.images.length - 5);
      const previewText = character.summary || character.profile;

      return <article className="character-card" key={character.id}>
        <button className="character-card-open" onClick={() => onSelect(character.id)} aria-label={`${character.name}の詳細を開く`}>
          <div className="character-card-image">
            <CharacterImage character={character} />
            {character.images.length > 1 && <span className="image-count">{character.images.length}枚</span>}
          </div>
          {extraImages.length > 0 && <div className="character-card-strip" aria-hidden="true">
            {extraImages.map(asset => <div key={asset.id} className="character-strip-thumb"><AssetPreview asset={asset} title={character.name} /></div>)}
            {overflowCount > 0 && <div className="character-strip-more">+{overflowCount}</div>}
          </div>}
          <div className="character-card-info">
            <div className="card-model">
              <span>{character.model || 'モデル未設定'}</span>
              {character.prompt && <span className="character-prompt-pill">プロンプトあり</span>}
            </div>
            <h2>{character.name}</h2>
            {previewText && <p className="character-card-summary">{previewText}</p>}
            <div className="card-bottom">
              <Tags values={character.tags} limit={2} />
              <span className="character-entry-count">{entryCount > 0 ? `作例 ${entryCount}件` : '作例なし'}</span>
            </div>
          </div>
        </button>
        <button
          className={`card-favorite ${character.favorite ? 'active' : ''}`}
          aria-label={character.favorite ? `${character.name}のお気に入りを解除` : `${character.name}をお気に入りに追加`}
          onClick={() => onFavorite(character)}
        >
          <Star size={15} fill={character.favorite ? 'currentColor' : 'none'} />
        </button>
      </article>;
    })}
    {!hasFilters && <button className="add-character-card" onClick={onNew}>
      <Plus size={25} strokeWidth={1.4} />
      <span>新しい人物・キャラを追加</span>
    </button>}
  </div>;
}

export function CharacterDetails({
  character: latest, initialVersion, library, onClose, onEdit, onFavorite, onDelete, onCreateEntry, onSelectEntry, onFilterEntries, notice,
}: {
  character: Character;
  library: Library;
  onClose: () => void;
  initialVersion?: number;
  onEdit: () => void;
  onFavorite: () => void;
  onDelete: () => void;
  onCreateEntry: (character: Character) => void;
  onSelectEntry: (entryId: string) => void;
  onFilterEntries: () => void;
  notice: Notice;
}) {
  const [version, setVersion] = useState(initialVersion);
  const character = latest.history?.find(v => v.version === version) ?? latest;
  const [imageIndex, setImageIndex] = useState(0);
  const [lightbox, setLightbox] = useState<Asset | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  useDialogFocus(panel, onClose);
  useEffect(() => { setImageIndex(0); setLightbox(null); setCopiedKey(null); }, [character.id, character.version]);
  useEffect(() => {
    if (imageIndex >= character.images.length) setImageIndex(0);
  }, [character.images.length, imageIndex]);

  const relatedEntries = library.entries
    .filter(entry => !entry.deletedAt && entry.characterIds?.includes(character.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const currentAsset = character.images[imageIndex];
  const currentIsVideo = currentAsset && assetKind(currentAsset) === 'video';
  const pausePlayback = () => panel.current?.querySelectorAll('video').forEach(video => video.pause());

  async function copyText(key: string, value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      notice(`${label}をコピーしました`);
      setTimeout(() => setCopiedKey(current => current === key ? null : current), 2000);
    } catch {
      notice('コピーできませんでした。テキストを選択してコピーしてください。', true);
    }
  }

  return <>
    <div className="detail-shade" onClick={onClose} />
    <aside ref={panel} className="detail-panel character-detail-panel" role="dialog" aria-modal="true" aria-label="人物・キャラの詳細">
      <header className="detail-topbar">
        <span className="eyebrow">FRAME / CHARACTER</span>
        <div className="inline-actions">
          <IconButton label={latest.favorite ? 'お気に入りを解除' : 'お気に入りに追加'} onClick={onFavorite} className={latest.favorite ? 'is-favorite' : ''}>
            <Star size={18} fill={latest.favorite ? 'currentColor' : 'none'} />
          </IconButton>
          <IconButton label="詳細を閉じる" onClick={onClose}><X size={20} /></IconButton>
        </div>
      </header>
      <div className="detail-scroll">
        <div className={`detail-image-wrap ${currentIsVideo ? 'has-video' : ''} ${character.images.length === 0 ? 'is-empty-character' : ''}`}>
          {currentIsVideo
            ? <>
              <MediaViewer asset={currentAsset} title={character.name} className="detail-image" />
              <button className="video-expand" aria-label="動画を拡大" onClick={() => { pausePlayback(); setLightbox(currentAsset); }}><Expand size={15} /></button>
            </>
            : <button className="detail-image-button" onClick={() => currentAsset && setLightbox(currentAsset)} aria-label="参照画像を拡大" disabled={!currentAsset}>
              <CharacterImage character={character} index={imageIndex} className="detail-image" />
              {currentAsset && <span className="expand-label"><Expand size={15} /></span>}
            </button>}
          {character.images.length > 1 && <div className="image-pagination">
            <IconButton label="前の参照画像" onClick={() => setImageIndex((imageIndex - 1 + character.images.length) % character.images.length)}><ArrowLeft size={14} /></IconButton>
            <span>{imageIndex + 1} / {character.images.length}</span>
            <IconButton label="次の参照画像" onClick={() => setImageIndex((imageIndex + 1) % character.images.length)}><ArrowRight size={14} /></IconButton>
          </div>}
        </div>
        {character.images.length > 1 && <div className="character-thumb-strip" role="list" aria-label="参照画像一覧">
          {character.images.map((asset, index) => (
            <button
              key={asset.id}
              type="button"
              className={index === imageIndex ? 'active' : ''}
              aria-label={`参照画像 ${index + 1}を表示`}
              aria-pressed={index === imageIndex}
              onClick={() => setImageIndex(index)}
            >
              <AssetPreview asset={asset} title={asset.originalName || `${character.name} ${index + 1}`} />
            </button>
          ))}
        </div>}

        <div className="detail-content">
          <h2>{character.name}</h2>
          <label className="field version-picker">設定の履歴
            <select aria-label="設定の履歴" value={character.version} onChange={e => { pausePlayback(); setVersion(Number(e.target.value) === latest.version ? undefined : Number(e.target.value)); }}>
              {[latest, ...(latest.history ?? []).slice().reverse()].map(v => <option key={v.version} value={v.version}>
                v{v.version} · {v === latest ? '現在 · ' : ''}{v.change || new Date(v.updatedAt).toLocaleString('ja-JP')}
              </option>)}
            </select>
          </label>
          {currentAsset?.role && <p className="field-help">表示中の資料 · {currentAsset.role}</p>}
          {character.summary && <p className="character-detail-summary">{character.summary}</p>}
          <div className="detail-meta">
            <span>{character.model || 'モデル未設定'}</span>
            <span>·</span>
            <span>参照画像 {character.images.length}件</span>
            <span>·</span>
            <span>作例 {relatedEntries.length}件</span>
          </div>
          <Tags values={character.tags} limit={40} />
          <div className="detail-main-actions">
            <button className="button primary" onClick={() => { pausePlayback(); onCreateEntry(character); }}>
              <Sparkles size={16} />このキャラで作例を追加
            </button>
            <button className="button" disabled={character !== latest} onClick={() => { pausePlayback(); onEdit(); }}>
              <Edit3 size={16} />編集
            </button>
          </div>

          <section className="detail-section">
            <div className="section-heading">
              <h3>固定プロンプト</h3>
              <button className="text-button" onClick={() => copyText('prompt', character.prompt, '固定プロンプト')} disabled={!character.prompt}>
                {copiedKey === 'prompt' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'prompt' ? 'コピー済み' : 'コピー'}
              </button>
            </div>
            <div className={`prompt-display ${!character.prompt ? 'muted' : ''}`}>
              {character.prompt || '外見や髪型を固定するためのプロンプトはまだ記録されていません。'}
            </div>
          </section>

          {character.negativePrompt && <section className="detail-section">
            <div className="section-heading">
              <h3>ネガティブプロンプト</h3>
              <button className="text-button" onClick={() => copyText('negative', character.negativePrompt, 'ネガティブプロンプト')}>
                {copiedKey === 'negative' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'negative' ? 'コピー済み' : 'コピー'}
              </button>
            </div>
            <div className="prompt-display">{character.negativePrompt}</div>
          </section>}

          {character.conditions && <section className="detail-section">
            <div className="section-heading">
              <h3>固定用メモ・生成条件</h3>
              <button className="text-button" onClick={() => copyText('conditions', character.conditions, '固定用メモ')}>
                {copiedKey === 'conditions' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'conditions' ? 'コピー済み' : 'コピー'}
              </button>
            </div>
            <p className="multiline detail-body-text">{character.conditions}</p>
          </section>}

          <section className="detail-section">
            <h3>キャラ設定・メモ</h3>
            <p className={`multiline detail-body-text ${!character.profile ? 'muted' : ''}`}>
              {character.profile || '性格や服装、世界観などの設定を自由に記録できます。'}
            </p>
          </section>

          <section className="detail-section">
            <div className="section-heading">
              <h3>このキャラの作例 <span className="muted">{relatedEntries.length}</span></h3>
              {relatedEntries.length > 0 && <button className="text-button" onClick={() => { pausePlayback(); onFilterEntries(); }}>
                一覧で絞り込む <ArrowRight size={14} />
              </button>}
            </div>
            {relatedEntries.length > 0
              ? <div className="character-entry-list">
                {relatedEntries.slice(0, 8).map((entry: Entry) => (
                  <button key={entry.id} className="character-linked-entry" onClick={() => { pausePlayback(); onSelectEntry(entry.id); }}>
                    <EntryImage entry={entry} />
                    <span>
                      <strong>{entry.title}</strong>
                      <small>{entry.model || 'モデル未設定'}</small>
                    </span>
                    <ArrowRight size={15} />
                  </button>
                ))}
              </div>
              : <p className="muted character-empty-links">この人物・キャラを紐づけた作例はまだありません。</p>}
          </section>

          <div className="record-info">
            <span>作成：{longDate(character.createdAt)}</span>
            <span>更新：{longDate(character.updatedAt)}</span>
            {currentAsset && <>
              <span>
                {currentIsVideo ? <Film size={12} /> : <ImageIcon size={12} />}
                {currentAsset.width > 0 && `${currentAsset.width} × ${currentAsset.height} px · `}
                {currentIsVideo && `${durationLabel(currentAsset.duration)} · `}
                {bytesLabel(currentAsset.size)} · 原本を保存
              </span>
              <a className="source-link" href={currentAsset.url} download={currentAsset.originalName}>
                <Download size={13} />表示中の参照画像を書き出す
              </a>
            </>}
          </div>
        </div>
      </div>
      <footer className="detail-footer">
        {relatedEntries.length > 0
          ? <button className="text-button" onClick={() => { pausePlayback(); onFilterEntries(); }}>このキャラの作例を見る（{relatedEntries.length}件）</button>
          : <span className="muted" style={{ fontSize: 12 }}>参照画像と設定をひとまとめに</span>}
        <IconButton label="人物・キャラを削除" disabled={character !== latest} onClick={onDelete}><Trash2 size={17} /></IconButton>
      </footer>
    </aside>
    {lightbox && <Modal title={lightbox.originalName || character.name} onClose={() => setLightbox(null)} className="lightbox-dialog" wide>
      <div className="lightbox-content"><MediaViewer asset={lightbox} title={character.name} /></div>
    </Modal>}
  </>;
}

export function CharacterEditor({
  config, library, onClose, onSaved, notice, onDelete,
}: {
  config: CharacterEditorConfig;
  library: Library;
  onClose: () => void;
  onSaved: (character: Character) => void;
  notice: Notice;
  onDelete?: () => void;
}) {
  const source = config.character;
  const [change, setChange] = useState('');
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [name, setName] = useState(source?.name || '');
  const [summary, setSummary] = useState(source?.summary || '');
  const [prompt, setPrompt] = useState(source?.prompt || '');
  const [negativePrompt, setNegativePrompt] = useState(source?.negativePrompt || '');
  const [model, setModel] = useState(source?.model || '');
  const [conditions, setConditions] = useState(source?.conditions || '');
  const [profile, setProfile] = useState(source?.profile || '');
  const [tags, setTags] = useState<string[]>(source?.tags || []);
  const [tagInput, setTagInput] = useState('');
  const [favorite, setFavorite] = useState(source?.favorite || false);
  const [images, setImages] = useState<UploadItem[]>(() => [
    ...(source?.images || []).map(asset => ({ key: asset.id, kind: assetKind(asset), asset, url: asset.url })),
    ...(config.files || []).map(file => ({ key: crypto.randomUUID(), kind: fileKind(file) || 'image', file, url: URL.createObjectURL(file) })),
  ]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const dirty = useRef(Boolean(config.files?.length));
  const uploads = useRef<UploadItem[]>([]);
  uploads.current = images;

  useEffect(() => () => { uploads.current.filter(item => item.file).forEach(item => URL.revokeObjectURL(item.url)); }, []);
  const requestClose = () => { if (!busy && (!dirty.current || window.confirm('入力中の内容を破棄して閉じますか？'))) onClose(); };

  const allTags = [...new Set(library.characters.flatMap(character => character.tags))].filter(value => !tags.includes(value));
  const addTag = (value: string) => {
    const next = value.split(/[,、\n]/).map(item => item.trim()).filter(Boolean);
    setTags([...new Set([...tags, ...next])].slice(0, 40));
    setTagInput('');
    dirty.current = true;
  };

  const addFiles = (files: File[]) => {
    const valid = files.filter(file => fileKind(file));
    if (valid.length !== files.length) { window.alert('画像（PNG・JPEG・WebP・GIF・AVIF）または動画（MP4・MOV・WebM）を選んでください。'); return; }
    if (images.length + valid.length > 16) { window.alert('参照画像は16件まで追加できます。'); return; }
    if (valid.some(fileTooLarge)) { window.alert('画像は32MB、動画は1GBまでにしてください。'); return; }
    setImages(previous => [...previous, ...valid.map(file => ({ key: crypto.randomUUID(), kind: fileKind(file)!, file, url: URL.createObjectURL(file) }))]);
    dirty.current = true;
  };

  const makeCover = (key: string) => {
    setImages(previous => {
      const target = previous.find(item => item.key === key);
      if (!target) return previous;
      return [target, ...previous.filter(item => item.key !== key)];
    });
    dirty.current = true;
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (!name.trim()) { setError('人物・キャラの名前を入力してください。'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      const dimensions = [];
      const posters: { index: number; blob: Blob }[] = [];
      const imageOrder: ({ existingId: string } | { newIndex: number })[] = [];
      let newIndex = 0;

      for (const item of images) {
        if (item.file) {
          if (item.kind === 'video') {
            const { poster, ...metadata } = await inspectVideo(item.file);
            if (poster) posters.push({ index: newIndex, blob: poster });
            dimensions.push(metadata);
          } else {
            dimensions.push(await measureImage(item.file));
          }
          form.append('images', item.file);
          imageOrder.push({ newIndex });
          newIndex++;
        } else if (item.asset) {
          imageOrder.push({ existingId: item.asset.id });
        }
      }
      for (const poster of posters) form.append(`poster-${poster.index}`, poster.blob, `poster-${poster.index}.jpg`);

      const finalTags = [...new Set([...tags, ...tagInput.split(/[,、]/).map(item => item.trim()).filter(Boolean)])];
      form.append('data', JSON.stringify({
        name, summary, prompt, negativePrompt, model, conditions, profile, tags: finalTags, favorite,
        keepImageIds: images.filter(item => item.asset).map(item => item.asset!.id),
        change, roles: images.map(item => roles[item.key] ?? item.asset?.role ?? ''), imageOrder,
        dimensions,
      }));
      const result = await api<Character>(source ? `/characters/${source.id}` : '/characters', { method: source ? 'PATCH' : 'POST', body: form });
      notice(source ? '人物・キャラを更新しました' : '人物・キャラを保存しました');
      onSaved(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const modelCandidates = [...new Set([
    ...suggestedModels,
    ...library.characters.map(character => character.model).filter(Boolean),
    ...library.entries.map(entry => entry.model).filter(Boolean),
  ])];

  return <Modal title={source ? '人物・キャラを編集' : '新しい人物・キャラを追加'} eyebrow="KEEP YOUR CAST CONSISTENT" onClose={requestClose} className="character-editor-dialog" wide>
    <form onSubmit={save} onChange={() => { dirty.current = true; }}>
      <div className="editor-content">
        <div className="editor-media">
          <section className="upload-section">
            <div className="field-heading"><label>参照画像</label><span>{images.length} / 16</span></div>
            <div
              className={`upload-area ${drag ? 'dragging' : ''} ${images.length ? 'has-images' : ''}`}
              onDragOver={event => { event.preventDefault(); event.stopPropagation(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={event => { event.preventDefault(); event.stopPropagation(); setDrag(false); addFiles(Array.from(event.dataTransfer.files)); }}
            >
              {images.length > 0
                ? <div className="upload-previews">
                  {images.map((item, index) => (
                    <div key={item.key} className="upload-preview">
                      {item.asset
                        ? <AssetPreview asset={item.asset} title={item.asset.originalName} />
                        : item.kind === 'video'
                          ? <video src={item.url} muted playsInline preload="metadata" aria-label={item.file?.name} />
                          : <img src={item.url} alt={item.file?.name || '参照画像'} />}
                      <button
                        type="button"
                        className="upload-remove"
                        aria-label={`${index + 1}件目の参照画像を削除`}
                        onClick={() => { if (item.file) URL.revokeObjectURL(item.url); setImages(images.filter(other => other.key !== item.key)); dirty.current = true; }}
                      >
                        <X size={13} />
                      </button>
                      {index === 0
                        ? <span>{item.kind === 'video' && <Film size={10} />}代表</span>
                        : <button type="button" className="make-cover-button" aria-label={`${index + 1}件目を代表画像にする`} onClick={() => makeCover(item.key)}>代表に</button>}
                    </div>
                  ))}
                  {images.length < 16 && <button type="button" className="upload-add" aria-label="参照画像を追加" onClick={() => input.current?.click()}><Plus size={23} /></button>}
                </div>
                : <button className="upload-empty" type="button" onClick={() => input.current?.click()}>
                  <ImagePlus size={27} strokeWidth={1.4} />
                  <strong>参照画像をドロップ</strong>
                  <span>またはクリックして選択</span>
                </button>}
            </div>
            <input type="file" ref={input} hidden accept={mediaAccept} multiple onChange={event => { addFiles(Array.from(event.target.files || [])); event.target.value = ''; }} />
          </section>
          {images.length > 0 && <details className="advanced-fields">
            <summary>参照画像の役割</summary>
            <datalist id="roles">{['正面顔', '横顔', '体格', '衣装', '表情'].map(label => <option key={label}>{label}</option>)}</datalist>
            {images.map((item, i) => <label className="field" key={item.key}>{i + 1} · {item.asset?.originalName ?? item.file?.name}
              <input list="roles" maxLength={60} aria-label={'参照画像の役割 ' + (i + 1)} value={roles[item.key] ?? item.asset?.role ?? ''}
                onChange={e => setRoles({ ...roles, [item.key]: e.target.value })} placeholder="正面顔、衣装など" />
            </label>)}
          </details>}
          <p className="field-help">最初の画像が一覧の代表画像になります。正面・横顔・全身・表情集などをまとめて保管できます。</p>
          <div className="media-footnote">
            <ArrowUpFromLine size={14} />
            <span>端末内に原本をコピーして保存<br />画像：PNG / JPEG / WebP / GIF / AVIF · 32MBまで<br />動画：MP4 / MOV / WebM · 1GBまで</span>
          </div>
        </div>

        <div className="editor-fields">
          <label className="field">
            名前
            <input aria-label="名前" required autoFocus value={name} maxLength={200} onChange={event => setName(event.target.value)} placeholder="例：アオイ / Aoi" />
          </label>
          <label className="field">v{(source?.version ?? 0) + 1} の変更メモ
            <input aria-label="変更メモ" value={change} maxLength={400} onChange={e => setChange(e.target.value)} placeholder="例：正面顔の基準を更新" />
          </label>
          <label className="field">
            一言メモ・役割
            <input aria-label="一言メモ・役割" value={summary} maxLength={400} onChange={event => setSummary(event.target.value)} placeholder="例：20代女性・落ち着いた雰囲気・カフェ店員" />
          </label>
          <label className="field">
            固定プロンプト
            <textarea
              aria-label="固定プロンプト"
              className="prompt-textarea"
              rows={5}
              maxLength={100000}
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              placeholder="顔立ち・髪型・体型・雰囲気など、キャラを固定するためのプロンプトを入力。"
            />
          </label>
          <label className="field">
            キャラ設定・メモ
            <textarea
              aria-label="キャラ設定・メモ"
              rows={4}
              maxLength={100000}
              value={profile}
              onChange={event => setProfile(event.target.value)}
              placeholder={'年齢、性格、服装の傾向、世界観、口調など。\n必要なことだけ自由にメモできます。'}
            />
          </label>
          <div className="field">
            <label htmlFor="character-tag-input">タグ</label>
            <div className="tag-editor">
              {tags.map(tag => (
                <span className="tag editable" key={tag}>
                  {tag}
                  <button aria-label={`タグ「${tag}」を削除`} type="button" onClick={() => { setTags(tags.filter(value => value !== tag)); dirty.current = true; }}><X size={11} /></button>
                </span>
              ))}
              <input
                id="character-tag-input"
                value={tagInput}
                maxLength={80}
                onChange={event => setTagInput(event.target.value)}
                onKeyDown={event => { if ((event.key === 'Enter' || event.key === ',') && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(tagInput); } }}
                onBlur={() => { if (tagInput.trim()) addTag(tagInput); }}
                placeholder="入力してEnter"
              />
            </div>
            {allTags.length > 0 && <div className="tag-suggestions">{allTags.slice(0, 6).map(tag => <button type="button" key={tag} onClick={() => addTag(tag)}>+ {tag}</button>)}</div>}
          </div>
          <div className="field-row">
            <label className="field">
              主なモデル / バージョン
              <input aria-label="主なモデル / バージョン" list="character-model-options" value={model} maxLength={200} onChange={event => setModel(event.target.value)} placeholder="例：Midjourney / FLUX" />
              <datalist id="character-model-options">{modelCandidates.map(value => <option key={value} value={value} />)}</datalist>
            </label>
            <button type="button" className={`favorite-field ${favorite ? 'active' : ''}`} onClick={() => { setFavorite(!favorite); dirty.current = true; }}>
              <Star size={17} fill={favorite ? 'currentColor' : 'none'} />お気に入り
            </button>
          </div>
          <details className="advanced-fields" open={Boolean(negativePrompt || conditions)}>
            <summary>ネガティブプロンプト・固定用メモ <ChevronDown size={15} /></summary>
            <div className="advanced-content">
              <label className="field">
                ネガティブプロンプト
                <textarea aria-label="ネガティブプロンプト" value={negativePrompt} maxLength={50000} onChange={event => setNegativePrompt(event.target.value)} rows={3} placeholder="避けたい特徴や崩れなど（任意）" />
              </label>
              <label className="field">
                固定用メモ（LoRA・cref・シード等）
                <textarea aria-label="固定用メモ（LoRA・cref・シード等）" value={conditions} maxLength={20000} onChange={event => setConditions(event.target.value)} rows={3} placeholder={'使用するLoRA名、重み、--cref / --oref、シード値や運用のコツなど（任意）'} />
              </label>
            </div>
          </details>
        </div>
      </div>
      <footer className="modal-footer">
        {error && <p className="form-error" role="alert">{error}</p>}
        {source && onDelete && <IconButton label="人物・キャラを削除" onClick={onDelete}><Trash2 size={17} /></IconButton>}
        <span className="footer-hint">保存先：このMac</span>
        <button type="button" className="button" onClick={requestClose} disabled={busy}>キャンセル</button>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? <Busy label="保存中" /> : <><Plus size={17} />{source ? '変更を保存' : '人物・キャラを保存'}</>}
        </button>
      </footer>
    </form>
  </Modal>;
}
