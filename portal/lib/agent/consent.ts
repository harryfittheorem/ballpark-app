import { loadClient } from './grants';
import { mcpResource, validChallenge } from './tokens';

export interface ConsentRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  resource: string;
}

export type ConsentCheck = { ok: true; request: ConsentRequest } | { ok: false; message: string; redirect?: string };

/**
 * Validate an authorization request. Errors that could be caused by a
 * tampered redirect URI are shown on the page, never redirected (RFC 6749 §4.1.2.1).
 */
export async function checkConsentRequest(params: Record<string, string | undefined>, origin: string): Promise<ConsentCheck> {
  const client = params.client_id ? await loadClient(params.client_id) : null;
  if (!client) return { ok: false, message: 'This agent is not registered with Clubhouse.' };
  const redirectUri = params.redirect_uri ?? '';
  if (!client.redirect_uris.includes(redirectUri)) return { ok: false, message: 'The agent’s return address does not match its registration.' };
  const fail = (error: string, description: string): ConsentCheck => {
    const url = new URL(redirectUri);
    url.searchParams.set('error', error);
    url.searchParams.set('error_description', description);
    if (params.state) url.searchParams.set('state', params.state);
    return { ok: false, message: description, redirect: url.toString() };
  };
  if (params.response_type !== 'code') return fail('unsupported_response_type', 'Only the authorization code flow is supported.');
  if (params.code_challenge_method !== 'S256' || !validChallenge(params.code_challenge)) return fail('invalid_request', 'PKCE with S256 is required.');
  const resource = mcpResource(origin);
  if (params.resource && params.resource.replace(/\/$/, '') !== resource) return fail('invalid_target', 'This server only issues access to its own MCP endpoint.');
  return { ok: true, request: {
    clientId: client.id, clientName: client.client_name, redirectUri, codeChallenge: params.code_challenge!,
    state: params.state ?? null, resource,
  } };
}
