import { useRmsStore } from '@/stores/useRmsStore';

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  overrideBaseUrl?: string
): Promise<T> {
  const { serverUrl, token, clearSession } = useRmsStore.getState();
  const baseUrl = (overrideBaseUrl || serverUrl).replace(/\/$/, '');
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch (err) {
    throw new ApiRequestError(
      err instanceof Error ? `Network unreachable (${err.message})` : 'Network unreachable',
      0,
      'NETWORK_UNREACHABLE'
    );
  }

  let body: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    body = await response.json();
  }

  if (!response.ok) {
    if (response.status === 401 && token && !path.includes('/auth/login')) {
      clearSession();
    }
    const errObj =
      typeof body === 'object' && body !== null && 'error' in body
        ? (body as { error?: { message?: string; code?: string; details?: unknown } }).error
        : undefined;
    throw new ApiRequestError(
      errObj?.message || `Request failed with HTTP ${response.status}`,
      response.status,
      errObj?.code || 'HTTP_ERROR',
      errObj?.details
    );
  }

  return body as T;
}

