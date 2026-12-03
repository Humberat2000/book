import { useEffect, useState } from 'react';
import { Bell, BellOff, BookOpen, ExternalLink, KeyRound, Layers, X } from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type {
  PixivSeriesDetail,
  SiteId,
  UnifiedBook,
  UnifiedChapterSummary,
} from '../types/novel';
import { BookCard } from './BookCard';
import type { TagOrAuthorAction } from './TagActionPopover';

interface PixivSeriesModalProps {
  workType: 'novel' | 'manga';
  seriesId: string;
  isInBookshelf: (source: SiteId, id: string) => boolean;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onOpenBook: (book: UnifiedBook) => void;
  onStartChapter: (book: UnifiedBook, chapter: UnifiedChapterSummary, chapters: UnifiedChapterSummary[]) => void;
  onOpenAuthorProfile?: (source: SiteId, authorId: string, authorName: string) => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onOpenSiteConfig?: (site: SiteId) => void;
  onClose: () => void;
}

export function PixivSeriesModal({
  workType,
  seriesId,
  isInBookshelf,
  onToggleBookshelf,
  onOpenBook,
  onStartChapter,
  onOpenAuthorProfile,
  onTriggerTagOrAuthor,
  onOpenSiteConfig,
  onClose,
}: PixivSeriesModalProps) {
  const [loading, setLoading] = useState(true);
  const [series, setSeries] = useState<PixivSeriesDetail | null>(null);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isWatched, setIsWatched] = useState(false);
  const [togglingWatch, setTogglingWatch] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSeries = async (targetPage = 1, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/pixiv/series/${workType}/${encodeURIComponent(seriesId)}?page=${targetPage}`
      );
      const data: PixivSeriesDetail & { error?: string } = await res.json();
      if (!res.ok && data.error) throw new Error(data.error);
      setPage(targetPage);
      setIsWatched(Boolean(data.isWatched));
      setSeries((prev) => {
        if (!append || !prev) return data;
        const seenWorks = new Set(prev.works.map((w) => w.id));
        const seenChaps = new Set(prev.chapters.map((c) => c.id));
        return {
          ...data,
          works: [...prev.works, ...data.works.filter((w) => !seenWorks.has(w.id))],
          chapters: [...prev.chapters, ...data.chapters.filter((c) => !seenChaps.has(c.id))],
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载系列详情失败');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadSeries(1, false);
  }, [workType, seriesId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleToggleWatch = async () => {
    if (togglingWatch) return;
    setTogglingWatch(true);
    setNotice(null);
    try {
      const action = isWatched ? 'unwatch' : 'watch';
      const res = await apiFetch('/api/interact/pixiv/watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId,
          workType,
          action,
        }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setIsWatched(Boolean(d.isWatched));
        setNotice(d.message);
      } else {
        setNotice(d.message || '更新追更状态失败');
      }
    } catch {
      setNotice('网络请求失败');
    } finally {
      setTogglingWatch(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={series?.title || 'Pixiv 连载系列'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
            <Layers className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <span>{workType === 'manga' ? 'Pixiv 漫画连载系列' : 'Pixiv 小说连载系列'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭系列专页"
            className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-7">
          {loading ? (
            <div className="space-y-4">
              <div className="h-28 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
              <div className="h-48 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-sm text-[var(--text-secondary)]">
              {error}
            </div>
          ) : series?.requiresLogin ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <p className="text-sm text-[var(--text-secondary)]">
                {series.message || '查看系列详情与追更状态需先登录 Pixiv 账号。'}
              </p>
              {onOpenSiteConfig && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSiteConfig('pixiv');
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white dark:text-slate-950"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>前往绑定 Pixiv 登录态</span>
                </button>
              )}
            </div>
          ) : series ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
                <div className="flex min-w-0 flex-1 items-start gap-4">
                  {series.coverUrl && (
                    <img
                      src={series.coverUrl}
                      alt={series.title}
                      referrerPolicy="no-referrer"
                      className="h-28 w-20 shrink-0 rounded-lg border border-[var(--border-hairline)] object-cover"
                    />
                  )}
                  <div className="min-w-0 space-y-1.5">
                    <h2 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
                      {series.title}
                    </h2>
                    <div className="font-mono-num flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                      {series.authorId && onOpenAuthorProfile ? (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenAuthorProfile('pixiv', series.authorId, series.author);
                          }}
                          className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline"
                        >
                          {series.author}
                        </button>
                      ) : (
                        <span>{series.author}</span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>共 {series.totalCount} 篇</span>
                      {series.totalWords ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>总计 {series.totalWords.toLocaleString()} 字</span>
                        </>
                      ) : null}
                      {series.readingTimeMinutes ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>约 {series.readingTimeMinutes} 分钟读完</span>
                        </>
                      ) : null}
                      {series.isFinished !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{series.isFinished ? '已完结' : '连载中'}</span>
                        </>
                      )}
                    </div>
                    {series.caption && (
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {series.caption}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={togglingWatch}
                    onClick={() => void handleToggleWatch()}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium whitespace-nowrap ${
                      isWatched
                        ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-ink)]'
                        : 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                    }`}
                  >
                    {isWatched ? (
                      <>
                        <BellOff className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                        <span>已追更（点击取消）</span>
                      </>
                    ) : (
                      <>
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>加入追更列表</span>
                      </>
                    )}
                  </button>

                  {workType === 'novel' && series.chapters.length > 0 && (() => {
                    const makeFallbackBook = (ch: UnifiedChapterSummary): UnifiedBook => ({
                      id: ch.id,
                      source: 'pixiv',
                      sourceName: 'Pixiv 小说',
                      workType: 'novel',
                      title: ch.title || series.title,
                      author: series.author,
                      authorId: series.authorId,
                      category: `系列 · ${series.title}`,
                      tags: series.tags,
                      summary: series.caption,
                      coverUrl: series.coverUrl,
                      seriesId: series.id,
                      seriesTitle: series.title,
                      sourcePath: ch.sourcePath || `/novel/show.php?id=${ch.id}`,
                      externalUrl: `https://www.pixiv.net/novel/show.php?id=${ch.id}`,
                    });
                    const firstChap = series.chapters[0];
                    const firstBook = series.works[0] || makeFallbackBook(firstChap);
                    const lastChap = series.chapters[series.chapters.length - 1];
                    const lastBook =
                      series.works[series.chapters.length - 1] ||
                      series.works[series.works.length - 1] ||
                      makeFallbackBook(lastChap);

                    return (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onStartChapter(lastBook, lastChap, series.chapters);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 dark:text-slate-950 whitespace-nowrap"
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>阅读最新话</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onStartChapter(firstBook, firstChap, series.chapters);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                        >
                          <span>从第一话读起</span>
                        </button>
                      </>
                    );
                  })()}

                  {workType === 'manga' && series.works.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenBook(series.works[series.works.length - 1]);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 dark:text-slate-950 whitespace-nowrap"
                      >
                        <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>看最新话</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenBook(series.works[0]);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                      >
                        <span>从第一话看起</span>
                      </button>
                    </>
                  )}

                  <a
                    href={series.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap"
                  >
                    <span>原站页面</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>

              {notice && <p className="text-xs text-[var(--accent-primary)]">{notice}</p>}

              {series.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {series.tags.map((t, idx) => (
                    <button
                      key={`${t.name}-${idx}`}
                      type="button"
                      onClick={() => {
                        onClose();
                        onTriggerTagOrAuthor({
                          kind: 'tag',
                          source: 'pixiv',
                          sourceName: 'Pixiv',
                          label: t.name,
                          id: t.id,
                        });
                      }}
                      className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)] hover:border-[var(--accent-primary)]"
                    >
                      #{t.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Ordered Episodes / Works */}
              {workType === 'novel' ? (
                <div className="space-y-3">
                  <h3 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                    连载话次目录（已加载 {series.chapters.length} 话）
                  </h3>
                  {series.chapters.length === 0 ? (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-muted)]">
                      该系列暂无可读取的话次目录。
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                      {series.chapters.map((ch, idx) => {
                        const workObj: UnifiedBook = series.works[idx] ||
                          series.works[0] || {
                            id: ch.id,
                            source: 'pixiv',
                            sourceName: 'Pixiv 小说',
                            workType: 'novel',
                            title: ch.title || series.title,
                            author: series.author,
                            authorId: series.authorId,
                            category: `系列 · ${series.title}`,
                            tags: series.tags,
                            summary: series.caption,
                            coverUrl: series.coverUrl,
                            seriesId: series.id,
                            seriesTitle: series.title,
                            sourcePath: ch.sourcePath || `/novel/show.php?id=${ch.id}`,
                            externalUrl: `https://www.pixiv.net/novel/show.php?id=${ch.id}`,
                          };
                        return (
                          <div
                            key={ch.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onStartChapter(workObj, ch, series.chapters);
                              }}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left hover:text-[var(--accent-primary)]"
                            >
                              <span className="font-mono-num w-8 shrink-0 text-[var(--text-muted)]">
                                #{ch.index}
                              </span>
                              <span className="font-serif-reading truncate text-sm font-medium text-[var(--text-ink)]">
                                {ch.title}
                              </span>
                            </button>
                            <div className="font-mono-num flex items-center gap-2.5 text-[var(--text-muted)] shrink-0">
                              {ch.wordCount ? <span>{ch.wordCount} 字</span> : null}
                              {ch.publishedAt && <span>{ch.publishedAt}</span>}
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onStartChapter(workObj, ch, series.chapters);
                                }}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--accent-primary)] px-2.5 py-1 font-sans text-xs font-medium text-white hover:opacity-90 dark:text-slate-950 whitespace-nowrap"
                              >
                                <BookOpen className="h-3 w-3" aria-hidden="true" />
                                <span>阅读</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenBook(workObj);
                                }}
                                className="cursor-pointer font-sans text-[var(--accent-primary)] hover:underline whitespace-nowrap"
                              >
                                详情
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <h3 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                    漫画连载话次（已加载 {series.works.length} 话）
                  </h3>
                  <div className="grid gap-4 md:grid-cols-2">
                    {series.works.map((w) => (
                      <BookCard
                        key={w.id}
                        book={w}
                        inBookshelf={isInBookshelf(w.source, w.id)}
                        onOpenBook={(b) => {
                          onClose();
                          onOpenBook(b);
                        }}
                        onToggleBookshelf={onToggleBookshelf}
                        onTriggerTagOrAuthor={(act) => {
                          onClose();
                          onTriggerTagOrAuthor(act);
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}

              {series.hasMore && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadSeries(page + 1, true)}
                    className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
                  >
                    {loadingMore ? '加载中...' : '加载更多话次'}
                  </button>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
