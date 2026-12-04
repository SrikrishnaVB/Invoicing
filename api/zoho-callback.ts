import {
  exchangeZohoCode,
  getCallbackUrl,
  getServiceClient,
  normalizeAccountsDomain,
  verifyOAuthState,
  type VercelApiRequest,
  type VercelApiResponse,
} from './_zohoWorkdrive.js';

export default async function handler(req: VercelApiRequest, res: VercelApiResponse) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  try {
    const q = req.query ?? {};
    const code = Array.isArray(q.code) ? q.code[0] : q.code;
    const stateToken = Array.isArray(q.state) ? q.state[0] : q.state;
    const oauthError = Array.isArray(q.error) ? q.error[0] : q.error;

    if (oauthError) {
      throw new Error(`Zoho declined authorization: ${oauthError}`);
    }
    if (!code || !stateToken) {
      throw new Error('Missing OAuth code or state.');
    }

    const state = verifyOAuthState(stateToken);
    const companyId = state.companyId as string;
    const userId = state.userId as string;
    const accountsDomain = normalizeAccountsDomain(state.accountsDomain);
    const redirectOrigin = (state.redirectOrigin as string) || '*';
    const callbackUrl = (state.callbackUrl as string) || getCallbackUrl(req);

    const tokens = await exchangeZohoCode(accountsDomain, code, callbackUrl);
    const service = getServiceClient();

    const { data: connRow, error: connErr } = await service
      .from('zoho_workdrive_connections')
      .upsert(
        {
          owner_id: userId,
          company_id: companyId,
          account_label: tokens.account_label,
          accounts_domain: tokens.accounts_domain,
        },
        { onConflict: 'owner_id' },
      )
      .select('id')
      .single();

    if (connErr || !connRow) {
      throw new Error(connErr?.message || 'Failed to save Zoho WorkDrive connection.');
    }

    const { error: tokErr } = await service.from('zoho_workdrive_tokens').upsert(
      {
        connection_id: connRow.id,
        owner_id: userId,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: tokens.expires_at,
        api_domain: tokens.api_domain,
        workdrive_base: tokens.workdrive_base,
      },
      { onConflict: 'connection_id' },
    );

    if (tokErr) {
      throw new Error(tokErr.message);
    }

    return res.status(200).send(`<!doctype html><html><body><script>
      if (window.opener) {
        window.opener.postMessage({ type: 'ledgerly-cloud-oauth', ok: true, provider: 'zoho_workdrive' }, ${JSON.stringify(redirectOrigin)});
        window.close();
      } else {
        window.location.href = ${JSON.stringify(`${redirectOrigin}/settings`)};
      }
    </script><p>Zoho WorkDrive connected. You may close this window.</p></body></html>`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAuth connection failed.';
    return res.status(400).send(`<!doctype html><html><body><script>
      if (window.opener) {
        window.opener.postMessage({ type: 'ledgerly-cloud-oauth', ok: false, error: ${JSON.stringify(msg)} }, '*');
      }
    </script><p>${msg}</p></body></html>`);
  }
}
