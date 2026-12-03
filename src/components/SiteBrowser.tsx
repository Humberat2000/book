import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Filter,
  Heart,
  Image,
  MessageSquare,
  PenTool,
  RotateCw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Tags,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type {
  BookTag,
  BookshelfEntry,
  CommunityPostsResponse,
  PixivFollowedUser,
  PixivWatchlistItem,
  RankingsResponse,
  SiteBrowseResponse,
  SiteFilterState,
  SiteId,
  SiteMetaResponse,
  SiteSessionStatus,
  TagCatalogResponse,
  UnifiedBook,
  ViewMode,
} from '../types/novel';
import { BookCard } from './BookCard';
import { PaginationBar } from './PaginationBar';
import { ScrollableStrip } from './ScrollableStrip';
import type { TagOrAuthorAction } from './TagActionPopover';

interface SiteBrowserProps {
  site: SiteId;
  viewMode: ViewMode;
  filterState: SiteFilterState;
  siteStatuses: SiteSessionStatus[];
  onUpdateFilter: (patch: Partial<SiteFilterState>) => void;
  onBoardsLoaded: (boards: Array<{ id: string; label: string }>) => void;
  isInBookshelf: (source: SiteId, id: string) => boolean;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onOpenBook: (book: UnifiedBook) => void;
  onOpenSiteConfig: (site: SiteId) => void;
  onRefreshSiteStatuses?: () => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onOpenAuthorProfile: (source: SiteId, authorId: string, authorName: string) => void;
  onOpenSeries?: (workType: 'novel' | 'manga', seriesId: string) => void;
  onReadWatchlistSeries?: (item: PixivWatchlistItem, mode: 'first' | 'latest') => Promise<void> | void;
  historyItems?: BookshelfEntry[];
  initialOriginalPath?: string;
}

const DEFAULT_ORIGINAL_PATHS: Record<SiteId, string> = {
  alicesw: '/',
  chromaso: '/forum/18',
  pixiv: '/novel',
};

function parseBookIdFromProxyPath(site: SiteId, path: string): string | null {
  if (site === 'alicesw') {
    const m = path.match(/\/books\/(\d+)/);
    return m ? m[1] : null;
  }
  if (site === 'chromaso') {
    const m = path.match(/\/thread\/(\d+)/);
    return m ? m[1] : null;
  }
  if (site === 'pixiv') {
    const m = path.match(/\/novel\/show\.php\?id=(\d+)/);
    return m ? m[1] : null;
  }
  return null;
}

export function SiteBrowser({
  site,
  viewMode,
  filterState,
  siteStatuses,
  onUpdateFilter,
  onBoardsLoaded,
  isInBookshelf,
  onToggleBookshelf,
  onOpenBook,
  onOpenSiteConfig,
  onRefreshSiteStatuses,
  onTriggerTagOrAuthor,
  onOpenAuthorProfile,
  onOpenSeries,
  onReadWatchlistSeries,
  historyItems = [],
  initialOriginalPath,
}: SiteBrowserProps) {
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<SiteBrowseResponse | null>(null);
  const [meta, setMeta] = useState<SiteMetaResponse | null>(null);

  // Pixiv inline pairing & search controls + tag autocomplete
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [redeemingPair, setRedeemingPair] = useState(false);
  const [pairNotice, setPairNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pixivSearchDraft, setPixivSearchDraft] = useState(filterState.q || '');
  const [siteSearchDraft, setSiteSearchDraft] = useState(filterState.q || '');
  const [tagSuggestions, setTagSuggestions] = useState<BookTag[]>([]);
  const [showTagSuggestions, setShowTagSuggestions] = useState(false);
  const [showPixivAdvanced, setShowPixivAdvanced] = useState(false);
  const [showFiltersDrawer, setShowFiltersDrawer] = useState(false);
  const [customMinWords, setCustomMinWords] = useState(filterState.tlt ? String(filterState.tlt) : '');
  const [customMaxWords, setCustomMaxWords] = useState(filterState.tgt ? String(filterState.tgt) : '');
  const [customScd, setCustomScd] = useState(filterState.scd || '');
  const [customEcd, setCustomEcd] = useState(filterState.ecd || '');
  const pixivSearchBoxRef = useRef<HTMLDivElement | null>(null);

  // Pixiv Following (isolated dual-column + user list)
  const [pixivFollowingSubTab, setPixivFollowingSubTab] = useState<'novels' | 'illusts' | 'users'>('novels');
  const [pixivFollowingPage, setPixivFollowingPage] = useState(1);
  const [pixivUsersTab, setPixivUsersTab] = useState<'show' | 'hide' | 'followers'>('show');
  const [pixivUsersPage, setPixivUsersPage] = useState(1);
  const [pixivUsersData, setPixivUsersData] = useState<{
    ok?: boolean;
    requiresLogin?: boolean;
    users: PixivFollowedUser[];
    total: number;
    hasMore: boolean;
    message?: string;
  } | null>(null);
  const [loadingPixivUsers, setLoadingPixivUsers] = useState(false);
  const [followingActionUserId, setFollowingActionUserId] = useState<string | null>(null);

  // Pixiv Watchlist (isolated dual-column novel/manga series)
  const [pixivWatchType, setPixivWatchType] = useState<'novel' | 'manga'>('novel');
  const [pixivWatchPage, setPixivWatchPage] = useState(1);
  const [pixivWatchData, setPixivWatchData] = useState<{
    ok?: boolean;
    requiresLogin?: boolean;
    items: PixivWatchlistItem[];
    page: number;
    totalPages?: number;
    hasMore: boolean;
    message?: string;
  } | null>(null);
  const [loadingPixivWatch, setLoadingPixivWatch] = useState(false);
  const [unwatchingSeriesKey, setUnwatchingSeriesKey] = useState<string | null>(null);
  const [readingWatchKey, setReadingWatchKey] = useState<string | null>(null);

  // Pixiv History (cloud + local merge)
  const [pixivCloudHistory, setPixivCloudHistory] = useState<UnifiedBook[]>([]);
  const [pixivHistoryRequiresPremium, setPixivHistoryRequiresPremium] = useState(false);
  const [pixivHistoryMessage, setPixivHistoryMessage] = useState<string | undefined>(undefined);
  const [loadingPixivHistory, setLoadingPixivHistory] = useState(false);
  const [pixivHistoryFilter, setPixivHistoryFilter] = useState<'all' | 'novel' | 'illust'>('all');

  // Full Tag Catalog Drawer / Panel state
  const [expandCategories, setExpandCategories] = useState(false);
  const [showFullTags, setShowFullTags] = useState(false);
  const [tagSearchInput, setTagSearchInput] = useState('');
  const [tagSort, setTagSort] = useState<'count' | 'newest' | 'name'>('count');
  const [tagLangFilter, setTagLangFilter] = useState<'all' | 'zh' | 'zh_trans'>('all');
  const [tagCatalog, setTagCatalog] = useState<BookTag[]>([]);
  const [tagCatalogTotal, setTagCatalogTotal] = useState(0);
  const [tagCatalogPage, setTagCatalogPage] = useState(1);
  const [tagCatalogHasMore, setTagCatalogHasMore] = useState(false);
  const [loadingTags, setLoadingTags] = useState(false);

  // Rankings & Community states
  const [rankingTab, setRankingTab] = useState('hot');
  const [pixivRankWorkType, setPixivRankWorkType] = useState<'novel' | 'illust'>('novel');
  const [pixivRankMode, setPixivRankMode] = useState<'daily' | 'weekly' | 'monthly' | 'rookie' | 'male' | 'female'>('daily');
  const [pixivRankPage, setPixivRankPage] = useState(1);
  const [rankingPeriod, setRankingPeriod] = useState<'day' | 'week' | 'month' | 'total'>('week');
  const [rankingPage, setRankingPage] = useState(1);
  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const [rankingData, setRankingData] = useState<RankingsResponse | null>(null);
  const [loadingRankings, setLoadingRankings] = useState(false);
  const [loadingMoreRankings, setLoadingMoreRankings] = useState(false);

  const [communityData, setCommunityData] = useState<CommunityPostsResponse | null>(null);
  const [communityPage, setCommunityPage] = useState(1);
  const [loadingCommunity, setLoadingCommunity] = useState(false);

  // Native Compose Forms state
  const [showNewThreadForm, setShowNewThreadForm] = useState(false);
  const [threadForumId, setThreadForumId] = useState('18');
  const [threadTitle, setThreadTitle] = useState('');
  const [threadContent, setThreadContent] = useState('');
  const [postContent, setPostContent] = useState('');
  const [postAnonymous, setPostAnonymous] = useState(false);
  const [submittingPost, setSubmittingPost] = useState(false);
  const [postNotice, setPostNotice] = useState<string | null>(null);

  // AliceSW Author Studio state
  const [myAuthorBooks, setMyAuthorBooks] = useState<UnifiedBook[]>([]);
  const [newBookTitle, setNewBookTitle] = useState('');
  const [newBookCatId, setNewBookCatId] = useState('20');
  const [newBookSynopsis, setNewBookSynopsis] = useState('');
  const [chapBookId, setChapBookId] = useState('');
  const [chapTitle, setChapTitle] = useState('');
  const [chapContent, setChapContent] = useState('');
  const [authorNotice, setAuthorNotice] = useState<string | null>(null);
  const [submittingAuthor, setSubmittingAuthor] = useState(false);

  // Full-site proxy iframe state
  const [proxyPath, setProxyPath] = useState(initialOriginalPath || DEFAULT_ORIGINAL_PATHS[site]);
  const [addressInput, setAddressInput] = useState(initialOriginalPath || DEFAULT_ORIGINAL_PATHS[site]);
  const [iframeKey, setIframeKey] = useState(0);
  const [pageTitle, setPageTitle] = useState('');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const activeStatus = siteStatuses.find((s) => s.source === site);
  const activeOrigin = (() => {
    const raw = activeStatus?.baseUrl || activeStatus?.defaultBaseUrl || 'https://www.alicesw.com';
    try {
      return new URL(raw).origin;
    } catch {
      return raw;
    }
  })();

  useEffect(() => {
    const nextPath = initialOriginalPath || DEFAULT_ORIGINAL_PATHS[site];
    setProxyPath(nextPath);
    setAddressInput(nextPath);
    setIframeKey((k) => k + 1);
  }, [site, initialOriginalPath]);

  // Reset filters drawer & tags panel when switching sites
  useEffect(() => {
    setExpandCategories(false);
    setShowFullTags(false);
    setShowFiltersDrawer(false);
    setTagSearchInput('');
    setTagLangFilter('all');
    setTagCatalog([]);
    setTagCatalogPage(1);
  }, [site]);

  // Fetch site meta (categories, hot tags, sort options)
  useEffect(() => {
    let cancelled = false;
    apiFetch(`/api/meta/${site}`)
      .then((r) => r.json())
      .then((m: SiteMetaResponse) => {
        if (cancelled) return;
        setMeta(m);
        if (m.boards?.length) onBoardsLoaded(m.boards);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, [site]);

  // Fetch full sortable tag catalog when expanded
  const fetchTagCatalog = async (
    targetPage: number,
    append = false,
    qVal = tagSearchInput,
    sortVal = tagSort,
    langVal = tagLangFilter
  ) => {
    setLoadingTags(true);
    try {
      const params = new URLSearchParams({
        sort: sortVal,
        page: String(targetPage),
        pageSize: '120',
      });
      if (qVal.trim()) params.set('q', qVal.trim());
      if (site === 'pixiv' && langVal !== 'all') params.set('lang', langVal);
      const res = await apiFetch(`/api/tags/${site}?${params.toString()}`);
      const d: TagCatalogResponse = await res.json();
      setTagCatalogTotal(d.total || 0);
      setTagCatalogHasMore(Boolean(d.hasMore));
      setTagCatalogPage(targetPage);
      setTagCatalog((prev) => (append ? [...prev, ...(d.tags || [])] : d.tags || []));
    } finally {
      setLoadingTags(false);
    }
  };

  useEffect(() => {
    if (!showFullTags) return;
    const timer = setTimeout(() => {
      void fetchTagCatalog(1, false, tagSearchInput, tagSort, tagLangFilter);
    }, 180);
    return () => clearTimeout(timer);
  }, [showFullTags, site, tagSearchInput, tagSort, tagLangFilter]);

  useEffect(() => {
    if (site === 'pixiv') {
      setPixivSearchDraft(filterState.q || '');
      setCustomMinWords(filterState.tlt ? String(filterState.tlt) : '');
      setCustomMaxWords(filterState.tgt ? String(filterState.tgt) : '');
      setCustomScd(filterState.scd || '');
      setCustomEcd(filterState.ecd || '');
    } else {
      setSiteSearchDraft(filterState.q || '');
    }
  }, [site, filterState.q, filterState.tlt, filterState.tgt, filterState.scd, filterState.ecd]);

  // Close Pixiv tag autocomplete on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (pixivSearchBoxRef.current && !pixivSearchBoxRef.current.contains(e.target as Node)) {
        setShowTagSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced Pixiv search autocomplete
  useEffect(() => {
    if (site !== 'pixiv' || filterState.board !== 'discover') {
      setTagSuggestions([]);
      return;
    }
    const q = pixivSearchDraft.trim();
    if (!q) {
      setTagSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      apiFetch(`/api/pixiv/tags/suggest?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((d: { tags?: BookTag[] }) => {
          if (!cancelled) setTagSuggestions(d.tags || []);
        })
        .catch(() => {
          if (!cancelled) setTagSuggestions([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [site, filterState.board, pixivSearchDraft]);

  // Fetch Native Browse List
  useEffect(() => {
    if (viewMode !== 'native') return;
    if (
      (site === 'alicesw' &&
        (filterState.board === 'rankings' ||
          filterState.board === 'community' ||
          filterState.board === 'author_center')) ||
      (site === 'pixiv' &&
        (filterState.board === 'rankings' ||
          filterState.board === 'watchlist' ||
          filterState.board === 'history' ||
          (filterState.board === 'following' && pixivFollowingSubTab === 'users')))
    ) {
      return;
    }

    let cancelled = false;
    setLoading(true);

    const params = new URLSearchParams();
    params.set('board', filterState.board);

    if (site === 'pixiv') {
      if (filterState.board === 'following') {
        params.set('workType', pixivFollowingSubTab === 'illusts' ? 'illust' : 'novel');
        params.set('page', String(pixivFollowingPage));
      } else {
        // Discover / Search (isolated filterState)
        params.set('page', String(filterState.page));
        params.set('workType', filterState.workType || 'novel');
        params.set('discoverFeed', filterState.discoverFeed || 'catalog');
        params.set('workLang', filterState.workLang || 'all');
        params.set('ageMode', filterState.ageMode || 'all');
        if (filterState.categoryId) params.set('categoryId', filterState.categoryId);
        if (filterState.tagId) params.set('tagId', filterState.tagId);
        if (filterState.tagName) params.set('tagName', filterState.tagName);
        if (filterState.sort) params.set('sort', filterState.sort);
        if (filterState.q) params.set('q', filterState.q);
        if (filterState.searchMode) params.set('searchMode', filterState.searchMode);
        if (filterState.lengthPreset && filterState.lengthPreset !== 'all') {
          params.set('lengthPreset', filterState.lengthPreset);
        }
        if (typeof filterState.tlt === 'number' && filterState.tlt > 0) params.set('tlt', String(filterState.tlt));
        if (typeof filterState.tgt === 'number' && filterState.tgt > 0) params.set('tgt', String(filterState.tgt));
        if (filterState.bookmarkThreshold) params.set('bookmarkThreshold', filterState.bookmarkThreshold);
        if (filterState.originalFilter && filterState.originalFilter !== 'all') {
          params.set('originalFilter', filterState.originalFilter);
        }
        if (filterState.aiFilter && filterState.aiFilter !== 'all') {
          params.set('aiFilter', filterState.aiFilter);
        }
        if (filterState.dateRange && filterState.dateRange !== 'all') {
          params.set('dateRange', filterState.dateRange);
        }
        if (filterState.scd) params.set('scd', filterState.scd);
        if (filterState.ecd) params.set('ecd', filterState.ecd);
      }
    } else {
      params.set('page', String(filterState.page));
      if (filterState.categoryId) params.set('categoryId', filterState.categoryId);
      if (filterState.tagId) params.set('tagId', filterState.tagId);
      if (filterState.tagName) params.set('tagName', filterState.tagName);
      if (site === 'alicesw' && filterState.tagMatchMode) {
        params.set('tagMatchMode', filterState.tagMatchMode);
      }
      if (filterState.status && filterState.status !== 'all') params.set('status', filterState.status);
      if (filterState.originalOnly) params.set('original', 'true');
      if (filterState.sort) params.set('sort', filterState.sort);
      if (filterState.q) params.set('q', filterState.q);
      if (site === 'chromaso') {
        if (filterState.searchScope) params.set('searchScope', filterState.searchScope);
        const isKwOrFallback =
          Boolean(filterState.q?.trim()) || (!filterState.tagId && Boolean(filterState.tagName));
        const effectiveMinWords =
          typeof filterState.minWords === 'number'
            ? filterState.minWords
            : !isKwOrFallback && (filterState.board === '18' || Boolean(filterState.tagId))
              ? 1000
              : 0;
        params.set('minWords', String(effectiveMinWords));
      }
    }

    apiFetch(`/api/browse/${site}?${params.toString()}`)
      .then((r) => r.json())
      .then((res: SiteBrowseResponse) => {
        if (cancelled) return;
        setData(res);
      })
      .catch(() => {
        if (!cancelled) {
          setData({
            source: site,
            sourceName: site,
            boardLabel: '加载失败',
            items: [],
            page: filterState.page,
            hasMore: false,
            boards: [],
            error: '网络请求失败，请检查网络连接。',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    site,
    viewMode,
    filterState,
    activeStatus?.loggedInUser,
    reloadNonce,
    pixivFollowingSubTab,
    pixivFollowingPage,
  ]);

  // Fetch Pixiv Following Users (when board === 'following' && subTab === 'users')
  useEffect(() => {
    if (
      viewMode !== 'native' ||
      site !== 'pixiv' ||
      filterState.board !== 'following' ||
      pixivFollowingSubTab !== 'users' ||
      !activeStatus?.loggedInUser
    ) {
      return;
    }
    let cancelled = false;
    setLoadingPixivUsers(true);
    apiFetch(`/api/pixiv/following/users?rest=${pixivUsersTab}&page=${pixivUsersPage}`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setPixivUsersData(d);
      })
      .catch(() => {
        if (!cancelled) setPixivUsersData({ ok: false, users: [], total: 0, hasMore: false, message: '加载关注列表失败' });
      })
      .finally(() => {
        if (!cancelled) setLoadingPixivUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [site, viewMode, filterState.board, pixivFollowingSubTab, pixivUsersTab, pixivUsersPage, activeStatus?.loggedInUser, reloadNonce]);

  // Fetch Pixiv Watchlist (when board === 'watchlist')
  useEffect(() => {
    if (
      viewMode !== 'native' ||
      site !== 'pixiv' ||
      filterState.board !== 'watchlist' ||
      !activeStatus?.loggedInUser
    ) {
      return;
    }
    let cancelled = false;
    setLoadingPixivWatch(true);
    apiFetch(`/api/pixiv/watchlist?type=${pixivWatchType}&page=${pixivWatchPage}`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setPixivWatchData(d);
      })
      .catch(() => {
        if (!cancelled) setPixivWatchData({ ok: false, items: [], page: pixivWatchPage, hasMore: false, message: '加载追更列表失败' });
      })
      .finally(() => {
        if (!cancelled) setLoadingPixivWatch(false);
      });
    return () => {
      cancelled = true;
    };
  }, [site, viewMode, filterState.board, pixivWatchType, pixivWatchPage, activeStatus?.loggedInUser, reloadNonce]);

  // Fetch Pixiv Cloud History (when board === 'history')
  useEffect(() => {
    if (
      viewMode !== 'native' ||
      site !== 'pixiv' ||
      filterState.board !== 'history' ||
      !activeStatus?.loggedInUser
    ) {
      return;
    }
    let cancelled = false;
    setLoadingPixivHistory(true);
    apiFetch('/api/pixiv/history')
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setPixivCloudHistory(d.items || []);
        setPixivHistoryRequiresPremium(Boolean(d.requiresPremium));
        setPixivHistoryMessage(d.message);
      })
      .catch(() => {
        if (!cancelled) setPixivHistoryMessage('获取云端足迹失败，以下展示本地阅读与看图记录。');
      })
      .finally(() => {
        if (!cancelled) setLoadingPixivHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [site, viewMode, filterState.board, activeStatus?.loggedInUser, reloadNonce]);

  // Fetch Rankings (for alicesw and pixiv rankings tabs)
  useEffect(() => {
    if (viewMode !== 'native' || filterState.board !== 'rankings') return;
    if (site !== 'alicesw' && site !== 'pixiv') return;

    let cancelled = false;
    setLoadingRankings(true);

    if (site === 'pixiv') {
      const params = new URLSearchParams({
        tab: pixivRankMode,
        workType: pixivRankWorkType,
        page: String(pixivRankPage),
        ageMode: filterState.ageMode || 'all',
        workLang: pixivRankWorkType === 'illust' ? 'all' : filterState.workLang || 'all',
      });
      apiFetch(`/api/rankings/pixiv?${params.toString()}`)
        .then((r) => r.json())
        .then((d: RankingsResponse) => {
          if (!cancelled) setRankingData(d);
        })
        .finally(() => {
          if (!cancelled) setLoadingRankings(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setRankingPage(1);
    apiFetch(
      `/api/rankings/alicesw?tab=${encodeURIComponent(rankingTab)}&period=${encodeURIComponent(rankingPeriod)}&page=1`
    )
      .then((r) => r.json())
      .then((d: RankingsResponse) => {
        if (!cancelled) setRankingData(d);
      })
      .finally(() => {
        if (!cancelled) setLoadingRankings(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    site,
    viewMode,
    filterState.board,
    filterState.ageMode,
    filterState.workLang,
    rankingTab,
    rankingPeriod,
    pixivRankWorkType,
    pixivRankMode,
    pixivRankPage,
    activeStatus?.loggedInUser,
    reloadNonce,
  ]);

  const handleLoadMoreRankings = async () => {
    if (loadingMoreRankings || !rankingData?.hasMore) return;
    const nextPage = rankingPage + 1;
    setLoadingMoreRankings(true);
    try {
      const res = await apiFetch(
        `/api/rankings/alicesw?tab=${encodeURIComponent(rankingTab)}&period=${encodeURIComponent(rankingPeriod)}&page=${nextPage}`
      );
      const d: RankingsResponse = await res.json();
      setRankingPage(nextPage);
      setRankingData((prev) => {
        if (!prev) return d;
        const existing = new Set(prev.books.map((b) => b.id));
        return {
          ...prev,
          page: nextPage,
          hasMore: Boolean(d.hasMore),
          books: [...prev.books, ...d.books.filter((b) => !existing.has(b.id))],
        };
      });
    } finally {
      setLoadingMoreRankings(false);
    }
  };

  // Fetch Community Posts (for alicesw community tab)
  const loadCommunity = async (targetPage: number) => {
    setLoadingCommunity(true);
    try {
      const res = await apiFetch(`/api/community/alicesw?page=${targetPage}`);
      const d: CommunityPostsResponse = await res.json();
      setCommunityData(d);
    } finally {
      setLoadingCommunity(false);
    }
  };

  useEffect(() => {
    if (viewMode !== 'native' || site !== 'alicesw' || filterState.board !== 'community') return;
    void loadCommunity(communityPage);
  }, [site, viewMode, filterState.board, communityPage]);

  // Fetch Author's own books in author_center
  useEffect(() => {
    if (viewMode !== 'native' || site !== 'alicesw' || filterState.board !== 'author_center') return;
    apiFetch('/api/author/alicesw/my-books')
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && Array.isArray(d.books)) {
          setMyAuthorBooks(d.books);
          if (d.books.length > 0 && !chapBookId) {
            setChapBookId(String(d.books[0].id).split(':')[0]);
          }
        }
      })
      .catch(() => {
        // ignore
      });
  }, [site, viewMode, filterState.board]);

  // Proxy bridge message listener (navigation + login state sync + Cloudflare guide actions)
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'MOYUN_PROXY_NAV' && event.data?.site === site) {
        if (typeof event.data.path === 'string') {
          setAddressInput(event.data.path);
        }
        if (typeof event.data.title === 'string') {
          setPageTitle(event.data.title);
        }
      } else if (event.data?.type === 'MOYUN_PROXY_SESSION_CHANGED' && event.data?.site === site) {
        if (event.data.loggedInUser !== activeStatus?.loggedInUser && onRefreshSiteStatuses) {
          onRefreshSiteStatuses();
        }
      } else if (event.data?.type === 'MOYUN_PROXY_CHALLENGE') {
        if (event.data.action === 'open_config') {
          onOpenSiteConfig((event.data.site as SiteId) || site);
        }
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [site, activeStatus?.loggedInUser, onOpenSiteConfig, onRefreshSiteStatuses]);

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = addressInput.trim().startsWith('/') ? addressInput.trim() : `/${addressInput.trim()}`;
    setProxyPath(cleaned);
    setIframeKey((k) => k + 1);
  };

  const detectedBookId = parseBookIdFromProxyPath(site, addressInput);

  const extractCurrentBookToReader = () => {
    if (!detectedBookId) return;
    onOpenBook({
      id: detectedBookId,
      source: site,
      sourceName: site === 'alicesw' ? '爱丽丝书屋' : site === 'chromaso' ? 'M系镜像' : 'Pixiv 小说',
      title: pageTitle || '正在载入作品...',
      author: '',
      category: '',
      tags: [],
      summary: '',
      sourcePath: addressInput,
      externalUrl: `${activeOrigin}${addressInput}`,
    });
  };

  const handleRedeemPairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairCodeInput.trim() || redeemingPair) return;
    setRedeemingPair(true);
    setPairNotice(null);
    try {
      const res = await apiFetch('/api/session/pairing/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pairCodeInput.trim() }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setPairNotice({ ok: true, text: d.message || '同步成功，正在载入 Pixiv 小说...' });
        setPairCodeInput('');
        onRefreshSiteStatuses?.();
        setReloadNonce((n) => n + 1);
      } else {
        setPairNotice({ ok: false, text: d.error || '同步口令无效或已过期' });
      }
    } catch {
      setPairNotice({ ok: false, text: '同步请求失败，请检查网络' });
    } finally {
      setRedeemingPair(false);
    }
  };

  const handlePublishCommunityPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postContent.trim()) return;
    setSubmittingPost(true);
    setPostNotice(null);
    try {
      const res = await apiFetch('/api/interact/alicesw/post', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: postContent.trim(),
          isAnonymous: postAnonymous,
        }),
      });
      const d = await res.json();
      setPostNotice(d.message || (d.ok ? '动态已发布' : '发布失败'));
      if (d.ok) {
        setPostContent('');
        void loadCommunity(1);
      }
    } catch {
      setPostNotice('网络请求失败');
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleLikeCommunityPost = async (postId: string, currentlyLiked?: boolean) => {
    try {
      const res = await apiFetch('/api/interact/alicesw/post/like', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ postId, liked: Boolean(currentlyLiked) }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setCommunityData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            posts: prev.posts.map((p) =>
              p.id === postId
                ? {
                    ...p,
                    isLiked: Boolean(d.liked),
                    likeCount: Math.max(0, p.likeCount + (d.liked ? 1 : -1)),
                  }
                : p
            ),
          };
        });
      } else {
        setPostNotice(d.message || '请先登录爱丽丝书屋账号后再点赞');
      }
    } catch {
      setPostNotice('网络请求失败');
    }
  };

  const handlePublishChromasoThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!threadTitle.trim() || !threadContent.trim()) return;
    setSubmittingPost(true);
    setPostNotice(null);
    try {
      const res = await apiFetch('/api/interact/chromaso/post', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          forumId: threadForumId,
          title: threadTitle.trim(),
          content: threadContent.trim(),
        }),
      });
      const d = await res.json();
      setPostNotice(d.message || (d.ok ? '主题已提交' : '发帖失败'));
      if (d.ok) {
        setThreadTitle('');
        setThreadContent('');
        setShowNewThreadForm(false);
        onUpdateFilter({ page: 1 });
      }
    } catch {
      setPostNotice('网络请求失败');
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleCreateBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBookTitle.trim()) return;
    setSubmittingAuthor(true);
    setAuthorNotice(null);
    try {
      const res = await apiFetch('/api/interact/alicesw/book', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: newBookTitle.trim(),
          categoryId: newBookCatId,
          synopsis: newBookSynopsis.trim(),
          isOriginal: true,
        }),
      });
      const d = await res.json();
      setAuthorNotice(d.message || '操作完成');
      if (d.ok) {
        if (d.data?.id) setChapBookId(String(d.data.id));
        setNewBookTitle('');
        setNewBookSynopsis('');
      }
    } catch {
      setAuthorNotice('网络请求失败');
    } finally {
      setSubmittingAuthor(false);
    }
  };

  const handlePublishChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapBookId.trim() || !chapTitle.trim() || !chapContent.trim()) return;
    setSubmittingAuthor(true);
    setAuthorNotice(null);
    try {
      const res = await apiFetch('/api/interact/alicesw/chapter', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          bookId: chapBookId.trim(),
          title: chapTitle.trim(),
          content: chapContent,
        }),
      });
      const d = await res.json();
      setAuthorNotice(d.message || '操作完成');
      if (d.ok) {
        setChapTitle('');
        setChapContent('');
      }
    } catch {
      setAuthorNotice('网络请求失败');
    } finally {
      setSubmittingAuthor(false);
    }
  };

  // ==================== FULL-SITE PROXY MODE ====================
  if (viewMode === 'original' && site !== 'pixiv') {
    const iframeSrc = `/api/proxy/${site}${proxyPath.startsWith('/') ? proxyPath : `/${proxyPath}`}`;
    const quickShortcuts =
      site === 'alicesw'
        ? [
            { label: '首页', path: '/' },
            { label: '排行榜', path: '/rankings' },
            { label: '书架收藏', path: '/bookshelf' },
            { label: '创作中心', path: '/author' },
            { label: '动态广场', path: '/community' },
          ]
        : [
            { label: '首页动态', path: '/' },
            { label: '小说文字区', path: '/forum/18' },
            { label: '小说求助', path: '/forum/50' },
            { label: '插画漫画', path: '/forum/3' },
            { label: '搜索页', path: '/search' },
          ];

    return (
      <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6">
        <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="后退"
                onClick={() => iframeRef.current?.contentWindow?.history.back()}
                className="cursor-pointer rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-ink)]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                title="前进"
                onClick={() => iframeRef.current?.contentWindow?.history.forward()}
                className="cursor-pointer rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-ink)]"
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                title="刷新原站"
                onClick={() => setIframeKey((k) => k + 1)}
                className="cursor-pointer rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-ink)]"
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleAddressSubmit} className="flex min-w-0 w-full flex-1 items-center gap-2 sm:w-auto sm:min-w-[200px]">
              <span className="hidden text-xs font-medium text-[var(--text-muted)] sm:inline whitespace-nowrap">
                {activeOrigin}
              </span>
              <input
                type="text"
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                aria-label="原站站内路径"
                className="font-mono-num w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </form>

            <div className="flex items-center gap-2">
              {detectedBookId && (
                <button
                  type="button"
                  onClick={extractCurrentBookToReader}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-white dark:text-slate-950 whitespace-nowrap"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>提取至原生阅读器</span>
                </button>
              )}
              <a
                href={`${activeOrigin}${addressInput}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>外部打开</span>
              </a>
            </div>
          </div>

          <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs">
            <span className="shrink-0 text-[var(--text-muted)] whitespace-nowrap">原站直达</span>
            <ScrollableStrip wrapOnDesktop className="min-w-0 flex-1">
              {quickShortcuts.map((sc) => (
                <button
                  key={sc.path}
                  type="button"
                  onClick={() => {
                    setProxyPath(sc.path);
                    setAddressInput(sc.path);
                    setIframeKey((k) => k + 1);
                  }}
                  className="cursor-pointer rounded-md px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                >
                  {sc.label}
                </button>
              ))}
            </ScrollableStrip>
          </div>

          <iframe
            key={iframeKey}
            ref={iframeRef}
            src={iframeSrc}
            title={`${site} 原站完整模式`}
            sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-downloads"
            className="h-[78vh] w-full bg-white"
          />
        </div>
      </div>
    );
  }

  // ==================== PIXIV STRICT LOGIN GATE ====================
  const pixivRequiresLogin =
    site === 'pixiv' &&
    (!activeStatus?.loggedInUser ||
      Boolean(data?.requiresLogin) ||
      Boolean(rankingData?.requiresLogin) ||
      Boolean(pixivWatchData?.requiresLogin) ||
      Boolean(pixivUsersData?.requiresLogin));

  if (pixivRequiresLogin) {
    return (
      <div className="mx-auto max-w-4xl space-y-6 px-3.5 py-6 sm:px-6 sm:py-8">
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] sm:p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
            <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
              登录 Pixiv 后访问
            </h1>
            <button
              type="button"
              onClick={() => onOpenSiteConfig('pixiv')}
              className="cursor-pointer rounded-xl bg-[var(--accent-primary)] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
            >
              绑定 PHPSESSID（含教程）
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2">
              <h2 className="text-sm font-semibold text-[var(--text-ink)]">方法一：粘贴 PHPSESSID</h2>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                电脑（F12）或手机浏览器（Via / X浏览器 / 狐猴 / iOS Alook）登录 pixiv.net 后，复制 PHPSESSID 粘贴到「书源与账号」即可生效。
              </p>
              <button
                type="button"
                onClick={() => onOpenSiteConfig('pixiv')}
                className="cursor-pointer text-xs font-medium text-[var(--accent-primary)] hover:underline"
              >
                打开详细教程 →
              </button>
            </div>

            <form
              onSubmit={handleRedeemPairingCode}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5"
            >
              <h2 className="text-sm font-semibold text-[var(--text-ink)]">方法二：6 位跨端同步口令</h2>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                在已登录的电脑端「书源与账号」生成 6 位口令，在此输入即可同步至当前设备：
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={8}
                  value={pairCodeInput}
                  onChange={(e) => setPairCodeInput(e.target.value.toUpperCase())}
                  placeholder="输入 6 位口令，如 8K4M2P"
                  className="font-mono-num w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs uppercase text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={redeemingPair || pairCodeInput.trim().length < 4}
                  className="cursor-pointer rounded-xl bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
                >
                  {redeemingPair ? '同步中...' : '同步'}
                </button>
              </div>
              {pairNotice && (
                <p className={`text-xs ${pairNotice.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {pairNotice.text}
                </p>
              )}
            </form>
          </div>
        </div>
      </div>
    );
  }

  // ==================== PIXIV FOLLOWING BOARD (ISOLATED DUAL-COLUMN + USERS) ====================
  if (site === 'pixiv' && filterState.board === 'following') {
    const handleFollowToggle = async (userId: string, action: 'follow' | 'unfollow', restrict: 'show' | 'hide') => {
      if (followingActionUserId) return;
      setFollowingActionUserId(userId);
      try {
        const res = await apiFetch('/api/interact/pixiv/follow', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, action, restrict }),
        });
        const d = await res.json();
        if (d.ok) {
          setPixivUsersData((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              users: prev.users
                .map((u) =>
                  u.userId === userId
                    ? { ...u, isFollowed: Boolean(d.isFollowed), restrict: d.restrict || restrict }
                    : u
                )
                .filter((u) => (pixivUsersTab === 'followers' ? true : u.isFollowed && u.restrict === pixivUsersTab)),
            };
          });
        }
      } finally {
        setFollowingActionUserId(null);
      }
    };

    return (
      <div className="mx-auto max-w-7xl min-w-0 space-y-5 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-1">
          <div className="flex min-w-0 items-center gap-4">
            <h1 className="font-serif-reading pb-2 text-xl font-bold text-[var(--text-ink)] whitespace-nowrap sm:text-2xl">
              关注更新
            </h1>
            <div className="flex items-center gap-3">
              {(
                [
                  { id: 'novels', label: '小说', icon: BookOpen },
                  { id: 'illusts', label: '插画·漫画', icon: Image },
                  { id: 'users', label: '关注者', icon: Users },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = pixivFollowingSubTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setPixivFollowingSubTab(tab.id);
                      setPixivFollowingPage(1);
                    }}
                    className={`relative inline-flex cursor-pointer items-center gap-1.5 px-1 pb-2.5 pt-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm ${
                      active
                        ? 'font-semibold text-[var(--text-ink)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tab.label}</span>
                    {active && (
                      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent-primary)]" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {pixivFollowingSubTab === 'users' && (
            <div className="mb-1.5 inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
              {(
                [
                  { id: 'show', label: '公开关注' },
                  { id: 'hide', label: '悄悄关注' },
                  { id: 'followers', label: '粉丝' },
                ] as const
              ).map((ut) => (
                <button
                  key={ut.id}
                  type="button"
                  onClick={() => {
                    setPixivUsersPage(1);
                    setPixivUsersTab(ut.id);
                  }}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    pixivUsersTab === ut.id
                      ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {ut.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {pixivFollowingSubTab === 'users' ? (
          loadingPixivUsers ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
              ))}
            </div>
          ) : !pixivUsersData?.users?.length ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]">
              {pixivUsersData?.message || '暂无用户记录'}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {pixivUsersData.users.map((u) => (
                  <article
                    key={u.userId}
                    className="flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)]"
                  >
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenAuthorProfile('pixiv', u.userId, u.userName)}
                        className="flex min-w-0 cursor-pointer items-center gap-3 text-left"
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          {u.avatarUrl ? (
                            <img
                              src={u.avatarUrl}
                              alt={u.userName}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <User className="h-5 w-5 text-[var(--text-muted)]" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate text-sm font-semibold text-[var(--text-ink)] hover:text-[var(--accent-primary)]">
                            {u.userName}
                          </h3>
                          {u.bio && (
                            <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-muted)]">{u.bio}</p>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5 text-xs">
                        {u.isFollowed ? (
                          <button
                            type="button"
                            disabled={followingActionUserId === u.userId}
                            onClick={() => void handleFollowToggle(u.userId, 'unfollow', u.restrict)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[var(--text-secondary)] hover:border-rose-400 hover:text-rose-500 whitespace-nowrap shrink-0"
                          >
                            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{u.restrict === 'hide' ? '悄悄关注中' : '已关注'}</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={followingActionUserId === u.userId}
                              onClick={() => void handleFollowToggle(u.userId, 'follow', 'show')}
                              className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-2.5 py-1 font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                            >
                              公开关注
                            </button>
                            <button
                              type="button"
                              disabled={followingActionUserId === u.userId}
                              onClick={() => void handleFollowToggle(u.userId, 'follow', 'hide')}
                              className="cursor-pointer rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                            >
                              悄悄关注
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {u.recentWorks?.length > 0 && (
                      <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                        {u.recentWorks.slice(0, 3).map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => onOpenBook(w)}
                            className="group cursor-pointer overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-left"
                          >
                            {w.coverUrl ? (
                              <div className="aspect-[4/3] w-full overflow-hidden bg-[var(--bg-subtle)]">
                                <img
                                  src={w.coverUrl}
                                  alt={w.title}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover transition-transform group-hover:scale-105"
                                />
                              </div>
                            ) : null}
                            <p className="truncate px-2 py-1.5 text-[11px] text-[var(--text-secondary)] group-hover:text-[var(--accent-primary)]">
                              {w.title}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>

              <PaginationBar
                currentPage={pixivUsersPage}
                totalPages={
                  typeof pixivUsersData.total === 'number' && pixivUsersData.total > 0
                    ? Math.max(1, Math.ceil(pixivUsersData.total / 24))
                    : undefined
                }
                hasMore={Boolean(pixivUsersData.hasMore)}
                loading={loadingPixivUsers}
                summaryText={`第 ${pixivUsersPage} 页 · 共 ${pixivUsersData.total} 位`}
                onPageChange={(nextPage) => {
                  setPixivUsersPage(nextPage);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            </>
          )
        ) : loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
            ))}
          </div>
        ) : !data?.items?.length ? (
          <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]">
            <p>{data?.emptyHint || '暂无关注更新'}</p>
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPixivFollowingSubTab(pixivFollowingSubTab === 'novels' ? 'illusts' : 'novels')}
                className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-ink)]"
              >
                切换「{pixivFollowingSubTab === 'novels' ? '插画·漫画' : '小说'}」
              </button>
              <button
                type="button"
                onClick={() => onUpdateFilter({ board: 'discover', page: 1 })}
                className="cursor-pointer rounded-xl bg-[var(--accent-primary)] px-3 py-1.5 font-medium text-white dark:text-slate-950"
              >
                去发现书库
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.items.map((book) => (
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

            <PaginationBar
              currentPage={pixivFollowingPage}
              totalPages={data.totalPages}
              hasMore={Boolean(data.hasMore)}
              loading={loading}
              onPageChange={(nextPage) => {
                setPixivFollowingPage(nextPage);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          </>
        )}
      </div>
    );
  }

  // ==================== PIXIV WATCHLIST BOARD (ISOLATED DUAL-COLUMN SERIES) ====================
  if (site === 'pixiv' && filterState.board === 'watchlist') {
    const handleUnwatch = async (item: PixivWatchlistItem) => {
      const key = `${item.workType}:${item.id}`;
      if (unwatchingSeriesKey) return;
      setUnwatchingSeriesKey(key);
      try {
        const res = await apiFetch('/api/interact/pixiv/watch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seriesId: item.id, workType: item.workType, action: 'unwatch' }),
        });
        const d = await res.json();
        if (d.ok) {
          setPixivWatchData((prev) =>
            prev ? { ...prev, items: prev.items.filter((x) => `${x.workType}:${x.id}` !== key) } : prev
          );
        }
      } finally {
        setUnwatchingSeriesKey(null);
      }
    };

    const handleDirectRead = async (item: PixivWatchlistItem, mode: 'first' | 'latest') => {
      const actionKey = `${item.workType}:${item.id}:${mode}`;
      if (readingWatchKey) return;
      setReadingWatchKey(actionKey);
      try {
        await onReadWatchlistSeries?.(item, mode);
      } finally {
        setReadingWatchKey(null);
      }
    };

    return (
      <div className="mx-auto max-w-7xl min-w-0 space-y-5 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-1">
          <h1 className="font-serif-reading pb-2 text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
            追更列表
          </h1>
          <div className="flex items-center gap-3">
            {(
              [
                { id: 'novel', label: '小说系列', icon: BookOpen },
                { id: 'manga', label: '连载漫画', icon: Image },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = pixivWatchType === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setPixivWatchType(t.id);
                    setPixivWatchPage(1);
                  }}
                  className={`relative inline-flex cursor-pointer items-center gap-1.5 px-1 pb-2.5 pt-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm ${
                    active
                      ? 'font-semibold text-[var(--text-ink)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.label}</span>
                  {active && (
                    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent-primary)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {loadingPixivWatch ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
            ))}
          </div>
        ) : !pixivWatchData?.items?.length ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]">
            {pixivWatchData?.message || '暂无追更系列'}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pixivWatchData.items.map((item) => {
                const key = `${item.workType}:${item.id}`;
                return (
                  <article
                    key={key}
                    className="flex min-w-0 gap-3.5 overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-colors hover:border-[var(--accent-primary)]"
                  >
                    {item.coverUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenSeries?.(item.workType, item.id)}
                        className="h-24 w-[72px] shrink-0 cursor-pointer overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                      >
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    )}

                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenSeries?.(item.workType, item.id)}
                            className="font-serif-reading line-clamp-1 cursor-pointer text-left text-base font-semibold text-[var(--text-ink)] hover:text-[var(--accent-primary)]"
                          >
                            {item.title}
                          </button>
                          {item.hasUpdate && (
                            <span className="shrink-0 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              有新话
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
                          {item.authorId ? (
                            <button
                              type="button"
                              onClick={() => onOpenAuthorProfile('pixiv', item.authorId!, item.author)}
                              className="cursor-pointer hover:text-[var(--accent-primary)] hover:underline"
                            >
                              {item.author}
                            </button>
                          ) : (
                            <span>{item.author}</span>
                          )}
                          {typeof item.publishedContentCount === 'number' && item.publishedContentCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-mono-num">共 {item.publishedContentCount} 篇/话</span>
                            </>
                          )}
                          {item.updatedAt && (
                            <>
                              <span>·</span>
                              <span className="font-mono-num">
                                {new Date(item.updatedAt).toLocaleDateString('zh-CN')}
                              </span>
                            </>
                          )}
                        </div>
                        {item.latestWorkTitle && (
                          <p className="mt-1 line-clamp-1 text-xs text-[var(--text-secondary)]">
                            最新：{item.latestWorkTitle}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={readingWatchKey !== null}
                            onClick={() => void handleDirectRead(item, 'latest')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--accent-primary)] px-2.5 py-1 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:text-slate-950 whitespace-nowrap shrink-0"
                          >
                            <BookOpen className="h-3 w-3" aria-hidden="true" />
                            <span>
                              {readingWatchKey === `${key}:latest` ? '打开中...' : '读最新话'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={readingWatchKey !== null}
                            onClick={() => void handleDirectRead(item, 'first')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <span>
                              {readingWatchKey === `${key}:first` ? '打开中...' : '从头读'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenSeries?.(item.workType, item.id)}
                            className="cursor-pointer px-1.5 py-1 font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap shrink-0"
                          >
                            系列目录
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={unwatchingSeriesKey === key}
                          onClick={() => void handleUnwatch(item)}
                          className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-muted)] hover:text-rose-500 whitespace-nowrap shrink-0"
                        >
                          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{unwatchingSeriesKey === key ? '处理中...' : '取消追更'}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <PaginationBar
              currentPage={pixivWatchPage}
              totalPages={pixivWatchData.totalPages}
              hasMore={Boolean(pixivWatchData.hasMore)}
              loading={loadingPixivWatch}
              onPageChange={(nextPage) => {
                setPixivWatchPage(nextPage);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          </>
        )}
      </div>
    );
  }

  // ==================== PIXIV HISTORY BOARD (CLOUD + LOCAL FOOTPRINTS) ====================
  if (site === 'pixiv' && filterState.board === 'history') {
    const localPixivBooks = historyItems
      .filter((entry) => entry.book.source === 'pixiv')
      .sort((a, b) => b.lastReadAt - a.lastReadAt)
      .map((entry) => entry.book);

    const seenKeys = new Set<string>();
    const mergedHistory: UnifiedBook[] = [];
    for (const b of [...pixivCloudHistory, ...localPixivBooks]) {
      const k = `${b.workType || 'novel'}:${b.id}`;
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      mergedHistory.push(b);
    }

    const filteredHistory = mergedHistory.filter((b) => {
      if (pixivHistoryFilter === 'all') return true;
      if (pixivHistoryFilter === 'novel') return (b.workType || 'novel') === 'novel';
      return b.workType === 'illust' || b.workType === 'manga';
    });

    return (
      <div className="mx-auto max-w-7xl min-w-0 space-y-5 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <h1 className="font-serif-reading flex items-center gap-2 text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
            <Clock className="h-5 w-5 text-[var(--accent-primary)]" aria-hidden="true" />
            <span>Pixiv · 浏览足迹</span>
          </h1>

          <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
            {(
              [
                { id: 'all', label: `全部 (${mergedHistory.length})` },
                { id: 'novel', label: '小说' },
                { id: 'illust', label: '插画·漫画' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPixivHistoryFilter(opt.id)}
                className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium whitespace-nowrap ${
                  pixivHistoryFilter === opt.id
                    ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {(pixivHistoryRequiresPremium || pixivHistoryMessage) && pixivHistoryMessage && (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
            {pixivHistoryMessage}
          </div>
        )}

        {loadingPixivHistory && mergedHistory.length === 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
            ))}
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]">
            暂无 Pixiv 浏览足迹
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredHistory.map((book) => (
              <BookCard
                key={`${book.workType || 'novel'}:${book.id}`}
                book={book}
                inBookshelf={isInBookshelf(book.source, book.id)}
                onOpenBook={onOpenBook}
                onToggleBookshelf={onToggleBookshelf}
                onTriggerTagOrAuthor={onTriggerTagOrAuthor}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // ==================== PIXIV RANKINGS TAB ====================
  if (site === 'pixiv' && filterState.board === 'rankings') {
    const rankBooks = rankingData?.books || [];
    const activeAge = filterState.ageMode || 'all';
    const activeLang = filterState.workLang || 'all';

    return (
      <div className="mx-auto max-w-7xl min-w-0 space-y-5 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
              排行榜
            </h1>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
                {(
                  [
                    { id: 'novel', label: '小说' },
                    { id: 'illust', label: '插画·漫画' },
                  ] as const
                ).map((wt) => (
                  <button
                    key={wt.id}
                    type="button"
                    onClick={() => {
                      setPixivRankPage(1);
                      setPixivRankWorkType(wt.id);
                    }}
                    className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      pixivRankWorkType === wt.id
                        ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    {wt.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
                {(
                  [
                    { id: 'all', label: '全年龄' },
                    { id: 'r18', label: 'R-18' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setPixivRankPage(1);
                      onUpdateFilter({ ageMode: m.id });
                    }}
                    className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      (m.id === 'r18' ? activeAge === 'r18' : activeAge !== 'r18')
                        ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {pixivRankWorkType === 'novel' && (
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
                  {(
                    [
                      { id: 'all', label: '全语言' },
                      { id: 'zh-cn', label: '仅中文' },
                    ] as const
                  ).map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => onUpdateFilter({ workLang: l.id })}
                      className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                        activeLang === l.id
                          ? 'bg-[var(--bg-subtle)] font-semibold text-[var(--text-ink)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <ScrollableStrip wrapOnDesktop className="border-b border-[var(--border-hairline)]">
            {(
              [
                { id: 'daily', label: '日榜' },
                { id: 'weekly', label: '周榜' },
                { id: 'monthly', label: '月榜' },
                { id: 'rookie', label: '新人' },
                { id: 'male', label: '男性向' },
                { id: 'female', label: '女性向' },
              ] as const
            ).map((t) => {
              const active = pixivRankMode === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setPixivRankPage(1);
                    setPixivRankMode(t.id);
                  }}
                  className={`relative cursor-pointer px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm ${
                    active
                      ? 'font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {t.label}
                  {active && (
                    <span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-0.5 bg-[var(--accent-primary)]" />
                  )}
                </button>
              );
            })}
          </ScrollableStrip>
        </div>

        {loadingRankings ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
            ))}
          </div>
        ) : rankBooks.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]">
            {rankingData?.message || '暂无榜单作品'}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {rankBooks.map((book, idx) => (
                <BookCard
                  key={`${book.workType || 'novel'}:${book.id}`}
                  book={book}
                  rank={(pixivRankPage - 1) * 50 + idx + 1}
                  inBookshelf={isInBookshelf(book.source, book.id)}
                  onOpenBook={onOpenBook}
                  onToggleBookshelf={onToggleBookshelf}
                  onTriggerTagOrAuthor={onTriggerTagOrAuthor}
                />
              ))}
            </div>

            <PaginationBar
              currentPage={pixivRankPage}
              totalPages={rankingData?.totalPages}
              hasMore={Boolean(rankingData?.hasMore)}
              loading={loadingRankings}
              onPageChange={(nextPage) => {
                setPixivRankPage(nextPage);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          </>
        )}
      </div>
    );
  }

  // ==================== ALICESW RANKINGS TAB ====================
  if (site === 'alicesw' && filterState.board === 'rankings') {
    const authors = rankingData?.authors || [];
    const displayedAuthors = showAllAuthors ? authors : authors.slice(0, 8);
    const supportedPeriods = rankingData?.supportedPeriods;
    const activeAppliedPeriod = rankingData?.appliedPeriod || rankingPeriod;
    return (
      <div className="mx-auto max-w-7xl min-w-0 space-y-5 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
              排行榜
            </h1>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
              {(
                [
                  { id: 'day', label: '日榜' },
                  { id: 'week', label: '周榜' },
                  { id: 'month', label: '月榜' },
                  { id: 'total', label: '总榜' },
                ] as const
              ).map((p) => {
                const isSupported = !supportedPeriods || supportedPeriods.includes(p.id);
                const isActive =
                  supportedPeriods && supportedPeriods.length === 0
                    ? p.id === 'total'
                    : activeAppliedPeriod === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!isSupported}
                    onClick={() => setRankingPeriod(p.id)}
                    className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                        : isSupported
                          ? 'cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                          : 'cursor-not-allowed text-[var(--text-muted)] opacity-35'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <ScrollableStrip wrapOnDesktop className="border-b border-[var(--border-hairline)]">
            {[
              { id: 'hot', label: '热度榜' },
              { id: 'rising', label: '飙升榜' },
              { id: 'new_hot', label: '新书榜' },
              { id: 'favorites', label: '收藏榜' },
              { id: 'words', label: '字数榜' },
              { id: 'quality', label: '口碑榜' },
            ].map((t) => {
              const active = rankingTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setRankingTab(t.id)}
                  className={`relative cursor-pointer px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm ${
                    active
                      ? 'font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {t.label}
                  {active && (
                    <span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-0.5 bg-[var(--accent-primary)]" />
                  )}
                </button>
              );
            })}
          </ScrollableStrip>
        </div>

        {loadingRankings ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
            ))}
          </div>
        ) : (
          <>
            {authors.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-serif-reading inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-ink)] sm:text-base">
                    <Award className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span>作者榜 · {authors.length}</span>
                  </h2>
                  {authors.length > 8 && (
                    <button
                      type="button"
                      onClick={() => setShowAllAuthors((v) => !v)}
                      className="cursor-pointer text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {showAllAuthors ? '收起' : `查看全部 ${authors.length} 位`}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
                  {displayedAuthors.map((author) => (
                    <button
                      key={author.id}
                      type="button"
                      onClick={() => onOpenAuthorProfile('alicesw', author.id, author.name)}
                      className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-left shadow-[var(--shadow-card)] transition-colors hover:border-[var(--accent-primary)] sm:p-3"
                    >
                      <span
                        className={`font-mono-num w-5 shrink-0 text-center text-xs font-bold ${
                          author.rank <= 3 ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {String(author.rank).padStart(2, '0')}
                      </span>
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        {author.avatarUrl ? (
                          <img src={author.avatarUrl} alt={author.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                        ) : (
                          <User className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                        )}
                      </div>
                      <p className="min-w-0 truncate text-xs font-medium text-[var(--text-ink)] sm:text-sm">
                        {author.name}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-3">
              <h2 className="font-serif-reading text-sm font-semibold text-[var(--text-ink)] sm:text-base">
                作品榜 · {rankingData?.books.length || 0}
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {(rankingData?.books || []).map((book, idx) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    rank={idx + 1}
                    inBookshelf={isInBookshelf(book.source, book.id)}
                    onOpenBook={onOpenBook}
                    onToggleBookshelf={onToggleBookshelf}
                    onTriggerTagOrAuthor={onTriggerTagOrAuthor}
                  />
                ))}
              </div>
              {rankingData?.hasMore && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={loadingMoreRankings}
                    onClick={() => void handleLoadMoreRankings()}
                    className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
                  >
                    {loadingMoreRankings ? '加载中...' : '加载更多'}
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  }

  // ==================== ALICESW COMMUNITY TAB ====================
  if (site === 'alicesw' && filterState.board === 'community') {
    return (
      <div className="mx-auto max-w-4xl space-y-6 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="border-b border-[var(--border-hairline)] pb-3">
          <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
            爱丽丝书屋 · 动态广场
          </h1>
        </div>

        {/* Native Post Form */}
        <form
          onSubmit={handlePublishCommunityPost}
          className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
        >
          <textarea
            rows={3}
            value={postContent}
            onChange={(e) => setPostContent(e.target.value)}
            placeholder="分享最近读到的好书或想法到爱丽丝书屋动态广场..."
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={postAnonymous}
                onChange={(e) => setPostAnonymous(e.target.checked)}
                className="rounded border-[var(--border-hairline)]"
              />
              <span>匿名发布</span>
            </label>
            <div className="flex items-center gap-3">
              {postNotice && <span className="text-xs text-[var(--accent-primary)]">{postNotice}</span>}
              <button
                type="submit"
                disabled={submittingPost || !postContent.trim()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:text-slate-950"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{submittingPost ? '发布中...' : '发布动态'}</span>
              </button>
            </div>
          </div>
        </form>

        {loadingCommunity ? (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            {(communityData?.posts || []).map((post) => (
              <article
                key={post.id}
                className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      {post.avatarUrl ? (
                        <img src={post.avatarUrl} alt={post.author} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                      ) : (
                        <User className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                      )}
                    </div>
                    <div>
                      {post.authorId ? (
                        <button
                          type="button"
                          onClick={() => onOpenAuthorProfile('alicesw', post.authorId!, post.author)}
                          className="cursor-pointer font-medium text-[var(--text-ink)] hover:text-[var(--accent-primary)] hover:underline"
                        >
                          {post.author}
                        </button>
                      ) : (
                        <span className="font-medium text-[var(--text-ink)]">{post.author}</span>
                      )}
                    </div>
                  </div>
                  <span className="font-mono-num text-[var(--text-muted)]">
                    {post.createdAt ? new Date(post.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                  </span>
                </div>

                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-ink)]">
                  {post.content}
                </p>

                {post.images.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {post.images.map((img, i) => (
                      <img
                        key={i}
                        src={img}
                        alt="动态配图"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="max-h-60 rounded-lg border border-[var(--border-hairline)] object-cover"
                      />
                    ))}
                  </div>
                )}

                {post.relatedBook && (
                  <button
                    type="button"
                    onClick={() => onOpenBook(post.relatedBook!)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-left transition-colors hover:border-[var(--accent-primary)]"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] text-[var(--text-muted)]">关联推荐作品</p>
                      <p className="font-serif-reading truncate text-sm font-semibold text-[var(--text-ink)]">
                        《{post.relatedBook.title}》 · {post.relatedBook.author}
                      </p>
                    </div>
                    <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                  </button>
                )}

                <div className="font-mono-num flex items-center gap-5 border-t border-[var(--border-hairline)] pt-2.5 text-xs text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={() => void handleLikeCommunityPost(post.id, post.isLiked)}
                    className={`inline-flex cursor-pointer items-center gap-1 transition-colors ${
                      post.isLiked ? 'text-rose-500' : 'hover:text-[var(--text-ink)]'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${post.isLiked ? 'fill-rose-500' : ''}`} aria-hidden="true" />
                    <span>{post.likeCount}</span>
                  </button>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{post.commentCount} 评论</span>
                  </span>
                </div>
              </article>
            ))}

            <PaginationBar
              currentPage={communityPage}
              hasMore={Boolean(communityData?.hasMore)}
              loading={loadingCommunity}
              onPageChange={(nextPage) => {
                setCommunityPage(nextPage);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          </div>
        )}
      </div>
    );
  }

  // ==================== ALICESW AUTHOR CENTER & CLOUD BOOKSHELF ====================
  if (site === 'alicesw' && filterState.board === 'author_center') {
    return (
      <div className="mx-auto max-w-4xl space-y-6 px-3.5 py-5 sm:px-6 sm:py-6">
        <div className="border-b border-[var(--border-hairline)] pb-3">
          <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
            爱丽丝书屋 · 创作中心
          </h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            需在「书源与账号」登录后使用
          </p>
        </div>

        {authorNotice && (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs text-[var(--accent-primary)]">
            {authorNotice}
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          {/* Create New Book Form */}
          <form
            onSubmit={handleCreateBook}
            className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
          >
            <div className="flex items-center gap-2">
              <PenTool className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
              <h2 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                创建新小说作品
              </h2>
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-[var(--text-secondary)]">作品名称</label>
              <input
                type="text"
                value={newBookTitle}
                onChange={(e) => setNewBookTitle(e.target.value)}
                placeholder="输入新书书名"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-[var(--text-secondary)]">作品分类</label>
              <select
                value={newBookCatId}
                onChange={(e) => setNewBookCatId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              >
                {(meta?.categories || [{ id: '20', name: '都市' }, { id: '18', name: '玄幻' }, { id: '17', name: '校园' }]).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-[var(--text-secondary)]">作品简介</label>
              <textarea
                rows={4}
                value={newBookSynopsis}
                onChange={(e) => setNewBookSynopsis(e.target.value)}
                placeholder="输入故事简介..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submittingAuthor || !newBookTitle.trim()}
              className="w-full cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:text-slate-950"
            >
              {submittingAuthor ? '提交中...' : '提交创建作品'}
            </button>
          </form>

          {/* Publish Chapter Form */}
          <form
            onSubmit={handlePublishChapter}
            className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
          >
            <div className="flex items-center gap-2">
              <Send className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
              <h2 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
                发布新章节
              </h2>
            </div>

            {myAuthorBooks.length > 0 && (
              <div className="space-y-1">
                <label className="block text-xs text-[var(--text-secondary)]">选择名下作品</label>
                <select
                  value={chapBookId}
                  onChange={(e) => setChapBookId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)]"
                >
                  {myAuthorBooks.map((b) => {
                    const internal = String(b.id).split(':')[0];
                    return (
                      <option key={b.id} value={internal}>
                        {b.title} (ID: {internal})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs text-[var(--text-secondary)]">目标作品 ID（内部 ID）</label>
              <input
                type="text"
                value={chapBookId}
                onChange={(e) => setChapBookId(e.target.value)}
                placeholder="例如 45233（登录后自动读取名下作品）"
                className="font-mono-num w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-[var(--text-secondary)]">章节标题</label>
              <input
                type="text"
                value={chapTitle}
                onChange={(e) => setChapTitle(e.target.value)}
                placeholder="例如 第一章：序幕"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-[var(--text-secondary)]">章节正文</label>
              <textarea
                rows={4}
                value={chapContent}
                onChange={(e) => setChapContent(e.target.value)}
                placeholder="输入章节正文内容..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submittingAuthor || !chapBookId.trim() || !chapTitle.trim() || !chapContent.trim()}
              className="w-full cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:text-slate-950"
            >
              {submittingAuthor ? '发布中...' : '立即发布章节'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ==================== NATIVE CATALOG & MULTI-FILTER LIBRARY ====================
  const pixivWorkType = filterState.workType || 'novel';
  const pixivDiscoverFeed = filterState.discoverFeed || 'catalog';
  const hasActiveFilters = Boolean(
    filterState.categoryId ||
      filterState.tagId ||
      filterState.tagName ||
      (filterState.status && filterState.status !== 'all') ||
      filterState.originalOnly ||
      (site === 'chromaso' && filterState.searchScope === 'board') ||
      (site === 'pixiv' &&
        (pixivDiscoverFeed !== 'catalog' ||
          filterState.workLang === 'zh-cn' ||
          (filterState.ageMode && filterState.ageMode !== 'all') ||
          (filterState.lengthPreset && filterState.lengthPreset !== 'all') ||
          Boolean(filterState.tlt) ||
          Boolean(filterState.tgt) ||
          Boolean(filterState.bookmarkThreshold) ||
          (filterState.originalFilter && filterState.originalFilter !== 'all') ||
          (filterState.aiFilter && filterState.aiFilter !== 'all') ||
          (filterState.dateRange && filterState.dateRange !== 'all') ||
          Boolean(filterState.scd) ||
          Boolean(filterState.ecd))) ||
      filterState.q
  );

  const chromasoIsKwOrFallback =
    Boolean(filterState.q?.trim()) || (!filterState.tagId && Boolean(filterState.tagName));
  const chromasoEffectiveMinWords =
    typeof filterState.minWords === 'number'
      ? filterState.minWords
      : !chromasoIsKwOrFallback && (filterState.board === '18' || Boolean(filterState.tagId))
        ? 1000
        : 0;
  const chromasoMinWordsOn = chromasoEffectiveMinWords >= 1000;

  return (
    <div className="mx-auto max-w-7xl min-w-0 space-y-4 px-3.5 py-4 sm:px-6 sm:py-6">
      <div className="space-y-3 border-b border-[var(--border-hairline)] pb-3.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h1 className="font-serif-reading text-xl font-bold text-[var(--text-ink)] sm:text-2xl">
              {data?.sourceName || (site === 'alicesw' ? '爱丽丝书屋' : site === 'chromaso' ? 'M系镜像' : 'Pixiv')}
            </h1>
            <span className="font-mono-num text-xs text-[var(--text-muted)]">
              {data?.boardLabel || '加载中'} · {filterState.page}
              {data?.totalPages ? `/${data.totalPages} 页` : ' 页'}
              {typeof data?.total === 'number'
                ? ` · ${data.totalIsEstimate ? '约 ' : ''}${data.total.toLocaleString()} 部`
                : ''}
            </span>
          </div>

          {site === 'pixiv' && (
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs shrink-0">
              {(
                [
                  { id: 'novel', label: '小说' },
                  { id: 'illust', label: '插画·漫画' },
                ] as const
              ).map((wt) => (
                <button
                  key={wt.id}
                  type="button"
                  onClick={() =>
                    onUpdateFilter({
                      board: 'discover',
                      workType: wt.id,
                      categoryId: wt.id === 'illust' ? undefined : filterState.categoryId,
                      categoryName: wt.id === 'illust' ? undefined : filterState.categoryName,
                      page: 1,
                    })
                  }
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    pixivWorkType === wt.id
                      ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {wt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {site === 'pixiv' && (
            <div ref={pixivSearchBoxRef} className="relative min-w-[200px] flex-1">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setShowTagSuggestions(false);
                  onUpdateFilter({
                    board: 'discover',
                    q: pixivSearchDraft.trim() || undefined,
                    categoryId: undefined,
                    categoryName: undefined,
                    tagId: undefined,
                    tagName: undefined,
                    searchMode: undefined,
                    page: 1,
                  });
                }}
                className="flex h-10 min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-3.5 pr-1 shadow-xs transition-colors focus-within:border-[var(--accent-primary)]"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <input
                  type="text"
                  value={pixivSearchDraft}
                  onFocus={() => {
                    if (tagSuggestions.length > 0) setShowTagSuggestions(true);
                  }}
                  onChange={(e) => {
                    setPixivSearchDraft(e.target.value);
                    setShowTagSuggestions(true);
                  }}
                  placeholder={pixivWorkType === 'illust' ? '搜插画、作者或标签...' : '搜关键词、CP、标签...'}
                  className="min-w-0 flex-1 bg-transparent text-xs leading-snug text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-8 cursor-pointer rounded-full bg-[var(--accent-primary)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
                >
                  搜索
                </button>
              </form>

              {showTagSuggestions && tagSuggestions.length > 0 && (
                <div className="absolute right-0 left-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-lg">
                  {tagSuggestions.map((s) => (
                    <button
                      key={`${s.id || s.name}`}
                      type="button"
                      onClick={() => {
                        setShowTagSuggestions(false);
                        setPixivSearchDraft('');
                        onUpdateFilter({
                          board: 'discover',
                          categoryId: undefined,
                          categoryName: undefined,
                          tagId: s.id || s.name,
                          tagName: s.name,
                          searchMode: 's_tag',
                          q: undefined,
                          page: 1,
                        });
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-ink)] hover:bg-[var(--bg-subtle)]"
                    >
                      <span>#{s.name}</span>
                      <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                        {typeof s.usageCount === 'number' && s.usageCount > 0
                          ? `${s.usageCount.toLocaleString()}`
                          : s.id && s.id !== s.name
                            ? s.id
                            : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {site === 'alicesw' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const kw = siteSearchDraft.trim();
                onUpdateFilter({
                  board: 'library',
                  q: kw || undefined,
                  categoryId: undefined,
                  categoryName: undefined,
                  tagId: undefined,
                  tagName: undefined,
                  tagMatchMode: undefined,
                  page: 1,
                });
              }}
              className="flex h-10 min-w-[200px] flex-1 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-3.5 pr-1 shadow-xs transition-colors focus-within:border-[var(--accent-primary)]"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="text"
                value={siteSearchDraft}
                onChange={(e) => setSiteSearchDraft(e.target.value)}
                placeholder="搜书名、作者或标签..."
                className="min-w-0 flex-1 bg-transparent text-xs leading-snug text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <button
                type="submit"
                className="h-8 cursor-pointer rounded-full bg-[var(--accent-primary)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
              >
                搜索
              </button>
            </form>
          )}

          {site === 'chromaso' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const kw = siteSearchDraft.trim();
                  onUpdateFilter({
                    q: kw || undefined,
                    tagId: undefined,
                    tagName: undefined,
                    minWords: kw ? 0 : filterState.minWords,
                    page: 1,
                  });
                }}
                className="flex h-10 min-w-[180px] flex-1 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-3.5 pr-1 shadow-xs transition-colors focus-within:border-[var(--accent-primary)]"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <input
                  type="text"
                  value={siteSearchDraft}
                  onChange={(e) => setSiteSearchDraft(e.target.value)}
                  placeholder="搜关键词或标签..."
                  className="min-w-0 flex-1 bg-transparent text-xs leading-snug text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-8 cursor-pointer rounded-full bg-[var(--accent-primary)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950"
                >
                  搜索
                </button>
              </form>
              <button
                type="button"
                onClick={() => setShowNewThreadForm((v) => !v)}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
              >
                <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showNewThreadForm ? '收起' : '发新帖'}</span>
              </button>
            </>
          )}

          {meta && (
            <button
              type="button"
              onClick={() => setShowFiltersDrawer((v) => !v)}
              className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showFiltersDrawer || hasActiveFilters
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-ink)] hover:border-[var(--accent-primary)]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sm:hidden">筛选</span>
              <span className="hidden sm:inline">筛选与标签</span>
              {showFiltersDrawer ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Chromaso Native New Thread Form */}
      {site === 'chromaso' && showNewThreadForm && (
        <form
          onSubmit={handlePublishChromasoThread}
          className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
              在 M系镜像 发表新主题帖
            </h2>
            <select
              value={threadForumId}
              onChange={(e) => setThreadForumId(e.target.value)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-ink)]"
            >
              <option value="18">小说文字区</option>
              <option value="50">小说求助与交流</option>
              <option value="3">插画同人及漫画</option>
              <option value="11">游戏与截图</option>
              <option value="22">灌水区</option>
            </select>
          </div>
          <input
            type="text"
            value={threadTitle}
            onChange={(e) => setThreadTitle(e.target.value)}
            placeholder="输入主题标题（如：【原创小说】《作品名称》）"
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
          <textarea
            rows={5}
            value={threadContent}
            onChange={(e) => setThreadContent(e.target.value)}
            placeholder="输入主题正文内容（支持 Markdown）..."
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-sm text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--text-muted)]">
              {postNotice || '发帖需先登录 M系镜像 账号'}
            </span>
            <button
              type="submit"
              disabled={submittingPost || !threadTitle.trim() || !threadContent.trim()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:text-slate-950"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submittingPost ? '提交中...' : '立即发表主题'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Accessible Category / Board / Topic Strip (Wraps cleanly on desktop; arrow-scrollable & expandable on mobile) */}
      {meta && (
        <div className="flex w-full min-w-0 items-start gap-2 text-xs">
          <ScrollableStrip wrapOnDesktop expanded={expandCategories} className="min-w-0 flex-1">
            {site === 'alicesw' && meta.categories.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateFilter({
                      categoryId: undefined,
                      categoryName: undefined,
                      tagId: undefined,
                      tagName: undefined,
                      searchMode: undefined,
                      page: 1,
                    })
                  }
                  className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                    !filterState.categoryId
                      ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  全部分类
                </button>
                {meta.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() =>
                      onUpdateFilter({
                        categoryId: filterState.categoryId === cat.id ? undefined : cat.id,
                        categoryName: filterState.categoryId === cat.id ? undefined : cat.name,
                        tagId: undefined,
                        tagName: undefined,
                        tagMatchMode: undefined,
                        searchMode: undefined,
                        page: 1,
                      })
                    }
                    className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                      filterState.categoryId === cat.id
                        ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </>
            )}

            {site === 'chromaso' && meta.categories.length > 0 && (
              <>
                {(filterState.tagName || filterState.q) && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateFilter({
                        searchScope: 'all',
                        page: 1,
                      })
                    }
                    className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                      (filterState.searchScope || 'all') === 'all'
                        ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    全站范围
                  </button>
                )}
                {meta.categories.map((cat) => {
                  const hasQueryOrTag = Boolean(filterState.tagName || filterState.q);
                  const isSelected = hasQueryOrTag
                    ? filterState.searchScope === 'board' && filterState.board === cat.id
                    : filterState.board === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        if (hasQueryOrTag) {
                          onUpdateFilter({
                            board: cat.id,
                            searchScope: isSelected ? 'all' : 'board',
                            page: 1,
                          });
                        } else {
                          onUpdateFilter({
                            board: cat.id,
                            searchScope: undefined,
                            page: 1,
                          });
                        }
                      }}
                      className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </>
            )}

            {site === 'pixiv' && (
              <>
                {(
                  [
                    { id: 'catalog', label: '全部书库' },
                    { id: 'new', label: '新作' },
                    { id: 'recommend', label: '推荐' },
                    { id: 'featured', label: '精选' },
                  ] as const
                ).map((feedOpt) => {
                  const isActive = pixivDiscoverFeed === feedOpt.id && !filterState.categoryId;
                  return (
                    <button
                      key={feedOpt.id}
                      type="button"
                      onClick={() => {
                        if (feedOpt.id === 'catalog') {
                          onUpdateFilter({
                            discoverFeed: 'catalog',
                            categoryId: undefined,
                            categoryName: undefined,
                            page: 1,
                          });
                        } else {
                          onUpdateFilter({
                            board: 'discover',
                            discoverFeed: feedOpt.id,
                            categoryId: undefined,
                            categoryName: undefined,
                            tagId: undefined,
                            tagName: undefined,
                            q: undefined,
                            searchMode: undefined,
                            page: 1,
                          });
                        }
                      }}
                      className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {feedOpt.label}
                    </button>
                  );
                })}
                {pixivWorkType !== 'illust' &&
                  meta.categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        onUpdateFilter({
                          discoverFeed: 'catalog',
                          categoryId: filterState.categoryId === cat.id ? undefined : cat.id,
                          categoryName: filterState.categoryId === cat.id ? undefined : cat.name,
                          tagId: undefined,
                          tagName: undefined,
                          tagMatchMode: undefined,
                          searchMode: undefined,
                          page: 1,
                        })
                      }
                      className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                        filterState.categoryId === cat.id
                          ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
              </>
            )}
          </ScrollableStrip>

          {((site === 'alicesw' && meta.categories.length > 6) ||
            (site === 'pixiv' && pixivWorkType !== 'illust' && meta.categories.length > 4)) && (
            <button
              type="button"
              onClick={() => setExpandCategories((v) => !v)}
              aria-label={expandCategories ? '收起分类' : '展开全部分类'}
              className="mt-0.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-ink)] md:hidden"
            >
              <span>{expandCategories ? '收起' : '全部'}</span>
              {expandCategories ? (
                <ChevronUp className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}

      {/* Unified Collapsible Filter & Tag Drawer */}
      {meta && showFiltersDrawer && (
        <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs shadow-[var(--shadow-card)]">
          {/* Unified Tag Browser (Hot Tags + Full Searchable Catalog in One Place) */}
          {(meta.hotTags.length > 0 || meta.totalTagCount > 0) && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--text-ink)]">
                    <Tags className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span>标签</span>
                  </span>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                    ({meta.totalTagCount.toLocaleString()})
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowFullTags((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap"
                >
                  <span>{showFullTags ? '收起全部标签' : `检索全部标签`}</span>
                  {showFullTags ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              {!showFullTags && meta.hotTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {meta.hotTags.slice(0, 28).map((tag) => {
                    const isSelected = Boolean(
                      (tag.id && filterState.tagId === tag.id) ||
                        (filterState.tagName && filterState.tagName === tag.name)
                    );
                    return (
                      <button
                        key={tag.id || tag.name}
                        type="button"
                        onClick={() =>
                          onUpdateFilter({
                            discoverFeed: site === 'pixiv' ? 'catalog' : undefined,
                            categoryId: undefined,
                            categoryName: undefined,
                            tagId: isSelected ? undefined : tag.id,
                            tagName: isSelected ? undefined : tag.name,
                            tagMatchMode: !isSelected && site === 'alicesw' ? 'broad' : undefined,
                            searchMode: !isSelected && site === 'pixiv' ? 's_tag' : undefined,
                            minWords:
                              site === 'chromaso' && !isSelected && !tag.id ? 0 : filterState.minWords,
                            q: undefined,
                            page: 1,
                          })
                        }
                        className={`cursor-pointer rounded-lg px-2 py-0.5 transition-colors ${
                          isSelected
                            ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        #{tag.name}
                        {tag.usageCount ? (
                          <span className="font-mono-num ml-1 opacity-65">({tag.usageCount})</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}

              {showFullTags && (
                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <div className="relative min-w-0 w-full flex-1 sm:w-auto sm:min-w-[200px]">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={tagSearchInput}
                        onChange={(e) => setTagSearchInput(e.target.value)}
                        placeholder={`搜 ${meta.totalTagCount.toLocaleString()} 个标签...`}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {site === 'pixiv' && (
                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'all', label: '全部' },
                              { id: 'zh', label: '仅中文' },
                              { id: 'zh_trans', label: '含译名' },
                            ] as const
                          ).map((lf) => (
                            <button
                              key={lf.id}
                              type="button"
                              onClick={() => setTagLangFilter(lf.id)}
                              className={`cursor-pointer rounded-md px-2 py-1 whitespace-nowrap ${
                                tagLangFilter === lf.id
                                  ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                              }`}
                            >
                              {lf.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center gap-1">
                        {(
                          [
                            { id: 'count', label: '热度' },
                            { id: 'newest', label: '最新' },
                            { id: 'name', label: '拼音' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setTagSort(opt.id)}
                            className={`cursor-pointer rounded-md px-2 py-1 whitespace-nowrap ${
                              tagSort === opt.id
                                ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      匹配 {tagCatalogTotal.toLocaleString()} 个 · 已显示 {tagCatalog.length} 个
                    </p>
                    {tagSearchInput.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          const kw = tagSearchInput.trim();
                          setShowFullTags(false);
                          onUpdateFilter({
                            board:
                              site === 'pixiv'
                                ? 'discover'
                                : site === 'alicesw'
                                  ? 'library'
                                  : filterState.board,
                            q: kw,
                            categoryId: undefined,
                            categoryName: undefined,
                            tagId: undefined,
                            tagName: undefined,
                            tagMatchMode: undefined,
                            searchMode: site === 'pixiv' ? 'all' : undefined,
                            minWords: site === 'chromaso' ? 0 : filterState.minWords,
                            page: 1,
                          });
                        }}
                        className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline"
                      >
                        按「{tagSearchInput.trim()}」直接搜作品 →
                      </button>
                    )}
                  </div>

                  {loadingTags && tagCatalog.length === 0 ? (
                    <p className="py-4 text-center text-[var(--text-muted)]">加载中...</p>
                  ) : tagCatalog.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 py-4 text-center">
                      <p className="text-[var(--text-muted)]">未找到匹配标签</p>
                      {tagSearchInput.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            const kw = tagSearchInput.trim();
                            setShowFullTags(false);
                            onUpdateFilter({
                              board:
                                site === 'pixiv'
                                  ? 'discover'
                                  : site === 'alicesw'
                                    ? 'library'
                                    : filterState.board,
                              q: kw,
                              categoryId: undefined,
                              categoryName: undefined,
                              tagId: undefined,
                              tagName: undefined,
                              tagMatchMode: undefined,
                              searchMode: site === 'pixiv' ? 'all' : undefined,
                              minWords: site === 'chromaso' ? 0 : filterState.minWords,
                              page: 1,
                            });
                          }}
                          className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-white dark:text-slate-950"
                        >
                          搜「{tagSearchInput.trim()}」
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex max-h-60 flex-wrap gap-1.5 overflow-y-auto pr-1">
                        {tagCatalog.map((tag) => {
                          const isSelected = Boolean(
                            (tag.id && filterState.tagId === tag.id) ||
                              (filterState.tagName && filterState.tagName === tag.name)
                          );
                          return (
                            <button
                              key={`${tag.id || tag.name}`}
                              type="button"
                              onClick={() =>
                                onUpdateFilter({
                                  discoverFeed: site === 'pixiv' ? 'catalog' : undefined,
                                  categoryId: undefined,
                                  categoryName: undefined,
                                  tagId: isSelected ? undefined : tag.id,
                                  tagName: isSelected ? undefined : tag.name,
                                  tagMatchMode: !isSelected && site === 'alicesw' ? 'broad' : undefined,
                                  searchMode: !isSelected && site === 'pixiv' ? 's_tag' : undefined,
                                  minWords:
                                    site === 'chromaso' && !isSelected && !tag.id ? 0 : filterState.minWords,
                                  q: undefined,
                                  page: 1,
                                })
                              }
                              className={`cursor-pointer rounded-lg border px-2 py-0.5 transition-colors ${
                                isSelected
                                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)]'
                              }`}
                            >
                              #{tag.name}
                              {tag.usageCount ? (
                                <span className="font-mono-num ml-1 opacity-65">({tag.usageCount})</span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>

                      {tagCatalogHasMore && (
                        <div className="flex justify-center pt-1">
                          <button
                            type="button"
                            disabled={loadingTags}
                            onClick={() => void fetchTagCatalog(tagCatalogPage + 1, true)}
                            className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-1 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                          >
                            {loadingTags ? '加载中...' : '加载更多'}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Status, Original & Site-Specific Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5">
            {site === 'alicesw' || site === 'chromaso' ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-1">
                  <span className="text-[var(--text-muted)]">状态：</span>
                  {(
                    [
                      { id: 'all', label: '全部' },
                      { id: 'ongoing', label: '连载中' },
                      { id: 'finished', label: '已完结' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onUpdateFilter({ status: st.id, page: 1 })}
                      className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                        (filterState.status || 'all') === st.id
                          ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={Boolean(filterState.originalOnly)}
                    onChange={(e) => onUpdateFilter({ originalOnly: e.target.checked, page: 1 })}
                  />
                  <span>仅看原创</span>
                </label>

                {site === 'alicesw' && filterState.tagName && !filterState.q && (
                  <div className="flex items-center gap-1">
                    <span className="text-[var(--text-muted)]">标签范围：</span>
                    {(
                      [
                        { id: 'broad', label: '含衍生组合标签' },
                        {
                          id: 'exact',
                          label:
                            typeof data?.tagExactTotal === 'number'
                              ? `仅精确标签 (${data.tagExactTotal})`
                              : '仅精确标签',
                        },
                      ] as const
                    ).map((tm) => (
                      <button
                        key={tm.id}
                        type="button"
                        onClick={() => onUpdateFilter({ tagMatchMode: tm.id, page: 1 })}
                        className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                          (filterState.tagMatchMode || 'broad') === tm.id
                            ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        {tm.label}
                      </button>
                    ))}
                  </div>
                )}

                {site === 'chromaso' && (filterState.q || filterState.tagName) && filterState.board !== 'home' && (
                  <div className="flex items-center gap-1">
                    <span className="text-[var(--text-muted)]">检索范围：</span>
                    {(
                      [
                        { id: 'all', label: '全站检索' },
                        { id: 'board', label: '仅当前板块' },
                      ] as const
                    ).map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => onUpdateFilter({ searchScope: sc.id, page: 1 })}
                        className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                          (filterState.searchScope || 'all') === sc.id
                            ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                )}

                {site === 'chromaso' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[var(--text-muted)]">千字门槛：</span>
                    <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                      <button
                        type="button"
                        onClick={() => onUpdateFilter({ minWords: 1000, page: 1 })}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                          chromasoMinWordsOn
                            ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        仅看 ≥1000 字
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateFilter({ minWords: 0, page: 1 })}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                          !chromasoMinWordsOn
                            ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        显示全部帖子
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="w-full space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    {pixivWorkType !== 'illust' && (
                      <div className="flex items-center gap-1">
                        <span className="text-[var(--text-muted)]">语言：</span>
                        {(
                          [
                            { id: 'all', label: '全部语言' },
                            { id: 'zh-cn', label: '仅看中文' },
                          ] as const
                        ).map((langOpt) => (
                          <button
                            key={langOpt.id}
                            type="button"
                            onClick={() => onUpdateFilter({ workLang: langOpt.id, page: 1 })}
                            className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                              (filterState.workLang || 'all') === langOpt.id
                                ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                            }`}
                          >
                            {langOpt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-1">
                      <span className="text-[var(--text-muted)]">分级：</span>
                      {(
                        [
                          { id: 'all', label: '全部 (含 R-18)' },
                          { id: 'safe', label: '全年龄' },
                          { id: 'r18', label: '仅 R-18' },
                        ] as const
                      ).map((ageOpt) => (
                        <button
                          key={ageOpt.id}
                          type="button"
                          onClick={() => onUpdateFilter({ ageMode: ageOpt.id, page: 1 })}
                          className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                            (filterState.ageMode || 'all') === ageOpt.id
                              ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                          }`}
                        >
                          {ageOpt.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1">
                      <span className="text-[var(--text-muted)]">属性：</span>
                      {(
                        [
                          { id: 'all', label: '全部' },
                          { id: 'original', label: '仅看原创' },
                          { id: 'fanfic', label: '仅看同人' },
                        ] as const
                      ).map((origOpt) => (
                        <button
                          key={origOpt.id}
                          type="button"
                          onClick={() =>
                            onUpdateFilter({
                              discoverFeed: 'catalog',
                              originalFilter: origOpt.id,
                              page: 1,
                            })
                          }
                          className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                            (filterState.originalFilter || 'all') === origOpt.id
                              ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                          }`}
                        >
                          {origOpt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowPixivAdvanced((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap shrink-0"
                  >
                    <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{showPixivAdvanced ? '收起高级检索条件' : '展开高级检索条件'}</span>
                  </button>
                </div>

                {showPixivAdvanced && (
                  <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
                    {/* Match mode & Original / AI filter */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[var(--text-muted)]">匹配方式：</span>
                        {(
                          [
                            { id: 'all', label: '综合 (标签+标题简介)' },
                            { id: 's_tag', label: '标签部分一致' },
                            { id: 's_tag_full', label: '标签完全一致' },
                            { id: 's_tc', label: '标题与正文/简介' },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onUpdateFilter({ searchMode: m.id, page: 1 })}
                            className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                              (filterState.searchMode || (filterState.q ? 'all' : 's_tag')) === m.id
                                ? 'bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[var(--text-muted)]">作品属性：</span>
                        {(
                          [
                            { id: 'all', label: '全部' },
                            { id: 'original', label: '仅看原创' },
                            { id: 'fanfic', label: '仅看同人/二次创作' },
                          ] as const
                        ).map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => onUpdateFilter({ originalFilter: o.id, page: 1 })}
                            className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                              (filterState.originalFilter || 'all') === o.id
                                ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                            }`}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={filterState.aiFilter === 'hide_ai'}
                          onChange={(e) =>
                            onUpdateFilter({ aiFilter: e.target.checked ? 'hide_ai' : 'all', page: 1 })
                          }
                        />
                        <span>过滤 AI 生成作品</span>
                      </label>
                    </div>

                    {/* Word length filter (novel only) */}
                    {pixivWorkType !== 'illust' && (
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2">
                        <span className="text-[var(--text-muted)]">篇幅字数：</span>
                        {(
                          [
                            { id: 'all', label: '不限' },
                            { id: 'short', label: '短篇 ≤5千字' },
                            { id: 'medium', label: '中篇 5千~5万' },
                            { id: 'long', label: '长篇 5万~20万' },
                            { id: 'epic', label: '超长 >20万字' },
                            { id: 'custom', label: '自定义区间' },
                          ] as const
                        ).map((lp) => (
                          <button
                            key={lp.id}
                            type="button"
                            onClick={() =>
                              onUpdateFilter({
                                lengthPreset: lp.id,
                                tlt: lp.id === 'custom' ? filterState.tlt : undefined,
                                tgt: lp.id === 'custom' ? filterState.tgt : undefined,
                                page: 1,
                              })
                            }
                            className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                              (filterState.lengthPreset || 'all') === lp.id
                                ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                            }`}
                          >
                            {lp.label}
                          </button>
                        ))}

                        {filterState.lengthPreset === 'custom' && (
                          <div className="flex items-center gap-1.5 pl-1">
                            <input
                              type="number"
                              min={0}
                              placeholder="最少字数"
                              value={customMinWords}
                              onChange={(e) => setCustomMinWords(e.target.value)}
                              className="font-mono-num w-24 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs text-[var(--text-ink)]"
                            />
                            <span className="text-[var(--text-muted)]">~</span>
                            <input
                              type="number"
                              min={0}
                              placeholder="最多字数"
                              value={customMaxWords}
                              onChange={(e) => setCustomMaxWords(e.target.value)}
                              className="font-mono-num w-24 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs text-[var(--text-ink)]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateFilter({
                                  lengthPreset: 'custom',
                                  tlt: customMinWords ? Number(customMinWords) : undefined,
                                  tgt: customMaxWords ? Number(customMaxWords) : undefined,
                                  page: 1,
                                })
                              }
                              className="cursor-pointer rounded bg-[var(--accent-primary)] px-2 py-0.5 font-medium text-white dark:text-slate-950"
                            >
                              应用
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Bookmark Threshold & Date Range */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--border-hairline)] pt-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[var(--text-muted)]">收藏热度门槛：</span>
                        {(
                          [
                            { id: '', label: '不限' },
                            { id: '100users入り', label: '100+收藏' },
                            { id: '500users入り', label: '500+收藏' },
                            { id: '1000users入り', label: '1000+收藏' },
                            { id: '5000users入り', label: '5000+收藏' },
                            { id: '10000users入り', label: '10000+收藏' },
                          ] as const
                        ).map((bt) => (
                          <button
                            key={bt.id || 'none'}
                            type="button"
                            onClick={() => onUpdateFilter({ bookmarkThreshold: bt.id, page: 1 })}
                            className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                              (filterState.bookmarkThreshold || '') === bt.id
                                ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                            }`}
                          >
                            {bt.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[var(--text-muted)]">发布时间：</span>
                        {(
                          [
                            { id: 'all', label: '全部时间' },
                            { id: '1d', label: '近24小时' },
                            { id: '7d', label: '近7天' },
                            { id: '30d', label: '近30天' },
                            { id: '1y', label: '近1年' },
                            { id: 'custom', label: '自定义日期' },
                          ] as const
                        ).map((dr) => (
                          <button
                            key={dr.id}
                            type="button"
                            onClick={() =>
                              onUpdateFilter({
                                dateRange: dr.id,
                                scd: dr.id === 'custom' ? filterState.scd : undefined,
                                ecd: dr.id === 'custom' ? filterState.ecd : undefined,
                                page: 1,
                              })
                            }
                            className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                              (filterState.dateRange || 'all') === dr.id
                                ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                            }`}
                          >
                            {dr.label}
                          </button>
                        ))}

                        {filterState.dateRange === 'custom' && (
                          <div className="flex items-center gap-1.5 pl-1">
                            <input
                              type="date"
                              value={customScd}
                              onChange={(e) => setCustomScd(e.target.value)}
                              className="font-mono-num rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs text-[var(--text-ink)]"
                            />
                            <span className="text-[var(--text-muted)]">~</span>
                            <input
                              type="date"
                              value={customEcd}
                              onChange={(e) => setCustomEcd(e.target.value)}
                              className="font-mono-num rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs text-[var(--text-ink)]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateFilter({
                                  dateRange: 'custom',
                                  scd: customScd || undefined,
                                  ecd: customEcd || undefined,
                                  page: 1,
                                })
                              }
                              className="cursor-pointer rounded bg-[var(--accent-primary)] px-2 py-0.5 font-medium text-white dark:text-slate-950"
                            >
                              应用
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {meta.sortOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[var(--text-muted)]">排序：</span>
                {meta.sortOptions.map((s) => {
                  const rawSort = filterState.sort || meta.sortOptions[0]?.id;
                  const normalizedSort =
                    site === 'chromaso'
                      ? rawSort === 'last'
                        ? 'latest'
                        : rawSort === 'new' || rawSort === 'first' || rawSort === 'origin'
                          ? 'newest'
                          : rawSort
                      : rawSort;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onUpdateFilter({ sort: s.id, page: 1 })}
                      className={`cursor-pointer rounded px-2 py-0.5 whitespace-nowrap ${
                        normalizedSort === s.id
                          ? 'bg-[var(--bg-subtle)] font-medium text-[var(--text-ink)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pixiv Related Tags Ribbon (from search results) */}
      {site === 'pixiv' && (data?.relatedTags?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1 font-medium text-[var(--text-muted)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
            <span>相关标签：</span>
          </span>
          {data!.relatedTags!.slice(0, 18).map((rt) => (
            <button
              key={rt.name}
              type="button"
              onClick={() =>
                onUpdateFilter({
                  board: 'discover',
                  categoryId: undefined,
                  categoryName: undefined,
                  tagId: rt.id || rt.name,
                  tagName: rt.name,
                  searchMode: 's_tag',
                  q: undefined,
                  page: 1,
                })
              }
              className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              #{rt.name}
            </button>
          ))}
        </div>
      )}

      {/* Active Filter Ribbon */}
      {hasActiveFilters && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[var(--text-ink)]">
            <Filter className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
            <span>当前筛选：</span>
            {filterState.categoryName && (
              <span>
                {site === 'pixiv' ? '题材' : '分类'}「{filterState.categoryName}」
              </span>
            )}
            {filterState.tagName && <span>标签「#{filterState.tagName}」</span>}
            {site === 'chromaso' && filterState.searchScope === 'board' && (
              <span>
                仅「{meta?.categories.find((c) => c.id === filterState.board)?.name || '当前版块'}」
              </span>
            )}
            {filterState.status && filterState.status !== 'all' && (
              <span>{filterState.status === 'finished' ? '已完结' : '连载中'}</span>
            )}
            {filterState.originalOnly && <span>仅原创</span>}
            {site === 'pixiv' && pixivDiscoverFeed !== 'catalog' && (
              <span>
                专栏「
                {pixivDiscoverFeed === 'new'
                  ? '大家的新作'
                  : pixivDiscoverFeed === 'recommend'
                    ? '今日推荐'
                    : '编辑精选'}
                」
              </span>
            )}
            {site === 'pixiv' && filterState.workLang === 'zh-cn' && <span>仅看中文</span>}
            {site === 'pixiv' && filterState.ageMode === 'safe' && <span>全年龄</span>}
            {site === 'pixiv' && filterState.ageMode === 'r18' && <span>仅 R-18</span>}
            {site === 'pixiv' && filterState.lengthPreset && filterState.lengthPreset !== 'all' && (
              <span>篇幅:{filterState.lengthPreset}</span>
            )}
            {site === 'pixiv' && filterState.bookmarkThreshold && <span>{filterState.bookmarkThreshold}</span>}
            {site === 'pixiv' && filterState.originalFilter && filterState.originalFilter !== 'all' && (
              <span>{filterState.originalFilter === 'original' ? '仅原创' : '仅同人'}</span>
            )}
            {site === 'pixiv' && filterState.aiFilter === 'hide_ai' && <span>已过滤 AI</span>}
            {site === 'pixiv' && filterState.dateRange && filterState.dateRange !== 'all' && (
              <span>时间:{filterState.dateRange}</span>
            )}
            {filterState.q && <span>关键词「{filterState.q}」</span>}
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateFilter({
                categoryId: undefined,
                categoryName: undefined,
                tagId: undefined,
                tagName: undefined,
                tagMatchMode: undefined,
                searchScope: undefined,
                discoverFeed: site === 'pixiv' ? 'catalog' : undefined,
                status: 'all',
                originalOnly: false,
                workLang: 'all',
                ageMode: 'all',
                searchMode: undefined,
                lengthPreset: 'all',
                tlt: undefined,
                tgt: undefined,
                bookmarkThreshold: '',
                originalFilter: 'all',
                aiFilter: 'all',
                dateRange: 'all',
                scd: undefined,
                ecd: undefined,
                q: undefined,
                page: 1,
              })
            }
            className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap shrink-0"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>重置全部筛选</span>
          </button>
        </div>
      )}

      {/* Upstream Cap / Narrowing Notice Banner */}
      {data?.capReason && !loading && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          <span>{data.capReason}</span>
          {site === 'chromaso' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {filterState.searchScope !== 'board' && filterState.board !== 'home' && (
                <button
                  type="button"
                  onClick={() => onUpdateFilter({ searchScope: 'board', page: 1 })}
                  className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                >
                  限定「{meta?.categories.find((c) => c.id === filterState.board)?.name || '当前版块'}」
                </button>
              )}
              {(filterState.status || 'all') !== 'ongoing' && (
                <button
                  type="button"
                  onClick={() => onUpdateFilter({ status: 'ongoing', page: 1 })}
                  className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                >
                  仅看「连载中」
                </button>
              )}
              {(filterState.status || 'all') !== 'finished' && (
                <button
                  type="button"
                  onClick={() => onUpdateFilter({ status: 'finished', page: 1 })}
                  className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                >
                  仅看「已完结」
                </button>
              )}
              {!filterState.originalOnly && (
                <button
                  type="button"
                  onClick={() => onUpdateFilter({ originalOnly: true, page: 1 })}
                  className="cursor-pointer rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap"
                >
                  仅看「原创」
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Book List / Loading / Challenge / Empty */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
          ))}
        </div>
      ) : data?.challengeRequired ? (
        <div className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-serif-reading text-base font-semibold text-[var(--text-ink)] sm:text-lg">
                需通过原站人机验证
              </h2>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {data.challengeMessage}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <a
              href={`${activeOrigin}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>访问原站</span>
            </a>
          </div>
        </div>
      ) : data?.error ? (
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-secondary)]">
          加载出错：{data.error}
        </div>
      ) : !data?.items.length ? (
        site === 'chromaso' && (data?.filteredOutCount ?? 0) > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-muted)]">
            <span>
              本页 {data?.filteredOutCount} 篇主题均不足 1,000 字
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateFilter({ minWords: 0, page: 1 })}
                className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-1.5 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] whitespace-nowrap"
              >
                显示全部帖子
              </button>
              {data?.hasMore && (
                <button
                  type="button"
                  onClick={() => onUpdateFilter({ page: filterState.page + 1 })}
                  className="cursor-pointer rounded-xl bg-[var(--accent-primary)] px-3.5 py-1.5 font-medium text-white dark:text-slate-950 whitespace-nowrap"
                >
                  下一页
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]">
            <span>暂无匹配作品</span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() =>
                  onUpdateFilter({
                    categoryId: undefined,
                    categoryName: undefined,
                    tagId: undefined,
                    tagName: undefined,
                    tagMatchMode: undefined,
                    searchScope: undefined,
                    discoverFeed: site === 'pixiv' ? 'catalog' : undefined,
                    status: 'all',
                    originalOnly: false,
                    workLang: 'all',
                    ageMode: 'all',
                    searchMode: undefined,
                    lengthPreset: 'all',
                    tlt: undefined,
                    tgt: undefined,
                    bookmarkThreshold: '',
                    originalFilter: 'all',
                    aiFilter: 'all',
                    dateRange: 'all',
                    scd: undefined,
                    ecd: undefined,
                    q: undefined,
                    page: 1,
                  })
                }
                className="cursor-pointer rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
              >
                重置筛选
              </button>
            )}
          </div>
        )
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((book) => (
              <BookCard
                key={`${book.source}:${book.workType || 'novel'}:${book.id}`}
                book={book}
                inBookshelf={isInBookshelf(book.source, book.id)}
                onOpenBook={onOpenBook}
                onToggleBookshelf={onToggleBookshelf}
                onTriggerTagOrAuthor={onTriggerTagOrAuthor}
              />
            ))}
          </div>

          <PaginationBar
            currentPage={filterState.page}
            totalPages={data?.totalPages}
            hasMore={Boolean(data.hasMore)}
            loading={loading}
            onPageChange={(nextPage) => {
              onUpdateFilter({ page: nextPage });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </>
      )}
    </div>
  );
}
