import { fromSatang, toSatang } from './money.js';

describe('money', () => {
  it('converts without rounding', () => {
    expect(toSatang('199')).toBe(19900n);
    expect(toSatang('0.5')).toBe(50n);
    expect(toSatang('999999999999.99')).toBe(99999999999999n);
    expect(fromSatang(5n)).toBe('0.05');
    expect(fromSatang(toSatang('12000.10'))).toBe('12000.10');
  });
});
