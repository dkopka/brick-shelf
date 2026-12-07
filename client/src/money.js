import { parseDbDate } from './plan.js';

// Brickset's LEGO retail prices, by country.
export const RETAIL = {
  US: { field: 'retail_us', currency: 'USD', label: 'US' },
  UK: { field: 'retail_uk', currency: 'GBP', label: 'UK' },
  CA: { field: 'retail_ca', currency: 'CAD', label: 'Canada' },
  DE: { field: 'retail_de', currency: 'EUR', label: 'Germany' },
};

/** "$19.99"; whole: "$20". Null for no price. */
export function money(value, currency, { whole = false } = {}) {
  if (value == null || !currency) return null;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(value);
  } catch {
    return `${value.toFixed(whole ? 0 : 2)} ${currency}`;
  }
}

/** The set's LEGO price in the chosen country: { value, currency, country }, or null. */
export function retailOf(set, country = 'US') {
  const r = RETAIL[country] ?? RETAIL.US;
  return set[r.field] != null ? { value: set[r.field], currency: r.currency, country } : null;
}

/** "today", "yesterday", "5 days ago". */
export function ago(dbDate) {
  const d = parseDbDate(dbDate);
  if (!d) return '';
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
