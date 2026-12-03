import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface ScrollableStripProps {
  children: ReactNode;
  /** On md+ viewports, wrap items cleanly instead of forcing horizontal scroll */
  wrapOnDesktop?: boolean;
  /** Optional expanded state controlled from parent (e.g., show all categories on mobile) */
  expanded?: boolean;
  className?: string;
}

export function ScrollableStrip({
  children,
  wrapOnDesktop = false,
  expanded = false,
  className = '',
}: ScrollableStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const checkScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(maxScroll - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    checkScroll();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => checkScroll());
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }
    window.addEventListener('resize', checkScroll);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', checkScroll);
    };
  }, [checkScroll, children, expanded, wrapOnDesktop]);

  const scrollByAmount = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const delta = Math.max(180, Math.floor(el.clientWidth * 0.65)) * dir;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className={`relative flex min-w-0 items-center ${className}`}>
      {canLeft && !expanded && (
        <button
          type="button"
          onClick={() => scrollByAmount(-1)}
          aria-label="向左滚动"
          className={`mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-xs hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] ${
            wrapOnDesktop ? 'md:hidden' : ''
          }`}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      <div
        ref={scrollerRef}
        onScroll={checkScroll}
        className={`no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 ${
          expanded
            ? 'flex-wrap overflow-visible'
            : wrapOnDesktop
              ? 'overflow-x-auto md:flex-wrap md:overflow-visible'
              : 'overflow-x-auto'
        }`}
      >
        {children}
      </div>

      {canRight && !expanded && (
        <button
          type="button"
          onClick={() => scrollByAmount(1)}
          aria-label="向右滚动"
          className={`ml-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-xs hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] ${
            wrapOnDesktop ? 'md:hidden' : ''
          }`}
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
