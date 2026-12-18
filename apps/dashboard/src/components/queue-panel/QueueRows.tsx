import { memo, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export function focusQueueControl(list: HTMLElement | null, selector: string) {
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    const column = list?.closest(".dashboard-queue-column");
    const target = column?.querySelector<HTMLElement>(selector) ?? column?.querySelector<HTMLElement>(".queue-header-actions button");
    target?.focus();
  });
}

export const queueItemKey = (row: { sortKey: string }) => row.sortKey;
export const memberKey = (row: { id: string }) => row.id;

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

function RowContent<T>({ item, index, render }: { item: T; index: number; render: Props<T>["children"] }) {
  return render(item, index);
}

const VisibleRow = memo(RowContent) as typeof RowContent;

function WindowedRows<T>({ items, rowKey, selectedKey, children }: Props<T>) {
  const container = useRef<HTMLDivElement>(null);
  const getItemKey = useCallback((index: number) => {
    const item = items[index];
    return item === undefined ? index : rowKey(item);
  }, [items, rowKey]);
  const list = useVirtualizer({
    count: items.length,
    getScrollElement: () => container.current?.parentElement ?? null,
    getItemKey,
    estimateSize: () => 105,
    overscan: 6,
  });
  const index = useMemo(
    () => selectedKey === null ? -1 : items.findIndex(row => rowKey(row) === selectedKey),
    [items, rowKey, selectedKey],
  );
  useLayoutEffect(() => {
    if (index !== -1) list.scrollToIndex(index, { align: "auto" });
  }, [list, index, selectedKey]);
  return (
    <div ref={container} className="relative w-full" style={{ height: list.getTotalSize() }}>
      {list.getVirtualItems().map(row => {
        const item = items[row.index];
        if (item === undefined) return null;
        return (
          <div key={row.key} ref={list.measureElement} data-index={row.index}
            className="absolute inset-x-0 top-0 flow-root" style={{ transform: "translateY(" + row.start + "px)" }}>
            <VisibleRow item={item} index={row.index} render={children} />
          </div>
        );
      })}
    </div>
  );
}
