import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { extractFromCurlCommand } from '../shared/curlParser.ts';
import { DEFAULT_SITE_URLS, isPublicHttpBaseUrl } from './security.ts';
import {
  isSupabaseConfigured,
  loadSiteSessionsFromSupabase,
  saveSiteSessionToSupabase,
} from './supabase.ts';
import type { SiteId, SiteSessionStatus } from './types.ts';

export interface SiteSessionState {
  baseUrl: string;
  cookies: Record<string, string>;
  bearerToken?: string;
  userAgent: string;
  loggedInUser: string | null;
  pixivUserId?: string;
  pixivCsrfToken?: string;
}

export type UserSessionVault = Record<SiteId, SiteSessionState>;

const SESSION_COOKIE_NAME = 'moyun_sid';
const SIGNING_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const OWNER_SESSION_ID = 'owner';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function createEmptyVault(): UserSessionVault {
  return {
    pixiv: {
      baseUrl: DEFAULT_SITE_URLS.pixiv,
      cookies: {},
      userAgent: DEFAULT_UA,
      loggedInUser: null,
    },
    chromaso: {
      baseUrl: DEFAULT_SITE_URLS.chromaso,
      cookies: {},
      userAgent: DEFAULT_UA,
      loggedInUser: null,
    },
    alicesw: {
      baseUrl: DEFAULT_SITE_URLS.alicesw,
      cookies: {},
      userAgent: DEFAULT_UA,
      loggedInUser: null,
    },
  };
}

// Built-in single-owner shared vault across all devices of the owner
const ownerVault: UserSessionVault = createEmptyVault();
let ownerVaultHydratedFromCloud = false;
let lastHydrateAttemptAt = 0;
let hydrateInFlight: Promise<void> | null = null;
const persistTimers = new Map<SiteId, ReturnType<typeof setTimeout>>();

export async function ensureOwnerVaultHydrated(force = false): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (!force && ownerVaultHydratedFromCloud) return;
  const now = Date.now();
  if (!force && now - lastHydrateAttemptAt < 15000) return;

  if (hydrateInFlight) {
    return hydrateInFlight;
  }

  lastHydrateAttemptAt = now;
  hydrateInFlight = (async () => {
    try {
      const { tableReady, sessions } = await loadSiteSessionsFromSupabase();
      if (!tableReady) return;
      for (const site of ['alicesw', 'chromaso', 'pixiv'] as SiteId[]) {
        const stored = sessions[site];
        if (!stored) continue;
        const target = ownerVault[site];
        const hasLocal =
          Object.keys(target.cookies).length > 0 ||
          Boolean(target.bearerToken) ||
          Boolean(target.loggedInUser);
        if (force || !hasLocal) {
          target.baseUrl =
            stored.baseUrl && isPublicHttpBaseUrl(stored.baseUrl).ok
              ? stored.baseUrl
              : DEFAULT_SITE_URLS[site];
          target.cookies = { ...stored.cookies };
          target.bearerToken = stored.bearerToken;
          target.userAgent = stored.userAgent || DEFAULT_UA;
          target.loggedInUser =
            site === 'chromaso' && stored.loggedInUser === 'favorite_borderfavorite'
              ? Object.keys(stored.cookies).length > 0
                ? '已登录'
                : null
              : stored.loggedInUser;
          target.pixivUserId = stored.pixivUserId;
          target.pixivCsrfToken = stored.pixivCsrfToken;
        }
      }
      ownerVaultHydratedFromCloud = true;
    } finally {
      hydrateInFlight = null;
    }
  })();

  return hydrateInFlight;
}

export async function persistSiteSessionNow(site: SiteId): Promise<boolean> {
  const pending = persistTimers.get(site);
  if (pending) {
    clearTimeout(pending);
    persistTimers.delete(site);
  }
  const s = ownerVault[site];
  return saveSiteSessionToSupabase({
    site,
    baseUrl: s.baseUrl,
    cookies: { ...s.cookies },
    bearerToken: s.bearerToken,
    userAgent: s.userAgent,
    loggedInUser: s.loggedInUser,
    pixivUserId: s.pixivUserId,
    pixivCsrfToken: s.pixivCsrfToken,
    updatedAt: Date.now(),
  });
}

export function schedulePersistSiteSession(site: SiteId): void {
  if (!isSupabaseConfigured()) return;
  const existing = persistTimers.get(site);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    persistTimers.delete(site);
    void persistSiteSessionNow(site);
  }, 450);
  persistTimers.set(site, timer);
}

function signSessionId(id: string): string {
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(id).digest('hex');
  return `${id}.${sig}`;
}

function verifySessionId(token: string | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const id = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', SIGNING_SECRET).update(id).digest('hex');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return id;
}

export function getOrCreateSession(req: Request, res: Response): { sessionId: string; vault: UserSessionVault } {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  const verifiedFromCookie = verifySessionId(cookieToken);

  const proto = String(req.get('x-forwarded-proto') || '').toLowerCase();
  const origin = String(req.get('origin') || '').toLowerCase();
  const referer = String(req.get('referer') || '').toLowerCase();
  const isHttps =
    req.secure ||
    proto.includes('https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://');

  const signed = signSessionId(OWNER_SESSION_ID);
  res.setHeader('X-Moyun-Session', signed);
  if (verifiedFromCookie !== OWNER_SESSION_ID) {
    const cookieParts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(signed)}`,
      'Path=/',
      'HttpOnly',
      'Max-Age=2592000',
    ];
    if (isHttps) {
      cookieParts.push('SameSite=None', 'Secure', 'Partitioned');
    } else {
      cookieParts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', cookieParts.join('; '));
  }

  return { sessionId: OWNER_SESSION_ID, vault: ownerVault };
}

export function parseCookieString(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      out[key] = val;
    }
  }
  return out;
}

export function buildCookieHeader(vault: UserSessionVault, site: SiteId): string {
  const cookies = vault[site].cookies;
  return Object.entries(cookies)
    .filter(([, v]) => v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function ingestSetCookies(vault: UserSessionVault, site: SiteId, setCookies: string[]): void {
  const jar = vault[site].cookies;
  let changed = false;
  for (const line of setCookies) {
    const firstSemi = line.indexOf(';');
    const pair = (firstSemi >= 0 ? line.slice(0, firstSemi) : line).trim();
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) continue;
    if (value === '' || /max-age=0/i.test(line)) {
      if (name in jar) {
        delete jar[name];
        changed = true;
      }
    } else if (jar[name] !== value) {
      jar[name] = value;
      changed = true;
    }
  }
  if (changed) {
    schedulePersistSiteSession(site);
  }
}

export function updateSiteConfig(
  vault: UserSessionVault,
  site: SiteId,
  opts: {
    baseUrl?: string;
    rawCookie?: string;
    curlCommand?: string;
    userAgent?: string;
    clearCookies?: boolean;
    loggedInUser?: string | null;
    bearerToken?: string;
  }
): { ok: true; extractedFromCurl?: boolean } | { ok: false; error: string } {
  const state = vault[site];

  let effectiveCookie = opts.rawCookie;
  let effectiveUa = opts.userAgent;
  let effectiveBearer = opts.bearerToken;
  let extractedFromCurl = false;

  const candidateCurl = opts.curlCommand?.trim() || opts.rawCookie?.trim() || '';
  if (candidateCurl) {
    const parsedCurl = extractFromCurlCommand(candidateCurl);
    if (parsedCurl.isCurl) {
      extractedFromCurl = true;
      if (parsedCurl.cookie) {
        effectiveCookie = parsedCurl.cookie;
      } else if (parsedCurl.bearerToken) {
        effectiveCookie = undefined;
      } else if (!opts.rawCookie?.trim() || opts.rawCookie.trim().toLowerCase().startsWith('curl')) {
        return {
          ok: false,
          error: '已识别为 cURL 命令，但其中未包含 Cookie 或 Authorization 请求头（请确认使用“复制为 cURL (bash)”或“复制为 cURL (cmd)”）。',
        };
      }
      if (!effectiveBearer?.trim() && parsedCurl.bearerToken) {
        effectiveBearer = parsedCurl.bearerToken;
      }
      if (!effectiveUa?.trim() && parsedCurl.userAgent) {
        effectiveUa = parsedCurl.userAgent;
      }
    }
  }

  if (typeof opts.baseUrl === 'string' && opts.baseUrl.trim()) {
    const cleaned = opts.baseUrl.trim().replace(/\/+$/, '');
    const check = isPublicHttpBaseUrl(cleaned);
    if (!check.ok) {
      return { ok: false, error: check.reason };
    }
    state.baseUrl = cleaned;
  } else if (opts.baseUrl === '') {
    state.baseUrl = DEFAULT_SITE_URLS[site];
  }

  if (opts.clearCookies) {
    state.cookies = {};
    state.bearerToken = undefined;
    state.loggedInUser = null;
    state.pixivUserId = undefined;
    state.pixivCsrfToken = undefined;
  }

  if (typeof effectiveCookie === 'string' && effectiveCookie.trim()) {
    let trimmedCookie = effectiveCookie.trim().replace(/^['"]|['"]$/g, '');
    if (
      site === 'pixiv' &&
      !trimmedCookie.includes('=') &&
      /^\d+_[A-Za-z0-9_-]{8,}$/.test(trimmedCookie)
    ) {
      trimmedCookie = `PHPSESSID=${trimmedCookie}`;
    }
    const parsed = parseCookieString(trimmedCookie);
    Object.assign(state.cookies, parsed);
    if (site === 'alicesw') {
      const nextToken = parsed['token'] || parsed['access_token'];
      if (nextToken) {
        state.bearerToken = nextToken;
      }
    }
    if (site === 'pixiv' && parsed['PHPSESSID']) {
      state.pixivCsrfToken = undefined;
      state.pixivUserId = undefined;
    }
  }

  if (typeof effectiveBearer === 'string') {
    state.bearerToken = effectiveBearer.trim() || undefined;
    if (site === 'alicesw' && state.bearerToken) {
      state.cookies['token'] = state.bearerToken;
    }
  }

  if (typeof effectiveUa === 'string' && effectiveUa.trim()) {
    state.userAgent = effectiveUa.trim();
  } else if (effectiveUa === '') {
    state.userAgent = DEFAULT_UA;
  }

  if (opts.loggedInUser !== undefined) {
    state.loggedInUser = opts.loggedInUser;
  }

  return { ok: true, extractedFromCurl };
}

const SITE_DISPLAY_NAMES: Record<SiteId, string> = {
  pixiv: 'Pixiv 小说',
  chromaso: 'M系镜像',
  alicesw: '爱丽丝书屋',
};

export function getSiteStatuses(vault: UserSessionVault): SiteSessionStatus[] {
  return (['alicesw', 'chromaso', 'pixiv'] as SiteId[]).map((site) => {
    const s = vault[site];
    const cookieCount = Object.keys(s.cookies).length + (s.bearerToken ? 1 : 0);
    return {
      source: site,
      name: SITE_DISPLAY_NAMES[site],
      baseUrl: s.baseUrl,
      defaultBaseUrl: DEFAULT_SITE_URLS[site],
      hasCookies: cookieCount > 0,
      cookieCount,
      hasCustomUserAgent: s.userAgent !== DEFAULT_UA,
      userAgent: s.userAgent,
      loggedInUser: s.loggedInUser,
      pixivUserId: site === 'pixiv' ? s.pixivUserId || null : undefined,
    };
  });
}

export function getSiteOrigin(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  return `${parsed.protocol}//${parsed.host}`;
}

interface PairingRecord {
  snapshot: UserSessionVault;
  sitesSynced: SiteId[];
  expiresAt: number;
}

const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIRING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const pairingStore = new Map<string, PairingRecord>();

function pruneExpiredPairings(): void {
  const now = Date.now();
  for (const [code, rec] of pairingStore.entries()) {
    if (rec.expiresAt <= now) {
      pairingStore.delete(code);
    }
  }
}

function cloneSiteState(s: SiteSessionState): SiteSessionState {
  return {
    baseUrl: s.baseUrl,
    cookies: { ...s.cookies },
    bearerToken: s.bearerToken,
    userAgent: s.userAgent,
    loggedInUser: s.loggedInUser,
    pixivUserId: s.pixivUserId,
    pixivCsrfToken: s.pixivCsrfToken,
  };
}

export function createPairingCode(
  vault: UserSessionVault
): { ok: true; code: string; expiresAt: number; expiresInSeconds: number; sitesSynced: SiteId[] } | { ok: false; error: string } {
  pruneExpiredPairings();

  const sitesSynced: SiteId[] = [];
  (['pixiv', 'chromaso', 'alicesw'] as SiteId[]).forEach((site) => {
    const st = vault[site];
    if (Object.keys(st.cookies).length > 0 || st.bearerToken || st.loggedInUser) {
      sitesSynced.push(site);
    }
  });

  if (sitesSynced.length === 0) {
    return { ok: false, error: '当前设备尚未登录或绑定任何书源账号，无法生成跨端同步口令。' };
  }

  let code = '';
  for (let attempt = 0; attempt < 8; attempt++) {
    let candidate = '';
    for (let i = 0; i < 6; i++) {
      candidate += PAIRING_ALPHABET[crypto.randomInt(0, PAIRING_ALPHABET.length)];
    }
    if (!pairingStore.has(candidate)) {
      code = candidate;
      break;
    }
  }
  if (!code) {
    return { ok: false, error: '临时配对口令生成繁忙，请稍后再试' };
  }

  const snapshot: UserSessionVault = {
    pixiv: cloneSiteState(vault.pixiv),
    chromaso: cloneSiteState(vault.chromaso),
    alicesw: cloneSiteState(vault.alicesw),
  };

  const expiresAt = Date.now() + PAIRING_TTL_MS;
  pairingStore.set(code, { snapshot, sitesSynced, expiresAt });

  return {
    ok: true,
    code,
    expiresAt,
    expiresInSeconds: Math.floor(PAIRING_TTL_MS / 1000),
    sitesSynced,
  };
}

export function redeemPairingCode(
  rawCode: string,
  targetVault: UserSessionVault
): { ok: true; sitesSynced: SiteId[]; statuses: SiteSessionStatus[] } | { ok: false; error: string } {
  pruneExpiredPairings();
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code || code.length < 4) {
    return { ok: false, error: '请输入完整的 6 位跨端同步口令。' };
  }

  const rec = pairingStore.get(code);
  if (!rec) {
    return { ok: false, error: '同步口令无效、已被使用或已过期（有效期 5 分钟），请在已登录设备上重新生成。' };
  }

  // Single-use atomic delete before applying
  pairingStore.delete(code);

  if (rec.expiresAt <= Date.now()) {
    return { ok: false, error: '同步口令已过期，请在已登录设备上重新生成。' };
  }

  for (const site of rec.sitesSynced) {
    targetVault[site] = cloneSiteState(rec.snapshot[site]);
  }

  return {
    ok: true,
    sitesSynced: rec.sitesSynced,
    statuses: getSiteStatuses(targetVault),
  };
}
