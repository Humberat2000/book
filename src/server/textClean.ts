import * as cheerio from 'cheerio';

const HTML_MARKUP_OR_ENTITY_RE =
  /<\/?(?:p|br|div|span|li|ul|ol|h[1-6]|blockquote|em|strong|b|i|u|s|del|font|hr|pre|code|a|img|table|tr|td|th|section|article|header|footer|script|style)(?:\s[^>]*)?\/?>|&(?:#\d+|#x[\da-fA-F]+|nbsp|quot|amp|lt|gt|apos|mdash|ndash|hellip|ldquo|rdquo|lsquo|rsquo);/i;

/**
 * Converts rich-text HTML fragments (such as `<p>...</p><br>` or `&nbsp;`)
 * into clean, readable plain-text paragraphs while leaving ordinary plain-text
 * novels untouched.
 */
export function extractCleanParagraphs(raw: string): string[] {
  if (!raw) return [];
  const input = String(raw);

  if (!HTML_MARKUP_OR_ENTITY_RE.test(input)) {
    return input
      .split(/\r?\n+/)
      .map((line) => line.replace(/\u00a0/g, ' ').trim())
      .filter(Boolean);
  }

  const withNewlines = input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|tr|section|article)\s*>/gi, '\n')
    .replace(/<(?:p|div|li|h[1-6]|blockquote|tr|hr)(?:\s[^>]*)?>/gi, '\n');

  const $ = cheerio.load(withNewlines);
  $('script, style').remove();
  const decoded = $.root().text();

  return decoded
    .split(/\r?\n+/)
    .map((line) => line.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Strips HTML markup and decodes HTML entities into a single normalized line.
 */
export function stripHtmlToText(raw?: string | null, fallback = ''): string {
  if (!raw) return fallback;
  const text = extractCleanParagraphs(String(raw))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || fallback;
}
