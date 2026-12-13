// client.ts – typed HTTP client for the plugin UI.
// A-01: only this module in apps/plugin/src/ui/api calls the backend.
// N-14: Bearer token only; never cookies.
// N-22, PRD 7.6: retry GET up to 3 times with backoff, never retry writes, map error codes cleanly.

import { ApiErrorBody, type ApiErrorCodeType } from '@ddl/shared';

const API_BASE = (import.meta.env['VITE_API_BASE_URL'] as string | undefined) ?? '';
const PLUGIN_VERSION = (import.meta.env['VITE_PLUGIN_VERSION'] as string | undefined) ?? '1.0.0';

export type ApiFailure = {
  ok: false;
  status: number;
  code: ApiErrorCodeType;
  message: string;
  fields?: Record<string, string>;
  requestId?: string;
  retryAfterSeconds?: number;
  offline: boolean;
};

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

type FetchOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  retries?: number;
  baseDelayMs?: number;
  skipUnauthorizedHandler?: boolean;
};

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds);
  }
  return undefined;
}

async function parseErrorResponse(res: Response): Promise<ApiFailure> {
  let code: ApiErrorCodeType = 'INTERNAL';
  let message = 'Something went wrong';
  let fields: Record<string, string> | undefined;
  let requestId: string | undefined;

  try {
    const raw: unknown = await res.json();
    const parsed = ApiErrorBody.safeParse(raw);
    if (parsed.success) {
      code = parsed.data.error.code;
      message = parsed.data.error.message;
      fields = parsed.data.error.fields;
      requestId = parsed.data.error.requestId;
    }
  } catch {
    // Non-JSON response body; keep fallback INTERNAL failure.
  }

  return {
    ok: false,
    status: res.status,
    code,
    message,
    fields,
    requestId,
    retryAfterSeconds: parseRetryAfter(res.headers.get('Retry-After')),
    offline: false,
  };
}

async function apiFetch<T>(path: string, opts: FetchOptions = {}): Promise<ApiResult<T>> {
  const method = opts.method ?? 'GET';
  const maxRetries = opts.retries ?? (method === 'GET' ? 3 : 0);
  const baseDelayMs = opts.baseDelayMs ?? 150;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Plugin-Version': PLUGIN_VERSION,
  };
  if (opts.token) {
    headers['Authorization'] = `Bearer ${opts.token}`;
  }

  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });

      if (res.ok) {
        if (res.status === 204) {
          return { ok: true, data: undefined as T };
        }
        const data = (await res.json()) as T;
        return { ok: true, data };
      }

      if (method === 'GET' && res.status >= 500 && attempt < maxRetries) {
        attempt += 1;
        await sleep(baseDelayMs * attempt);
        continue;
      }

      const failure = await parseErrorResponse(res);
      if (res.status === 401 && opts.token && !opts.skipUnauthorizedHandler) {
        onUnauthorized?.();
      }
      return failure;
    } catch {
      if (method === 'GET' && attempt < maxRetries) {
        attempt += 1;
        await sleep(baseDelayMs * attempt);
        continue;
      }
      return {
        ok: false,
        status: 0,
        code: 'INTERNAL',
        message: 'You are offline',
        offline: true,
      };
    }
  }
}

export function formatApiError(failure: ApiFailure): string {
  if (failure.offline) {
    return 'You are offline';
  }
  switch (failure.code) {
    case 'UPGRADE_REQUIRED':
      return 'Please reopen the plugin';
    case 'RATE_LIMITED':
      return failure.retryAfterSeconds
        ? `Too many requests. Wait ${failure.retryAfterSeconds}s and try again.`
        : 'Too many requests. Wait a moment and try again.';
    case 'INTERNAL':
      return 'Something went wrong.';
    default:
      return failure.message;
  }
}

export function apiGet<T>(
  path: string,
  token: string | null,
  opts?: { retries?: number; skipUnauthorizedHandler?: boolean },
): Promise<ApiResult<T>> {
  return apiFetch<T>(path, {
    method: 'GET',
    token,
    retries: opts?.retries,
    skipUnauthorizedHandler: opts?.skipUnauthorizedHandler,
  });
}

export function apiPost<T>(
  path: string,
  body: unknown,
  token: string | null,
): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'POST', body, token });
}

export function apiPatch<T>(
  path: string,
  body: unknown,
  token: string | null,
): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'PATCH', body, token });
}

export function apiDelete<T>(path: string, token: string | null): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'DELETE', token });
}
