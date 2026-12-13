export interface User {
  email: string;
  isDemo: boolean;
  consentRequired: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly data: Record<string, unknown>;
  constructor(status: number, code: string, data: Record<string, unknown>) {
    super(code);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  try {
    return await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "network", {});
  }
}

// One refresh at a time: several calls may hit an expired token together.
let refreshing: Promise<boolean> | null = null;
function refreshSession(): Promise<boolean> {
  refreshing ??= send("POST", "/api/auth/refresh")
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Calls the API. An expired access token is renewed once, then the call is repeated. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res = await send(method, path, body);
  if (res.status === 401 && !path.startsWith("/api/auth/refresh")) {
    if (await refreshSession()) res = await send(method, path, body);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, typeof data.error === "string" ? data.error : "unknown", data);
  }
  return data as T;
}

export const auth = {
  me: () => api<{ user: User }>("GET", "/api/auth/me"),
  requestCode: (email: string) =>
    api<{ sent: boolean; expiresInMinutes: number }>("POST", "/api/auth/code", { email }),
  verify: (email: string, code: string) =>
    api<{ user: User }>("POST", "/api/auth/verify", { email, code }),
  demo: () => api<{ user: User }>("POST", "/api/auth/demo", {}),
  consent: () => api<{ user: User }>("POST", "/api/auth/consent", { adult: true, accept: true }),
  logout: () => api<{ ok: boolean }>("POST", "/api/auth/logout", {}),
  logoutAll: () => api<{ ok: boolean }>("POST", "/api/auth/logout-all", {}),
  deleteAccount: () => api<{ deleted: boolean }>("DELETE", "/api/auth/account", { confirm: true }),
};
