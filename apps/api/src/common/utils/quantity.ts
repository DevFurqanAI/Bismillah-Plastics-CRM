// Exact material quantities for NUMERIC(14,3), counted in thousandths of the
// material's own unit. Units are never converted into one another.
const LIMIT = 99999999999999n;
export function parseQuantity(value: string): bigint {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9][0-9]{0,10})(?:\.[0-9]{1,3})?$/.test(value)) throw new RangeError('Invalid quantity');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const amount = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  return negative ? -amount : amount;
}
export function formatQuantity(thousandths: bigint): string {
  if (typeof thousandths !== 'bigint' || thousandths > LIMIT || thousandths < -LIMIT) throw new RangeError('Quantity exceeds NUMERIC(14,3)');
  const magnitude = thousandths < 0n ? -thousandths : thousandths;
  return `${thousandths < 0n ? '-' : ''}${magnitude / 1000n}.${String(magnitude % 1000n).padStart(3, '0')}`;
}
/// What a quantity costs at a rate for one unit, rounded half up to the paisa.
export const costOf = (thousandths: bigint, rate: bigint) => (thousandths * rate + 500n) / 1000n;
