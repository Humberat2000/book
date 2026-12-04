import * as cheerio from 'cheerio';
import {
  clearAliceswAuthState,
  fetchFromSite,
  isAliceswJwtExpiringSoon,
} from '../httpClient.ts';
import { sanitizeHtmlContent } from '../security.ts';
import {
  getSiteOrigin,
  persistSiteSessionNow,
  type UserSessionVault,
} from '../sessionStore.ts';
import type {
  AccountLikeItem,
  AuthorProfileResponse,
  BookTag,
  CommunityPost,
  CommunityPostsResponse,
  RankingAuthor,
  RankingsResponse,
  SiteBrowseResponse,
  SiteCategory,
  SiteMetaResponse,
  SiteSearchResult,
  TagCatalogResponse,
  UnifiedBook,
  UnifiedBookDetail,
  UnifiedChapterContent,
  UnifiedChapterSummary,
  UnifiedComment,
} from '../types.ts';
import { extractCleanParagraphs, stripHtmlToText } from '../textClean.ts';
import { normalizeForTagMatch } from '../zhNormalize.ts';

export const ALICESW_BOARDS = [
  { id: 'library', label: '全站书库' },
  { id: 'rankings', label: '排行榜单' },
  { id: 'community', label: '动态广场' },
  { id: 'author_center', label: '创作与书架' },
];

export const ALICESW_SORT_OPTIONS = [
  { id: 'latest', label: '最近更新' },
  { id: 'newest', label: '最新上架' },
  { id: 'favorites', label: '最多收藏' },
  { id: 'words', label: '字数最多' },
];

interface CachedAliceTag extends BookTag {
  createdAt?: string;
}

let cachedCategories: { data: SiteCategory[]; fetchedAt: number } | null = null;
let cachedAllTags: { data: CachedAliceTag[]; fetchedAt: number } | null = null;

function proxyAliceMediaUrl(vault: UserSessionVault, rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  if (rawUrl.startsWith('/api/v1/media/')) {
    return `/api/proxy/alicesw${rawUrl}`;
  }
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    try {
      const parsed = new URL(rawUrl);
      const origin = new URL(getSiteOrigin(vault.alicesw.baseUrl));
      if (parsed.hostname === origin.hostname) {
        return `/api/proxy/alicesw${parsed.pathname}${parsed.search}`;
      }
      return rawUrl;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function getCategoriesMap(vault: UserSessionVault): Promise<SiteCategory[]> {
  if (cachedCategories && Date.now() - cachedCategories.fetchedAt < 10 * 60 * 1000) {
    return cachedCategories.data;
  }
  try {
    const res = await fetchFromSite(vault, 'alicesw', '/api/v1/categories');
    const json = JSON.parse(res.text);
    const list: SiteCategory[] = Array.isArray(json?.data)
      ? json.data.map((c: { id: number; name: string }) => ({
          id: String(c.id),
          name: String(c.name),
        }))
      : [];
    if (list.length > 0) {
      cachedCategories = { data: list, fetchedAt: Date.now() };
    }
    return list;
  } catch {
    return cachedCategories?.data || [];
  }
}

async function getAllTagsList(vault: UserSessionVault): Promise<CachedAliceTag[]> {
  if (cachedAllTags && Date.now() - cachedAllTags.fetchedAt < 15 * 60 * 1000) {
    return cachedAllTags.data;
  }
  try {
    const res = await fetchFromSite(vault, 'alicesw', '/api/v1/tags');
    const json = JSON.parse(res.text);
    const rawArr = Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.data?.tags)
        ? json.data.tags
        : [];
    const list: CachedAliceTag[] = rawArr.map(
      (t: { id: number; name: string; usage_count?: number; created_at?: string }) => ({
        id: String(t.id),
        name: String(t.name),
        usageCount: t.usage_count || 0,
        createdAt: t.created_at || '',
      })
    );
    if (list.length > 0) {
      cachedAllTags = { data: list, fetchedAt: Date.now() };
    }
    return list;
  } catch {
    return cachedAllTags?.data || [];
  }
}

export async function getAliceswTagsCatalog(
  vault: UserSessionVault,
  opts: { q?: string; sort?: string; page?: number; pageSize?: number }
): Promise<TagCatalogResponse> {
  const all = await getAllTagsList(vault);
  const qNorm = opts.q ? normalizeForTagMatch(opts.q) : '';
  const sort = opts.sort || 'count';
  const page = Math.max(1, opts.page || 1);
  const pageSize = Math.min(200, Math.max(20, opts.pageSize || 100));

  let filtered = qNorm
    ? all.filter((t) => normalizeForTagMatch(t.name).includes(qNorm))
    : [...all];

  if (sort === 'count') {
    filtered.sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
  } else if (sort === 'newest') {
    filtered.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  } else if (sort === 'name') {
    filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize).map(({ id, name, usageCount }) => ({
    id,
    name,
    usageCount,
  }));

  return {
    source: 'alicesw',
    tags: pageItems,
    total,
    page,
    hasMore: start + pageSize < total,
    sort,
  };
}

export async function getAliceswMeta(vault: UserSessionVault): Promise<SiteMetaResponse> {
  const [categories, allTags] = await Promise.all([
    getCategoriesMap(vault),
    getAllTagsList(vault),
  ]);
  const hotTags = [...allTags]
    .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0))
    .slice(0, 48)
    .map(({ id, name, usageCount }) => ({ id, name, usageCount }));
  return {
    source: 'alicesw',
    categories,
    hotTags,
    totalTagCount: allTags.length,
    boards: ALICESW_BOARDS,
    sortOptions: ALICESW_SORT_OPTIONS,
  };
}

const aliceBookNoToIdCache = new Map<string, string>();

function cacheAliceBookNoMapping(bookNo?: string, internalId?: string): void {
  if (!bookNo || !internalId || bookNo === internalId) return;
  if (aliceBookNoToIdCache.size >= 1000) {
    const oldest = aliceBookNoToIdCache.keys().next().value;
    if (oldest) aliceBookNoToIdCache.delete(oldest);
  }
  aliceBookNoToIdCache.set(bookNo, internalId);
}

interface AliceBookPayload {
  id?: number;
  book_id?: number;
  book_no?: number;
  book?: AliceBookPayload;
  title?: string;
  book_title?: string;
  author_name?: string;
  book_author?: string;
  author_no?: number;
  author?: { pen_name?: string; user_no?: number };
  category_id?: number;
  category?: { id?: number; name?: string };
  category_name?: string;
  tags?: Array<{ id?: number; name?: string; usage_count?: number } | string>;
  synopsis?: string;
  cover_url?: string;
  book_cover_url?: string;
  word_count?: number;
  chapter_count?: number;
  favorite_count?: number;
  view_count?: number;
  is_finished?: boolean;
  is_original?: boolean;
  status?: string;
  book_status?: string;
  last_chapter_at?: string;
  last_read_at?: string;
  added_at?: string;
  updated_at?: string;
}

function normalizeAliceBook(
  vault: UserSessionVault,
  item: AliceBookPayload,
  categoryLookup: Map<string, string>
): UnifiedBook {
  const origin = getSiteOrigin(vault.alicesw.baseUrl);
  const src: AliceBookPayload = item.book ? { ...item, ...item.book } : item;
  // Bookshelf rows carry their own shelf-entry `id`, while the actual book ID lives in `book_id` (or `book.id`)
  const hasBookshelfFields =
    Boolean(src.book_id) ||
    Boolean(src.book_title) ||
    Boolean(src.book_author) ||
    Boolean(src.book_cover_url) ||
    Boolean(src.book_status) ||
    Boolean(src.last_read_at) ||
    Boolean(src.added_at);
  const internalRaw = src.book_id || (!hasBookshelfFields ? src.id : undefined);
  const bookNo = String(src.book_no || internalRaw || '');
  const internalId = internalRaw ? String(internalRaw) : bookNo;
  cacheAliceBookNoMapping(bookNo, internalId);

  const catId = src.category?.id
    ? String(src.category.id)
    : src.category_id
      ? String(src.category_id)
      : undefined;
  const catName =
    src.category?.name ||
    src.category_name ||
    (catId ? categoryLookup.get(catId) : undefined) ||
    '小说';

  const tags: BookTag[] = Array.isArray(src.tags)
    ? src.tags
        .map((t) => {
          if (typeof t === 'string') return { name: t };
          return {
            id: t.id ? String(t.id) : undefined,
            name: String(t.name || ''),
            usageCount: t.usage_count,
          };
        })
        .filter((t) => t.name)
    : [];

  const authorNo = src.author?.user_no || src.author_no;
  const isFinished =
    src.is_finished !== undefined
      ? src.is_finished
      : src.status === 'completed' || src.book_status === 'completed'
        ? true
        : src.status === 'ongoing' || src.book_status === 'ongoing'
          ? false
          : undefined;
  const isOriginal = src.is_original !== undefined ? Boolean(src.is_original) : undefined;

  return {
    id: `${internalId}:${bookNo}`,
    source: 'alicesw',
    sourceName: '爱丽丝书屋',
    title: stripHtmlToText(src.title || src.book_title, '未命名作品'),
    author: stripHtmlToText(src.author?.pen_name || src.author_name || src.book_author, '佚名'),
    authorId: authorNo ? String(authorNo) : undefined,
    category: catName,
    categoryId: catId,
    tags,
    summary: stripHtmlToText(src.synopsis, '暂无简介'),
    coverUrl: proxyAliceMediaUrl(vault, src.cover_url || src.book_cover_url),
    wordCount: src.word_count,
    chapterCount: src.chapter_count,
    favoriteCount: src.favorite_count,
    viewCount: src.view_count,
    isFinished,
    isOriginal,
    updatedAt: src.last_chapter_at || src.last_read_at || src.updated_at || src.added_at,
    sourcePath: `/books/${bookNo}`,
    externalUrl: `${origin}/books/${bookNo}`,
    extraMeta: {
      internalId,
      bookNo,
    },
  };
}

export interface AliceBrowseFilters {
  board?: string;
  page?: number;
  categoryId?: string;
  tagId?: string;
  tagName?: string;
  tagMatchMode?: 'broad' | 'exact';
  status?: string;
  originalOnly?: boolean;
  sort?: string;
  q?: string;
}

export async function browseAlicesw(
  vault: UserSessionVault,
  filters: AliceBrowseFilters = {}
): Promise<SiteBrowseResponse> {
  const page = filters.page || 1;
  const pageSize = 24;
  const sort = filters.sort || 'latest';
  const tagMatchMode = filters.tagMatchMode === 'exact' ? 'exact' : 'broad';
  const [categories, allTags] = await Promise.all([
    getCategoriesMap(vault),
    getAllTagsList(vault),
  ]);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));

  // Resolve both tagId and tagName cleanly
  let resolvedTagId = filters.tagId;
  let resolvedTagName = filters.tagName?.trim() || undefined;
  if (resolvedTagName && !resolvedTagId) {
    const norm = normalizeForTagMatch(resolvedTagName);
    const matched = allTags.find((t) => normalizeForTagMatch(t.name) === norm);
    if (matched?.id) resolvedTagId = matched.id;
  } else if (resolvedTagId && !resolvedTagName) {
    const matched = allTags.find((t) => t.id === resolvedTagId);
    if (matched?.name) resolvedTagName = matched.name;
  }

  try {
    const hasTag = Boolean(resolvedTagId || resolvedTagName);
    const hasQuery = Boolean(filters.q && filters.q.trim());
    const hasStackedConstraints = Boolean(
      filters.categoryId ||
        (filters.status && filters.status !== 'all') ||
        filters.originalOnly
    );

    // Case A: Tag filtering without keyword q -> match upstream website's scope=tag behavior (exact + compound tags)
    if (hasTag && !hasQuery && resolvedTagName) {
      const fetchTagPage = async (targetPage: number, mode: 'broad' | 'exact') => {
        const params = new URLSearchParams();
        if (mode === 'broad') {
          params.set('q', resolvedTagName!);
          params.set('scope', 'tag');
        } else {
          params.set('tag', resolvedTagName!);
        }
        params.set('page', String(targetPage));
        params.set('page_size', String(pageSize));
        if (['latest', 'favorites', 'words', 'newest'].includes(sort)) {
          params.set('sort', sort);
        }
        return fetchFromSite(vault, 'alicesw', `/api/v1/search/books?${params.toString()}`);
      };

      // Note: upstream /api/v1/search/books?scope=tag breaks when stacked with original=1 / is_finished=false / category_id,
      // and ?tag=X&is_finished=0 silently falls back to keyword match!
      // When stacked filters are active on a tag, fetch up to 5 pages of tag results and filter accurately in-memory.
      if (hasStackedConstraints) {
        const firstRes = await fetchTagPage(1, tagMatchMode);
        if (firstRes.isChallenge) {
          return {
            source: 'alicesw',
            sourceName: '爱丽丝书屋',
            boardLabel: '全站书库',
            items: [],
            page,
            hasMore: false,
            boards: ALICESW_BOARDS,
            challengeRequired: true,
            challengeMessage: '爱丽丝书屋当前触发了人机校验，请在「书源与账号」中配置 Cookie 或切换镜像线路。',
          };
        }
        const firstJson = JSON.parse(firstRes.text);
        let rawList: AliceBookPayload[] = firstJson?.data?.items || firstJson?.data?.books || [];
        const upstreamTotal = Number(firstJson?.data?.total || rawList.length);
        const upstreamPageSize = Number(firstJson?.data?.page_size || rawList.length || pageSize);
        const upstreamTotalPages = Number(
          firstJson?.data?.total_pages || Math.ceil(upstreamTotal / Math.max(1, upstreamPageSize)) || 1
        );

        const maxPagesToFetch = Math.min(5, upstreamTotalPages);
        if (maxPagesToFetch > 1) {
          const rest = await Promise.all(
            Array.from({ length: maxPagesToFetch - 1 }, (_, idx) => fetchTagPage(idx + 2, tagMatchMode))
          );
          for (const r of rest) {
            if (!r.isChallenge && r.status === 200) {
              try {
                const j = JSON.parse(r.text);
                const more: AliceBookPayload[] = j?.data?.items || j?.data?.books || [];
                rawList = rawList.concat(more);
              } catch {
                // ignore malformed page
              }
            }
          }
        }

        const deduped = new Map<string, UnifiedBook>();
        for (const raw of rawList) {
          const book = normalizeAliceBook(vault, raw, categoryLookup);
          if (filters.categoryId && book.categoryId !== filters.categoryId) continue;
          if (filters.status === 'finished' && book.isFinished !== true) continue;
          if (filters.status === 'ongoing' && book.isFinished !== false) continue;
          if (filters.originalOnly && book.isOriginal !== true) continue;
          if (!deduped.has(book.id)) deduped.set(book.id, book);
        }

        const filteredAll = Array.from(deduped.values());
        const start = (page - 1) * pageSize;
        const pagedItems = filteredAll.slice(start, start + pageSize);
        const total = filteredAll.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));

        const labelParts = ['全站书库', `#${resolvedTagName}`];
        if (tagMatchMode === 'exact') labelParts.push('精确标签');
        if (filters.categoryId && categoryLookup.has(filters.categoryId)) {
          labelParts.push(categoryLookup.get(filters.categoryId)!);
        }
        if (filters.status === 'finished') labelParts.push('已完结');
        if (filters.status === 'ongoing') labelParts.push('连载中');
        if (filters.originalOnly) labelParts.push('仅原创');

        const isSampleCapped = upstreamTotalPages > maxPagesToFetch;
        return {
          source: 'alicesw',
          sourceName: '爱丽丝书屋',
          boardLabel: labelParts.join(' · '),
          items: pagedItems,
          page,
          total,
          totalIsEstimate: isSampleCapped,
          totalPages,
          hasMore: page < totalPages,
          upstreamTotal: isSampleCapped ? upstreamTotal : undefined,
          capLimit: isSampleCapped ? maxPagesToFetch * upstreamPageSize : undefined,
          capReason: isSampleCapped
            ? `受爱丽丝书屋原站标签交叉检索限制，已从该标签最新 ${maxPagesToFetch} 页（前 ${rawList.length} 部，原站标签共 ${upstreamTotal.toLocaleString()} 部）中筛选出 ${total} 部符合条件的作品。`
            : undefined,
          boards: ALICESW_BOARDS,
        };
      }

      const res = await fetchTagPage(page, tagMatchMode);
      if (res.isChallenge) {
        return {
          source: 'alicesw',
          sourceName: '爱丽丝书屋',
          boardLabel: '全站书库',
          items: [],
          page,
          hasMore: false,
          boards: ALICESW_BOARDS,
          challengeRequired: true,
          challengeMessage: '爱丽丝书屋当前触发了人机校验，请在「书源与账号」中配置 Cookie 或切换镜像线路。',
        };
      }

      const json = JSON.parse(res.text);
      const books: AliceBookPayload[] = json?.data?.items || json?.data?.books || [];
      const total: number = json?.data?.total ?? books.length;
      const tagExactTotal: number | undefined =
        typeof json?.data?.tag_exact_total === 'number' ? json.data.tag_exact_total : undefined;
      const effectivePageSize = Number(json?.data?.page_size || pageSize);
      const totalPages: number = json?.data?.total_pages || Math.max(1, Math.ceil(total / effectivePageSize));
      const items = books.map((b) => normalizeAliceBook(vault, b, categoryLookup));

      const labelParts = ['全站书库', `#${resolvedTagName}`];
      if (tagMatchMode === 'exact') labelParts.push('精确标签');
      else if (typeof tagExactTotal === 'number' && total > tagExactTotal) {
        labelParts.push(`含衍生标签共 ${total} 部 / 精确 ${tagExactTotal} 部`);
      }

      return {
        source: 'alicesw',
        sourceName: '爱丽丝书屋',
        boardLabel: labelParts.join(' · '),
        items,
        page,
        total,
        tagExactTotal,
        totalPages,
        hasMore: page < totalPages || (books.length >= effectivePageSize && page * effectivePageSize < total),
        boards: ALICESW_BOARDS,
      };
    }

    const useSearchBooksApi = Boolean(
      hasQuery ||
        filters.categoryId ||
        hasTag ||
        (filters.status && filters.status !== 'all') ||
        filters.originalOnly ||
        sort === 'favorites' ||
        sort === 'words' ||
        sort === 'newest'
    );

    let endpoint = `/api/v1/books?page=${page}&page_size=${pageSize}&sort=latest`;
    if (useSearchBooksApi) {
      const params = new URLSearchParams();
      params.set('q', filters.q?.trim() || '');
      params.set('page', String(page));
      params.set('page_size', String(pageSize));
      if (filters.categoryId) params.set('category_id', filters.categoryId);
      if (resolvedTagName) {
        params.set('tag', resolvedTagName);
      } else if (resolvedTagId) {
        params.set('tag_ids', resolvedTagId);
      }
      if (filters.status === 'finished') params.set('is_finished', 'true');
      else if (filters.status === 'ongoing') params.set('is_finished', 'false');
      if (filters.originalOnly) params.set('original', '1');
      if (['latest', 'favorites', 'words', 'newest'].includes(sort)) {
        params.set('sort', sort);
      }
      endpoint = `/api/v1/search/books?${params.toString()}`;
    }

    const res = await fetchFromSite(vault, 'alicesw', endpoint);
    if (res.isChallenge) {
      return {
        source: 'alicesw',
        sourceName: '爱丽丝书屋',
        boardLabel: '全站书库',
        items: [],
        page,
        hasMore: false,
        boards: ALICESW_BOARDS,
        challengeRequired: true,
        challengeMessage: '爱丽丝书屋当前触发了人机校验，请在「书源与账号」中配置 Cookie 或切换镜像线路。',
      };
    }

    const json = JSON.parse(res.text);
    const books: AliceBookPayload[] = json?.data?.items || json?.data?.books || [];
    const total: number = json?.data?.total ?? books.length;
    const effectivePageSize = Number(json?.data?.page_size || pageSize);
    const totalPages: number = json?.data?.total_pages || Math.max(1, Math.ceil(total / effectivePageSize));
    const items = books.map((b) => normalizeAliceBook(vault, b, categoryLookup));

    const labelParts = ['全站书库'];
    if (hasQuery) labelParts.push(`搜索：${filters.q!.trim()}`);
    if (filters.categoryId && categoryLookup.has(filters.categoryId)) {
      labelParts.push(categoryLookup.get(filters.categoryId)!);
    }
    if (resolvedTagName) labelParts.push(`#${resolvedTagName}`);
    if (filters.status === 'finished') labelParts.push('已完结');
    if (filters.status === 'ongoing') labelParts.push('连载中');
    if (filters.originalOnly) labelParts.push('仅原创');

    return {
      source: 'alicesw',
      sourceName: '爱丽丝书屋',
      boardLabel: labelParts.join(' · '),
      items,
      page,
      total,
      totalPages,
      hasMore: page < totalPages || (books.length >= effectivePageSize && page * effectivePageSize < total),
      boards: ALICESW_BOARDS,
    };
  } catch (err) {
    return {
      source: 'alicesw',
      sourceName: '爱丽丝书屋',
      boardLabel: '全站书库',
      items: [],
      page,
      hasMore: false,
      boards: ALICESW_BOARDS,
      error: err instanceof Error ? err.message : '加载爱丽丝书屋失败',
    };
  }
}

export async function searchAlicesw(
  vault: UserSessionVault,
  query: string,
  page = 1
): Promise<SiteSearchResult> {
  try {
    const cleanQ = query.trim();
    const [categories, allTags] = await Promise.all([
      getCategoriesMap(vault),
      getAllTagsList(vault),
    ]);
    const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));
    const normQuery = normalizeForTagMatch(cleanQ);

    const matchedCategory = categories.find(
      (c) => normalizeForTagMatch(c.name) === normQuery
    );
    const hasTagMatch = allTags.some((t) => normalizeForTagMatch(t.name).includes(normQuery));

    const requests: Array<Promise<{ items: AliceBookPayload[]; total: number; totalPages: number; challenge: boolean }>> = [];

    // 1. Primary unified site search via /api/v1/search/books (returns full 91+ paginated matches)
    requests.push(
      fetchFromSite(
        vault,
        'alicesw',
        `/api/v1/search/books?q=${encodeURIComponent(cleanQ)}&page=${page}&page_size=24`
      ).then((res) => {
        if (res.isChallenge) return { items: [], total: 0, totalPages: 0, challenge: true };
        const json = JSON.parse(res.text);
        return {
          items: json?.data?.items || json?.data?.books || [],
          total: json?.data?.total || 0,
          totalPages: json?.data?.total_pages || 1,
          challenge: false,
        };
      })
    );

    // 2. On page 1 (or when tag matches exist), also pull scope=tag so exact + compound tag works surface upfront
    if (hasTagMatch || page === 1) {
      requests.push(
        fetchFromSite(
          vault,
          'alicesw',
          `/api/v1/search/books?q=${encodeURIComponent(cleanQ)}&scope=tag&page=${page}&page_size=24`
        ).then((res) => {
          if (res.isChallenge) return { items: [], total: 0, totalPages: 0, challenge: true };
          const json = JSON.parse(res.text);
          return {
            items: json?.data?.items || json?.data?.books || [],
            total: json?.data?.total || 0,
            totalPages: json?.data?.total_pages || 1,
            challenge: false,
          };
        })
      );
    }

    // 3. Category match if exact category name
    if (matchedCategory) {
      requests.push(
        fetchFromSite(
          vault,
          'alicesw',
          `/api/v1/search/books?q=&category_id=${encodeURIComponent(matchedCategory.id)}&sort=favorites&page=${page}&page_size=24`
        ).then((res) => {
          if (res.isChallenge) return { items: [], total: 0, totalPages: 0, challenge: true };
          const json = JSON.parse(res.text);
          return {
            items: json?.data?.items || json?.data?.books || [],
            total: json?.data?.total || 0,
            totalPages: json?.data?.total_pages || 1,
            challenge: false,
          };
        })
      );
    }

    const settled = await Promise.all(requests);
    if (settled.every((s) => s.challenge)) {
      return { source: 'alicesw', sourceName: '爱丽丝书屋', items: [], challengeRequired: true };
    }

    // Prioritize scope=tag items on page 1 alongside main search so relevant tagged books never hide on later pages
    const mergedMap = new Map<string, UnifiedBook>();
    const mainBatch = settled[0];
    const tagBatch = hasTagMatch || page === 1 ? settled[1] : undefined;
    const catBatch = matchedCategory ? settled[settled.length - 1] : undefined;

    const pushBatch = (batch?: { items: AliceBookPayload[] }) => {
      if (!batch) return;
      for (const raw of batch.items) {
        const normalized = normalizeAliceBook(vault, raw, categoryLookup);
        if (!mergedMap.has(normalized.id)) {
          mergedMap.set(normalized.id, normalized);
        }
      }
    };

    pushBatch(tagBatch);
    pushBatch(mainBatch);
    pushBatch(catBatch);

    const maxTotal = Math.max(...settled.map((s) => s.total));
    const maxPages = Math.max(...settled.map((s) => s.totalPages));
    const items = Array.from(mergedMap.values());
    const batchHasMore = settled.some((s) => s.items.length > 0) && (page < maxPages || page * 24 < maxTotal);
    return {
      source: 'alicesw',
      sourceName: '爱丽丝书屋',
      items,
      total: Math.max(maxTotal, items.length),
      hasMore: batchHasMore,
    };
  } catch (err) {
    return {
      source: 'alicesw',
      sourceName: '爱丽丝书屋',
      items: [],
      error: err instanceof Error ? err.message : '爱丽丝书屋搜索失败',
    };
  }
}

export async function getAliceswRankings(
  vault: UserSessionVault,
  tab = 'hot',
  period = 'week',
  page = 1
): Promise<RankingsResponse> {
  const categories = await getCategoriesMap(vault);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));

  const blockMap: Record<string, number> = {
    hot: 18,
    new_hot: 19,
    rising: 20,
    favorites: 21,
    words: 22,
    quality: 8,
  };
  const supportedPeriodsMap: Record<string, Array<'day' | 'week' | 'month' | 'total'>> = {
    hot: ['day', 'week', 'month'],
    new_hot: ['day', 'week', 'month'],
    rising: ['day', 'week', 'month'],
    favorites: ['day', 'week', 'month', 'total'],
    words: [],
    quality: ['month'],
  };

  const blockId = blockMap[tab] || 18;
  const supportedPeriods = supportedPeriodsMap[tab] ?? ['day', 'week', 'month'];
  const requested = period as 'day' | 'week' | 'month' | 'total';
  const appliedPeriod =
    supportedPeriods.length === 0
      ? ''
      : supportedPeriods.includes(requested)
        ? requested
        : supportedPeriods.includes('week')
          ? 'week'
          : supportedPeriods[0];

  const periodQuery = appliedPeriod ? `&period=${encodeURIComponent(appliedPeriod)}` : '';
  const authorPeriod = appliedPeriod === 'day' || appliedPeriod === 'week' ? '7d' : '30d';

  const [initialBlockRes, authorsHtmlRes] = await Promise.all([
    fetchFromSite(
      vault,
      'alicesw',
      `/api/v1/operations/blocks/${blockId}/books?page=${page}&page_size=24${periodQuery}`
    ).catch(() => null),
    page === 1
      ? fetchFromSite(vault, 'alicesw', `/authors?board=praise&period=${authorPeriod}`).catch(() => null)
      : Promise.resolve(null),
  ]);

  let blockRes = initialBlockRes;
  if ((!blockRes || blockRes.status !== 200) && periodQuery) {
    blockRes = await fetchFromSite(
      vault,
      'alicesw',
      `/api/v1/operations/blocks/${blockId}/books?page=${page}&page_size=24`
    ).catch(() => null);
  }

  let books: UnifiedBook[] = [];
  let hasMore = false;
  let rankTotal: number | undefined;
  let rankTotalPages: number | undefined;
  if (blockRes && blockRes.status === 200) {
    try {
      const json = JSON.parse(blockRes.text);
      const items: AliceBookPayload[] = json?.data?.books || json?.data?.items || [];
      books = items.map((item) => normalizeAliceBook(vault, item, categoryLookup));
      const total = typeof json?.data?.total === 'number' ? json.data.total : undefined;
      rankTotal = total;
      rankTotalPages =
        typeof json?.data?.total_pages === 'number'
          ? json.data.total_pages
          : total !== undefined
            ? Math.max(1, Math.ceil(total / 24))
            : undefined;
      hasMore =
        typeof json?.data?.has_more === 'boolean'
          ? json.data.has_more
          : total !== undefined
            ? page * 24 < total
            : items.length >= 24;
    } catch {
      // fallback below
    }
  }

  if (books.length === 0 && page === 1) {
    const sortMap: Record<string, string> = {
      hot: 'favorites',
      favorites: 'favorites',
      words: 'words',
      rising: 'latest',
      new_hot: 'newest',
      quality: 'favorites',
    };
    const fallbackRes = await fetchFromSite(
      vault,
      'alicesw',
      `/api/v1/search?q=&sort=${sortMap[tab] || 'favorites'}&page=${page}&page_size=24`
    );
    if (fallbackRes.status === 200) {
      const json = JSON.parse(fallbackRes.text);
      const items: AliceBookPayload[] = json?.data?.items || [];
      books = items.map((item) => normalizeAliceBook(vault, item, categoryLookup));
      hasMore = items.length >= 24;
    }
  }

  const authors: RankingAuthor[] = [];
  if (authorsHtmlRes && authorsHtmlRes.status === 200) {
    const $ = cheerio.load(authorsHtmlRes.text);
    $('article.author-card').each((idx, el) => {
      const card = $(el);
      const href = card.find('a.author-card__main').attr('href') || '';
      const userNo = href.match(/\/users\/(\d+)/)?.[1];
      if (!userNo) return;
      const name =
        card.find('.author-card__name, h3, strong').first().text().trim() ||
        card.text().replace(/\s+/g, ' ').trim().slice(0, 24);
      const bio = card.find('.author-card__bio, p').first().text().trim();
      const rawAvatar = card.find('img').first().attr('src');
      const avatarUrl = proxyAliceMediaUrl(vault, rawAvatar);
      authors.push({
        rank: idx + 1,
        id: userNo,
        name,
        avatarUrl,
        bio: bio || undefined,
      });
    });
  }

  if (page === 1 && authors.length === 0) {
    const homeRes = await fetchFromSite(vault, 'alicesw', '/').catch(() => null);
    if (homeRes && homeRes.status === 200) {
      const $ = cheerio.load(homeRes.text);
      $('a[href^="/users/"]').each((_idx, el) => {
        const href = $(el).attr('href') || '';
        const userNo = href.match(/\/users\/(\d+)/)?.[1];
        if (!userNo || authors.some((a) => a.id === userNo)) return;
        const text = $(el).text().replace(/\s+/g, ' ').trim();
        if (!text) return;
        authors.push({
          rank: authors.length + 1,
          id: userNo,
          name: text.slice(0, 20),
        });
      });
    }
  }

  return {
    source: 'alicesw',
    tab,
    period,
    appliedPeriod: appliedPeriod || 'total',
    supportedPeriods,
    page,
    total: rankTotal,
    totalPages: rankTotalPages,
    hasMore,
    books,
    authors: authors.slice(0, 24),
  };
}

export async function getAliceswCommunityPosts(
  vault: UserSessionVault,
  page = 1
): Promise<CommunityPostsResponse> {
  const categories = await getCategoriesMap(vault);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));

  const res = await fetchFromSite(vault, 'alicesw', `/api/v1/posts?page=${page}&page_size=20`);
  if (res.isChallenge) {
    return { source: 'alicesw', posts: [], page, hasMore: false };
  }
  const json = JSON.parse(res.text);
  const rawItems = json?.data?.items || [];
  const posts: CommunityPost[] = rawItems.map(
    (
      p: {
        id?: number;
        post_no?: number;
        content?: string;
        images?: string[];
        created_at?: string;
        like_count?: number;
        comment_count?: number;
        is_liked?: boolean;
        is_anonymous?: boolean;
        related_book?: AliceBookPayload | null;
        user?: { nickname?: string; username?: string; user_no?: number; avatar_url?: string };
      },
      idx: number
    ) => ({
      id: String(p.post_no || p.id || `post-${page}-${idx}`),
      author: p.is_anonymous ? '匿名书友' : p.user?.nickname || p.user?.username || '爱丽丝书友',
      authorId: !p.is_anonymous && p.user?.user_no ? String(p.user.user_no) : undefined,
      avatarUrl: proxyAliceMediaUrl(vault, p.user?.avatar_url),
      content: String(p.content || ''),
      images: Array.isArray(p.images)
        ? (p.images.map((img) => proxyAliceMediaUrl(vault, img)).filter(Boolean) as string[])
        : [],
      createdAt: p.created_at || '',
      likeCount: p.like_count || 0,
      commentCount: p.comment_count || 0,
      isLiked: Boolean(p.is_liked),
      relatedBook: p.related_book ? normalizeAliceBook(vault, p.related_book, categoryLookup) : undefined,
    })
  );

  return {
    source: 'alicesw',
    posts,
    page,
    hasMore: posts.length >= 20,
  };
}

export async function getAliceswAuthorProfile(
  vault: UserSessionVault,
  authorNo: string
): Promise<AuthorProfileResponse> {
  const categories = await getCategoriesMap(vault);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));

  const [userRes, booksRes] = await Promise.all([
    fetchFromSite(vault, 'alicesw', `/api/v1/users/${encodeURIComponent(authorNo)}`),
    fetchFromSite(vault, 'alicesw', `/api/v1/users/${encodeURIComponent(authorNo)}/books?page=1&page_size=50`),
  ]);

  const userJson = userRes.status === 200 ? JSON.parse(userRes.text) : {};
  const uData = userJson?.data || {};
  const booksJson = booksRes.status === 200 ? JSON.parse(booksRes.text) : {};
  const rawBooks: AliceBookPayload[] = booksJson?.data?.items || booksJson?.data?.books || [];

  return {
    source: 'alicesw',
    id: authorNo,
    name: uData.nickname || uData.pen_name || rawBooks[0]?.author_name || `作者 #${authorNo}`,
    avatarUrl: proxyAliceMediaUrl(vault, uData.avatar_url),
    bio: uData.bio || undefined,
    badges: Array.isArray(uData.badges)
      ? uData.badges.map((b: { name?: string } | string) => (typeof b === 'string' ? b : b.name || '')).filter(Boolean)
      : [],
    works: rawBooks.map((b) => normalizeAliceBook(vault, b, categoryLookup)),
  };
}

export async function getAliceswMyAuthorBooks(vault: UserSessionVault): Promise<{ ok: boolean; books: UnifiedBook[]; message?: string }> {
  const categories = await getCategoriesMap(vault);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));
  const res = await fetchFromSite(vault, 'alicesw', '/api/v1/author/books?page=1&page_size=50');
  if (res.status === 401 || res.status === 403) {
    return { ok: false, books: [], message: '请先登录爱丽丝书屋账号' };
  }
  if (res.status !== 200) {
    return { ok: false, books: [], message: '暂无法获取名下作品列表' };
  }
  const j = JSON.parse(res.text || '{}');
  const raw: AliceBookPayload[] = j?.data?.items || j?.data?.books || (Array.isArray(j?.data) ? j.data : []);
  return {
    ok: true,
    books: raw.map((b) => normalizeAliceBook(vault, b, categoryLookup)),
  };
}

export interface AliceswSessionVerification {
  ok: boolean;
  requiresLogin: boolean;
  challengeRequired?: boolean;
  loggedInUser: string | null;
  message: string;
}

const aliceVerifyCache = new WeakMap<
  UserSessionVault,
  { checkedAt: number; result: AliceswSessionVerification }
>();
const aliceVerifyInFlight = new WeakMap<UserSessionVault, Promise<AliceswSessionVerification>>();
const ALICE_VERIFY_TTL_MS = 45 * 1000;

export function invalidateAliceswVerifyCache(vault: UserSessionVault): void {
  aliceVerifyCache.delete(vault);
}

export async function verifyAliceswSession(
  vault: UserSessionVault,
  opts?: { force?: boolean }
): Promise<AliceswSessionVerification> {
  const hasTokenOrCookie = Boolean(
    vault.alicesw.bearerToken ||
      vault.alicesw.cookies['token'] ||
      vault.alicesw.cookies['access_token'] ||
      vault.alicesw.cookies['refresh_token'] ||
      vault.alicesw.cookies['refreshToken'] ||
      Object.keys(vault.alicesw.cookies).length > 0
  );

  if (!hasTokenOrCookie) {
    if (vault.alicesw.loggedInUser !== null) {
      clearAliceswAuthState(vault);
      await persistSiteSessionNow('alicesw').catch(() => false);
    }
    const res: AliceswSessionVerification = {
      ok: false,
      requiresLogin: true,
      loggedInUser: null,
      message: '尚未登录爱丽丝书屋账号',
    };
    aliceVerifyCache.set(vault, { checkedAt: Date.now(), result: res });
    return res;
  }

  const jwtExpiringSoon = isAliceswJwtExpiringSoon(
    vault.alicesw.bearerToken || vault.alicesw.cookies['token']
  );

  if (!opts?.force && !jwtExpiringSoon) {
    const cached = aliceVerifyCache.get(vault);
    if (
      cached &&
      Date.now() - cached.checkedAt < ALICE_VERIFY_TTL_MS &&
      cached.result.loggedInUser === vault.alicesw.loggedInUser
    ) {
      return cached.result;
    }
  }

  const existing = aliceVerifyInFlight.get(vault);
  if (existing) return existing;

  const task = (async (): Promise<AliceswSessionVerification> => {
    try {
      const meRes = await fetchFromSite(vault, 'alicesw', '/api/v1/users/me', {
        timeoutMs: 10000,
      });

      if (meRes.isChallenge) {
        return {
          ok: false,
          requiresLogin: false,
          challengeRequired: true,
          loggedInUser: vault.alicesw.loggedInUser,
          message: '爱丽丝书屋当前触发人机验证，请稍后重试或切换线路。',
        };
      }

      if (meRes.status === 200) {
        try {
          const mj = JSON.parse(meRes.text || '{}');
          const name = mj?.data?.nickname || mj?.data?.username;
          if (name) {
            const changed = vault.alicesw.loggedInUser !== String(name);
            vault.alicesw.loggedInUser = String(name);
            if (changed) {
              await persistSiteSessionNow('alicesw').catch(() => false);
            }
            const okRes: AliceswSessionVerification = {
              ok: true,
              requiresLogin: false,
              loggedInUser: vault.alicesw.loggedInUser,
              message: `爱丽丝书屋登录有效（${vault.alicesw.loggedInUser}）`,
            };
            aliceVerifyCache.set(vault, { checkedAt: Date.now(), result: okRes });
            return okRes;
          }
        } catch {
          // fall through
        }
      }

      if (meRes.status === 401 || meRes.status === 403) {
        clearAliceswAuthState(vault);
        await persistSiteSessionNow('alicesw').catch(() => false);
        const failRes: AliceswSessionVerification = {
          ok: false,
          requiresLogin: true,
          loggedInUser: null,
          message: '爱丽丝书屋登录凭证已过期，请重新登录。',
        };
        aliceVerifyCache.set(vault, { checkedAt: Date.now(), result: failRes });
        return failRes;
      }

      return {
        ok: Boolean(vault.alicesw.loggedInUser),
        requiresLogin: !vault.alicesw.loggedInUser,
        loggedInUser: vault.alicesw.loggedInUser,
        message: `爱丽丝书屋返回 HTTP ${meRes.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        requiresLogin: false,
        loggedInUser: vault.alicesw.loggedInUser,
        message: err instanceof Error ? err.message : '校验爱丽丝书屋登录状态失败',
      };
    }
  })().finally(() => {
    aliceVerifyInFlight.delete(vault);
  });

  aliceVerifyInFlight.set(vault, task);
  return task;
}

export async function getAliceswAccountData(vault: UserSessionVault): Promise<{
  loggedIn: boolean;
  collections: UnifiedBook[];
  likes: AccountLikeItem[];
  note?: string;
}> {
  const categories = await getCategoriesMap(vault);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));

  const hasAuth = Boolean(vault.alicesw.bearerToken || Object.keys(vault.alicesw.cookies).length > 0);
  if (!hasAuth) {
    if (vault.alicesw.loggedInUser !== null) {
      clearAliceswAuthState(vault);
      void persistSiteSessionNow('alicesw').catch(() => false);
    }
    return {
      loggedIn: false,
      collections: [],
      likes: [],
      note: '登录爱丽丝书屋后可自动同步云端书架与点赞记录',
    };
  }

  const [meRes, shelfRes, postsRes] = await Promise.all([
    fetchFromSite(vault, 'alicesw', '/api/v1/users/me').catch(() => null),
    fetchFromSite(vault, 'alicesw', '/api/v1/bookshelf?page=1&page_size=60').catch(() => null),
    fetchFromSite(vault, 'alicesw', '/api/v1/posts?page=1&page_size=30').catch(() => null),
  ]);

  if (meRes && meRes.status === 200) {
    try {
      const mj = JSON.parse(meRes.text);
      if (mj?.data?.nickname || mj?.data?.username) {
        vault.alicesw.loggedInUser = String(mj.data.nickname || mj.data.username);
      }
    } catch {
      // ignore
    }
  }

  if (
    (meRes && (meRes.status === 401 || meRes.status === 403)) ||
    (shelfRes && (shelfRes.status === 401 || shelfRes.status === 403))
  ) {
    clearAliceswAuthState(vault);
    invalidateAliceswVerifyCache(vault);
    await persistSiteSessionNow('alicesw').catch(() => false);
    return {
      loggedIn: false,
      collections: [],
      likes: [],
      note: '爱丽丝书屋登录凭证已过期，请重新登录',
    };
  }

  let collections: UnifiedBook[] = [];
  if (shelfRes && shelfRes.status === 200) {
    try {
      const sj = JSON.parse(shelfRes.text);
      const rawItems: AliceBookPayload[] = sj?.data?.items || sj?.data?.books || (Array.isArray(sj?.data) ? sj.data : []);
      collections = await Promise.all(
        rawItems.map(async (b) => {
          const normalized = normalizeAliceBook(vault, b, categoryLookup);
          const bookNo = normalized.extraMeta?.bookNo ? String(normalized.extraMeta.bookNo) : '';
          const internalId = normalized.extraMeta?.internalId
            ? String(normalized.extraMeta.internalId)
            : '';
          if (bookNo && (!internalId || internalId === bookNo)) {
            const resolved = await resolveAliceInternalId(vault, bookNo).catch(() => null);
            if (resolved?.internalId && resolved.internalId !== bookNo) {
              return {
                ...normalized,
                id: `${resolved.internalId}:${resolved.bookNo}`,
                extraMeta: {
                  internalId: resolved.internalId,
                  bookNo: resolved.bookNo,
                },
              };
            }
          }
          return normalized;
        })
      );
    } catch {
      // ignore
    }
  }

  const likes: AccountLikeItem[] = [];
  if (postsRes && postsRes.status === 200) {
    try {
      const pj = JSON.parse(postsRes.text);
      const rawPosts = pj?.data?.items || [];
      for (const p of rawPosts) {
        if (p.is_liked) {
          likes.push({
            id: String(p.post_no || p.id),
            kind: 'post',
            source: 'alicesw',
            sourceName: '爱丽丝书屋',
            title: p.related_book?.title ? `喜欢动态 · 推荐《${p.related_book.title}》` : `${p.user?.nickname || '书友'} 的动态`,
            author: p.is_anonymous ? '匿名书友' : p.user?.nickname || '书友',
            authorId: p.user?.user_no ? String(p.user.user_no) : undefined,
            excerpt: String(p.content || '').slice(0, 180),
            createdAt: p.created_at,
            book: p.related_book ? normalizeAliceBook(vault, p.related_book, categoryLookup) : undefined,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  return {
    loggedIn: true,
    collections,
    likes,
  };
}

async function resolveAliceIdFromBookPage(
  vault: UserSessionVault,
  bookNo: string
): Promise<string | null> {
  const cached = aliceBookNoToIdCache.get(bookNo);
  if (cached) return cached;

  try {
    const pageRes = await fetchFromSite(vault, 'alicesw', `/books/${encodeURIComponent(bookNo)}`);
    if (pageRes.isChallenge || pageRes.status !== 200 || !pageRes.text) {
      return null;
    }
    // Next.js RSC payloads escape quotes inside `self.__next_f.push([1,"...\"bookId\":33165..."])`
    const normalized = pageRes.text.replace(/\\"/g, '"');
    const escaped = bookNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
      /"bookId"\s*:\s*(\d+)/,
      new RegExp(`"book_no"\\s*:\\s*${escaped}[^}]*"id"\\s*:\\s*(\\d+)`),
      new RegExp(`"id"\\s*:\\s*(\\d+)[^}]*"book_no"\\s*:\\s*${escaped}`),
      /"book_id"\s*:\s*(\d+)/,
    ];
    for (const pat of patterns) {
      const m = normalized.match(pat);
      if (m?.[1]) {
        cacheAliceBookNoMapping(bookNo, m[1]);
        return m[1];
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function resolveAliceInternalId(
  vault: UserSessionVault,
  rawId: string
): Promise<{ internalId: string; bookNo: string }> {
  if (rawId.includes(':')) {
    const [candidateId, rawBookNo] = rawId.split(':');
    const bookNo = rawBookNo || candidateId;
    const cached = aliceBookNoToIdCache.get(bookNo);
    if (cached) {
      return { internalId: cached, bookNo };
    }
    if (candidateId && candidateId !== bookNo) {
      try {
        const direct = await fetchFromSite(
          vault,
          'alicesw',
          `/api/v1/books/${encodeURIComponent(candidateId)}`
        );
        if (direct.status === 200) {
          const j = JSON.parse(direct.text);
          if (
            j?.data?.id &&
            (!j.data.book_no || String(j.data.book_no) === bookNo)
          ) {
            const resolvedId = String(j.data.id);
            const resolvedNo = String(j.data.book_no || bookNo);
            cacheAliceBookNoMapping(resolvedNo, resolvedId);
            return { internalId: resolvedId, bookNo: resolvedNo };
          }
        }
      } catch {
        // candidateId was a bookshelf-record ID or mismatched; fall through to resolve via bookNo
      }
    }
    const pageId = await resolveAliceIdFromBookPage(vault, bookNo);
    if (pageId) {
      return { internalId: pageId, bookNo };
    }
    return { internalId: candidateId || bookNo, bookNo };
  }

  const cached = aliceBookNoToIdCache.get(rawId);
  if (cached) {
    return { internalId: cached, bookNo: rawId };
  }

  try {
    const direct = await fetchFromSite(vault, 'alicesw', `/api/v1/books/${encodeURIComponent(rawId)}`);
    if (direct.status === 200) {
      const j = JSON.parse(direct.text);
      if (j?.data?.id) {
        const resolvedId = String(j.data.id);
        const resolvedNo = String(j.data.book_no || rawId);
        cacheAliceBookNoMapping(resolvedNo, resolvedId);
        return { internalId: resolvedId, bookNo: resolvedNo };
      }
    }
  } catch {
    // fallback
  }

  const foundId = await resolveAliceIdFromBookPage(vault, rawId);
  if (foundId) {
    return { internalId: foundId, bookNo: rawId };
  }
  return { internalId: rawId, bookNo: rawId };
}

async function fetchAliceCommentsInternal(
  vault: UserSessionVault,
  internalId: string,
  page = 1,
  pageSize = 20
): Promise<{ comments: UnifiedComment[]; total: number; hasMore: boolean }> {
  const res = await fetchFromSite(
    vault,
    'alicesw',
    `/api/v1/comments?target_type=book&target_id=${encodeURIComponent(internalId)}&page=${page}&page_size=${pageSize}`
  ).catch(() => null);

  if (!res || res.status !== 200) {
    return { comments: [], total: 0, hasMore: false };
  }

  try {
    const cJson = JSON.parse(res.text);
    const data = cJson?.data || {};
    const rawComments: Array<{
      id?: number | string;
      comment_no?: number | string;
      content?: string;
      created_at?: string;
      like_count?: number;
      is_anonymous?: boolean;
      author_name?: string;
      user?: {
        nickname?: string;
        username?: string;
        user_no?: number | string;
        avatar_url?: string;
      };
    }> = Array.isArray(data.comments)
      ? data.comments
      : Array.isArray(data.items)
        ? data.items
        : Array.isArray(data)
          ? data
          : [];

    const comments: UnifiedComment[] = rawComments.map((c, idx) => ({
      id: String(c.comment_no || c.id || `c-${page}-${idx}`),
      author: c.is_anonymous
        ? c.user?.nickname || '匿名书友'
        : c.user?.nickname || c.user?.username || c.author_name || '书友',
      authorId: !c.is_anonymous && c.user?.user_no ? String(c.user.user_no) : undefined,
      avatarUrl: proxyAliceMediaUrl(vault, c.user?.avatar_url),
      createdAt: c.created_at || '',
      contentHtml: sanitizeHtmlContent(`<p>${cheerio.load(String(c.content || '')).text()}</p>`),
      votes: c.like_count || 0,
    }));

    const total = typeof data.total === 'number' ? data.total : comments.length;
    const hasMore =
      typeof data.has_more === 'boolean' ? data.has_more : page * pageSize < total;

    return { comments, total, hasMore };
  } catch {
    return { comments: [], total: 0, hasMore: false };
  }
}

export async function getAliceswComments(
  vault: UserSessionVault,
  rawId: string,
  page = 1
): Promise<{ comments: UnifiedComment[]; total: number; page: number; hasMore: boolean }> {
  const { internalId } = await resolveAliceInternalId(vault, rawId);
  const result = await fetchAliceCommentsInternal(vault, internalId, page, 20);
  return {
    ...result,
    page,
  };
}

export async function getAliceswBookDetail(
  vault: UserSessionVault,
  rawId: string
): Promise<UnifiedBookDetail> {
  let { internalId, bookNo } = await resolveAliceInternalId(vault, rawId);
  const categories = await getCategoriesMap(vault);
  const categoryLookup = new Map(categories.map((c) => [c.id, c.name]));

  const hasAuth = Boolean(vault.alicesw.bearerToken || Object.keys(vault.alicesw.cookies).length > 0);
  const fetchDetailBundle = async (targetId: string) =>
    Promise.all([
      fetchFromSite(vault, 'alicesw', `/api/v1/books/${encodeURIComponent(targetId)}`),
      fetchFromSite(vault, 'alicesw', `/api/v1/books/${encodeURIComponent(targetId)}/chapters`),
      fetchAliceCommentsInternal(vault, targetId, 1, 20),
      hasAuth
        ? fetchFromSite(vault, 'alicesw', `/api/v1/books/${encodeURIComponent(targetId)}/state`).catch(() => null)
        : Promise.resolve(null),
    ]);

  let [bookRes, chaptersRes, commentResult, stateRes] = await fetchDetailBundle(internalId);

  if (bookRes.isChallenge) {
    throw new Error('爱丽丝书屋触发人机验证，请稍后或导入 Cookie');
  }

  let bookJson: { data?: AliceBookPayload } = {};
  if (bookRes.status === 200) {
    try {
      bookJson = JSON.parse(bookRes.text);
    } catch {
      bookJson = {};
    }
  }

  const mismatchOrMissing =
    bookRes.status !== 200 ||
    !bookJson?.data?.id ||
    (bookNo && bookNo !== internalId && bookJson.data.book_no && String(bookJson.data.book_no) !== bookNo);

  if (mismatchOrMissing && bookNo) {
    const recoveredId = await resolveAliceIdFromBookPage(vault, bookNo);
    if (recoveredId && recoveredId !== internalId) {
      internalId = recoveredId;
      [bookRes, chaptersRes, commentResult, stateRes] = await fetchDetailBundle(internalId);
      if (bookRes.isChallenge) {
        throw new Error('爱丽丝书屋触发人机验证，请稍后或导入 Cookie');
      }
      if (bookRes.status === 200) {
        try {
          bookJson = JSON.parse(bookRes.text);
        } catch {
          bookJson = {};
        }
      }
    }
  }

  if (bookRes.status !== 200 || !bookJson?.data?.id) {
    throw new Error('爱丽丝书屋未找到该作品详情，请刷新书架同步或在原站查看');
  }

  const bData: AliceBookPayload = bookJson.data;
  const book = normalizeAliceBook(
    vault,
    { ...bData, id: Number(internalId) || bData.id, book_no: Number(bookNo) || bData.book_no },
    categoryLookup
  );

  let inCloudBookshelf = false;
  if (stateRes && stateRes.status === 200) {
    try {
      const st = JSON.parse(stateRes.text);
      inCloudBookshelf = Boolean(st?.data?.in_bookshelf);
    } catch {
      // ignore
    }
  }

  const chaptersJson = chaptersRes.status === 200 ? JSON.parse(chaptersRes.text) : { data: [] };
  const rawChapters: Array<{
    chapter_no?: number;
    id?: number;
    display_title?: string;
    title?: string;
    word_count?: number;
    published_at?: string;
    is_free?: boolean;
  }> = Array.isArray(chaptersJson?.data)
    ? chaptersJson.data
    : chaptersJson?.data?.chapters || chaptersJson?.data?.items || [];

  const chapters: UnifiedChapterSummary[] = rawChapters.map((ch, idx) => {
    const chId = String(ch.chapter_no || ch.id || idx + 1);
    return {
      id: chId,
      index: idx + 1,
      title: stripHtmlToText(ch.display_title || ch.title, `第 ${idx + 1} 章`),
      wordCount: ch.word_count,
      publishedAt: ch.published_at,
      isFree: ch.is_free !== false,
      sourcePath: `/books/${bookNo}`,
    };
  });

  return {
    book,
    chapters,
    comments: commentResult.comments,
    commentsTotal: commentResult.total,
    commentsHasMore: commentResult.hasMore,
    inCloudBookshelf,
    canComment: true,
  };
}

export async function getAliceswChapter(
  vault: UserSessionVault,
  bookId: string,
  chapterId: string
): Promise<UnifiedChapterContent> {
  const { internalId, bookNo } = await resolveAliceInternalId(vault, bookId);
  const [chRes, bookRes, commentResult] = await Promise.all([
    fetchFromSite(vault, 'alicesw', `/api/v1/chapters/${encodeURIComponent(chapterId)}`),
    fetchFromSite(vault, 'alicesw', `/api/v1/books/${encodeURIComponent(internalId)}`).catch(() => null),
    fetchAliceCommentsInternal(vault, internalId, 1, 20),
  ]);

  if (chRes.isChallenge) {
    return {
      source: 'alicesw',
      bookId: `${internalId}:${bookNo}`,
      bookTitle: '爱丽丝书屋',
      chapterId,
      title: '需要验证',
      author: '',
      paragraphs: [],
      comments: [],
      sourcePath: `/books/${bookNo}`,
      canRead: false,
      challengeRequired: true,
    };
  }

  const chJson = JSON.parse(chRes.text);
  const payload = chJson?.data || {};
  const chMeta = payload.chapter || {};
  let bookTitle = '爱丽丝书屋作品';
  let author = '佚名';
  let authorId: string | undefined;
  if (bookRes && bookRes.status === 200) {
    try {
      const bj = JSON.parse(bookRes.text);
      bookTitle = stripHtmlToText(bj?.data?.title, bookTitle);
      author = stripHtmlToText(bj?.data?.author?.pen_name || bj?.data?.author_name, author);
      const ano = bj?.data?.author?.user_no || bj?.data?.author_no;
      if (ano) authorId = String(ano);
    } catch {
      // ignore
    }
  }

  const rawText = String(payload.content || '');
  const paragraphs = extractCleanParagraphs(rawText);

  return {
    source: 'alicesw',
    bookId: `${internalId}:${bookNo}`,
    bookTitle,
    chapterId,
    title: stripHtmlToText(chMeta.display_title || chMeta.title, `章节 ${chapterId}`),
    author,
    authorId,
    publishedAt: chMeta.published_at,
    wordCount: chMeta.word_count,
    paragraphs,
    prevChapterId: payload.prev_chapter_no ? String(payload.prev_chapter_no) : null,
    nextChapterId: payload.next_chapter_no ? String(payload.next_chapter_no) : null,
    comments: commentResult.comments,
    commentsTotal: commentResult.total,
    commentsHasMore: commentResult.hasMore,
    sourcePath: `/books/${bookNo}`,
    canRead: payload.can_read !== false && paragraphs.length > 0,
    lockReason: payload.can_read === false ? '该章节需要登录或解锁后阅读（可切换至原站完整模式或配置账号）。' : undefined,
  };
}
