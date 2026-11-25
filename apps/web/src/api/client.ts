/**
 * The one way the web app talks to the API (architecture §5): JSON in and out, cookies sent automatically,
 * and the CSRF token added to every write. Errors arrive as ApiError carrying the API's error code
 * (api.md §1.1), which pages turn into a message in the user's language.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: { fields?: { path: string; code: string }[]; [key: string]: unknown },
  ) {
    super(code);
  }
}

/**
 * The session's CSRF token. The API hands it out after login and from /me; it lives only in memory, so a
 * script on another site can never read it (security design §4.2).
 */
let csrfToken: string | undefined;
export const setCsrfToken = (token: string | undefined) => {
  csrfToken = token;
};

export async function api<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  /** Extra headers, e.g. `Idempotency-Key` on a payment (api.md §1). */
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  // A file goes as it is, with its own type (US-16: `application/pdf`); anything else as JSON.
  const raw = body instanceof Blob;
  const headers: Record<string, string> = { ...extraHeaders };
  if (body !== undefined) headers["content-type"] = raw ? body.type : "application/json";
  if (method !== "GET" && csrfToken) headers["x-csrf-token"] = csrfToken;

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "NETWORK");
  }

  const data: unknown = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    const error = (data as { error?: { code?: string; details?: ApiError["details"] } } | undefined)?.error;
    throw new ApiError(res.status, error?.code ?? "INTERNAL", error?.details);
  }
  const token = (data as { csrfToken?: unknown } | undefined)?.csrfToken;
  if (typeof token === "string") setCsrfToken(token);
  return data as T;
}
