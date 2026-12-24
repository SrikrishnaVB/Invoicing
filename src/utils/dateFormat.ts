/**
 * Returns today's local calendar date as an ISO string (YYYY-MM-DD).
 * Avoids UTC offset drift (e.g. between 00:00 and 05:30 IST).
 */
export function localTodayIso(): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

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
