// Money travels as decimal strings ("199.00") and is computed in satang, so
// nothing is ever rounded by a float.
export const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

export function toSatang(amount: string): bigint {
  const [baht, fraction = ''] = amount.split('.');
  return BigInt(baht) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function fromSatang(satang: bigint): string {
  return `${satang / 100n}.${String(satang % 100n).padStart(2, '0')}`;
}
