/**
 * Formats monetary amounts using Indian Rupees (INR / ₹) by default,
 * or any configured ISO currency code.
 */
export function formatCurrency(amount: number, currencyCode = 'INR'): string {
  const normalized = (currencyCode || 'INR').trim().toUpperCase();
  const locale = normalized === 'INR' ? 'en-IN' : undefined;
  const raw = Number(amount);
  const safeValue = Number.isFinite(raw) ? (Object.is(raw, -0) || Math.abs(raw) < 0.005 ? 0 : raw) : 0;

  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: normalized,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeValue);
  } catch {
    return `${normalized} ${safeValue.toFixed(2)}`;
  }
}

export function getCurrencySymbol(currencyCode = 'INR'): string {
  const normalized = (currencyCode || 'INR').trim().toUpperCase();
  if (normalized === 'INR') return '₹';
  try {
    const parts = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: normalized,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).formatToParts(0);
    return parts.find((p) => p.type === 'currency')?.value || normalized;
  } catch {
    return normalized;
  }
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(num: number): string {
  if (num < 20) return ONES[num];
  const ten = Math.floor(num / 10);
  const one = num % 10;
  return `${TENS[ten]}${one ? ` ${ONES[one]}` : ''}`.trim();
}

function threeDigitsToWords(num: number): string {
  const hundred = Math.floor(num / 100);
  const rest = num % 100;
  const parts: string[] = [];
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(' ').trim();
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';

  const crore = Math.floor(num / 10000000);
  const lakh = Math.floor((num % 10000000) / 100000);
  const thousand = Math.floor((num % 100000) / 1000);
  const remainder = num % 1000;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (remainder > 0) parts.push(threeDigitsToWords(remainder));

  return parts.join(' ').trim();
}

export function amountInWords(amount: number, currencyCode = 'INR'): string {
  const raw = Number(amount);
  const safeAmount = Number.isFinite(raw) && raw > 0 ? raw : 0;
  const totalMinor = Math.round(safeAmount * 100);
  const whole = Math.floor(totalMinor / 100);
  const fraction = totalMinor % 100;
  const normalized = (currencyCode || 'INR').trim().toUpperCase();

  const unitName = normalized === 'INR' ? 'Indian Rupees' : normalized;
  const subUnitName =
    normalized === 'INR'
      ? fraction === 1
        ? 'Paisa'
        : 'Paise'
      : fraction === 1
        ? 'Cent'
        : 'Cents';

  const wholeWords = integerToIndianWords(whole);
  if (fraction > 0) {
    return `${unitName} ${wholeWords} and ${twoDigitsToWords(fraction)} ${subUnitName} Only`;
  }
  return `${unitName} ${wholeWords} Only`;
}
