import { useState } from 'react';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import type { UnifiedBook } from '../types/novel';
import type { TagOrAuthorAction } from './TagActionPopover';

interface BookCardProps {
  book: UnifiedBook;
  inBookshelf: boolean;
  onOpenBook: (book: UnifiedBook) => void;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onTriggerTagOrAuthor?: (action: TagOrAuthorAction) => void;
  compact?: boolean;
  rank?: number;
}

function formatWordCount(count?: number): string | null {
  if (!count || count <= 0) return null;
  if (count >= 10000) {
    return `${(count / 10000).toFixed(1)}万字`;
  }
  return `${count}字`;
}

function formatRelativeDate(raw?: string): string | null {
  if (!raw) return null;
  if (!raw.includes('T') && raw.length < 16) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function formatWorkLanguage(raw?: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const low = raw.trim().toLowerCase();
  if (low === 'zh-cn' || low === 'zh') return '简中';
  if (low === 'zh-tw') return '繁中';
  if (low === 'ja') return '日本語';
  if (low === 'en') return 'EN';
  if (low === 'ko') return '한국어';
  return raw;
}

export function BookCard({
  book,
  inBookshelf,
  onOpenBook,
  onToggleBookshelf,
  onTriggerTagOrAuthor,
  compact = false,
  rank,
}: BookCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  const words = formatWordCount(book.wordCount);
  const dateStr = formatRelativeDate(book.updatedAt);
  const workLang = formatWorkLanguage(book.extraMeta?.language);
  const isArtwork = book.workType === 'illust' || book.workType === 'manga';
  const showVisualShowcase = !compact && isArtwork && Boolean(book.coverUrl) && !imgFailed;

  const stats: string[] = [];
  if (words) stats.push(words);
  if (book.pageCount && isArtwork) stats.push(`${book.pageCount}P`);
  if (book.chapterCount) stats.push(`${book.chapterCount}章`);
  if (typeof book.replyCount === 'number') stats.push(`${book.replyCount}回`);
  if (typeof book.favoriteCount === 'number') stats.push(`${book.favoriteCount}藏`);
  if (book.isFinished !== undefined) stats.push(book.isFinished ? '完结' : '连载');
  if (book.bookmarkRestrict === 'hide') stats.push('私密');
  if (book.aiType === 2) stats.push('AI');
  if (workLang) stats.push(workLang);
  if (dateStr) stats.push(dateStr);

  const renderRankBadge = () => {
    if (typeof rank !== 'number') return null;
    const isTop = rank <= 3;
    return (
      <span
        className={`font-mono-num mr-1.5 inline-flex shrink-0 items-center justify-center rounded px-1.5 py-0.5 text-[11px] font-bold leading-none ${
          isTop
            ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
            : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
        }`}
      >
        {String(rank).padStart(2, '0')}
      </span>
    );
  };

  const renderMetadata = () => (
    <div className="mt-1.5 space-y-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--text-muted)]">
        {onTriggerTagOrAuthor && book.author ? (
          <button
            type="button"
            onClick={() =>
              onTriggerTagOrAuthor({
                kind: 'author',
                source: book.source,
                sourceName: book.sourceName,
                label: book.author,
                id: book.authorId,
              })
            }
            className="max-w-full cursor-pointer truncate font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
          >
            {book.author}
          </button>
        ) : (
          <span className="max-w-full truncate font-medium text-[var(--text-secondary)]">
            {book.author}
          </span>
        )}
        {book.category && book.category !== book.sourceName ? (
          <>
            <span aria-hidden="true" className="opacity-45">/</span>
            {onTriggerTagOrAuthor && book.categoryId ? (
              <button
                type="button"
                onClick={() =>
                  onTriggerTagOrAuthor({
                    kind: 'category',
                    source: book.source,
                    sourceName: book.sourceName,
                    label: book.category,
                    id: book.categoryId,
                  })
                }
                className="max-w-full cursor-pointer truncate underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
              >
                {book.category}
              </button>
            ) : (
              <span className="max-w-full truncate">{book.category}</span>
            )}
          </>
        ) : (
          <>
            <span aria-hidden="true" className="opacity-45">/</span>
            <span className="truncate">{book.sourceName}</span>
          </>
        )}
      </div>

      {stats.length > 0 && (
        <div className="font-mono-num flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
          {stats.map((s, idx) => (
            <span key={idx} className="whitespace-nowrap">
              {s}
            </span>
          ))}
        </div>
      )}
    </div>
  );

  const renderFooterTags = () => {
    const hasTags = book.tags.length > 0;
    if (!hasTags) return null;
    return (
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-[var(--border-hairline)]/70 pt-2.5 text-[11px] text-[var(--text-muted)]">
        {book.tags.slice(0, 4).map((tag, idx) =>
          onTriggerTagOrAuthor ? (
            <button
              key={`${tag.name}-${idx}`}
              type="button"
              onClick={() =>
                onTriggerTagOrAuthor({
                  kind: 'tag',
                  source: book.source,
                  sourceName: book.sourceName,
                  label: tag.name,
                  id: tag.id,
                })
              }
              className="max-w-full cursor-pointer break-all text-left underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
            >
              #{tag.name}
            </button>
          ) : (
            <span key={`${tag.name}-${idx}`} className="max-w-full break-all">
              #{tag.name}
            </span>
          )
        )}
      </div>
    );
  };

  if (showVisualShowcase) {
    return (
      <article className="group flex min-w-0 w-full max-w-full flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] transition-[border-color,box-shadow] duration-200 hover:border-[var(--text-muted)]/40 hover:shadow-[var(--shadow-hover)]">
        <button
          type="button"
          onClick={() => onOpenBook(book)}
          className="relative aspect-[4/3] w-full cursor-pointer overflow-hidden bg-[var(--bg-subtle)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
        >
          <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[var(--bg-subtle)] to-[var(--bg-canvas)] p-3">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">{book.sourceName}</span>
            <span className="font-serif-reading line-clamp-2 text-xs font-semibold text-[var(--text-ink)]">
              {book.title}
            </span>
          </div>
          <img
            src={book.coverUrl}
            alt={book.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgFailed(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-[transform,opacity] duration-300 group-hover:scale-[1.03] ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
          {typeof rank === 'number' && (
            <span
              className={`font-mono-num absolute top-2.5 left-2.5 rounded-md px-2 py-0.5 text-[11px] font-bold shadow-xs ${
                rank <= 3
                  ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                  : 'bg-black/65 text-white backdrop-blur-xs'
              }`}
            >
              {String(rank).padStart(2, '0')}
            </span>
          )}
          {book.pageCount && book.pageCount > 1 && (
            <span className="font-mono-num absolute right-2.5 bottom-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
              {book.pageCount}P
            </span>
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col justify-between p-3.5 sm:p-4">
          <div className="min-w-0">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenBook(book)}
                className="font-serif-reading min-w-0 flex-1 cursor-pointer break-words text-left text-sm font-semibold leading-snug text-[var(--text-ink)] transition-colors duration-150 group-hover:text-[var(--accent-primary)] line-clamp-2 sm:text-base"
              >
                {book.title}
              </button>
              <button
                type="button"
                onClick={() => onToggleBookshelf(book)}
                aria-label={inBookshelf ? '移出书架' : '加入书架'}
                className={`-mr-1 -mt-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 ${
                  inBookshelf
                    ? 'text-[var(--accent-primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                }`}
              >
                {inBookshelf ? (
                  <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Bookmark className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {renderMetadata()}
          </div>
          {renderFooterTags()}
        </div>
      </article>
    );
  }

  return (
    <article className="group flex min-w-0 w-full max-w-full flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--shadow-card)] transition-[border-color,box-shadow] duration-200 hover:border-[var(--text-muted)]/40 hover:shadow-[var(--shadow-hover)] sm:p-4">
      <div className="flex min-w-0 gap-3.5">
        {!compact && (
          <button
            type="button"
            onClick={() => onOpenBook(book)}
            className="relative h-24 w-16 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-left sm:h-28 sm:w-[74px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
          >
            <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[var(--bg-subtle)] to-[var(--bg-canvas)] p-2">
              <span className="truncate text-[10px] font-medium text-[var(--text-muted)]">
                {book.category || book.sourceName}
              </span>
              <span className="font-serif-reading line-clamp-3 break-words text-[11px] font-semibold leading-snug text-[var(--text-ink)]">
                {book.title}
              </span>
            </div>
            {book.coverUrl && !imgFailed && (
              <img
                src={book.coverUrl}
                alt={book.title}
                loading="lazy"
                referrerPolicy="no-referrer"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgFailed(true)}
                className={`absolute inset-0 h-full w-full object-cover transition-[transform,opacity] duration-300 group-hover:scale-[1.03] ${
                  imgLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}
          </button>
        )}

        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div className="min-w-0">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenBook(book)}
                className="font-serif-reading min-w-0 flex-1 cursor-pointer break-words text-left text-sm font-semibold leading-snug text-[var(--text-ink)] transition-colors duration-150 group-hover:text-[var(--accent-primary)] line-clamp-2 sm:text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
              >
                {renderRankBadge()}
                {book.title}
              </button>

              <button
                type="button"
                onClick={() => onToggleBookshelf(book)}
                aria-label={inBookshelf ? '移出书架' : '加入书架'}
                className={`-mr-1 -mt-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 ${
                  inBookshelf
                    ? 'text-[var(--accent-primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                }`}
              >
                {inBookshelf ? (
                  <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Bookmark className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {renderMetadata()}

            {book.summary && (
              <p className="mt-2 line-clamp-2 break-words text-xs leading-relaxed text-[var(--text-secondary)]">
                {book.summary}
              </p>
            )}
          </div>
        </div>
      </div>

      {renderFooterTags()}
    </article>
  );
}
