import {
  buildZohoAuthorizeUrl,
  getAuthenticatedOwnerCompany,
  getCallbackUrl,
  getValidWorkDriveSession,
  listWorkDriveFolders,
  normalizeAccountsDomain,
  PROVIDER,
  signOAuthState,
  type VercelApiRequest,
  type VercelApiResponse,
} from './_zohoWorkdrive.js';

export default async function handler(req: VercelApiRequest, res: VercelApiResponse) {
  try {
    const { company, user, service } = await getAuthenticatedOwnerCompany(req);
    const actionQuery = req.query?.action;
    const queryAction = Array.isArray(actionQuery) ? actionQuery[0] : actionQuery;

    if (req.method === 'GET' && queryAction === 'status') {
      const { data, error } = await service
        .from('zoho_workdrive_connections')
        .select('account_label, accounts_domain, folder_id, folder_name, updated_at')
        .eq('owner_id', user.id)
        .eq('company_id', company.id)
        .maybeSingle();

      if (error) throw new Error(error.message);

      return res.status(200).json({
        connection: {
          provider: PROVIDER,
          connected: Boolean(data),
          account_label: data?.account_label ?? '',
          accounts_domain: data?.accounts_domain ?? 'https://accounts.zoho.in',
          folder_id: data?.folder_id ?? '',
          folder_name: data?.folder_name ?? '',
          updated_at: data?.updated_at ?? null,
        },
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body ?? {}) as Record<
      string,
      unknown
    >;
    const action = body.action as string;

    if (action === 'start_oauth') {
      const accountsDomain = normalizeAccountsDomain(body.accountsDomain);
      const redirectOrigin = (body.redirectOrigin as string) || '';
      const callbackUrl = getCallbackUrl(req);
      const state = signOAuthState({
        companyId: company.id,
        userId: user.id,
        accountsDomain,
        redirectOrigin,
        callbackUrl,
        exp: Date.now() + 10 * 60_000,
      });
      const authUrl = buildZohoAuthorizeUrl(accountsDomain, callbackUrl, state);
      return res.status(200).json({ authUrl, callbackUrl });
    }

    if (action === 'list_folders') {
      const { accessToken, workdriveBase } = await getValidWorkDriveSession(
        service,
        user.id,
        company.id,
      );
      const folders = await listWorkDriveFolders(accessToken, workdriveBase);
      return res.status(200).json({ folders });
    }

    if (action === 'set_folder') {
      const folderId = typeof body.folderId === 'string' ? body.folderId.trim() : '';
      const folderName = typeof body.folderName === 'string' ? body.folderName.trim() : '';
      if (!folderId) return res.status(400).json({ error: 'Folder ID is required.' });

      const { data: updated, error: updErr } = await service
        .from('zoho_workdrive_connections')
        .update({
          folder_id: folderId,
          folder_name: folderName || folderId,
        })
        .eq('owner_id', user.id)
        .eq('company_id', company.id)
        .select('folder_id, folder_name')
        .maybeSingle();

      if (updErr) throw new Error(updErr.message);
      if (!updated) return res.status(400).json({ error: 'Connect Zoho WorkDrive first.' });

      return res.status(200).json({
        ok: true,
        folder_id: updated.folder_id,
        folder_name: updated.folder_name,
      });
    }

    if (action === 'disconnect') {
      const { error } = await service
        .from('zoho_workdrive_connections')
        .delete()
        .eq('owner_id', user.id)
        .eq('company_id', company.id);
      if (error) throw new Error(error.message);
      return res.status(200).json({ ok: true });
    }

    if (action === 'upload') {
      const invoiceId = body.invoiceId as string;
      const fileName = body.fileName as string;
      const pdfBase64 = body.pdfBase64 as string;

      if (!invoiceId || !fileName || !pdfBase64) {
        return res.status(400).json({ error: 'Missing required upload fields.' });
      }

      const { data: invoiceRow, error: invError } = await service
        .from('invoices')
        .select('id, company_id')
        .eq('id', invoiceId)
        .eq('company_id', company.id)
        .maybeSingle();

      if (invError || !invoiceRow) {
        return res.status(404).json({ error: 'Invoice not found for your company.' });
      }

      try {
        const { accessToken, workdriveBase, conn } = await getValidWorkDriveSession(
          service,
          user.id,
          company.id,
        );
        const parentId = (conn.folder_id as string) || '';
        const folderName = (conn.folder_name as string) || '';
        if (!parentId) {
          throw new Error(
            'Select a destination folder in Settings → Zoho WorkDrive Backup before uploading.',
          );
        }

        const pdfBuffer = Buffer.from(pdfBase64, 'base64');
        const form = new FormData();
        form.append('filename', fileName);
        form.append('parent_id', parentId);
        // override-name-exist=true versions/updates the existing file instead of creating duplicates
        form.append('override-name-exist', 'true');
        form.append('content', new Blob([pdfBuffer], { type: 'application/pdf' }), fileName);

        const uploadRes = await fetch(`${workdriveBase}/workdrive/api/v1/upload`, {
          method: 'POST',
          headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
          body: form,
        });
        const uploadData = (await uploadRes.json()) as {
          data?: Array<{ attributes?: { resource_id?: string; Permalink?: string } }>;
          errors?: Array<{ title?: string }>;
        };
        const uploaded = uploadData?.data?.[0]?.attributes;
        if (!uploadRes.ok || !uploaded?.resource_id) {
          throw new Error(uploadData?.errors?.[0]?.title || 'Zoho WorkDrive upload failed.');
        }

        const fileId = uploaded.resource_id;
        const fileUrl = uploaded.Permalink || `${workdriveBase}/file/${fileId}`;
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

        await service.from('invoice_activities').insert({
          invoice_id: invoiceId,
          company_id: company.id,
          action: 'cloud_uploaded',
          description: `Uploaded PDF to Zoho WorkDrive (${folderName || parentId}).`,
          changes: { file_id: fileId, file_url: fileUrl },
        });

        return res.status(200).json({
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
        const errMsg =
          uploadErr instanceof Error ? uploadErr.message : 'Zoho WorkDrive upload failed.';
        await service
          .from('invoices')
          .update({
            cloud_provider: PROVIDER,
            cloud_upload_status: 'failed',
            cloud_upload_error: errMsg,
          })
          .eq('id', invoiceId)
          .eq('company_id', company.id);

        await service.from('invoice_activities').insert({
          invoice_id: invoiceId,
          company_id: company.id,
          action: 'cloud_upload_failed',
          description: `Zoho WorkDrive upload failed: ${errMsg}`,
        });

        return res.status(502).json({ error: errMsg });
      }
    }

    if (action === 'delete_file') {
      const fileId = body.fileId as string;
      if (!fileId) return res.status(400).json({ error: 'Missing fileId.' });

      const { accessToken, workdriveBase } = await getValidWorkDriveSession(
        service,
        user.id,
        company.id,
      );
      const delRes = await fetch(
        `${workdriveBase}/workdrive/api/v1/files/${encodeURIComponent(fileId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Zoho-oauthtoken ${accessToken}`,
            'Content-Type': 'application/vnd.api+json',
          },
          body: JSON.stringify({ data: { attributes: { status: '51' }, type: 'files' } }),
        },
      );
      if (!delRes.ok && delRes.status !== 404) {
        throw new Error('Failed to delete file from Zoho WorkDrive.');
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Unknown action.' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return res.status(400).json({ error: message });
  }
}
