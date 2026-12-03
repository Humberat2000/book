import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, KeyRound, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type {
  BookshelfEntry,
  SiteBrowseResponse,
  SiteId,
  SiteSearchResult,
  SiteSessionStatus,
  UnifiedBook,
} from '../types/novel';
import { BookCard } from './BookCard';
import type { TagOrAuthorAction } from './TagActionPopover';

interface AggregatedHomeProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  externalSearchRequest?: { query: string; nonce: number } | null;
  historyItems: BookshelfEntry[];
  siteStatuses: SiteSessionStatus[];
  isInBookshelf: (source: SiteId, id: string) => boolean;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onOpenBook: (book: UnifiedBook) => void;
  onResumeReading: (entry: BookshelfEntry) => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onOpenSiteConfig: (site?: SiteId) => void;
}

type SearchSortKey = 'relevance' | 'latest' | 'favorites' | 'words' | 'replies';

function interleaveGroups(groups: SiteSearchResult[]): UnifiedBook[] {
  const result: UnifiedBook[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(0, ...groups.map((g) => g.items.length));
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      const book = g.items[i];
      if (!book) continue;
      const key = `${book.source}:${book.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(book);
      }
    }
  }
  return result;
}

function parseTimestamp(raw?: string): number {
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? 0 : ts;
}

function mergeGroupInto(prev: SiteSearchResult[], incoming: SiteSearchResult): SiteSearchResult[] {
  const old = prev.find((p) => p.source === incoming.source);
  if (!old) return [...prev, incoming];
  const seen = new Set(old.items.map((b) => b.id));
  const newUnique = incoming.items.filter((b) => !seen.has(b.id));
  const merged = [...old.items, ...newUnique];
  const nextHasMore = Boolean(incoming.hasMore && newUnique.length > 0);
  const resolvedTotal = !nextHasMore ? merged.length : (incoming.total ?? old.total);
  const resolvedEstimate = !nextHasMore ? false : (incoming.totalIsEstimate ?? old.totalIsEstimate);
  return prev.map((p) =>
    p.source === incoming.source
      ? {
          ...incoming,
          items: merged,
          total: resolvedTotal,
          totalIsEstimate: resolvedEstimate,
          hasMore: nextHasMore,
        }
      : p
  );
}

const MAX_AUTO_LOAD_ROUNDS = 15;

export function AggregatedHome({
  searchInputRef,
  externalSearchRequest,
  historyItems,
  siteStatuses,
  isInBookshelf,
  onToggleBookshelf,
  onOpenBook,
  onResumeReading,
  onTriggerTagOrAuthor,
  onOpenSiteConfig,
}: AggregatedHomeProps) {
  const [query, setQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | SiteId>('all');
  const [pixivWorkLang, setPixivWorkLang] = useState<'all' | 'zh-cn'>('all');
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [searchGroups, setSearchGroups] = useState<SiteSearchResult[] | null>(null);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');

  // Merged stream controls
  const [sortBy, setSortBy] = useState<SearchSortKey>('relevance');
  const [resultSourceFilter, setResultSourceFilter] = useState<'all' | SiteId>('all');

  const siteNextPageRef = useRef<Partial<Record<SiteId, number>>>({});
  const searchGroupsRef = useRef<SiteSearchResult[] | null>(null);
  const searchRunIdRef = useRef(0);
  const cancelLoadAllRef = useRef(false);

  const pixivLoggedInUser = siteStatuses.find((s) => s.source === 'pixiv')?.loggedInUser || null;
  const [feeds, setFeeds] = useState<Record<SiteId, SiteBrowseResponse | null>>({
    alicesw: null,
    chromaso: null,
    pixiv: null,
  });
  const [loadingFeeds, setLoadingFeeds] = useState(true);
  const hasLoadedRef = useRef(false);

  const loadAllFeeds = async (langOverride?: 'all' | 'zh-cn') => {
    const lang = langOverride || pixivWorkLang;
    setLoadingFeeds(true);
    try {
      const [aliceswRes, chromasoRes, pixivRes] = await Promise.all([
        apiFetch('/api/browse/alicesw?board=library&page=1').then((r) => r.json()).catch(() => null),
        apiFetch('/api/browse/chromaso?board=18&page=1&minWords=1000').then((r) => r.json()).catch(() => null),
        apiFetch(`/api/browse/pixiv?board=discover&page=1&workLang=${lang}`).then((r) => r.json()).catch(() => null),
      ]);
      setFeeds({ alicesw: aliceswRes, chromaso: chromasoRes, pixiv: pixivRes });
    } finally {
      setLoadingFeeds(false);
    }
  };

  useEffect(() => {
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadAllFeeds();
    }
  }, []);

  useEffect(() => {
    if (pixivLoggedInUser && feeds.pixiv?.requiresLogin) {
      apiFetch(`/api/browse/pixiv?board=discover&page=1&workLang=${pixivWorkLang}`)
        .then((r) => r.json())
        .then((pixivRes) => {
          setFeeds((prev) => ({ ...prev, pixiv: pixivRes }));
        })
        .catch(() => {
          // keep fallback
        });
    }
  }, [pixivLoggedInUser, feeds.pixiv?.requiresLogin, pixivWorkLang]);

  const executeSearch = async (
    keyword: string,
    scope: 'all' | SiteId,
    langOverride?: 'all' | 'zh-cn'
  ) => {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    const lang = langOverride || pixivWorkLang;
    const runId = ++searchRunIdRef.current;
    cancelLoadAllRef.current = true;
    setLoadingAll(false);
    setLoadingMore(false);
    setSearching(true);
    setSearchScope(scope);
    setResultSourceFilter(scope);
    setLastSearchedQuery(trimmed);
    siteNextPageRef.current = {};
    try {
      const res = await apiFetch(
        `/api/search?q=${encodeURIComponent(trimmed)}&site=${encodeURIComponent(scope)}&page=1&workLang=${lang}`
      );
      const data = await res.json();
      if (searchRunIdRef.current !== runId) return;
      const nextGroups: SiteSearchResult[] = data.groups || [];
      for (const g of nextGroups) {
        siteNextPageRef.current[g.source] = 2;
      }
      searchGroupsRef.current = nextGroups;
      setSearchGroups(nextGroups);
    } catch {
      if (searchRunIdRef.current === runId) {
        searchGroupsRef.current = [];
        setSearchGroups([]);
      }
    } finally {
      if (searchRunIdRef.current === runId) {
        setSearching(false);
      }
    }
  };

  const loadNextPage = async () => {
    const currentGroups = searchGroupsRef.current;
    if (!currentGroups || !lastSearchedQuery || loadingMore || loadingAll) return;
    const targets = (
      resultSourceFilter === 'all'
        ? currentGroups
        : currentGroups.filter((g) => g.source === resultSourceFilter)
    ).filter((g) => g.hasMore);
    if (targets.length === 0) return;

    const runId = searchRunIdRef.current;
    setLoadingMore(true);
    try {
      const fetched = await Promise.all(
        targets.map(async (g) => {
          const nextPage = siteNextPageRef.current[g.source] ?? 2;
          try {
            const res = await apiFetch(
              `/api/search?q=${encodeURIComponent(lastSearchedQuery)}&site=${g.source}&page=${nextPage}&workLang=${pixivWorkLang}`
            );
            if (!res.ok) return { source: g.source, nextPage, group: null as SiteSearchResult | null };
            const data = await res.json();
            const found = (data.groups || []).find((x: SiteSearchResult) => x.source === g.source) || null;
            return { source: g.source, nextPage, group: found };
          } catch {
            return { source: g.source, nextPage, group: null as SiteSearchResult | null };
          }
        })
      );
      if (searchRunIdRef.current !== runId) return;
      let updated = searchGroupsRef.current || currentGroups;
      for (const entry of fetched) {
        if (entry.group) {
          updated = mergeGroupInto(updated, entry.group);
          siteNextPageRef.current[entry.source] = entry.nextPage + 1;
        }
      }
      searchGroupsRef.current = updated;
      setSearchGroups(updated);
    } finally {
      if (searchRunIdRef.current === runId) {
        setLoadingMore(false);
      }
    }
  };

  const loadAllRemaining = async () => {
    const initialGroups = searchGroupsRef.current;
    if (!initialGroups || !lastSearchedQuery || loadingMore || loadingAll) return;
    let currentGroups: SiteSearchResult[] = initialGroups;
    const runId = searchRunIdRef.current;
    const activeScope = resultSourceFilter;
    cancelLoadAllRef.current = false;
    setLoadingAll(true);
    try {
      for (let round = 0; round < MAX_AUTO_LOAD_ROUNDS; round++) {
        if (cancelLoadAllRef.current || searchRunIdRef.current !== runId) break;
        const targets = (
          activeScope === 'all'
            ? currentGroups
            : currentGroups.filter((g) => g.source === activeScope)
        ).filter((g) => g.hasMore);
        if (targets.length === 0) break;

        const fetched = await Promise.all(
          targets.map(async (g) => {
            const nextPage = siteNextPageRef.current[g.source] ?? 2;
            try {
              const res = await apiFetch(
                `/api/search?q=${encodeURIComponent(lastSearchedQuery)}&site=${g.source}&page=${nextPage}&workLang=${pixivWorkLang}`
              );
              if (!res.ok) return { source: g.source, nextPage, group: null as SiteSearchResult | null };
              const data = await res.json();
              const found = (data.groups || []).find((x: SiteSearchResult) => x.source === g.source) || null;
              return { source: g.source, nextPage, group: found };
            } catch {
              return { source: g.source, nextPage, group: null as SiteSearchResult | null };
            }
          })
        );

        if (cancelLoadAllRef.current || searchRunIdRef.current !== runId) break;

        let updated = currentGroups;
        let anyProgressed = false;
        for (const entry of fetched) {
          if (entry.group) {
            const prevGroup = updated.find((p) => p.source === entry.source);
            const prevLen = prevGroup?.items.length ?? 0;
            updated = mergeGroupInto(updated, entry.group);
            const nextGroup = updated.find((p) => p.source === entry.source);
            siteNextPageRef.current[entry.source] = entry.nextPage + 1;
            if ((nextGroup?.items.length ?? 0) > prevLen || nextGroup?.hasMore === false) {
              anyProgressed = true;
            }
          } else {
            updated = updated.map((p) =>
              p.source === entry.source ? { ...p, hasMore: false } : p
            );
          }
        }
        currentGroups = updated;
        searchGroupsRef.current = updated;
        setSearchGroups(updated);
        if (!anyProgressed) break;
      }
    } finally {
      if (searchRunIdRef.current === runId) {
        setLoadingAll(false);
      }
    }
  };

  useEffect(() => {
    if (externalSearchRequest?.query) {
      setQuery(externalSearchRequest.query);
      setSearchScope('all');
      void executeSearch(externalSearchRequest.query, 'all');
    }
  }, [externalSearchRequest]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSearch(query, searchScope);
  };

  const clearSearch = () => {
    searchRunIdRef.current += 1;
    cancelLoadAllRef.current = true;
    setLoadingAll(false);
    setLoadingMore(false);
    setQuery('');
    searchGroupsRef.current = null;
    setSearchGroups(null);
    setLastSearchedQuery('');
    setResultSourceFilter('all');
    siteNextPageRef.current = {};
  };

  const handleUnifiedSourceSelect = (nextSource: 'all' | SiteId) => {
    setSearchScope(nextSource);
    if (searchGroups === null) return;
    if (nextSource === 'all') {
      const hasAllThree = (['alicesw', 'chromaso', 'pixiv'] as SiteId[]).every((s) =>
        searchGroups.some((g) => g.source === s)
      );
      if (!hasAllThree && lastSearchedQuery) {
        void executeSearch(lastSearchedQuery, 'all');
        return;
      }
      setResultSourceFilter('all');
      return;
    }
    const alreadyFetched = searchGroups.some((g) => g.source === nextSource);
    if (!alreadyFetched && lastSearchedQuery) {
      void executeSearch(lastSearchedQuery, nextSource);
      return;
    }
    setResultSourceFilter(nextSource);
  };

  const mergedResults = useMemo(() => {
    if (!searchGroups) return [];
    const base = interleaveGroups(searchGroups);
    const filtered =
      resultSourceFilter === 'all'
        ? base
        : base.filter((b) => b.source === resultSourceFilter);

    if (sortBy === 'relevance') return filtered;
    return [...filtered].sort((a, b) => {
      if (sortBy === 'latest') return parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
      if (sortBy === 'favorites') return (b.favoriteCount || 0) - (a.favoriteCount || 0);
      if (sortBy === 'words') return (b.wordCount || 0) - (a.wordCount || 0);
      if (sortBy === 'replies') return (b.replyCount || 0) - (a.replyCount || 0);
      return 0;
    });
  }, [searchGroups, resultSourceFilter, sortBy]);

  const scopedGroups = useMemo(() => {
    if (!searchGroups) return [];
    return resultSourceFilter === 'all'
      ? searchGroups
      : searchGroups.filter((g) => g.source === resultSourceFilter);
  }, [searchGroups, resultSourceFilter]);

  const totalLoadedAll = searchGroups?.reduce((sum, g) => sum + g.items.length, 0) ?? 0;
  const totalUpstreamAll =
    searchGroups?.reduce((sum, g) => sum + Math.max(g.items.length, g.total ?? g.items.length), 0) ?? 0;
  const allHasMore = Boolean(searchGroups?.some((g) => g.hasMore));
  const allAnyEstimate = Boolean(searchGroups?.some((g) => g.hasMore && g.totalIsEstimate));

  const scopedLoadedCount = scopedGroups.reduce((sum, g) => sum + g.items.length, 0);
  const scopedUpstreamTotal = scopedGroups.reduce(
    (sum, g) => sum + Math.max(g.items.length, g.total ?? g.items.length),
    0
  );
  const scopedHasMore = scopedGroups.some((g) => g.hasMore);
  const scopedAnyEstimate = scopedGroups.some((g) => g.hasMore && g.totalIsEstimate);
  const remainingEstimate = Math.max(0, scopedUpstreamTotal - scopedLoadedCount);

  const recentReads = historyItems.filter((item) => item.lastChapterId).slice(0, 4);

  return (
    <div className="mx-auto max-w-7xl min-w-0 space-y-8 px-3.5 py-5 sm:px-6 sm:py-8">
      {/* Hero & Cross-Site Search Focal Anchor */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] sm:p-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-serif-reading text-xl font-bold tracking-tight text-[var(--text-ink)] sm:text-2xl">
            三站聚合书库
          </h1>
          <span className="text-xs text-[var(--text-muted)]">爱丽丝书屋 · M系镜像 · Pixiv</span>
        </div>

        <form onSubmit={handleSearch} className="mt-4 space-y-3">
          <div className="flex h-11 min-w-0 items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] pl-4 pr-1.5 transition-colors focus-within:border-[var(--accent-primary)] sm:h-12">
            <Search
              className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索书名、作者或标签..."
              className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={searching || !query.trim()}
              className="h-8 cursor-pointer rounded-full bg-[var(--accent-primary)] px-4 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 sm:h-9 sm:px-5 sm:text-sm dark:text-slate-950"
            >
              {searching ? '检索中...' : '全站搜索'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {(() => {
                const activeSource = searchGroups !== null ? resultSourceFilter : searchScope;
                const siteDefs: Array<{ id: 'all' | SiteId; label: string }> = [
                  { id: 'all', label: '全部三站' },
                  { id: 'alicesw', label: '爱丽丝书屋' },
                  { id: 'chromaso', label: 'M系镜像' },
                  { id: 'pixiv', label: 'Pixiv' },
                ];
                return siteDefs.map((opt) => {
                  let countSuffix = '';
                  if (searchGroups !== null) {
                    if (opt.id === 'all') {
                      const hasAllThree = (['alicesw', 'chromaso', 'pixiv'] as SiteId[]).every((s) =>
                        searchGroups.some((g) => g.source === s)
                      );
                      if (hasAllThree) {
                        countSuffix = ` (${totalLoadedAll}${
                          allHasMore && totalUpstreamAll > totalLoadedAll
                            ? `/${allAnyEstimate ? '约' : ''}${totalUpstreamAll}`
                            : ''
                        })`;
                      }
                    } else {
                      const g = searchGroups.find((item) => item.source === opt.id);
                      if (g) {
                        const countText = g.requiresLogin
                          ? '待登录'
                          : g.challengeRequired && g.items.length === 0
                            ? '待验证'
                            : g.hasMore && (g.total ?? 0) > g.items.length
                              ? `${g.items.length}/${g.totalIsEstimate ? '约' : ''}${g.total}`
                              : `${g.items.length}`;
                        countSuffix = ` (${countText})`;
                      }
                    }
                  }
                  const isActive = activeSource === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleUnifiedSourceSelect(opt.id)}
                      className={`font-mono-num cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                        isActive
                          ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {opt.label}
                      {countSuffix}
                    </button>
                  );
                });
              })()}

              {(searchScope === 'all' || searchScope === 'pixiv') && (
                <div className="ml-1 inline-flex items-center gap-0.5 border-l border-[var(--border-hairline)] pl-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setPixivWorkLang('all');
                      if (lastSearchedQuery) void executeSearch(lastSearchedQuery, searchScope, 'all');
                    }}
                    className={`cursor-pointer rounded-md px-2 py-1 whitespace-nowrap ${
                      pixivWorkLang === 'all'
                        ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    Pixiv 全语言
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPixivWorkLang('zh-cn');
                      if (lastSearchedQuery) void executeSearch(lastSearchedQuery, searchScope, 'zh-cn');
                    }}
                    className={`cursor-pointer rounded-md px-2 py-1 whitespace-nowrap ${
                      pixivWorkLang === 'zh-cn'
                        ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    仅中文
                  </button>
                </div>
              )}
            </div>

            {searchGroups !== null && (
              <button
                type="button"
                onClick={clearSearch}
                className="cursor-pointer text-xs font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap"
              >
                清除搜索
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Unified Blended Search Results Stream */}
      {searchGroups !== null && (
        <section aria-live="polite" className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
            <h2 className="font-serif-reading text-lg font-semibold text-[var(--text-ink)] sm:text-xl">
              “{lastSearchedQuery}” 检索结果
            </h2>
            <span className="font-mono-num text-xs text-[var(--text-muted)]">
              已加载 {scopedLoadedCount} 部
              {scopedHasMore || scopedUpstreamTotal > scopedLoadedCount
                ? ` / ${scopedAnyEstimate ? '约 ' : ''}${scopedUpstreamTotal} 部`
                : ''}
            </span>
          </div>

          {/* Sort Controls */}
          {!searching && (
            <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] pb-2 text-xs">
              <span className="mr-1.5 text-[var(--text-muted)]">排序</span>
              {(
                [
                  { id: 'relevance', label: '综合' },
                  { id: 'latest', label: '最新' },
                  { id: 'favorites', label: '收藏' },
                  { id: 'words', label: '字数' },
                  { id: 'replies', label: '回复' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSortBy(s.id)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 whitespace-nowrap ${
                    sortBy === s.id
                      ? 'bg-[var(--text-ink)] font-medium text-[var(--bg-canvas)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {/* Compact Site Login / Challenge / Error Notices if any site failed */}
          {!searching && searchGroups.some((g) => g.requiresLogin || g.challengeRequired || g.error) && (
            <div className="space-y-2">
              {searchGroups
                .filter((g) => g.requiresLogin || g.challengeRequired || g.error)
                .map((g) =>
                  g.source === 'pixiv' && g.requiresLogin ? (
                    <div
                      key={g.source}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs"
                    >
                      <span className="text-[var(--text-secondary)]">
                        <strong className="text-[var(--text-ink)]">Pixiv：</strong>
                        需绑定 PHPSESSID 或跨端同步口令后方可检索
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenSiteConfig('pixiv')}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>绑定登录</span>
                      </button>
                    </div>
                  ) : (
                    <div
                      key={g.source}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                        <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                        <span>
                          <strong>{g.sourceName}：</strong>
                          {g.error || '当前需人机验证，请在「书源与账号」调整线路或凭证'}
                        </span>
                      </div>
                    </div>
                  )
                )}
            </div>
          )}

          {searching ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                />
              ))}
            </div>
          ) : mergedResults.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              暂无与“{lastSearchedQuery}”匹配的作品，可尝试换词检索。
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {mergedResults.map((book) => (
                  <BookCard
                    key={`${book.source}:${book.id}`}
                    book={book}
                    inBookshelf={isInBookshelf(book.source, book.id)}
                    onOpenBook={onOpenBook}
                    onToggleBookshelf={onToggleBookshelf}
                    onTriggerTagOrAuthor={onTriggerTagOrAuthor}
                  />
                ))}
              </div>

              {(scopedHasMore || loadingAll) && (
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  {loadingAll ? (
                    <>
                      <span className="font-mono-num rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2.5 text-xs font-medium text-[var(--text-secondary)]">
                        正在逐页补齐（已加载 {scopedLoadedCount}
                        {scopedUpstreamTotal > scopedLoadedCount
                          ? ` / ${scopedAnyEstimate ? '约' : ''}${scopedUpstreamTotal}`
                          : ''}
                        {' '}部）...
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          cancelLoadAllRef.current = true;
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                      >
                        停止加载
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => void loadNextPage()}
                        className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:opacity-50 whitespace-nowrap"
                      >
                        {loadingMore ? '正在加载下一页...' : '加载下一页'}
                      </button>
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => void loadAllRemaining()}
                        className="font-mono-num cursor-pointer rounded-lg bg-[var(--accent-primary)] px-5 py-2.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap dark:text-slate-950"
                      >
                        一键加载全部
                        {remainingEstimate > 0
                          ? `（${scopedAnyEstimate ? '约剩' : '剩'} ${remainingEstimate} 部）`
                          : ''}
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Continue Reading Strip */}
      {recentReads.length > 0 && (
        <section className="space-y-4">
          <div className="border-b border-[var(--border-hairline)] pb-2.5">
            <h2 className="font-serif-reading text-lg font-semibold text-[var(--text-ink)]">
              继续阅读
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {recentReads.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => onResumeReading(entry)}
                className="flex min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-left transition-colors duration-150 hover:border-[var(--accent-primary)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs text-[var(--text-muted)]">
                    {entry.book.sourceName} · {entry.book.author}
                  </p>
                  <h3 className="font-serif-reading mt-1 line-clamp-1 text-sm font-semibold text-[var(--text-ink)]">
                    {entry.book.title}
                  </h3>
                  <p className="mt-1.5 line-clamp-1 text-xs text-[var(--text-secondary)]">
                    读至：{entry.lastChapterTitle || '第 1 章'}
                    {entry.scrollPercent ? ` (${entry.scrollPercent}%)` : ''}
                  </p>
                </div>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)]">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>续读本章</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Live Feeds from the Three Sites */}
      {searchGroups === null && (
        <section className="space-y-9">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
            <h2 className="font-serif-reading text-lg font-semibold text-[var(--text-ink)] sm:text-xl">
              最新更新
            </h2>
            <button
              type="button"
              onClick={() => void loadAllFeeds()}
              disabled={loadingFeeds}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFeeds ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>刷新</span>
            </button>
          </div>

          {(['alicesw', 'chromaso', 'pixiv'] as SiteId[]).map((siteId) => {
            const feed = feeds[siteId];
            const siteLabel =
              siteId === 'alicesw' ? '爱丽丝书屋' : siteId === 'chromaso' ? 'M系镜像' : 'Pixiv 小说';
            return (
              <div key={siteId} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <h3 className="font-serif-reading text-base font-semibold text-[var(--text-ink)] sm:text-lg">
                      {siteLabel}
                    </h3>
                    {feed?.boardLabel && (
                      <span className="text-xs text-[var(--text-muted)]">· {feed.boardLabel}</span>
                    )}
                  </div>
                  {siteId === 'pixiv' && pixivLoggedInUser && (
                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setPixivWorkLang('all');
                          void loadAllFeeds('all');
                        }}
                        className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                          pixivWorkLang === 'all'
                            ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        全语言
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPixivWorkLang('zh-cn');
                          void loadAllFeeds('zh-cn');
                        }}
                        className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                          pixivWorkLang === 'zh-cn'
                            ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        仅中文
                      </button>
                    </div>
                  )}
                </div>

                {loadingFeeds && !feed ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                      />
                    ))}
                  </div>
                ) : siteId === 'pixiv' && (feed?.requiresLogin || feed?.challengeRequired) ? (
                  <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center sm:p-5">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-[var(--text-ink)]">
                        未绑定 Pixiv 登录
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        需绑定 Pixiv PHPSESSID 或跨端口令
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSiteConfig('pixiv')}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>去绑定</span>
                    </button>
                  </div>
                ) : feed?.challengeRequired ? (
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
                    <p className="text-sm font-medium text-[var(--text-ink)]">
                      {siteLabel} 需人机验证
                    </p>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {feed.challengeMessage}
                    </p>
                  </div>
                ) : feed?.items && feed.items.length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {feed.items.slice(0, 6).map((book) => (
                      <BookCard
                        key={`${book.source}:${book.id}`}
                        book={book}
                        inBookshelf={isInBookshelf(book.source, book.id)}
                        onOpenBook={onOpenBook}
                        onToggleBookshelf={onToggleBookshelf}
                        onTriggerTagOrAuthor={onTriggerTagOrAuthor}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-sm text-[var(--text-muted)]">
                    {feed?.error || `暂无 ${siteLabel} 列表数据`}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
