import { useEffect, useRef, useState } from 'react';
import { ArrowUpFromLine, ImagePlus, Plus, X, ChevronDown, CornerDownRight, Star, Image as ImageIcon } from 'lucide-react';
import type { Asset, Entry, Library, Notice } from '../types';
import { api, errorMessage, measureImage } from '../api';
import { Busy, IconButton, Modal } from './UI';

type UploadItem = { key: string; file?: File; asset?: Asset; url: string };
export type EditorConfig = { entry?: Entry; parent?: Entry; files?: File[]; collectionId?: string };
const models = ['GPT Image 2.6', 'GPT Image 2.5', 'GPT Image 2', 'Midjourney', 'FLUX', 'Stable Diffusion', 'Adobe Firefly', 'Ideogram', 'その他'];

function UploadArea({ title, items, setItems, type, onChange }: { title: string; items: UploadItem[]; setItems: (items: UploadItem[]) => void; type: 'images' | 'references'; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const limit = type === 'images' ? 16 : 8;
  const add = (files: File[]) => {
    const valid = files.filter(file => ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type));
    if (valid.length !== files.length) window.alert('PNG・JPEG・WebP・GIF・AVIFに対応しています。');
    if (items.length + valid.length > limit) { window.alert(`${title}は${limit}枚まで追加できます。`); return; }
    if (valid.some(file => file.size > 32 * 1024 * 1024)) { window.alert('画像は1枚32MBまでにしてください。'); return; }
    setItems([...items, ...valid.map(file => ({ key: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))]); onChange();
  };
  return <section className="upload-section"><div className="field-heading"><label>{title}</label><span>{items.length} / {limit}</span></div>
    <div className={`upload-area ${drag ? 'dragging' : ''} ${items.length ? 'has-images' : ''}`} onDragOver={event => { event.preventDefault(); event.stopPropagation(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); event.stopPropagation(); setDrag(false); add(Array.from(event.dataTransfer.files)); }}>
      {items.length > 0 ? <div className="upload-previews">{items.map((item, index) => <div key={item.key} className="upload-preview"><img src={item.url} alt={item.file?.name || item.asset?.originalName || '追加画像'} /><button type="button" aria-label={`${index + 1}枚目の${title}を削除`} onClick={() => { if (item.file) URL.revokeObjectURL(item.url); setItems(items.filter(other => other.key !== item.key)); onChange(); }}><X size={13} /></button>{index === 0 && type === 'images' && <span>カバー</span>}</div>)}{items.length < limit && <button type="button" className="upload-add" aria-label={`${title}を追加`} onClick={() => input.current?.click()}><Plus size={23} /></button>}</div> : <button className="upload-empty" type="button" onClick={() => input.current?.click()}>{type === 'images' ? <ImagePlus size={27} strokeWidth={1.4} /> : <ImageIcon size={23} strokeWidth={1.4} />}<strong>{type === 'images' ? '画像をドロップ' : '参照画像を追加'}</strong><span>またはクリックして選択</span></button>}
    </div><input type="file" ref={input} hidden accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple onChange={event => { add(Array.from(event.target.files || [])); event.target.value = ''; }} />
  </section>;
}

export function EntryEditor({ config, library, onClose, onSaved, notice }: { config: EditorConfig; library: Library; onClose: () => void; onSaved: (entry: Entry) => void; notice: Notice }) {
  const source = config.entry || config.parent;
  const [title, setTitle] = useState(config.entry?.title || (config.parent ? `${config.parent.title} の試行` : ''));
  const [prompt, setPrompt] = useState(source?.prompt || '');
  const [model, setModel] = useState(source?.sourceKind === 'sample' ? '' : source?.model || '');
  const [collectionId, setCollection] = useState(source?.collectionId || config.collectionId || '');
  const [tags, setTags] = useState<string[]>(source?.tags || []);
  const [tagInput, setTagInput] = useState('');
  const [favorite, setFavorite] = useState(config.entry?.favorite || false);
  const [status, setStatus] = useState<Entry['status']>(config.entry?.status || 'unreviewed');
  const [observation, setObservation] = useState(config.entry?.observation || '');
  const [conditions, setConditions] = useState(source?.conditions || '');
  const [sourceKind, setSourceKind] = useState<Entry['sourceKind']>(config.entry?.sourceKind || 'own');
  const [sourceUrl, setSourceUrl] = useState(config.entry?.sourceUrl || '');
  const [images, setImages] = useState<UploadItem[]>(() => [
    ...(config.entry?.images || []).map(asset => ({ key: asset.id, asset, url: asset.url })),
    ...(config.files || []).map(file => ({ key: crypto.randomUUID(), file, url: URL.createObjectURL(file) })),
  ]);
  const [references, setReferences] = useState<UploadItem[]>(() => (source?.references || []).map(asset => ({ key: asset.id, asset, url: asset.url })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(Boolean(config.files?.length));
  const uploads = useRef<UploadItem[]>([]); uploads.current = [...images, ...references];
  useEffect(() => () => { uploads.current.filter(item => item.file).forEach(item => URL.revokeObjectURL(item.url)); }, []);
  const requestClose = () => { if (!busy && (!dirty.current || window.confirm('入力中の内容を破棄して閉じますか？'))) onClose(); };
  const allTags = [...new Set(library.entries.flatMap(entry => entry.tags))].filter(tag => !tags.includes(tag));
  const addTag = (value: string) => { const next = value.split(/[,、\n]/).map(tag => tag.trim()).filter(Boolean); setTags([...new Set([...tags, ...next])].slice(0, 40)); setTagInput(''); dirty.current = true; };

  async function save(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (!prompt.trim() && !images.length) { setError('画像かプロンプトを追加してください。'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      const dimensions = [];
      for (const [field, items] of [['images', images], ['references', references]] as const) {
        for (const item of items) if (item.file) { dimensions.push(await measureImage(item.file)); form.append(field, item.file); }
      }
      form.append('data', JSON.stringify({ title, prompt, model, collectionId, tags: [...new Set([...tags, ...tagInput.split(/[,、]/).map(tag => tag.trim()).filter(Boolean)])], favorite, status, observation, conditions, sourceKind, sourceUrl,
        parentId: config.parent?.id || config.entry?.parentId || '',
        keepImageIds: images.filter(item => item.asset).map(item => item.asset!.id), keepReferenceIds: references.filter(item => item.asset).map(item => item.asset!.id), dimensions }));
      const result = await api<Entry>(config.entry ? `/entries/${config.entry.id}` : '/entries', { method: config.entry ? 'PATCH' : 'POST', body: form });
      notice(config.entry ? '作例を更新しました' : '作例を保存しました'); onSaved(result);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }

  return <Modal title={config.entry ? '作例を編集' : config.parent ? '複製して、新しく試す' : '新しい作例を保存'} eyebrow="CAPTURE YOUR PROCESS" onClose={requestClose} className="editor-dialog" wide>
    <form onSubmit={save} onChange={() => { dirty.current = true; }}>
      <div className="editor-content"><div className="editor-media">
        {config.parent && <div className="parent-hint"><CornerDownRight size={16} /><span>元の作例：{config.parent.title}</span></div>}
        <UploadArea title="生成画像" type="images" items={images} setItems={setImages} onChange={() => { dirty.current = true; }} />
        <p className="field-help">最初の1枚がカバーになります。画像なしで、プロンプトのアイデアだけ保存することもできます。</p>
        <UploadArea title="参照画像" type="references" items={references} setItems={setReferences} onChange={() => { dirty.current = true; }} />
        <div className="media-footnote"><ArrowUpFromLine size={14} /><span>端末内に原本をコピーして保存<br />PNG / JPEG / WebP / GIF / AVIF · 1枚32MBまで</span></div>
      </div><div className="editor-fields">
        {sourceKind === 'sample' && <div className="sample-disclaimer">表示確認用のサンプルです。写真素材と、説明用に作成したプロンプトを組み合わせています。</div>}
        <label className="field">タイトル<input aria-label="タイトル" value={title} maxLength={200} onChange={event => setTitle(event.target.value)} placeholder="どんな一枚ですか？" autoFocus /></label>
        <div className="field-row"><label className="field">モデル / バージョン<input aria-label="モデル / バージョン" list="model-options" value={model} maxLength={200} onChange={event => setModel(event.target.value)} placeholder="例：GPT Image 2.6" /><datalist id="model-options">{[...new Set([...models, ...library.entries.map(entry => entry.model).filter(Boolean)])].map(name => <option key={name} value={name} />)}</datalist></label><label className="field">コレクション<select aria-label="コレクション" value={collectionId} onChange={event => setCollection(event.target.value)}><option value="">未整理の受け箱</option>{library.collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}</select></label></div>
        <label className="field">プロンプト<textarea aria-label="プロンプト" className="prompt-textarea" value={prompt} maxLength={100000} onChange={event => setPrompt(event.target.value)} placeholder="入力したプロンプトを、そのまま貼り付けてください。" rows={7} /></label>
        <div className="field"><label htmlFor="tag-input">タグ</label><div className="tag-editor">{tags.map(tag => <span className="tag editable" key={tag}>{tag}<button aria-label={`タグ「${tag}」を削除`} type="button" onClick={() => { setTags(tags.filter(value => value !== tag)); dirty.current = true; }}><X size={11} /></button></span>)}<input id="tag-input" value={tagInput} maxLength={80} onChange={event => setTagInput(event.target.value)} onKeyDown={event => { if ((event.key === 'Enter' || event.key === ',') && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(tagInput); } }} onBlur={() => { if (tagInput.trim()) addTag(tagInput); }} placeholder="入力してEnter" /></div>{allTags.length > 0 && <div className="tag-suggestions">{allTags.slice(0, 6).map(tag => <button type="button" key={tag} onClick={() => addTag(tag)}>+ {tag}</button>)}</div>}</div>
        <div className="field-row"><label className="field">結果の評価<select aria-label="結果の評価" value={status} onChange={event => setStatus(event.target.value as Entry['status'])}><option value="unreviewed">未評価</option><option value="keep">採用</option><option value="retry">要改善</option></select></label><button type="button" className={`favorite-field ${favorite ? 'active' : ''}`} onClick={() => { setFavorite(!favorite); dirty.current = true; }}><Star size={17} fill={favorite ? 'currentColor' : 'none'} />お気に入り</button></div>
        <label className="field">観察・気づき<textarea aria-label="観察・気づき" value={observation} onChange={event => setObservation(event.target.value)} placeholder="良かったところ、崩れたところ、次に試したいこと。" rows={3} /></label>
        <details className="advanced-fields"><summary>生成条件・出典 <ChevronDown size={15} /></summary><div className="advanced-content"><label className="field">生成条件<textarea aria-label="生成条件" value={conditions} onChange={event => setConditions(event.target.value)} rows={3} placeholder={'サイズ、品質、シード、追加指示、使用したワークフローなど。\n分かる範囲で自由に記録できます。'} /></label><label className="field">作例の種類<select aria-label="作例の種類" value={sourceKind} onChange={event => setSourceKind(event.target.value as Entry['sourceKind'])}><option value="own">自分の生成記録</option><option value="found">見つけた作例 / 未検証</option>{sourceKind === 'sample' && <option value="sample">表示用サンプル</option>}</select></label><label className="field">出典URL<input aria-label="出典URL" type="url" value={sourceUrl} onChange={event => setSourceUrl(event.target.value)} placeholder="https://…" /></label></div></details>
      </div></div>
      <footer className="modal-footer">{error && <p className="form-error" role="alert">{error}</p>}<span className="footer-hint">保存先：このMac</span><button type="button" className="button" onClick={requestClose} disabled={busy}>キャンセル</button><button type="submit" className="button primary" disabled={busy}>{busy ? <Busy label="保存中" /> : <><Plus size={17} />{config.entry ? '変更を保存' : '作例を保存'}</>}</button></footer>
    </form>
  </Modal>;
}
