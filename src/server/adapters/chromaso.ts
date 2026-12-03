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
import { expandZhVariants, normalizeForTagMatch } from '../zhNormalize.ts';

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

interface ParsedThreadPost {
  id: string;
  numId: number;
  author: string;
  authorId?: string;
  avatarUrl?: string;
  createdAt: string;
  bodyHtml: string;
  paragraphs: string[];
  ownParagraphs: string[];
  hasQuoteCite: boolean;
  ownWordCount: number;
  votes: number;
}

interface ChromasoChapterEntry {
  index: number;
  chapterId: string;
  title: string;
  wordCount: number;
  publishedAt?: string;
  firstPostId: string;
  paragraphs: string[];
}

interface ThreadResolvedIndex {
  title: string;
  tags: BookTag[];
  opAuthor: string;
  opAuthorId?: string;
  unfilteredTotalPages: number;
  page1Comments: UnifiedComment[];
  summaryText: string;
  updatedAt?: string;
  chapters: ChromasoChapterEntry[];
  chapterSourceMode: 'headings' | 'floors';
  filteredQuoteReplyCount: number;
  expiresAt: number;
}

const MAX_THREAD_INDEX_CACHE = 500;
const threadResolvedIndexCache = new Map<string, ThreadResolvedIndex>();
const inFlightThreadIndex = new Map<string, Promise<ThreadResolvedIndex>>();

function setBoundedThreadIndexCache(key: string, val: ThreadResolvedIndex): void {
  if (threadResolvedIndexCache.size >= MAX_THREAD_INDEX_CACHE) {
    const oldestKey = threadResolvedIndexCache.keys().next().value;
    if (oldestKey) threadResolvedIndexCache.delete(oldestKey);
  }
  threadResolvedIndexCache.set(key, val);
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
      finalHtml.includes('/post/t') ||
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
    text.includes('/post/t') ||
    text.includes('pagination') ||
    text.includes('沒有找到') ||
    text.includes('没有找到')
  );
}

function buildChromasoSearchQuery(rawQuery: string, boardLabel?: string): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return boardLabel ? `#${boardLabel}` : '';

  const hasOperators = /\b(?:OR|AND|NOT)\b|&&|\|\||["“”@#-]/i.test(trimmed);
  let expr: string;
  if (hasOperators) {
    expr = trimmed;
  } else {
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    const expandedTokens = tokens.map((tok) => {
      const variants = expandZhVariants(tok);
      if (variants.length <= 1) return tok;
      return tokens.length > 1 ? `(${variants.join(' OR ')})` : variants.join(' OR ');
    });
    expr = expandedTokens.join(' ');
  }

  if (boardLabel) {
    const wrappedExpr = /\bOR\b|\|\|/i.test(expr) && !expr.startsWith('(') ? `(${expr})` : expr;
    return `#${boardLabel} ${wrappedExpr}`;
  }
  return expr;
}

async function fetchChromasoCombinedQueryPage(
  vault: UserSessionVault,
  opts: {
    queryExpr: string;
    label: string;
    page: number;
    sortQuery: string;
  }
): Promise<{
  text: string;
  isChallenge: boolean;
  labelFromPage: string;
  emptyOverflowPage?: boolean;
}> {
  const { queryExpr, label, page, sortQuery } = opts;
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const cacheKey = `${origin}:combo:${queryExpr}`;
  const offset = (page - 1) * 30;

  const cached = textSearchSessionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.searchPath) {
    const res = await fetchFromSite(
      vault,
      'chromaso',
      `${cached.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`
    );
    if (res.isChallenge) {
      return { text: '', isChallenge: true, labelFromPage: label };
    }
    if (isChromasoSearchPageValid(res.status, res.text)) {
      return { text: res.text, isChallenge: false, labelFromPage: label };
    }
    textSearchSessionCache.delete(cacheKey);
  }

  const qOutcome = await followChromasoQuery(
    vault,
    `/query?type=thread&query=${encodeURIComponent(queryExpr)}`
  );
  if (qOutcome.challenge) {
    return { text: '', isChallenge: true, labelFromPage: label };
  }

  if (qOutcome.searchPath) {
    setBoundedSessionCache(textSearchSessionCache, cacheKey, {
      searchPath: qOutcome.searchPath,
      tagLabel: label,
      expiresAt: Date.now() + SEARCH_SESSION_TTL_MS,
    });
    if (page === 1 && !sortQuery && isChromasoSearchPageValid(200, qOutcome.firstPageHtml)) {
      return { text: qOutcome.firstPageHtml, isChallenge: false, labelFromPage: label };
    }
    const pagedRes = await fetchFromSite(
      vault,
      'chromaso',
      `${qOutcome.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`
    );
    return {
      text: pagedRes.text,
      isChallenge: pagedRes.isChallenge,
      labelFromPage: label,
    };
  }

  if (page > 1) {
    return { text: '', isChallenge: false, labelFromPage: label, emptyOverflowPage: true };
  }

  return {
    text: qOutcome.firstPageHtml,
    isChallenge: false,
    labelFromPage: label,
  };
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
  const cacheKey = `${origin}:${tagId || `kw:${tagName || ''}`}`;
  const offset = (page - 1) * 30;
  const fallbackLabel = tagId
    ? tagName
      ? `#${tagName}`
      : `标签 #${tagId}`
    : tagName
      ? `关键词 · ${tagName}（全站检索）`
      : '标签检索';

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

  // Fallback when tagName is NOT an official curated tag in /tags:
  // Chromaso `/query?query=#词` returns HTTP 400 for non-official tags, so execute full-text Simp/Trad OR search instead.
  if (tagName) {
    const effectiveQuery = buildChromasoSearchQuery(tagName);
    const queryPath = `/query?type=thread&query=${encodeURIComponent(effectiveQuery)}`;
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

const CHROMASO_RELATIVE_TIME_TITLE_RE =
  /^(?:刚刚|剛剛|昨天|前天|\d+\s*(?:秒|分钟|分鐘|小时|小時|天|周|週|个月|個月|年)前|\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2})?|(?:发布于|發佈於|最后回复|最後回覆|最新)[:：]?\s*.*)$/;

function extractCleanChromasoAuthorText(anchor: ReturnType<cheerio.CheerioAPI>): string {
  if (!anchor || anchor.length === 0) return '';
  const clone = anchor.clone();
  clone.find('.mm-21-ava, .mm-dual-ava, .mm-def-ava, .mm-ava, img, svg').remove();
  return clone.text().replace(/\s+/g, ' ').trim();
}

function extractChromasoThreadIdFromHref(href: string): string | null {
  const clean = href.trim();
  const threadMatch = clean.match(/^\/thread\/(\d+)$/);
  if (threadMatch) return threadMatch[1];
  const postMatch = clean.match(/^\/post\/t(\d+)(?:[/?#]|$)/);
  if (postMatch) return postMatch[1];
  return null;
}

function isValidChromasoTitleAnchor($: cheerio.CheerioAPI, el: cheerio.Cheerio<any>): string | null {
  const href = (el.attr('href') || '').trim();
  if (!extractChromasoThreadIdFromHref(href)) return null;
  if (el.find('time').length > 0) return null;
  if (el.closest('tr.subordinate-row, .mm-ttm-fp, .mm-ttm-lp, td.d-sm-table-cell').length > 0) {
    return null;
  }
  const clone = el.clone();
  clone.find('.badge').remove();
  const title = clone.text().replace(/\s+/g, ' ').trim();
  if (!title || CHROMASO_RELATIVE_TIME_TITLE_RE.test(title)) {
    return null;
  }
  return title;
}

function parseThreadList(
  vault: UserSessionVault,
  html: string,
  defaultCategory: string,
  fallbackAuthor?: { name: string; id?: string }
): {
  items: UnifiedBook[];
  hasMore: boolean;
  totalPages: number;
  pageTags: BookTag[];
  searchTotalCount?: number;
  capHit: boolean;
  capLimit?: number;
} {
  const $ = cheerio.load(html);
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const items: UnifiedBook[] = [];
  const seen = new Set<string>();
  const tagMap = new Map<string, BookTag>();

  const extractTagsFromContainer = (container: cheerio.Cheerio<any>): BookTag[] => {
    const tags: BookTag[] = [];
    container.find('a[href^="/tag/"]').each((_ti, tagEl) => {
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
    return tags;
  };

  // Primary pass: standard forum / tag / search / homepage table rows paired with subordinate-row
  $('table tr:not(.subordinate-row)').each((_ri, trEl) => {
    const mainRow = $(trEl);
    if (mainRow.find('th').length > 0 && mainRow.find('td').length === 0) return;

    let threadId = '';
    let titleText = '';
    let titleCell: cheerio.Cheerio<any> = mainRow.children('td').slice(0, 0);

    mainRow.find('a[href^="/thread/"], a[href^="/post/t"]').each((_ai, aEl) => {
      if (threadId) return;
      const anchor = $(aEl);
      const validTitle = isValidChromasoTitleAnchor($, anchor);
      if (!validTitle) return;
      const parsedId = extractChromasoThreadIdFromHref(anchor.attr('href') || '');
      if (parsedId) {
        threadId = parsedId;
        titleText = validTitle;
        titleCell = anchor.closest('td');
      }
    });

    if (!threadId || seen.has(threadId)) return;
    seen.add(threadId);

    const subRow = mainRow.next('tr.subordinate-row');
    const rowCells = mainRow.children('td');

    const tags = extractTagsFromContainer(titleCell.length > 0 ? titleCell : mainRow);

    // On homepage `/`, each row embeds the board badge (e.g. `灌水区`, `小说文字区`)
    const badgeLabel = (titleCell.length > 0 ? titleCell : mainRow)
      .find('span.badge, a.badge')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim();
    const category = badgeLabel || defaultCategory;

    // Reply count: numeric cell before the last-replier cell on >=3 column tables
    let replyCount: number | undefined;
    if (rowCells.length >= 3) {
      const replyCellText = rowCells.eq(rowCells.length - 2).text().trim();
      if (/^\d+$/.test(replyCellText)) {
        replyCount = parseInt(replyCellText, 10);
      }
    }

    // OP Author strictly from subRow `.mm-ttm-fp` first, never from Last Replier cell
    let authorAnchor = subRow
      .find('.mm-ttm-fp a[href^="/author/"], .mm-ttm-fp a[href^="/user/"]')
      .first();
    if (authorAnchor.length === 0) {
      authorAnchor = mainRow
        .find('.mm-ttm-fp a[href^="/author/"], .mm-ttm-fp a[href^="/user/"]')
        .first();
    }
    if (authorAnchor.length === 0 && titleCell.length > 0) {
      authorAnchor = titleCell.find('a[href^="/author/"], a[href^="/user/"]').first();
    }
    const extractedAuthor = extractCleanChromasoAuthorText(authorAnchor);
    const author = extractedAuthor || fallbackAuthor?.name || '社区作者';
    const authorHref = authorAnchor.attr('href') || '';
    const authorId =
      authorHref.match(/\/(?:author|user)\/(\d+)/)?.[1] ||
      (!extractedAuthor ? fallbackAuthor?.id : undefined);

    // Clean relative timestamp from `<time>` tags only
    const updatedAt =
      mainRow.find('time').first().text().replace(/\s+/g, ' ').trim() ||
      subRow.find('.mm-ttm-lp time').first().text().replace(/\s+/g, ' ').trim() ||
      subRow.find('.mm-ttm-fp time').first().text().replace(/\s+/g, ' ').trim() ||
      '';

    items.push({
      id: threadId,
      source: 'chromaso',
      sourceName: 'M系镜像',
      title: stripHtmlToText(titleText, '未命名主题'),
      author: stripHtmlToText(author, '社区作者'),
      authorId,
      category,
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

  // Fallback pass for non-table card/list layouts
  if (items.length === 0) {
    $('a[href^="/thread/"], a[href^="/post/t"]').each((_i, el) => {
      const anchor = $(el);
      const titleText = isValidChromasoTitleAnchor($, anchor);
      if (!titleText) return;
      const threadId = extractChromasoThreadIdFromHref(anchor.attr('href') || '');
      if (!threadId) return;
      if (seen.has(threadId)) return;
      seen.add(threadId);

      const container = anchor.closest('.list-group-item, .card, li, div');
      const tags = extractTagsFromContainer(container);
      const authorAnchor = container.find('a[href^="/author/"], a[href^="/user/"]').first();
      const author = extractCleanChromasoAuthorText(authorAnchor) || fallbackAuthor?.name || '社区作者';
      const authorId = (authorAnchor.attr('href') || '').match(/\/(?:author|user)\/(\d+)/)?.[1];
      const updatedAt = container.find('time').first().text().replace(/\s+/g, ' ').trim();

      items.push({
        id: threadId,
        source: 'chromaso',
        sourceName: 'M系镜像',
        title: stripHtmlToText(titleText, '未命名主题'),
        author: stripHtmlToText(author, '社区作者'),
        authorId,
        category: defaultCategory,
        tags,
        summary:
          tags.length > 0
            ? `标签：${tags.slice(0, 6).map((t) => `#${t.name}`).join(' · ')}`
            : 'M系镜像社区连载与交流帖',
        updatedAt: updatedAt || undefined,
        sourcePath: `/thread/${threadId}`,
        externalUrl: `${origin}/thread/${threadId}`,
      });
    });
  }

  // Detect pagination & total pages from Bootstrap pagination list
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

  // Detect search total & 400-thread cap alert on `/search/:id`
  const alertAndMetaText = $('.alert, .card-header, .card-body > p, .text-muted')
    .text()
    .replace(/\s+/g, ' ');
  const searchCountMatch = alertAndMetaText.match(/共[搜檢]索到\s*(\d+)\s*[个個]主[题題]/);
  const searchTotalCount = searchCountMatch ? parseInt(searchCountMatch[1], 10) : undefined;
  const capMatch = $('.alert').text().match(/前\s*(\d+)\s*[个個]/);
  const capHit = Boolean(capMatch) || /只[显顯]示前\s*400/.test(alertAndMetaText);
  const capLimit = capHit ? (capMatch ? parseInt(capMatch[1], 10) : 400) : undefined;

  return {
    items,
    hasMore: items.length > 0 && (hasExplicitNext || activePage < maxPage),
    totalPages: maxPage,
    pageTags: Array.from(tagMap.values()),
    searchTotalCount,
    capHit,
    capLimit,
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
  status?: string;
  originalOnly?: boolean;
  sort?: string;
  q?: string;
  minWords?: number;
  searchScope?: 'all' | 'board';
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
        measured.summarySnippet &&
        (item.summary === 'M系镜像社区连载与交流帖' || item.summary.startsWith('标签：'))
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
  const sortQuery = filters.sort ? `?sort=${encodeURIComponent(filters.sort)}` : '';

  try {
    const allTags = await getAllChromasoTags(vault);
    const findOfficialTagName = (preferredId: string, fallbackNorm: string, fallbackLiteral: string) =>
      allTags.find((t) => t.id === preferredId)?.name ||
      allTags.find((t) => normalizeForTagMatch(t.name) === normalizeForTagMatch(fallbackNorm))?.name ||
      fallbackLiteral;

    let resolvedTagId = filters.tagId;
    let resolvedTagName = filters.tagName?.trim() || undefined;
    if (resolvedTagId && !resolvedTagName) {
      resolvedTagName = allTags.find((t) => t.id === resolvedTagId)?.name;
    } else if (!resolvedTagId && resolvedTagName) {
      const norm = normalizeForTagMatch(resolvedTagName);
      const found = allTags.find((t) => normalizeForTagMatch(t.name) === norm);
      if (found?.id) {
        resolvedTagId = found.id;
        resolvedTagName = found.name;
      }
    }

    const statusTagName =
      filters.status === 'finished'
        ? findOfficialTagName('11', '已完结', '已完結')
        : filters.status === 'ongoing'
          ? findOfficialTagName('10', '连载中', '連載中')
          : undefined;
    const originalTagName = filters.originalOnly
      ? findOfficialTagName('15', '原创', '原創')
      : undefined;

    const isKeywordSearchOrFallback = Boolean(filters.q?.trim()) || (!resolvedTagId && Boolean(resolvedTagName));
    const effectiveMinWords =
      typeof filters.minWords === 'number'
        ? Math.max(0, filters.minWords)
        : !isKeywordSearchOrFallback && (board === '18' || Boolean(resolvedTagId))
          ? 1000
          : 0;

    // 1. Keyword search (optionally combined with board scope / status / original tags)
    if (filters.q?.trim()) {
      const scopedBoardLabel =
        filters.searchScope === 'board' && board !== 'home' ? boardObj.label : undefined;
      const extraTagTokens: string[] = [];
      if (scopedBoardLabel) extraTagTokens.push(`#${scopedBoardLabel}`);
      if (statusTagName) extraTagTokens.push(`#${statusTagName}`);
      if (originalTagName) extraTagTokens.push(`#${originalTagName}`);

      const searchRes = await searchChromaso(vault, filters.q.trim(), page, {
        boardLabel: scopedBoardLabel,
        extraTagTokens,
        sort: filters.sort,
      });
      const filtered = await enrichAndFilterChromasoWordCounts(
        vault,
        searchRes.items,
        effectiveMinWords
      );
      const labelParts = [`搜索：${filters.q.trim()}`];
      if (scopedBoardLabel) labelParts.push(scopedBoardLabel);
      if (filters.status === 'finished') labelParts.push('已完结');
      else if (filters.status === 'ongoing') labelParts.push('连载中');
      if (filters.originalOnly) labelParts.push('仅原创');

      return {
        source: 'chromaso',
        sourceName: 'M系镜像',
        boardLabel: labelParts.join(' · '),
        items: filtered.items,
        page,
        total: searchRes.total,
        totalIsEstimate: searchRes.totalIsEstimate,
        totalPages: searchRes.total ? Math.max(1, Math.ceil(searchRes.total / 30)) : undefined,
        hasMore: Boolean(searchRes.hasMore),
        filteredOutCount: filtered.filteredOutCount,
        appliedMinWords: effectiveMinWords,
        boards: CHROMASO_BOARDS,
        challengeRequired: searchRes.challengeRequired,
        error: searchRes.error,
      };
    }

    const offset = (page - 1) * 30;
    const hasBoardScopeOnTag = filters.searchScope === 'board' && board !== 'home';
    const hasStackedTagFilters = Boolean(statusTagName || originalTagName || (resolvedTagId && hasBoardScopeOnTag));

    // 2. Stacked multi-tag query (tag/board + 连载中/已完结 + 仅看原创) via `/query?type=thread&query=#A #B`
    if (hasStackedTagFilters && (resolvedTagId || resolvedTagName || board !== 'home' || statusTagName || originalTagName)) {
      const queryTokens: string[] = [];
      if (resolvedTagId && resolvedTagName) {
        queryTokens.push(`#${resolvedTagName}`);
      } else if (resolvedTagName) {
        queryTokens.push(buildChromasoSearchQuery(resolvedTagName));
      }
      if ((hasBoardScopeOnTag || !resolvedTagId) && board !== 'home') {
        const boardTag = allTags.find((t) => normalizeForTagMatch(t.name) === normalizeForTagMatch(boardObj.label))?.name || boardObj.label;
        queryTokens.push(`#${boardTag}`);
      }
      if (statusTagName) queryTokens.push(`#${statusTagName}`);
      if (originalTagName) queryTokens.push(`#${originalTagName}`);

      const queryExpr = queryTokens.join(' ');
      const labelParts: string[] = [];
      if (resolvedTagName) labelParts.push(`#${resolvedTagName}`);
      else if (board !== 'home') labelParts.push(boardObj.label);
      if (resolvedTagName && hasBoardScopeOnTag) labelParts.push(boardObj.label);
      if (filters.status === 'finished') labelParts.push('已完结');
      else if (filters.status === 'ongoing') labelParts.push('连载中');
      if (filters.originalOnly) labelParts.push('仅原创');
      const combinedLabel = labelParts.join(' · ') || '组合筛选';

      const comboOutcome = await fetchChromasoCombinedQueryPage(vault, {
        queryExpr,
        label: combinedLabel,
        page,
        sortQuery,
      });

      if (comboOutcome.isChallenge) {
        return {
          source: 'chromaso',
          sourceName: 'M系镜像',
          boardLabel: combinedLabel,
          items: [],
          page,
          hasMore: false,
          boards: CHROMASO_BOARDS,
          challengeRequired: true,
          challengeMessage: 'M系镜像当前需要人机校验，请在「书源与账号」中配置 Cookie。',
        };
      }

      if (comboOutcome.emptyOverflowPage) {
        return {
          source: 'chromaso',
          sourceName: 'M系镜像',
          boardLabel: combinedLabel,
          items: [],
          page,
          total: 0,
          totalPages: 1,
          hasMore: false,
          filteredOutCount: 0,
          appliedMinWords: effectiveMinWords,
          boards: CHROMASO_BOARDS,
        };
      }

      const parsed = parseThreadList(vault, comboOutcome.text, combinedLabel);
      const filtered = await enrichAndFilterChromasoWordCounts(
        vault,
        parsed.items,
        effectiveMinWords
      );
      const total =
        parsed.capHit
          ? parsed.capLimit || 400
          : typeof parsed.searchTotalCount === 'number'
            ? parsed.searchTotalCount
            : parsed.totalPages > 1
              ? parsed.totalPages * 30
              : parsed.items.length;

      return {
        source: 'chromaso',
        sourceName: 'M系镜像',
        boardLabel: combinedLabel,
        items: filtered.items,
        page,
        total,
        totalIsEstimate: !parsed.capHit && typeof parsed.searchTotalCount !== 'number' && parsed.totalPages > 1,
        totalPages: parsed.totalPages,
        hasMore: parsed.hasMore,
        capLimit: parsed.capHit ? parsed.capLimit || 400 : undefined,
        capReason: parsed.capHit
          ? '受 M系镜像原站搜索接口上限限制，单次最多返回前 400 条主题（14 页）。建议继续叠加其他条件缩小范围。'
          : undefined,
        filteredOutCount: filtered.filteredOutCount,
        appliedMinWords: effectiveMinWords,
        boards: CHROMASO_BOARDS,
      };
    }

    // 3. Single Tag Browse (`/tag/:id` -> follows `全部主题（N）` query when > 100)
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

      const parsed = parseThreadList(vault, tagOutcome.text, tagOutcome.labelFromPage);
      const filtered = await enrichAndFilterChromasoWordCounts(
        vault,
        parsed.items,
        effectiveMinWords
      );

      const upstreamTotal =
        typeof tagOutcome.totalCount === 'number'
          ? tagOutcome.totalCount
          : parsed.searchTotalCount;
      const capHit =
        parsed.capHit ||
        (typeof upstreamTotal === 'number' && upstreamTotal > 400 && parsed.totalPages <= 14);
      const capLimit = capHit ? parsed.capLimit || 400 : undefined;
      const total = capHit
        ? capLimit!
        : typeof upstreamTotal === 'number'
          ? upstreamTotal
          : parsed.totalPages > 1
            ? parsed.totalPages * 30
            : parsed.items.length;
      const totalIsEstimate = !capHit && typeof upstreamTotal !== 'number' && parsed.totalPages > 1;

      return {
        source: 'chromaso',
        sourceName: 'M系镜像',
        boardLabel: tagOutcome.labelFromPage,
        items: filtered.items,
        page,
        total,
        totalIsEstimate,
        totalPages: parsed.totalPages,
        hasMore: parsed.hasMore,
        upstreamTotal: capHit ? upstreamTotal : undefined,
        capLimit,
        capReason: capHit
          ? `M系镜像原站标签搜索最多只返回前 ${capLimit} 部（${parsed.totalPages} 页）${
              upstreamTotal ? `，该标签原站累计共有 ${upstreamTotal.toLocaleString()} 部主题` : ''
            }。可叠加下方「仅当前版块」「连载中 / 已完结」或「仅看原创」细分查看其余分卷。`
          : undefined,
        filteredOutCount: filtered.filteredOutCount,
        appliedMinWords: effectiveMinWords,
        boards: CHROMASO_BOARDS,
      };
    }

    // 4. Direct Forum / Homepage List (`/forum/:id` or `/`)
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
  page = 1,
  opts?: { boardLabel?: string; extraTagTokens?: string[]; sort?: string }
): Promise<SiteSearchResult> {
  try {
    const allTags = await getAllChromasoTags(vault);
    const normQuery = normalizeForTagMatch(query);
    const origin = getSiteOrigin(vault.chromaso.baseUrl);
    const offset = (page - 1) * 30;
    const sortQuery = opts?.sort ? `?sort=${encodeURIComponent(opts.sort)}` : '';
    const extraTokens = opts?.extraTagTokens?.length
      ? opts.extraTagTokens
      : opts?.boardLabel
        ? [`#${opts.boardLabel}`]
        : [];
    const baseExpr = buildChromasoSearchQuery(query);
    const effectiveQuery =
      extraTokens.length > 0
        ? `${extraTokens.join(' ')} ${/\bOR\b|\|\|/i.test(baseExpr) && !baseExpr.startsWith('(') ? `(${baseExpr})` : baseExpr}`
        : baseExpr;

    const matchedTags = extraTokens.length > 0
      ? []
      : allTags
          .filter((t) => normalizeForTagMatch(t.name) === normQuery)
          .concat(
            allTags
              .filter(
                (t) =>
                  normalizeForTagMatch(t.name) !== normQuery &&
                  normalizeForTagMatch(t.name).includes(normQuery)
              )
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
      const cacheKey = `${origin}:q:${effectiveQuery}`;
      const cached = textSearchSessionCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now() && cached.searchPath) {
        const res = await fetchFromSite(
          vault,
          'chromaso',
          `${cached.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`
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
        `/query?query=${encodeURIComponent(effectiveQuery)}&type=thread`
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
        if (page > 1 || sortQuery) {
          const pagedRes = await fetchFromSite(
            vault,
            'chromaso',
            `${qOutcome.searchPath}${offset > 0 ? `/+${offset}` : ''}${sortQuery}`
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
        sortQuery,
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
  const { items } = parseThreadList(vault, res.text, '作者主题', { name, id: authorId });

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

function parsePostNumericId(id: string): number {
  const m = id.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function parsePostsFromThreadHtml(html: string): {
  title: string;
  tags: BookTag[];
  posts: ParsedThreadPost[];
  totalPages: number;
  showAuthorId?: string;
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

  const showHref = $('a[href*="?show="]').first().attr('href') || '';
  const showAuthorId = showHref.match(/[?&]show=(\d+)/)?.[1];

  const posts: ParsedThreadPost[] = [];

  $('.mm-post').each((_idx, el) => {
    const postEl = $(el);
    const id = postEl.attr('id') || String(_idx + 1);
    const numId = parsePostNumericId(id);
    const primaryAuthorAnchor = postEl
      .find(
        '.card-header a[href^="/author/"]:not(.mm-post-ava), .card-header a[href^="/user/"]:not(.mm-post-ava)'
      )
      .first();
    const fallbackAuthorAnchor = postEl
      .find('.card-header a[href^="/author/"], .card-header a[href^="/user/"]')
      .first();
    const authorAnchor =
      primaryAuthorAnchor.length > 0 ? primaryAuthorAnchor : fallbackAuthorAnchor;
    const author = extractCleanChromasoAuthorText(authorAnchor) || '匿名书友';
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

    const ownBodyEl = bodyEl.clone();
    const hasQuoteCite = ownBodyEl.find('blockquote:has(cite)').length > 0;
    ownBodyEl.find('blockquote:has(cite)').remove();
    const ownParagraphs = extractCleanParagraphs(ownBodyEl.html() || '');
    const ownWordCount = ownParagraphs.join('').replace(/\s+/g, '').length;

    const safeHtml = sanitizeHtmlContent(rewriteChromasoProxyAssets(rawBodyHtml));
    const voteText = postEl.find('.mm-vote-bar').text().match(/\d+/);
    const votes = voteText ? parseInt(voteText[0], 10) : 0;

    posts.push({
      id,
      numId,
      author,
      authorId,
      avatarUrl,
      createdAt,
      bodyHtml: safeHtml,
      paragraphs,
      ownParagraphs,
      hasQuoteCite,
      ownWordCount,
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

  return { title, tags, posts, totalPages, showAuthorId };
}

function isSameChromasoAuthor(
  post: ParsedThreadPost,
  opAuthor: string,
  opAuthorId?: string
): boolean {
  if (opAuthorId && post.authorId) {
    return post.authorId === opAuthorId;
  }
  return post.author === opAuthor;
}

const PLACEHOLDER_POST_RE =
  /^(?:占楼|占个楼|先占楼|占位|沙发|板凳|前排|顶+|dd+|留爪|先留个爪|占楼待更|待更|占楼编辑)\s*[0-9一二三四五六七八九十]*[。.!！~～]*$/i;

function isPlaceholderOpPost(post: ParsedThreadPost): boolean {
  if (post.ownWordCount >= 40) return false;
  const compact = post.ownParagraphs.join('').replace(/\s+/g, '');
  if (!compact) return true;
  return PLACEHOLDER_POST_RE.test(compact);
}

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

function toChineseNumeral(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return String(num);
  const n = Math.floor(num);
  if (n < 10) return CN_DIGITS[n];
  if (n < 20) return n === 10 ? '十' : `十${CN_DIGITS[n % 10]}`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${CN_DIGITS[tens]}十${ones > 0 ? CN_DIGITS[ones] : ''}`;
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    const rem = n % 100;
    if (rem === 0) return `${CN_DIGITS[hundreds]}百`;
    if (rem < 10) return `${CN_DIGITS[hundreds]}百零${CN_DIGITS[rem]}`;
    if (rem < 20) return `${CN_DIGITS[hundreds]}百一${rem === 10 ? '十' : `十${CN_DIGITS[rem % 10]}`}`;
    return `${CN_DIGITS[hundreds]}百${toChineseNumeral(rem)}`;
  }
  return String(n);
}

function formatChineseChapterTitle(index: number): string {
  return index < 1000 ? `第${toChineseNumeral(index)}章` : `第 ${index} 章`;
}

function parseChineseNumeral(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return n > 0 && n <= 9999 ? n : null;
  }
  const map: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  if (s === '十') return 10;
  let total = 0;
  let current = 0;
  let seen = false;
  for (const ch of s) {
    if (ch in map) {
      current = map[ch];
      seen = true;
    } else if (ch === '十') {
      total += (current === 0 && !seen ? 1 : current) * 10;
      current = 0;
      seen = true;
    } else if (ch === '百') {
      if (current === 0) return null;
      total += current * 100;
      current = 0;
      seen = true;
    } else {
      return null;
    }
  }
  total += current;
  return seen && total > 0 ? total : null;
}

function normalizeHeadingCandidate(raw: string): string {
  let s = raw.replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^#{1,6}\s+/, '').trim();
  if (s.startsWith('**') && s.endsWith('**') && s.length > 4) {
    s = s.slice(2, -2).trim();
  }
  return s;
}

function isPlausibleHeadingLine(line: string): boolean {
  if (!line || line.length > 44) return false;
  if (/^https?:\/\//i.test(line)) return false;
  if (/^[—\-=_*~·.。…\s]{2,}$/.test(line)) return false;
  // Reject dialogue / prose sentences ending with periods, semicolons, or closing quotes
  if (/[。；”’」』]$/.test(line)) return false;
  // Reject lines starting with dialogue quotes
  if (/^[“‘「『]/.test(line)) return false;
  return true;
}

// Tier A: High-confidence explicit chapter & section markers
const TIER_A_DI_RE =
  /^第([零一二三四五六七八九十百千万两〇\d]{1,7})([章节回篇幕卷部张])((?:[上中下前后]|（[上中下前后\d一二三]）|\([上中下前后\d一二三]\))?(?:$|[\s:：·—\-._、].*))$/;
const TIER_A_SHORT_RE =
  /^([零一二三四五六七八九十百千万两〇\d]{1,5}[章节回])((?:[上中下前后]|（[上中下前后]）|\([上中下前后]\))?(?:$|[\s:：·—\-._、].*))$/;
const TIER_A_SPECIAL_RE =
  /^(?:序章|序言|序幕|引子|楔子|前[传傳]|后[记記]|尾声|终章|间章|幕间|插曲|番外(?:[零一二三四五六七八九十\d上中下]*)|外[传傳](?:[零一二三四五六七八九十\d上中下]*)|(?:if|IF)线)(?:$|[\s:：·—\-._、].*)$/i;
const TIER_A_BARE_XU_RE = /^序(?:$|[:：·—\-]\s*.*)$/;
const TIER_A_EN_RE =
  /^(?:Chapter|Ch\.?|Part|Episode|Ep\.?|Act)\s*(?:\d+|[IVXLC]+)(?:$|[\s:：·—\-._].*)$/i;
const TIER_A_BRACKET_RE =
  /^[（(【\[]\s*(?:[零一二三四五六七八九十百\d]{1,4}|[上中下]|番外[^\])】）]{0,12}|序[章言]?|间章|尾声)\s*[）)】\]](?:\s*\S.*)?$/;

const TIER_A_ARC_RE =
  /^(?!(?:这|那|本|每)[篇卷部传])[\u4e00-\u9fa5A-Za-z0-9]{1,10}(?:篇|卷|部|[传傳]|外[传傳])(?:\s+|[·:：\-]\s*)(?:第[零一二三四五六七八九十百千万两〇\d]{1,7}[章节回篇幕卷部张]|序章?|引子|楔子|尾声|终章|间章|番外|上|中|下)(?:$|[\s:：·—\-._、].*)$/;

function matchTierAHeading(raw: string): { title: string; isPrefaceOrChapter1: boolean } | null {
  const line = normalizeHeadingCandidate(raw);
  if (!isPlausibleHeadingLine(line)) return null;

  const diMatch = line.match(TIER_A_DI_RE);
  if (diMatch) {
    const unit = diMatch[2] === '张' ? '章' : diMatch[2];
    const normalized = `第${diMatch[1]}${unit}${diMatch[3]}`.replace(/\s+/g, ' ').trim();
    const numVal = parseChineseNumeral(diMatch[1]);
    return {
      title: normalized,
      isPrefaceOrChapter1: numVal === 1,
    };
  }

  const shortMatch = line.match(TIER_A_SHORT_RE);
  if (shortMatch) {
    const normalized = `${shortMatch[1]}${shortMatch[2]}`.replace(/\s+/g, ' ').trim();
    const firstNum = parseChineseNumeral(shortMatch[1].slice(0, -1));
    return {
      title: normalized,
      isPrefaceOrChapter1: firstNum === 1,
    };
  }

  if (TIER_A_SPECIAL_RE.test(line) || TIER_A_BARE_XU_RE.test(line)) {
    const isPref = /^(?:序|引子|楔子)/.test(line);
    return { title: line, isPrefaceOrChapter1: isPref };
  }

  if (TIER_A_ARC_RE.test(line)) {
    const isPref = /(?:^|[\s·:：\-])(?:第[一1][章节回篇]|序|引子|楔子)/.test(line);
    return { title: line, isPrefaceOrChapter1: isPref };
  }

  if (TIER_A_EN_RE.test(line) || TIER_A_BRACKET_RE.test(line)) {
    return {
      title: line,
      isPrefaceOrChapter1: /\b(?:1|I)\b|[（(【\[]\s*(?:1|一|序)/.test(line),
    };
  }

  return null;
}

type TierBKind = 'digit' | 'cn' | 'digit-sep' | 'cn-sep';

interface TierBMatch {
  kind: TierBKind;
  numValue: number;
  title: string;
}

function matchTierBHeading(raw: string): TierBMatch | null {
  const line = normalizeHeadingCandidate(raw);
  if (!isPlausibleHeadingLine(line)) return null;

  // Bare digit: "1", "02", "15"
  const digitOnly = line.match(/^(\d{1,3})$/);
  if (digitOnly) {
    const n = parseInt(digitOnly[1], 10);
    if (n >= 1 && n <= 300) {
      return {
        kind: 'digit',
        numValue: n,
        title: formatChineseChapterTitle(n),
      };
    }
    return null;
  }

  // Bare Chinese numeral: "一", "二", "十二"
  const cnOnly = line.match(/^([一二三四五六七八九十百]{1,4})$/);
  if (cnOnly) {
    const n = parseChineseNumeral(cnOnly[1]);
    if (n !== null && n >= 1 && n <= 300) {
      return {
        kind: 'cn',
        numValue: n,
        title: formatChineseChapterTitle(n),
      };
    }
    return null;
  }

  // Digit + separator + short title: "1、初遇", "02. 暗夜" (require space after . / : and disallow decimal/time/percent lookalikes)
  const digitSep = line.match(/^(\d{1,3})(?:、\s*([^\d\s%％].{0,26})|[.．:：]\s+([^\d\s%％].{0,26}))$/);
  if (digitSep && !/[：:]$/.test(line)) {
    const n = parseInt(digitSep[1], 10);
    if (n >= 1 && n <= 300) {
      return {
        kind: 'digit-sep',
        numValue: n,
        title: line,
      };
    }
    return null;
  }

  // Chinese numeral + separator + short title: "一、初遇", "二. 暗夜" (ignore colon-ended list headers)
  const cnSep = line.match(/^([一二三四五六七八九十]{1,3})[、.．:：]\s*(\S.{0,28})$/);
  if (cnSep && !/[：:]$/.test(line)) {
    const n = parseChineseNumeral(cnSep[1]);
    if (n !== null && n >= 1 && n <= 99) {
      return {
        kind: 'cn-sep',
        numValue: n,
        title: line,
      };
    }
    return null;
  }

  return null;
}

function hasAnyTierAHeading(paragraphs: string[]): boolean {
  return paragraphs.some((p) => matchTierAHeading(p) !== null);
}

function countNonWsChars(paragraphs: string[]): number {
  let sum = 0;
  for (const p of paragraphs) {
    sum += p.replace(/\s+/g, '').length;
  }
  return sum;
}

function formatAuthorNoteLines(note: ParsedThreadPost, label: '作者前言' | '作者附言'): string[] {
  const paras = note.ownParagraphs.length > 0 ? note.ownParagraphs : note.paragraphs;
  if (paras.length === 0) return [];
  const header = `── ${label}${note.createdAt ? ` · ${note.createdAt}` : ''} ──`;
  return [header, ...paras];
}

function buildChaptersFromOpPosts(survivingPosts: ParsedThreadPost[]): {
  chapters: ChromasoChapterEntry[];
  mode: 'headings' | 'floors';
} {
  const orderedPosts = [...survivingPosts].sort((a, b) => a.numId - b.numId);
  if (orderedPosts.length === 0) {
    return { chapters: [], mode: 'floors' };
  }

  // Classify posts into story posts vs short standalone author notes
  const isStoryFlags = orderedPosts.map((p) => {
    const paras = p.ownParagraphs.length > 0 ? p.ownParagraphs : p.paragraphs;
    if (p.ownWordCount >= 300) return true;
    if (p.ownWordCount >= 80 && hasAnyTierAHeading(paras)) return true;
    return false;
  });

  // Ensure a short thread still has at least one story post
  if (!isStoryFlags.some(Boolean)) {
    for (let i = 0; i < orderedPosts.length; i++) {
      const paras =
        orderedPosts[i].ownParagraphs.length > 0
          ? orderedPosts[i].ownParagraphs
          : orderedPosts[i].paragraphs;
      if (paras.length > 0) isStoryFlags[i] = true;
    }
  }

  interface StoryBlock {
    post: ParsedThreadPost;
    paragraphs: string[];
    preNotes: ParsedThreadPost[];
    trailingNotes: ParsedThreadPost[];
  }

  const storyBlocks: StoryBlock[] = [];
  const leadingNotes: ParsedThreadPost[] = [];

  for (let i = 0; i < orderedPosts.length; i++) {
    const post = orderedPosts[i];
    const paras = post.ownParagraphs.length > 0 ? post.ownParagraphs : post.paragraphs;
    if (paras.length === 0) continue;

    if (isStoryFlags[i]) {
      storyBlocks.push({
        post,
        paragraphs: paras,
        preNotes: storyBlocks.length === 0 && leadingNotes.length > 0 ? [...leadingNotes] : [],
        trailingNotes: [],
      });
      if (storyBlocks.length === 1) leadingNotes.length = 0;
    } else if (storyBlocks.length > 0) {
      storyBlocks[storyBlocks.length - 1].trailingNotes.push(post);
    } else {
      leadingNotes.push(post);
    }
  }

  if (storyBlocks.length === 0) {
    return { chapters: [], mode: 'floors' };
  }

  // Pass 1: Collect Tier A and Tier B heading candidates across all storyBlocks
  interface CandidateMarker {
    blockIdx: number;
    paraIdx: number;
    tier: 'A' | 'B';
    tierBKind?: TierBKind;
    numValue?: number;
    title: string;
    isPrefaceOrChapter1?: boolean;
    isPostLead: boolean;
  }

  const allCandidates: CandidateMarker[] = [];

  for (let bIdx = 0; bIdx < storyBlocks.length; bIdx++) {
    const paras = storyBlocks[bIdx].paragraphs;
    let charsBeforeLine = 0;
    for (let pIdx = 0; pIdx < paras.length; pIdx++) {
      const line = paras[pIdx];
      const tierA = matchTierAHeading(line);
      if (tierA) {
        allCandidates.push({
          blockIdx: bIdx,
          paraIdx: pIdx,
          tier: 'A',
          title: tierA.title,
          isPrefaceOrChapter1: tierA.isPrefaceOrChapter1,
          isPostLead: charsBeforeLine < 120,
        });
      } else {
        const tierB = matchTierBHeading(line);
        if (tierB) {
          allCandidates.push({
            blockIdx: bIdx,
            paraIdx: pIdx,
            tier: 'B',
            tierBKind: tierB.kind,
            numValue: tierB.numValue,
            title: tierB.title,
            isPrefaceOrChapter1: tierB.numValue === 1,
            isPostLead: charsBeforeLine < 120,
          });
        }
      }
      charsBeforeLine += line.replace(/\s+/g, '').length;
    }
  }

  // Pass 2: Decide which Tier B kinds are valid chapter markers via context validation
  const tierACount = allCandidates.filter((c) => c.tier === 'A').length;
  const promotedTierBKinds = new Set<TierBKind>();
  const tierBKinds: TierBKind[] = ['digit', 'cn', 'digit-sep', 'cn-sep'];

  for (const kind of tierBKinds) {
    const ofKind = allCandidates.filter((c) => c.tier === 'B' && c.tierBKind === kind);
    if (ofKind.length === 0) continue;

    // Rule 1: Appears at the top of >= 2 separate story posts (e.g. Post 1: "1", Post 2: "2", ...)
    const leadBlocks = new Set(ofKind.filter((c) => c.isPostLead).map((c) => c.blockIdx));
    if (leadBlocks.size >= 2) {
      promotedTierBKinds.add(kind);
      continue;
    }

    // If the thread already has explicit Tier A headings, don't let intra-post numbered/Chinese lists split chapters
    if (tierACount >= 2) {
      continue;
    }

    // Rule 2: At least 2 non-decreasing markers separated by >= 300 chars of body prose
    let validTransitions = 0;
    let prevMarker: CandidateMarker | null = null;
    for (const curr of ofKind) {
      if (!prevMarker) {
        prevMarker = curr;
        continue;
      }
      // Compute prose chars between prevMarker and curr
      let gapChars = 0;
      for (let bi = prevMarker.blockIdx; bi <= curr.blockIdx; bi++) {
        const ps = storyBlocks[bi].paragraphs;
        const startP = bi === prevMarker.blockIdx ? prevMarker.paraIdx + 1 : 0;
        const endP = bi === curr.blockIdx ? curr.paraIdx : ps.length;
        for (let pi = startP; pi < endP; pi++) {
          gapChars += ps[pi].replace(/\s+/g, '').length;
        }
      }
      const prevNum = prevMarker.numValue || 0;
      const currNum = curr.numValue || 0;
      if (gapChars >= 300 && currNum >= prevNum) {
        validTransitions++;
        prevMarker = curr;
      }
    }
    if (validTransitions >= 1 && ofKind.length >= 2) {
      promotedTierBKinds.add(kind);
    }
  }

  // Combine Tier A + promoted Tier B, filtering out back-to-back empty TOC headings (< 80 chars body)
  const confirmedMarkersByBlock = new Map<number, CandidateMarker[]>();
  for (let bIdx = 0; bIdx < storyBlocks.length; bIdx++) {
    const paras = storyBlocks[bIdx].paragraphs;
    const rawBlockMarkers = allCandidates
      .filter(
        (c) =>
          c.blockIdx === bIdx &&
          (c.tier === 'A' || (c.tierBKind && promotedTierBKinds.has(c.tierBKind)))
      )
      .sort((a, b) => a.paraIdx - b.paraIdx);

    const filtered: CandidateMarker[] = [];
    for (let mIdx = 0; mIdx < rawBlockMarkers.length; mIdx++) {
      const curr = rawBlockMarkers[mIdx];
      // Prevent Tier B adjacent to a Tier A marker within 80 chars
      if (curr.tier === 'B' && filtered.length > 0) {
        const prev = filtered[filtered.length - 1];
        const charsSincePrev = countNonWsChars(paras.slice(prev.paraIdx + 1, curr.paraIdx));
        if (prev.tier === 'A' && charsSincePrev < 80) {
          continue;
        }
      }

      const nextMarkerIdx =
        mIdx + 1 < rawBlockMarkers.length ? rawBlockMarkers[mIdx + 1].paraIdx : paras.length;
      const bodyCharsAfter = countNonWsChars(paras.slice(curr.paraIdx + 1, nextMarkerIdx));

      // Skip empty TOC list items or trailing "next chapter preview" lines (< 80 chars)
      // unless it's literally the only content in the entire post
      if (bodyCharsAfter < 80 && paras.length > 3) {
        continue;
      }
      filtered.push(curr);
    }

    if (filtered.length > 0) {
      confirmedMarkersByBlock.set(bIdx, filtered);
    }
  }

  const threadHasHeadings = confirmedMarkersByBlock.size > 0;

  // Pass 3: Fallback when NO chapter headings were found across the entire thread -> 1 story post = 1 chapter ("第一章、第二章...")
  if (!threadHasHeadings) {
    const chapters: ChromasoChapterEntry[] = [];
    for (let bIdx = 0; bIdx < storyBlocks.length; bIdx++) {
      const block = storyBlocks[bIdx];
      const displayIdx = chapters.length + 1;
      const paragraphs: string[] = [];

      for (const pre of block.preNotes) {
        paragraphs.push(...formatAuthorNoteLines(pre, '作者前言'));
      }
      paragraphs.push(...block.paragraphs);
      for (const note of block.trailingNotes) {
        paragraphs.push(...formatAuthorNoteLines(note, '作者附言'));
      }

      chapters.push({
        index: displayIdx,
        chapterId: `ch-${displayIdx}`,
        title: formatChineseChapterTitle(displayIdx),
        wordCount: countNonWsChars(paragraphs),
        publishedAt: block.post.createdAt,
        firstPostId: block.post.id,
        paragraphs,
      });
    }
    return { chapters, mode: 'floors' };
  }

  // Pass 4: Split into chapters using confirmed headings, merging short preambles & trailing notes
  interface WorkingChapter {
    title: string;
    publishedAt?: string;
    firstPostId: string;
    paragraphs: string[];
  }

  const AUTHOR_META_START_RE =
    /^(?:关于|这是我|写到这里|写完这章|稍微解释|解释一下|补充说明|作者的话|推书|感谢|抱歉|请假|设定里|倒不是|顺便一提)/;

  const working: WorkingChapter[] = [];
  let pendingPreambleLines: string[] = [];

  for (let bIdx = 0; bIdx < storyBlocks.length; bIdx++) {
    const block = storyBlocks[bIdx];
    for (const pre of block.preNotes) {
      pendingPreambleLines.push(...formatAuthorNoteLines(pre, '作者前言'));
    }

    const markers = confirmedMarkersByBlock.get(bIdx) || [];

    if (markers.length === 0) {
      // Unheaded block inside a headed thread: detect author meta-commentary / short afterwords vs genuine chapter
      const blockChars = countNonWsChars(block.paragraphs);
      const firstPara = (block.paragraphs[0] || '').trim();
      const avgWorkingChars =
        working.length > 0
          ? working.reduce((sum, w) => sum + countNonWsChars(w.paragraphs), 0) / working.length
          : 0;
      const isAuthorMeta =
        working.length > 0 &&
        ((AUTHOR_META_START_RE.test(firstPara) && blockChars < 1200) ||
          blockChars < 450 ||
          (avgWorkingChars >= 1200 && blockChars < 800));

      if (isAuthorMeta) {
        working[working.length - 1].paragraphs.push(
          ...formatAuthorNoteLines(block.post, '作者附言')
        );
      } else {
        const nextIdx = working.length + 1;
        const paras: string[] = [];
        if (pendingPreambleLines.length > 0) {
          paras.push(...pendingPreambleLines);
          pendingPreambleLines = [];
        }
        paras.push(...block.paragraphs);
        working.push({
          title: formatChineseChapterTitle(nextIdx),
          publishedAt: block.post.createdAt,
          firstPostId: block.post.id,
          paragraphs: paras,
        });
      }
    } else {
      const firstMarker = markers[0];
      if (firstMarker.paraIdx > 0) {
        const leadingSlice = block.paragraphs.slice(0, firstMarker.paraIdx);
        const leadingChars = countNonWsChars(leadingSlice);
        if (leadingChars >= 400) {
          if (working.length > 0) {
            // Continuation of previous chapter from earlier post
            working[working.length - 1].paragraphs.push(...leadingSlice);
          } else {
            // Substantive opening story before first explicit heading
            const paras = [...pendingPreambleLines, ...leadingSlice];
            pendingPreambleLines = [];
            working.push({
              title: firstMarker.isPrefaceOrChapter1 ? '序章' : '第一章',
              publishedAt: block.post.createdAt,
              firstPostId: block.post.id,
              paragraphs: paras,
            });
          }
        } else if (leadingChars > 0) {
          // Short preamble / author notice before heading -> attach to upcoming chapter
          pendingPreambleLines.push(...leadingSlice);
        }
      }

      for (let mIdx = 0; mIdx < markers.length; mIdx++) {
        const curr = markers[mIdx];
        const nextStart =
          mIdx + 1 < markers.length ? markers[mIdx + 1].paraIdx : block.paragraphs.length;
        const bodySlice = block.paragraphs.slice(curr.paraIdx + 1, nextStart);
        const chapterParas: string[] = [];

        if (pendingPreambleLines.length > 0) {
          chapterParas.push('── 作者前言 ──', ...pendingPreambleLines, '── 正文 ──');
          pendingPreambleLines = [];
        }
        chapterParas.push(...bodySlice);

        working.push({
          title: curr.title,
          publishedAt: block.post.createdAt,
          firstPostId: block.post.id,
          paragraphs: chapterParas,
        });
      }
    }

    // Merge trailing standalone author remarks from subsequent non-story posts onto the last chapter of this block
    if (block.trailingNotes.length > 0 && working.length > 0) {
      const target = working[working.length - 1];
      for (const note of block.trailingNotes) {
        target.paragraphs.push(...formatAuthorNoteLines(note, '作者附言'));
      }
    }
  }

  // Safety: if any trailing preamble remained without a following chapter
  if (pendingPreambleLines.length > 0 && working.length > 0) {
    working[working.length - 1].paragraphs.push(...pendingPreambleLines);
  }

  const chapters: ChromasoChapterEntry[] = working.map((w, idx) => ({
    index: idx + 1,
    chapterId: `ch-${idx + 1}`,
    title: w.title,
    wordCount: countNonWsChars(w.paragraphs),
    publishedAt: w.publishedAt,
    firstPostId: w.firstPostId,
    paragraphs: w.paragraphs,
  }));

  return { chapters, mode: 'headings' };
}

class ChromasoChallengeError extends Error {
  constructor() {
    super('M系镜像需要人机验证，请导入 Cookie 后重试');
    this.name = 'ChromasoChallengeError';
  }
}

function buildUnfilteredThreadPath(threadId: string, pageNum: number): string {
  const offset = (pageNum - 1) * 20;
  return offset > 0
    ? `/thread/${encodeURIComponent(threadId)}/+${offset}`
    : `/thread/${encodeURIComponent(threadId)}`;
}

function toNonOpComments(
  posts: ParsedThreadPost[],
  opAuthor: string,
  opAuthorId: string | undefined,
  floorOffset = 0
): UnifiedComment[] {
  return posts
    .filter((post) => !isSameChromasoAuthor(post, opAuthor, opAuthorId))
    .map((post, idx) => ({
      id: post.id,
      author: post.author,
      authorId: post.authorId,
      avatarUrl: post.avatarUrl,
      createdAt: post.createdAt,
      floor: floorOffset + idx + 1,
      contentHtml: post.bodyHtml,
      votes: post.votes,
      isOp: false,
    }));
}

async function getOrBuildChromasoThreadIndex(
  vault: UserSessionVault,
  threadId: string
): Promise<ThreadResolvedIndex> {
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const authMarker =
    vault.chromaso.loggedInUser ||
    (Object.keys(vault.chromaso.cookies).length > 0 ? 'cookie' : 'anon');
  const cacheKey = `${origin}:${threadId}:${authMarker}`;

  const cached = threadResolvedIndexCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const pending = inFlightThreadIndex.get(cacheKey);
  if (pending) {
    return pending;
  }

  const buildPromise = (async (): Promise<ThreadResolvedIndex> => {
    const page1Res = await fetchFromSite(vault, 'chromaso', buildUnfilteredThreadPath(threadId, 1));
    if (page1Res.isChallenge) {
      throw new ChromasoChallengeError();
    }

    const page1Parsed = parsePostsFromThreadHtml(page1Res.text);
    const opPost = page1Parsed.posts[0];
    const opAuthor = opPost?.author || '社区作者';
    const opAuthorId = page1Parsed.showAuthorId || opPost?.authorId;
    const unfilteredTotalPages = Math.max(1, page1Parsed.totalPages);

    const summarySource =
      opPost?.ownParagraphs && opPost.ownParagraphs.length > 0
        ? opPost.ownParagraphs
        : opPost?.paragraphs || [];
    const summaryText =
      summarySource.length > 0
        ? summarySource.slice(0, 3).join(' ')
        : 'M系镜像社区小说连载主题';

    const page1Comments = toNonOpComments(page1Parsed.posts, opAuthor, opAuthorId, 0);

    // Collect all OP posts cleanly via ?show=<opAuthorId> (only 1~4 requests instead of scanning water pages)
    const allOpPosts: ParsedThreadPost[] = [];
    const seenOpPostIds = new Set<string>();
    const pushOpPosts = (posts: ParsedThreadPost[]) => {
      for (const p of posts) {
        if (!isSameChromasoAuthor(p, opAuthor, opAuthorId)) continue;
        if (seenOpPostIds.has(p.id)) continue;
        seenOpPostIds.add(p.id);
        allOpPosts.push(p);
      }
    };

    pushOpPosts(page1Parsed.posts);

    let usedUnfilteredFallback = false;

    if (unfilteredTotalPages > 1) {
      if (opAuthorId) {
        const showPage1Path = `/thread/${encodeURIComponent(threadId)}?show=${encodeURIComponent(opAuthorId)}`;
        const showPage1Res = await fetchFromSite(vault, 'chromaso', showPage1Path).catch(() => null);
        if (showPage1Res && !showPage1Res.isChallenge && showPage1Res.status === 200) {
          const showPage1Parsed = parsePostsFromThreadHtml(showPage1Res.text);
          pushOpPosts(showPage1Parsed.posts);

          const showTotalPages = Math.min(30, Math.max(1, showPage1Parsed.totalPages));
          if (showTotalPages > 1) {
            const remainingShow = Array.from({ length: showTotalPages - 1 }, (_, i) => i + 2);
            const SHOW_BATCH = 6;
            for (let i = 0; i < remainingShow.length; i += SHOW_BATCH) {
              const batch = remainingShow.slice(i, i + SHOW_BATCH);
              const settled = await Promise.all(
                batch.map(async (sp) => {
                  const spPath = `/thread/${encodeURIComponent(threadId)}/+${(sp - 1) * 20}?show=${encodeURIComponent(opAuthorId)}`;
                  const spRes = await fetchFromSite(vault, 'chromaso', spPath, {
                    timeoutMs: 8000,
                  }).catch(() => null);
                  if (!spRes || spRes.isChallenge || spRes.status !== 200) return null;
                  return parsePostsFromThreadHtml(spRes.text);
                })
              );
              for (const parsedShow of settled) {
                if (parsedShow) pushOpPosts(parsedShow.posts);
              }
            }
          }
        } else {
          usedUnfilteredFallback = true;
        }
      } else {
        usedUnfilteredFallback = true;
      }

      if (usedUnfilteredFallback) {
        const fallbackLimit = Math.min(unfilteredTotalPages, 25);
        const restPages = Array.from({ length: fallbackLimit - 1 }, (_, i) => i + 2);
        const FB_BATCH = 8;
        for (let i = 0; i < restPages.length; i += FB_BATCH) {
          const batch = restPages.slice(i, i + FB_BATCH);
          const settled = await Promise.all(
            batch.map(async (pNum) => {
              const pRes = await fetchFromSite(
                vault,
                'chromaso',
                buildUnfilteredThreadPath(threadId, pNum),
                { timeoutMs: 8000 }
              ).catch(() => null);
              if (!pRes || pRes.isChallenge || pRes.status !== 200) return null;
              return parsePostsFromThreadHtml(pRes.text);
            })
          );
          for (const item of settled) {
            if (item) pushOpPosts(item.posts);
          }
        }
      }
    }

    // Delete quote-replies & placeholder bumps
    const nonQuoteNonPlaceholder = allOpPosts.filter(
      (p) => !p.hasQuoteCite && !isPlaceholderOpPost(p)
    );
    const filteredQuoteReplyCount = allOpPosts.filter((p) => p.hasQuoteCite).length;

    let survivingPosts = nonQuoteNonPlaceholder;
    if (survivingPosts.length === 0) {
      const nonPlaceholder = allOpPosts.filter((p) => !isPlaceholderOpPost(p));
      const fallbackPool = nonPlaceholder.length > 0 ? nonPlaceholder : allOpPosts;
      survivingPosts = fallbackPool.map((p) =>
        p.ownParagraphs.length > 0 ? p : { ...p, ownParagraphs: p.paragraphs }
      );
    }

    const { chapters, mode } = buildChaptersFromOpPosts(survivingPosts);

    const resolved: ThreadResolvedIndex = {
      title: stripHtmlToText(page1Parsed.title, 'M系镜像主题帖'),
      tags: page1Parsed.tags,
      opAuthor: stripHtmlToText(opAuthor, '社区作者'),
      opAuthorId,
      unfilteredTotalPages,
      page1Comments,
      summaryText,
      updatedAt: opPost?.createdAt,
      chapters,
      chapterSourceMode: mode,
      filteredQuoteReplyCount,
      expiresAt: Date.now() + THREAD_WORDCOUNT_TTL_MS,
    };

    setBoundedThreadIndexCache(cacheKey, resolved);
    return resolved;
  })();

  inFlightThreadIndex.set(cacheKey, buildPromise);
  try {
    return await buildPromise;
  } finally {
    inFlightThreadIndex.delete(cacheKey);
  }
}

export async function getChromasoThreadDetail(
  vault: UserSessionVault,
  threadId: string,
  page = 1
): Promise<UnifiedBookDetail> {
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  let index: ThreadResolvedIndex;
  try {
    index = await getOrBuildChromasoThreadIndex(vault, threadId);
  } catch (err) {
    if (err instanceof ChromasoChallengeError) {
      throw new Error(err.message);
    }
    throw err;
  }

  let comments = index.page1Comments;
  let commentsHasMore = index.unfilteredTotalPages > 1;
  if (page > 1) {
    const commentRes = await getChromasoComments(vault, threadId, page);
    comments = commentRes.comments;
    commentsHasMore = commentRes.hasMore;
  }

  const baseShowPath = index.opAuthorId
    ? `/thread/${encodeURIComponent(threadId)}?show=${encodeURIComponent(index.opAuthorId)}`
    : `/thread/${encodeURIComponent(threadId)}`;

  const chapters: UnifiedChapterSummary[] = index.chapters.map((entry) => ({
    id: entry.chapterId,
    index: entry.index,
    title: entry.title,
    wordCount: entry.wordCount > 0 ? entry.wordCount : undefined,
    author: index.opAuthor,
    sourcePath: `${baseShowPath}#${entry.firstPostId}`,
  }));

  const book: UnifiedBook = {
    id: threadId,
    source: 'chromaso',
    sourceName: 'M系镜像',
    title: index.title,
    author: index.opAuthor,
    authorId: index.opAuthorId,
    category: 'M系镜像',
    tags: index.tags,
    summary: index.summaryText.slice(0, 260),
    chapterCount: chapters.length,
    updatedAt: index.updatedAt,
    sourcePath: `/thread/${threadId}`,
    externalUrl: `${origin}/thread/${threadId}`,
  };

  return {
    book,
    chapters,
    comments,
    commentsTotal: comments.length,
    commentsHasMore,
    totalPages: chapters.length,
    currentPage: page,
    authorOnlySupported: true,
    canComment: true,
  };
}

export async function getChromasoComments(
  vault: UserSessionVault,
  threadId: string,
  page = 1
): Promise<{
  comments: UnifiedComment[];
  total: number;
  page: number;
  hasMore: boolean;
}> {
  const origin = getSiteOrigin(vault.chromaso.baseUrl);
  const authMarker =
    vault.chromaso.loggedInUser ||
    (Object.keys(vault.chromaso.cookies).length > 0 ? 'cookie' : 'anon');
  const cachedIndex = threadResolvedIndexCache.get(`${origin}:${threadId}:${authMarker}`);
  const offset = (page - 1) * 20;
  const path = buildUnfilteredThreadPath(threadId, page);

  const needPage1 = page > 1 && (!cachedIndex || cachedIndex.expiresAt <= Date.now());
  const [res, page1Res] = await Promise.all([
    fetchFromSite(vault, 'chromaso', path),
    needPage1 ? fetchFromSite(vault, 'chromaso', buildUnfilteredThreadPath(threadId, 1)) : Promise.resolve(null),
  ]);

  if (res.isChallenge || res.status !== 200) {
    return { comments: [], total: 0, page, hasMore: false };
  }

  const parsed = parsePostsFromThreadHtml(res.text);
  const page1Parsed = page1Res ? parsePostsFromThreadHtml(page1Res.text) : page === 1 ? parsed : null;
  const opAuthor =
    cachedIndex && cachedIndex.expiresAt > Date.now()
      ? cachedIndex.opAuthor
      : page1Parsed?.posts[0]?.author || '社区作者';
  const opAuthorId =
    cachedIndex && cachedIndex.expiresAt > Date.now()
      ? cachedIndex.opAuthorId
      : page1Parsed?.showAuthorId || page1Parsed?.posts[0]?.authorId;

  const comments = toNonOpComments(parsed.posts, opAuthor, opAuthorId, offset);

  return {
    comments,
    total: comments.length,
    page,
    hasMore: page < parsed.totalPages,
  };
}

function resolveChapterEntry(
  chapters: ChromasoChapterEntry[],
  chapterId: string
): ChromasoChapterEntry | null {
  if (chapters.length === 0) return null;

  const chMatch = chapterId.match(/^ch-(\d+)$/);
  if (chMatch) {
    const idx = Math.max(0, Math.min(chapters.length - 1, parseInt(chMatch[1], 10) - 1));
    return chapters[idx];
  }

  // Legacy bookmark compatibility (`orig-page-N`, `author-page-N`, `page-N`)
  const legacyMatch = chapterId.match(/^(?:orig-page|author-page|page)-(\d+)$/);
  if (legacyMatch) {
    const idx = Math.max(0, Math.min(chapters.length - 1, parseInt(legacyMatch[1], 10) - 1));
    return chapters[idx];
  }

  return chapters[0];
}

export async function getChromasoChapter(
  vault: UserSessionVault,
  threadId: string,
  chapterId: string,
  authorOnly = true,
  _direction: 'next' | 'prev' = 'next'
): Promise<UnifiedChapterContent> {
  let index: ThreadResolvedIndex;
  try {
    index = await getOrBuildChromasoThreadIndex(vault, threadId);
  } catch (err) {
    if (err instanceof ChromasoChallengeError) {
      return {
        source: 'chromaso',
        bookId: threadId,
        bookTitle: 'M系镜像',
        chapterId,
        title: '需要验证',
        author: '',
        paragraphs: [],
        comments: [],
        sourcePath: buildUnfilteredThreadPath(threadId, 1),
        canRead: false,
        challengeRequired: true,
      };
    }
    throw err;
  }

  const entry = resolveChapterEntry(index.chapters, chapterId);
  if (!entry) {
    return {
      source: 'chromaso',
      bookId: threadId,
      bookTitle: index.title,
      chapterId,
      title: '第一章',
      author: index.opAuthor,
      authorId: index.opAuthorId,
      paragraphs: [],
      comments: [],
      sourcePath: buildUnfilteredThreadPath(threadId, 1),
      canRead: false,
      authorOnlyMode: authorOnly,
      lockReason: '该章节暂无作者正文内容，可能需要登录 M系镜像 账号查看。',
    };
  }

  const entryIdx = index.chapters.indexOf(entry);
  const prevChapterId = entryIdx > 0 ? index.chapters[entryIdx - 1].chapterId : null;
  const nextChapterId =
    entryIdx >= 0 && entryIdx < index.chapters.length - 1
      ? index.chapters[entryIdx + 1].chapterId
      : null;

  const comments = !authorOnly ? index.page1Comments : [];
  const commentsHasMore = !authorOnly ? index.unfilteredTotalPages > 1 : false;

  const baseShowPath = index.opAuthorId
    ? `/thread/${encodeURIComponent(threadId)}?show=${encodeURIComponent(index.opAuthorId)}`
    : `/thread/${encodeURIComponent(threadId)}`;

  return {
    source: 'chromaso',
    bookId: threadId,
    bookTitle: index.title,
    chapterId: entry.chapterId,
    title: entry.title,
    author: index.opAuthor,
    authorId: index.opAuthorId,
    publishedAt: entry.publishedAt || index.updatedAt,
    wordCount: entry.wordCount > 0 ? entry.wordCount : undefined,
    paragraphs: entry.paragraphs,
    prevChapterId,
    nextChapterId,
    comments,
    commentsTotal: comments.length,
    commentsHasMore,
    sourcePath: `${baseShowPath}#${entry.firstPostId}`,
    canRead: entry.paragraphs.length > 0,
    authorOnlyMode: authorOnly,
    filteredReplyCount: index.filteredQuoteReplyCount,
    lockReason:
      entry.paragraphs.length === 0
        ? '该章节暂无作者正文内容，可能需要登录 M系镜像 账号查看。'
        : undefined,
  };
}
