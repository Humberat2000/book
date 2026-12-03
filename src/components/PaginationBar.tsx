import { useEffect, useState } from 'react';

interface PaginationBarProps {
  currentPage: number;
  totalPages?: number;
  hasMore?: boolean;
  loading?: boolean;
  onPageChange: (nextPage: number) => void;
  summaryText?: string;
}

export function PaginationBar({
  currentPage,
  totalPages,
  hasMore = false,
  loading = false,
  onPageChange,
  summaryText,
}: PaginationBarProps) {
  const [jumpInput, setJumpInput] = useState('');

  useEffect(() => {
    setJumpInput('');
  }, [currentPage]);

  const knownTotalPages =
    typeof totalPages === 'number' && Number.isFinite(totalPages) && totalPages >= 1
      ? Math.floor(totalPages)
      : undefined;

  const canGoPrev = currentPage > 1 && !loading;
  const canGoNext =
    !loading && (knownTotalPages !== undefined ? currentPage < knownTotalPages : Boolean(hasMore));
  const canGoLast =
    !loading && knownTotalPages !== undefined && currentPage < knownTotalPages;

  // Build 5-page sliding window matching reference bar: [1] ... [w-2..w+2] ... [last]
  let windowStart = 1;
  let windowEnd = 1;
  if (knownTotalPages !== undefined) {
    if (knownTotalPages <= 7) {
      windowStart = 1;
      windowEnd = knownTotalPages;
    } else {
      windowStart = Math.max(1, currentPage - 2);
      windowEnd = Math.min(knownTotalPages, windowStart + 4);
      if (windowEnd - windowStart < 4) {
        windowStart = Math.max(1, windowEnd - 4);
      }
    }
  }

  const windowPages: number[] = [];
  if (knownTotalPages !== undefined) {
    for (let p = windowStart; p <= windowEnd; p += 1) {
      windowPages.push(p);
    }
  }

  const goTo = (target: number) => {
    if (loading) return;
    const bounded =
      knownTotalPages !== undefined
        ? Math.max(1, Math.min(knownTotalPages, Math.floor(target)))
        : Math.max(1, Math.floor(target));
    if (bounded === currentPage) return;
    onPageChange(bounded);
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(jumpInput.trim(), 10);
    if (Number.isNaN(parsed) || parsed < 1) return;
    goTo(parsed);
  };

  return (
    <nav
      aria-label="分页导航"
      className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-2.5 border-t border-[var(--border-hairline)] pt-5 text-xs"
    >
      {/* 上一页 */}
      <button
        type="button"
        disabled={!canGoPrev}
        onClick={() => goTo(currentPage - 1)}
        className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
      >
        上一页
      </button>

      {knownTotalPages !== undefined ? (
        <>
          {windowStart > 1 && (
            <button
              type="button"
              disabled={loading}
              onClick={() => goTo(1)}
              className="font-mono-num min-w-[34px] cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-center text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] whitespace-nowrap shrink-0"
            >
              1
            </button>
          )}

          {windowStart > 2 && (
            <span className="font-mono-num px-1 text-[var(--text-muted)] select-none" aria-hidden="true">
              ...
            </span>
          )}

          {windowPages.map((pageNum) => {
            const isActive = pageNum === currentPage;
            return (
              <button
                key={pageNum}
                type="button"
                disabled={loading}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => goTo(pageNum)}
                className={`font-mono-num min-w-[34px] cursor-pointer rounded-xl border px-2.5 py-1.5 text-center transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-ink)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]'
                }`}
              >
                {pageNum}
              </button>
            );
          })}

          {windowEnd < knownTotalPages - 1 && (
            <span className="font-mono-num px-1 text-[var(--text-muted)] select-none" aria-hidden="true">
              ...
            </span>
          )}

          {windowEnd < knownTotalPages && (
            <button
              type="button"
              disabled={loading}
              onClick={() => goTo(knownTotalPages)}
              className="font-mono-num min-w-[34px] cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-center text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] whitespace-nowrap shrink-0"
            >
              {knownTotalPages}
            </button>
          )}
        </>
      ) : (
        <>
          {currentPage > 2 && (
            <button
              type="button"
              disabled={loading}
              onClick={() => goTo(1)}
              className="font-mono-num min-w-[34px] cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-center text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] whitespace-nowrap shrink-0"
            >
              1
            </button>
          )}
          {currentPage > 3 && (
            <span className="font-mono-num px-1 text-[var(--text-muted)] select-none" aria-hidden="true">
              ...
            </span>
          )}
          {currentPage > 1 && (
            <button
              type="button"
              disabled={loading}
              onClick={() => goTo(currentPage - 1)}
              className="font-mono-num min-w-[34px] cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-center text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] whitespace-nowrap shrink-0"
            >
              {currentPage - 1}
            </button>
          )}
          <span
            aria-current="page"
            className="font-mono-num min-w-[34px] rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-2.5 py-1.5 text-center font-semibold text-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            {currentPage}
          </span>
        </>
      )}

      {/* 下一页 */}
      <button
        type="button"
        disabled={!canGoNext}
        onClick={() => goTo(currentPage + 1)}
        className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
      >
        下一页
      </button>

      {/* 末页 */}
      {knownTotalPages !== undefined && (
        <button
          type="button"
          disabled={!canGoLast}
          onClick={() => goTo(knownTotalPages)}
          className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          末页
        </button>
      )}

      {/* 共 N 页 + 到第 [ ] 页 */}
      <form
        onSubmit={handleJumpSubmit}
        className="font-mono-num flex max-w-full flex-wrap items-center justify-center gap-1.5 pl-1 text-[var(--text-secondary)]"
      >
        <span>
          {knownTotalPages !== undefined
            ? `共 ${knownTotalPages.toLocaleString()} 页`
            : summaryText || `第 ${currentPage} 页`}
        </span>
        <span className="ml-1">到第</span>
        <input
          type="number"
          min={1}
          max={knownTotalPages}
          inputMode="numeric"
          value={jumpInput}
          onChange={(e) => setJumpInput(e.target.value)}
          aria-label="跳转到指定页码"
          className="font-mono-num h-7 w-12 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 text-center text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
        />
        <span>页</span>
        <button
          type="submit"
          disabled={loading || !jumpInput.trim()}
          className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          跳转
        </button>
      </form>
    </nav>
  );
}
