import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Cloud,
  Download,
  Heart,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type {
  AccountLikeItem,
  AccountSyncResponse,
  BookshelfEntry,
  CloudSyncStatus,
  PixivBookmarkTagItem,
  SiteId,
  SiteSessionStatus,
  UnifiedBook,
} from '../types/novel';
import { BookCard } from './BookCard';
import { PixivBookmarkPopover } from './PixivBookmarkPopover';
import { ScrollableStrip } from './ScrollableStrip';
import type { TagOrAuthorAction } from './TagActionPopover';

interface BookshelfViewProps {
  entries: BookshelfEntry[];
  siteStatuses: SiteSessionStatus[];
  cloudStatus?: CloudSyncStatus;
  cloudSyncing?: boolean;
  onSyncCloud?: () => Promise<void> | void;
  isInBookshelf: (source: SiteId, id: string) => boolean;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onToggleLiked: (book: UnifiedBook) => void;
  onResumeReading: (entry: BookshelfEntry) => void;
  onOpenBook: (book: UnifiedBook) => void;
  onRemoveEntry: (key: string) => void;
  onExportJson: () => void;
  onImportJson: (text: string) => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onOpenSiteConfig?: (site: SiteId) => void;
}

type ShelfTab = 'collections' | 'likes' | 'history';

export function BookshelfView({
  entries,
  siteStatuses,
  cloudStatus,
  cloudSyncing,
  onSyncCloud,
  isInBookshelf,
  onToggleBookshelf,
  onToggleLiked,
  onResumeReading,
  onOpenBook,
  onRemoveEntry,
  onExportJson,
  onImportJson,
  onTriggerTagOrAuthor,
  onOpenSiteConfig,
}: BookshelfViewProps) {
  const [filterSite, setFilterSite] = useState<'all' | SiteId>('all');
  const [tab, setTab] = useState<ShelfTab>('collections');
  const [notice, setNotice] = useState<string | null>(null);
  const [syncData, setSyncData] = useState<AccountSyncResponse | null>(null);
  const [syncing, setSyncing] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Pixiv dedicated cloud bookmark organizer state
  const [pixivBmType, setPixivBmType] = useState<'novel' | 'illust'>('novel');
  const [pixivBmRest, setPixivBmRest] = useState<'show' | 'hide'>('show');
  const [pixivBmTag, setPixivBmTag] = useState('');
  const [pixivBmPage, setPixivBmPage] = useState(1);
  const [pixivBmWorks, setPixivBmWorks] = useState<UnifiedBook[]>([]);
  const [pixivBmTags, setPixivBmTags] = useState<PixivBookmarkTagItem[]>([]);
  const [pixivBmHasMore, setPixivBmHasMore] = useState(false);
  const [pixivBmTotal, setPixivBmTotal] = useState(0);
  const [loadingPixivBm, setLoadingPixivBm] = useState(false);
  const [pixivSpecificMode, setPixivSpecificMode] = useState(false);

  const [editingBookmarkBook, setEditingBookmarkBook] = useState<UnifiedBook | null>(null);

  const pixivLoggedIn = Boolean(siteStatuses.find((s) => s.source === 'pixiv')?.loggedInUser);

  const loadAccountSync = async () => {
    setSyncing(true);
    try {
      const res = await apiFetch('/api/account/sync');
      const data: AccountSyncResponse = await res.json();
      setSyncData(data);
    } catch {
      // keep previous
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    void loadAccountSync();
  }, [siteStatuses]);

  const loadPixivBookmarks = async (targetPage = pixivBmPage) => {
    if (!pixivLoggedIn) return;
    setLoadingPixivBm(true);
    try {
      const params = new URLSearchParams({
        type: pixivBmType,
        rest: pixivBmRest,
        page: String(targetPage),
      });
      if (pixivBmTag) params.set('tag', pixivBmTag);
      const res = await apiFetch(`/api/pixiv/bookmarks?${params.toString()}`);
      const d = await res.json();
      if (d?.ok) {
        setPixivBmWorks(d.works || []);
        setPixivBmTags(
          ((d.bookmarkTags || []) as PixivBookmarkTagItem[]).filter((t) => t.tag && t.tag !== '未分類')
        );
        setPixivBmHasMore(Boolean(d.hasMore));
        setPixivBmTotal(Number(d.total || 0));
      }
    } catch {
      // keep previous
    } finally {
      setLoadingPixivBm(false);
    }
  };

  useEffect(() => {
    if (filterSite === 'pixiv' && tab === 'collections' && pixivLoggedIn) {
      void loadPixivBookmarks(pixivBmPage);
    }
  }, [filterSite, tab, pixivLoggedIn, pixivBmType, pixivBmRest, pixivBmTag, pixivBmPage]);

  // Merged Collections: Cloud collections + Local bookshelf (deduped by source:id)
  const mergedCollections = useMemo(() => {
    const map = new Map<
      string,
      { book: UnifiedBook; inCloud: boolean; inLocal: boolean; entry?: BookshelfEntry }
    >();
    for (const c of syncData?.collections || []) {
      const k = `${c.source}:${c.id}`;
      const localEntry = entries.find((e) => e.key === k);
      map.set(k, {
        book: c,
        inCloud: true,
        inLocal: Boolean(localEntry?.inBookshelf),
        entry: localEntry,
      });
    }
    for (const e of entries) {
      if (!e.inBookshelf) continue;
      if (!map.has(e.key)) {
        map.set(e.key, {
          book: e.book,
          inCloud: false,
          inLocal: true,
          entry: e,
        });
      }
    }
    const list = Array.from(map.values());
    return filterSite === 'all'
      ? list
      : list.filter((item) => item.book.source === filterSite);
  }, [syncData, entries, filterSite]);

  // Merged Likes: Cloud liked items + Local liked books
  const mergedLikes = useMemo(() => {
    const list: Array<AccountLikeItem & { isLocalOnly?: boolean }> = [];
    const seenBookKeys = new Set<string>();

    for (const item of syncData?.likes || []) {
      if (item.book) seenBookKeys.add(`${item.book.source}:${item.book.id}`);
      list.push(item);
    }
    for (const e of entries) {
      if (!e.liked) continue;
      if (seenBookKeys.has(e.key)) continue;
      list.push({
        id: e.key,
        kind: 'book',
        source: e.book.source,
        sourceName: e.book.sourceName || '旧书源',
        title: e.book.title,
        author: e.book.author,
        authorId: e.book.authorId,
        excerpt: e.book.summary,
        createdAt: new Date(e.lastReadAt).toLocaleDateString('zh-CN'),
        book: e.book,
        isLocalOnly: true,
      });
    }
    return filterSite === 'all' ? list : list.filter((x) => x.source === filterSite);
  }, [syncData, entries, filterSite]);

  const filteredHistory = useMemo(() => {
    const base = entries;
    return filterSite === 'all' ? base : base.filter((e) => e.book.source === filterSite);
  }, [entries, filterSite]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onImportJson(text);
      setNotice('本地书架备份已成功导入并合并。');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '导入失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveCloudFavorite = async (book: UnifiedBook) => {
    if (book.source !== 'alicesw' && book.source !== 'pixiv') return;
    try {
      const res = await apiFetch(`/api/interact/${book.source}/favorite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          bookId: book.id,
          workType: book.workType === 'illust' || book.workType === 'manga' ? 'illust' : 'novel',
          action: 'remove',
        }),
      });
      const d = await res.json();
      setNotice(d.message || '操作完成');
      if (d.ok) {
        void loadAccountSync();
        if (filterSite === 'pixiv' && pixivSpecificMode) {
          void loadPixivBookmarks(pixivBmPage);
        }
      }
    } catch {
      setNotice('同步云端移除失败');
    }
  };

  const showPixivCloudSubBar = filterSite === 'pixiv' && tab === 'collections' && pixivLoggedIn;

  return (
    <div className="mx-auto max-w-7xl min-w-0 space-y-6 px-3.5 py-5 sm:px-6 sm:py-8">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <div className="flex items-center gap-2.5">
          <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
            统一书架
          </h1>
          {cloudStatus?.connected && (
            <span className="inline-flex items-center gap-1 text-xs text-[var(--accent-primary)]">
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              <span>云端同步</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadAccountSync();
              void onSyncCloud?.();
              if (showPixivCloudSubBar) void loadPixivBookmarks(pixivBmPage);
            }}
            disabled={syncing || Boolean(cloudSyncing)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing || cloudSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{syncing || cloudSyncing ? '同步中...' : '同步书架'}</span>
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>导出</span>
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>导入</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      </div>

      {/* Per-Site Sync Status Ribbon (Compact 3-col strip even on mobile) */}
      {syncData?.siteStates && (
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {syncData.siteStates.map((st) => {
            const shortName =
              st.source === 'alicesw' ? '爱丽丝' : st.source === 'chromaso' ? 'M系' : 'Pixiv';
            return (
              <div
                key={st.source}
                className="flex min-w-0 items-center justify-between gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs shadow-[var(--shadow-card)] sm:px-4 sm:py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--text-ink)]">
                    <span className="sm:hidden">{shortName}</span>
                    <span className="hidden sm:inline">{st.sourceName}</span>
                    {st.loggedIn && st.loggedInUser ? (
                      <span className="hidden text-[var(--text-muted)] sm:inline"> · {st.loggedInUser}</span>
                    ) : null}
                  </p>
                  <p className="font-mono-num mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                    {st.loggedIn
                      ? `${st.collectionCount}藏${st.likeCount ? ` · ${st.likeCount}赞` : ''}`
                      : '未登录'}
                  </p>
                </div>
                {!st.loggedIn && onOpenSiteConfig && (
                  <button
                    type="button"
                    onClick={() => onOpenSiteConfig(st.source)}
                    className="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
                  >
                    登录
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {notice && (
        <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--accent-primary)]">
          {notice}
        </p>
      )}

      {/* Editorial Underline Tabs + Source Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-1">
        <div className="flex items-center gap-4">
          {(
            [
              { id: 'collections', label: `收藏 (${pixivSpecificMode && showPixivCloudSubBar ? pixivBmTotal : mergedCollections.length})` },
              { id: 'likes', label: `喜欢 (${mergedLikes.length})` },
              { id: 'history', label: `足迹 (${entries.length})` },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`relative cursor-pointer px-0.5 pb-2.5 pt-1 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
                  active
                    ? 'font-semibold text-[var(--text-ink)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                }`}
              >
                {t.label}
                {active && (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent-primary)]" />
                )}
              </button>
            );
          })}
        </div>

        <ScrollableStrip wrapOnDesktop className="mb-1 min-w-0">
          {(
            [
              { id: 'all', label: '全部书源' },
              { id: 'alicesw', label: '爱丽丝书屋' },
              { id: 'chromaso', label: 'M系镜像' },
              { id: 'pixiv', label: 'Pixiv' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setFilterSite(opt.id);
                setPixivSpecificMode(false);
                setPixivBmPage(1);
              }}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filterSite === opt.id
                  ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </ScrollableStrip>
      </div>

      {/* Pixiv Cloud Bookmark Sub-Filter Organizer */}
      {showPixivCloudSubBar && (
        <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-[var(--text-muted)]">Pixiv 收藏</span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setPixivSpecificMode(false)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    !pixivSpecificMode
                      ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  全部
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPixivSpecificMode(true);
                    setPixivBmType('novel');
                    setPixivBmPage(1);
                  }}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    pixivSpecificMode && pixivBmType === 'novel'
                      ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  小说
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPixivSpecificMode(true);
                    setPixivBmType('illust');
                    setPixivBmPage(1);
                  }}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    pixivSpecificMode && pixivBmType === 'illust'
                      ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  插画·漫画
                </button>
              </div>

              {pixivSpecificMode && (
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPixivBmRest('show');
                      setPixivBmTag('');
                      setPixivBmPage(1);
                    }}
                    className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      pixivBmRest === 'show'
                        ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    公开
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPixivBmRest('hide');
                      setPixivBmTag('');
                      setPixivBmPage(1);
                    }}
                    className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      pixivBmRest === 'hide'
                        ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    私密
                  </button>
                </div>
              )}
            </div>

            {pixivSpecificMode && (
              <span className="font-mono-num text-[var(--text-muted)]">
                共 {pixivBmTotal} 部
              </span>
            )}
          </div>

          {pixivBmTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
              <span className="text-[var(--text-muted)]">标签：</span>
              <button
                type="button"
                onClick={() => {
                  setPixivSpecificMode(true);
                  setPixivBmTag('');
                  setPixivBmPage(1);
                }}
                className={`cursor-pointer rounded-md px-2 py-0.5 ${
                  pixivSpecificMode && !pixivBmTag
                    ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                全部
              </button>
              {pixivBmTags.map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  onClick={() => {
                    setPixivSpecificMode(true);
                    setPixivBmTag(pixivBmTag === t.tag ? '' : t.tag);
                    setPixivBmPage(1);
                  }}
                  className={`cursor-pointer rounded-md px-2 py-0.5 ${
                    pixivSpecificMode && pixivBmTag === t.tag
                      ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  #{t.tag}
                  <span className="font-mono-num ml-1 opacity-65">({t.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 1: Collections */}
      {tab === 'collections' && (
        showPixivCloudSubBar && pixivSpecificMode ? (
          loadingPixivBm ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
              ))}
            </div>
          ) : pixivBmWorks.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)]">
              当前分类下暂无收藏作品
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {pixivBmWorks.map((book) => (
                  <div key={`${book.workType || 'novel'}:${book.id}`} className="min-w-0 space-y-1.5">
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 text-[11px] text-[var(--text-muted)]">
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--accent-primary)]">
                        <Cloud className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {pixivBmRest === 'hide' ? '私密收藏' : '公开收藏'}
                          {pixivBmTag ? ` · #${pixivBmTag}` : ''}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setEditingBookmarkBook(book)}
                          className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] whitespace-nowrap"
                        >
                          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                          <span>改属性</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCloudFavorite(book)}
                          className="cursor-pointer hover:text-red-600 whitespace-nowrap"
                        >
                          移出
                        </button>
                      </div>
                    </div>
                    <BookCard
                      book={book}
                      inBookshelf={isInBookshelf(book.source, book.id)}
                      onOpenBook={onOpenBook}
                      onToggleBookshelf={onToggleBookshelf}
                      onTriggerTagOrAuthor={onTriggerTagOrAuthor}
                    />
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-4">
                <button
                  type="button"
                  disabled={pixivBmPage <= 1}
                  onClick={() => setPixivBmPage((p) => Math.max(1, p - 1))}
                  className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] disabled:opacity-40"
                >
                  上一页
                </button>
                <span className="font-mono-num text-xs text-[var(--text-muted)]">第 {pixivBmPage} 页</span>
                <button
                  type="button"
                  disabled={!pixivBmHasMore}
                  onClick={() => setPixivBmPage((p) => p + 1)}
                  className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            </div>
          )
        ) : mergedCollections.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)]">
            暂无收藏作品
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {mergedCollections.map((item) => (
              <div key={`${item.book.source}:${item.book.workType || 'novel'}:${item.book.id}`} className="min-w-0 space-y-1.5">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    {item.inCloud && (
                      <span className="inline-flex min-w-0 items-center gap-1 text-[var(--accent-primary)]">
                        <Cloud className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {item.book.bookmarkRestrict === 'hide'
                            ? '私密收藏'
                            : item.book.category?.startsWith('收藏夹 · ')
                              ? item.book.category.replace(/^收藏夹\s*·\s*/, '')
                              : '云端收藏'}
                        </span>
                      </span>
                    )}
                    {item.entry?.lastChapterTitle && (
                      <span className="max-w-[140px] truncate">读至 {item.entry.lastChapterTitle}</span>
                    )}
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {item.entry?.lastChapterId && (
                      <button
                        type="button"
                        onClick={() => onResumeReading(item.entry!)}
                        className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap"
                      >
                        续读
                      </button>
                    )}
                    {item.inCloud && item.book.source === 'pixiv' && (
                      <button
                        type="button"
                        onClick={() => setEditingBookmarkBook(item.book)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] whitespace-nowrap"
                      >
                        <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                        <span>改属性</span>
                      </button>
                    )}
                    {item.inCloud && (item.book.source === 'alicesw' || item.book.source === 'pixiv') && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveCloudFavorite(item.book)}
                        className="cursor-pointer hover:text-red-600 whitespace-nowrap"
                      >
                        移出
                      </button>
                    )}
                  </div>
                </div>
                <BookCard
                  book={item.book}
                  inBookshelf={isInBookshelf(item.book.source, item.book.id)}
                  onOpenBook={onOpenBook}
                  onToggleBookshelf={onToggleBookshelf}
                  onTriggerTagOrAuthor={onTriggerTagOrAuthor}
                />
              </div>
            ))}
          </div>
        )
      )}

      {/* Tab 2: Merged Likes (Cloud Likes + Local Liked Books) */}
      {tab === 'likes' && (
        mergedLikes.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)]">
            暂无喜欢记录
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {mergedLikes.map((item) => (
              <div
                key={`${item.source}:${item.kind}:${item.id}`}
                className="flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)]"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Heart className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                      <span>{item.sourceName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.kind === 'post' ? '动态' : item.kind === 'thread' ? '主题' : '作品'}</span>
                    </span>
                    {item.createdAt && <span className="font-mono-num">{item.createdAt}</span>}
                  </div>
                  <h3 className="font-serif-reading break-words text-base font-semibold text-[var(--text-ink)]">
                    {item.title}
                  </h3>
                  <p className="break-words text-xs text-[var(--text-muted)]">{item.author}</p>
                  {item.excerpt && (
                    <p className="line-clamp-3 break-words text-xs leading-relaxed text-[var(--text-secondary)]">
                      {item.excerpt}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-xs">
                  {item.book ? (
                    <button
                      type="button"
                      onClick={() => onOpenBook(item.book!)}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>查看</span>
                    </button>
                  ) : (
                    <span className="text-[var(--text-muted)]">互动记录</span>
                  )}

                  {item.book && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleBookshelf(item.book!)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)]"
                      >
                        {isInBookshelf(item.book.source, item.book.id) ? (
                          <>
                            <BookmarkCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                            <span>已收藏</span>
                          </>
                        ) : (
                          <>
                            <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>收藏</span>
                          </>
                        )}
                      </button>
                      {item.isLocalOnly && (
                        <button
                          type="button"
                          onClick={() => onToggleLiked(item.book!)}
                          className="cursor-pointer text-[var(--text-muted)] hover:text-red-600"
                        >
                          取消
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Tab 3: Reading History */}
      {tab === 'history' && (() => {
        const rows = filteredHistory;
        if (rows.length === 0) {
          return (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)]">
              暂无阅读足迹
            </div>
          );
        }
        return (
          <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {rows.map((entry) => (
              <div
                key={entry.key}
                className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                    <span>{entry.book.sourceName || '旧书源'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.book.author}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">
                      {new Date(entry.lastReadAt).toLocaleString('zh-CN', {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenBook(entry.book)}
                    className="font-serif-reading mt-1 max-w-full cursor-pointer break-words text-left text-base font-semibold text-[var(--text-ink)] hover:text-[var(--accent-primary)]"
                  >
                    {entry.book.title}
                  </button>
                  <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">
                    {entry.lastChapterTitle
                      ? `上次读至：${entry.lastChapterTitle}${entry.scrollPercent ? `（进度 ${entry.scrollPercent}%）` : ''}`
                      : '尚未开始阅读章节'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      entry.lastChapterId
                        ? onResumeReading(entry)
                        : onOpenBook(entry.book)
                    }
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{entry.lastChapterId ? '继续阅读' : '查看详情'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveEntry(entry.key)}
                    aria-label="删除记录"
                    className="cursor-pointer rounded-lg border border-[var(--border-hairline)] p-2 text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        );
      })()}

      {editingBookmarkBook && (
        <PixivBookmarkPopover
          bookId={editingBookmarkBook.id}
          workType={
            editingBookmarkBook.workType === 'illust' || editingBookmarkBook.workType === 'manga'
              ? 'illust'
              : 'novel'
          }
          inCloudBookshelf
          initialRestrict={editingBookmarkBook.bookmarkRestrict === 'hide' ? 'hide' : 'show'}
          initialTags={editingBookmarkBook.bookmarkTags || []}
          onClose={() => setEditingBookmarkBook(null)}
          onSaved={(res) => {
            setNotice(res.message);
            void loadAccountSync();
            if (showPixivCloudSubBar) {
              void loadPixivBookmarks(pixivBmPage);
            }
          }}
        />
      )}
    </div>
  );
}
