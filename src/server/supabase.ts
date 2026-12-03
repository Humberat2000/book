import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SiteId, UnifiedBook } from './types.ts';

export interface StoredSiteSession {
  site: SiteId;
  baseUrl: string;
  cookies: Record<string, string>;
  bearerToken?: string;
  userAgent: string;
  loggedInUser: string | null;
  pixivUserId?: string;
  pixivCsrfToken?: string;
  updatedAt: number;
}

export interface StoredBookshelfEntry {
  key: string;
  book: UnifiedBook;
  lastChapterId?: string;
  lastChapterTitle?: string;
  scrollPercent?: number;
  addedAt: number;
  lastReadAt: number;
  updatedAt: number;
  inBookshelf: boolean;
  liked?: boolean;
  deleted?: boolean;
}

export interface StoredReaderSettings {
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

const DEFAULT_READER_SETTINGS: StoredReaderSettings = {
  theme: 'light',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.85,
  columnWidth: 'medium',
  chromasoAuthorOnly: true,
};

let cachedClient: SupabaseClient | null | undefined;
let cachedEnvSignature = '';
let invalidCredentialSignature = '';
let lastSuccessfulSyncAt: number | null = null;
let lastKnownTableReady = false;
let lastConfigError: string | undefined;

// In-memory single-owner fallback so multi-device sharing works even before Supabase env vars are set
const memoryBookshelf = new Map<string, StoredBookshelfEntry>();
let memorySettings: { settings: StoredReaderSettings; updatedAt: number } | null = null;

function cleanEnvValue(raw: string | undefined, varName: string): string {
  let val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith(`${varName}=`)) {
    val = val.slice(varName.length + 1).trim();
  }
  val = val.replace(/^['"`]+|['"`]+$/g, '').trim();
  // Remove accidental whitespace/newlines introduced when copying from browser UI
  val = val.replace(/\s+/g, '');
  return val;
}

function normalizeSupabaseUrl(raw: string | undefined): { url: string; error?: string } {
  let cleaned = cleanEnvValue(raw, 'SUPABASE_URL').replace(/\/+$/, '');
  if (!cleaned) return { url: '' };

  // Handle accidental Supabase dashboard URL paste: https://supabase.com/dashboard/project/<ref>
  const dashMatch = cleaned.match(/^https?:\/\/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashMatch?.[1]) {
    return { url: `https://${dashMatch[1]}.supabase.co` };
  }

  // Handle bare domain without scheme (e.g. xxxx.supabase.co)
  if (!/^https?:\/\//i.test(cleaned) && /^[a-z0-9.-]+\.supabase\.co/i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { url: '', error: 'SUPABASE_URL 格式无效，请填写以 https:// 开头的 Supabase Project URL。' };
    }
    // Handle accidental direct Postgres host db.<ref>.supabase.co
    const dbHostMatch = parsed.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (dbHostMatch?.[1]) {
      return { url: `https://${dbHostMatch[1]}.supabase.co` };
    }
    return { url: parsed.origin };
  } catch {
    return { url: '', error: 'SUPABASE_URL 格式无效，请填写完整的 Supabase Project URL（如 https://xxxx.supabase.co）。' };
  }
}

function validateSupabaseKeyShape(url: string, rawKey: string | undefined): { key: string; error?: string } {
  let key = cleanEnvValue(rawKey, 'SUPABASE_SERVICE_ROLE_KEY');
  key = key.replace(/^bearer\s*/i, '').trim();
  if (!key) return { key: '' };

  if (key.startsWith('sbp_')) {
    return {
      key: '',
      error:
        '检测到填写的是 Supabase 账户级 Access Token (sbp_...)。请前往 Supabase 项目的 Project Settings → API Keys，复制 Secret key (sb_secret_...) 或 legacy service_role 密钥。',
    };
  }
  if (key.startsWith('sb_publishable_')) {
    return {
      key: '',
      error:
        '检测到填写的是 Publishable 公钥 (sb_publishable_...)，无法读写受保护的数据表。请改用 Secret key (sb_secret_...) 或 legacy service_role 密钥。',
    };
  }
  if (key.startsWith('eyJ')) {
    const parts = key.split('.');
    if (parts.length !== 3) {
      return {
        key: '',
        error: 'SUPABASE_SERVICE_ROLE_KEY 格式不完整，请重新完整复制 service_role 或 Secret key。',
      };
    }
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { role?: string; ref?: string };
      if (payload.role === 'anon') {
        return {
          key: '',
          error:
            '检测到填写的是 anon 公钥，请改用拥有服务端读写权限的 service_role 密钥或 Secret key (sb_secret_...)。',
        };
      }
      if (payload.ref && url) {
        try {
          const host = new URL(url).hostname.toLowerCase();
          if (host.endsWith('.supabase.co') && !host.startsWith(`${payload.ref.toLowerCase()}.`)) {
            return {
              key: '',
              error: 'SUPABASE_SERVICE_ROLE_KEY 所属项目与 SUPABASE_URL 不一致，请确认两者来自同一个 Supabase 项目。',
            };
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // let Supabase server validate opaque tokens
    }
    return { key };
  }
  if (!key.startsWith('sb_secret_')) {
    return {
      key: '',
      error:
        'SUPABASE_SERVICE_ROLE_KEY 格式无效（请勿填写数据库密码或 JWT Secret）。请前往 Supabase Project Settings → API Keys 复制 Secret key (sb_secret_...) 或 legacy service_role 密钥 (eyJ...)。',
    };
  }
  return { key };
}

function readSupabaseConfig(): { url: string; key: string } | null {
  const urlCheck = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const keyCheck = validateSupabaseKeyShape(urlCheck.url, process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (urlCheck.error) {
    lastConfigError = urlCheck.error;
    return null;
  }
  if (keyCheck.error) {
    lastConfigError = keyCheck.error;
    return null;
  }
  if (!urlCheck.url || !keyCheck.key) {
    lastConfigError = undefined;
    return null;
  }
  return { url: urlCheck.url, key: keyCheck.key };
}

export function isSupabaseConfigured(): boolean {
  return readSupabaseConfig() !== null;
}

function getClient(options?: { bypassInvalidCache?: boolean }): SupabaseClient | null {
  const cfg = readSupabaseConfig();
  if (!cfg) {
    cachedClient = null;
    cachedEnvSignature = '';
    invalidCredentialSignature = '';
    return null;
  }
  const sig = `${cfg.url}|${cfg.key}`;
  if (!options?.bypassInvalidCache && invalidCredentialSignature === sig) {
    return null;
  }
  if (cachedClient && cachedEnvSignature === sig) {
    return cachedClient;
  }
  cachedEnvSignature = sig;
  invalidCredentialSignature = '';
  lastConfigError = undefined;
  cachedClient = createClient(cfg.url, cfg.key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: string; message?: string };
  const code = String(errObj.code || '');
  const msg = String(errObj.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

function recordSupabaseError(_context: string, error: unknown): void {
  const msg =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message || '')
      : String(error || '');
  if (isMissingTableError(error)) {
    lastKnownTableReady = false;
    lastConfigError = '已连接 Supabase，但尚未运行建表 SQL（缺少 moyun_site_sessions / moyun_bookshelf / moyun_settings 表）。';
    return;
  }
  if (/invalid api key/i.test(msg)) {
    lastKnownTableReady = false;
    invalidCredentialSignature = cachedEnvSignature;
    lastConfigError =
      'Supabase 返回 Invalid API key：请检查 Secrets 中的 SUPABASE_SERVICE_ROLE_KEY 是否为该项目的 Secret key (sb_secret_...) 或 legacy service_role 密钥（勿填 anon 公钥或 sbp_ 账户令牌），并确认与 SUPABASE_URL 属于同一个项目。';
    return;
  }
  lastConfigError = msg ? `Supabase 连接异常：${msg}` : 'Supabase 连接异常';
}

export function sanitizeBookshelfEntry(raw: unknown): StoredBookshelfEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const key = typeof r.key === 'string' ? r.key.trim().slice(0, 180) : '';
  if (!key) return null;

  const rawBook = r.book;
  if (!rawBook || typeof rawBook !== 'object') return null;
  const b = rawBook as Record<string, unknown>;
  const source = b.source === 'alicesw' || b.source === 'chromaso' || b.source === 'pixiv' ? b.source : null;
  const id = typeof b.id === 'string' ? b.id.trim().slice(0, 140) : '';
  const title = typeof b.title === 'string' ? b.title.trim().slice(0, 300) : '';
  if (!source || !id || !title) return null;

  const safeBook: UnifiedBook = {
    id,
    source,
    sourceName: typeof b.sourceName === 'string' ? b.sourceName.slice(0, 60) : source,
    workType:
      b.workType === 'illust' || b.workType === 'manga' || b.workType === 'novel'
        ? b.workType
        : undefined,
    title,
    author: typeof b.author === 'string' ? b.author.slice(0, 160) : '未知作者',
    authorId: typeof b.authorId === 'string' ? b.authorId.slice(0, 120) : undefined,
    category: typeof b.category === 'string' ? b.category.slice(0, 120) : '',
    categoryId: typeof b.categoryId === 'string' ? b.categoryId.slice(0, 80) : undefined,
    tags: Array.isArray(b.tags)
      ? b.tags
          .slice(0, 24)
          .filter((t): t is { id?: string; name: string; usageCount?: number } =>
            Boolean(t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string')
          )
          .map((t) => ({
            ...(typeof t.id === 'string' ? { id: t.id.slice(0, 80) } : {}),
            name: t.name.slice(0, 80),
            ...(typeof t.usageCount === 'number' && Number.isFinite(t.usageCount)
              ? { usageCount: t.usageCount }
              : {}),
          }))
      : [],
    summary: typeof b.summary === 'string' ? b.summary.slice(0, 800) : '',
    coverUrl: typeof b.coverUrl === 'string' ? b.coverUrl.slice(0, 500) : undefined,
    wordCount: typeof b.wordCount === 'number' && Number.isFinite(b.wordCount) ? b.wordCount : undefined,
    chapterCount:
      typeof b.chapterCount === 'number' && Number.isFinite(b.chapterCount) ? b.chapterCount : undefined,
    pageCount: typeof b.pageCount === 'number' && Number.isFinite(b.pageCount) ? b.pageCount : undefined,
    replyCount: typeof b.replyCount === 'number' && Number.isFinite(b.replyCount) ? b.replyCount : undefined,
    favoriteCount:
      typeof b.favoriteCount === 'number' && Number.isFinite(b.favoriteCount) ? b.favoriteCount : undefined,
    viewCount: typeof b.viewCount === 'number' && Number.isFinite(b.viewCount) ? b.viewCount : undefined,
    isFinished: typeof b.isFinished === 'boolean' ? b.isFinished : undefined,
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt.slice(0, 80) : undefined,
    seriesId: typeof b.seriesId === 'string' ? b.seriesId.slice(0, 80) : undefined,
    seriesTitle: typeof b.seriesTitle === 'string' ? b.seriesTitle.slice(0, 200) : undefined,
    aiType: typeof b.aiType === 'number' && Number.isFinite(b.aiType) ? b.aiType : undefined,
    isOriginal: typeof b.isOriginal === 'boolean' ? b.isOriginal : undefined,
    bookmarkRestrict: b.bookmarkRestrict === 'hide' || b.bookmarkRestrict === 'show' ? b.bookmarkRestrict : undefined,
    bookmarkTags: Array.isArray(b.bookmarkTags)
      ? b.bookmarkTags.filter((x): x is string => typeof x === 'string').slice(0, 12).map((x) => x.slice(0, 60))
      : undefined,
    sourcePath: typeof b.sourcePath === 'string' ? b.sourcePath.slice(0, 400) : '',
    externalUrl: typeof b.externalUrl === 'string' ? b.externalUrl.slice(0, 500) : '',
  };

  const addedAt =
    typeof r.addedAt === 'number' && Number.isFinite(r.addedAt) && r.addedAt > 0
      ? Math.floor(r.addedAt)
      : Date.now();
  const lastReadAt =
    typeof r.lastReadAt === 'number' && Number.isFinite(r.lastReadAt) && r.lastReadAt > 0
      ? Math.floor(r.lastReadAt)
      : addedAt;
  const updatedAt =
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt > 0
      ? Math.floor(r.updatedAt)
      : lastReadAt;
  const rawScroll = typeof r.scrollPercent === 'number' && Number.isFinite(r.scrollPercent) ? r.scrollPercent : 0;
  const scrollPercent = Math.max(0, Math.min(100, Math.round(rawScroll)));

  return {
    key,
    book: safeBook,
    lastChapterId: typeof r.lastChapterId === 'string' ? r.lastChapterId.slice(0, 140) : undefined,
    lastChapterTitle: typeof r.lastChapterTitle === 'string' ? r.lastChapterTitle.slice(0, 240) : undefined,
    scrollPercent,
    addedAt,
    lastReadAt,
    updatedAt,
    inBookshelf: Boolean(r.inBookshelf),
    liked: Boolean(r.liked),
    deleted: Boolean(r.deleted),
  };
}

export function sanitizeReaderSettings(raw: unknown): StoredReaderSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_READER_SETTINGS };
  const r = raw as Record<string, unknown>;
  const fontSizeNum =
    typeof r.fontSize === 'number' && Number.isFinite(r.fontSize) ? Math.round(r.fontSize) : 18;
  const lineHeightNum =
    typeof r.lineHeight === 'number' && Number.isFinite(r.lineHeight)
      ? Math.round(r.lineHeight * 100) / 100
      : 1.85;
  return {
    theme: r.theme === 'dark' ? 'dark' : 'light',
    fontFamily: r.fontFamily === 'sans' ? 'sans' : 'serif',
    fontSize: Math.max(13, Math.min(28, fontSizeNum)),
    lineHeight: Math.max(1.3, Math.min(2.6, lineHeightNum)),
    columnWidth:
      r.columnWidth === 'narrow' || r.columnWidth === 'wide' ? r.columnWidth : 'medium',
    chromasoAuthorOnly: typeof r.chromasoAuthorOnly === 'boolean' ? r.chromasoAuthorOnly : true,
  };
}

export function mergeEntryPair(
  existing: StoredBookshelfEntry | undefined,
  incoming: StoredBookshelfEntry
): StoredBookshelfEntry {
  if (!existing) return incoming;
  const existingUpdated = existing.updatedAt || existing.lastReadAt || existing.addedAt || 0;
  const incomingUpdated = incoming.updatedAt || incoming.lastReadAt || incoming.addedAt || 0;
  const newer = incomingUpdated >= existingUpdated ? incoming : existing;
  const older = newer === incoming ? existing : incoming;

  // Keep latest reading position if active (not deleted)
  const latestRead =
    (incoming.lastReadAt || 0) >= (existing.lastReadAt || 0) ? incoming : existing;

  return {
    key: newer.key,
    book: newer.book,
    addedAt: Math.min(existing.addedAt || incoming.addedAt, incoming.addedAt || existing.addedAt),
    updatedAt: Math.max(existingUpdated, incomingUpdated),
    deleted: newer.deleted,
    inBookshelf: newer.deleted ? false : newer.inBookshelf,
    liked: newer.deleted ? false : newer.liked,
    lastChapterId: newer.deleted
      ? undefined
      : latestRead.lastChapterId ?? older.lastChapterId,
    lastChapterTitle: newer.deleted
      ? undefined
      : latestRead.lastChapterTitle ?? older.lastChapterTitle,
    scrollPercent: newer.deleted
      ? 0
      : latestRead.lastChapterId
        ? latestRead.scrollPercent ?? 0
        : older.scrollPercent ?? 0,
    lastReadAt: Math.max(existing.lastReadAt || 0, incoming.lastReadAt || 0),
  };
}

export async function loadSiteSessionsFromSupabase(): Promise<{
  tableReady: boolean;
  sessions: Partial<Record<SiteId, StoredSiteSession>>;
}> {
  const client = getClient();
  if (!client) {
    return { tableReady: false, sessions: {} };
  }
  try {
    const { data, error } = await client
      .from('moyun_site_sessions')
      .select('site, base_url, cookies, bearer_token, user_agent, logged_in_user, pixiv_user_id, pixiv_csrf_token, updated_at');

    if (error) {
      recordSupabaseError('Failed to load site sessions', error);
      return { tableReady: false, sessions: {} };
    }

    lastKnownTableReady = true;
    lastConfigError = undefined;
    lastSuccessfulSyncAt = Date.now();
    const out: Partial<Record<SiteId, StoredSiteSession>> = {};
    for (const row of data || []) {
      const rawSite = row.site;
      if (rawSite !== 'alicesw' && rawSite !== 'chromaso' && rawSite !== 'pixiv') continue;
      const site: SiteId = rawSite;
      const cookiesObj: Record<string, string> = {};
      if (row.cookies && typeof row.cookies === 'object' && !Array.isArray(row.cookies)) {
        for (const [k, v] of Object.entries(row.cookies as Record<string, unknown>)) {
          if (typeof k === 'string' && typeof v === 'string') {
            cookiesObj[k] = v;
          }
        }
      }
      out[site] = {
        site,
        baseUrl: typeof row.base_url === 'string' ? row.base_url : '',
        cookies: cookiesObj,
        bearerToken: typeof row.bearer_token === 'string' && row.bearer_token ? row.bearer_token : undefined,
        userAgent: typeof row.user_agent === 'string' ? row.user_agent : '',
        loggedInUser: typeof row.logged_in_user === 'string' && row.logged_in_user ? row.logged_in_user : null,
        pixivUserId: typeof row.pixiv_user_id === 'string' && row.pixiv_user_id ? row.pixiv_user_id : undefined,
        pixivCsrfToken:
          typeof row.pixiv_csrf_token === 'string' && row.pixiv_csrf_token ? row.pixiv_csrf_token : undefined,
        updatedAt: typeof row.updated_at === 'number' ? row.updated_at : Number(row.updated_at) || 0,
      };
    }
    return { tableReady: true, sessions: out };
  } catch (err) {
    recordSupabaseError('Unexpected error loading site sessions', err);
    return { tableReady: lastKnownTableReady, sessions: {} };
  }
}

export async function saveSiteSessionToSupabase(session: StoredSiteSession): Promise<boolean> {
  const client = getClient();
  if (!client) return false;
  try {
    const { error } = await client.from('moyun_site_sessions').upsert(
      {
        site: session.site,
        base_url: session.baseUrl,
        cookies: session.cookies,
        bearer_token: session.bearerToken || null,
        user_agent: session.userAgent,
        logged_in_user: session.loggedInUser || null,
        pixiv_user_id: session.pixivUserId || null,
        pixiv_csrf_token: session.pixivCsrfToken || null,
        updated_at: session.updatedAt || Date.now(),
      },
      { onConflict: 'site' }
    );
    if (error) {
      recordSupabaseError(`Failed to save ${session.site} session`, error);
      return false;
    }
    lastKnownTableReady = true;
    lastConfigError = undefined;
    lastSuccessfulSyncAt = Date.now();
    return true;
  } catch (err) {
    recordSupabaseError('Unexpected error saving site session', err);
    return false;
  }
}

export async function loadLibraryFromCloud(): Promise<{
  configured: boolean;
  tableReady: boolean;
  entries: StoredBookshelfEntry[];
  settings: StoredReaderSettings | null;
  settingsUpdatedAt: number;
  lastSyncedAt: number | null;
  error?: string;
}> {
  const configured = isSupabaseConfigured();
  const client = getClient();
  if (!client) {
    return {
      configured,
      tableReady: false,
      entries: Array.from(memoryBookshelf.values()).sort((a, b) => b.lastReadAt - a.lastReadAt),
      settings: memorySettings?.settings || null,
      settingsUpdatedAt: memorySettings?.updatedAt || 0,
      lastSyncedAt: lastSuccessfulSyncAt,
      ...(lastConfigError ? { error: lastConfigError } : {}),
    };
  }

  try {
    const [shelfRes, settingsRes] = await Promise.all([
      client
        .from('moyun_bookshelf')
        .select('book_key, book, in_bookshelf, liked, last_chapter_id, last_chapter_title, scroll_percent, added_at, last_read_at, updated_at, deleted')
        .order('last_read_at', { ascending: false }),
      client
        .from('moyun_settings')
        .select('settings, updated_at')
        .eq('id', 'default')
        .maybeSingle(),
    ]);

    if (shelfRes.error || settingsRes.error) {
      const err = shelfRes.error || settingsRes.error;
      recordSupabaseError('Failed to load library', err);
      return {
        configured: true,
        tableReady: false,
        entries: Array.from(memoryBookshelf.values()).sort((a, b) => b.lastReadAt - a.lastReadAt),
        settings: memorySettings?.settings || null,
        settingsUpdatedAt: memorySettings?.updatedAt || 0,
        lastSyncedAt: lastSuccessfulSyncAt,
        ...(lastConfigError ? { error: lastConfigError } : {}),
      };
    }

    lastKnownTableReady = true;
    lastConfigError = undefined;
    lastSuccessfulSyncAt = Date.now();

    const cloudEntries: StoredBookshelfEntry[] = [];
    for (const row of shelfRes.data || []) {
      const sanitized = sanitizeBookshelfEntry({
        key: row.book_key,
        book: row.book,
        inBookshelf: row.in_bookshelf,
        liked: row.liked,
        lastChapterId: row.last_chapter_id,
        lastChapterTitle: row.last_chapter_title,
        scrollPercent: row.scroll_percent,
        addedAt: Number(row.added_at) || 0,
        lastReadAt: Number(row.last_read_at) || 0,
        updatedAt: Number(row.updated_at) || 0,
        deleted: Boolean(row.deleted),
      });
      if (sanitized) {
        memoryBookshelf.set(sanitized.key, sanitized);
        cloudEntries.push(sanitized);
      }
    }

    let cloudSettings: StoredReaderSettings | null = null;
    let settingsUpdatedAt = 0;
    if (settingsRes.data) {
      cloudSettings = sanitizeReaderSettings(settingsRes.data.settings);
      settingsUpdatedAt = Number(settingsRes.data.updated_at) || 0;
      memorySettings = { settings: cloudSettings, updatedAt: settingsUpdatedAt };
    }

    return {
      configured: true,
      tableReady: true,
      entries: cloudEntries,
      settings: cloudSettings,
      settingsUpdatedAt,
      lastSyncedAt: lastSuccessfulSyncAt,
    };
  } catch (err) {
    recordSupabaseError('Unexpected error loading library', err);
    return {
      configured: true,
      tableReady: lastKnownTableReady,
      entries: Array.from(memoryBookshelf.values()).sort((a, b) => b.lastReadAt - a.lastReadAt),
      settings: memorySettings?.settings || null,
      settingsUpdatedAt: memorySettings?.updatedAt || 0,
      lastSyncedAt: lastSuccessfulSyncAt,
      ...(lastConfigError ? { error: lastConfigError } : {}),
    };
  }
}

export async function mergeAndSaveBookshelfEntries(
  rawEntries: unknown[]
): Promise<{
  ok: boolean;
  tableReady: boolean;
  mergedCount: number;
  lastSyncedAt: number | null;
}> {
  const sanitizedList: StoredBookshelfEntry[] = [];
  for (const item of rawEntries.slice(0, 500)) {
    const clean = sanitizeBookshelfEntry(item);
    if (clean) sanitizedList.push(clean);
  }

  if (sanitizedList.length === 0) {
    return {
      ok: true,
      tableReady: isSupabaseConfigured() ? lastKnownTableReady : false,
      mergedCount: 0,
      lastSyncedAt: lastSuccessfulSyncAt,
    };
  }

  const client = getClient();
  if (!client) {
    for (const item of sanitizedList) {
      memoryBookshelf.set(item.key, mergeEntryPair(memoryBookshelf.get(item.key), item));
    }
    return { ok: true, tableReady: false, mergedCount: sanitizedList.length, lastSyncedAt: null };
  }

  try {
    const keys = sanitizedList.map((e) => e.key);
    const { data: existingRows, error: fetchErr } = await client
      .from('moyun_bookshelf')
      .select('book_key, book, in_bookshelf, liked, last_chapter_id, last_chapter_title, scroll_percent, added_at, last_read_at, updated_at, deleted')
      .in('book_key', keys);

    if (fetchErr) {
      if (isMissingTableError(fetchErr)) lastKnownTableReady = false;
      for (const item of sanitizedList) {
        memoryBookshelf.set(item.key, mergeEntryPair(memoryBookshelf.get(item.key), item));
      }
      return { ok: false, tableReady: false, mergedCount: 0, lastSyncedAt: lastSuccessfulSyncAt };
    }

    const existingMap = new Map<string, StoredBookshelfEntry>();
    for (const row of existingRows || []) {
      const clean = sanitizeBookshelfEntry({
        key: row.book_key,
        book: row.book,
        inBookshelf: row.in_bookshelf,
        liked: row.liked,
        lastChapterId: row.last_chapter_id,
        lastChapterTitle: row.last_chapter_title,
        scrollPercent: row.scroll_percent,
        addedAt: Number(row.added_at) || 0,
        lastReadAt: Number(row.last_read_at) || 0,
        updatedAt: Number(row.updated_at) || 0,
        deleted: Boolean(row.deleted),
      });
      if (clean) existingMap.set(clean.key, clean);
    }

    const rowsToUpsert = sanitizedList.map((incoming) => {
      const merged = mergeEntryPair(existingMap.get(incoming.key), incoming);
      memoryBookshelf.set(merged.key, merged);
      return {
        book_key: merged.key,
        book: merged.book,
        in_bookshelf: merged.inBookshelf,
        liked: Boolean(merged.liked),
        last_chapter_id: merged.lastChapterId || null,
        last_chapter_title: merged.lastChapterTitle || null,
        scroll_percent: merged.scrollPercent || 0,
        added_at: merged.addedAt,
        last_read_at: merged.lastReadAt,
        updated_at: merged.updatedAt,
        deleted: Boolean(merged.deleted),
      };
    });

    const { error: upsertErr } = await client
      .from('moyun_bookshelf')
      .upsert(rowsToUpsert, { onConflict: 'book_key' });

    if (upsertErr) {
      recordSupabaseError('Failed to upsert bookshelf entries', upsertErr);
      return { ok: false, tableReady: lastKnownTableReady, mergedCount: 0, lastSyncedAt: lastSuccessfulSyncAt };
    }

    lastKnownTableReady = true;
    lastConfigError = undefined;
    lastSuccessfulSyncAt = Date.now();
    return {
      ok: true,
      tableReady: true,
      mergedCount: rowsToUpsert.length,
      lastSyncedAt: lastSuccessfulSyncAt,
    };
  } catch (err) {
    recordSupabaseError('Unexpected error merging bookshelf', err);
    return { ok: false, tableReady: lastKnownTableReady, mergedCount: 0, lastSyncedAt: lastSuccessfulSyncAt };
  }
}

export async function saveSettingsToCloud(
  rawSettings: unknown,
  rawUpdatedAt: unknown
): Promise<{
  ok: boolean;
  tableReady: boolean;
  settings: StoredReaderSettings;
  updatedAt: number;
}> {
  const cleanSettings = sanitizeReaderSettings(rawSettings);
  const incomingUpdatedAt =
    typeof rawUpdatedAt === 'number' && Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0
      ? Math.floor(rawUpdatedAt)
      : Date.now();

  if (memorySettings && memorySettings.updatedAt > incomingUpdatedAt) {
    // Keep newer memory settings if race occurred
    return {
      ok: true,
      tableReady: isSupabaseConfigured() ? lastKnownTableReady : false,
      settings: memorySettings.settings,
      updatedAt: memorySettings.updatedAt,
    };
  }

  memorySettings = { settings: cleanSettings, updatedAt: incomingUpdatedAt };

  const client = getClient();
  if (!client) {
    return {
      ok: true,
      tableReady: false,
      settings: cleanSettings,
      updatedAt: incomingUpdatedAt,
    };
  }

  try {
    const { data: existingRow } = await client
      .from('moyun_settings')
      .select('settings, updated_at')
      .eq('id', 'default')
      .maybeSingle();

    const cloudUpdatedAt = existingRow ? Number(existingRow.updated_at) || 0 : 0;
    if (cloudUpdatedAt > incomingUpdatedAt && existingRow?.settings) {
      const newer = sanitizeReaderSettings(existingRow.settings);
      memorySettings = { settings: newer, updatedAt: cloudUpdatedAt };
      return {
        ok: true,
        tableReady: true,
        settings: newer,
        updatedAt: cloudUpdatedAt,
      };
    }

    const { error } = await client.from('moyun_settings').upsert(
      {
        id: 'default',
        settings: cleanSettings,
        updated_at: incomingUpdatedAt,
      },
      { onConflict: 'id' }
    );

    if (error) {
      if (isMissingTableError(error)) lastKnownTableReady = false;
      return {
        ok: false,
        tableReady: false,
        settings: cleanSettings,
        updatedAt: incomingUpdatedAt,
      };
    }

    lastKnownTableReady = true;
    lastSuccessfulSyncAt = Date.now();
    return {
      ok: true,
      tableReady: true,
      settings: cleanSettings,
      updatedAt: incomingUpdatedAt,
    };
  } catch {
    return {
      ok: false,
      tableReady: lastKnownTableReady,
      settings: cleanSettings,
      updatedAt: incomingUpdatedAt,
    };
  }
}

export async function getCloudSyncStatus(): Promise<CloudSyncStatus> {
  const configured = isSupabaseConfigured();
  if (!configured) {
    return {
      configured: false,
      connected: false,
      tableReady: false,
      lastSyncedAt: lastSuccessfulSyncAt,
      ...(lastConfigError ? { error: lastConfigError } : {}),
    };
  }
  const client = getClient({ bypassInvalidCache: true });
  if (!client) {
    return {
      configured: false,
      connected: false,
      tableReady: false,
      lastSyncedAt: null,
      ...(lastConfigError ? { error: lastConfigError } : {}),
    };
  }
  try {
    const { error } = await client.from('moyun_site_sessions').select('site').limit(1);
    if (error) {
      recordSupabaseError('Health check', error);
      return {
        configured: true,
        connected: isMissingTableError(error),
        tableReady: false,
        lastSyncedAt: lastSuccessfulSyncAt,
        ...(lastConfigError ? { error: lastConfigError } : {}),
      };
    }
    invalidCredentialSignature = '';
    lastKnownTableReady = true;
    lastConfigError = undefined;
    return {
      configured: true,
      connected: true,
      tableReady: true,
      lastSyncedAt: lastSuccessfulSyncAt,
    };
  } catch (err) {
    recordSupabaseError('Health check', err);
    return {
      configured: true,
      connected: false,
      tableReady: false,
      lastSyncedAt: lastSuccessfulSyncAt,
      ...(lastConfigError ? { error: lastConfigError } : {}),
    };
  }
}
