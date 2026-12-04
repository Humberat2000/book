import * as cheerio from 'cheerio';
import type { Request, Response } from 'express';
import { invalidateAliceswVerifyCache } from './adapters/alicesw.ts';
import {
  clearAliceswAuthState,
  isAliceswJwtExpiringSoon,
  isCloudflareChallenge,
  refreshAliceswToken,
} from './httpClient.ts';
import { validateUpstreamUrl } from './security.ts';
import {
  buildCookieHeader,
  getOrCreateSession,
  getSiteOrigin,
  ingestSetCookies,
  persistSiteSessionNow,
  schedulePersistSiteSession,
  type UserSessionVault,
} from './sessionStore.ts';
import type { SiteId } from './types.ts';

function toProxyUrl(raw: string, currentUpstreamUrl: URL, siteOrigin: URL, site: SiteId): string {
  if (!raw) return raw;
  const trimmed = raw.trim();
  if (
    trimmed === '#' ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith(`/api/proxy/${site}`)
  ) {
    return trimmed;
  }

  try {
    const resolved = new URL(trimmed, currentUpstreamUrl);
    if (resolved.hostname === siteOrigin.hostname || resolved.hostname.endsWith(`.${siteOrigin.hostname}`)) {
      return `/api/proxy/${site}${resolved.pathname}${resolved.search}${resolved.hash}`;
    }
  } catch {
    // keep raw if unparseable
  }
  return raw;
}

function rewriteSrcSet(srcset: string, currentUpstreamUrl: URL, siteOrigin: URL, site: SiteId): string {
  return srcset
    .split(',')
    .map((part) => {
      const pieces = part.trim().split(/\s+/);
      if (!pieces[0]) return part;
      pieces[0] = toProxyUrl(pieces[0], currentUpstreamUrl, siteOrigin, site);
      return pieces.join(' ');
    })
    .join(', ');
}

function buildProxyBridgeScript(
  site: SiteId,
  siteOriginStr: string,
  sessionUser: string | null
): string {
  const prefix = `/api/proxy/${site}`;
  return `<script data-moyun-bridge="1">
(function(){
  var PREFIX = ${JSON.stringify(prefix)};
  var ORIGIN = ${JSON.stringify(siteOriginStr)};
  var SESSION_USER = ${JSON.stringify(sessionUser)};
  function rewriteUrl(u) {
    if (!u || typeof u !== 'string') return u;
    if (u.indexOf(PREFIX) === 0) return u;
    if (u.indexOf('/') === 0 && u.indexOf('//') !== 0) return PREFIX + u;
    if (u.indexOf(ORIGIN) === 0) return PREFIX + u.slice(ORIGIN.length);
    return u;
  }
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      if (typeof input === 'string') {
        input = rewriteUrl(input);
      } else if (input && typeof input === 'object' && input.url) {
        try {
          var nextU = rewriteUrl(input.url);
          if (nextU !== input.url) input = new Request(nextU, input);
        } catch(e) {}
      }
      return origFetch.call(this, input, init);
    };
  }
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    var args = Array.prototype.slice.call(arguments);
    if (typeof url === 'string') args[1] = rewriteUrl(url);
    return origOpen.apply(this, args);
  };
  var origPush = history.pushState;
  history.pushState = function(state, title, url) {
    if (typeof url === 'string') url = rewriteUrl(url);
    var r = origPush.call(this, state, title, url);
    notifyParent();
    return r;
  };
  var origReplace = history.replaceState;
  history.replaceState = function(state, title, url) {
    if (typeof url === 'string') url = rewriteUrl(url);
    var r = origReplace.call(this, state, title, url);
    notifyParent();
    return r;
  };
  function notifyParent() {
    try {
      var p = location.pathname;
      if (p.indexOf(PREFIX) === 0) p = p.slice(PREFIX.length) || '/';
      window.parent.postMessage({
        type: 'MOYUN_PROXY_NAV',
        site: ${JSON.stringify(site)},
        path: p + location.search,
        title: document.title || ''
      }, '*');
      window.parent.postMessage({
        type: 'MOYUN_PROXY_SESSION_CHANGED',
        site: ${JSON.stringify(site)},
        loggedInUser: SESSION_USER
      }, '*');
    } catch(e) {}
  }
  window.addEventListener('DOMContentLoaded', notifyParent);
  window.addEventListener('popstate', notifyParent);
})();
</script>`;
}

function buildCloudflareGuideHtml(site: SiteId, targetUrl: string, status: number): string {
  const siteName = site === 'pixiv' ? 'Pixiv 小说' : site === 'chromaso' ? 'M系镜像' : '爱丽丝书屋';
  const safeTarget = targetUrl.replace(/"/g, '&quot;');
  const subtitle = `${siteName} 当前启用了 Cloudflare 验证（HTTP ${status}）。您可以点击下方按钮在新标签页打开原站，或前往「书源与账号」检查凭证与线路设置。`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${siteName} 访问引导</title>
  <style>
    body {
      margin: 0;
      padding: 28px 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Noto Sans SC", sans-serif;
      background: #F7F4EE;
      color: #1F1D1A;
      line-height: 1.7;
    }
    .card {
      max-width: 580px;
      margin: 32px auto;
      background: #FFFDF8;
      border: 1px solid #E5DFD3;
      border-radius: 16px;
      padding: 28px;
    }
    .meta { font-size: 12px; color: #78716C; margin-bottom: 8px; }
    h1 { font-size: 20px; margin: 0 0 10px; color: #1F1D1A; }
    p { font-size: 14px; color: #44403C; margin: 0 0 20px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    button, a.btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 10px 18px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      border: 1px solid #D6CEBE;
      background: #FFFFFF;
      color: #1F1D1A;
      white-space: nowrap;
    }
    button.primary, a.btn.primary {
      background: #9A3412;
      border-color: #9A3412;
      color: #FFFFFF;
    }
    button:hover, a.btn:hover { opacity: 0.92; }
  </style>
</head>
<body>
  <div class="card">
    <div class="meta">${siteName} · 浏览器直访通道</div>
    <h1>前往 ${siteName}</h1>
    <p>${subtitle}</p>
    <div class="actions">
      <a class="btn primary" href="${safeTarget}" target="_blank" rel="noopener noreferrer">在新标签页打开 ${siteName}</a>
      <button type="button" onclick="notify('open_config')">打开书源与账号设置</button>
    </div>
  </div>
  <script>
    function notify(action) {
      window.parent.postMessage({
        type: 'MOYUN_PROXY_CHALLENGE',
        site: ${JSON.stringify(site)},
        action: action,
        url: ${JSON.stringify(targetUrl)}
      }, '*');
    }
  </script>
</body>
</html>`;
}

function rewriteHtmlForProxy(
  html: string,
  currentUpstreamUrl: URL,
  siteOrigin: URL,
  site: SiteId,
  sessionUser: string | null
): string {
  const $ = cheerio.load(html);

  $('base').remove();
  $('meta[http-equiv="Content-Security-Policy"]').remove();

  $('meta[http-equiv="refresh"]').each((_i, el) => {
    const content = $(el).attr('content') || '';
    const match = content.match(/^(\d+\s*;\s*url=)(.+)$/i);
    if (match) {
      $(el).attr('content', `${match[1]}${toProxyUrl(match[2], currentUpstreamUrl, siteOrigin, site)}`);
    }
  });

  $('[href]').each((_i, el) => {
    const val = $(el).attr('href');
    if (val) $(el).attr('href', toProxyUrl(val, currentUpstreamUrl, siteOrigin, site));
  });

  $('[src]').each((_i, el) => {
    const val = $(el).attr('src');
    if (val) $(el).attr('src', toProxyUrl(val, currentUpstreamUrl, siteOrigin, site));
  });

  $('[data-src]').each((_i, el) => {
    const val = $(el).attr('data-src');
    if (val) $(el).attr('data-src', toProxyUrl(val, currentUpstreamUrl, siteOrigin, site));
  });

  $('[srcset]').each((_i, el) => {
    const val = $(el).attr('srcset');
    if (val) $(el).attr('srcset', rewriteSrcSet(val, currentUpstreamUrl, siteOrigin, site));
  });

  $('[srcSet]').each((_i, el) => {
    const val = $(el).attr('srcSet');
    if (val) $(el).attr('srcSet', rewriteSrcSet(val, currentUpstreamUrl, siteOrigin, site));
  });

  $('form[action]').each((_i, el) => {
    const val = $(el).attr('action');
    if (val) $(el).attr('action', toProxyUrl(val, currentUpstreamUrl, siteOrigin, site));
  });

  $('style').each((_i, el) => {
    const css = $(el).html();
    if (css) {
      $(el).html(
        css.replace(/url\((['"]?)(\/[^)'"]+)\1\)/gi, (_m, q, p) => `url(${q}/api/proxy/${site}${p}${q})`)
      );
    }
  });

  const bridge = buildProxyBridgeScript(site, siteOrigin.origin, sessionUser);
  if ($('head').length) {
    $('head').prepend(bridge);
  } else {
    $.root().prepend(bridge);
  }

  return $.html();
}

export async function handleReverseProxy(req: Request, res: Response): Promise<void> {
  const site = req.params.site as SiteId;
  if (site !== 'pixiv' && site !== 'chromaso' && site !== 'alicesw') {
    res.status(400).json({ error: '未知站点标识' });
    return;
  }

  const { vault } = getOrCreateSession(req, res);
  const state = vault[site];
  const originStr = getSiteOrigin(state.baseUrl);
  const siteOrigin = new URL(originStr);

  const rawSuffix = req.params[0] ? `/${req.params[0]}` : '/';
  const queryIdx = req.originalUrl.indexOf('?');
  const search = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';
  const targetUrlStr = new URL(`${rawSuffix}${search}`, siteOrigin).toString();

  const check = validateUpstreamUrl(targetUrlStr, site, state.baseUrl);
  if (!check.ok) {
    res.status(403).send(`访问被拒绝：${check.reason}`);
    return;
  }

  const method = req.method.toUpperCase();
  const forwardHeaders: Record<string, string> = {
    'User-Agent': state.userAgent,
    Accept: req.get('accept') || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    Referer: check.url.origin + '/',
  };

  if (method !== 'GET' && method !== 'HEAD') {
    forwardHeaders['Origin'] = check.url.origin;
  }

  const contentType = req.get('content-type');
  if (contentType) {
    forwardHeaders['Content-Type'] = contentType;
  }

  if (
    site === 'alicesw' &&
    !/\/api\/v1\/auth\/(?:login|refresh|captcha)\b/.test(check.url.pathname) &&
    (state.cookies['refresh_token'] || state.cookies['refreshToken']) &&
    (!state.bearerToken || isAliceswJwtExpiringSoon(state.bearerToken))
  ) {
    await refreshAliceswToken(vault);
  }

  const cookieHeader = buildCookieHeader(vault, site);
  if (cookieHeader) {
    forwardHeaders['Cookie'] = cookieHeader;
  }
  if (state.bearerToken && !req.get('authorization')) {
    forwardHeaders['Authorization'] = `Bearer ${state.bearerToken}`;
  }

  let body: BodyInit | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > 0) {
        body = new Uint8Array(req.body);
      }
    } else if (typeof req.body === 'string') {
      if (req.body.length > 0) {
        body = req.body;
      }
    } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
      if (contentType?.includes('application/x-www-form-urlencoded')) {
        body = new URLSearchParams(req.body as Record<string, string>).toString();
      } else {
        body = JSON.stringify(req.body);
      }
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let upstreamRes: globalThis.Response;
    try {
      upstreamRes = await fetch(check.url.toString(), {
        method,
        headers: forwardHeaders,
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const getSetCookieFn = (upstreamRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(upstreamRes.headers) : [];
    if (setCookies.length > 0) {
      ingestSetCookies(vault, site, setCookies);
    } else {
      const single = upstreamRes.headers.get('set-cookie');
      if (single) ingestSetCookies(vault, site, [single]);
    }

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const loc = upstreamRes.headers.get('location');
      if (loc) {
        const rewrittenLoc = toProxyUrl(loc, check.url, siteOrigin, site);
        res.redirect(upstreamRes.status, rewrittenLoc);
        return;
      }
    }

    const upstreamCt = upstreamRes.headers.get('content-type') || 'application/octet-stream';
    const arrBuf = await upstreamRes.arrayBuffer();
    const buf = Buffer.from(arrBuf);

    if (/text\/html/i.test(upstreamCt)) {
      const htmlText = buf.toString('utf8');

      // Intercept Cloudflare 403/503 challenge pages with friendly interactive unlock guide
      if (isCloudflareChallenge(upstreamRes.status, upstreamRes.headers, htmlText)) {
        res.status(200);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(buildCloudflareGuideHtml(site, check.url.toString(), upstreamRes.status));
        return;
      }

      if (site === 'chromaso') {
        if (htmlText.includes('你未登入')) {
          if (vault.chromaso.loggedInUser !== null) {
            vault.chromaso.loggedInUser = null;
            schedulePersistSiteSession('chromaso');
          }
        } else if (!htmlText.includes('出错啦')) {
          const nextUser = extractChromasoUser(htmlText);
          if (nextUser && vault.chromaso.loggedInUser !== nextUser) {
            vault.chromaso.loggedInUser = nextUser;
            schedulePersistSiteSession('chromaso');
          } else if (vault.chromaso.loggedInUser === 'favorite_borderfavorite') {
            vault.chromaso.loggedInUser = nextUser || '已登录';
            schedulePersistSiteSession('chromaso');
          }
        }
      }
      res.status(upstreamRes.status);
      res.setHeader('Content-Type', upstreamCt);
      res.setHeader('Cache-Control', 'no-store');
      const rewritten = rewriteHtmlForProxy(
        htmlText,
        check.url,
        siteOrigin,
        site,
        vault[site].loggedInUser
      );
      res.send(rewritten);
      return;
    }

    if (site === 'alicesw' && /application\/json/i.test(upstreamCt)) {
      try {
        const json = JSON.parse(buf.toString('utf8'));
        const token = json?.data?.tokens?.access_token || json?.data?.token || json?.token;
        const refreshToken = json?.data?.tokens?.refresh_token || json?.data?.refresh_token;
        if (token) {
          vault.alicesw.bearerToken = String(token);
          vault.alicesw.cookies['token'] = String(token);
          if (refreshToken) {
            vault.alicesw.cookies['refresh_token'] = String(refreshToken);
          }
          const u = json?.data?.user?.nickname || json?.data?.user?.username;
          if (u) vault.alicesw.loggedInUser = String(u);
          invalidateAliceswVerifyCache(vault);
          schedulePersistSiteSession('alicesw');
        } else if (check.url.pathname.includes('/auth/logout') && upstreamRes.ok) {
          clearAliceswAuthState(vault);
          invalidateAliceswVerifyCache(vault);
          schedulePersistSiteSession('alicesw');
        } else if (
          (check.url.pathname.includes('/auth/refresh') || check.url.pathname.includes('/users/me')) &&
          (upstreamRes.status === 401 || upstreamRes.status === 403)
        ) {
          clearAliceswAuthState(vault);
          invalidateAliceswVerifyCache(vault);
          schedulePersistSiteSession('alicesw');
        }
      } catch {
        // ignore non-json
      }
    }

    res.status(upstreamRes.status);
    res.setHeader('Content-Type', upstreamCt);
    res.setHeader('Cache-Control', 'no-store');

    if (/text\/css/i.test(upstreamCt)) {
      const cssText = buf
        .toString('utf8')
        .replace(/url\((['"]?)(\/[^)'"]+)\1\)/gi, (_m, q, p) => `url(${q}/api/proxy/${site}${p}${q})`);
      res.send(cssText);
      return;
    }

    res.send(buf);
  } catch (err) {
    res.status(502).send(
      `<div style="font-family:sans-serif;padding:24px;color:#444;">
        <h3>连接上游站点失败</h3>
        <p>${err instanceof Error ? err.message : '网络请求超时'}</p>
      </div>`
    );
  }
}

function extractChromasoUser(html: string): string | null {
  if (html.includes('你未登入') || html.includes('出错啦～')) return null;
  const $ = cheerio.load(html);
  const headerText = $('.card-header').first().text().trim();
  const isGreeting =
    headerText.includes('欢迎') || headerText.includes('上次') || headerText.includes('你好');
  if (isGreeting) {
    const match = headerText.match(/^([^，,\n]+)[，,]/);
    const candidate = match?.[1]?.trim();
    if (
      candidate &&
      !candidate.includes('新访客') &&
      !candidate.includes('favorite_border')
    ) {
      return candidate;
    }
  }
  const navUser = $('nav a[href^="/user/"], header a[href^="/user/"]').first().text().trim();
  if (navUser && !navUser.includes('favorite_border')) {
    return navUser;
  }
  return null;
}

function extractChromasoError(html: string): string | null {
  const $ = cheerio.load(html);
  const cardErr = $('.card-body .card-text').first().text().trim();
  if (cardErr) return cardErr;
  const alertErr = $('.alert-danger, .alert').first().text().trim();
  return alertErr || null;
}

export async function fetchAliceswCaptcha(vault: UserSessionVault): Promise<{
  ok: boolean;
  captchaId?: string;
  image?: string;
  message?: string;
}> {
  const originStr = getSiteOrigin(vault.alicesw.baseUrl);
  const cookieHeader = buildCookieHeader(vault, 'alicesw');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let res: globalThis.Response;
    try {
      res = await fetch(`${originStr}/api/v1/auth/captcha`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': vault.alicesw.userAgent,
          Referer: `${originStr}/login`,
          Origin: originStr,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
    if (setCookies.length > 0) ingestSetCookies(vault, 'alicesw', setCookies);

    const data = await res.json().catch(() => ({}));
    const captchaId = data?.data?.captcha_id || data?.captcha_id;
    const image = data?.data?.image || data?.image;
    if (res.ok && captchaId && image) {
      return {
        ok: true,
        captchaId: String(captchaId),
        image: String(image),
      };
    }
    return {
      ok: false,
      message: data?.error || data?.message || `获取图片验证码失败（HTTP ${res.status}）`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? `获取图片验证码失败：${err.message}` : '获取图片验证码失败',
    };
  }
}

export async function loginToUpstreamSite(
  vault: UserSessionVault,
  site: SiteId,
  username: string,
  password: string,
  extra?: { captchaId?: string; captchaAnswer?: string }
): Promise<{
  ok: boolean;
  message: string;
  loggedInUser?: string | null;
  captchaRequired?: boolean;
}> {
  const originStr = getSiteOrigin(vault[site].baseUrl);
  if (site === 'chromaso') {
    // Seed initial mirror cookies (e.g. mazomirror_conf) before submitting login form
    if (Object.keys(vault.chromaso.cookies).length === 0) {
      const seedRes = await fetch(`${originStr}/`, {
        method: 'GET',
        headers: {
          'User-Agent': vault.chromaso.userAgent,
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'manual',
      }).catch(() => null);
      if (seedRes) {
        const getSeedCookieFn = (seedRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
        const seedCookies =
          typeof getSeedCookieFn === 'function' ? getSeedCookieFn.call(seedRes.headers) : [];
        if (seedCookies.length > 0) ingestSetCookies(vault, site, seedCookies);
      }
    }

    const body = new URLSearchParams({ username, password }).toString();
    const cookieHeader = buildCookieHeader(vault, site);
    const res = await fetch(`${originStr}/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': vault[site].userAgent,
        Referer: `${originStr}/`,
        Origin: originStr,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body,
      redirect: 'manual',
    });
    const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
    if (setCookies.length > 0) ingestSetCookies(vault, site, setCookies);

    const text = await res.text();
    if (res.status >= 400) {
      const parsedErr = extractChromasoError(text);
      vault.chromaso.loggedInUser = null;
      return {
        ok: false,
        message: parsedErr
          ? `M系镜像提示：${parsedErr}`
          : `登录被拒绝（HTTP ${res.status}），请确认在 M系镜像 注册的用户名与密码。`,
        loggedInUser: null,
      };
    }

    // Verify real logged-in state by loading homepage with stored vault cookies
    const nextCookieHeader = buildCookieHeader(vault, site);
    const homeRes = await fetch(`${originStr}/`, {
      method: 'GET',
      headers: {
        'User-Agent': vault[site].userAgent,
        Accept: 'text/html,application/xhtml+xml',
        Referer: `${originStr}/`,
        ...(nextCookieHeader ? { Cookie: nextCookieHeader } : {}),
      },
      redirect: 'follow',
    });
    const getHomeCookieFn = (homeRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const homeCookies =
      typeof getHomeCookieFn === 'function' ? getHomeCookieFn.call(homeRes.headers) : [];
    if (homeCookies.length > 0) ingestSetCookies(vault, site, homeCookies);

    const homeHtml = await homeRes.text();
    if (homeRes.ok && !homeHtml.includes('你未登入') && !homeHtml.includes('出错啦～')) {
      const detectedUser = extractChromasoUser(homeHtml) || username;
      vault.chromaso.loggedInUser = detectedUser;
      await persistSiteSessionNow('chromaso');
      return {
        ok: true,
        message: `M系镜像已登录（${detectedUser}），页面数据与书架状态已同步保存`,
        loggedInUser: detectedUser,
      };
    }

    const fallbackErr = extractChromasoError(homeHtml) || extractChromasoError(text);
    vault.chromaso.loggedInUser = null;
    await persistSiteSessionNow('chromaso');
    return {
      ok: false,
      message:
        fallbackErr ||
        '账号或密码未通过验证，请核对在 M系镜像 注册的用户名与密码（或切换「原站完整模式」登录）',
      loggedInUser: null,
    };
  }

  if (site === 'alicesw') {
    const cookieHeader = buildCookieHeader(vault, site);
    const captchaId = typeof extra?.captchaId === 'string' ? extra.captchaId.trim() : '';
    const captchaAnswer = typeof extra?.captchaAnswer === 'string' ? extra.captchaAnswer.trim().toUpperCase() : '';
    const payload: Record<string, string> = {
      email: username.trim(),
      password,
    };
    if (captchaId) payload.captcha_id = captchaId;
    if (captchaAnswer) payload.captcha_answer = captchaAnswer;

    const res = await fetch(`${originStr}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': vault[site].userAgent,
        Referer: `${originStr}/login`,
        Origin: originStr,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: JSON.stringify(payload),
    });
    const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
    if (setCookies.length > 0) ingestSetCookies(vault, site, setCookies);
    const data = await res.json().catch(() => ({}));
    const token = data?.data?.tokens?.access_token || data?.data?.token || data?.token;
    const refreshToken = data?.data?.tokens?.refresh_token || data?.data?.refresh_token;
    if (res.ok && (data?.code === 0 || data?.code === 200 || token)) {
      if (token) {
        vault.alicesw.bearerToken = String(token);
        vault.alicesw.cookies['token'] = String(token);
      }
      if (refreshToken) {
        vault.alicesw.cookies['refresh_token'] = String(refreshToken);
      }
      const displayUser =
        data?.data?.user?.nickname || data?.data?.user?.username || username.trim();
      vault.alicesw.loggedInUser = displayUser;
      invalidateAliceswVerifyCache(vault);
      await persistSiteSessionNow('alicesw');
      return {
        ok: true,
        message: `爱丽丝书屋已登录（${displayUser}），会话与云端书架已自动保存`,
        loggedInUser: displayUser,
      };
    }
    const rawErr = data?.error || data?.message;
    const isCaptchaError =
      data?.message === 'CAPTCHA_INVALID' ||
      (typeof rawErr === 'string' && rawErr.includes('验证码'));
    if (typeof rawErr === 'string' && rawErr.includes('邮箱')) {
      return {
        ok: false,
        message: `爱丽丝书屋需使用注册邮箱登录（${rawErr}）`,
        loggedInUser: null,
        captchaRequired: isCaptchaError,
      };
    }
    return {
      ok: false,
      message: rawErr || '登录失败，请核对爱丽丝书屋注册邮箱、密码与图片验证码（或切换原站完整模式登录）',
      loggedInUser: null,
      captchaRequired: isCaptchaError,
    };
  }

  return {
    ok: false,
    message: 'Pixiv 账号受官方人机验证保护，请在「书源与账号」中粘贴 PHPSESSID 会话凭证或使用跨端同步口令绑定登录。',
  };
}
