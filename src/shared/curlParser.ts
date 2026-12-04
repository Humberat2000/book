export interface ParsedCurlInput {
  isCurl: boolean;
  cookie?: string;
  userAgent?: string;
  bearerToken?: string;
  url?: string;
}

function unescapeCurlValue(val: string): string {
  return val
    .replace(/\^([\\"%&|^<>!])/g, '$1')
    .replace(/\\(['"\\])/g, '$1')
    .trim();
}

export function extractFromCurlCommand(raw: string): ParsedCurlInput {
  const trimmed = raw.trim();
  if (!/^curl\b/i.test(trimmed)) {
    return { isCurl: false };
  }

  // Collapse bash (`\`) and cmd (`^`) line continuations
  const normalized = trimmed
    .replace(/\\\r?\n/g, ' ')
    .replace(/\^\r?\n/g, ' ')
    .replace(/\^"/g, '"');

  let cookie: string | undefined;
  let userAgent: string | undefined;
  let bearerToken: string | undefined;
  let url: string | undefined;

  const urlMatch = normalized.match(/^curl\s+(?:-[a-zA-Z]+\s+)*(?:'(https?:\/\/[^']+)'|"(https?:\/\/[^"]+)"|(https?:\/\/\S+))/i);
  if (urlMatch) {
    url = unescapeCurlValue(urlMatch[1] || urlMatch[2] || urlMatch[3] || '');
  }

  // Extract -H / --header values inside single or double quotes
  const headerRegex = /(?:^|\s)(?:-H|--header)\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/gi;
  let match: RegExpExecArray | null;
  while ((match = headerRegex.exec(normalized)) !== null) {
    const headerLine = unescapeCurlValue(match[1] ?? match[2] ?? '');
    const colonIdx = headerLine.indexOf(':');
    if (colonIdx <= 0) continue;
    const name = headerLine.slice(0, colonIdx).trim().toLowerCase();
    const value = headerLine.slice(colonIdx + 1).trim();
    if (name === 'cookie' && value) {
      cookie = value;
    } else if (name === 'user-agent' && value) {
      userAgent = value;
    } else if (name === 'authorization' && /^bearer\s+/i.test(value)) {
      bearerToken = value.replace(/^bearer\s+/i, '').trim() || undefined;
    }
  }

  // Also support -b / --cookie flags used by newer Chrome/Edge Copy as cURL
  if (!cookie) {
    const bRegex = /(?:^|\s)(?:-b|--cookie)\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/i;
    const bMatch = normalized.match(bRegex);
    if (bMatch) {
      const val = unescapeCurlValue(bMatch[1] ?? bMatch[2] ?? '');
      if (val) cookie = val;
    }
  }

  return {
    isCurl: true,
    cookie,
    userAgent,
    bearerToken,
    url,
  };
}
