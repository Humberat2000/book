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
}

function formatWordCount(count?: number): string | null {
  if (!count || count <= 0) return null;
  if (count >= 10000) {
    return `${(count / 10000).toFixed(1)} 万字`;
  }
  return `${count} 字`;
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
  if (low === 'zh-cn' || low === 'zh') return '简体中文';
  if (low === 'zh-tw') return '繁體中文';
  if (low === 'ja') return '日本語';
  if (low === 'en') return 'English';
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
}: BookCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const words = formatWordCount(book.wordCount);
  const dateStr = formatRelativeDate(book.updatedAt);
  const workLang = formatWorkLanguage(book.extraMeta?.language);

  return (
    <article className="group flex gap-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 transition-colors duration-150 hover:border-[var(--text-muted)]/50">
      {!compact && (
        <button
          type="button"
          onClick={() => onOpenBook(book)}
          className="relative h-28 w-20 shrink-0 cursor-pointer overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
        >
          {book.coverUrl && !imgFailed ? (
            <img
              src={book.coverUrl}
              alt={book.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col justify-between p-2">
              <span className="truncate text-[10px] font-medium text-[var(--text-muted)]">
                {book.sourceName}
              </span>
              <span className="font-serif-reading line-clamp-3 text-xs font-semibold leading-snug text-[var(--text-ink)]">
                {book.title}
              </span>
            </div>
          )}
        </button>
      )}

      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div>
          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={() => onOpenBook(book)}
              className="font-serif-reading cursor-pointer text-left text-base font-semibold leading-snug text-[var(--text-ink)] transition-colors duration-150 group-hover:text-[var(--accent-primary)] line-clamp-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
            >
              {book.title}
            </button>

            <button
              type="button"
              onClick={() => onToggleBookshelf(book)}
              aria-label={inBookshelf ? '移出书架' : '加入书架'}
              title={inBookshelf ? '已在书架中' : '加入统一书架'}
              className={`shrink-0 cursor-pointer rounded-md p-1.5 transition-colors duration-150 ${
                inBookshelf
                  ? 'text-[var(--accent-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              {inBookshelf ? (
                <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Bookmark className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="font-mono-num mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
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
                className="cursor-pointer font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
              >
                {book.author}
              </button>
            ) : (
              <span>{book.author}</span>
            )}
            <span aria-hidden="true">·</span>
            <span>{book.sourceName}</span>
            {book.category && book.category !== book.sourceName && (
              <>
                <span aria-hidden="true">·</span>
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
                    className="cursor-pointer underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
                  >
                    {book.category}
                  </button>
                ) : (
                  <span>{book.category}</span>
                )}
              </>
            )}
            {words && (
              <>
                <span aria-hidden="true">·</span>
                <span>{words}</span>
              </>
            )}
            {book.pageCount && (book.workType === 'illust' || book.workType === 'manga') ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{book.pageCount}P</span>
              </>
            ) : null}
            {book.chapterCount ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{book.chapterCount} 章/页</span>
              </>
            ) : null}
            {typeof book.replyCount === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span>{book.replyCount} 回复</span>
              </>
            )}
            {typeof book.favoriteCount === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span>{book.favoriteCount} 收藏</span>
              </>
            )}
            {book.isFinished !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span>{book.isFinished ? '已完结' : '连载中'}</span>
              </>
            )}
            {book.bookmarkRestrict === 'hide' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--accent-primary)]">私密收藏</span>
              </>
            )}
            {book.aiType === 2 && (
              <>
                <span aria-hidden="true">·</span>
                <span>AI</span>
              </>
            )}
            {workLang && (
              <>
                <span aria-hidden="true">·</span>
                <span>{workLang}</span>
              </>
            )}
            {dateStr && (
              <>
                <span aria-hidden="true">·</span>
                <span>{dateStr}</span>
              </>
            )}
          </div>

          <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {book.summary}
          </p>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[var(--text-muted)]">
            {book.tags.length > 0 ? (
              book.tags.slice(0, 5).map((tag, idx) => (
                <span key={`${tag.name}-${idx}`} className="inline-flex items-center gap-2">
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  {onTriggerTagOrAuthor ? (
                    <button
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
                      className="cursor-pointer underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
                    >
                      #{tag.name}
                    </button>
                  ) : (
                    <span>#{tag.name}</span>
                  )}
                </span>
              ))
            ) : onTriggerTagOrAuthor && book.categoryId ? (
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
                className="cursor-pointer underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
              >
                {book.category}
              </button>
            ) : (
              <span className="truncate">{book.category}</span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
