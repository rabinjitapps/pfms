'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { InlineLoader } from './Spinner';

/**
 * Renders a long list in chunks. Show `visible` items, and put <LazySentinel />
 * after the list: as it scrolls into view, the next chunk is revealed.
 * The count resets to `pageSize` whenever `resetKey` changes (month, filter...).
 */
export function useLazyList(total: number, pageSize = 40, resetKey: unknown = '') {
  const [count, setCount] = useState(pageSize);

  useEffect(() => {
    setCount(pageSize);
  }, [resetKey, pageSize]);

  const hasMore = count < total;
  const loadMore = useCallback(() => setCount((c) => c + pageSize), [pageSize]);

  return { visible: Math.min(count, total), hasMore, loadMore };
}

export function LazySentinel({ hasMore, onVisible }: { hasMore: boolean; onVisible: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!hasMore || !el) return;
    // Fall back to showing everything where IntersectionObserver is missing.
    if (typeof IntersectionObserver === 'undefined') {
      onVisible();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onVisible();
      },
      { rootMargin: '300px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, onVisible]);

  if (!hasMore) return null;
  return (
    <div ref={ref}>
      <InlineLoader label="Loading more…" />
    </div>
  );
}

/** Drop-in replacement for `items.map(render)` that draws the list in chunks. */
export function LazyRows<T>({
  items,
  render,
  pageSize = 40,
  resetKey = '',
}: {
  items: T[];
  render: (item: T) => React.ReactNode;
  pageSize?: number;
  resetKey?: unknown;
}) {
  const lazy = useLazyList(items.length, pageSize, resetKey);
  return (
    <>
      {items.slice(0, lazy.visible).map((item) => render(item))}
      <LazySentinel hasMore={lazy.hasMore} onVisible={lazy.loadMore} />
    </>
  );
}
