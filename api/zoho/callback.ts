import {
  exchangeZohoCode,
  getCallbackUrl,
  getRequestOrigin,
  getServiceClient,
  normalizeAccountsDomain,
  verifyOAuthState,
  type VercelApiRequest,
  type VercelApiResponse,
} from '../_zohoWorkdrive.js';

export default async function handler(req: VercelApiRequest, res: VercelApiResponse) {
  const q = req.query ?? {};
  const code = Array.isArray(q.code) ? q.code[0] : q.code;
  const stateToken = Array.isArray(q.state) ? q.state[0] : q.state;
  const oauthError = Array.isArray(q.error) ? q.error[0] : q.error;
  const oauthErrorDesc = Array.isArray(q.error_description)
    ? q.error_description[0]
    : q.error_description;

  let redirectOrigin = '';
  let returnTo = '/settings';

  try {
    redirectOrigin = getRequestOrigin(req);
  } catch {
    redirectOrigin = '';
  }

  try {
    if (oauthError) {
      const detail = oauthErrorDesc ? `${oauthError}: ${oauthErrorDesc}` : oauthError;
      throw new Error(`Zoho authorization failed (${detail}).`);
    }
    if (!code || !stateToken) {
      throw new Error(
        'Missing Zoho authorization code or state. Check that the callback URL registered in Zoho API Console matches /api/zoho/callback.',
      );
    }

    const state = verifyOAuthState(stateToken);
    const companyId = state.companyId as string;
    const userId = state.userId as string;
    const accountsDomain = normalizeAccountsDomain(state.accountsDomain);
    redirectOrigin = (state.redirectOrigin as string) || redirectOrigin;
    returnTo =
      typeof state.returnTo === 'string' && state.returnTo.startsWith('/')
        ? state.returnTo
        : '/settings';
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

    const sep = returnTo.includes('?') ? '&' : '?';
    res.setHeader('Location', `${redirectOrigin}${returnTo}${sep}zoho_connected=1`);
    return res.status(302).send('');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Zoho OAuth connection failed.';
    const sep = returnTo.includes('?') ? '&' : '?';
    res.setHeader(
      'Location',
      `${redirectOrigin}${returnTo}${sep}zoho_error=${encodeURIComponent(msg)}`,
    );
    return res.status(302).send('');
  }
}
