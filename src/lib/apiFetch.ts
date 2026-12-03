// Session token stored strictly in JS module memory (never localStorage/sessionStorage)
// as a fallback when third-party cookies are blocked in embedded preview iframes.
let inMemorySessionToken: string | null = null;

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || undefined);
  if (inMemorySessionToken && !headers.has('X-Moyun-Session')) {
    headers.set('X-Moyun-Session', inMemorySessionToken);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'MoyunReader');
  }

  const res = await fetch(input, {
    ...init,
    headers,
    credentials: init.credentials || 'same-origin',
  });

  const nextToken = res.headers.get('X-Moyun-Session');
  if (nextToken && nextToken.trim()) {
    inMemorySessionToken = nextToken.trim();
  }

  return res;
}
