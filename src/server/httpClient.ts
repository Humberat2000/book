import { validateUpstreamUrl } from './security.ts';
import {
  buildCookieHeader,
  getSiteOrigin,
  ingestSetCookies,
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
}

export interface UpstreamFetchResult {
  status: number;
  finalUrl: string;
  headers: Headers;
  buffer: Buffer;
  text: string;
  isChallenge: boolean;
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
