import { validateUpstreamUrl } from './security.ts';
import {
  buildCookieHeader,
  getSiteOrigin,
  ingestSetCookies,
  persistSiteSessionNow,
  type UserSessionVault,
} from './sessionStore.ts';
import type { SiteId } from './types.ts';

export interface UpstreamFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  maxRedirects?: number;
  timeoutMs?: number;
  followRedirects?: boolean;
  skipAuthRefresh?: boolean;
}

export interface UpstreamFetchResult {
  status: number;
  finalUrl: string;
  headers: Headers;
  buffer: Buffer;
  text: string;
  isChallenge: boolean;
}

export function isAliceswJwtExpiringSoon(token?: string, leewayMs = 60_000): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: number;
    };
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
    return payload.exp * 1000 <= Date.now() + leewayMs;
  } catch {
    return false;
  }
}

export function clearAliceswAuthState(vault: UserSessionVault): void {
  vault.alicesw.bearerToken = undefined;
  delete vault.alicesw.cookies['token'];
  delete vault.alicesw.cookies['access_token'];
  delete vault.alicesw.cookies['refresh_token'];
  delete vault.alicesw.cookies['refreshToken'];
  vault.alicesw.loggedInUser = null;
}

const inFlightAliceRefresh = new WeakMap<UserSessionVault, Promise<boolean>>();

export async function refreshAliceswToken(vault: UserSessionVault): Promise<boolean> {
  const existing = inFlightAliceRefresh.get(vault);
  if (existing) return existing;

  const task = (async (): Promise<boolean> => {
    const refreshToken =
      vault.alicesw.cookies['refresh_token'] || vault.alicesw.cookies['refreshToken'];
    if (!refreshToken) return false;

    const origin = getSiteOrigin(vault.alicesw.baseUrl);
    const refreshCheck = validateUpstreamUrl(
      `${origin}/api/v1/auth/refresh`,
      'alicesw',
      vault.alicesw.baseUrl
    );
    if (!refreshCheck.ok) return false;

    const cookieHeader = buildCookieHeader(vault, 'alicesw');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(refreshCheck.url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': vault.alicesw.userAgent,
          Origin: origin,
          Referer: `${origin}/`,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        body: JSON.stringify({ refresh_token: refreshToken }),
        redirect: 'manual',
        signal: controller.signal,
      });

      const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] })
        .getSetCookie;
      const setCookies =
        typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
      if (setCookies.length > 0) {
        ingestSetCookies(vault, 'alicesw', setCookies);
      } else {
        const single = res.headers.get('set-cookie');
        if (single) ingestSetCookies(vault, 'alicesw', [single]);
      }

      if (res.status === 401 || res.status === 403) {
        clearAliceswAuthState(vault);
        await persistSiteSessionNow('alicesw').catch(() => false);
        return false;
      }

      if (!res.ok) return false;

      const json = await res.json().catch(() => ({}));
      const newToken =
        json?.data?.tokens?.access_token ||
        json?.data?.access_token ||
        json?.data?.token ||
        json?.access_token ||
        json?.token;
      const newRefresh =
        json?.data?.tokens?.refresh_token ||
        json?.data?.refresh_token ||
        json?.refresh_token;

      if (newToken) {
        vault.alicesw.bearerToken = String(newToken);
        vault.alicesw.cookies['token'] = String(newToken);
        if (newRefresh) {
          vault.alicesw.cookies['refresh_token'] = String(newRefresh);
        }
        const u = json?.data?.user?.nickname || json?.data?.user?.username;
        if (u) vault.alicesw.loggedInUser = String(u);
        await persistSiteSessionNow('alicesw').catch(() => false);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inFlightAliceRefresh.delete(vault);
  });

  inFlightAliceRefresh.set(vault, task);
  return task;
}

export function isCloudflareChallenge(status: number, headers: Headers, bodyText: string): boolean {
  if (headers.get('cf-mitigated') === 'challenge') return true;
  if (
    (status === 403 || status === 503 || status === 429) &&
    (bodyText.includes('Just a moment...') ||
      bodyText.includes('challenge-platform') ||
      bodyText.includes('cf-browser-verification') ||
      bodyText.includes('Enable JavaScript and cookies to continue') ||
      bodyText.includes('Attention Required! | Cloudflare'))
  ) {
    return true;
  }
  return false;
}

function decodeBufferWithCharset(buffer: Buffer, contentType: string | null): string {
  const ct = (contentType || '').toLowerCase();
  let charset = 'utf-8';
  const match = ct.match(/charset=([^;\s]+)/i);
  if (match && match[1]) {
    const raw = match[1].replace(/["']/g, '').toLowerCase();
    if (raw === 'gb2312' || raw === 'gbk' || raw === 'gb18030') {
      charset = 'gb18030';
    } else if (raw === 'utf8' || raw === 'utf-8') {
      charset = 'utf-8';
    }
  }
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return buffer.toString('utf8');
  }
}

export async function fetchFromSite(
  vault: UserSessionVault,
  site: SiteId,
  targetUrlOrPath: string,
  opts: UpstreamFetchOptions = {}
): Promise<UpstreamFetchResult> {
  const state = vault[site];
  const origin = getSiteOrigin(state.baseUrl);
  let currentUrl = targetUrlOrPath.startsWith('http://') || targetUrlOrPath.startsWith('https://')
    ? targetUrlOrPath
    : new URL(targetUrlOrPath, origin).toString();

  const isAliceAuthPath =
    site === 'alicesw' &&
    /\/api\/v1\/auth\/(?:login|refresh|captcha)\b/.test(currentUrl);

  // Proactively refresh alicesw JWT before sending request if expired/expiring and refresh_token exists
  if (
    site === 'alicesw' &&
    !opts.skipAuthRefresh &&
    !isAliceAuthPath &&
    (state.cookies['refresh_token'] || state.cookies['refreshToken']) &&
    (!state.bearerToken || isAliceswJwtExpiringSoon(state.bearerToken))
  ) {
    await refreshAliceswToken(vault);
  }

  const maxRedirects = opts.maxRedirects ?? 5;
  const followRedirects = opts.followRedirects ?? true;
  const timeoutMs = opts.timeoutMs ?? 12000;

  let method = (opts.method || 'GET').toUpperCase();
  let body = opts.body ?? null;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = validateUpstreamUrl(currentUrl, site, state.baseUrl);
    if (!check.ok) {
      throw new Error(check.reason);
    }

    const reqHeaders: Record<string, string> = {
      'User-Agent': state.userAgent,
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      Referer: origin + '/',
      ...(opts.headers || {}),
    };

    const cookieHeader = buildCookieHeader(vault, site);
    if (cookieHeader && !reqHeaders['Cookie']) {
      reqHeaders['Cookie'] = cookieHeader;
    }

    if (state.bearerToken && !reqHeaders['Authorization']) {
      reqHeaders['Authorization'] = `Bearer ${state.bearerToken}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(check.url.toString(), {
        method,
        headers: reqHeaders,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
    if (setCookies.length > 0) {
      ingestSetCookies(vault, site, setCookies);
    } else {
      const single = res.headers.get('set-cookie');
      if (single) ingestSetCookies(vault, site, [single]);
    }

    if (
      followRedirects &&
      res.status >= 300 &&
      res.status < 400 &&
      res.headers.get('location') &&
      hop < maxRedirects
    ) {
      const nextUrl = new URL(res.headers.get('location')!, check.url.toString()).toString();
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        method = 'GET';
        body = null;
      }
      currentUrl = nextUrl;
      continue;
    }

    // Reactive 401 refresh + single retry for alicesw when refresh_token is available
    if (
      site === 'alicesw' &&
      res.status === 401 &&
      !opts.skipAuthRefresh &&
      !isAliceAuthPath &&
      (state.cookies['refresh_token'] || state.cookies['refreshToken'])
    ) {
      const refreshed = await refreshAliceswToken(vault);
      if (refreshed) {
        return fetchFromSite(vault, site, targetUrlOrPath, {
          ...opts,
          skipAuthRefresh: true,
        });
      }
    }

    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const contentType = res.headers.get('content-type');
    const isText =
      !contentType ||
      /text\/|json|xml|javascript|xhtml|urlencoded/i.test(contentType);
    const text = isText ? decodeBufferWithCharset(buffer, contentType) : '';

    return {
      status: res.status,
      finalUrl: check.url.toString(),
      headers: res.headers,
      buffer,
      text,
      isChallenge: isText && isCloudflareChallenge(res.status, res.headers, text),
    };
  }

  throw new Error('上游重定向次数过多');
}
