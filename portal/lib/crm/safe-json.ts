export type SafeJsonResult<T> =
  | { ok: true; status: number; data: T; error: null }
  | { ok: false; status: number; data: Partial<T> | null; error: string };

function httpStatusLabel(response: Response): string {
  const status = response.status;
  const text = (response.statusText || '').trim();
  return text ? `HTTP ${status} ${text}` : `HTTP ${status}`;
}

/**
 * Safely parse a fetch Response that is expected to contain JSON.
 * Never throws `Unexpected end of JSON input` on empty, HTML, or truncated bodies;
 * instead returns a structured error with the actual HTTP status and message.
 */
export async function readJsonResponse<T extends Record<string, unknown>>(
  response: Response,
  fallbackMessage = 'Request failed',
): Promise<SafeJsonResult<T>> {
  let raw = '';
  try {
    raw = await response.text();
  } catch {
    return {
      ok: false,
      status: response.status,
      data: null,
      error: `${fallbackMessage} (${httpStatusLabel(response)}). Could not read response body.`,
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: response.status,
      data: null,
      error: response.ok
        ? `${fallbackMessage} (${httpStatusLabel(response)}): server returned an empty response.`
        : `${fallbackMessage} (${httpStatusLabel(response)}).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html') || /^<!doctype|^<html/i.test(trimmed);
    const snippet = !isHtml && trimmed.length <= 180 ? `: ${trimmed}` : '';
    return {
      ok: false,
      status: response.status,
      data: null,
      error: `${fallbackMessage} (${httpStatusLabel(response)})${snippet || ': server returned a non-JSON response.'}`,
    };
  }

  const record = parsed && typeof parsed === 'object' ? (parsed as Partial<T> & { error?: unknown }) : null;
  const serverError = record && typeof record.error === 'string' && record.error.trim() ? record.error.trim() : '';

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      data: record,
      error: serverError || `${fallbackMessage} (${httpStatusLabel(response)}).`,
    };
  }

  if (!record) {
    return {
      ok: false,
      status: response.status,
      data: null,
      error: `${fallbackMessage} (${httpStatusLabel(response)}): unexpected response format.`,
    };
  }

  return { ok: true, status: response.status, data: record as T, error: null };
}
