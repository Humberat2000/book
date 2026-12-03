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
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
        <div>
          <h1 className="font-serif-reading text-2xl font-bold text-[var(--text-ink)]">
            统一书架 · 收藏与喜欢
          </h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            {cloudStatus?.connected
              ? '已启用跨设备云端统一书架，自动汇总三站收藏与喜欢，并实时同步阅读进度与排版设置'
              : '自动汇总三个书源已登录账号的云端收藏（含 Pixiv 公开/私密与收藏标签）、喜欢记录与统一书架'}
          </p>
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
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing || cloudSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{syncing || cloudSyncing ? '同步数据中...' : '同步三站与统一书架'}</span>
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>导出备份</span>
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>导入备份</span>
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

      {/* Per-Site Sync Status Ribbon */}
      {syncData?.siteStates && (
        <div className="grid gap-3 sm:grid-cols-3">
          {syncData.siteStates.map((st) => (
            <div
              key={st.source}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs"
            >
              <div className="min-w-0">
                <p className="font-medium text-[var(--text-ink)]">
                  {`${st.sourceName} · ${st.loggedIn ? (st.loggedInUser || '已登录') : '未登录'}`}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                  {st.loggedIn
                    ? `云端收藏 ${st.collectionCount} · 喜欢 ${st.likeCount}`
                    : st.note || '可在顶部「书源与账号」登录后同步云端数据'}
                </p>
              </div>
              {!st.loggedIn && onOpenSiteConfig && (
                <button
                  type="button"
                  onClick={() => onOpenSiteConfig(st.source)}
                  className="cursor-pointer rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                >
                  去登录
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {notice && (
        <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--accent-primary)]">
          {notice}
        </p>
      )}

      {/* Tabs + Source Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: 'collections', label: `收藏 (${pixivSpecificMode && showPixivCloudSubBar ? pixivBmTotal : mergedCollections.length})` },
              { id: 'likes', label: `喜欢 (${mergedLikes.length})` },
              { id: 'history', label: `阅读足迹 (${entries.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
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
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                filterSite === opt.id
                  ? 'bg-[var(--bg-subtle)] text-[var(--text-ink)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Pixiv Cloud Bookmark Sub-Filter Organizer */}
      {showPixivCloudSubBar && (
        <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-[var(--text-muted)]">Pixiv 云端收藏夹整理：</span>
              <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setPixivSpecificMode(false)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    !pixivSpecificMode
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  全部混合视图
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
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  小说收藏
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
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  插画·漫画收藏
                </button>
              </div>

              {pixivSpecificMode && (
                <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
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
                    公开收藏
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
                    非公开（私密）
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
              <span className="text-[var(--text-muted)]">我的收藏标签：</span>
              <button
                type="button"
                onClick={() => {
                  setPixivSpecificMode(true);
                  setPixivBmTag('');
                  setPixivBmPage(1);
                }}
                className={`cursor-pointer rounded px-2 py-0.5 ${
                  pixivSpecificMode && !pixivBmTag
                    ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                全部标签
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
                  className={`cursor-pointer rounded px-2 py-0.5 ${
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
            <div className="grid gap-4 md:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-36 animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
              ))}
            </div>
          ) : pixivBmWorks.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center">
              <p className="font-serif-reading text-base font-medium text-[var(--text-ink)]">
                当前 Pixiv 收藏分类下暂无作品
              </p>
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                可切换「公开收藏 / 非公开私密」或「小说 / 插画·漫画」分类查看。
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                {pixivBmWorks.map((book) => (
                  <div key={`${book.workType || 'novel'}:${book.id}`} className="space-y-1.5">
                    <div className="flex items-center justify-between px-1 text-[11px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1.5 text-[var(--accent-primary)]">
                        <Cloud className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {pixivBmRest === 'hide' ? 'Pixiv 私密收藏' : 'Pixiv 公开收藏'}
                          {pixivBmTag ? ` · #${pixivBmTag}` : ''}
                        </span>
                      </span>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingBookmarkBook(book)}
                          className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] whitespace-nowrap"
                        >
                          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                          <span>改隐私/标签</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCloudFavorite(book)}
                          className="cursor-pointer hover:text-red-600 whitespace-nowrap"
                        >
                          移出云端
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
                  className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] disabled:opacity-40"
                >
                  上一页
                </button>
                <span className="font-mono-num text-xs text-[var(--text-muted)]">第 {pixivBmPage} 页</span>
                <button
                  type="button"
                  disabled={!pixivBmHasMore}
                  onClick={() => setPixivBmPage((p) => p + 1)}
                  className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            </div>
          )
        ) : mergedCollections.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center">
            <p className="font-serif-reading text-base font-medium text-[var(--text-ink)]">
              暂无收藏作品
            </p>
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              在各站或搜索结果中点击书签图标可本地收藏，登录原站账号后也会自动将云端收藏合并显示于此。
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {mergedCollections.map((item) => (
              <div key={`${item.book.source}:${item.book.workType || 'novel'}:${item.book.id}`} className="space-y-1.5">
                <div className="flex items-center justify-between px-1 text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    {item.inCloud && (
                      <span className="inline-flex items-center gap-1 text-[var(--accent-primary)]">
                        <Cloud className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {item.book.bookmarkRestrict === 'hide'
                            ? '原站私密收藏'
                            : item.book.category?.startsWith('收藏夹 · ')
                              ? `原站云端收藏 · ${item.book.category.replace(/^收藏夹\s*·\s*/, '')}`
                              : '原站云端收藏'}
                        </span>
                      </span>
                    )}
                    {item.inCloud && item.inLocal && <span aria-hidden="true">·</span>}
                    {item.inLocal && <span>已存统一书架</span>}
                    {item.entry?.lastChapterTitle && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[160px]">读至：{item.entry.lastChapterTitle}</span>
                      </>
                    )}
                  </span>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {item.entry?.lastChapterId && (
                      <button
                        type="button"
                        onClick={() => onResumeReading(item.entry!)}
                        className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap"
                      >
                        继续阅读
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
                        移出云端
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
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center">
            <p className="font-serif-reading text-base font-medium text-[var(--text-ink)]">
              暂无「喜欢」记录
            </p>
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              在爱丽丝书屋、M系镜像、Pixiv 登录后，您赞过的作品、主题或动态会混合显示于此；在作品详情点击红心也可加入喜欢清单。
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {mergedLikes.map((item) => (
              <div
                key={`${item.source}:${item.kind}:${item.id}`}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Heart className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                      <span>{item.sourceName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.kind === 'post' ? '喜欢的动态' : item.kind === 'thread' ? '喜欢的主题' : '喜欢的作品'}</span>
                    </span>
                    {item.createdAt && <span className="font-mono-num">{item.createdAt}</span>}
                  </div>
                  <h3 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                    {item.title}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">作者：{item.author}</p>
                  {item.excerpt && (
                    <p className="line-clamp-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {item.excerpt}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-xs">
                  {item.book ? (
                    <button
                      type="button"
                      onClick={() => onOpenBook(item.book!)}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>打开关联作品</span>
                    </button>
                  ) : (
                    <span className="text-[var(--text-muted)]">社区互动记录</span>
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
                            <span>加入书架</span>
                          </>
                        )}
                      </button>
                      {item.isLocalOnly && (
                        <button
                          type="button"
                          onClick={() => onToggleLiked(item.book!)}
                          className="cursor-pointer text-[var(--text-muted)] hover:text-red-600"
                        >
                          取消喜欢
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
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center">
              <p className="font-serif-reading text-base font-medium text-[var(--text-ink)]">
                暂无阅读足迹
              </p>
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                阅读任意章节或浏览插画后会自动记录足迹与进度。
              </p>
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
                    className="font-serif-reading mt-1 cursor-pointer text-left text-base font-semibold text-[var(--text-ink)] hover:text-[var(--accent-primary)]"
                  >
                    {entry.book.title}
                  </button>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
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
