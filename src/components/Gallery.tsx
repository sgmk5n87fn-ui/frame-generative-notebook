import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type { Entry } from '../types';

type Props = { entries: Entry[]; layout: string; children: (entry: Entry) => ReactNode };

export function Gallery(props: Props) {
  if (props.entries.length > 60) return <WindowedGallery {...props} />;
  return <div className={'entry-gallery ' + (props.layout === 'list' ? 'list-layout' : '')}>
    {props.entries.map(props.children)}
  </div>;
}

function WindowedGallery({ entries, layout, children }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const list = layout === 'list';
  const rowClass = 'entry-gallery ' + (list ? 'list-layout' : '');
  const [geometry, setGeometry] = useState({ columns: 1, offset: 0, width: 0 });
  useLayoutEffect(() => {
    const element = container.current!;
    const measure = () => {
      const columns = list ? 1 : getComputedStyle(probe.current!).gridTemplateColumns.split(' ').length;
      const offset = Math.round(element.getBoundingClientRect().top + window.scrollY);
      const width = element.clientWidth;
      setGeometry(g => g.columns === columns && g.offset === offset && g.width === width ? g : { columns, offset, width });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(element.parentElement!);
    measure();
    return () => observer.disconnect();
  }, [list, entries]);
  const { columns, offset, width } = geometry;
  const virtual = useWindowVirtualizer({
    count: Math.ceil(entries.length / columns), estimateSize: () => list ? 152 : 450,
    overscan: 3, scrollMargin: offset,
  });
  useLayoutEffect(() => { virtual.measure(); }, [columns, width, list, virtual, entries]);
  return <div ref={container} style={{ position: 'relative', height: virtual.getTotalSize() }}>
    <div ref={probe} className={rowClass} style={{ visibility: 'hidden', height: 0 }} />
    {virtual.getVirtualItems().map(row =>
      <div key={row.key} ref={virtual.measureElement} data-index={row.index} className={rowClass}
        style={{ position: 'absolute', top: 0, width: '100%', paddingBottom: list ? 12 : 28, transform: 'translateY(' + (row.start - offset) + 'px)' }}>
        {entries.slice(row.index * columns, (row.index + 1) * columns).map(children)}
      </div>)}
  </div>;
}
