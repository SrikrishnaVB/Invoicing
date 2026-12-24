import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const PROVIDER = 'zoho_workdrive' as const;

export const ALLOWED_ACCOUNTS_DOMAINS = new Set([
  'https://accounts.zoho.com',
  'https://accounts.zoho.in',
  'https://accounts.zoho.eu',
  'https://accounts.zoho.com.au',
  'https://accounts.zoho.jp',
  'https://accounts.zohocloud.ca',
  'https://accounts.zoho.sa',
]);

const ALLOWED_API_HOSTS = new Set([
  'www.zohoapis.com',
  'www.zohoapis.in',
  'www.zohoapis.eu',
  'www.zohoapis.com.au',
  'www.zohoapis.jp',
  'www.zohoapis.ca',
  'www.zohoapis.sa',
  'workdrive.zoho.com',
  'workdrive.zoho.in',
  'workdrive.zoho.eu',
  'workdrive.zoho.com.au',
  'workdrive.zoho.jp',
  'workdrive.zohocloud.ca',
  'workdrive.zoho.sa',
]);

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(
      res.status >= 400 ? 502 : 500,
      `Unexpected non-JSON response from Zoho (HTTP ${res.status}).`,
    );
  }
}

export function safeReturnPath(raw: unknown): string {
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')) {
    return raw;
  }
  return '/settings';
}

export interface VercelApiRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface VercelApiResponse {
  status: (code: number) => VercelApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  send: (body: string) => void;
  redirect?: (statusOrUrl: number | string, url?: string) => void;
}

export function getServerEnv(name: string, fallbackName?: string): string {
  const val = process.env[name]?.trim();
  if (val) return val;
  if (fallbackName) {
    const fb = process.env[fallbackName]?.trim();
    if (fb) return fb;
  }
  return '';
}

export function requireServerEnv(name: string, fallbackName?: string): string {
  const val = getServerEnv(name, fallbackName);
  if (!val) {
    throw new Error(
      `Missing server environment variable "${name}". Add it in Vercel Project Settings → Environment Variables.`,
    );
  }
  return val;
}

export function normalizeAccountsDomain(domain?: unknown): string {
  if (typeof domain === 'string' && ALLOWED_ACCOUNTS_DOMAINS.has(domain.trim())) {
    return domain.trim();
  }
  return getServerEnv('ZOHO_ACCOUNTS_DOMAIN') || 'https://accounts.zoho.in';
}

export function deriveWorkDriveApiBase(accountsDomain: string, apiDomain?: string): string {
  if (apiDomain && apiDomain.trim()) {
    try {
      const parsed = new URL(apiDomain.trim());
      if (parsed.protocol === 'https:' && ALLOWED_API_HOSTS.has(parsed.hostname)) {
        const host = parsed.hostname.replace(/^workdrive\.zoho\./, 'www.zohoapis.');
        if (ALLOWED_API_HOSTS.has(host)) {
          return `https://${host}`;
        }
      }
    } catch {
      // Fall back to accountsDomain mapping below.
    }
  }
  const safeAccounts = normalizeAccountsDomain(accountsDomain);
  return safeAccounts
    .replace('https://accounts.zohocloud.ca', 'https://www.zohoapis.ca')
    .replace('https://accounts.', 'https://www.zohoapis.')
    .replace(/\/$/, '');
}

export function getServiceClient() {
  const url = requireServerEnv('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const serviceKey = requireServerEnv('SUPABASE_SERVICE_ROLE_KEY');
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}

export function getRequestOrigin(req: VercelApiRequest): string {
  const configuredOrigin = getServerEnv('APP_ORIGIN');
  if (configuredOrigin) {
    return configuredOrigin.replace(/\/$/, '');
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const protoRaw = Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || 'https';
  const proto = protoRaw === 'http' || protoRaw === 'https' ? protoRaw : 'https';
  const hostRaw = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader || '';
  const host = hostRaw.split(',')[0].trim();
  if (!host || !/^[a-zA-Z0-9.-]+(:\d+)?$/.test(host)) {
    throw new HttpError(400, 'Unable to determine valid host URL.');
  }
  return `${proto}://${host}`;
}

export function validateRedirectOrigin(candidate: unknown, fallbackOrigin: string): string {
  if (typeof candidate !== 'string' || !candidate.trim()) return fallbackOrigin;
  try {
    const parsed = new URL(candidate.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fallbackOrigin;
    const normalized = parsed.origin;
    const allowRaw = getServerEnv('ALLOWED_ORIGINS');
    const allowList = new Set<string>(
      [
        fallbackOrigin,
        getServerEnv('APP_ORIGIN'),
        ...allowRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ]
        .filter(Boolean)
        .map((o) => {
          try {
            return new URL(o).origin;
          } catch {
            return '';
          }
        })
        .filter(Boolean),
    );
    return allowList.has(normalized) ? normalized : fallbackOrigin;
  } catch {
    return fallbackOrigin;
  }
}

export function getCallbackUrl(req: VercelApiRequest): string {
  const configured = getServerEnv('ZOHO_REDIRECT_URI');
  if (configured) return configured;
  return `${getRequestOrigin(req)}/api/zoho/callback`;
}

export async function getAuthenticatedOwnerCompanyFromToken(accessToken: string) {
  if (!accessToken) {
    throw new HttpError(401, 'Authentication required. Please sign in to BillMint.');
  }

  const url = requireServerEnv('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const anonKey = requireServerEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();

  if (userError || !user) {
    throw new HttpError(401, 'Invalid or expired session. Please sign in again.');
  }

  const service = getServiceClient();
  const { data: company, error: companyError } = await service
    .from('companies')
    .select('id, owner_id, name')
    .eq('owner_id', user.id)
    .maybeSingle();

  if (companyError) {
    throw new HttpError(500, companyError.message);
  }
  if (!company) {
    throw new HttpError(404, 'No company profile found for this account.');
  }

  return { user, company, service };
}

export async function getAuthenticatedOwnerCompany(req: VercelApiRequest) {
  const authHeaderRaw = req.headers.authorization;
  const authHeader = Array.isArray(authHeaderRaw) ? authHeaderRaw[0] : authHeaderRaw || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'Authentication required. Please sign in to BillMint.');
  }
  return getAuthenticatedOwnerCompanyFromToken(authHeader.slice(7).trim());
}

function getStateSecret(): string {
  return (
    getServerEnv('CLOUD_OAUTH_STATE_SECRET') ||
    requireServerEnv('SUPABASE_SERVICE_ROLE_KEY')
  );
}

export function signOAuthState(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getStateSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyOAuthState(token: string): Record<string, unknown> {
  const [data, sig] = token.split('.');
  if (!data || !sig) throw new Error('Invalid OAuth state.');

  const expected = crypto.createHmac('sha256', getStateSecret()).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('OAuth state signature mismatch.');
  }

  const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
    throw new Error('OAuth state expired. Please try connecting again.');
  }
  return parsed;
}

export function buildZohoAuthorizeUrl(
  accountsDomain: string,
  redirectUri: string,
  state: string,
): string {
  const clientId = requireServerEnv('ZOHO_CLIENT_ID');
  requireServerEnv('ZOHO_CLIENT_SECRET');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope:
      'WorkDrive.team.READ,WorkDrive.workspace.READ,WorkDrive.files.READ,WorkDrive.files.CREATE,WorkDrive.files.UPDATE,WorkDrive.files.DELETE',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${accountsDomain}/oauth/v2/auth?${params.toString()}`;
}

export async function exchangeZohoCode(
  accountsDomain: string,
  code: string,
  redirectUri: string,
) {
  const clientId = requireServerEnv('ZOHO_CLIENT_ID');
  const clientSecret = requireServerEnv('ZOHO_CLIENT_SECRET');

  const res = await fetch(`${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = await parseJsonSafe<Record<string, unknown>>(res);
  if (!res.ok || data.error || typeof data.access_token !== 'string') {
    throw new Error(String(data.error || 'Zoho WorkDrive OAuth token exchange failed.'));
  }

  const accessToken = data.access_token;
  const apiDomain = typeof data.api_domain === 'string' ? data.api_domain : '';
  const workdriveBase = deriveWorkDriveApiBase(accountsDomain, apiDomain);
  let accountLabel = `Zoho WorkDrive (${accountsDomain.replace('https://accounts.', '')})`;

  try {
    const meRes = await fetch(`${workdriveBase}/workdrive/api/v1/users/me`, {
      headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
    });
    if (meRes.ok) {
      const meJson = await parseJsonSafe<{
        data?: { attributes?: { email_id?: string; display_name?: string } };
      }>(meRes);
      const email = meJson?.data?.attributes?.email_id;
      const name = meJson?.data?.attributes?.display_name;
      if (email || name) {
        accountLabel = email ? `${name ? `${name} · ` : ''}${email}` : String(name);
      }
    }
  } catch {
    // Optional profile lookup
  }

  return {
    access_token: accessToken,
    refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : '',
    expires_at: new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString(),
    account_label: accountLabel,
    accounts_domain: accountsDomain,
    api_domain: apiDomain,
    workdrive_base: workdriveBase,
  };
}

export async function getValidWorkDriveSession(
  service: ReturnType<typeof getServiceClient>,
  ownerId: string,
  companyId: string,
) {
  const { data: conn, error: connErr } = await service
    .from('zoho_workdrive_connections')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('company_id', companyId)
    .maybeSingle();

  if (connErr || !conn) {
    throw new Error('Zoho WorkDrive is not connected. Connect it in Settings or the Issue dialog.');
  }

  const { data: tok, error: tokErr } = await service
    .from('zoho_workdrive_tokens')
    .select('*')
    .eq('connection_id', conn.id)
    .eq('owner_id', ownerId)
    .maybeSingle();

  if (tokErr || !tok) {
    throw new Error('Zoho WorkDrive tokens not found. Please reconnect in Settings.');
  }

  const accountsDomain = normalizeAccountsDomain(conn.accounts_domain);
  const workdriveBase = deriveWorkDriveApiBase(
    accountsDomain,
    (tok.workdrive_base as string) || (tok.api_domain as string) || undefined,
  );

  const expiresMs = tok.expires_at ? Date.parse(tok.expires_at) : 0;
  if (tok.access_token && expiresMs > Date.now() + 60_000) {
    return {
      accessToken: tok.access_token as string,
      workdriveBase,
      conn,
    };
  }

  if (!tok.refresh_token) {
    throw new HttpError(401, 'Zoho WorkDrive session expired. Please reconnect in Settings.');
  }

  const clientId = requireServerEnv('ZOHO_CLIENT_ID');
  const clientSecret = requireServerEnv('ZOHO_CLIENT_SECRET');

  const res = await fetch(`${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: tok.refresh_token,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    }),
  });
  const data = await parseJsonSafe<Record<string, unknown>>(res);
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new HttpError(401, String(data.error || 'Failed to refresh Zoho WorkDrive token.'));
  }

  const nextExpires = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString();
  const tokenUpdate: Record<string, string> = {
    access_token: data.access_token,
    expires_at: nextExpires,
  };
  if (typeof data.refresh_token === 'string' && data.refresh_token.trim()) {
    tokenUpdate.refresh_token = data.refresh_token.trim();
  }
  const { error: tokUpdErr } = await service
    .from('zoho_workdrive_tokens')
    .update(tokenUpdate)
    .eq('connection_id', conn.id)
    .eq('owner_id', ownerId);
  if (tokUpdErr) {
    throw new HttpError(500, `Failed to persist refreshed Zoho token: ${tokUpdErr.message}`);
  }

  return {
    accessToken: data.access_token,
    workdriveBase,
    conn,
  };
}

async function fetchChildFolders(
  workdriveBase: string,
  accessToken: string,
  parentId: string,
): Promise<Array<{ id: string; name: string }>> {
  const res = await fetch(
    `${workdriveBase}/workdrive/api/v1/files/${encodeURIComponent(parentId)}/files?filter%5Btype%5D=folder&page%5Blimit%5D=50`,
    { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } },
  );
  if (!res.ok) return [];
  const json = await parseJsonSafe<{
    data?: Array<{ id?: string; attributes?: { name?: string } }>;
  }>(res);
  const out: Array<{ id: string; name: string }> = [];
  for (const item of json?.data ?? []) {
    if (item?.id && item?.attributes?.name) {
      out.push({ id: item.id, name: item.attributes.name });
    }
  }
  return out;
}

export async function listWorkDriveFolders(accessToken: string, workdriveBase: string) {
  const folders: Array<{ id: string; name: string; team_name?: string }> = [];
  const seen = new Set<string>();
  const addFolder = (id: string, name: string, team_name?: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    folders.push({ id, name, team_name });
  };

  const meRes = await fetch(`${workdriveBase}/workdrive/api/v1/users/me`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  const meJson = await parseJsonSafe<{ data?: { id?: string } }>(meRes);
  const userId = meJson?.data?.id;
  if (!meRes.ok || !userId) {
    throw new Error('Unable to read Zoho WorkDrive user profile.');
  }

  // 1. My Folders (privatespace can return either an array or single object)
  const privRes = await fetch(
    `${workdriveBase}/workdrive/api/v1/users/${encodeURIComponent(userId)}/privatespace`,
    {
      headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
    },
  );
  if (privRes.ok) {
    const privJson = await parseJsonSafe<{
      data?: { id?: string } | Array<{ id?: string }>;
    }>(privRes);
    const privNode = Array.isArray(privJson?.data) ? privJson.data[0] : privJson?.data;
    const privId = privNode?.id;
    if (privId) {
      addFolder(privId, 'My Folders', 'Personal');
      const level1 = await fetchChildFolders(workdriveBase, accessToken, privId);
      for (const f1 of level1) {
        addFolder(f1.id, f1.name, 'My Folders');
        const level2 = await fetchChildFolders(workdriveBase, accessToken, f1.id);
        for (const f2 of level2) {
          addFolder(f2.id, `${f1.name} / ${f2.name}`, 'My Folders');
        }
      }
    }
  }

  // 2. Team Folders + 2 levels of subfolders
  const teamsRes = await fetch(
    `${workdriveBase}/workdrive/api/v1/users/${encodeURIComponent(userId)}/teams`,
    {
      headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
    },
  );
  if (teamsRes.ok) {
    const teamsJson = await parseJsonSafe<{
      data?: Array<{ id?: string; attributes?: { name?: string } }>;
    }>(teamsRes);
    for (const team of teamsJson?.data ?? []) {
      const teamId = team?.id;
      const teamName = team?.attributes?.name || 'Team';
      if (!teamId) continue;

      const tfRes = await fetch(
        `${workdriveBase}/workdrive/api/v1/teams/${encodeURIComponent(teamId)}/teamfolders`,
        {
          headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
        },
      );
      if (tfRes.ok) {
        const tfJson = await parseJsonSafe<{
          data?: Array<{ id?: string; attributes?: { name?: string } }>;
        }>(tfRes);
        for (const tf of tfJson?.data ?? []) {
          if (tf?.id && tf?.attributes?.name) {
            addFolder(tf.id, tf.attributes.name, teamName);
            const sub1 = await fetchChildFolders(workdriveBase, accessToken, tf.id);
            for (const s1 of sub1) {
              addFolder(s1.id, `${tf.attributes.name} / ${s1.name}`, teamName);
              const sub2 = await fetchChildFolders(workdriveBase, accessToken, s1.id);
              for (const s2 of sub2) {
                addFolder(s2.id, `${tf.attributes.name} / ${s1.name} / ${s2.name}`, teamName);
              }
            }
          }
        }
      }
    }
  }

  return folders;
}
