import { useEffect, useRef, useState } from 'react';
import type { Entry, Asset } from '../types';

export function useInspection() {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [mode, setMode] = useState<'side' | 'slider' | 'blink'>('side');
  const [split, setSplit] = useState(50);
  const [alternate, setAlternate] = useState(false);
  const [target, setTarget] = useState(1);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (mode !== 'blink') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || (event.target as HTMLElement)?.matches('input,select,textarea')) return;
      event.preventDefault();
      setAlternate(value => !value);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode]);

  const clamp = (value: number) => Math.max(-50 * (zoom - 1), Math.min(50 * (zoom - 1), value));
  const transform = 'translate(' + clamp(pan.x) + '%, ' + clamp(pan.y) + '%) scale(' + zoom + ')';
  function surface(asset: Asset, title: string, overlay?: Asset) {
    return <div className="inspect-surface" style={{ cursor: zoom > 1 ? 'grab' : 'zoom-in' }}
      onDoubleClick={e => {
        if (zoom > 1) { setZoom(1); setPan({ x: 0, y: 0 }); return; }
        const box = e.currentTarget.getBoundingClientRect();
        setZoom(3);
        setPan({ x: (0.5 - (e.clientX - box.left) / box.width) * 300, y: (0.5 - (e.clientY - box.top) / box.height) * 300 });
      }}
      onPointerDown={e => {
        if (zoom <= 1) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY };
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerMove={e => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const dx = (e.clientX - drag.current.x) / e.currentTarget.clientWidth * 100;
        const dy = (e.clientY - drag.current.y) / e.currentTarget.clientHeight * 100;
        drag.current = { x: e.clientX, y: e.clientY };
        setPan(p => ({ x: clamp(p.x + dx), y: clamp(p.y + dy) }));
      }}>
      <img src={asset.url} alt={title} draggable={false} style={{ transform }} />
      {overlay && <div className="inspect-overlay" style={{ clipPath: 'inset(0 0 0 ' + split + '%)' }}>
        <img src={overlay.url} alt={overlay.originalName} draggable={false} style={{ transform }} />
      </div>}
      {overlay && <i style={{ left: split + '%' }} />}
    </div>;
  }
  function controls(entries: Entry[], assets: Asset[]) {
    const second = entries[target] ? target : 1;
    return <>
      <div className="inspection-controls">
        <div className="inspection-modes">{(['side', 'slider', 'blink'] as const).map((value, i) =>
          <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{['並べる', 'スライダー', '交互表示'][i]}</button>)}</div>
        <label>同期ズーム <input type="range" aria-label="同期ズーム" min={1} max={8} step={0.25} value={zoom} onChange={e => setZoom(Number(e.target.value))} /> {zoom}×</label>
        <button className="text-button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>リセット</button>
        {mode !== 'side' && entries.length > 2 && <select aria-label="比較相手" value={second} onChange={e => setTarget(Number(e.target.value))}>
          {entries.slice(1).map((e, i) => <option key={e.id} value={i + 1}>{e.title}</option>)}
        </select>}
        {mode === 'blink' ? <button className="text-button" onClick={() => setAlternate(!alternate)}>切替（Space） · {alternate ? '比較' : '基準'}</button>
          : <small>ダブルクリックで部分拡大 · ドラッグで移動</small>}
      </div>
      {mode !== 'side' && <div className="inspection-stage">
        {mode === 'slider' ? <>
          {surface(assets[0], entries[0].title, assets[second])}
          <input type="range" min={0} max={100} aria-label="画像の境界" value={split} onChange={e => setSplit(Number(e.target.value))} />
        </> : surface(assets[alternate ? second : 0], entries[alternate ? second : 0].title)}
      </div>}
    </>;
  }
  return { surface, controls, mode };
}
