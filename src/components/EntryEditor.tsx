import { BlockEditor } from './Trials';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpFromLine, ImagePlus, Plus, X, ChevronDown, CornerDownRight, Star, Image as ImageIcon, Film, UserRound, Users, Sparkles } from 'lucide-react';
import type { Asset, Character, Entry, Library, Notice, MediaKind, VideoSettings } from '../types';
import { api, errorMessage, measureImage } from '../api';
import { Busy, AssetPreview, Modal } from './UI';
import { assetKind, entryKind, fileKind, fileTooLarge, inspectVideo, mediaAccept, defaultVideoSettings, videoModes } from '../media';

type UploadItem = { key: string; kind: MediaKind; file?: File; asset?: Asset; url: string };
export type EditorConfig = { entry?: Entry; parent?: Entry; character?: Character; files?: File[]; collectionId?: string; mediaType?: MediaKind };
const models = ['GPT Image 2.6', 'GPT Image 2.5', 'GPT Image 2', 'Midjourney', 'FLUX', 'Stable Diffusion', 'Adobe Firefly', 'Ideogram', 'その他'];
const videoModels = ['Kling', 'Runway', 'Veo', 'Luma', 'MiniMax', 'Pika', 'その他'];

function UploadArea({ title, items, setItems, type, onChange, onVideo }: { title: string; items: UploadItem[]; setItems: (items: UploadItem[]) => void; type: 'images' | 'references'; onChange: () => void; onVideo?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const limit = type === 'images' ? 16 : 8;
  const add = (files: File[]) => {
    const valid = files.filter(file => fileKind(file));
    if (valid.length !== files.length) { window.alert('画像（PNG・JPEG・WebP・GIF・AVIF）または動画（MP4・MOV・WebM）を選んでください。'); return; }
    if (items.length + valid.length > limit) { window.alert(`${title}は${limit}件まで追加できます。`); return; }
    if (valid.some(fileTooLarge)) { window.alert('画像は32MB、動画は1GBまでにしてください。'); return; }
    setItems([...items, ...valid.map(file => ({ key: crypto.randomUUID(), kind: fileKind(file)!, file, url: URL.createObjectURL(file) }))]);
    if (valid.some(file => fileKind(file) === 'video')) onVideo?.();
    onChange();
  };
  return <section className="upload-section"><div className="field-heading"><label>{title}</label><span>{items.length} / {limit}</span></div>
    <div className={`upload-area ${drag ? 'dragging' : ''} ${items.length ? 'has-images' : ''}`} onDragOver={event => { event.preventDefault(); event.stopPropagation(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); event.stopPropagation(); setDrag(false); add(Array.from(event.dataTransfer.files)); }}>
      {items.length > 0 ? <div className="upload-previews">{items.map((item, index) => <div key={item.key} className="upload-preview">{item.asset ? <AssetPreview asset={item.asset} title={item.asset.originalName} /> : item.kind === 'video' ? <video src={item.url} muted playsInline preload="metadata" aria-label={item.file?.name} /> : <img src={item.url} alt={item.file?.name || '追加画像'} />}<button type="button" aria-label={`${index + 1}件目の${title}を削除`} onClick={() => { if (item.file) URL.revokeObjectURL(item.url); setItems(items.filter(other => other.key !== item.key)); onChange(); }}><X size={13} /></button>{index === 0 && type === 'images' ? <span>{item.kind === 'video' && <Film size={10} />}カバー</span> : item.kind === 'video' && <span><Film size={10} />動画</span>}</div>)}{items.length < limit && <button type="button" className="upload-add" aria-label={`${title}を追加`} onClick={() => input.current?.click()}><Plus size={23} /></button>}</div> : <button className="upload-empty" type="button" onClick={() => input.current?.click()}>{type === 'images' ? <ImagePlus size={27} strokeWidth={1.4} /> : <ImageIcon size={23} strokeWidth={1.4} />}<strong>{type === 'images' ? '画像・動画をドロップ' : '参照画像・動画を追加'}</strong><span>またはクリックして選択</span></button>}
    </div><input type="file" ref={input} hidden accept={mediaAccept} multiple onChange={event => { add(Array.from(event.target.files || [])); event.target.value = ''; }} />
  </section>;
}

export function EntryEditor({ config, library, onClose, onSaved, notice }: { config: EditorConfig; library: Library; onClose: () => void; onSaved: (entry: Entry) => void; notice: Notice }) {
  const source = config.entry || config.parent;
  const presetCharacter = !source ? config.character : undefined;
  const [mediaType, setMediaType] = useState<MediaKind>(source ? entryKind(source) : config.files?.some(file => fileKind(file) === 'video') ? 'video' : config.mediaType || 'image');
  const [videoSettings, setVideoSettings] = useState<VideoSettings>(source?.videoSettings || defaultVideoSettings());
  const [negativePrompt, setNegativePrompt] = useState(source?.negativePrompt || presetCharacter?.negativePrompt || '');
  const [title, setTitle] = useState(config.entry?.title || (config.parent ? `${config.parent.title} の試行` : ''));
  const [plain, setPrompt] = useState(source?.prompt || presetCharacter?.prompt || '');
  const [blocks, setBlocks] = useState(source?.blocks ?? []);
  const prompt = blocks.length ? blocks.map(b => b.text.trim()).filter(Boolean).join('\n') : plain;
  const [characterVersions, setVersions] = useState<Record<string, number>>(source?.characterVersions ??
    (presetCharacter ? { [presetCharacter.id]: presetCharacter.version } : {}));
  const [model, setModel] = useState(source?.sourceKind === 'sample' ? '' : source?.model || presetCharacter?.model || '');
  const [collectionId, setCollection] = useState(source?.collectionId || config.collectionId || '');
  const [characterIds, setCharacterIds] = useState<string[]>(() => source?.characterIds || (presetCharacter ? [presetCharacter.id] : []));
  const [tags, setTags] = useState<string[]>(source?.tags || []);
  const [tagInput, setTagInput] = useState('');
  const [favorite, setFavorite] = useState(config.entry?.favorite || false);
  const [status, setStatus] = useState<Entry['status']>(config.entry?.status || 'unreviewed');
  const [observation, setObservation] = useState(config.entry?.observation || '');
  const [conditions, setConditions] = useState(source?.conditions || presetCharacter?.conditions || '');
  const [sourceKind, setSourceKind] = useState<Entry['sourceKind']>(config.entry?.sourceKind || 'own');
  const [sourceUrl, setSourceUrl] = useState(config.entry?.sourceUrl || '');
  const [images, setImages] = useState<UploadItem[]>(() => [
    ...(config.entry?.images || []).map(asset => ({ key: asset.id, kind: assetKind(asset), asset, url: asset.url })),
    ...(config.files || []).map(file => ({ key: crypto.randomUUID(), kind: fileKind(file) || 'image', file, url: URL.createObjectURL(file) })),
  ]);
  const [references, setReferences] = useState<UploadItem[]>(() => {
    const initialAssets = source ? source.references : (presetCharacter?.images.slice(0, 8) || []);
    return initialAssets.map(asset => ({ key: asset.id, kind: assetKind(asset), asset, url: asset.url }));
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(Boolean(config.files?.length));
  const uploads = useRef<UploadItem[]>([]); uploads.current = [...images, ...references];
  useEffect(() => () => { uploads.current.filter(item => item.file).forEach(item => URL.revokeObjectURL(item.url)); }, []);
  const requestClose = () => { if (!busy && (!dirty.current || window.confirm('入力中の内容を破棄して閉じますか？'))) onClose(); };
  const knownTags = useMemo(() => [...new Set(library.entries.flatMap(entry => entry.tags))], [library.entries]);
  const allTags = knownTags.filter(tag => !tags.includes(tag));
  const knownModels = useMemo(() => [...new Set([...(mediaType === 'video' ? videoModels : models),
    ...library.entries.map(entry => entry.model).filter(Boolean)])], [mediaType, library.entries]);
  const addTag = (value: string) => { const next = value.split(/[,、\n]/).map(tag => tag.trim()).filter(Boolean); setTags([...new Set([...tags, ...next])].slice(0, 40)); setTagInput(''); dirty.current = true; };
  const selectedCharacters = library.characters.filter(character => characterIds.includes(character.id))
    .map(c => c.history?.find(v => v.version === characterVersions[c.id]) ?? c);
  const missingCharacterPrompts = selectedCharacters.map(character => character.prompt.trim()).filter(value => value && !prompt.includes(value));
  const existingRefIds = new Set(references.map(item => item.asset?.id).filter(Boolean));
  const addableCharacterAssets = selectedCharacters.flatMap(character => character.images).filter((asset, index, list) => !existingRefIds.has(asset.id) && list.findIndex(item => item.id === asset.id) === index);

  function toggleCharacter(id: string) {
    setCharacterIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
    dirty.current = true;
  }
  function applyCharacterPrompts() {
    if (!missingCharacterPrompts.length) return;
    if (blocks.length) setBlocks([...blocks, { label: '人物の外見', text: missingCharacterPrompts.join('\n') }]);
    else setPrompt(previous => [previous.trim(), ...missingCharacterPrompts].filter(Boolean).join('\n\n'));
    dirty.current = true;
  }
  function applyCharacterReferences() {
    if (!addableCharacterAssets.length) return;
    const room = 8 - references.length;
    if (room <= 0) { notice('参照画像・動画は8件まで追加できます'); return; }
    const additions = addableCharacterAssets.slice(0, room).map(asset => ({ key: asset.id, kind: assetKind(asset), asset, url: asset.url }));
    setReferences(previous => [...previous, ...additions]);
    dirty.current = true;
  }

  async function save(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (!prompt.trim() && !images.length) { setError('画像・動画かプロンプトを追加してください。'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      const dimensions = [];
      const posters: { index: number; blob: Blob }[] = [];
      for (const [field, items] of [['images', images], ['references', references]] as const) {
        for (const item of items) if (item.file) {
          if (item.kind === 'video') {
            const { poster, ...metadata } = await inspectVideo(item.file);
            if (poster) posters.push({ index: dimensions.length, blob: poster });
            dimensions.push(metadata);
          } else dimensions.push(await measureImage(item.file));
          form.append(field, item.file);
        }
      }
      for (const poster of posters) form.append(`poster-${poster.index}`, poster.blob, `poster-${poster.index}.jpg`);
      form.append('data', JSON.stringify({ title, prompt, blocks, characterVersions, model, mediaType, videoSettings, negativePrompt, collectionId, characterIds, tags: [...new Set([...tags, ...tagInput.split(/[,、]/).map(tag => tag.trim()).filter(Boolean)])], favorite, status, observation, conditions, sourceKind, sourceUrl,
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
        {presetCharacter && <div className="parent-hint"><Users size={16} /><span>人物・キャラ：{presetCharacter.name}</span></div>}
        <UploadArea title="生成画像・動画" type="images" items={images} setItems={setImages} onChange={() => { dirty.current = true; }} onVideo={() => setMediaType('video')} />
        <p className="field-help">最初の素材がカバーになります。動画のサムネイル・長さ・解像度は自動取得します。プロンプトだけの保存もできます。</p>
        <UploadArea title="参照画像・動画" type="references" items={references} setItems={setReferences} onChange={() => { dirty.current = true; }} />
        <div className="media-footnote"><ArrowUpFromLine size={14} /><span>端末内に原本をコピーして保存<br />画像：PNG / JPEG / WebP / GIF / AVIF · 32MBまで<br />動画：MP4 / MOV / WebM · 1GBまで</span></div>
      </div><div className="editor-fields">
        {sourceKind === 'sample' && <div className="sample-disclaimer">表示確認用のサンプルです。写真素材と、説明用に作成したプロンプトを組み合わせています。</div>}
        <div className="media-type-picker" role="group" aria-label="メディアの種類"><button type="button" className={mediaType === 'image' ? 'selected' : ''} aria-pressed={mediaType === 'image'} disabled={images.some(item => item.kind === 'video')} title={images.some(item => item.kind === 'video') ? '動画を外すと画像に切り替えられます' : '画像の作例'} onClick={() => { setMediaType('image'); dirty.current = true; }}><ImageIcon size={16} />画像</button><button type="button" className={mediaType === 'video' ? 'selected' : ''} aria-pressed={mediaType === 'video'} onClick={() => { setMediaType('video'); dirty.current = true; }}><Film size={16} />動画</button></div>
        <label className="field">タイトル<input aria-label="タイトル" value={title} maxLength={200} onChange={event => setTitle(event.target.value)} placeholder="どんな作例ですか？" autoFocus /></label>
        <div className="field-row"><label className="field">モデル / バージョン<input aria-label="モデル / バージョン" list="model-options" value={model} maxLength={200} onChange={event => setModel(event.target.value)} placeholder={mediaType === 'video' ? '動画モデル名・バージョンを入力' : '例：GPT Image 2.6'} /><datalist id="model-options">{knownModels.map(name => <option key={name} value={name} />)}</datalist></label><label className="field">コレクション<select aria-label="コレクション" value={collectionId} onChange={event => setCollection(event.target.value)}><option value="">未整理の受け箱</option>{library.collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}</select></label></div>
        {library.characters.length > 0 && <div className="field character-picker-field">
          <div className="field-heading"><label>登場する人物・キャラ</label><span>{characterIds.length > 0 ? `${characterIds.length}名を選択中` : '複数選択できます'}</span></div>
          <div className="character-chip-picker" role="group" aria-label="登場する人物・キャラ">
            {library.characters.map(character => {
              const selected = characterIds.includes(character.id);
              const cover = character.images[0];
              return <button key={character.id} type="button" className={`character-chip ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => toggleCharacter(character.id)}>
                <span className="character-chip-avatar">{cover ? <AssetPreview asset={cover} title={character.name} /> : <UserRound size={14} />}</span>
                <span>{character.name}</span>
              </button>;
            })}
          </div>
          {library.characters.filter(c => characterIds.includes(c.id) && c.history?.length).map(c =>
            <label key={c.id} className="field">{c.name} の設定
              <select value={characterVersions[c.id] ?? c.version} onChange={e => setVersions({ ...characterVersions, [c.id]: Number(e.target.value) })}>
                {[c, ...(c.history ?? [])].map(v => <option key={v.version} value={v.version}>v{v.version} {v.change}</option>)}
              </select>
              <small>版を切り替えても入力済みの本文や画像は保持します。</small>
            </label>)}
          {(missingCharacterPrompts.length > 0 || (addableCharacterAssets.length > 0 && references.length < 8)) && <div className="character-quick-actions">
            {missingCharacterPrompts.length > 0 && <button type="button" className="text-button" onClick={applyCharacterPrompts}><Sparkles size={14} />固定プロンプトを挿入</button>}
            {addableCharacterAssets.length > 0 && references.length < 8 && <button type="button" className="text-button" onClick={applyCharacterReferences}><ImagePlus size={14} />参照画像を反映（+{Math.min(addableCharacterAssets.length, 8 - references.length)}）</button>}
          </div>}
        </div>}
        <button type="button" className="text-button" onClick={() => {
          dirty.current = true;
          if (blocks.length) { setPrompt(prompt); setBlocks([]); }
          else setBlocks([{ label: '本文', text: prompt }]);
        }}>{blocks.length ? '全文に統合して編集' : 'ブロックに分けて編集'}</button>
        {blocks.length ? <BlockEditor blocks={blocks} update={next => { dirty.current = true; setBlocks(next); }} /> :
        <label className="field">プロンプト<textarea aria-label="プロンプト" className="prompt-textarea" value={prompt} maxLength={100000} onChange={event => setPrompt(event.target.value)} placeholder="入力したプロンプトを、そのまま貼り付けてください。" rows={7} /></label>}
        {mediaType === 'video' && <section className="video-settings"><h3><Film size={15} />動画の生成条件</h3><div className="field-row"><label className="field">生成方式<select aria-label="生成方式" value={videoSettings.mode} onChange={event => setVideoSettings({ ...videoSettings, mode: event.target.value as VideoSettings['mode'] })}><option value="">未設定</option>{Object.entries(videoModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="field">音声<select aria-label="音声" value={videoSettings.audio} onChange={event => setVideoSettings({ ...videoSettings, audio: event.target.value as VideoSettings['audio'] })}><option value="unspecified">未指定</option><option value="on">あり</option><option value="off">なし</option></select></label></div><div className="field-row"><label className="field">指定秒数<input aria-label="指定秒数" type="number" min="0.1" max="3600" step="any" value={videoSettings.duration ?? ''} placeholder="例：5" onChange={event => setVideoSettings({ ...videoSettings, duration: event.target.value ? Number(event.target.value) : null })} /></label><label className="field">FPS<input aria-label="FPS" type="number" min="1" max="240" step="any" value={videoSettings.fps ?? ''} placeholder="例：24" onChange={event => setVideoSettings({ ...videoSettings, fps: event.target.value ? Number(event.target.value) : null })} /></label><label className="field">縦横比<input aria-label="縦横比" maxLength={40} value={videoSettings.aspectRatio} placeholder="16:9 / 9:16" onChange={event => setVideoSettings({ ...videoSettings, aspectRatio: event.target.value })} /></label></div></section>}
        <div className="field"><label htmlFor="tag-input">タグ</label><div className="tag-editor">{tags.map(tag => <span className="tag editable" key={tag}>{tag}<button aria-label={`タグ「${tag}」を削除`} type="button" onClick={() => { setTags(tags.filter(value => value !== tag)); dirty.current = true; }}><X size={11} /></button></span>)}<input id="tag-input" value={tagInput} maxLength={80} onChange={event => setTagInput(event.target.value)} onKeyDown={event => { if ((event.key === 'Enter' || event.key === ',') && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(tagInput); } }} onBlur={() => { if (tagInput.trim()) addTag(tagInput); }} placeholder="入力してEnter" /></div>{allTags.length > 0 && <div className="tag-suggestions">{allTags.slice(0, 6).map(tag => <button type="button" key={tag} onClick={() => addTag(tag)}>+ {tag}</button>)}</div>}</div>
        <div className="field-row"><label className="field">結果の評価<select aria-label="結果の評価" value={status} onChange={event => setStatus(event.target.value as Entry['status'])}><option value="unreviewed">未評価</option><option value="keep">採用</option><option value="retry">要改善</option></select></label><button type="button" className={`favorite-field ${favorite ? 'active' : ''}`} onClick={() => { setFavorite(!favorite); dirty.current = true; }}><Star size={17} fill={favorite ? 'currentColor' : 'none'} />お気に入り</button></div>
        <label className="field">観察・気づき<textarea aria-label="観察・気づき" value={observation} onChange={event => setObservation(event.target.value)} placeholder="良かったところ、崩れたところ、次に試したいこと。" rows={3} /></label>
        <details className="advanced-fields"><summary>生成条件・出典 <ChevronDown size={15} /></summary><div className="advanced-content"><label className="field">ネガティブプロンプト<textarea aria-label="ネガティブプロンプト" value={negativePrompt} maxLength={50000} onChange={event => setNegativePrompt(event.target.value)} rows={3} placeholder="避けたい表現・動きなど（任意）" /></label><label className="field">生成条件<textarea aria-label="生成条件" value={conditions} onChange={event => setConditions(event.target.value)} rows={3} placeholder={'サイズ、品質、シード、追加指示、使用したワークフローなど。\n分かる範囲で自由に記録できます。'} /></label><label className="field">作例の種類<select aria-label="作例の種類" value={sourceKind} onChange={event => setSourceKind(event.target.value as Entry['sourceKind'])}><option value="own">自分の生成記録</option><option value="found">見つけた作例 / 未検証</option>{sourceKind === 'sample' && <option value="sample">表示用サンプル</option>}</select></label><label className="field">出典URL<input aria-label="出典URL" type="url" value={sourceUrl} onChange={event => setSourceUrl(event.target.value)} placeholder="https://…" /></label></div></details>
      </div></div>
      <footer className="modal-footer">{error && <p className="form-error" role="alert">{error}</p>}<span className="footer-hint">保存先：このMac</span><button type="button" className="button" onClick={requestClose} disabled={busy}>キャンセル</button><button type="submit" className="button primary" disabled={busy}>{busy ? <Busy label="保存中" /> : <><Plus size={17} />{config.entry ? '変更を保存' : '作例を保存'}</>}</button></footer>
    </form>
  </Modal>;
}
