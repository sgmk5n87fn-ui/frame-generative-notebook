import { useMemo, useState } from 'react';
import type { Entry, Block } from '../types';
import { EntryImage } from './UI';

function family(current: Entry, entries: Entry[]) {
  const byId = new Map<string, Entry>();
  const children = new Map<string, Entry[]>();
  for (const item of entries) {
    if (item.deletedAt) continue;
    byId.set(item.id, item);
    const group = children.get(item.parentId) ?? [];
    group.push(item);
    children.set(item.parentId, group);
  }
  const seen = new Set<string>();
  let root = current;
  while (byId.has(root.parentId) && !seen.has(root.id)) {
    seen.add(root.id);
    root = byId.get(root.parentId)!;
  }
  seen.clear();
  const result = [];
  const stack = [{ item: root, depth: 0 }];
  while (stack.length) {
    const node = stack.pop()!;
    if (seen.has(node.item.id)) continue;
    seen.add(node.item.id);
    result.push(node);
    for (const item of children.get(node.item.id) ?? []) stack.push({ item, depth: node.depth + 1 });
  }
  return result;
}

export function TrialTree({ entry, entries, open, compare }: {
  entry: Entry; entries: Entry[]; open: (id: string) => void; compare: (ids: string[]) => void;
}) {
  const nodes = useMemo(() => family(entry, entries), [entry, entries]);
  const [selected, setSelected] = useState([entry.id]);
  if (nodes.length < 2 || entry.deletedAt) return null;
  return <section className="detail-section">
    <div className="section-heading"><h3>試行ツリー</h3>
      <button className="text-button" disabled={selected.length !== 2} onClick={() => compare(selected)}>選んだ2件を比較</button>
    </div>
    <p className="field-help">先に選んだ作例が比較の基準になります。</p>
    <div className="trial-tree">{nodes.map(({ item, depth }) =>
      <div key={item.id} style={{ marginLeft: Math.min(depth, 8) * 16 }} data-current={entry.id === item.id}>
        <input type="checkbox" aria-label={item.title + 'を選択'} checked={selected.includes(item.id)}
          disabled={selected.length === 2 && !selected.includes(item.id)}
          onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
        <button onClick={() => open(item.id)}><EntryImage entry={item} /><span>{item.title}</span></button>
        {selected.includes(item.id) && <small>{selected[0] === item.id ? '基準' : '比較'}</small>}
      </div>)}</div>
  </section>;
}

const categories = ['本文', '人物の外見', '体格', '表情', '衣装', 'ポーズ', '背景', '照明', 'カメラ', '画風'];
export function BlockEditor({ blocks, update }: { blocks: Block[]; update: (next: Block[]) => void }) {
  return <div className="block-editor">
    <datalist id="block-categories">{categories.map(label => <option key={label}>{label}</option>)}</datalist>
    {blocks.map((block, i) => <div key={i}>
      <div className="section-heading">
        <input aria-label={'項目名 ' + (i + 1)} list="block-categories" maxLength={60} value={block.label}
          onChange={e => update(blocks.map((b, j) => j === i ? { ...b, label: e.target.value } : b))} />
        <button className="text-button" type="button" disabled={!i} onClick={() => {
          const next = blocks.slice();
          [next[i - 1], next[i]] = [next[i], next[i - 1]];
          update(next);
        }}>上へ</button>
        <button className="text-button" type="button" disabled={blocks.length === 1} onClick={() => update(blocks.filter((_, j) => j !== i))}>削除</button>
      </div>
      <textarea aria-label={'ブロック本文 ' + (i + 1)} rows={3} value={block.text} maxLength={100000}
        onChange={e => update(blocks.map((b, j) => j === i ? { ...b, text: e.target.value } : b))} />
    </div>)}
    <button type="button" className="text-button" disabled={blocks.length >= 32}
      onClick={() => update([...blocks, { label: categories.find(label => !blocks.some(b => b.label === label)) ?? '', text: '' }])}>＋ ブロックを追加</button>
  </div>;
}
