import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

type Props<T> = {
  items: T[];
  rowKey: (row: T) => string;
  selectedKey: string | null;
  children: (row: T, index: number) => ReactNode;
};

export function QueueRows<T>(props: Props<T>) {
  if (props.items.length <= 80) return <>{props.items.map(props.children)}</>;
  return <WindowedRows {...props} />;
}

function WindowedRows<T>({ items, rowKey, selectedKey, children }: Props<T>) {
  const container = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: items.length,
    getScrollElement: () => container.current?.parentElement ?? null,
    getItemKey: index => rowKey(items[index]),
    estimateSize: () => 105,
    overscan: 6,
  });
  const index = selectedKey === null ? -1 : items.findIndex(row => rowKey(row) === selectedKey);
  // Navigate even when the keyboard target or deep link is outside the DOM.
  useLayoutEffect(() => {
    if (index !== -1) list.scrollToIndex(index, { align: "auto" });
  }, [list, index, selectedKey]);
  return (
    <div ref={container} className="relative w-full" style={{ height: list.getTotalSize() }}>
      {list.getVirtualItems().map(row => (
        <div key={row.key} ref={list.measureElement} data-index={row.index}
          className="absolute inset-x-0 top-0 flow-root" style={{ transform: "translateY(" + row.start + "px)" }}>
          {children(items[row.index], row.index)}
        </div>
      ))}
    </div>
  );
}
