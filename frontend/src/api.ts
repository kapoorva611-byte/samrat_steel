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
      `The server gave an unexpected answer (status ${res.status}). Is the backend running?`,
      res.status
    );
  }
  const details = Array.isArray(data.details)
    ? data.details.map((d) => `${d.field}: ${d.message}`).join("; ")
    : "";
  return new ApiError([data.error ?? "Something went wrong", details].filter(Boolean).join(" - "), res.status);
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    signal: options.signal,
    method: options.method ?? "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw problem(res, data);
  return data as T;
}

export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`/api${path}`, { method: "POST", body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw problem(res, data);
  return data as T;
}
