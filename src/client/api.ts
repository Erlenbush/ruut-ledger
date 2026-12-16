import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* non-JSON (e.g. Access login page) */
    }
    throw new ApiError(res.status, msg);
  }
  // The service worker marks responses it served from cache while offline.
  window.dispatchEvent(new CustomEvent("ruut:cache", { detail: res.headers.get("x-sw-cache") === "1" }));
  return res.json() as Promise<T>;
}

/** True while the most recent API response came from the offline cache. */
export function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setOffline((e as CustomEvent<boolean>).detail);
    window.addEventListener("ruut:cache", on);
    return () => window.removeEventListener("ruut:cache", on);
  }, []);
  return offline;
}

export async function send(path: string, method: "PUT" | "POST" | "DELETE", body?: unknown): Promise<void> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, j.error ?? `HTTP ${res.status}`);
  }
}

export interface ApiState<T> {
  data: T | null;
  error: ApiError | Error | null;
  loading: boolean;
  reload: () => void;
}

/** Fetch JSON for a path; re-fetches when the path changes or reload() is called. Keeps stale data while reloading. */
export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(path != null);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    if (path == null) return;
    const mine = ++seq.current;
    setLoading(true);
    getJson<T>(path).then(
      (d) => {
        if (mine !== seq.current) return;
        setData(d);
        setError(null);
        setLoading(false);
      },
      (e: Error) => {
        if (mine !== seq.current) return;
        setError(e);
        setLoading(false);
      },
    );
  }, [path, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, reload };
}
