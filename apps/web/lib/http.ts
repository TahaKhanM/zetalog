export interface ApiErrorBody {
  readonly error: { readonly code: string; readonly message: string };
}

// Game telemetry opts into a larger limit.
export const MAX_API_JSON_BYTES = 16 * 1024;

type BodyError = 'invalid-json' | 'payload-too-large';

export type JsonBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: BodyError };

// A chunked request can omit Content-Length, so enforce the cap while reading.
export async function readJsonBody(
  request: Request,
  maxBytes = MAX_API_JSON_BYTES,
): Promise<JsonBodyResult> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, reason: 'payload-too-large' };
  }
  if (request.body === null) return { ok: false, reason: 'invalid-json' };

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'payload-too-large' };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { ok: true, value: JSON.parse(text + decoder.decode()) as unknown };
  } catch {
    return { ok: false, reason: 'invalid-json' };
  } finally {
    reader.releaseLock();
  }
}

export function apiJson(status: number, body: unknown, headers?: HeadersInit): Response {
  return Response.json(body, { status, ...(headers ? { headers } : {}) });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
): Response {
  return apiJson(status, { error: { code, message } } satisfies ApiErrorBody, headers);
}

export function jsonBodyError(
  reason: BodyError,
  headers?: HeadersInit,
  tooLarge = 'Request body is too large.',
): Response {
  return reason === 'payload-too-large'
    ? apiError(413, reason, tooLarge, headers)
    : apiError(400, 'bad-request', 'Request body must be JSON.', headers);
}

// Linking starts without a credential. Other extension calls send a bearer token.
export function extensionCors(methods: string, auth: 'public' | 'bearer') {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': `${methods}, OPTIONS`,
    'Access-Control-Allow-Headers':
      auth === 'bearer' ? 'Authorization, Content-Type' : 'Content-Type',
  };
}

export function readBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  return /^Bearer +(\S+)$/i.exec(header)?.[1] ?? null;
}

// Only trust the Vercel forwarding header. Other requests share one rate limit.
export function clientIpFrom(request: Request): string {
  const first = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  return first !== undefined && first !== '' ? first : 'unknown';
}
