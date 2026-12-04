import { supabaseConfig } from '../config/env';
import { getSupabaseClient } from '../lib/supabase';
import type {
  CloudConnectionStatus,
  CloudProvider,
  Invoice,
  WorkDriveFolderOption,
} from '../types/domain';

export const CLOUD_PROVIDER_LABELS: Record<CloudProvider, string> = {
  zoho_workdrive: 'Zoho WorkDrive',
};

export const ZOHO_DATA_CENTERS: Array<{ value: string; label: string }> = [
  { value: 'https://accounts.zoho.in', label: 'India (zoho.in)' },
  { value: 'https://accounts.zoho.com', label: 'United States (zoho.com)' },
  { value: 'https://accounts.zoho.eu', label: 'Europe (zoho.eu)' },
  { value: 'https://accounts.zoho.com.au', label: 'Australia (zoho.com.au)' },
  { value: 'https://accounts.zoho.jp', label: 'Japan (zoho.jp)' },
  { value: 'https://accounts.zohocloud.ca', label: 'Canada (zohocloud.ca)' },
  { value: 'https://accounts.zoho.sa', label: 'Saudi Arabia (zoho.sa)' },
];

const DEFAULT_WORKDRIVE_STATUS: CloudConnectionStatus = {
  provider: 'zoho_workdrive',
  connected: false,
  account_label: '',
  accounts_domain: 'https://accounts.zoho.in',
  folder_id: '',
  folder_name: '',
  updated_at: null,
};

export function buildInvoicePdfFilename(invoiceNumber: string, buyerName: string): string {
  const safeNum = (invoiceNumber || 'Invoice').trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeCustomer = (buyerName || 'Customer').trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
  const trimmedCustomer = safeCustomer.replace(/^_+|_+$/g, '') || 'Customer';
  const trimmedNum = safeNum.replace(/^_+|_+$/g, '') || 'Invoice';
  return `${trimmedNum}_${trimmedCustomer}.pdf`;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const supabase = getSupabaseClient();
  if (!supabase || !supabaseConfig.isConfigured) {
    throw new Error('Supabase is not configured.');
  }
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();
  if (error || !session?.access_token) {
    throw new Error('Sign in to Supabase to use Zoho WorkDrive.');
  }
  return {
    Authorization: `Bearer ${session.access_token}`,
    apikey: supabaseConfig.publishableKey,
    'Content-Type': 'application/json',
  };
}

function getEdgeFunctionUrl(query = ''): string {
  return `${supabaseConfig.url}/functions/v1/cloud-storage${query}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function getZohoWorkDriveStatus(
  isDevBypass: boolean,
): Promise<CloudConnectionStatus> {
  if (isDevBypass || !supabaseConfig.isConfigured) {
    return DEFAULT_WORKDRIVE_STATUS;
  }
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl('?action=status'), {
    method: 'GET',
    headers,
  });
  const data = (await res.json()) as { connection?: CloudConnectionStatus; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load Zoho WorkDrive status.');
  }
  return data.connection ?? DEFAULT_WORKDRIVE_STATUS;
}

export async function connectZohoWorkDrive(accountsDomain: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'start_oauth',
      accountsDomain,
      redirectOrigin: window.location.origin,
    }),
  });
  const data = (await res.json()) as { authUrl?: string; error?: string };
  if (!res.ok || !data.authUrl) {
    throw new Error(data.error || 'Unable to start Zoho WorkDrive connection.');
  }

  const popup = window.open(
    data.authUrl,
    'ledgerly_oauth_zoho_workdrive',
    'width=540,height=680,menubar=no,toolbar=no',
  );
  if (!popup) {
    throw new Error('Popup blocked. Please allow popups for this site and try again.');
  }

  await new Promise<void>((resolve, reject) => {
    const timer = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(timer);
        window.removeEventListener('message', onMessage);
        resolve();
      }
    }, 400);

    const onMessage = (event: MessageEvent) => {
      const payload = event.data as { type?: string; ok?: boolean; error?: string } | null;
      if (!payload || payload.type !== 'ledgerly-cloud-oauth') return;
      window.clearInterval(timer);
      window.removeEventListener('message', onMessage);
      if (payload.ok) {
        resolve();
      } else {
        reject(new Error(payload.error || 'Zoho WorkDrive authorization failed.'));
      }
    };

    window.addEventListener('message', onMessage);
  });
}

export async function listZohoWorkDriveFolders(): Promise<WorkDriveFolderOption[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'list_folders' }),
  });
  const data = (await res.json()) as { folders?: WorkDriveFolderOption[]; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load Zoho WorkDrive folders.');
  }
  return data.folders ?? [];
}

export async function setZohoWorkDriveFolder(
  folderId: string,
  folderName: string,
): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'set_folder', folderId, folderName }),
  });
  const data = (await res.json()) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to save destination folder.');
  }
}

export async function disconnectZohoWorkDrive(): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'disconnect' }),
  });
  const data = (await res.json()) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to disconnect Zoho WorkDrive.');
  }
}

export async function uploadInvoicePdfToWorkDrive(params: {
  invoice: Invoice;
  pdfBlob: Blob;
}): Promise<
  Pick<
    Invoice,
    | 'cloud_provider'
    | 'cloud_file_id'
    | 'cloud_file_url'
    | 'cloud_folder_id'
    | 'cloud_folder_name'
    | 'cloud_upload_status'
    | 'cloud_upload_error'
    | 'cloud_uploaded_at'
  >
> {
  const headers = await getAuthHeaders();
  const fileName = buildInvoicePdfFilename(params.invoice.invoice_number, params.invoice.buyer_name);
  const pdfBase64 = await blobToBase64(params.pdfBlob);

  const res = await fetch(getEdgeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'upload',
      invoiceId: params.invoice.id,
      fileName,
      pdfBase64,
    }),
  });
  const data = (await res.json()) as {
    cloud_provider?: CloudProvider;
    cloud_file_id?: string;
    cloud_file_url?: string;
    cloud_folder_id?: string;
    cloud_folder_name?: string;
    cloud_upload_status?: 'uploaded' | 'failed';
    cloud_upload_error?: string;
    cloud_uploaded_at?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Zoho WorkDrive upload failed.');
  }
  return {
    cloud_provider: data.cloud_provider ?? 'zoho_workdrive',
    cloud_file_id: data.cloud_file_id ?? '',
    cloud_file_url: data.cloud_file_url ?? '',
    cloud_folder_id: data.cloud_folder_id ?? '',
    cloud_folder_name: data.cloud_folder_name ?? '',
    cloud_upload_status: data.cloud_upload_status ?? 'uploaded',
    cloud_upload_error: data.cloud_upload_error ?? '',
    cloud_uploaded_at: data.cloud_uploaded_at ?? new Date().toISOString(),
  };
}

export async function deleteWorkDriveFile(fileId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'delete_file', fileId }),
  });
  const data = (await res.json()) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to delete linked Zoho WorkDrive file.');
  }
}
