import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bell,
  BellOff,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  KeyRound,
  Layers,
  List,
  MessageSquare,
  Moon,
  Send,
  SlidersHorizontal,
  Sun,
  ThumbsUp,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type {
  ReaderSettings,
  SiteId,
  UnifiedBook,
  UnifiedChapterContent,
  UnifiedChapterSummary,
  UnifiedComment,
} from '../types/novel';
import { PixivBookmarkPopover } from './PixivBookmarkPopover';
import { PixivCommentsSection } from './PixivCommentsSection';
import { SafeRichText } from './SafeRichText';

interface ImmersiveReaderProps {
  book: UnifiedBook;
  initialChapterId: string;
  initialScrollPercent?: number;
  importedChapter?: UnifiedChapterContent;
  chapters: UnifiedChapterSummary[];
  settings: ReaderSettings;
  inBookshelf: boolean;
  liked?: boolean;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
  onToggleTheme: () => void;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onToggleLiked?: (book: UnifiedBook) => void;
  onProgress: (book: UnifiedBook, chapterId: string, chapterTitle: string, scrollPercent: number) => void;
  onOpenOriginalMode: (site: SiteId, path: string) => void;
  onOpenAuthorProfile?: (source: SiteId, authorId: string, authorName: string) => void;
  onOpenIllust?: (illustId: string) => void;
  onOpenSeries?: (workType: 'novel' | 'manga', seriesId: string) => void;
  onOpenSiteConfig?: (site: SiteId) => void;
  onClose: () => void;
}

export function ImmersiveReader({
  book,
  initialChapterId,
  initialScrollPercent = 0,
  importedChapter,
  chapters: initialChapters,
  settings,
  inBookshelf,
  liked = false,
  onUpdateSettings,
  onToggleTheme,
  onToggleBookshelf,
  onToggleLiked,
  onProgress,
  onOpenOriginalMode,
  onOpenAuthorProfile,
  onOpenIllust,
  onOpenSeries,
  onOpenSiteConfig,
  onClose,
}: ImmersiveReaderProps) {
  const [chapterId, setChapterId] = useState(initialChapterId);
  const [chapters, setChapters] = useState<UnifiedChapterSummary[]>(initialChapters);
  const [content, setContent] = useState<UnifiedChapterContent | null>(importedChapter || null);
  const [loading, setLoading] = useState(!importedChapter);
  const [error, setError] = useState<string | null>(null);
  const [showToc, setShowToc] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [scrollPercent, setScrollPercent] = useState(initialScrollPercent);
  const [commentText, setCommentText] = useState('');
  const [commentFeedback, setCommentFeedback] = useState<string | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [likedComments, setLikedComments] = useState<Record<string, boolean>>({});
  const [isLikedUpstream, setIsLikedUpstream] = useState(false);
  const [likingUpstream, setLikingUpstream] = useState(false);
  const [inCloudShelf, setInCloudShelf] = useState(false);
  const [bookmarkRestrict, setBookmarkRestrict] = useState<'show' | 'hide'>('show');
  const [bookmarkTags, setBookmarkTags] = useState<string[]>([]);
  const [showBookmarkPopover, setShowBookmarkPopover] = useState(false);
  const [isWatchedSeries, setIsWatchedSeries] = useState(false);
  const [togglingWatch, setTogglingWatch] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [tocReversed, setTocReversed] = useState(false);
  const [commentPage, setCommentPage] = useState(1);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const articleTopRef = useRef<HTMLDivElement | null>(null);
  const restoredInitialRef = useRef(false);
  const navDirRef = useRef<'next' | 'prev'>('next');
  const contentRef = useRef<UnifiedChapterContent | null>(content);
  contentRef.current = content;

  // Fetch TOC if opened directly from bookshelf/continue reading without full chapters list
  useEffect(() => {
    if (importedChapter || chapters.length > 0) return;
    apiFetch(`/api/book/${book.source}/${encodeURIComponent(book.id)}`)
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.chapters)) {
          setChapters(data.chapters);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [book.source, book.id, chapters.length, importedChapter]);

  const loadChapter = async (targetChapterId: string, authorOnlyParam: boolean) => {
    if (importedChapter && targetChapterId === importedChapter.chapterId) {
      setContent(importedChapter);
      setLoading(false);
      onProgress(book, targetChapterId, importedChapter.title, 0);
      return;
    }

    setLoading(true);
    setError(null);
    setCommentFeedback(null);
    setActionNotice(null);
    setCommentPage(1);
    const dir = navDirRef.current;
    navDirRef.current = 'next';
    try {
      const qs =
        book.source === 'chromaso'
          ? `?authorOnly=${authorOnlyParam ? '1' : '0'}&dir=${dir}`
          : '';
      const res = await apiFetch(
        `/api/chapter/${book.source}/${encodeURIComponent(book.id)}/${encodeURIComponent(targetChapterId)}${qs}`
      );
      const data: UnifiedChapterContent = await res.json();
      if (!res.ok) {
        throw new Error((data as unknown as { error?: string }).error || '章节加载失败');
      }
      setContent(data);
      setIsLikedUpstream(Boolean(data.isLiked));
      setInCloudShelf(Boolean(data.inCloudBookshelf));
      setBookmarkRestrict(data.bookmarkRestrict === 'hide' ? 'hide' : 'show');
      setBookmarkTags(Array.isArray(data.bookmarkTags) ? data.bookmarkTags : []);
      setIsWatchedSeries(Boolean(data.isWatchedSeries));
      const effectiveChapterId = data.chapterId || targetChapterId;
      const pctToSave =
        !restoredInitialRef.current && targetChapterId === initialChapterId && initialScrollPercent > 0
          ? initialScrollPercent
          : 0;
      onProgress(book, effectiveChapterId, data.title, pctToSave);

      if (!restoredInitialRef.current && targetChapterId === initialChapterId && initialScrollPercent > 2) {
        restoredInitialRef.current = true;
        setTimeout(() => {
          const docHeight = document.documentElement.scrollHeight - window.innerHeight;
          if (docHeight > 0) {
            window.scrollTo({
              top: Math.round((docHeight * initialScrollPercent) / 100),
              behavior: 'instant' as ScrollBehavior,
            });
          }
        }, 80);
      } else {
        restoredInitialRef.current = true;
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载章节失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadChapter(chapterId, settings.chromasoAuthorOnly);
  }, [book.source, book.id, chapterId, settings.chromasoAuthorOnly]);

  // Track scroll & periodically save real scrollPercent
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight > 0) {
        const pct = Math.min(100, Math.max(0, Math.round((scrollTop / docHeight) * 100)));
        setScrollPercent(pct);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          const current = contentRef.current;
          if (current) {
            onProgress(book, current.chapterId, current.title, pct);
          }
        }, 600);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [book, onProgress]);

  // Resolve prev / next from either API response or chapter directory
  const activeChapterId = content?.chapterId || chapterId;
  const currentIdx = chapters.findIndex((c) => c.id === activeChapterId);
  const prevId =
    content?.prevChapterId !== undefined
      ? content.prevChapterId
      : currentIdx > 0
        ? chapters[currentIdx - 1]?.id || null
        : null;
  const nextId =
    content?.nextChapterId !== undefined
      ? content.nextChapterId
      : currentIdx >= 0 && currentIdx < chapters.length - 1
        ? chapters[currentIdx + 1]?.id || null
        : null;

  const navigateToChapter = (targetId: string, dir: 'next' | 'prev' = 'next') => {
    navDirRef.current = dir;
    setChapterId(targetId);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft' && prevId) {
        navigateToChapter(prevId, 'prev');
      } else if (e.key === 'ArrowRight' && nextId) {
        navigateToChapter(nextId, 'next');
      } else if (e.key === 'Escape') {
        if (showToc) setShowToc(false);
        else if (showPrefs) setShowPrefs(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prevId, nextId, showToc, showPrefs, onClose]);

  const handleToggleReaderBookshelf = async () => {
    const nextInShelf = !inBookshelf;
    onToggleBookshelf(book);
    if (book.source !== 'alicesw' && book.source !== 'pixiv') return;
    try {
      const res = await apiFetch(`/api/interact/${book.source}/favorite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.id,
          action: nextInShelf ? 'add' : 'remove',
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setActionNotice(data.message || (nextInShelf ? '已同步云端收藏' : '已移出云端收藏'));
      }
    } catch {
      // keep local bookshelf toggle
    }
  };

  const handleLikePixivChapter = async () => {
    if (book.source !== 'pixiv') {
      onToggleLiked?.(book);
      return;
    }
    if (isLikedUpstream || likingUpstream) return;
    setLikingUpstream(true);
    try {
      const res = await apiFetch('/api/interact/pixiv/like', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookId: book.id }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setIsLikedUpstream(true);
        setActionNotice(data.message || '已向作者发送「喜欢」');
        if (!liked && onToggleLiked) onToggleLiked(book);
      } else {
        setActionNotice(data.message || '发送喜欢失败，请检查 Pixiv 登录状态');
      }
    } catch {
      setActionNotice('发送喜欢请求失败');
    } finally {
      setLikingUpstream(false);
    }
  };

  const handleToggleSeriesWatch = async () => {
    const sid = content?.seriesId || book.seriesId;
    if (!sid || togglingWatch || book.source !== 'pixiv') return;
    setTogglingWatch(true);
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
        setActionNotice(d.message);
      } else {
        setActionNotice(d.message || '追更操作失败');
      }
    } catch {
      setActionNotice('追更请求失败');
    } finally {
      setTogglingWatch(false);
    }
  };

  const handleAppendPixivComments = (more: UnifiedComment[], hasMore: boolean, total?: number) => {
    setContent((prev) => {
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
    setContent((prev) =>
      prev ? { ...prev, comments: prev.comments.filter((c) => c.id !== commentId) } : prev
    );
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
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
        setCommentFeedback(data.message || '发表成功');
        setCommentText('');
        void loadChapter(activeChapterId, settings.chromasoAuthorOnly);
      } else {
        setCommentFeedback(data.message || '提交失败，请检查该站登录状态');
      }
    } catch {
      setCommentFeedback('网络请求失败');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleLoadMoreComments = async () => {
    if (loadingMoreComments || !content?.commentsHasMore) return;
    const nextPage = commentPage + 1;
    setLoadingMoreComments(true);
    try {
      const res = await apiFetch(
        `/api/comments/${book.source}/${encodeURIComponent(book.id)}?page=${nextPage}`
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data?.comments)) {
        setCommentPage(nextPage);
        setContent((prev) => {
          if (!prev) return prev;
          const existingIds = new Set(prev.comments.map((c) => c.id));
          return {
            ...prev,
            comments: [
              ...prev.comments,
              ...data.comments.filter((c: { id: string }) => !existingIds.has(c.id)),
            ],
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

  const handleDownloadChapterTxt = () => {
    const target = importedChapter || content;
    if (!target) return;
    const textBody = [
      target.bookTitle,
      target.title,
      `作者：${target.author}`,
      '========================================',
      '',
      ...target.paragraphs,
    ].join('\n\n');
    const blob = new Blob([textBody], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${target.bookTitle || book.title || '小说正文'}-${target.title || '章节'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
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
        setContent((prev) => {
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

  const displayedChapters = tocReversed ? [...chapters].reverse() : chapters;

  const widthClass =
    settings.columnWidth === 'narrow'
      ? 'max-w-xl'
      : settings.columnWidth === 'wide'
        ? 'max-w-4xl'
        : 'max-w-2xl';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-ink)]">
      {/* Reading Progress Hairline */}
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-[var(--border-hairline)]">
        <div
          className="h-full bg-[var(--accent-primary)] transition-[width] duration-150"
          style={{ width: `${scrollPercent}%` }}
        />
      </div>

      {/* Minimalist Reader Top Bar */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>返回</span>
            </button>
            <div className="min-w-0">
              <p className="truncate text-xs text-[var(--text-muted)]">
                {book.sourceName} · {content?.bookTitle || book.title}
              </p>
              <h1 className="font-serif-reading truncate text-sm font-semibold text-[var(--text-ink)]">
                {content?.title || '正在载入章节...'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {book.source === 'chromaso' && (
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ chromasoAuthorOnly: !settings.chromasoAuthorOnly })
                }
                title={settings.chromasoAuthorOnly ? '当前仅看作者正文，点击可展开原帖评论' : '点击隐藏评论、仅看作者'}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  settings.chromasoAuthorOnly
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                }`}
              >
                {settings.chromasoAuthorOnly ? (
                  <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {settings.chromasoAuthorOnly ? '只看作者' : '作者+评论'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowToc(true)}
              title="章节目录"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
            >
              <List className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">目录</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPrefs((v) => !v)}
              title="阅读排版设置"
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                showPrefs
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">排版</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              title={settings.theme === 'light' ? '切换夜间深墨' : '切换日间纸墨'}
              className="cursor-pointer rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
            >
              {settings.theme === 'light' ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {book.source === 'pixiv' && (
              <button
                type="button"
                disabled={likingUpstream}
                onClick={() => void handleLikePixivChapter()}
                title={isLikedUpstream ? '已喜欢（Pixiv）' : '喜欢这篇 Pixiv 作品'}
                className="cursor-pointer rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-rose-500 disabled:opacity-50"
              >
                <Heart
                  className={`h-4 w-4 ${isLikedUpstream || liked ? 'fill-rose-500 text-rose-500' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleToggleReaderBookshelf()}
              title={inBookshelf ? '已在书架' : '加入书架'}
              className="cursor-pointer rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
            >
              {inBookshelf ? (
                <BookmarkCheck className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
              ) : (
                <Bookmark className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {importedChapter ? (
              <button
                type="button"
                onClick={handleDownloadChapterTxt}
                title="导出本章 TXT"
                className="cursor-pointer rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <a
                href={`/api/export/${book.source}/${encodeURIComponent(book.id)}/${encodeURIComponent(activeChapterId)}?authorOnly=${settings.chromasoAuthorOnly ? '1' : '0'}`}
                title="下载本章 TXT"
                className="cursor-pointer rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>

        {/* Typography & Theme Settings Panel */}
        {showPrefs && (
          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-4 sm:px-6">
            <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-muted)]">字体：</span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ fontFamily: 'serif' })}
                  className={`cursor-pointer rounded-md px-3 py-1 font-serif-reading ${
                    settings.fontFamily === 'serif'
                      ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                      : 'border border-[var(--border-hairline)] text-[var(--text-ink)]'
                  }`}
                >
                  典雅宋体
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ fontFamily: 'sans' })}
                  className={`cursor-pointer rounded-md px-3 py-1 font-sans-reading ${
                    settings.fontFamily === 'sans'
                      ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                      : 'border border-[var(--border-hairline)] text-[var(--text-ink)]'
                  }`}
                >
                  清晰黑体
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[var(--text-muted)]">字号：</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ fontSize: Math.max(14, settings.fontSize - 1) })
                  }
                  className="cursor-pointer rounded border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-ink)]"
                >
                  A-
                </button>
                <span className="font-mono-num w-8 text-center">{settings.fontSize}</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ fontSize: Math.min(26, settings.fontSize + 1) })
                  }
                  className="cursor-pointer rounded border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-ink)]"
                >
                  A+
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[var(--text-muted)]">行距：</span>
                {[1.65, 1.85, 2.05].map((lh) => (
                  <button
                    key={lh}
                    type="button"
                    onClick={() => onUpdateSettings({ lineHeight: lh })}
                    className={`font-mono-num cursor-pointer rounded-md px-2.5 py-1 ${
                      Math.abs(settings.lineHeight - lh) < 0.05
                        ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                        : 'border border-[var(--border-hairline)] text-[var(--text-ink)]'
                    }`}
                  >
                    {lh}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[var(--text-muted)]">版宽：</span>
                {(
                  [
                    { id: 'narrow', label: '窄栏' },
                    { id: 'medium', label: '适中' },
                    { id: 'wide', label: '宽栏' },
                  ] as const
                ).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onUpdateSettings({ columnWidth: w.id })}
                    className={`cursor-pointer rounded-md px-2.5 py-1 ${
                      settings.columnWidth === w.id
                        ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                        : 'border border-[var(--border-hairline)] text-[var(--text-ink)]'
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Reading Column */}
      <main ref={articleTopRef} className={`mx-auto ${widthClass} px-5 py-10 sm:px-8 sm:py-14`}>
        {actionNotice && (
          <div className="mb-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--accent-primary)]">
            {actionNotice}
          </div>
        )}

        {loading ? (
          <div className="space-y-5">
            <div className="h-9 w-3/4 animate-pulse rounded bg-[var(--bg-subtle)]" />
            <div className="h-4 w-1/3 animate-pulse rounded bg-[var(--bg-subtle)]" />
            <div className="space-y-3 pt-6">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-5 animate-pulse rounded bg-[var(--bg-subtle)]"
                  style={{ width: idx % 3 === 0 ? '88%' : '100%' }}
                />
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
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
                      <span>检查 Pixiv 登录设置</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadChapter(activeChapterId, settings.chromasoAuthorOnly)}
                    className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] whitespace-nowrap shrink-0"
                  >
                    重新加载本章
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    onOpenOriginalMode(book.source, content?.sourcePath || book.sourcePath)
                  }
                  className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white dark:text-slate-950"
                >
                  在原站完整模式中阅读
                </button>
              )}
            </div>
          </div>
        ) : content ? (
          <article>
            <header className="border-b border-[var(--border-hairline)] pb-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                <p>
                  {content.bookTitle} ·{' '}
                  {(content.authorId || book.authorId) && onOpenAuthorProfile ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenAuthorProfile(
                          book.source,
                          (content.authorId || book.authorId)!,
                          content.author
                        )
                      }
                      className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {content.author}
                    </button>
                  ) : (
                    <span>{content.author}</span>
                  )}
                  {content.wordCount ? ` · ${content.wordCount} 字` : ''}
                </p>

                {book.source === 'chromaso' && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ chromasoAuthorOnly: !settings.chromasoAuthorOnly })
                    }
                    className="cursor-pointer text-[var(--accent-primary)] hover:underline"
                  >
                    {settings.chromasoAuthorOnly
                      ? content.filteredReplyCount
                        ? `只看作者正文（已智能分章 · 过滤 ${content.filteredReplyCount} 条回复）`
                        : '只看作者正文（已智能分章）'
                      : '只看作者正文 · 已展开原帖评论'}
                  </button>
                )}
              </div>
              <h2 className="font-serif-reading mt-2 text-2xl font-bold leading-snug text-[var(--text-ink)] sm:text-3xl [text-wrap:balance]">
                {content.title}
              </h2>
              {book.source === 'pixiv' && content.seriesId && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {onOpenSeries && (
                    <button
                      type="button"
                      onClick={() => onOpenSeries('novel', content.seriesId!)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                    >
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>系列：{content.seriesTitle || content.bookTitle}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={togglingWatch}
                    onClick={() => void handleToggleSeriesWatch()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] disabled:opacity-50"
                  >
                    {isWatchedSeries ? (
                      <>
                        <BellOff className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                        <span>已追更</span>
                      </>
                    ) : (
                      <>
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>追更系列</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </header>

            {content.skippedPages && content.skippedPages.length > 0 && (
              <div className="mt-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--accent-soft)] px-4 py-2.5 text-xs text-[var(--text-ink)]">
                已自动为您跳过第 {content.skippedPages.join('、')} 页纯评论楼层，直达作者后续更新章节。
              </div>
            )}

            {content.authorNotes && content.canRead && (
              <div className="mt-6 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-ink)]">作者导语：</span>
                <span>{content.authorNotes}</span>
              </div>
            )}

            {!content.canRead ? (
              <div className="my-8 space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                  {content.lockReason || '当前章节暂无法直接读取正文，请完成对应站点账号登录后阅读。'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {book.source === 'chromaso' && settings.chromasoAuthorOnly && (
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ chromasoAuthorOnly: false })}
                      className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-ink)]"
                    >
                      显示本页全部楼层查看
                    </button>
                  )}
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
                          <span>绑定 / 同步 Pixiv 账号</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void loadChapter(activeChapterId, settings.chromasoAuthorOnly)}
                        className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] whitespace-nowrap shrink-0"
                      >
                        重新加载本章
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenOriginalMode(book.source, content.sourcePath)}
                      className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white dark:text-slate-950"
                    >
                      打开原站完整模式
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                className={`mt-8 space-y-5 ${
                  settings.fontFamily === 'serif' ? 'font-serif-reading' : 'font-sans-reading'
                }`}
                style={{
                  fontSize: `${settings.fontSize}px`,
                  lineHeight: settings.lineHeight,
                }}
              >
                {content.contentBlocks && content.contentBlocks.length > 0
                  ? content.contentBlocks.map((block, idx) => {
                      if (block.type === 'heading') {
                        return (
                          <h3
                            key={idx}
                            className="font-serif-reading pt-4 pb-1 text-xl font-bold text-[var(--text-ink)]"
                          >
                            {block.text}
                          </h3>
                        );
                      }
                      if (block.type === 'image') {
                        return (
                          <figure
                            key={idx}
                            className="my-6 flex flex-col items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
                          >
                            <img
                              src={block.url}
                              alt={block.caption || '小说正文插图'}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="max-h-[70vh] w-auto max-w-full rounded-lg object-contain"
                            />
                            <figcaption className="flex flex-wrap items-center justify-center gap-3 text-xs text-[var(--text-muted)]">
                              {block.caption && <span>{block.caption}</span>}
                              {block.illustId && onOpenIllust && (
                                <button
                                  type="button"
                                  onClick={() => onOpenIllust(block.illustId!)}
                                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                                >
                                  <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>在看图器查看原插画 #{block.illustId}</span>
                                </button>
                              )}
                            </figcaption>
                          </figure>
                        );
                      }
                      return (
                        <p key={idx} className="indent-[2em] text-[var(--text-ink)]">
                          {block.text}
                        </p>
                      );
                    })
                  : content.paragraphs.map((p, idx) => (
                      <p key={idx} className="indent-[2em] text-[var(--text-ink)]">
                        {p}
                      </p>
                    ))}
              </div>
            )}

            {/* Chapter Navigation Footer */}
            {!importedChapter && content.canRead && (
              <nav
                aria-label="章节切换"
                className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-hairline)] pt-8"
              >
                <button
                  type="button"
                  disabled={!prevId}
                  onClick={() => prevId && navigateToChapter(prevId, 'prev')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>上一章</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {book.source === 'pixiv' && (
                    <>
                      <button
                        type="button"
                        disabled={likingUpstream}
                        onClick={() => void handleLikePixivChapter()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium text-[var(--text-ink)] hover:border-rose-400 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Heart
                          className={`h-3.5 w-3.5 ${isLikedUpstream || liked ? 'fill-rose-500 text-rose-500' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{isLikedUpstream ? '已喜欢' : '喜欢'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowBookmarkPopover(true)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                      >
                        <BookmarkCheck className={`h-3.5 w-3.5 ${inCloudShelf ? 'text-[var(--accent-primary)]' : ''}`} aria-hidden="true" />
                        <span>{inCloudShelf ? '编辑收藏/隐私' : '收藏标签'}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowToc(true)}
                    className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                  >
                    章节目录
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!nextId}
                  onClick={() => nextId && navigateToChapter(nextId, 'next')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 dark:text-slate-950"
                >
                  <span>下一章</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </nav>
            )}

            {/* Comments & Community Replies */}
            {!importedChapter && content.canRead && (
              book.source === 'pixiv' ? (
                <div className="mt-10">
                  <PixivCommentsSection
                    bookId={content.chapterId.split(':')[0] || book.id}
                    workType="novel"
                    comments={content.comments}
                    commentsTotal={content.commentsTotal}
                    commentsHasMore={content.commentsHasMore}
                    canComment
                    externalUrl={book.externalUrl || `https://www.pixiv.net/novel/show.php?id=${encodeURIComponent(book.id)}`}
                    onOpenAuthorProfile={onOpenAuthorProfile}
                    onCommentsUpdated={() => void loadChapter(activeChapterId, settings.chromasoAuthorOnly)}
                    onAppendComments={handleAppendPixivComments}
                    onRemoveCommentLocally={handleRemovePixivCommentLocally}
                  />
                </div>
              ) : (
                <section className="mt-12 space-y-4 border-t border-[var(--border-hairline)] pt-8">
                  {book.source === 'chromaso' && settings.chromasoAuthorOnly ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {content.filteredReplyCount
                            ? `已开启「只看作者」纯净阅读，已过滤水楼与 ${content.filteredReplyCount} 条回复短评`
                            : '已开启「只看作者」纯净阅读，已按正文章节切分并隐藏非作者回复'}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ chromasoAuthorOnly: false })}
                        className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline"
                      >
                        查看原帖评论
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-serif-reading inline-flex items-center gap-1.5 text-base font-semibold text-[var(--text-ink)]">
                          <MessageSquare className="h-4 w-4" aria-hidden="true" />
                          <span>
                            本章评论与互动（{content.commentsTotal ?? content.comments.length}）
                          </span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => onOpenOriginalMode(book.source, content.sourcePath)}
                          className="cursor-pointer text-xs text-[var(--accent-primary)] hover:underline"
                        >
                          前往原站互动
                        </button>
                      </div>

                      <form onSubmit={handleSubmitComment} className="space-y-2">
                        <textarea
                          rows={2}
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          placeholder={`向 ${book.sourceName} 提交书评或回帖...`}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                        />
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-[var(--text-muted)]">
                            {commentFeedback || ''}
                          </span>
                          <button
                            type="submit"
                            disabled={submittingComment || !commentText.trim()}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{submittingComment ? '发送中...' : '发布回复'}</span>
                          </button>
                        </div>
                      </form>

                      {content.comments.length > 0 && (
                        <div className="space-y-3 pt-2">
                          {content.comments.map((c) => (
                            <div
                              key={c.id}
                              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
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
                                      onClick={() => onOpenAuthorProfile(book.source, c.authorId!, c.author)}
                                      className="cursor-pointer font-medium text-[var(--text-ink)] hover:text-[var(--accent-primary)] hover:underline"
                                    >
                                      {c.author}
                                    </button>
                                  ) : (
                                    <span className="font-medium text-[var(--text-ink)]">{c.author}</span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3">
                                  {book.source === 'alicesw' && (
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
                          {content.commentsHasMore && (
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
                      )}
                    </>
                  )}
                </section>
              )
            )}
          </article>
        ) : null}
      </main>

      {/* Slide-out Chapter Directory Drawer */}
      {showToc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="章节目录"
          className="fixed inset-0 z-50 flex bg-black/50 backdrop-blur-xs"
          onClick={() => setShowToc(false)}
        >
          <aside
            className="flex h-full w-full max-w-sm flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4">
              <div>
                <h2 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                  章节目录
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  共 {chapters.length} 章{book.source === 'chromaso' ? '（已过滤纯评论楼层）' : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {chapters.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setTocReversed((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)]"
                  >
                    <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    <span>{tocReversed ? '倒序' : '正序'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowToc(false)}
                  aria-label="关闭目录"
                  className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto">
              {displayedChapters.map((ch) => {
                const isCurrent = ch.id === activeChapterId;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      navigateToChapter(ch.id, 'next');
                      setShowToc(false);
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between px-5 py-3 text-left text-xs transition-colors ${
                      isCurrent
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    <span className="truncate pr-3">{ch.title}</span>
                    {ch.wordCount ? (
                      <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
                        {ch.wordCount}字
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {showBookmarkPopover && (
        <PixivBookmarkPopover
          bookId={content?.chapterId.split(':')[0] || book.id}
          workType="novel"
          inCloudBookshelf={inCloudShelf}
          initialRestrict={bookmarkRestrict}
          initialTags={bookmarkTags}
          onClose={() => setShowBookmarkPopover(false)}
          onSaved={(res) => {
            setInCloudShelf(res.inCloudBookshelf);
            setBookmarkRestrict(res.bookmarkRestrict);
            setBookmarkTags(res.bookmarkTags);
            setActionNotice(res.message);
            if (res.inCloudBookshelf && !inBookshelf) {
              onToggleBookshelf(book);
            } else if (!res.inCloudBookshelf && inBookshelf) {
              onToggleBookshelf(book);
            }
          }}
        />
      )}
    </div>
  );
}
