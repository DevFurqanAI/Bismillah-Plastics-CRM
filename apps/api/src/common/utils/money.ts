// Exact PKR amounts for NUMERIC(14,2); no implicit rounding or float coercion.
const LIMIT = 99999999999999n;
export function parseMoney(value: string): bigint {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/.test(value)) throw new RangeError('Invalid monetary amount');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return negative ? -amount : amount;
}
export function formatMoney(minorUnits: bigint): string {
  if (typeof minorUnits !== 'bigint' || minorUnits > LIMIT || minorUnits < -LIMIT) throw new RangeError('Amount exceeds NUMERIC(14,2)');
  const magnitude = minorUnits < 0n ? -minorUnits : minorUnits;
  return `${minorUnits < 0n ? '-' : ''}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, '0')}`;
}
