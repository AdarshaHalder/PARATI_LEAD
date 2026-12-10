import { env } from "../config/env";

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** Thrown when a provider can't run for this query (e.g. no intent for a jobs search). */
export class SkipError extends Error {}

type QueryValue = string | number | boolean | undefined | Array<string | number>;

export interface RequestOptions {
  method?: "GET" | "POST";
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  body?: unknown;
  /** Array params as `key[]=a&key[]=b` (Apollo) instead of repeated `key=a&key=b`. */
  bracketArrays?: boolean;
}

export function buildUrl(base: string, query: RequestOptions["query"] = {}, bracketArrays = false): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === "") continue;
    if (Array.isArray(value)) {
      for (const v of value) url.searchParams.append(bracketArrays ? `${key}[]` : key, String(v));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

const SECRET_PARAMS = /([?&](?:api_key|access_token|key)=)[^&]+/gi;

/** Strips credentials from a URL before it reaches a log line or an error message. */
export function redact(url: string): string {
  return url.replace(SECRET_PARAMS, "$1***");
}

/**
 * JSON request with a timeout. Errors carry the provider's own message (e.g. "invalid api key",
 * "rate limited") so the UI can show the user why a source failed, never the key itself.
 */
export async function requestJson<T = any>(base: string, opts: RequestOptions = {}): Promise<T> {
  const url = buildUrl(base, opts.query, opts.bracketArrays);
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(env.PROVIDER_TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as Error;
    const reason = e.name === "TimeoutError" ? `timed out after ${env.PROVIDER_TIMEOUT_MS / 1000}s` : e.message;
    throw new ProviderError(`Request failed: ${reason}`);
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const detail =
      data?.error?.message ?? data?.errors?.[0]?.details ?? data?.errors?.[0]?.message ?? data?.error ?? data?.message ?? text.slice(0, 200);
    throw new ProviderError(`HTTP ${res.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`, res.status);
  }
  if (data === null) throw new ProviderError("Response was not JSON");
  return data as T;
}
