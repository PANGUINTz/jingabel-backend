import { earliestBackdate, onShopDay, shopDay } from './shop-time.js';

describe('shop time', () => {
  // 00:30 on 1 March in Thailand, still 28 February in UTC.
  const now = new Date('2026-02-28T17:30:00Z');

  it('uses the Thai calendar day', () => {
    expect(shopDay(now)).toBe('2026-03-01');
    expect(shopDay(new Date('2026-02-28T16:59:59Z'))).toBe('2026-02-28');
    expect(earliestBackdate(now)).toBe('2026-01-30');
  });

  it('keeps the time of day on the chosen day', () => {
    expect(onShopDay('2026-03-01', now)).toEqual(now);
    const before = onShopDay('2026-02-27', now);
    expect(before.toISOString()).toBe('2026-02-26T17:30:00.000Z');
    expect(shopDay(before)).toBe('2026-02-27');
  });
});
