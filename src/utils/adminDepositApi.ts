export const ADMIN_DEPOSIT_PAYMENT_ENDPOINT = '/.netlify/functions/admin-deposit-payment';

export interface AdminDepositApiResult<T = Record<string, any>> {
  ok: boolean;
  status: number;
  data: T & {
    success?: boolean;
    error?: string;
    nonJsonResponse?: boolean;
  };
}

/**
 * Parses an HTTP response from the admin deposit payment function cleanly.
 * Never throws SyntaxError on HTML 404/502/504 or plain-text gateway responses.
 */
export async function parseAdminDepositApiResponse<T = Record<string, any>>(
  response: Pick<Response, 'ok' | 'status' | 'headers' | 'text'>
): Promise<AdminDepositApiResult<T>> {
  const status = typeof response.status === 'number' ? response.status : 0;
  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
  const rawText = await response.text();
  const trimmed = (rawText || '').trim();

  const looksHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML');

  if (!trimmed || looksHtml) {
    return {
      ok: false,
      status: status || 502,
      data: {
        success: false,
        nonJsonResponse: true,
        error: looksHtml
          ? `Deposit payment service returned an unexpected HTML error response (HTTP ${status || 502}). Please verify the Netlify function route and try again.`
          : `Deposit payment service returned an empty response (HTTP ${status || 502}). Please try again.`,
      } as T & { success: false; error: string; nonJsonResponse: true },
    };
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') {
      return {
        ok: false,
        status: status || 502,
        data: {
          success: false,
          nonJsonResponse: true,
          error: `Deposit payment service returned an invalid JSON payload (HTTP ${status || 502}).`,
        } as T & { success: false; error: string; nonJsonResponse: true },
      };
    }

    return {
      ok: Boolean(response.ok),
      status,
      data: parsed as T & { success?: boolean; error?: string },
    };
  } catch {
    return {
      ok: false,
      status: status || 502,
      data: {
        success: false,
        nonJsonResponse: true,
        error: `Deposit payment service returned a non-JSON response (HTTP ${status || 502}). Please try again or check Netlify function logs.`,
      } as T & { success: false; error: string; nonJsonResponse: true },
    };
  }
}

export async function postAdminDepositPaymentApi<T = Record<string, any>>(
  accessToken: string,
  payload: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
  endpoint: string = ADMIN_DEPOSIT_PAYMENT_ENDPOINT
): Promise<AdminDepositApiResult<T>> {
  const cleanToken = (accessToken || '').trim();
  if (!cleanToken) {
    throw new Error('You must sign in as an authorized quotation administrator.');
  }

  const actualFetch = fetchFn === (typeof window !== 'undefined' ? window.fetch : fetch) && typeof window !== 'undefined' ? window.fetch.bind(window) : (fetchFn || fetch);
  const response = await actualFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cleanToken}`,
    },
    body: JSON.stringify(payload),
  });

  return parseAdminDepositApiResponse<T>(response);
}
