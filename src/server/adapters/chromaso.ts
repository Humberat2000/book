import * as cheerio from 'cheerio';
import { fetchFromSite } from '../httpClient.ts';
import { sanitizeHtmlContent } from '../security.ts';
import { getSiteOrigin, type UserSessionVault } from '../sessionStore.ts';
import type {
  AccountLikeItem,
  AuthorProfileResponse,
  BookTag,
  SiteBrowseResponse,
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

export const CHROMASO_BOARDS = [
  { id: '18', label: '小说文字区' },
  { id: '50', label: '小说求助与交流' },
  { id: 'home', label: '全站最新动态' },
  { id: '3', label: '插画同人及漫画' },
  { id: '11', label: '游戏与截图' },
  { id: '13', label: 'CG音声等' },
  { id: '22', label: '灌水区' },
];

export const CHROMASO_SORT_OPTIONS = [
  { id: 'sort', label: '回复时间（优化）' },
  { id: 'last', label: '回复时间（传统）' },
  { id: 'new', label: '最新发布' },
];

let cachedAllTags: { data: BookTag[]; fetchedAt: number } | null = null;

interface ChromasoSearchSession {
  searchPath: string | null;
  totalCount?: number;
  tagLabel?: string;
  expiresAt: number;
}

const SEARCH_SESSION_TTL_MS = 15 * 60 * 1000;
const tagSearchSessionCache = new Map<string, ChromasoSearchSession>();
const textSearchSessionCache = new Map<string, ChromasoSearchSession>();

interface ThreadWordCountEntry {
  opWordCount: number;
  summarySnippet?: string;
  expiresAt: number;
}

const THREAD_WORDCOUNT_TTL_MS = 30 * 60 * 1000;
const MAX_WORDCOUNT_CACHE = 2000;
const threadWordCountCache = new Map<string, ThreadWordCountEntry>();

function setBoundedWordCountCache(key: string, val: ThreadWordCountEntry): void {
  if (threadWordCountCache.size >= MAX_WORDCOUNT_CACHE) {
    const oldestKey = threadWordCountCache.keys().next().value;
    if (oldestKey) threadWordCountCache.delete(oldestKey);
  }
  threadWordCountCache.set(key, val);
}

function setBoundedSessionCache(
  cache: Map<string, ChromasoSearchSession>,
  key: string,
  val: ChromasoSearchSession
): void {
  if (cache.size > 300) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, val);
}

async function followChromasoQuery(
  vault: UserSessionVault,
  queryPath: string
): Promise<{
  searchPath: string | null;
  firstPageHtml: string;
  challenge: boolean;
}> {
  const initRes = await fetchFromSite(vault, 'chromaso', queryPath);
  if (initRes.isChallenge) {
    return { searchPath: null, firstPageHtml: '', challenge: true };
  }

  let searchPath: string | null = null;
  try {
    const finalPathname = new URL(initRes.finalUrl).pathname;
    if (/^\/search\/\d+/.test(finalPathname)) {
      searchPath = finalPathname;
    }
  } catch {
    // ignore
  }

  const $init = cheerio.load(initRes.text);
  const primaryHref = $init('#primary-link').attr('href')?.trim();
  if (primaryHref && /^\/search\/\d+/.test(primaryHref)) {
    searchPath = primaryHref;
  }

  if (!searchPath) {
    return { searchPath: null, firstPageHtml: initRes.text, challenge: false };
  }

  let finalHtml = initRes.text;
  for (let attempt = 0; attempt < 4; attempt++) {
    await new Promise((r) => setTimeout(r, attempt === 0 ? 650 : 750));
    const nextRes = await fetchFromSite(vault, 'chromaso', searchPath);
    if (nextRes.isChallenge) {
      return { searchPath, firstPageHtml: '', challenge: true };
    }
    finalHtml = nextRes.text;
    if (
      finalHtml.includes('/thread/') ||
      finalHtml.includes('pagination') ||
      finalHtml.includes('沒有找到') ||
      finalHtml.includes('没有找到')
    ) {
      break;
    }
  }

  return { searchPath, firstPageHtml: finalHtml, challenge: false };
}

function isChromasoSearchPageValid(status: number, text: string): boolean {
  if (status !== 200) return false;
  return (
    text.includes('/thread/') ||
    text.includes('pagination') ||
    text.includes('沒有找到') ||
    text.includes('没有找到')
  );
}

async function fetchChromasoTagPage(
  vault: UserSessionVault,
  opts: {
    tagId?: string;
    tagName?: string;
    page: number;
    sortQuery: string;
  }
): Promise<{
  text: string;
  isChallenge: boolean;
  labelFromPage: string;
  totalCount?: number;
  emptyOverflowPage?: boolean;
}> {
  const { tagId, tagName, page, sortQuery } = opts;
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const cacheKey = `${origin}:${tagId || tagName || ''}`;
  const offset = (page - 1) * 30;
  const fallbackLabel = tagName ? `#${tagName}` : `标签 #${tagId}`;

  const cached = tagSearchSessionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const label = cached.tagLabel || fallbackLabel;
    if (cached.searchPath === null) {
      if (page > 1) {
        return {
          text: '',
          isChallenge: false,
          labelFromPage: label,
          totalCount: cached.totalCount,
          emptyOverflowPage: true,
        };
      }
      if (tagId) {
        const res = await fetchFromSite(
          vault,
          'chromaso',
          `/tag/${encodeURIComponent(tagId)}${sortQuery}`
        );
        return {
          text: res.text,
          isChallenge: res.isChallenge,
          labelFromPage: label,
          totalCount: cached.totalCount,
        };
      }
    } else {
      const targetPath = `${cached.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`;
      const res = await fetchFromSite(vault, 'chromaso', targetPath);
      if (res.isChallenge) {
        return { text: '', isChallenge: true, labelFromPage: label };
      }
      if (isChromasoSearchPageValid(res.status, res.text)) {
        return {
          text: res.text,
          isChallenge: false,
          labelFromPage: label,
          totalCount: cached.totalCount,
        };
      }
      // Search ID expired upstream; evict cache and re-resolve once
      tagSearchSessionCache.delete(cacheKey);
    }
  }

  if (tagId) {
    const tagRes = await fetchFromSite(
      vault,
      'chromaso',
      `/tag/${encodeURIComponent(tagId)}${page === 1 && sortQuery ? sortQuery : ''}`
    );
    if (tagRes.isChallenge) {
      return { text: '', isChallenge: true, labelFromPage: fallbackLabel };
    }

    const $ = cheerio.load(tagRes.text);
    const labelFromPage =
      $('title').text().replace(/^M系[镜鏡]像\s*-\s*/, '').trim() || fallbackLabel;

    // Chromaso caps /tag/:id at 100 items and renders a `全部主題（N）` query button when more exist
    const allQueryLink = $(
      'a[href*="/query?type=thread&query="], a[href*="/query?query="]'
    ).first();
    const queryHref = allQueryLink.attr('href')?.trim();

    if (queryHref) {
      const linkText = allQueryLink.text().trim();
      const countMatch = linkText.match(/[（(](\d+)[）)]/);
      const totalCount = countMatch ? parseInt(countMatch[1], 10) : undefined;

      const qOutcome = await followChromasoQuery(vault, queryHref);
      if (qOutcome.challenge) {
        return { text: '', isChallenge: true, labelFromPage };
      }
      if (qOutcome.searchPath) {
        setBoundedSessionCache(tagSearchSessionCache, cacheKey, {
          searchPath: qOutcome.searchPath,
          totalCount,
          tagLabel: labelFromPage,
          expiresAt: Date.now() + SEARCH_SESSION_TTL_MS,
        });

        if (page === 1 && !sortQuery && isChromasoSearchPageValid(200, qOutcome.firstPageHtml)) {
          return {
            text: qOutcome.firstPageHtml,
            isChallenge: false,
            labelFromPage,
            totalCount,
          };
        }

        const pagedPath = `${qOutcome.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`;
        const pagedRes = await fetchFromSite(vault, 'chromaso', pagedPath);
        return {
          text: pagedRes.text,
          isChallenge: pagedRes.isChallenge,
          labelFromPage,
          totalCount,
        };
      }
    }

    // Tag genuinely has <= 100 threads (single page)
    const parsedPage1 = parseThreadList(vault, tagRes.text, labelFromPage);
    setBoundedSessionCache(tagSearchSessionCache, cacheKey, {
      searchPath: null,
      totalCount: parsedPage1.items.length,
      tagLabel: labelFromPage,
      expiresAt: Date.now() + SEARCH_SESSION_TTL_MS,
    });

    if (page > 1) {
      return {
        text: '',
        isChallenge: false,
        labelFromPage,
        totalCount: parsedPage1.items.length,
        emptyOverflowPage: true,
      };
    }

    return {
      text: tagRes.text,
      isChallenge: false,
      labelFromPage,
      totalCount: parsedPage1.items.length,
    };
  }

  // Fallback when only tagName is provided and wasn't found in tag catalog
  if (tagName) {
    const queryPath = `/query?type=thread&query=${encodeURIComponent(`#${tagName}`)}`;
    const qOutcome = await followChromasoQuery(vault, queryPath);
    if (qOutcome.challenge) {
      return { text: '', isChallenge: true, labelFromPage: fallbackLabel };
    }
    if (qOutcome.searchPath) {
      setBoundedSessionCache(tagSearchSessionCache, cacheKey, {
        searchPath: qOutcome.searchPath,
        tagLabel: fallbackLabel,
        expiresAt: Date.now() + SEARCH_SESSION_TTL_MS,
      });
      if (page === 1 && !sortQuery && isChromasoSearchPageValid(200, qOutcome.firstPageHtml)) {
        return {
          text: qOutcome.firstPageHtml,
          isChallenge: false,
          labelFromPage: fallbackLabel,
        };
      }
      const pagedRes = await fetchFromSite(
        vault,
        'chromaso',
        `${qOutcome.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`
      );
      return {
        text: pagedRes.text,
        isChallenge: pagedRes.isChallenge,
        labelFromPage: fallbackLabel,
      };
    }
    return {
      text: qOutcome.firstPageHtml,
      isChallenge: false,
      labelFromPage: fallbackLabel,
    };
  }

  return { text: '', isChallenge: false, labelFromPage: fallbackLabel };
}

function rewriteChromasoProxyAssets(html: string): string {
  return html
    .replace(/(src|href)="(\/[^"]*)"/gi, (_m, attr, path) => {
      if (path.startsWith('/api/proxy/')) return `${attr}="${path}"`;
      return `${attr}="/api/proxy/chromaso${path}"`;
    })
    .replace(/(src|href)=([^\s"'>]+)/gi, (m, attr, path) => {
      if (path.startsWith('/static/') || path.startsWith('/avatars/')) {
        return `${attr}="/api/proxy/chromaso${path}"`;
      }
      return m;
    });
}

async function getAllChromasoTags(vault: UserSessionVault): Promise<BookTag[]> {
  if (cachedAllTags && Date.now() - cachedAllTags.fetchedAt < 15 * 60 * 1000) {
    return cachedAllTags.data;
  }
  try {
    const res = await fetchFromSite(vault, 'chromaso', '/tags');
    if (res.isChallenge || res.status !== 200) {
      return cachedAllTags?.data || [];
    }
    const $ = cheerio.load(res.text);
    const list: BookTag[] = [];
    const seen = new Set<string>();
    $('a[href^="/tag/"]').each((_i, el) => {
      const href = $(el).attr('href') || '';
      const id = href.match(/\/tag\/(\d+)/)?.[1];
      if (!id || seen.has(id)) return;
      seen.add(id);
      const countText = $(el).find('small').text().trim();
      const usageCount = countText ? parseInt(countText, 10) : 0;
      const name = $(el).clone().children().remove().end().text().replace(/^#/, '').trim();
      if (name) {
        list.push({
          id,
          name,
          usageCount: Number.isNaN(usageCount) ? 0 : usageCount,
        });
      }
    });
    if (list.length > 0) {
      cachedAllTags = { data: list, fetchedAt: Date.now() };
    }
    return list;
  } catch {
    return cachedAllTags?.data || [];
  }
}

export async function getChromasoTagsCatalog(
  vault: UserSessionVault,
  opts: { q?: string; sort?: string; page?: number; pageSize?: number }
): Promise<TagCatalogResponse> {
  const all = await getAllChromasoTags(vault);
  const qNorm = opts.q ? normalizeForTagMatch(opts.q) : '';
  const sort = opts.sort || 'count';
  const page = Math.max(1, opts.page || 1);
  const pageSize = Math.min(250, Math.max(20, opts.pageSize || 120));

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
  return {
    source: 'chromaso',
    tags: filtered.slice(start, start + pageSize),
    total,
    page,
    hasMore: start + pageSize < total,
    sort,
  };
}

function parseThreadList(
  vault: UserSessionVault,
  html: string,
  defaultCategory: string
): { items: UnifiedBook[]; hasMore: boolean; totalPages: number; pageTags: BookTag[] } {
  const $ = cheerio.load(html);
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const items: UnifiedBook[] = [];
  const seen = new Set<string>();
  const tagMap = new Map<string, BookTag>();

  $('a[href^="/thread/"]').each((_i, el) => {
    const href = $(el).attr('href') || '';
    const match = href.match(/^\/thread\/(\d+)/);
    if (!match) return;
    const threadId = match[1];
    if (seen.has(threadId)) return;

    const title = $(el).text().replace(/\s+/g, ' ').trim();
    if (!title) return;
    seen.add(threadId);

    const row = $(el).closest('tr, .list-group-item, .card, li');
    const tags: BookTag[] = [];
    row.find('a[href^="/tag/"]').each((_ti, tagEl) => {
      const tagHref = $(tagEl).attr('href') || '';
      const tagId = tagHref.match(/\/tag\/(\d+)/)?.[1];
      const name = $(tagEl).clone().children().remove().end().text().replace(/^#/, '').trim();
      if (name) {
        const tagObj: BookTag = { id: tagId, name };
        tags.push(tagObj);
        if (tagId && !tagMap.has(tagId)) {
          tagMap.set(tagId, tagObj);
        }
      }
    });

    const rowCells = row.find('td');
    let replyCount: number | undefined;
    let updatedAt = '';
    if (rowCells.length >= 2) {
      const replyText = rowCells.eq(rowCells.length - 2).text().trim();
      const parsedReply = parseInt(replyText, 10);
      if (!Number.isNaN(parsedReply)) replyCount = parsedReply;
      updatedAt = rowCells.last().text().replace(/\s+/g, ' ').trim();
    } else {
      updatedAt =
        row.find('time').first().text().trim() ||
        row.find('.text-muted').last().text().trim();
    }

    const authorLink = row.find('a[href^="/author/"], a[href^="/user/"]').first();
    const author = authorLink.text().trim() || '社区作者';
    const authorHref = authorLink.attr('href') || '';
    const authorId = authorHref.match(/\/(?:author|user)\/(\d+)/)?.[1];

    items.push({
      id: threadId,
      source: 'chromaso',
      sourceName: 'M系镜像',
      title: stripHtmlToText(title, '未命名主题'),
      author: stripHtmlToText(author, '社区作者'),
      authorId,
      category: defaultCategory,
      tags,
      summary:
        tags.length > 0
          ? `标签：${tags.slice(0, 6).map((t) => `#${t.name}`).join(' · ')}`
          : 'M系镜像社区连载与交流帖',
      replyCount,
      updatedAt: updatedAt || undefined,
      sourcePath: `/thread/${threadId}`,
      externalUrl: `${origin}/thread/${threadId}`,
    });
  });

  // Accurately detect pagination & total pages from Bootstrap pagination list
  let maxPage = 1;
  let activePage = 1;
  $('.pagination li').each((_i, li) => {
    const num = parseInt($(li).text().trim(), 10);
    if (!Number.isNaN(num)) {
      if (num > maxPage) maxPage = num;
      if ($(li).hasClass('active')) activePage = num;
    }
  });
  const hasExplicitNext =
    $('.pagination li.active').next('li:not(.disabled)').find('a').length > 0 ||
    $('a[rel="next"], .pagination a:contains("下一页"), .pagination a:contains("下一頁"), .pagination a:contains("»")').length > 0;

  return {
    items,
    hasMore: hasExplicitNext || activePage < maxPage,
    totalPages: maxPage,
    pageTags: Array.from(tagMap.values()),
  };
}

export async function getChromasoMeta(vault: UserSessionVault): Promise<SiteMetaResponse> {
  const allTags = await getAllChromasoTags(vault);
  const hotTags = [...allTags]
    .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0))
    .slice(0, 40);

  return {
    source: 'chromaso',
    categories: CHROMASO_BOARDS.map((b) => ({ id: b.id, name: b.label })),
    hotTags,
    totalTagCount: allTags.length,
    boards: CHROMASO_BOARDS,
    sortOptions: CHROMASO_SORT_OPTIONS,
  };
}

export interface ChromasoBrowseFilters {
  board?: string;
  page?: number;
  tagId?: string;
  tagName?: string;
  sort?: string;
  q?: string;
  minWords?: number;
}

async function measureThreadOpWordCount(
  vault: UserSessionVault,
  threadId: string
): Promise<ThreadWordCountEntry | null> {
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const cacheKey = `${origin}:${threadId}`;
  const cached = threadWordCountCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  try {
    const res = await fetchFromSite(
      vault,
      'chromaso',
      `/thread/${encodeURIComponent(threadId)}`,
      { timeoutMs: 8000 }
    );
    if (res.isChallenge || res.status !== 200) {
      return null;
    }

    const parsed = parsePostsFromThreadHtml(res.text);
    if (parsed.posts.length === 0) {
      const entry: ThreadWordCountEntry = {
        opWordCount: 0,
        expiresAt: Date.now() + THREAD_WORDCOUNT_TTL_MS,
      };
      setBoundedWordCountCache(cacheKey, entry);
      return entry;
    }

    const opPost = parsed.posts[0];
    const opAuthorId = opPost.authorId;
    const opAuthor = opPost.author;

    let opWordCount = 0;
    const snippetParts: string[] = [];
    for (const post of parsed.posts) {
      const sameAuthor =
        opAuthorId && post.authorId
          ? post.authorId === opAuthorId
          : post.author === opAuthor;
      if (!sameAuthor) continue;
      const joined = post.paragraphs.join('');
      opWordCount += joined.replace(/\s+/g, '').length;
      if (snippetParts.join('').length < 180 && post.paragraphs.length > 0) {
        const chunk = post.paragraphs.slice(0, 2).join(' ').trim();
        if (chunk) snippetParts.push(chunk);
      }
    }

    const summarySnippet = snippetParts.join(' ').slice(0, 140) || undefined;
    const entry: ThreadWordCountEntry = {
      opWordCount,
      summarySnippet,
      expiresAt: Date.now() + THREAD_WORDCOUNT_TTL_MS,
    };
    setBoundedWordCountCache(cacheKey, entry);
    return entry;
  } catch {
    return null;
  }
}

async function enrichAndFilterChromasoWordCounts(
  vault: UserSessionVault,
  items: UnifiedBook[],
  minWords: number
): Promise<{ items: UnifiedBook[]; filteredOutCount: number }> {
  if (items.length === 0) {
    return { items: [], filteredOutCount: 0 };
  }

  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const measuredMap = new Map<string, ThreadWordCountEntry>();
  const toFetch: UnifiedBook[] = [];

  for (const item of items) {
    const cached = threadWordCountCache.get(`${origin}:${item.id}`);
    if (cached && cached.expiresAt > Date.now()) {
      measuredMap.set(item.id, cached);
    } else if (minWords > 0) {
      toFetch.push(item);
    }
  }

  if (toFetch.length > 0) {
    const BATCH_SIZE = 10;
    for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
      const batch = toFetch.slice(i, i + BATCH_SIZE);
      const settled = await Promise.all(
        batch.map(async (book) => ({
          id: book.id,
          measured: await measureThreadOpWordCount(vault, book.id),
        }))
      );
      for (const entry of settled) {
        if (entry.measured) {
          measuredMap.set(entry.id, entry.measured);
        }
      }
    }
  }

  const kept: UnifiedBook[] = [];
  let filteredOutCount = 0;
  for (const item of items) {
    const measured = measuredMap.get(item.id);
    if (measured) {
      if (minWords > 0 && measured.opWordCount < minWords) {
        filteredOutCount += 1;
        continue;
      }
      const enrichedSummary =
        measured.summarySnippet && item.summary === 'M系镜像社区连载与交流帖'
          ? measured.summarySnippet
          : item.summary;
      kept.push({
        ...item,
        wordCount: measured.opWordCount,
        summary: enrichedSummary,
      });
    } else {
      kept.push(item);
    }
  }

  return { items: kept, filteredOutCount };
}

export async function browseChromaso(
  vault: UserSessionVault,
  filters: ChromasoBrowseFilters = {}
): Promise<SiteBrowseResponse> {
  const board = filters.board || '18';
  const page = Math.max(1, filters.page || 1);
  const boardObj = CHROMASO_BOARDS.find((b) => b.id === board) || CHROMASO_BOARDS[0];
  const effectiveMinWords =
    typeof filters.minWords === 'number'
      ? Math.max(0, filters.minWords)
      : board === '18' || Boolean(filters.tagId || filters.tagName)
        ? 1000
        : 0;

  try {
    if (filters.q) {
      const searchRes = await searchChromaso(vault, filters.q, page);
      const filtered = await enrichAndFilterChromasoWordCounts(
        vault,
        searchRes.items,
        effectiveMinWords
      );
      return {
        source: 'chromaso',
        sourceName: 'M系镜像',
        boardLabel: `搜索：${filters.q}`,
        items: filtered.items,
        page,
        hasMore: Boolean(searchRes.hasMore),
        filteredOutCount: filtered.filteredOutCount,
        appliedMinWords: effectiveMinWords,
        boards: CHROMASO_BOARDS,
        challengeRequired: searchRes.challengeRequired,
        error: searchRes.error,
      };
    }

    let resolvedTagId = filters.tagId;
    const resolvedTagName = filters.tagName?.trim() || undefined;
    if (!resolvedTagId && resolvedTagName) {
      const allTags = await getAllChromasoTags(vault);
      const norm = normalizeForTagMatch(resolvedTagName);
      const found = allTags.find((t) => normalizeForTagMatch(t.name) === norm);
      if (found?.id) resolvedTagId = found.id;
    }

    const offset = (page - 1) * 30;
    const sortQuery = filters.sort ? `?sort=${encodeURIComponent(filters.sort)}` : '';

    if (resolvedTagId || resolvedTagName) {
      const tagOutcome = await fetchChromasoTagPage(vault, {
        tagId: resolvedTagId,
        tagName: resolvedTagName,
        page,
        sortQuery,
      });

      if (tagOutcome.isChallenge) {
        return {
          source: 'chromaso',
          sourceName: 'M系镜像',
          boardLabel: tagOutcome.labelFromPage,
          items: [],
          page,
          hasMore: false,
          boards: CHROMASO_BOARDS,
          challengeRequired: true,
          challengeMessage: 'M系镜像当前需要人机校验，请在「书源与账号」中配置 Cookie。',
        };
      }

      if (tagOutcome.emptyOverflowPage) {
        return {
          source: 'chromaso',
          sourceName: 'M系镜像',
          boardLabel: tagOutcome.labelFromPage,
          items: [],
          page,
          total: tagOutcome.totalCount,
          totalPages: 1,
          hasMore: false,
          filteredOutCount: 0,
          appliedMinWords: effectiveMinWords,
          boards: CHROMASO_BOARDS,
        };
      }

      const { items: rawItems, hasMore, totalPages } = parseThreadList(
        vault,
        tagOutcome.text,
        tagOutcome.labelFromPage
      );
      const filtered = await enrichAndFilterChromasoWordCounts(
        vault,
        rawItems,
        effectiveMinWords
      );
      const total =
        typeof tagOutcome.totalCount === 'number'
          ? tagOutcome.totalCount
          : totalPages > 1
            ? totalPages * 30
            : rawItems.length;
      const totalIsEstimate = typeof tagOutcome.totalCount !== 'number' && totalPages > 1;

      return {
        source: 'chromaso',
        sourceName: 'M系镜像',
        boardLabel: tagOutcome.labelFromPage,
        items: filtered.items,
        page,
        total,
        totalIsEstimate,
        totalPages,
        hasMore,
        filteredOutCount: filtered.filteredOutCount,
        appliedMinWords: effectiveMinWords,
        boards: CHROMASO_BOARDS,
      };
    }

    const path =
      board === 'home'
        ? offset > 0
          ? `/+${offset}`
          : '/'
        : `/forum/${encodeURIComponent(board)}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`;

    const res = await fetchFromSite(vault, 'chromaso', path);
    if (res.isChallenge) {
      return {
        source: 'chromaso',
        sourceName: 'M系镜像',
        boardLabel: boardObj.label,
        items: [],
        page,
        hasMore: false,
        boards: CHROMASO_BOARDS,
        challengeRequired: true,
        challengeMessage: 'M系镜像当前需要人机校验，请在「书源与账号」中配置 Cookie。',
      };
    }

    const { items: rawItems, hasMore, totalPages } = parseThreadList(vault, res.text, boardObj.label);
    const filtered = await enrichAndFilterChromasoWordCounts(
      vault,
      rawItems,
      effectiveMinWords
    );
    const totalIsEstimate = totalPages > 1;
    const total =
      totalPages > 1
        ? page >= totalPages
          ? (totalPages - 1) * 30 + rawItems.length
          : totalPages * 30
        : rawItems.length;

    return {
      source: 'chromaso',
      sourceName: 'M系镜像',
      boardLabel: boardObj.label,
      items: filtered.items,
      page,
      total,
      totalIsEstimate,
      totalPages,
      hasMore,
      filteredOutCount: filtered.filteredOutCount,
      appliedMinWords: effectiveMinWords,
      boards: CHROMASO_BOARDS,
    };
  } catch (err) {
    return {
      source: 'chromaso',
      sourceName: 'M系镜像',
      boardLabel: boardObj.label,
      items: [],
      page,
      hasMore: false,
      boards: CHROMASO_BOARDS,
      error: err instanceof Error ? err.message : '加载 M系镜像 失败',
    };
  }
}

export async function searchChromaso(
  vault: UserSessionVault,
  query: string,
  page = 1
): Promise<SiteSearchResult> {
  try {
    const allTags = await getAllChromasoTags(vault);
    const normQuery = normalizeForTagMatch(query);
    const origin = getSiteOrigin(vault.chromaso.baseUrl);
    const offset = (page - 1) * 30;
    const matchedTags = allTags
      .filter((t) => normalizeForTagMatch(t.name) === normQuery)
      .concat(
        allTags
          .filter((t) => normalizeForTagMatch(t.name) !== normQuery && normalizeForTagMatch(t.name).includes(normQuery))
          .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0))
      )
      .slice(0, 2);

    const textSearchTask = (async (): Promise<{
      items: UnifiedBook[];
      challenge: boolean;
      hasMore: boolean;
      totalCount: number;
      totalIsEstimate: boolean;
    }> => {
      const cacheKey = `${origin}:q:${normQuery}`;
      const cached = textSearchSessionCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now() && cached.searchPath) {
        const res = await fetchFromSite(
          vault,
          'chromaso',
          `${cached.searchPath}${offset > 0 ? `/+${offset}` : ''}`
        );
        if (res.isChallenge) {
          return { items: [], challenge: true, hasMore: false, totalCount: 0, totalIsEstimate: false };
        }
        if (isChromasoSearchPageValid(res.status, res.text)) {
          const parsed = parseThreadList(vault, res.text, '搜索结果');
          const totalCount = parsed.hasMore
            ? Math.max(parsed.totalPages * 30, page * 30 + 1)
            : (page - 1) * 30 + parsed.items.length;
          return {
            items: parsed.items,
            challenge: false,
            hasMore: parsed.hasMore,
            totalCount,
            totalIsEstimate: parsed.hasMore,
          };
        }
        textSearchSessionCache.delete(cacheKey);
      }

      const qOutcome = await followChromasoQuery(
        vault,
        `/query?query=${encodeURIComponent(query)}&type=thread`
      );
      if (qOutcome.challenge) {
        return { items: [], challenge: true, hasMore: false, totalCount: 0, totalIsEstimate: false };
      }

      let html = qOutcome.firstPageHtml;
      if (qOutcome.searchPath) {
        setBoundedSessionCache(textSearchSessionCache, cacheKey, {
          searchPath: qOutcome.searchPath,
          expiresAt: Date.now() + SEARCH_SESSION_TTL_MS,
        });
        if (page > 1) {
          const pagedRes = await fetchFromSite(
            vault,
            'chromaso',
            `${qOutcome.searchPath}/+${offset}`
          );
          if (pagedRes.isChallenge) {
            return { items: [], challenge: true, hasMore: false, totalCount: 0, totalIsEstimate: false };
          }
          html = pagedRes.text;
        }
      } else if (page > 1) {
        return { items: [], challenge: false, hasMore: false, totalCount: 0, totalIsEstimate: false };
      }

      const parsed = parseThreadList(vault, html, '搜索结果');
      const totalCount = parsed.hasMore
        ? Math.max(parsed.totalPages * 30, page * 30 + 1)
        : (page - 1) * 30 + parsed.items.length;
      return {
        items: parsed.items,
        challenge: false,
        hasMore: parsed.hasMore,
        totalCount,
        totalIsEstimate: parsed.hasMore,
      };
    })();

    const tagSearchTasks = matchedTags.map(async (tag) => {
      if (!tag.id) {
        return {
          items: [] as UnifiedBook[],
          challenge: false,
          hasMore: false,
          totalCount: 0,
          totalIsEstimate: false,
        };
      }
      const outcome = await fetchChromasoTagPage(vault, {
        tagId: tag.id,
        tagName: tag.name,
        page,
        sortQuery: '',
      }).catch(() => null);
      if (!outcome || outcome.isChallenge || outcome.emptyOverflowPage || !outcome.text) {
        return {
          items: [] as UnifiedBook[],
          challenge: Boolean(outcome?.isChallenge),
          hasMore: false,
          totalCount: outcome?.totalCount || 0,
          totalIsEstimate: false,
        };
      }
      const parsed = parseThreadList(vault, outcome.text, `#${tag.name}`);
      const estTotal =
        typeof outcome.totalCount === 'number'
          ? outcome.totalCount
          : parsed.hasMore
            ? Math.max(parsed.totalPages * 30, page * 30 + 1)
            : (page - 1) * 30 + parsed.items.length;
      return {
        items: parsed.items,
        challenge: false,
        hasMore: parsed.hasMore,
        totalCount: estTotal,
        totalIsEstimate: typeof outcome.totalCount !== 'number' && parsed.hasMore,
      };
    });

    const settled = await Promise.all([textSearchTask, ...tagSearchTasks]);
    if (settled.every((s) => s.challenge)) {
      return { source: 'chromaso', sourceName: 'M系镜像', items: [], challengeRequired: true };
    }

    const merged = new Map<string, UnifiedBook>();
    let anyHasMore = false;
    let maxEstimatedTotal = 0;
    let totalIsEstimate = false;
    for (const s of settled) {
      if (s.hasMore) anyHasMore = true;
      if (s.totalIsEstimate) totalIsEstimate = true;
      if (s.totalCount > maxEstimatedTotal) {
        maxEstimatedTotal = s.totalCount;
      }
      for (const item of s.items) {
        if (!merged.has(item.id)) {
          merged.set(item.id, item);
        }
      }
    }

    const items = Array.from(merged.values());
    return {
      source: 'chromaso',
      sourceName: 'M系镜像',
      items,
      total: Math.max(items.length, maxEstimatedTotal),
      totalIsEstimate: anyHasMore || totalIsEstimate,
      hasMore: anyHasMore,
    };
  } catch (err) {
    return {
      source: 'chromaso',
      sourceName: 'M系镜像',
      items: [],
      error: err instanceof Error ? err.message : 'M系镜像 搜索失败',
    };
  }
}

export async function getChromasoAuthorProfile(
  vault: UserSessionVault,
  authorId: string
): Promise<AuthorProfileResponse> {
  const res = await fetchFromSite(vault, 'chromaso', `/author/${encodeURIComponent(authorId)}`);
  if (
    res.status === 401 ||
    res.text.includes('登入後') ||
    res.text.includes('登入后') ||
    res.text.includes('你未登入')
  ) {
    return {
      source: 'chromaso',
      id: authorId,
      name: `作者 #${authorId}`,
      works: [],
      requiresLogin: true,
      message: 'M系镜像要求登录账号后才能查看作者个人主页及全部作品列表。您可以直接在「书源与账号」中登录，或跨三站搜索该作者名称。',
    };
  }

  const $ = cheerio.load(res.text);
  const name = $('h1').first().text().trim() || `作者 #${authorId}`;
  const { items } = parseThreadList(vault, res.text, '作者主题');

  return {
    source: 'chromaso',
    id: authorId,
    name,
    works: items,
  };
}

function isChromasoValidAuthedHtml(status: number, html: string): boolean {
  if (status !== 200 || !html) return false;
  if (
    html.includes('你未登入') ||
    html.includes('你尚未登入') ||
    html.includes('此頁面需登入後纔可查看') ||
    html.includes('此页面需登录后才可查看') ||
    html.includes('出错啦') ||
    html.includes('出錯啦')
  ) {
    return false;
  }
  return true;
}

function collectCollectionPathsFromHtml(
  html: string,
  targetMap: Map<string, string>
): void {
  if (!html) return;
  const $ = cheerio.load(html);
  $('a[href^="/collection/"]').each((_i, el) => {
    const href = ($(el).attr('href') || '').trim();
    const match = href.match(/^(\/collection\/\d+)/);
    if (!match) return;
    const path = match[1];
    const label = stripHtmlToText($(el).text(), '').replace(/\s+/g, ' ').trim();
    if (!targetMap.has(path) || (!targetMap.get(path) && label)) {
      targetMap.set(path, label);
    }
  });
}

function pushUniqueBooks(
  target: UnifiedBook[],
  incoming: UnifiedBook[],
  categoryLabel?: string
): void {
  for (const item of incoming) {
    const normalizedCategory = categoryLabel || item.category || 'M系镜像收藏';
    if (!target.some((b) => b.id === item.id)) {
      target.push({ ...item, category: normalizedCategory });
    }
  }
}

export async function getChromasoAccountData(vault: UserSessionVault): Promise<{
  loggedIn: boolean;
  collections: UnifiedBook[];
  likes: AccountLikeItem[];
  note?: string;
}> {
  const hasCookies = Object.keys(vault.chromaso.cookies).length > 0;
  if (!hasCookies && !vault.chromaso.loggedInUser) {
    return {
      loggedIn: false,
      collections: [],
      likes: [],
      note: '登录 M系镜像 账号后可同步个人收藏夹与喜欢记录',
    };
  }

  const homeRes = await fetchFromSite(vault, 'chromaso', '/').catch(() => null);
  if (
    !homeRes ||
    homeRes.isChallenge ||
    homeRes.status >= 400 ||
    homeRes.text.includes('你未登入') ||
    homeRes.text.includes('新访客')
  ) {
    if (homeRes?.text?.includes('你未登入') || homeRes?.text?.includes('新访客')) {
      vault.chromaso.loggedInUser = null;
    }
    return {
      loggedIn: false,
      collections: [],
      likes: [],
      note: '登录 M系镜像 账号后可同步个人收藏夹与喜欢记录',
    };
  }

  const $home = cheerio.load(homeRes.text);
  const headerText = $home('.card-header').first().text().trim();
  const userMatch = headerText.match(/^([^，,\n]+)[，,]/);
  if (userMatch?.[1] && !userMatch[1].includes('新访客')) {
    vault.chromaso.loggedInUser = userMatch[1].trim();
  }

  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const collections: UnifiedBook[] = [];
  const likes: AccountLikeItem[] = [];
  const collectionPaths = new Map<string, string>();

  // 1. Inspect ONLY personal/menu/modal containers on homepage (NEVER scan homepage leaderboard /author/:id tables!)
  const personalSelectors = ['#collections', '#favorites', '#menu', 'nav', 'header', '.navbar'];
  for (const sel of personalSelectors) {
    const containerHtml = $home(sel).html();
    if (!containerHtml) continue;
    collectCollectionPathsFromHtml(containerHtml, collectionPaths);
    if (sel === '#collections' || sel === '#favorites') {
      const parsed = parseThreadList(
        vault,
        containerHtml,
        sel === '#collections' ? 'M系镜像收藏' : 'M系镜像喜欢'
      );
      if (sel === '#collections') {
        pushUniqueBooks(collections, parsed.items, 'M系镜像收藏');
      } else {
        for (const item of parsed.items) {
          if (!collections.some((c) => c.id === item.id)) {
            collections.push({ ...item, category: 'M系镜像收藏' });
          }
        }
      }
    }
  }

  // 2. Query authenticated personal endpoints in parallel: /api/collections, /author/me, /collection/0, /collection/1
  const [apiColRes, authorMeRes, col0Res, col1Res] = await Promise.all([
    fetchFromSite(vault, 'chromaso', '/api/collections').catch(() => null),
    fetchFromSite(vault, 'chromaso', '/author/me').catch(() => null),
    fetchFromSite(vault, 'chromaso', '/collection/0').catch(() => null),
    fetchFromSite(vault, 'chromaso', '/collection/1').catch(() => null),
  ]);

  // 2a. Parse /api/collections (may return JSON list of collections/threads or HTML snippet)
  if (apiColRes && apiColRes.status === 200 && !apiColRes.text.includes('你尚未登入')) {
    const trimmed = apiColRes.text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const json = JSON.parse(trimmed);
        const list = Array.isArray(json)
          ? json
          : Array.isArray(json?.collections)
            ? json.collections
            : Array.isArray(json?.data)
              ? json.data
              : Array.isArray(json?.items)
                ? json.items
                : [];
        for (const entry of list) {
          if (!entry || typeof entry !== 'object') continue;
          const rawId = entry.id ?? entry.cid ?? entry.collection_id;
          const colName = stripHtmlToText(
            String(entry.name || entry.title || entry.label || ''),
            ''
          );
          const colLabel = colName ? `收藏夹 · ${colName}` : 'M系镜像收藏';
          if (rawId !== undefined && rawId !== null && /^\d+$/.test(String(rawId))) {
            collectionPaths.set(`/collection/${rawId}`, colName);
          }
          const inlineThreads = entry.threads || entry.items || entry.books;
          if (Array.isArray(inlineThreads)) {
            for (const t of inlineThreads) {
              if (!t || typeof t !== 'object') continue;
              const tid = String(t.id ?? t.tid ?? t.thread_id ?? '');
              if (!/^\d+$/.test(tid)) continue;
              pushUniqueBooks(collections, [
                {
                  id: tid,
                  source: 'chromaso',
                  sourceName: 'M系镜像',
                  title: stripHtmlToText(String(t.title || t.subject || '未命名主题'), '未命名主题'),
                  author: stripHtmlToText(String(t.author || t.username || '社区作者'), '社区作者'),
                  authorId: t.author_id ? String(t.author_id) : undefined,
                  category: colLabel,
                  tags: [],
                  summary: colLabel,
                  sourcePath: `/thread/${tid}`,
                  externalUrl: `${origin}/thread/${tid}`,
                },
              ]);
            }
          }
        }
        // Also pick up any thread or collection HTML embedded in JSON fields
        const colMatches = trimmed.match(/\/collection\/(\d+)/g) || [];
        for (const m of colMatches) {
          if (!collectionPaths.has(m)) collectionPaths.set(m, '');
        }
      } catch {
        // ignore malformed json
      }
    } else if (isChromasoValidAuthedHtml(apiColRes.status, apiColRes.text)) {
      collectCollectionPathsFromHtml(apiColRes.text, collectionPaths);
      const parsed = parseThreadList(vault, apiColRes.text, 'M系镜像收藏');
      pushUniqueBooks(collections, parsed.items, 'M系镜像收藏');
    }
  }

  // 2b. Parse /author/me strictly for collections & dedicated favorite/like panels/tabs (never own authored posts)
  if (authorMeRes && isChromasoValidAuthedHtml(authorMeRes.status, authorMeRes.text)) {
    const $me = cheerio.load(authorMeRes.text);
    collectCollectionPathsFromHtml(authorMeRes.text, collectionPaths);

    // Check dedicated cards/sections whose heading explicitly mentions 收藏 / 喜欢 / 赞过
    $me('.card, section').each((_i, sec) => {
      const heading = $me(sec).find('.card-header, h2, h3, h4').first().text().trim();
      if (!heading) return;
      const bodyHtml = $me(sec).html() || '';
      if (/收藏|Collections|Favorites/i.test(heading) && !/發表|发表|主題|主题|回復|回复/i.test(heading)) {
        const parsed = parseThreadList(vault, bodyHtml, `M系镜像收藏`);
        pushUniqueBooks(collections, parsed.items, 'M系镜像收藏');
      } else if (/喜歡|喜欢|點贊|点赞|贊過|赞过|Upvoted/i.test(heading)) {
        const parsed = parseThreadList(vault, bodyHtml, 'M系镜像喜欢');
        for (const item of parsed.items) {
          if (!likes.some((l) => l.id === item.id)) {
            likes.push({
              id: item.id,
              kind: 'thread',
              source: 'chromaso',
              sourceName: 'M系镜像',
              title: item.title,
              author: item.author,
              authorId: item.authorId,
              excerpt: item.summary,
              createdAt: item.updatedAt,
              book: item,
            });
          }
        }
      }
    });

    // Follow explicit favorite/collection/like tab links on /author/me if present
    const extraTabLinks: Array<{ href: string; isLike: boolean; label: string }> = [];
    $me('a[href]').each((_i, el) => {
      const href = ($me(el).attr('href') || '').trim();
      const text = $me(el).text().replace(/\s+/g, ' ').trim();
      if (!href.startsWith('/')) return;
      if (/^\/collection\/\d+/.test(href)) return;
      if (
        (/\b(?:fav|collect|like|upvote|bookmark)/i.test(href) ||
          /收藏|喜歡|喜欢|贊過|赞过/.test(text)) &&
        (/^\/author\//i.test(href) || /[?&](?:tab|view|type)=/i.test(href))
      ) {
        extraTabLinks.push({
          href,
          isLike: /喜歡|喜欢|贊過|赞过|like|upvote/i.test(text + href),
          label: text,
        });
      }
    });

    for (const tab of extraTabLinks.slice(0, 4)) {
      const tabRes = await fetchFromSite(vault, 'chromaso', tab.href).catch(() => null);
      if (!tabRes || !isChromasoValidAuthedHtml(tabRes.status, tabRes.text)) continue;
      collectCollectionPathsFromHtml(tabRes.text, collectionPaths);
      const parsed = parseThreadList(
        vault,
        tabRes.text,
        tab.isLike ? 'M系镜像喜欢' : 'M系镜像收藏'
      );
      if (tab.isLike) {
        for (const item of parsed.items) {
          if (!likes.some((l) => l.id === item.id)) {
            likes.push({
              id: item.id,
              kind: 'thread',
              source: 'chromaso',
              sourceName: 'M系镜像',
              title: item.title,
              author: item.author,
              authorId: item.authorId,
              excerpt: item.summary,
              createdAt: item.updatedAt,
              book: item,
            });
          }
        }
      } else {
        pushUniqueBooks(collections, parsed.items, 'M系镜像收藏');
      }
    }
  }

  // 2c. Process /collection/0, /collection/1 and every discovered /collection/:id (up to 12 collections, up to 3 pages each)
  const fetchedColPages = new Map<string, string>();
  if (col0Res && isChromasoValidAuthedHtml(col0Res.status, col0Res.text)) {
    fetchedColPages.set('/collection/0', col0Res.text);
    collectCollectionPathsFromHtml(col0Res.text, collectionPaths);
    if (!collectionPaths.has('/collection/0')) collectionPaths.set('/collection/0', '');
  }
  if (col1Res && isChromasoValidAuthedHtml(col1Res.status, col1Res.text)) {
    fetchedColPages.set('/collection/1', col1Res.text);
    collectCollectionPathsFromHtml(col1Res.text, collectionPaths);
    if (!collectionPaths.has('/collection/1')) collectionPaths.set('/collection/1', '');
  }

  const colEntries = Array.from(collectionPaths.entries()).slice(0, 12);
  for (const [colPath, hintName] of colEntries) {
    const firstHtml =
      fetchedColPages.get(colPath) ||
      (await fetchFromSite(vault, 'chromaso', colPath)
        .then((r) => (isChromasoValidAuthedHtml(r.status, r.text) ? r.text : ''))
        .catch(() => ''));
    if (!firstHtml) continue;

    const $col = cheerio.load(firstHtml);
    const pageTitle = stripHtmlToText(
      $col('h1').first().text().trim() ||
        $col('title').text().replace(/^M系[镜鏡]像\s*-\s*/, '').trim(),
      ''
    );
    const colName = hintName || pageTitle;
    const categoryLabel =
      colName && !/^M系[镜鏡]像$/.test(colName)
        ? `收藏夹 · ${colName}`
        : 'M系镜像收藏';

    const firstParsed = parseThreadList(vault, firstHtml, categoryLabel);
    pushUniqueBooks(collections, firstParsed.items, categoryLabel);

    // Fetch up to 2 more pages if collection spans multiple pages
    let nextHasMore = firstParsed.hasMore;
    for (let page = 2; page <= 3 && nextHasMore; page++) {
      const offset = (page - 1) * 30;
      const nextRes = await fetchFromSite(vault, 'chromaso', `${colPath}/+${offset}`).catch(() => null);
      if (!nextRes || !isChromasoValidAuthedHtml(nextRes.status, nextRes.text)) break;
      const nextParsed = parseThreadList(vault, nextRes.text, categoryLabel);
      pushUniqueBooks(collections, nextParsed.items, categoryLabel);
      nextHasMore = nextParsed.hasMore && nextParsed.items.length > 0;
    }
  }

  return {
    loggedIn: true,
    collections,
    likes,
    note:
      collections.length === 0 && likes.length === 0
        ? `已在 M系镜像 保持登录态${vault.chromaso.loggedInUser ? `（${vault.chromaso.loggedInUser}）` : ''}，当前云端收藏夹暂无条目；可使用本地书架收藏作品`
        : undefined,
  };
}

function parsePostsFromThreadHtml(html: string): {
  title: string;
  tags: BookTag[];
  posts: Array<{
    id: string;
    author: string;
    authorId?: string;
    avatarUrl?: string;
    createdAt: string;
    bodyHtml: string;
    paragraphs: string[];
    votes: number;
  }>;
  totalPages: number;
} {
  const $ = cheerio.load(html);
  const title = $('#thread-title').text().trim() || $('h1').first().text().trim() || 'M系镜像主题帖';
  const tags: BookTag[] = [];
  $('#tag-container a[href^="/tag/"]').each((_i, el) => {
    const href = $(el).attr('href') || '';
    const id = href.match(/\/tag\/(\d+)/)?.[1];
    const name = $(el).clone().children().remove().end().text().replace(/^#/, '').trim();
    if (name) tags.push({ id, name });
  });

  const posts: Array<{
    id: string;
    author: string;
    authorId?: string;
    avatarUrl?: string;
    createdAt: string;
    bodyHtml: string;
    paragraphs: string[];
    votes: number;
  }> = [];

  $('.mm-post').each((_idx, el) => {
    const postEl = $(el);
    const id = postEl.attr('id') || String(_idx + 1);
    const authorAnchor = postEl.find('.card-header a[href^="/author/"], .card-header a[href^="/user/"]').first();
    const author = authorAnchor.text().trim() || '匿名书友';
    const authorId = (authorAnchor.attr('href') || '').match(/\/(?:author|user)\/(\d+)/)?.[1];
    const rawAvatar = postEl.find('img.mm-img-ava').attr('src');
    const avatarUrl = rawAvatar
      ? rawAvatar.startsWith('/')
        ? `/api/proxy/chromaso${rawAvatar}`
        : rawAvatar
      : undefined;

    const createdAt =
      postEl.find('.post-date-wrap .fst-italic').first().text().trim() ||
      postEl.find('.post-date-wrap time').last().text().trim() ||
      '';

    const bodyEl = postEl.find('.card-body').first().clone();
    bodyEl.find('script, style').remove();
    const rawBodyHtml = bodyEl.html() || '';
    const paragraphs = extractCleanParagraphs(rawBodyHtml);

    const safeHtml = sanitizeHtmlContent(rewriteChromasoProxyAssets(rawBodyHtml));
    const voteText = postEl.find('.mm-vote-bar').text().match(/\d+/);
    const votes = voteText ? parseInt(voteText[0], 10) : 0;

    posts.push({
      id,
      author,
      authorId,
      avatarUrl,
      createdAt,
      bodyHtml: safeHtml,
      paragraphs,
      votes,
    });
  });

  let totalPages = 1;
  $('.pagination a').each((_i, el) => {
    const num = parseInt($(el).text().trim(), 10);
    if (!Number.isNaN(num) && num > totalPages) {
      totalPages = num;
    }
  });

  return { title, tags, posts, totalPages };
}

export async function getChromasoThreadDetail(
  vault: UserSessionVault,
  threadId: string,
  page = 1
): Promise<UnifiedBookDetail> {
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const offset = (page - 1) * 20;
  const path =
    offset > 0
      ? `/thread/${encodeURIComponent(threadId)}/+${offset}`
      : `/thread/${encodeURIComponent(threadId)}`;

  const [res, page1Res] = await Promise.all([
    fetchFromSite(vault, 'chromaso', path),
    page > 1
      ? fetchFromSite(vault, 'chromaso', `/thread/${encodeURIComponent(threadId)}`)
      : Promise.resolve(null),
  ]);

  if (res.isChallenge) {
    throw new Error('M系镜像需要人机验证，请导入 Cookie 后重试');
  }

  const parsed = parsePostsFromThreadHtml(res.text);
  const page1Parsed = page1Res ? parsePostsFromThreadHtml(page1Res.text) : parsed;
  const opPost = page1Parsed.posts[0];
  const opAuthor = opPost?.author || '社区作者';
  const opAuthorId = opPost?.authorId;
  const summaryText = opPost
    ? opPost.paragraphs.slice(0, 3).join(' ')
    : 'M系镜像社区小说连载主题';

  const book: UnifiedBook = {
    id: threadId,
    source: 'chromaso',
    sourceName: 'M系镜像',
    title: stripHtmlToText(parsed.title, 'M系镜像主题帖'),
    author: stripHtmlToText(opAuthor, '社区作者'),
    authorId: opAuthorId,
    category: 'M系镜像',
    tags: parsed.tags,
    summary: summaryText.slice(0, 260),
    chapterCount: parsed.totalPages,
    updatedAt: opPost?.createdAt,
    sourcePath: `/thread/${threadId}`,
    externalUrl: `${origin}/thread/${threadId}`,
  };

  const chapters: UnifiedChapterSummary[] = [];
  for (let p = 1; p <= parsed.totalPages; p++) {
    const pOff = (p - 1) * 20;
    chapters.push({
      id: `page-${p}`,
      index: p,
      title:
        p === 1
          ? `第 1 页 · 楼主首章与作者更新`
          : `第 ${p} 页 · 后续章节（自动过滤非作者评论）`,
      author: opAuthor,
      sourcePath: pOff > 0 ? `/thread/${threadId}/+${pOff}` : `/thread/${threadId}`,
    });
  }

  const nonOpPosts = parsed.posts.filter((post) =>
    opAuthorId && post.authorId ? post.authorId !== opAuthorId : post.author !== opAuthor
  );

  const comments: UnifiedComment[] = nonOpPosts.map((post, idx) => ({
    id: post.id,
    author: post.author,
    authorId: post.authorId,
    avatarUrl: post.avatarUrl,
    createdAt: post.createdAt,
    floor: idx + 1,
    contentHtml: post.bodyHtml,
    votes: post.votes,
    isOp: false,
  }));

  return {
    book,
    chapters,
    comments,
    commentsTotal: comments.length,
    totalPages: parsed.totalPages,
    currentPage: page,
    authorOnlySupported: true,
    canComment: true,
  };
}

export async function getChromasoChapter(
  vault: UserSessionVault,
  threadId: string,
  chapterId: string,
  authorOnly = true,
  direction: 'next' | 'prev' = 'next'
): Promise<UnifiedChapterContent> {
  const pageMatch = chapterId.match(/^page-(\d+)$/);
  const pageNum = pageMatch ? Math.max(1, parseInt(pageMatch[1], 10)) : 1;
  const buildPath = (p: number) =>
    p > 1 ? `/thread/${encodeURIComponent(threadId)}/+${(p - 1) * 20}` : `/thread/${encodeURIComponent(threadId)}`;
  const path = buildPath(pageNum);

  // Always anchor OP author from page 1 (+0) so page 2+ never mistakes a commenter for the author!
  const [res, page1Res] = await Promise.all([
    fetchFromSite(vault, 'chromaso', path),
    pageNum > 1
      ? fetchFromSite(vault, 'chromaso', `/thread/${encodeURIComponent(threadId)}`)
      : Promise.resolve(null),
  ]);

  if (res.isChallenge) {
    return {
      source: 'chromaso',
      bookId: threadId,
      bookTitle: 'M系镜像',
      chapterId,
      title: '需要验证',
      author: '',
      paragraphs: [],
      comments: [],
      sourcePath: path,
      canRead: false,
      challengeRequired: true,
    };
  }

  const parsed = parsePostsFromThreadHtml(res.text);
  const page1Parsed = page1Res ? parsePostsFromThreadHtml(page1Res.text) : parsed;
  const opPost = page1Parsed.posts[0];
  const mainAuthor = opPost?.author || '社区作者';
  const mainAuthorId = opPost?.authorId;

  const isOpPost = (p: (typeof parsed.posts)[number]) =>
    mainAuthorId && p.authorId ? p.authorId === mainAuthorId : p.author === mainAuthor;

  let effectivePageNum = pageNum;
  let effectivePath = path;
  let effectiveParsed = parsed;
  let effectiveSelectedPosts = authorOnly ? parsed.posts.filter(isOpPost) : parsed.posts;
  let accumulatedFiltered = Math.max(0, parsed.posts.length - effectiveSelectedPosts.length);
  const skippedPages: number[] = [];

  if (authorOnly && effectiveSelectedPosts.length === 0 && parsed.posts.length > 0) {
    skippedPages.push(pageNum);
    for (let step = 1; step <= 5; step++) {
      const candidatePage = direction === 'prev' ? pageNum - step : pageNum + step;
      if (candidatePage < 1 || candidatePage > effectiveParsed.totalPages) break;

      const candPath = buildPath(candidatePage);
      const candRes = await fetchFromSite(vault, 'chromaso', candPath).catch(() => null);
      if (!candRes || candRes.isChallenge || candRes.status !== 200) break;

      const candParsed = parsePostsFromThreadHtml(candRes.text);
      const candSelected = candParsed.posts.filter(isOpPost);
      effectivePageNum = candidatePage;
      effectivePath = candPath;
      effectiveParsed = candParsed;

      if (candSelected.length > 0) {
        effectiveSelectedPosts = candSelected;
        accumulatedFiltered += Math.max(0, candParsed.posts.length - candSelected.length);
        break;
      }

      skippedPages.push(candidatePage);
      accumulatedFiltered += candParsed.posts.length;
    }
  }

  const paragraphs: string[] = [];
  for (const post of effectiveSelectedPosts) {
    if (effectiveSelectedPosts.length > 1) {
      paragraphs.push(`── ${post.author}${post.createdAt ? ` · ${post.createdAt}` : ''} ──`);
    }
    paragraphs.push(...post.paragraphs);
  }

  if (authorOnly && effectiveSelectedPosts.length === 0 && effectiveParsed.posts.length > 0) {
    paragraphs.push(
      `已自动跳过 ${skippedPages.length} 个纯评论页（第 ${skippedPages.join('、')} 页），共滤除 ${accumulatedFiltered} 条非作者评论，暂未遇到作者更新。可继续点击「${direction === 'prev' ? '上一章' : '下一章'}」向后检索，或切换为「全部楼层」。`
    );
  }

  const comments: UnifiedComment[] = effectiveParsed.posts.map((post, idx) => ({
    id: post.id,
    author: post.author,
    authorId: post.authorId,
    avatarUrl: post.avatarUrl,
    createdAt: post.createdAt,
    floor: (effectivePageNum - 1) * 20 + idx + 1,
    contentHtml: post.bodyHtml,
    votes: post.votes,
    isOp: isOpPost(post),
  }));

  const effectiveChapterId = `page-${effectivePageNum}`;

  return {
    source: 'chromaso',
    bookId: threadId,
    bookTitle: effectiveParsed.title,
    chapterId: effectiveChapterId,
    title:
      effectivePageNum === 1
        ? effectiveParsed.title
        : `${effectiveParsed.title}（第 ${effectivePageNum} 页）`,
    author: mainAuthor,
    authorId: mainAuthorId,
    publishedAt: opPost?.createdAt || effectiveParsed.posts[0]?.createdAt,
    paragraphs,
    prevChapterId: effectivePageNum > 1 ? `page-${effectivePageNum - 1}` : null,
    nextChapterId:
      effectivePageNum < effectiveParsed.totalPages ? `page-${effectivePageNum + 1}` : null,
    comments,
    sourcePath: effectivePath,
    canRead: paragraphs.length > 0,
    authorOnlyMode: authorOnly,
    filteredReplyCount: accumulatedFiltered,
    skippedPages: effectiveSelectedPosts.length > 0 && skippedPages.length > 0 ? skippedPages : undefined,
    lockReason:
      paragraphs.length === 0
        ? '该页面暂无正文内容，可能是隐藏楼层或需要登录 M系镜像 账号查看。'
        : undefined,
  };
}
