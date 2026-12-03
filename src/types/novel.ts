export type SiteId = 'pixiv' | 'chromaso' | 'alicesw';

export type ActiveTab = 'home' | SiteId | 'bookshelf';
export type ViewMode = 'native' | 'original';

export interface BookTag {
  id?: string;
  name: string;
  usageCount?: number;
}

export interface SiteCategory {
  id: string;
  name: string;
}

export interface UnifiedBook {
  id: string;
  source: SiteId;
  sourceName: string;
  workType?: 'novel' | 'illust' | 'manga';
  title: string;
  author: string;
  authorId?: string;
  category: string;
  categoryId?: string;
  tags: BookTag[];
  summary: string;
  coverUrl?: string;
  wordCount?: number;
  chapterCount?: number;
  pageCount?: number;
  replyCount?: number;
  favoriteCount?: number;
  viewCount?: number;
  isFinished?: boolean;
  updatedAt?: string;
  seriesId?: string;
  seriesTitle?: string;
  aiType?: number;
  isOriginal?: boolean;
  bookmarkRestrict?: 'show' | 'hide';
  bookmarkTags?: string[];
  sourcePath: string;
  externalUrl: string;
  extraMeta?: Record<string, string | number | boolean>;
}

export interface UnifiedChapterSummary {
  id: string;
  index: number;
  title: string;
  wordCount?: number;
  publishedAt?: string;
  author?: string;
  isFree?: boolean;
  sourcePath: string;
}

export interface UnifiedComment {
  id: string;
  author: string;
  authorId?: string;
  avatarUrl?: string;
  createdAt: string;
  floor?: number;
  contentHtml: string;
  votes?: number;
  isOp?: boolean;
  replyCount?: number;
  hasReplies?: boolean;
  editable?: boolean;
  parentId?: string;
}

export type NovelContentBlock =
  | { type: 'text'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'image'; url: string; caption?: string; illustId?: string };

export interface UnifiedBookDetail {
  book: UnifiedBook;
  chapters: UnifiedChapterSummary[];
  comments: UnifiedComment[];
  commentsTotal?: number;
  commentsHasMore?: boolean;
  totalPages?: number;
  currentPage?: number;
  canComment?: boolean;
  inCloudBookshelf?: boolean;
  bookmarkRestrict?: 'show' | 'hide';
  bookmarkTags?: string[];
  isLiked?: boolean;
  isFollowedAuthor?: boolean;
  seriesId?: string;
  seriesTitle?: string;
  isWatchedSeries?: boolean;
  xRestrict?: number;
  aiType?: number;
  isOriginal?: boolean;
  authorOnlySupported?: boolean;
  requiresLogin?: boolean;
  challengeRequired?: boolean;
  challengeMessage?: string;
}

export interface UnifiedChapterContent {
  source: SiteId;
  bookId: string;
  bookTitle: string;
  chapterId: string;
  title: string;
  author: string;
  authorId?: string;
  publishedAt?: string;
  wordCount?: number;
  paragraphs: string[];
  contentBlocks?: NovelContentBlock[];
  richHtml?: string;
  authorNotes?: string;
  prevChapterId?: string | null;
  nextChapterId?: string | null;
  comments: UnifiedComment[];
  commentsTotal?: number;
  commentsHasMore?: boolean;
  sourcePath: string;
  canRead: boolean;
  isLiked?: boolean;
  inCloudBookshelf?: boolean;
  bookmarkRestrict?: 'show' | 'hide';
  bookmarkTags?: string[];
  isFollowedAuthor?: boolean;
  seriesId?: string;
  seriesTitle?: string;
  isWatchedSeries?: boolean;
  authorOnlyMode?: boolean;
  filteredReplyCount?: number;
  skippedPages?: number[];
  lockReason?: string;
  requiresLogin?: boolean;
  challengeRequired?: boolean;
}

export interface BrowseSection {
  id: string;
  title: string;
  subtitle?: string;
  items: UnifiedBook[];
}

export interface SiteBrowseResponse {
  source: SiteId;
  sourceName: string;
  boardLabel: string;
  items: UnifiedBook[];
  sections?: BrowseSection[];
  relatedTags?: BookTag[];
  page: number;
  total?: number;
  tagExactTotal?: number;
  totalIsEstimate?: boolean;
  totalPages?: number;
  hasMore: boolean;
  upstreamTotal?: number;
  capLimit?: number;
  capReason?: string;
  filteredOutCount?: number;
  appliedMinWords?: number;
  emptyHint?: string;
  boards: Array<{ id: string; label: string }>;
  requiresLogin?: boolean;
  challengeRequired?: boolean;
  challengeMessage?: string;
  error?: string;
}

export interface SiteMetaResponse {
  source: SiteId;
  categories: SiteCategory[];
  hotTags: BookTag[];
  totalTagCount: number;
  boards: Array<{ id: string; label: string }>;
  sortOptions: Array<{ id: string; label: string }>;
}

export interface TagCatalogResponse {
  source: SiteId;
  tags: BookTag[];
  total: number;
  page: number;
  hasMore: boolean;
  sort: string;
}

export interface RankingAuthor {
  rank: number;
  id: string;
  name: string;
  avatarUrl?: string;
  bio?: string;
  topBookTitle?: string;
  topBookId?: string;
}

export interface RankingsResponse {
  source: SiteId;
  tab: string;
  period: string;
  workType?: 'novel' | 'illust';
  appliedPeriod?: string;
  supportedPeriods?: Array<'day' | 'week' | 'month' | 'total'>;
  page?: number;
  total?: number;
  totalPages?: number;
  hasMore?: boolean;
  books: UnifiedBook[];
  authors: RankingAuthor[];
  requiresLogin?: boolean;
  message?: string;
}

export interface CommunityPost {
  id: string;
  author: string;
  authorId?: string;
  avatarUrl?: string;
  content: string;
  images: string[];
  createdAt: string;
  likeCount: number;
  commentCount: number;
  isLiked?: boolean;
  relatedBook?: UnifiedBook;
}

export interface CommunityPostsResponse {
  source: SiteId;
  posts: CommunityPost[];
  page: number;
  hasMore: boolean;
}

export interface AuthorSeriesSummary {
  id: string;
  workType: 'novel' | 'manga';
  title: string;
  caption?: string;
  count?: number;
  coverUrl?: string;
}

export interface AuthorProfileResponse {
  source: SiteId;
  id: string;
  name: string;
  avatarUrl?: string;
  bio?: string;
  badges?: string[];
  isFollowed?: boolean;
  followRestrict?: 'show' | 'hide';
  works: UnifiedBook[];
  illusts?: UnifiedBook[];
  series?: AuthorSeriesSummary[];
  requiresLogin?: boolean;
  message?: string;
}

export interface PixivIllustPage {
  page: number;
  thumbUrl?: string;
  regularUrl: string;
  originalUrl: string;
  width?: number;
  height?: number;
}

export interface PixivIllustDetail {
  id: string;
  title: string;
  illustType: 0 | 1 | 2;
  author: string;
  authorId: string;
  authorAvatar?: string;
  isFollowedAuthor?: boolean;
  descriptionHtml: string;
  tags: BookTag[];
  pageCount: number;
  pages: PixivIllustPage[];
  bookmarkCount: number;
  likeCount: number;
  viewCount: number;
  commentCount: number;
  xRestrict: number;
  aiType?: number;
  isOriginal?: boolean;
  createdAt?: string;
  inCloudBookshelf: boolean;
  bookmarkId?: string;
  bookmarkRestrict?: 'show' | 'hide';
  bookmarkTags?: string[];
  isLiked: boolean;
  seriesId?: string;
  seriesTitle?: string;
  externalUrl: string;
  comments: UnifiedComment[];
  commentsTotal?: number;
  commentsHasMore: boolean;
  requiresLogin?: boolean;
  challengeMessage?: string;
}

export interface PixivSeriesDetail {
  id: string;
  workType: 'novel' | 'manga';
  title: string;
  caption: string;
  coverUrl?: string;
  author: string;
  authorId: string;
  authorAvatar?: string;
  totalCount: number;
  totalWords?: number;
  readingTimeMinutes?: number;
  tags: BookTag[];
  xRestrict?: number;
  isWatched: boolean;
  isFinished?: boolean;
  updatedAt?: string;
  works: UnifiedBook[];
  chapters: UnifiedChapterSummary[];
  externalUrl: string;
  hasMore?: boolean;
  requiresLogin?: boolean;
  message?: string;
}

export interface PixivWatchlistItem {
  id: string;
  workType: 'novel' | 'manga';
  title: string;
  author: string;
  authorId?: string;
  coverUrl?: string;
  latestWorkTitle?: string;
  latestWorkId?: string;
  publishedContentCount?: number;
  updatedAt?: string;
  isWatched: boolean;
  hasUpdate?: boolean;
  externalUrl: string;
}

export interface PixivFollowedUser {
  userId: string;
  userName: string;
  avatarUrl?: string;
  bio?: string;
  isFollowed: boolean;
  restrict: 'show' | 'hide';
  recentWorks: UnifiedBook[];
}

export interface PixivBookmarkTagItem {
  tag: string;
  count: number;
}

export interface SiteFilterState {
  board: string;
  categoryId?: string;
  categoryName?: string;
  tagId?: string;
  tagName?: string;
  tagMatchMode?: 'broad' | 'exact';
  searchScope?: 'all' | 'board';
  status?: 'all' | 'ongoing' | 'finished';
  originalOnly?: boolean;
  workLang?: 'all' | 'zh-cn';
  ageMode?: 'all' | 'safe' | 'r18';
  sort?: string;
  q?: string;
  minWords?: number;
  page: number;
  // Pixiv discover & search specific filters (strictly isolated to discover)
  workType?: 'novel' | 'illust';
  discoverFeed?: 'catalog' | 'new' | 'recommend' | 'featured';
  searchMode?: 'all' | 's_tag' | 's_tag_full' | 's_tc';
  lengthPreset?: 'all' | 'short' | 'medium' | 'long' | 'epic' | 'custom';
  tlt?: number;
  tgt?: number;
  bookmarkThreshold?: '' | '100users入り' | '500users入り' | '1000users入り' | '5000users入り' | '10000users入り';
  originalFilter?: 'all' | 'original' | 'fanfic';
  aiFilter?: 'all' | 'hide_ai';
  dateRange?: 'all' | '1d' | '7d' | '30d' | '1y' | 'custom';
  scd?: string;
  ecd?: string;
}

export interface SiteSearchResult {
  source: SiteId;
  sourceName: string;
  items: UnifiedBook[];
  total?: number;
  totalIsEstimate?: boolean;
  hasMore?: boolean;
  requiresLogin?: boolean;
  challengeRequired?: boolean;
  error?: string;
}

export interface SiteSessionStatus {
  source: SiteId;
  name: string;
  baseUrl: string;
  defaultBaseUrl: string;
  hasCookies: boolean;
  cookieCount: number;
  hasCustomUserAgent: boolean;
  userAgent: string;
  loggedInUser: string | null;
  pixivUserId?: string | null;
}

export interface AccountLikeItem {
  id: string;
  kind: 'book' | 'post' | 'thread';
  source: SiteId;
  sourceName: string;
  title: string;
  author: string;
  authorId?: string;
  excerpt: string;
  createdAt?: string;
  book?: UnifiedBook;
}

export interface AccountSyncResponse {
  collections: UnifiedBook[];
  likes: AccountLikeItem[];
  siteStates: Array<{
    source: SiteId;
    sourceName: string;
    loggedIn: boolean;
    loggedInUser: string | null;
    collectionCount: number;
    likeCount: number;
    note?: string;
  }>;
}

export interface BookshelfEntry {
  key: string;
  book: UnifiedBook;
  lastChapterId?: string;
  lastChapterTitle?: string;
  scrollPercent?: number;
  addedAt: number;
  lastReadAt: number;
  updatedAt?: number;
  inBookshelf: boolean;
  liked?: boolean;
  deleted?: boolean;
}

export interface ReaderSettings {
  theme: 'light' | 'dark';
  fontFamily: 'serif' | 'sans';
  fontSize: number;
  lineHeight: number;
  columnWidth: 'narrow' | 'medium' | 'wide';
  chromasoAuthorOnly: boolean;
}

export interface CloudSyncStatus {
  configured: boolean;
  connected: boolean;
  tableReady: boolean;
  lastSyncedAt: number | null;
  error?: string;
}
