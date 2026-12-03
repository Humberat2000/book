import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Columns,
  ExternalLink,
  Heart,
  KeyRound,
  Layers,
  Maximize2,
  Minimize2,
  Rows,
  SlidersHorizontal,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type { PixivIllustDetail, SiteId, UnifiedBook, UnifiedComment } from '../types/novel';
import { PixivBookmarkPopover } from './PixivBookmarkPopover';
import { PixivCommentsSection } from './PixivCommentsSection';
import { SafeRichText } from './SafeRichText';
import type { TagOrAuthorAction } from './TagActionPopover';

interface PixivIllustModalProps {
  illustId: string;
  inBookshelf: boolean;
  liked?: boolean;
  onClose: () => void;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onToggleLiked?: (book: UnifiedBook) => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onOpenAuthorProfile?: (source: SiteId, authorId: string, authorName: string) => void;
  onOpenSeries?: (workType: 'novel' | 'manga', seriesId: string) => void;
  onOpenSiteConfig?: (site: SiteId) => void;
  onRecordView?: (book: UnifiedBook) => void;
}

export function PixivIllustModal({
  illustId,
  inBookshelf,
  liked = false,
  onClose,
  onToggleBookshelf,
  onToggleLiked,
  onTriggerTagOrAuthor,
  onOpenAuthorProfile,
  onOpenSeries,
  onOpenSiteConfig,
  onRecordView,
}: PixivIllustModalProps) {
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<PixivIllustDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [viewLayout, setViewLayout] = useState<'strip' | 'paged'>('strip');
  const [currentPage, setCurrentPage] = useState(0);
  const [fitOriginal, setFitOriginal] = useState(false);

  const [inCloudShelf, setInCloudShelf] = useState(false);
  const [bookmarkRestrict, setBookmarkRestrict] = useState<'show' | 'hide'>('show');
  const [bookmarkTags, setBookmarkTags] = useState<string[]>([]);
  const [showBookmarkPopover, setShowBookmarkPopover] = useState(false);

  const [isLikedUpstream, setIsLikedUpstream] = useState(false);
  const [liking, setLiking] = useState(false);

  const [isFollowedAuthor, setIsFollowedAuthor] = useState(false);
  const [followingBusy, setFollowingBusy] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);

  const toUnifiedBook = (d: PixivIllustDetail): UnifiedBook => ({
    id: d.id,
    source: 'pixiv',
    sourceName: d.illustType === 1 ? 'Pixiv 漫画' : 'Pixiv 插画',
    workType: d.illustType === 1 ? 'manga' : 'illust',
    title: d.title,
    author: d.author,
    authorId: d.authorId,
    category: d.illustType === 1 ? '漫画' : '插画',
    tags: d.tags,
    summary: d.descriptionHtml.replace(/<[^>]+>/g, ' ').trim().slice(0, 140) || d.title,
    coverUrl: d.pages[0]?.thumbUrl || d.pages[0]?.regularUrl,
    pageCount: d.pageCount,
    favoriteCount: d.bookmarkCount,
    viewCount: d.viewCount,
    updatedAt: d.createdAt,
    seriesId: d.seriesId,
    seriesTitle: d.seriesTitle,
    aiType: d.aiType,
    isOriginal: d.isOriginal,
    bookmarkRestrict: d.bookmarkRestrict,
    bookmarkTags: d.bookmarkTags,
    sourcePath: `/artworks/${d.id}`,
    externalUrl: d.externalUrl,
  });

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    setCurrentPage(0);
    try {
      const res = await apiFetch(`/api/pixiv/illust/${encodeURIComponent(illustId)}`);
      const data: PixivIllustDetail & { error?: string } = await res.json();
      if (!res.ok && data.error) {
        throw new Error(data.error);
      }
      setDetail(data);
      setInCloudShelf(Boolean(data.inCloudBookshelf));
      setBookmarkRestrict(data.bookmarkRestrict === 'hide' ? 'hide' : 'show');
      setBookmarkTags(Array.isArray(data.bookmarkTags) ? data.bookmarkTags : []);
      setIsLikedUpstream(Boolean(data.isLiked));
      setIsFollowedAuthor(Boolean(data.isFollowedAuthor));
      if (!data.requiresLogin && data.id) {
        onRecordView?.(toUnifiedBook(data));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载插画与漫画详情失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail();
  }, [illustId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showBookmarkPopover) return;
      if (e.key === 'Escape') onClose();
      if (viewLayout === 'paged' && detail && detail.pages.length > 1) {
        if (e.key === 'ArrowLeft') setCurrentPage((p) => Math.max(0, p - 1));
        if (e.key === 'ArrowRight') setCurrentPage((p) => Math.min(detail.pages.length - 1, p + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, showBookmarkPopover, viewLayout, detail]);

  const handleQuickBookmark = async () => {
    if (!detail) return;
    setNotice(null);
    const bookObj = toUnifiedBook(detail);
    const isMarked = inBookshelf || inCloudShelf;
    const shouldAdd = !isMarked;

    if ((shouldAdd && !inBookshelf) || (!shouldAdd && inBookshelf)) {
      onToggleBookshelf(bookObj);
    }

    try {
      const res = await apiFetch('/api/interact/pixiv/favorite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: detail.id,
          workType: 'illust',
          action: shouldAdd ? 'add' : 'remove',
        }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setInCloudShelf(Boolean(d.inCloudBookshelf));
        setNotice(d.message || (d.inCloudBookshelf ? '已收藏至 Pixiv 云端' : '已取消收藏'));
      }
    } catch {
      setNotice('本地书架状态已更新');
    }
  };

  const handleLike = async () => {
    if (!detail || liking) return;
    setNotice(null);
    const bookObj = toUnifiedBook(detail);
    if (!isLikedUpstream) {
      setLiking(true);
      try {
        const res = await apiFetch('/api/interact/pixiv/like', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bookId: detail.id, workType: 'illust' }),
        });
        const d = await res.json();
        if (res.ok && d.ok) {
          setIsLikedUpstream(true);
          setNotice(d.message || '已发送「喜欢」');
          if (!liked && onToggleLiked) onToggleLiked(bookObj);
        } else {
          setNotice(d.message || '喜欢操作失败');
        }
      } catch {
        setNotice('喜欢请求失败');
      } finally {
        setLiking(false);
      }
    } else {
      onToggleLiked?.(bookObj);
    }
  };

  const handleFollowAuthor = async (restrict: 'show' | 'hide' = 'show') => {
    if (!detail?.authorId || followingBusy) return;
    setFollowingBusy(true);
    setNotice(null);
    try {
      const action = isFollowedAuthor ? 'unfollow' : 'follow';
      const res = await apiFetch('/api/interact/pixiv/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: detail.authorId,
          action,
          restrict,
        }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setIsFollowedAuthor(Boolean(d.isFollowed));
        setNotice(d.message);
      } else {
        setNotice(d.message || '关注操作失败');
      }
    } catch {
      setNotice('关注请求失败');
    } finally {
      setFollowingBusy(false);
    }
  };

  const handleAppendComments = (more: UnifiedComment[], hasMore: boolean, total?: number) => {
    setDetail((prev) => {
      if (!prev) return prev;
      const seen = new Set(prev.comments.map((c) => c.id));
      return {
        ...prev,
        comments: [...prev.comments, ...more.filter((c) => !seen.has(c.id))],
        commentsHasMore: hasMore,
        commentsTotal: typeof total === 'number' ? total : prev.commentsTotal,
      };
    });
  };

  const handleRemoveCommentLocally = (commentId: string) => {
    setDetail((prev) =>
      prev ? { ...prev, comments: prev.comments.filter((c) => c.id !== commentId) } : prev
    );
  };

  const pages = detail?.pages || [];
  const activePageObj = pages[currentPage] || pages[0];
  const isBookmarked = inBookshelf || inCloudShelf;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={detail?.title || 'Pixiv 插画与漫画阅读器'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 backdrop-blur-xs sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-[var(--accent-primary)] whitespace-nowrap shrink-0">
              {detail?.illustType === 1 ? 'Pixiv 漫画' : 'Pixiv 插画'}
            </span>
            {detail && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="truncate font-serif-reading text-sm font-semibold text-[var(--text-ink)]">
                  {detail.title}
                </span>
                <span className="font-mono-num text-xs text-[var(--text-muted)] whitespace-nowrap shrink-0">
                  ({detail.pageCount}P)
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {pages.length > 1 && (
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewLayout('strip')}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 whitespace-nowrap ${
                    viewLayout === 'strip'
                      ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Rows className="h-3 w-3" aria-hidden="true" />
                  <span>条漫下拉</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewLayout('paged')}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 whitespace-nowrap ${
                    viewLayout === 'paged'
                      ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Columns className="h-3 w-3" aria-hidden="true" />
                  <span>单页翻阅</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setFitOriginal((v) => !v)}
              title={fitOriginal ? '切换适应容器宽度' : '切换原图尺寸查看'}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap"
            >
              {fitOriginal ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{fitOriginal ? '适应宽度' : '原图比例'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭看图窗口"
              className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Main Scroll Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {loading ? (
            <div className="space-y-4">
              <div className="h-80 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
              <div className="h-24 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
            </div>
          ) : error ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
              <p className="text-sm text-[var(--text-ink)]">{error}</p>
              <button
                type="button"
                onClick={() => void loadDetail()}
                className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white dark:text-slate-950"
              >
                重新加载
              </button>
            </div>
          ) : detail?.requiresLogin ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
              <h3 className="font-serif-reading text-lg font-semibold text-[var(--text-ink)]">
                需要登录 Pixiv 后浏览高清插画与漫画原图
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {detail.challengeMessage || '请先在「书源与账号」绑定 PHPSESSID。'}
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
          ) : detail ? (
            <>
              {/* Image Canvas */}
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 sm:p-5">
                {viewLayout === 'paged' && activePageObj ? (
                  <div className="space-y-4">
                    <div className="flex justify-center overflow-x-auto">
                      <img
                        src={fitOriginal ? activePageObj.originalUrl : activePageObj.regularUrl}
                        alt={`${detail.title} - 第 ${currentPage + 1} 页`}
                        referrerPolicy="no-referrer"
                        className={
                          fitOriginal
                            ? 'max-w-none rounded-lg'
                            : 'max-h-[72vh] w-auto max-w-full rounded-lg object-contain'
                        }
                      />
                    </div>
                    {pages.length > 1 && (
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3 text-xs">
                        <button
                          type="button"
                          disabled={currentPage <= 0}
                          onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-ink)] disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                          <span>上一页</span>
                        </button>
                        <span className="font-mono-num text-[var(--text-muted)]">
                          第 {currentPage + 1} / {pages.length} 页（支持键盘 ← → 翻页）
                        </span>
                        <button
                          type="button"
                          disabled={currentPage >= pages.length - 1}
                          onClick={() => setCurrentPage((p) => Math.min(pages.length - 1, p + 1))}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 font-medium text-white disabled:opacity-40 dark:text-slate-950"
                        >
                          <span>下一页</span>
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    {pages.length > 1 && (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {pages.map((p, idx) => (
                          <button
                            key={p.page}
                            type="button"
                            onClick={() => setCurrentPage(idx)}
                            className={`relative h-16 w-12 shrink-0 cursor-pointer overflow-hidden rounded border transition-all ${
                              idx === currentPage
                                ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/40'
                                : 'border-[var(--border-hairline)] opacity-70 hover:opacity-100'
                            }`}
                          >
                            <img
                              src={p.thumbUrl || p.regularUrl}
                              alt={`P${idx + 1}`}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-4">
                    {pages.map((p, idx) => (
                      <figure key={p.page} className="w-full text-center">
                        <img
                          src={fitOriginal ? p.originalUrl : p.regularUrl}
                          alt={`${detail.title} - P${idx + 1}`}
                          loading={idx > 1 ? 'lazy' : undefined}
                          referrerPolicy="no-referrer"
                          className={
                            fitOriginal
                              ? 'mx-auto max-w-full rounded-lg'
                              : 'mx-auto max-h-[80vh] w-auto max-w-full rounded-lg object-contain'
                          }
                        />
                        {pages.length > 1 && (
                          <figcaption className="font-mono-num mt-1.5 text-[11px] text-[var(--text-muted)]">
                            P{idx + 1} / {pages.length}
                          </figcaption>
                        )}
                      </figure>
                    ))}
                  </div>
                )}
              </div>

              {/* Artwork Metadata & Actions */}
              <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {detail.xRestrict === 1 && (
                        <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                          R-18
                        </span>
                      )}
                      {detail.xRestrict === 2 && (
                        <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                          R-18G
                        </span>
                      )}
                      {detail.aiType === 2 && (
                        <span className="font-mono-num text-[var(--text-muted)]">AI 生成</span>
                      )}
                      {detail.seriesId && onOpenSeries && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenSeries('manga', detail.seriesId!);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                        >
                          <Layers className="h-3 w-3" aria-hidden="true" />
                          <span>连载系列：{detail.seriesTitle || `#${detail.seriesId}`}</span>
                        </button>
                      )}
                    </div>

                    <h2 className="font-serif-reading text-xl font-bold text-[var(--text-ink)]">
                      {detail.title}
                    </h2>

                    <div className="font-mono-num flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                      <span>{detail.bookmarkCount.toLocaleString()} 收藏</span>
                      <span aria-hidden="true">·</span>
                      <span>{detail.likeCount.toLocaleString()} 喜欢</span>
                      <span aria-hidden="true">·</span>
                      <span>{detail.viewCount.toLocaleString()} 浏览</span>
                      {detail.createdAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{detail.createdAt}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Author Card + Follow Button */}
                  <div className="flex items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
                    {detail.authorAvatar && (
                      <img
                        src={detail.authorAvatar}
                        alt={detail.author}
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 rounded-full object-cover"
                      />
                    )}
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenAuthorProfile && detail.authorId) {
                            onClose();
                            onOpenAuthorProfile('pixiv', detail.authorId, detail.author);
                          }
                        }}
                        className="cursor-pointer truncate text-sm font-medium text-[var(--text-ink)] hover:text-[var(--accent-primary)] hover:underline"
                      >
                        {detail.author}
                      </button>
                      <p className="text-[11px] text-[var(--text-muted)]">点击查看画师全部作品</p>
                    </div>
                    {detail.authorId && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={followingBusy}
                          onClick={() => void handleFollowAuthor('show')}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                            isFollowedAuthor
                              ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-ink)]'
                              : 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                          }`}
                        >
                          {isFollowedAuthor ? (
                            <>
                              <UserCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                              <span>已关注</span>
                            </>
                          ) : (
                            <>
                              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>关注</span>
                            </>
                          )}
                        </button>
                        {!isFollowedAuthor && (
                          <button
                            type="button"
                            disabled={followingBusy}
                            onClick={() => void handleFollowAuthor('hide')}
                            title="悄悄关注该画师（不公开显示在关注列表）"
                            className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap"
                          >
                            悄悄关注
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Toolbar */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleQuickBookmark()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                  >
                    {isBookmarked ? (
                      <>
                        <BookmarkCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                        <span>{inCloudShelf ? (bookmarkRestrict === 'hide' ? '已私密收藏' : '已公开收藏') : '已本地收藏'}</span>
                      </>
                    ) : (
                      <>
                        <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>收藏作品</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowBookmarkPopover(true)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>隐私/收藏标签</span>
                  </button>

                  <button
                    type="button"
                    disabled={liking}
                    onClick={() => void handleLike()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-rose-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Heart
                      className={`h-3.5 w-3.5 ${isLikedUpstream || liked ? 'fill-rose-500 text-rose-500' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isLikedUpstream ? '已喜欢（Pixiv）' : '喜欢'}</span>
                  </button>

                  <a
                    href={detail.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap"
                  >
                    <span>在 Pixiv 原站打开</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>

                {notice && <p className="text-xs text-[var(--accent-primary)]">{notice}</p>}

                {/* Tags */}
                {detail.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-[var(--text-muted)]">标签：</span>
                    {detail.tags.map((tag, idx) => (
                      <button
                        key={`${tag.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          onClose();
                          onTriggerTagOrAuthor({
                            kind: 'tag',
                            source: 'pixiv',
                            sourceName: 'Pixiv',
                            label: tag.name,
                            id: tag.id,
                          });
                        }}
                        className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                      >
                        #{tag.name}
                      </button>
                    ))}
                  </div>
                )}

                {detail.descriptionHtml && (
                  <SafeRichText
                    html={detail.descriptionHtml}
                    className="border-t border-[var(--border-hairline)] pt-3 text-xs leading-relaxed text-[var(--text-secondary)]"
                  />
                )}
              </div>

              {/* Comments Section */}
              <PixivCommentsSection
                bookId={detail.id}
                workType="illust"
                comments={detail.comments}
                commentsTotal={detail.commentsTotal}
                commentsHasMore={detail.commentsHasMore}
                canComment
                externalUrl={detail.externalUrl}
                onOpenAuthorProfile={(src, uid, uname) => {
                  onClose();
                  onOpenAuthorProfile?.(src, uid, uname);
                }}
                onCommentsUpdated={() => void loadDetail()}
                onAppendComments={handleAppendComments}
                onRemoveCommentLocally={handleRemoveCommentLocally}
              />
            </>
          ) : null}
        </div>
      </div>

      {showBookmarkPopover && detail && (
        <PixivBookmarkPopover
          bookId={detail.id}
          workType="illust"
          inCloudBookshelf={inCloudShelf}
          initialRestrict={bookmarkRestrict}
          initialTags={bookmarkTags}
          onClose={() => setShowBookmarkPopover(false)}
          onSaved={(res) => {
            setInCloudShelf(res.inCloudBookshelf);
            setBookmarkRestrict(res.bookmarkRestrict);
            setBookmarkTags(res.bookmarkTags);
            setNotice(res.message);
            const bookObj = toUnifiedBook(detail);
            if (res.inCloudBookshelf && !inBookshelf) {
              onToggleBookshelf(bookObj);
            } else if (!res.inCloudBookshelf && inBookshelf) {
              onToggleBookshelf(bookObj);
            }
          }}
        />
      )}
    </div>
  );
}
