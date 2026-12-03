import React from 'react';

interface SafeRichTextProps {
  html: string;
  className?: string;
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith('/api/proxy/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

function renderNode(node: Node, key: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const children = Array.from(el.childNodes).map((child, idx) =>
    renderNode(child, `${key}-${idx}`)
  );

  switch (tag) {
    case 'br':
      return <br key={key} />;
    case 'p':
    case 'div':
      return (
        <p key={key} className="mb-2 last:mb-0">
          {children}
        </p>
      );
    case 'strong':
    case 'b':
      return <strong key={key}>{children}</strong>;
    case 'em':
    case 'i':
      return <em key={key}>{children}</em>;
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="my-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]"
        >
          {children}
        </blockquote>
      );
    case 'a': {
      const href = el.getAttribute('href') || '';
      if (!isSafeUrl(href)) {
        return <span key={key}>{children}</span>;
      }
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--accent-primary)] underline underline-offset-2"
        >
          {children}
        </a>
      );
    }
    case 'img': {
      const src = el.getAttribute('src') || '';
      if (!isSafeUrl(src)) return null;
      return (
        <img
          key={key}
          src={src}
          alt={el.getAttribute('alt') || '插图'}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="my-2 max-h-80 rounded-lg border border-[var(--border-hairline)] object-contain"
        />
      );
    }
    default:
      return <span key={key}>{children}</span>;
  }
}

export function SafeRichText({ html, className = '' }: SafeRichTextProps) {
  if (!html) return null;
  if (typeof DOMParser === 'undefined') {
    return <div className={className}>{html.replace(/<[^>]+>/g, '')}</div>;
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nodes = Array.from(doc.body.childNodes).map((n, i) =>
    renderNode(n, `n-${i}`)
  );
  return <div className={className}>{nodes}</div>;
}
