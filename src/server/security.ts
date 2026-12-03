import net from 'node:net';
import type { Request } from 'express';
import sanitizeHtml from 'sanitize-html';
import type { SiteId } from './types.ts';

export const DEFAULT_SITE_URLS: Record<SiteId, string> = {
  pixiv: 'https://www.pixiv.net/novel',
  chromaso: 'https://mirror.chromaso.net',
  alicesw: 'https://www.alicesw.com',
};

const BASE_ALLOWED_HOSTS: Record<SiteId, string[]> = {
  pixiv: ['www.pixiv.net', 'pixiv.net'],
  chromaso: ['mirror.chromaso.net', 'chromaso.net', 'www.chromaso.net'],
  alicesw: ['www.alicesw.com', 'alicesw.com', 'alicesw.tw', 'www.alicesw.tw'],
};

function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized === '0.0.0.0') {
    return true;
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrLoopbackIp(normalized.slice(7));
  }
  const parts = normalized.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => !Number.isNaN(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function isPublicHttpBaseUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'URL 格式无效' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: '仅支持 http 或 https 协议' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: '禁止访问本地或内网地址' };
  }

  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    return { ok: false, reason: '禁止访问内网或保留 IP 地址' };
  }

  return { ok: true, url: parsed };
}

export function validateUpstreamUrl(
  rawUrl: string,
  site: SiteId,
  customBaseUrl?: string
): { ok: true; url: URL } | { ok: false; reason: string } {
  const basic = isPublicHttpBaseUrl(rawUrl);
  if (!basic.ok) return basic;

  const host = basic.url.hostname.toLowerCase();
  const allowedHosts = new Set(BASE_ALLOWED_HOSTS[site]);
  if (customBaseUrl) {
    try {
      const customParsed = new URL(customBaseUrl);
      allowedHosts.add(customParsed.hostname.toLowerCase());
    } catch {
      // ignore invalid custom base
    }
  }

  const isAllowed = Array.from(allowedHosts).some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );

  if (!isAllowed) {
    return { ok: false, reason: `目标域名 ${host} 不在当前书源允许列表中` };
  }

  return { ok: true, url: basic.url };
}

export function validatePximgUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const basic = isPublicHttpBaseUrl(rawUrl);
  if (!basic.ok) return basic;
  const host = basic.url.hostname.toLowerCase();
  if (host === 'i.pximg.net' || host === 's.pximg.net' || host.endsWith('.pximg.net')) {
    return { ok: true, url: basic.url };
  }
  return { ok: false, reason: `图片域名 ${host} 不在 Pixiv 图床白名单中` };
}

export function sanitizeHtmlContent(dirtyHtml: string): string {
  return sanitizeHtml(dirtyHtml, {
    allowedTags: [
      'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'del',
      'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4',
      'a', 'img', 'pre', 'code', 'hr', 'span', 'div',
    ],
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title'],
    },
    allowedSchemes: ['http', 'https'],
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href || '';
        const safeHref =
          href.startsWith('/') || href.startsWith('https://') || href.startsWith('http://')
            ? href
            : '#';
        return {
          tagName,
          attribs: {
            href: safeHref,
            target: '_blank',
            rel: 'noopener noreferrer',
          },
        };
      },
      img: (tagName, attribs) => {
        const src = attribs.src || '';
        const safeSrc =
          src.startsWith('/api/proxy/') ||
          src.startsWith('/api/pixiv/media') ||
          src.startsWith('https://') ||
          src.startsWith('http://')
            ? src
            : '';
        const nextAttribs: Record<string, string> = safeSrc
          ? { src: safeSrc, alt: attribs.alt || '插图', loading: 'lazy', referrerpolicy: 'no-referrer' }
          : { alt: attribs.alt || '' };
        return {
          tagName,
          attribs: nextAttribs,
        };
      },
    },
  });
}

export function isSameOriginRequest(req: Request): boolean {
  const xRequestedWith = req.get('x-requested-with');
  if (xRequestedWith === 'XMLHttpRequest' || xRequestedWith === 'MoyunReader') {
    return true;
  }
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
  const origin = req.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === host;
    } catch {
      return false;
    }
  }
  const referer = req.get('referer');
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      return refHost === host;
    } catch {
      return false;
    }
  }
  return false;
}
