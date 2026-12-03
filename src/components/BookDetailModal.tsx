import { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  Bell,
  BellOff,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ExternalLink,
  Heart,
  KeyRound,
  Layers,
  MessageSquare,
  Send,
  SlidersHorizontal,
  ThumbsUp,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type {
  SiteId,
  UnifiedBook,
  UnifiedBookDetail,
  UnifiedChapterContent,
  UnifiedChapterSummary,
  UnifiedComment,
} from '../types/novel';
import { PixivBookmarkPopover } from './PixivBookmarkPopover';
import { PixivCommentsSection } from './PixivCommentsSection';
import { SafeRichText } from './SafeRichText';
import type { TagOrAuthorAction } from './TagActionPopover';

interface BookDetailModalProps {
  book: UnifiedBook;
  importedChapter?: UnifiedChapterContent;
  lastChapterId?: string;
  inBookshelf: boolean;
  liked?: boolean;
  onClose: () => void;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onToggleLiked?: (book: UnifiedBook) => void;
  onStartChapter: (book: UnifiedBook, chapter: UnifiedChapterSummary, chapters: UnifiedChapterSummary[]) => void;
  onOpenOriginalMode: (site: SiteId, path: string) => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onOpenAuthorProfile?: (source: SiteId, authorId: string, authorName: string) => void;
  onOpenSeries?: (workType: 'novel' | 'manga', seriesId: string) => void;
  onOpenSiteConfig?: (site: SiteId) => void;
}

function isKnownSite(source: string): source is SiteId {
  return source === 'pixiv' || source === 'chromaso' || source === 'alicesw';
}

export function BookDetailModal({
  book,
  importedChapter,
  lastChapterId,
  inBookshelf,
  liked = false,
  onClose,
  onToggleBookshelf,
  onToggleLiked,
  onStartChapter,
  onOpenOriginalMode,
  onTriggerTagOrAuthor,
  onOpenAuthorProfile,
  onOpenSeries,
  onOpenSiteConfig,
}: BookDetailModalProps) {
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<UnifiedBookDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [commentFeedback, setCommentFeedback] = useState<string | null>(null);
  const [cloudFavNotice, setCloudFavNotice] = useState<string | null>(null);
  const [inCloudShelf, setInCloudShelf] = useState(false);
  const [bookmarkRestrict, setBookmarkRestrict] = useState<'show' | 'hide'>('show');
  const [bookmarkTags, setBookmarkTags] = useState<string[]>([]);
  const [showBookmarkPopover, setShowBookmarkPopover] = useState(false);
  const [isFollowedAuthor, setIsFollowedAuthor] = useState(false);
  const [togglingFollow, setTogglingFollow] = useState(false);
  const [isWatchedSeries, setIsWatchedSeries] = useState(false);
  const [togglingWatch, setTogglingWatch] = useState(false);
  const [isLikedUpstream, setIsLikedUpstream] = useState(false);
  const [likingUpstream, setLikingUpstream] = useState(false);
  const [likedComments, setLikedComments] = useState<Record<string, boolean>>({});
  const [tocReversed, setTocReversed] = useState(false);
  const [commentPage, setCommentPage] = useState(1);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);

  const isLegacySource = !isKnownSite(book.source);

  const fetchDetail = async () => {
    setLoading(true);
    setError(null);
    setCommentPage(1);

    if (book.id.startsWith('local-')) {
      if (importedChapter) {
        setDetail({
          book,
          chapters: [
            {
              id: importedChapter.chapterId,
              index: 1,
              title: importedChapter.title,
              wordCount: importedChapter.wordCount,
              sourcePath: importedChapter.sourcePath,
            },
          ],
          comments: [],
          canComment: false,
        });
      } else {
        setError('该本地导入章节的离线缓存已被清理或未保存，请重新导入网页或 TXT 文件阅读。');
      }
      setLoading(false);
      return;
    }

    if (isLegacySource) {
      setError('该书架条目来自已下线的旧版书源，站内直连解析已停用，您仍可通过下方外部链接访问原网址或从书架清理。');
      setLoading(false);
      return;
    }

    try {
      const res = await apiFetch(
        `/api/book/${book.source}/${encodeURIComponent(book.id)}`
      );
      const data: UnifiedBookDetail & { error?: string } = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '加载作品详情失败');
      }
      setDetail(data);
      setInCloudShelf(Boolean(data.inCloudBookshelf));
      setBookmarkRestrict(data.bookmarkRestrict === 'hide' ? 'hide' : 'show');
      setBookmarkTags(Array.isArray(data.bookmarkTags) ? data.bookmarkTags : []);
      setIsLikedUpstream(Boolean(data.isLiked));
      setIsFollowedAuthor(Boolean(data.isFollowedAuthor));
      setIsWatchedSeries(Boolean(data.isWatchedSeries));
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络错误');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchDetail();
  }, [book.source, book.id, importedChapter]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || isLegacySource) return;
    setSubmittingComment(true);
    setCommentFeedback(null);
    try {
      const res = await apiFetch(`/api/interact/${book.source}/comment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          bookId: book.id,
          content: commentText.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setCommentFeedback(data.message || '发布成功');
        setCommentText('');
        void fetchDetail();
      } else {
        setCommentFeedback(data.message || '提交失败，请检查账号登录状态');
      }
    } catch {
      setCommentFeedback('网络请求失败');
    } finally {
      setSubmittingComment(false);
    }
  };

  const supportsCloudFavorite = book.source === 'alicesw' || book.source === 'pixiv';
  const isUnifiedBookmarked =
    inBookshelf || (supportsCloudFavorite && inCloudShelf);

  const handleUnifiedBookshelfToggle = async () => {
    setCloudFavNotice(null);
    const shouldAdd = !isUnifiedBookmarked;

    if (shouldAdd && !inBookshelf) {
      onToggleBookshelf(activeBook);
    } else if (!shouldAdd && inBookshelf) {
      onToggleBookshelf(activeBook);
    }

    if (activeBook.source !== 'alicesw' && activeBook.source !== 'pixiv') return;

    const cloudAction = shouldAdd ? 'add' : 'remove';
    try {
      const res = await apiFetch(`/api/interact/${activeBook.source}/favorite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bookId: activeBook.id, action: cloudAction }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setInCloudShelf(Boolean(data.inCloudBookshelf));
        const siteTitle = activeBook.source === 'pixiv' ? 'Pixiv 云端收藏' : '爱丽丝书屋云端书架';
        setCloudFavNotice(
          data.inCloudBookshelf ? `已收藏并同步至 ${siteTitle}` : `已从本地与 ${siteTitle}移出`
        );
      } else if (shouldAdd) {
        setCloudFavNotice(`已加入本地书架（在顶部「书源与账号」登录${activeBook.sourceName}后可自动同步云端）`);
      }
    } catch {
      if (shouldAdd) {
        setCloudFavNotice('已加入本地书架（云端同步暂不可用）');
      }
    }
  };

  const effectiveLiked = liked || isLikedUpstream;

  const handleUnifiedLike = async () => {
    setCloudFavNotice(null);
    if (activeBook.source === 'pixiv') {
      if (!isLikedUpstream && !likingUpstream) {
        setLikingUpstream(true);
        try {
          const res = await apiFetch('/api/interact/pixiv/like', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: activeBook.id }),
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            setIsLikedUpstream(true);
            setCloudFavNotice(data.message || '已向 Pixiv 作者发送「喜欢」');
            if (!liked && onToggleLiked) {
              onToggleLiked(activeBook);
            }
          } else {
            setCloudFavNotice(data.message || '发送喜欢失败，请确认 Pixiv 登录状态');
          }
        } catch {
          setCloudFavNotice('发送喜欢请求失败');
        } finally {
          setLikingUpstream(false);
        }
        return;
      }
      if (onToggleLiked) {
        onToggleLiked(activeBook);
      }
      return;
    }

    onToggleLiked?.(activeBook);
  };

  const handleLikeComment = async (commentId: string) => {
    if (book.source !== 'alicesw') return;
    const currentlyLiked = Boolean(likedComments[commentId]);
    try {
      const res = await apiFetch('/api/interact/alicesw/comment/like', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ commentId, liked: currentlyLiked }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setLikedComments((prev) => ({ ...prev, [commentId]: Boolean(data.liked) }));
        setDetail((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            comments: prev.comments.map((c) =>
              c.id === commentId
                ? { ...c, votes: (c.votes || 0) + (data.liked ? 1 : -1) }
                : c
            ),
          };
        });
      } else {
        setCommentFeedback(data.message || '请先登录爱丽丝书屋账号后再点赞');
      }
    } catch {
      // ignore
    }
  };

  const handleLoadMoreComments = async () => {
    if (loadingMoreComments || !detail?.commentsHasMore || isLegacySource) return;
    const nextPage = commentPage + 1;
    setLoadingMoreComments(true);
    try {
      const res = await apiFetch(
        `/api/comments/${book.source}/${encodeURIComponent(book.id)}?page=${nextPage}`
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data?.comments)) {
        setCommentPage(nextPage);
        setDetail((prev) => {
          if (!prev) return prev;
          const existingIds = new Set(prev.comments.map((c) => c.id));
          const merged = [
            ...prev.comments,
            ...data.comments.filter((c: { id: string }) => !existingIds.has(c.id)),
          ];
          return {
            ...prev,
            comments: merged,
            commentsTotal: typeof data.total === 'number' ? data.total : prev.commentsTotal,
            commentsHasMore: Boolean(data.hasMore),
          };
        });
      }
    } catch {
      // ignore
    } finally {
      setLoadingMoreComments(false);
    }
  };

  const handleTogglePixivFollow = async (restrict: 'show' | 'hide' = 'show') => {
    const authorId = detail?.book.authorId || book.authorId;
    if (!authorId || togglingFollow || book.source !== 'pixiv') return;
    setTogglingFollow(true);
    setCloudFavNotice(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: authorId,
          action: isFollowedAuthor ? 'unfollow' : 'follow',
          restrict,
        }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setIsFollowedAuthor(Boolean(d.isFollowed));
        setCloudFavNotice(d.message);
      } else {
        setCloudFavNotice(d.message || '关注操作失败');
      }
    } catch {
      setCloudFavNotice('关注请求失败');
    } finally {
      setTogglingFollow(false);
    }
  };

  const handleTogglePixivWatch = async () => {
    const sid = detail?.seriesId || book.seriesId;
    if (!sid || togglingWatch || book.source !== 'pixiv') return;
    setTogglingWatch(true);
    setCloudFavNotice(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId: sid,
          workType: 'novel',
          action: isWatchedSeries ? 'unwatch' : 'watch',
        }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setIsWatchedSeries(Boolean(d.isWatched));
        setCloudFavNotice(d.message);
      } else {
        setCloudFavNotice(d.message || '追更操作失败');
      }
    } catch {
      setCloudFavNotice('追更请求失败');
    } finally {
      setTogglingWatch(false);
    }
  };

  const handleAppendPixivComments = (more: UnifiedComment[], hasMore: boolean, total?: number) => {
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

  const handleRemovePixivCommentLocally = (commentId: string) => {
    setDetail((prev) =>
      prev ? { ...prev, comments: prev.comments.filter((c) => c.id !== commentId) } : prev
    );
  };

  const activeBook = detail?.book || book;
  const chapters = detail?.chapters || [];
  const displayedChapters = tocReversed ? [...chapters].reverse() : chapters;
  const resumeTarget =
    (lastChapterId && chapters.find((c) => c.id === lastChapterId)) ||
    chapters[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeBook.title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4">
          <span className="text-xs font-medium text-[var(--text-muted)]">
            {activeBook.sourceName} · 作品详情与目录
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情"
            className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-7">
          {loading ? (
            <div className="space-y-4">
              <div className="h-8 w-2/3 animate-pulse rounded bg-[var(--bg-subtle)]" />
              <div className="h-24 animate-pulse rounded bg-[var(--bg-subtle)]" />
              <div className="h-40 animate-pulse rounded bg-[var(--bg-subtle)]" />
            </div>
          ) : error ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <p className="text-sm text-[var(--text-ink)]">{error}</p>
              <div className="flex flex-wrap gap-2">
                {book.source === 'pixiv' ? (
                  <>
                    {onOpenSiteConfig && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSiteConfig('pixiv');
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>绑定 / 检查 Pixiv 登录</span>
                      </button>
                    )}
                    <a
                      href={book.externalUrl || `https://www.pixiv.net/novel/show.php?id=${encodeURIComponent(book.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                    >
                      <span>在 Pixiv 原站打开</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </>
                ) : isLegacySource ? (
                  book.externalUrl ? (
                    <a
                      href={book.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                    >
                      <span>在新标签页打开原网页</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : null
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenOriginalMode(book.source, book.sourcePath)}
                    className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                  >
                    在原站完整模式中查看
                  </button>
                )}
              </div>
            </div>
          ) : detail?.requiresLogin ? (
            <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
              <div className="space-y-1.5">
                <h2 className="font-serif-reading text-lg font-semibold text-[var(--text-ink)]">
                  需要登录 {activeBook.sourceName} 后查看作品详情
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {detail.challengeMessage || '请先在「书源与账号」绑定已登录的 Pixiv PHPSESSID，或通过跨端同步口令同步会话后阅读完整正文。'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {onOpenSiteConfig && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSiteConfig(activeBook.source);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>前往绑定 / 同步账号</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void fetchDetail()}
                  className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                >
                  已登录？刷新重试
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Title & Meta */}
              <div className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
                <h2 className="font-serif-reading text-2xl font-bold leading-snug text-[var(--text-ink)] [text-wrap:balance]">
                  {activeBook.title}
                </h2>
                <div className="font-mono-num flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span>
                    作者：
                    <button
                      type="button"
                      onClick={() =>
                        onTriggerTagOrAuthor({
                          kind: 'author',
                          source: activeBook.source,
                          sourceName: activeBook.sourceName,
                          label: activeBook.author || '佚名',
                          id: activeBook.authorId,
                        })
                      }
                      className="cursor-pointer font-medium text-[var(--accent-primary)] underline-offset-2 hover:underline"
                    >
                      {activeBook.author || '佚名'}
                    </button>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>来源：{activeBook.sourceName}</span>
                  {activeBook.category && (
                    <>
                      <span aria-hidden="true">·</span>
                      {activeBook.categoryId ? (
                        <button
                          type="button"
                          onClick={() =>
                            onTriggerTagOrAuthor({
                              kind: 'category',
                              source: activeBook.source,
                              sourceName: activeBook.sourceName,
                              label: activeBook.category,
                              id: activeBook.categoryId,
                            })
                          }
                          className="cursor-pointer underline-offset-2 hover:text-[var(--accent-primary)] hover:underline"
                        >
                          {activeBook.category}
                        </button>
                      ) : (
                        <span>{activeBook.category}</span>
                      )}
                    </>
                  )}
                  {chapters.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>共 {chapters.length} 章</span>
                    </>
                  )}
                  {activeBook.source === 'pixiv' && detail?.xRestrict ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {detail.xRestrict === 2 ? 'R-18G' : 'R-18'}
                      </span>
                    </>
                  ) : null}
                  {activeBook.source === 'pixiv' && detail?.aiType === 2 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>AI 辅助创作</span>
                    </>
                  )}
                </div>

                {activeBook.source === 'pixiv' && (detail?.seriesId || activeBook.seriesId) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {onOpenSeries && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSeries('novel', (detail?.seriesId || activeBook.seriesId)!);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                      >
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>所属系列：{detail?.seriesTitle || activeBook.seriesTitle || '进入系列目录'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={togglingWatch}
                      onClick={() => void handleTogglePixivWatch()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] disabled:opacity-50"
                    >
                      {isWatchedSeries ? (
                        <>
                          <BellOff className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                          <span>已追更系列</span>
                        </>
                      ) : (
                        <>
                          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>追更该系列</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {detail?.authorOnlySupported && (
                  <p className="inline-flex items-center gap-1.5 text-xs text-[var(--accent-primary)]">
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>已按正文章节与作者楼层智能分章，并自动过滤水楼、回复短评，附言并入章末</span>
                  </p>
                )}

                {activeBook.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
                    <span className="text-[var(--text-muted)]">标签：</span>
                    {activeBook.tags.map((tag, idx) => (
                      <button
                        key={`${tag.name}-${idx}`}
                        type="button"
                        onClick={() =>
                          onTriggerTagOrAuthor({
                            kind: 'tag',
                            source: activeBook.source,
                            sourceName: activeBook.sourceName,
                            label: tag.name,
                            id: tag.id,
                          })
                        }
                        className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                      >
                        #{tag.name}
                      </button>
                    ))}
                  </div>
                )}

                <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                  {activeBook.summary}
                </p>

                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  {resumeTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        onStartChapter(activeBook, resumeTarget, chapters)
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {lastChapterId ? '继续阅读' : '开始沉浸阅读'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleUnifiedBookshelfToggle()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                  >
                    {isUnifiedBookmarked ? (
                      <>
                        <BookmarkCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                        <span>
                          {supportsCloudFavorite && inCloudShelf
                            ? activeBook.source === 'pixiv' && bookmarkRestrict === 'hide'
                              ? '已私密收藏'
                              : '已收藏（含云端）'
                            : '已收藏至书架'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>收藏至书架</span>
                      </>
                    )}
                  </button>

                  {activeBook.source === 'pixiv' && (
                    <button
                      type="button"
                      onClick={() => setShowBookmarkPopover(true)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>隐私/标签</span>
                    </button>
                  )}

                  {(onToggleLiked || activeBook.source === 'pixiv') && (
                    <button
                      type="button"
                      disabled={likingUpstream}
                      onClick={() => void handleUnifiedLike()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-rose-400 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${effectiveLiked ? 'fill-rose-500 text-rose-500' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {likingUpstream
                          ? '发送中...'
                          : activeBook.source === 'pixiv'
                            ? isLikedUpstream
                              ? '已喜欢（Pixiv）'
                              : '喜欢（同步原站）'
                            : effectiveLiked
                              ? '已喜欢'
                              : '喜欢'}
                      </span>
                    </button>
                  )}

                  {activeBook.source === 'pixiv' && activeBook.authorId && (
                    <button
                      type="button"
                      disabled={togglingFollow}
                      onClick={() => void handleTogglePixivFollow('show')}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {isFollowedAuthor ? (
                        <>
                          <UserCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                          <span>已关注作者</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>关注作者</span>
                        </>
                      )}
                    </button>
                  )}

                  {activeBook.source === 'pixiv' && activeBook.externalUrl && (
                    <a
                      href={activeBook.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                    >
                      <span>原站页面</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>

                {cloudFavNotice && (
                  <p className="text-xs text-[var(--accent-primary)]">{cloudFavNotice}</p>
                )}
              </div>

              {/* Chapters List */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                    章节目录（{chapters.length}）
                  </h3>
                  {chapters.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setTocReversed((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                    >
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                      <span>{tocReversed ? '倒序（最新在前）' : '正序（首章在前）'}</span>
                    </button>
                  )}
                </div>
                {chapters.length === 0 ? (
                  detail?.challengeRequired ? (
                    <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {detail.challengeMessage || '当前无法直接解析目录，请检查站点登录或线路状态后重试。'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {onOpenSiteConfig && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenSiteConfig(activeBook.source);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                          >
                            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>检查书源与登录</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void fetchDetail()}
                          className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                        >
                          重新加载目录
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--text-muted)]">
                      暂无可解析的章节目录。
                    </p>
                  )
                ) : (
                  <div className="grid max-h-64 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {displayedChapters.map((ch) => {
                      const isLast = ch.id === lastChapterId;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() =>
                            onStartChapter(activeBook, ch, chapters)
                          }
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors duration-150 ${
                            isLast
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-medium text-[var(--text-ink)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-[var(--text-ink)]'
                          }`}
                        >
                          <span className="truncate">{ch.title}</span>
                          {ch.wordCount ? (
                            <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
                              {ch.wordCount}字
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Comments & Community Replies */}
              {!importedChapter && (
                activeBook.source === 'pixiv' ? (
                  <PixivCommentsSection
                    bookId={activeBook.id}
                    workType="novel"
                    comments={detail?.comments || []}
                    commentsTotal={detail?.commentsTotal}
                    commentsHasMore={detail?.commentsHasMore}
                    canComment={detail?.canComment}
                    externalUrl={activeBook.externalUrl}
                    onOpenAuthorProfile={onOpenAuthorProfile}
                    onCommentsUpdated={() => void fetchDetail()}
                    onAppendComments={handleAppendPixivComments}
                    onRemoveCommentLocally={handleRemovePixivCommentLocally}
                  />
                ) : (
                  <section className="space-y-4 border-t border-[var(--border-hairline)] pt-5">
                    <div className="flex items-center justify-between">
                      <h3 className="font-serif-reading inline-flex items-center gap-1.5 text-base font-semibold text-[var(--text-ink)]">
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        <span>
                          原站评论与互动（{detail?.commentsTotal ?? detail?.comments.length ?? 0}）
                        </span>
                      </h3>
                    </div>

                    {detail?.canComment && (
                      <form onSubmit={handleSubmitComment} className="space-y-2">
                        <textarea
                          rows={2}
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          placeholder={`向 ${activeBook.sourceName} 发表书评或回帖...`}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-[var(--text-muted)]">
                            {commentFeedback || ''}
                          </span>
                          <button
                            type="submit"
                            disabled={submittingComment || !commentText.trim()}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{submittingComment ? '发送中...' : '发布至原站'}</span>
                          </button>
                        </div>
                      </form>
                    )}

                    {detail?.comments && detail.comments.length > 0 ? (
                      <div className="space-y-3">
                        {detail.comments.map((c) => (
                          <div
                            key={c.id}
                            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                              <div className="flex items-center gap-2">
                                {c.avatarUrl && (
                                  <img
                                    src={c.avatarUrl}
                                    alt={c.author}
                                    referrerPolicy="no-referrer"
                                    className="h-5 w-5 rounded-full object-cover"
                                  />
                                )}
                                {c.floor ? <span>#{c.floor}</span> : null}
                                {c.authorId && onOpenAuthorProfile ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenAuthorProfile(activeBook.source, c.authorId!, c.author)}
                                    className="cursor-pointer font-medium text-[var(--text-ink)] hover:text-[var(--accent-primary)] hover:underline"
                                  >
                                    {c.author}
                                  </button>
                                ) : (
                                  <span className="font-medium text-[var(--text-ink)]">{c.author}</span>
                                )}
                                {c.isOp && (
                                  <span className="text-[11px] font-medium text-[var(--accent-primary)]">
                                    [楼主作者]
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-3">
                                {activeBook.source === 'alicesw' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleLikeComment(c.id)}
                                    className={`inline-flex cursor-pointer items-center gap-1 ${
                                      likedComments[c.id] ? 'text-[var(--accent-primary)]' : 'hover:text-[var(--text-ink)]'
                                    }`}
                                  >
                                    <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                                    <span className="font-mono-num">{c.votes || 0}</span>
                                  </button>
                                )}
                                <span>{c.createdAt}</span>
                              </div>
                            </div>
                            <SafeRichText
                              html={c.contentHtml}
                              className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]"
                            />
                          </div>
                        ))}
                        {detail.commentsHasMore && (
                          <div className="flex justify-center pt-1">
                            <button
                              type="button"
                              disabled={loadingMoreComments}
                              onClick={() => void handleLoadMoreComments()}
                              className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-1.5 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
                            >
                              {loadingMoreComments ? '加载中...' : '加载更多评论'}
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--text-muted)]">
                        暂无加载到评论记录。
                      </p>
                    )}
                  </section>
                )
              )}
            </>
          )}
        </div>
      </div>

      {showBookmarkPopover && (
        <PixivBookmarkPopover
          bookId={activeBook.id}
          workType="novel"
          inCloudBookshelf={inCloudShelf}
          initialRestrict={bookmarkRestrict}
          initialTags={bookmarkTags}
          onClose={() => setShowBookmarkPopover(false)}
          onSaved={(res) => {
            setInCloudShelf(res.inCloudBookshelf);
            setBookmarkRestrict(res.bookmarkRestrict);
            setBookmarkTags(res.bookmarkTags);
            setCloudFavNotice(res.message);
            if (res.inCloudBookshelf && !inBookshelf) {
              onToggleBookshelf(activeBook);
            } else if (!res.inCloudBookshelf && inBookshelf) {
              onToggleBookshelf(activeBook);
            }
          }}
        />
      )}
    </div>
  );
}
