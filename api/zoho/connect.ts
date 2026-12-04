import {
  buildZohoAuthorizeUrl,
  getAuthenticatedOwnerCompanyFromToken,
  getCallbackUrl,
  getRequestOrigin,
  normalizeAccountsDomain,
  signOAuthState,
  type VercelApiRequest,
  type VercelApiResponse,
} from '../_zohoWorkdrive.js';

function safeReturnPath(raw: unknown): string {
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return '/settings';
}

export default async function handler(req: VercelApiRequest, res: VercelApiResponse) {
  const q = req.query ?? {};
  const returnTo = safeReturnPath(Array.isArray(q.returnTo) ? q.returnTo[0] : q.returnTo);

  try {
    const tokenRaw = Array.isArray(q.token) ? q.token[0] : q.token;
    const dcRaw = Array.isArray(q.dc) ? q.dc[0] : q.dc;

    const { user, company } = await getAuthenticatedOwnerCompanyFromToken(tokenRaw || '');
    const accountsDomain = normalizeAccountsDomain(dcRaw);
    const origin = getRequestOrigin(req);
    const callbackUrl = getCallbackUrl(req);

    const state = signOAuthState({
      companyId: company.id,
      userId: user.id,
      accountsDomain,
      redirectOrigin: origin,
      returnTo,
      callbackUrl,
      exp: Date.now() + 10 * 60_000,
    });

    const authUrl = buildZohoAuthorizeUrl(accountsDomain, callbackUrl, state);
    res.setHeader('Location', authUrl);
    return res.status(302).send('');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to start Zoho WorkDrive OAuth.';
    const separator = returnTo.includes('?') ? '&' : '?';
    res.setHeader('Location', `${returnTo}${separator}zoho_error=${encodeURIComponent(msg)}`);
    return res.status(302).send('');
  }
}
