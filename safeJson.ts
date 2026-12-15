/**
 * Safely parses JSON from a fetch Response without throwing raw
 * `Unexpected token '<', "<!doctype "... is not valid JSON` errors when a
 * proxy, restart, or fallback route returns HTML or empty text.
 */
export async function parseJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackError = 'Server returned an unexpected response. Please refresh the page and try again.',
): Promise<T> {
  const text = await res.text();
  if (!text.trim()) {
    return {} as T;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = text.trim();
  const looksLikeHtml = trimmed.startsWith('<');
  const looksLikeJson =
    contentType.includes('application/json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (looksLikeHtml || !looksLikeJson) {
    throw new Error(fallbackError);
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(fallbackError);
  }
}
