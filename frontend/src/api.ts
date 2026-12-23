export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function problem(res: Response, data: { error?: string; details?: { field: string; message: string }[] } | null) {
  if (data === null) {
    return new ApiError(
      "Could not reach the server. Please try again.",
      res.status
    );
  }
  const details = Array.isArray(data.details)
    ? data.details.map((d) => `${d.field}: ${d.message}`).join("; ")
    : "";
  return new ApiError([data.error ?? "Something went wrong", details].filter(Boolean).join(" - "), res.status);
}

async function request(path: string, options: RequestInit) {
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    throw new ApiError("Connection lost", 0);
  try {
    const response = await fetch(`/api${path}`, options);
    if (response.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event("session-expired"));
    }
    return response;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError("Could not reach the server. Please try again.", 0);
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; requestId?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  const res = await request(path, {
    signal: options.signal,
    method: options.method ?? "GET",
    headers: options.body ? { "Content-Type": "application/json", ...(options.requestId && {"Idempotency-Key":options.requestId}) } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw problem(res, data);
  return data as T;
}

export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const res = await request(path, { method: "POST", body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw problem(res, data);
  return data as T;
}
