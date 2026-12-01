export class HttpError extends Error {
  constructor(status, code, headers) {
    super(code);
    this.status = status;
    this.headers = headers;
  }
}

export function securityHeaders(extra) {
  const headers = new Headers(extra);
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Strict-Transport-Security', 'max-age=31536000');
  if (!headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  }
  return headers;
}

export function empty(status, headers) {
  return new Response(null, { status, headers: securityHeaders(headers) });
}

export function json(payload, status = 200, extra) {
  const headers = securityHeaders(extra);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(payload), { status, headers });
}

export async function readBytes(request, maxBytes, invalidBody) {
  if (!request.body) throw new HttpError(400, invalidBody);
  if (Number(request.headers.get('Content-Length')) > maxBytes) {
    throw new HttpError(413, 'body_too_large');
  }

  const body = new Uint8Array(maxBytes);
  const reader = request.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'body_too_large');
      }
      body.set(value, size);
      size += value.byteLength;
    }
    return body.subarray(0, size);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, invalidBody);
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request) {
  const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'json_required');
  const bytes = await readBytes(request, 2048, 'invalid_json');
  try {
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}
