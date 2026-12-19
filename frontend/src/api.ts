export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const hasBody = options.body !== undefined;
  const response = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    headers: hasBody ? { "Content-Type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });

  const data: { error?: string; details?: { field: string; message: string }[] } | null = await response
    .json()
    .catch(() => null);

  if (!response.ok) {
    const details = Array.isArray(data?.details)
      ? data.details.map((detail) => `${detail.field}: ${detail.message}`).join("; ")
      : "";
    throw new ApiError(
      [data?.error ?? "Something went wrong", details].filter(Boolean).join(" - "),
      response.status,
    );
  }

  return data as T;
}

export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const response = await fetch(`/api${path}`, { method: "POST", body: form });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ApiError(data?.error ?? "The upload failed", response.status);
  }
  return data as T;
}
