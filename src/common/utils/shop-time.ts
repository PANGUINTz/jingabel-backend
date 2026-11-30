// Days, weeks, months and years are the shop's, whatever the database or
// server timezone is. Thailand has no daylight saving time.
export const SHOP_TIME_ZONE = 'Asia/Bangkok';
export const SHOP_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

// A real calendar day written as YYYY-MM-DD (so not 2026-02-30).
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

// How far back a sale or a payment may be dated.
export const MAX_BACKDATE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

// The shop's calendar day at a moment, as YYYY-MM-DD.
export function shopDay(moment: Date): string {
  return new Date(moment.getTime() + SHOP_UTC_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

export function earliestBackdate(now: Date): string {
  return shopDay(new Date(now.getTime() - MAX_BACKDATE_DAYS * DAY_MS));
}

// The moment to store for a chosen day: that day at the current time of day,
// so today is simply now and entries of one day keep the order they were made.
export function onShopDay(day: string, now: Date): Date {
  const days =
    (Date.parse(`${shopDay(now)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) /
    DAY_MS;
  return new Date(now.getTime() - days * DAY_MS);
}
