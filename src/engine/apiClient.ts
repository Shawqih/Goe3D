/**
 * Safe API client helpers for hybrid Web (Express backend) & standalone Capacitor Android APK modes.
 * Never throws `Unexpected token '<', "<!doctype ..."` when a static host returns index.html for /api/*.
 */

export interface SafeJsonResult<T> {
  ok: boolean;
  status: number;
  isJson: boolean;
  isHtmlFallback: boolean;
  data: T | null;
  error?: string;
}

let cachedBackendState: boolean | null = null;
let pendingProbe: Promise<boolean> | null = null;

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (typeof w.Capacitor?.isNativePlatform === 'function') {
    try {
      return w.Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  }
  const proto = window.location.protocol;
  return proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:';
}

export async function safeFetchJson<T>(
  input: string,
  init?: RequestInit
): Promise<SafeJsonResult<T>> {
  try {
    const resp = await fetch(input, init);
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const rawText = await resp.text();
    const trimmed = rawText.trimStart();

    if (
      contentType.includes('text/html') ||
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<')
    ) {
      return {
        ok: false,
        status: resp.status,
        isJson: false,
        isHtmlFallback: true,
        data: null,
        error: 'Backend API unavailable in offline/standalone runtime.',
      };
    }

    if (!rawText) {
      return {
        ok: resp.ok,
        status: resp.status,
        isJson: false,
        isHtmlFallback: false,
        data: null,
        error: resp.ok ? undefined : `Empty server response (HTTP ${resp.status}).`,
      };
    }

    try {
      const parsed = JSON.parse(rawText) as T & { error?: string };
      return {
        ok: resp.ok,
        status: resp.status,
        isJson: true,
        isHtmlFallback: false,
        data: parsed,
        error: resp.ok ? undefined : parsed?.error || `HTTP ${resp.status}`,
      };
    } catch {
      return {
        ok: false,
        status: resp.status,
        isJson: false,
        isHtmlFallback: false,
        data: null,
        error: `Invalid JSON response (HTTP ${resp.status}).`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      isJson: false,
      isHtmlFallback: false,
      data: null,
      error: err instanceof Error ? err.message : 'Network error.',
    };
  }
}

/**
 * Probes /api/health once and caches whether a real Express GeoSurvey backend is reachable.
 * Always resolves to `false` inside standalone Capacitor Android APK builds.
 */
export async function checkBackendAvailable(forceRefresh = false): Promise<boolean> {
  if (isNativeCapacitorRuntime()) {
    cachedBackendState = false;
    return false;
  }
  if (!forceRefresh && cachedBackendState !== null) {
    return cachedBackendState;
  }
  if (pendingProbe && !forceRefresh) {
    return pendingProbe;
  }

  pendingProbe = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await safeFetchJson<{ status?: string }>('/api/health', {
        signal: controller.signal,
      });
      const available = res.ok && res.isJson && res.data?.status === 'ok';
      cachedBackendState = available;
      return available;
    } finally {
      clearTimeout(timer);
      pendingProbe = null;
    }
  })();

  return pendingProbe;
}

export function getCachedBackendAvailable(): boolean | null {
  return cachedBackendState;
}
