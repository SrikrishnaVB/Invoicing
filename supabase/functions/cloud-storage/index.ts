// Supabase Edge Function: Server-side Zoho WorkDrive OAuth, Folder Listing, Upload & Delete
// Secrets required in Supabase Edge Function Secrets (never in browser code):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
//   ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET
//   Optional: ZOHO_WORKDRIVE_FOLDER_ID (fallback if no folder selected in Settings)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const PROVIDER = 'zoho_workdrive' as const;

const ALLOWED_ACCOUNTS_DOMAINS = new Set([
  'https://accounts.zoho.com',
  'https://accounts.zoho.in',
  'https://accounts.zoho.eu',
  'https://accounts.zoho.com.au',
  'https://accounts.zoho.jp',
  'https://accounts.zohocloud.ca',
  'https://accounts.zoho.sa',
]);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function getEnv(name: string): string {
  return Deno.env.get(name)?.trim() ?? '';
}

function normalizeAccountsDomain(domain?: unknown): string {
  if (typeof domain === 'string' && ALLOWED_ACCOUNTS_DOMAINS.has(domain.trim())) {
    return domain.trim();
  }
  return getEnv('ZOHO_ACCOUNTS_DOMAIN') || 'https://accounts.zoho.in';
}

function deriveWorkDriveApiBase(accountsDomain: string, apiDomain?: string): string {
  if (apiDomain && apiDomain.startsWith('https://')) {
    return apiDomain.replace('www.zohoapis.', 'workdrive.zoho.').replace(/\/$/, '');
  }
  return accountsDomain.replace('https://accounts.', 'https://workdrive.').replace(/\/$/, '');
}

function getServiceClient() {
  const url = getEnv('SUPABASE_URL');
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    throw new Error('Server Supabase configuration is missing.');
  }
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}

async function getAuthenticatedOwnerCompany(req: Request) {
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('Authentication required.');
  }
  const url = getEnv('SUPABASE_URL');
  const anonKey = getEnv('SUPABASE_ANON_KEY');
  if (!url || !anonKey) {
    throw new Error('Server Supabase configuration is missing.');
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();

  if (userError || !user) {
    throw new Error('Invalid or expired user session.');
  }

  const service = getServiceClient();
  const { data: company, error: companyError } = await service
    .from('companies')
    .select('id, owner_id, name')
    .eq('owner_id', user.id)
    .maybeSingle();

  if (companyError || !company) {
    throw new Error('No owned company profile found for this account.');
  }

  return { user, company, service };
}

async function signState(payload: Record<string, unknown>): Promise<string> {
  const secret = getEnv('CLOUD_OAUTH_STATE_SECRET') || getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const data = btoa(JSON.stringify(payload));
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));
  return `${data}.${sig}`;
}

async function verifyState(token: string): Promise<Record<string, unknown>> {
  const [data, sig] = token.split('.');
  if (!data || !sig) throw new Error('Invalid OAuth state.');
  const secret = getEnv('CLOUD_OAUTH_STATE_SECRET') || getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const sigBytes = Uint8Array.from(atob(sig), (c) => c.charCodeAt(0));
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(data));
  if (!valid) throw new Error('OAuth state signature mismatch.');
  const parsed = JSON.parse(atob(data)) as Record<string, unknown>;
  if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
    throw new Error('OAuth state expired. Please try connecting again.');
  }
  return parsed;
}

function getCallbackUrl(req: Request): string {
  const baseUrl = getEnv('SUPABASE_URL');
  if (baseUrl) {
    return `${baseUrl}/functions/v1/cloud-storage?action=oauth_callback`;
  }
  const u = new URL(req.url);
  return `${u.origin}${u.pathname}?action=oauth_callback`;
}

function buildZohoAuthorizeUrl(
  accountsDomain: string,
  redirectUri: string,
  state: string,
): string {
  const clientId = getEnv('ZOHO_CLIENT_ID');
  if (!clientId) throw new Error('ZOHO_CLIENT_ID is not configured on the server.');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope:
      'WorkDrive.team.READ,WorkDrive.workspace.READ,WorkDrive.files.READ,WorkDrive.files.CREATE,WorkDrive.files.UPDATE,WorkDrive.files.DELETE,ZohoFiles.files.ALL',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${accountsDomain}/oauth/v2/auth?${params.toString()}`;
}

async function exchangeZohoCode(
  accountsDomain: string,
  code: string,
  redirectUri: string,
) {
  const res = await fetch(`${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: getEnv('ZOHO_CLIENT_ID'),
      client_secret: getEnv('ZOHO_CLIENT_SECRET'),
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(data.error || 'Zoho WorkDrive OAuth failed.');
  }

  const workdriveBase = deriveWorkDriveApiBase(accountsDomain, data.api_domain as string | undefined);
  let accountLabel = `Zoho WorkDrive (${accountsDomain.replace('https://accounts.', '')})`;
  try {
    const meRes = await fetch(`${workdriveBase}/api/v1/users/me`, {
      headers: { Authorization: `Zoho-oauthtoken ${data.access_token}` },
    });
    if (meRes.ok) {
      const meJson = await meRes.json();
      const email = meJson?.data?.attributes?.email_id;
      const name = meJson?.data?.attributes?.display_name;
      if (email || name) {
        accountLabel = email ? `${name ? `${name} · ` : ''}${email}` : name;
      }
    }
  } catch {
    // Optional profile lookup
  }

  return {
    access_token: data.access_token as string,
    refresh_token: (data.refresh_token as string) || '',
    expires_at: new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString(),
    account_label: accountLabel,
    metadata: {
      accounts_domain: accountsDomain,
      api_domain: data.api_domain || '',
      workdrive_base: workdriveBase,
    },
  };
}

async function getValidWorkDriveSession(
  service: ReturnType<typeof getServiceClient>,
  companyId: string,
) {
  const { data: conn, error } = await service
    .from('cloud_connections')
    .select('*')
    .eq('company_id', companyId)
    .eq('provider', PROVIDER)
    .maybeSingle();

  if (error || !conn) {
    throw new Error('Zoho WorkDrive is not connected. Connect it in Settings or the Issue dialog.');
  }

  const meta = (conn.metadata ?? {}) as Record<string, string>;
  const accountsDomain = normalizeAccountsDomain(meta.accounts_domain);
  const workdriveBase =
    meta.workdrive_base || deriveWorkDriveApiBase(accountsDomain, meta.api_domain);

  const expiresMs = conn.expires_at ? Date.parse(conn.expires_at) : 0;
  if (conn.access_token && expiresMs > Date.now() + 60_000) {
    return { accessToken: conn.access_token as string, workdriveBase, meta, connId: conn.id };
  }

  if (!conn.refresh_token) {
    throw new Error('Zoho WorkDrive session expired. Please reconnect in Settings.');
  }

  const res = await fetch(`${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: conn.refresh_token,
      client_id: getEnv('ZOHO_CLIENT_ID'),
      client_secret: getEnv('ZOHO_CLIENT_SECRET'),
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error || 'Failed to refresh Zoho WorkDrive token.');
  }

  const nextExpires = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString();
  await service
    .from('cloud_connections')
    .update({
      access_token: data.access_token,
      expires_at: nextExpires,
    })
    .eq('id', conn.id);

  return { accessToken: data.access_token as string, workdriveBase, meta, connId: conn.id };
}

async function listWorkDriveFolders(accessToken: string, workdriveBase: string) {
  const folders: Array<{ id: string; name: string; team_name?: string }> = [];

  // 1. Fetch user info to get ZUID -> teams
  const meRes = await fetch(`${workdriveBase}/api/v1/users/me`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  const meJson = await meRes.json();
  const userId = meJson?.data?.id;
  if (!meRes.ok || !userId) {
    throw new Error('Unable to read Zoho WorkDrive user profile.');
  }

  // Try private space (My Folders)
  const privRes = await fetch(`${workdriveBase}/api/v1/users/${userId}/privatespace`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  if (privRes.ok) {
    const privJson = await privRes.json();
    const privId = privJson?.data?.id;
    if (privId) {
      folders.push({ id: privId, name: 'My Folders', team_name: 'Personal' });
      const subRes = await fetch(
        `${workdriveBase}/api/v1/files/${privId}/files?filter%5Btype%5D=folder&page%5Blimit%5D=50`,
        { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } },
      );
      if (subRes.ok) {
        const subJson = await subRes.json();
        for (const item of subJson?.data ?? []) {
          if (item?.id && item?.attributes?.name) {
            folders.push({
              id: item.id,
              name: item.attributes.name,
              team_name: 'My Folders',
            });
          }
        }
      }
    }
  }

  // 2. Fetch Teams & Team Folders
  const teamsRes = await fetch(`${workdriveBase}/api/v1/users/${userId}/teams`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  if (teamsRes.ok) {
    const teamsJson = await teamsRes.json();
    for (const team of teamsJson?.data ?? []) {
      const teamId = team?.id;
      const teamName = team?.attributes?.name || 'Team';
      if (!teamId) continue;

      const tfRes = await fetch(`${workdriveBase}/api/v1/teams/${teamId}/teamfolders`, {
        headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
      });
      if (tfRes.ok) {
        const tfJson = await tfRes.json();
        for (const tf of tfJson?.data ?? []) {
          if (tf?.id && tf?.attributes?.name) {
            folders.push({
              id: tf.id,
              name: tf.attributes.name,
              team_name: teamName,
            });
          }
        }
      }
    }
  }

  return folders;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  const queryAction = url.searchParams.get('action');

  if (req.method === 'GET' && queryAction === 'oauth_callback') {
    try {
      const code = url.searchParams.get('code');
      const stateToken = url.searchParams.get('state');
      const oauthError = url.searchParams.get('error');

      if (oauthError) throw new Error(`Zoho declined authorization: ${oauthError}`);
      if (!code || !stateToken) throw new Error('Missing OAuth code or state.');

      const state = await verifyState(stateToken);
      const companyId = state.companyId as string;
      const accountsDomain = normalizeAccountsDomain(state.accountsDomain);
      const redirectOrigin = (state.redirectOrigin as string) || '*';

      const tokens = await exchangeZohoCode(accountsDomain, code, getCallbackUrl(req));
      const service = getServiceClient();

      // Preserve existing folder selection if reconnecting
      const { data: existingConn } = await service
        .from('cloud_connections')
        .select('metadata')
        .eq('company_id', companyId)
        .eq('provider', PROVIDER)
        .maybeSingle();

      const prevMeta = (existingConn?.metadata ?? {}) as Record<string, string>;
      const mergedMeta = {
        ...prevMeta,
        ...tokens.metadata,
      };

      const { error: upsertError } = await service.from('cloud_connections').upsert(
        {
          company_id: companyId,
          provider: PROVIDER,
          account_label: tokens.account_label,
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          expires_at: tokens.expires_at,
          metadata: mergedMeta,
        },
        { onConflict: 'company_id,provider' },
      );

      if (upsertError) throw new Error(upsertError.message);

      return htmlResponse(`<!doctype html><html><body><script>
        if (window.opener) {
          window.opener.postMessage({ type: 'ledgerly-cloud-oauth', ok: true, provider: 'zoho_workdrive' }, ${JSON.stringify(redirectOrigin)});
          window.close();
        } else {
          window.location.href = ${JSON.stringify(`${redirectOrigin}/settings`)};
        }
      </script><p>Zoho WorkDrive connected. You may close this window.</p></body></html>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth connection failed.';
      return htmlResponse(
        `<!doctype html><html><body><script>
          if (window.opener) {
            window.opener.postMessage({ type: 'ledgerly-cloud-oauth', ok: false, error: ${JSON.stringify(msg)} }, '*');
          }
        </script><p>${msg}</p></body></html>`,
        400,
      );
    }
  }

  try {
    const { company, user, service } = await getAuthenticatedOwnerCompany(req);

    if (req.method === 'GET' && queryAction === 'status') {
      const { data, error } = await service
        .from('cloud_connections')
        .select('provider, account_label, metadata, updated_at')
        .eq('company_id', company.id)
        .eq('provider', PROVIDER)
        .maybeSingle();

      if (error) throw new Error(error.message);

      const meta = (data?.metadata ?? {}) as Record<string, string>;
      return jsonResponse({
        connection: {
          provider: PROVIDER,
          connected: Boolean(data),
          account_label: data?.account_label ?? '',
          accounts_domain: meta.accounts_domain ?? 'https://accounts.zoho.in',
          folder_id: meta.folder_id ?? '',
          folder_name: meta.folder_name ?? '',
          updated_at: data?.updated_at ?? null,
        },
      });
    }

    if (req.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.' }, 405);
    }

    const body = (await req.json()) as Record<string, unknown>;
    const action = body.action as string;

    if (action === 'start_oauth') {
      const accountsDomain = normalizeAccountsDomain(body.accountsDomain);
      const redirectOrigin = (body.redirectOrigin as string) || '';
      const state = await signState({
        companyId: company.id,
        userId: user.id,
        accountsDomain,
        redirectOrigin,
        exp: Date.now() + 10 * 60_000,
      });
      const authUrl = buildZohoAuthorizeUrl(accountsDomain, getCallbackUrl(req), state);
      return jsonResponse({ authUrl });
    }

    if (action === 'list_folders') {
      const { accessToken, workdriveBase } = await getValidWorkDriveSession(service, company.id);
      const folders = await listWorkDriveFolders(accessToken, workdriveBase);
      return jsonResponse({ folders });
    }

    if (action === 'set_folder') {
      const folderId = typeof body.folderId === 'string' ? body.folderId.trim() : '';
      const folderName = typeof body.folderName === 'string' ? body.folderName.trim() : '';
      if (!folderId) return jsonResponse({ error: 'Folder ID is required.' }, 400);

      const { data: conn, error: connErr } = await service
        .from('cloud_connections')
        .select('id, metadata')
        .eq('company_id', company.id)
        .eq('provider', PROVIDER)
        .maybeSingle();

      if (connErr || !conn) {
        return jsonResponse({ error: 'Connect Zoho WorkDrive first.' }, 400);
      }

      const nextMeta = {
        ...((conn.metadata ?? {}) as Record<string, string>),
        folder_id: folderId,
        folder_name: folderName || folderId,
      };
      const { error: updErr } = await service
        .from('cloud_connections')
        .update({ metadata: nextMeta })
        .eq('id', conn.id);

      if (updErr) throw new Error(updErr.message);
      return jsonResponse({ ok: true, folder_id: folderId, folder_name: nextMeta.folder_name });
    }

    if (action === 'disconnect') {
      const { error } = await service
        .from('cloud_connections')
        .delete()
        .eq('company_id', company.id)
        .eq('provider', PROVIDER);
      if (error) throw new Error(error.message);
      return jsonResponse({ ok: true });
    }

    if (action === 'upload') {
      const invoiceId = body.invoiceId as string;
      const fileName = body.fileName as string;
      const pdfBase64 = body.pdfBase64 as string;

      if (!invoiceId || !fileName || !pdfBase64) {
        return jsonResponse({ error: 'Missing required upload fields.' }, 400);
      }

      const { data: invoiceRow, error: invError } = await service
        .from('invoices')
        .select('id, company_id')
        .eq('id', invoiceId)
        .eq('company_id', company.id)
        .maybeSingle();

      if (invError || !invoiceRow) {
        return jsonResponse({ error: 'Invoice not found for your company.' }, 404);
      }

      try {
        const { accessToken, workdriveBase, meta } = await getValidWorkDriveSession(
          service,
          company.id,
        );
        const parentId = meta.folder_id || getEnv('ZOHO_WORKDRIVE_FOLDER_ID');
        const folderName = meta.folder_name || (parentId ? 'Configured Folder' : '');
        if (!parentId) {
          throw new Error('Select a destination folder in Settings → Zoho WorkDrive before uploading.');
        }

        const pdfBytes = Uint8Array.from(atob(pdfBase64), (c) => c.charCodeAt(0));
        const form = new FormData();
        form.append('filename', fileName);
        form.append('parent_id', parentId);
        // override-name-exist=true versions/updates the existing file instead of creating duplicates
        form.append('override-name-exist', 'true');
        form.append('content', new Blob([pdfBytes], { type: 'application/pdf' }), fileName);

        const uploadRes = await fetch(`${workdriveBase}/api/v1/upload`, {
          method: 'POST',
          headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
          body: form,
        });
        const uploadData = await uploadRes.json();
        const uploaded = uploadData?.data?.[0]?.attributes;
        if (!uploadRes.ok || !uploaded?.resource_id) {
          throw new Error(
            uploadData?.errors?.[0]?.title || 'Zoho WorkDrive upload failed.',
          );
        }

        const fileId = uploaded.resource_id as string;
        const fileUrl =
          (uploaded.Permalink as string) || `${workdriveBase}/file/${fileId}`;
        const now = new Date().toISOString();

        const { error: updateError } = await service
          .from('invoices')
          .update({
            cloud_provider: PROVIDER,
            cloud_file_id: fileId,
            cloud_file_url: fileUrl,
            cloud_folder_id: parentId,
            cloud_folder_name: folderName,
            cloud_upload_status: 'uploaded',
            cloud_upload_error: '',
            cloud_uploaded_at: now,
          })
          .eq('id', invoiceId)
          .eq('company_id', company.id);

        if (updateError) throw new Error(updateError.message);

        return jsonResponse({
          cloud_provider: PROVIDER,
          cloud_file_id: fileId,
          cloud_file_url: fileUrl,
          cloud_folder_id: parentId,
          cloud_folder_name: folderName,
          cloud_upload_status: 'uploaded',
          cloud_upload_error: '',
          cloud_uploaded_at: now,
        });
      } catch (uploadErr) {
        const errMsg = uploadErr instanceof Error ? uploadErr.message : 'Zoho WorkDrive upload failed.';
        await service
          .from('invoices')
          .update({
            cloud_provider: PROVIDER,
            cloud_upload_status: 'failed',
            cloud_upload_error: errMsg,
          })
          .eq('id', invoiceId)
          .eq('company_id', company.id);

        return jsonResponse({ error: errMsg }, 502);
      }
    }

    if (action === 'delete_file') {
      const fileId = body.fileId as string;
      if (!fileId) return jsonResponse({ error: 'Missing fileId.' }, 400);

      const { accessToken, workdriveBase } = await getValidWorkDriveSession(service, company.id);
      const res = await fetch(
        `${workdriveBase}/api/v1/files/${encodeURIComponent(fileId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Zoho-oauthtoken ${accessToken}`,
            'Content-Type': 'application/vnd.api+json',
          },
          body: JSON.stringify({ data: { attributes: { status: '51' }, type: 'files' } }),
        },
      );
      if (!res.ok && res.status !== 404) {
        throw new Error('Failed to delete file from Zoho WorkDrive.');
      }
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: 'Unknown action.' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return jsonResponse({ error: message }, 400);
  }
});
