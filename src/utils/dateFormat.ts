/**
 * Formats an ISO date string (YYYY-MM-DD) as DD/MM/YYYY for display and PDFs.
 */
export function formatInvoiceDate(isoDate?: string | null): string {
  const trimmed = (isoDate ?? '').trim();
  if (!trimmed) return '—';
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return trimmed;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}
