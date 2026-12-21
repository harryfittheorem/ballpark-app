import {
  META_LEAD_FORM_SCOPES,
  META_REQUIRED_SCOPES,
  type MetaFormQuestion,
  type MetaGraphLeadDetail,
  type MetaTokenPermissionDiagnostics,
} from "./meta-lead-ads-types";

export const META_GRAPH_VERSION = "v22.0";
export const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
export const META_OAUTH_BASE = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;

export interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  configId?: string;
}

export interface MetaPageWithToken {
  id: string;
  name: string;
  category?: string;
  access_token: string;
}

export interface MetaGraphFormItem {
  id: string;
  name: string;
  status: string;
  locale?: string;
  leads_count?: number;
  questions: MetaFormQuestion[];
}

export interface MetaGraphTransport {
  fetch(url: string, init?: RequestInit): Promise<Response>;
}

const defaultTransport: MetaGraphTransport = {
  fetch: (url, init) => fetch(url, init),
};

export function readMetaOAuthConfig(redirectUri: string): MetaOAuthConfig | null {
  const appId = (process.env.CRM_META_APP_ID || process.env.META_APP_ID || "").trim();
  const appSecret = (process.env.CRM_META_APP_SECRET || process.env.META_APP_SECRET || "").trim();
  const configId = (process.env.CRM_META_LOGIN_CONFIG_ID || process.env.META_LOGIN_CONFIG_ID || "").trim() || undefined;
  if (!appId || !appSecret) return null;
  return { appId, appSecret, redirectUri, configId };
}

export function buildMetaOAuthUrl(params: {
  appId: string;
  redirectUri: string;
  state: string;
  configId?: string;
}): string {
  const url = new URL(META_OAUTH_BASE);
  url.searchParams.set("client_id", params.appId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("response_type", "code");
  if (params.configId) {
    url.searchParams.set("config_id", params.configId);
    url.searchParams.set("override_default_response_type", "true");
  } else {
    url.searchParams.set("scope", META_REQUIRED_SCOPES.join(","));
  }
  return url.toString();
}

async function parseGraphJson<T>(res: Response, fallbackError: string): Promise<T> {
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`${fallbackError} (HTTP ${res.status})`);
  }
  if (!res.ok || parsed.error) {
    const errObj = parsed.error as { message?: string; code?: number } | undefined;
    const msg = errObj?.message ? `${fallbackError}: ${errObj.message}` : `${fallbackError} (HTTP ${res.status})`;
    throw new Error(msg.slice(0, 300));
  }
  return parsed as T;
}

export function buildMissingScopesGuidance(
  missingScopes: string[],
  options: { usingSystemUser?: boolean; grantedScopes?: string[] } = {}
): string | null {
  if (missingScopes.length === 0) return null;
  const missingList = missingScopes.join(", ");
  const hasAdsRead = options.grantedScopes?.includes("ads_read");
  if (options.usingSystemUser) {
    const prefix = hasAdsRead
      ? `META_SYSTEM_USER_TOKEN has ads_read for Marketing reports, but is missing Lead Form scopes: ${missingList}.`
      : `META_SYSTEM_USER_TOKEN is missing required Lead Form scopes: ${missingList}.`;
    return `${prefix} Regenerate your Meta System User token in Meta Business Settings with ${META_REQUIRED_SCOPES.join(", ")} (and assign your Facebook Page to the System User), then update META_SYSTEM_USER_TOKEN in Replit Secrets.`;
  }
  return `This Meta access token is missing required Lead Form permissions: ${missingList}. Re-authorize or generate a token with ${META_LEAD_FORM_SCOPES.join(", ")} and ensure your Facebook Page is assigned.`;
}

interface RawMetaPage {
  id?: string;
  name?: string;
  category?: string;
  access_token?: string;
}

interface RawMetaBusiness {
  id?: string;
  name?: string;
}

interface RawMetaForm {
  id?: string;
  name?: string;
  status?: string;
  locale?: string;
  leads_count?: number;
  questions?: {
    key?: string;
    label?: string;
    type?: string;
    options?: { key?: string; value?: string }[];
  }[];
}

export class MetaGraphClient {
  private readonly transport: MetaGraphTransport;

  constructor(transport: MetaGraphTransport = defaultTransport) {
    this.transport = transport;
  }

  private async fetchAllPages<T>(
    initialUrl: string,
    headers: Record<string, string>,
    fallbackError: string,
    maxPages = 15
  ): Promise<T[]> {
    const rows: T[] = [];
    let nextUrl: string | null = initialUrl;
    let pagesFetched = 0;

    while (nextUrl && pagesFetched < maxPages) {
      const res = await this.transport.fetch(nextUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(15000),
      });
      const payload = await parseGraphJson<{
        data?: T[];
        paging?: { next?: string };
      }>(res, fallbackError);
      if (Array.isArray(payload.data)) {
        rows.push(...payload.data);
      }
      pagesFetched += 1;
      const candidate = typeof payload.paging?.next === "string" ? payload.paging.next.trim() : "";
      nextUrl =
        candidate && candidate.startsWith("https://graph.facebook.com/") && candidate !== nextUrl
          ? candidate
          : null;
    }

    return rows;
  }

  async inspectTokenPermissions(
    accessToken: string,
    options: { usingSystemUser?: boolean } = {}
  ): Promise<MetaTokenPermissionDiagnostics | null> {
    const token = accessToken.trim();
    if (!token) return null;
    try {
      const res = await this.transport.fetch(`${META_GRAPH_BASE}/me/permissions?limit=100`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(12000),
      });
      const payload = await parseGraphJson<{
        data?: { permission?: string; status?: string }[];
      }>(res, "Could not inspect Meta token permissions");
      const granted: string[] = [];
      const declined: string[] = [];
      for (const row of payload.data || []) {
        const perm = typeof row?.permission === "string" ? row.permission.trim() : "";
        if (!perm) continue;
        if (row.status === "granted") {
          if (!granted.includes(perm)) granted.push(perm);
        } else {
          if (!declined.includes(perm)) declined.push(perm);
        }
      }
      const missingRequired = META_LEAD_FORM_SCOPES.filter((scope) => !granted.includes(scope));
      return {
        granted,
        declined,
        missing_required: missingRequired,
        has_all_lead_scopes: missingRequired.length === 0,
        guidance: buildMissingScopesGuidance(missingRequired, {
          usingSystemUser: options.usingSystemUser,
          grantedScopes: granted,
        }),
      };
    } catch {
      return null;
    }
  }

  async exchangeCodeForLongLivedUserToken(
    config: MetaOAuthConfig,
    code: string
  ): Promise<{ access_token: string; expires_in?: number }> {
    const tokenUrl = new URL(`${META_GRAPH_BASE}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", config.appId);
    tokenUrl.searchParams.set("client_secret", config.appSecret);
    tokenUrl.searchParams.set("redirect_uri", config.redirectUri);
    tokenUrl.searchParams.set("code", code);

    const shortRes = await this.transport.fetch(tokenUrl.toString(), {
      method: "GET",
      signal: AbortSignal.timeout(12000),
    });
    const shortData = await parseGraphJson<{ access_token?: string; expires_in?: number }>(
      shortRes,
      "Meta OAuth code exchange failed"
    );
    if (!shortData.access_token) {
      throw new Error("Meta OAuth did not return an access token");
    }

    // Attempt exchange for long-lived user token (60 days); fall back to short-lived if unavailable.
    try {
      const longUrl = new URL(`${META_GRAPH_BASE}/oauth/access_token`);
      longUrl.searchParams.set("grant_type", "fb_exchange_token");
      longUrl.searchParams.set("client_id", config.appId);
      longUrl.searchParams.set("client_secret", config.appSecret);
      longUrl.searchParams.set("fb_exchange_token", shortData.access_token);
      const longRes = await this.transport.fetch(longUrl.toString(), {
        method: "GET",
        signal: AbortSignal.timeout(12000),
      });
      if (longRes.ok) {
        const longData = await parseGraphJson<{ access_token?: string; expires_in?: number }>(
          longRes,
          "Long-lived token exchange failed"
        );
        if (longData.access_token) {
          return { access_token: longData.access_token, expires_in: longData.expires_in };
        }
      }
    } catch {
      // Fall back to the initial token.
    }

    return { access_token: shortData.access_token, expires_in: shortData.expires_in };
  }

  async fetchUserProfileAndPages(userAccessToken: string): Promise<{
    user: { id: string; name: string };
    pages: MetaPageWithToken[];
  }> {
    const headers = { Authorization: `Bearer ${userAccessToken}` };
    const [meRes, directPages] = await Promise.all([
      this.transport.fetch(`${META_GRAPH_BASE}/me?fields=id,name`, {
        headers,
        signal: AbortSignal.timeout(12000),
      }),
      this.fetchAllPages<RawMetaPage>(
        `${META_GRAPH_BASE}/me/accounts?fields=id,name,category,access_token&limit=100`,
        headers,
        "Could not list Facebook Pages"
      ),
    ]);

    const me = await parseGraphJson<{ id?: string; name?: string }>(
      meRes,
      "Could not read Facebook user profile"
    );

    const merged = new Map<string, MetaPageWithToken>();
    const rememberPages = (items: RawMetaPage[]) => {
      for (const p of items) {
        if (!p.id || !p.name || !p.access_token) continue;
        const id = String(p.id);
        if (!merged.has(id)) {
          merged.set(id, {
            id,
            name: String(p.name),
            category: p.category ? String(p.category) : undefined,
            access_token: String(p.access_token),
          });
        }
      }
    };

    rememberPages(directPages);

    // Also discover Pages owned by or shared with Business Manager (matches Marketing ad account discovery).
    try {
      const businesses = await this.fetchAllPages<RawMetaBusiness>(
        `${META_GRAPH_BASE}/me/businesses?fields=id,name&limit=50`,
        headers,
        "Could not list Meta Businesses",
        5
      );
      for (const business of businesses) {
        if (typeof business.id !== "string" || !/^\d+$/.test(business.id)) continue;
        for (const edge of ["owned_pages", "client_pages"] as const) {
          try {
            const bizPages = await this.fetchAllPages<RawMetaPage>(
              `${META_GRAPH_BASE}/${encodeURIComponent(business.id)}/${edge}?fields=id,name,category,access_token&limit=100`,
              headers,
              `Could not list Business ${edge}`,
              10
            );
            rememberPages(bizPages);
          } catch {
            // Skip unavailable edge; continue checking other edges/businesses.
          }
        }
      }
    } catch {
      // Business Manager discovery is optional; proceed with /me/accounts results.
    }

    return {
      user: { id: String(me.id || ""), name: String(me.name || "Facebook User") },
      pages: [...merged.values()],
    };
  }

  async resolvePagesFromAccessToken(accessToken: string): Promise<{
    user: { id: string; name: string };
    pages: MetaPageWithToken[];
  }> {
    const token = accessToken.trim();
    const headers = { Authorization: `Bearer ${token}` };

    // First try standard User / System User token (/me/accounts)
    try {
      const result = await this.fetchUserProfileAndPages(token);
      if (result.pages.length > 0) return result;
    } catch {
      // May be a direct Page Access Token where /me/accounts is not supported; fall through.
    }

    // Fallback: direct Page Access Token (/me?fields=id,name,category)
    const pageRes = await this.transport.fetch(`${META_GRAPH_BASE}/me?fields=id,name,category`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    const pageData = await parseGraphJson<{ id?: string; name?: string; category?: string }>(
      pageRes,
      "Could not verify Meta access token"
    );
    if (pageData.id && pageData.name && pageData.category) {
      return {
        user: { id: String(pageData.id), name: `${pageData.name} (Page Token)` },
        pages: [
          {
            id: String(pageData.id),
            name: String(pageData.name),
            category: String(pageData.category),
            access_token: token,
          },
        ],
      };
    }

    return {
      user: { id: String(pageData.id || ""), name: String(pageData.name || "Meta Account") },
      pages: [],
    };
  }

  async subscribePageLeadgen(pageId: string, pageAccessToken: string): Promise<boolean> {
    const url = new URL(`${META_GRAPH_BASE}/${encodeURIComponent(pageId)}/subscribed_apps`);
    url.searchParams.set("subscribed_fields", "leadgen");
    const res = await this.transport.fetch(url.toString(), {
      method: "POST",
      headers: { Authorization: `Bearer ${pageAccessToken}` },
      signal: AbortSignal.timeout(12000),
    });
    const data = await parseGraphJson<{ success?: boolean }>(
      res,
      "Could not subscribe Page to leadgen webhooks"
    );
    return data.success === true;
  }

  async unsubscribePageLeadgen(pageId: string, pageAccessToken: string): Promise<boolean> {
    const res = await this.transport.fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(pageId)}/subscribed_apps`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${pageAccessToken}` },
        signal: AbortSignal.timeout(12000),
      }
    );
    const data = await parseGraphJson<{ success?: boolean }>(
      res,
      "Could not unsubscribe Page from leadgen webhooks"
    );
    return data.success === true;
  }

  async fetchPageLeadgenForms(pageId: string, pageAccessToken: string): Promise<MetaGraphFormItem[]> {
    const url = `${META_GRAPH_BASE}/${encodeURIComponent(pageId)}/leadgen_forms?fields=id,name,status,locale,leads_count,questions&limit=100`;
    const rows = await this.fetchAllPages<RawMetaForm>(
      url,
      { Authorization: `Bearer ${pageAccessToken}` },
      "Could not fetch Lead Ad forms from Facebook",
      15
    );

    const seen = new Set<string>();
    const results: MetaGraphFormItem[] = [];
    for (const item of rows) {
      if (!item.id || !item.name) continue;
      const id = String(item.id);
      if (seen.has(id)) continue;
      seen.add(id);
      results.push({
        id,
        name: String(item.name),
        status: String(item.status || "ACTIVE"),
        locale: item.locale ? String(item.locale) : undefined,
        leads_count: typeof item.leads_count === "number" ? item.leads_count : 0,
        questions: (item.questions || [])
          .filter((q) => q.key || q.label)
          .map((q) => ({
            key: String(q.key || q.label || "").trim(),
            label: String(q.label || q.key || "").trim(),
            type: String(q.type || "CUSTOM"),
            ...(Array.isArray(q.options)
              ? {
                  options: q.options
                    .filter((o) => o && (o.value || o.key))
                    .map((o) => ({
                      ...(o.key ? { key: String(o.key) } : {}),
                      value: String(o.value || o.key || ""),
                    })),
                }
              : {}),
          })),
      });
    }
    return results;
  }

  async fetchLeadDetails(leadgenId: string, pageAccessToken: string): Promise<MetaGraphLeadDetail> {
    const fields = [
      "id",
      "created_time",
      "field_data",
      "form_id",
      "ad_id",
      "ad_name",
      "adset_id",
      "adset_name",
      "campaign_id",
      "campaign_name",
      "platform",
      "is_organic",
    ].join(",");
    const res = await this.transport.fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(leadgenId)}?fields=${fields}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${pageAccessToken}` },
        signal: AbortSignal.timeout(12000),
      }
    );
    const data = await parseGraphJson<MetaGraphLeadDetail>(
      res,
      "Could not fetch lead details from Meta Graph API"
    );
    if (!data.id) {
      throw new Error("Meta Graph API returned an invalid lead payload");
    }
    return data;
  }
}
