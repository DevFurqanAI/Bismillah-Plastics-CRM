import { formatMoney, parseMoney } from '../common/utils/money.js';

/// What a returned quantity is worth, at the prices the document was made with.
///
/// The document's discount and charges are spread over its lines in proportion
/// to their value, and each line's share over its units. Both steps round the
/// running total, not each part, so the parts always add up: returning every
/// unit, in any number of steps, credits exactly the document total.

const half = (value: bigint, by: bigint, over: bigint) => (2n * value * by + over) / (2n * over);

export type ReturnableLine = {id: string; productId: string; quantity: number; rate: string; total: string;
  /// What returns still standing have already taken from this line.
  returned: number; returnedDiscount: string; returnedCharges: string};
export type LineReturn = {lineId: string; quantity: number};

export function valueReturn(document: {discount: string; charges: string; lines: ReturnableLine[]}, wanted: LineReturn[]) {
  const lines = [...document.lines].sort((a, b) => a.productId < b.productId ? -1 : 1);
  const subtotal = lines.reduce((sum, line) => sum + parseMoney(line.total), 0n);
  const discount = parseMoney(document.discount), charges = parseMoney(document.charges);
  const shares = new Map<string, {discount: bigint; charges: bigint}>();
  let upto = 0n;
  for (const line of lines) {
    const before = upto;
    upto += parseMoney(line.total);
    shares.set(line.id, {discount: half(discount, upto, subtotal) - half(discount, before, subtotal), charges: half(charges, upto, subtotal) - half(charges, before, subtotal)});
  }
  const items = wanted.map(({lineId, quantity}) => {
    const line = lines.find(row => row.id === lineId);
    if (!line) throw new RangeError('UNKNOWN_LINE');
    if (quantity > line.quantity - line.returned) throw new RangeError('EXCESS_QUANTITY');
    const share = shares.get(lineId)!, total = parseMoney(line.rate) * BigInt(quantity);
    const part = (whole: bigint, taken: string) => {
      const due = half(whole, BigInt(line.returned + quantity), BigInt(line.quantity)) - parseMoney(taken);
      return due > 0n ? due : 0n;
    };
    const off = part(share.discount, line.returnedDiscount), added = part(share.charges, line.returnedCharges);
    return {lineId, quantity, total, discount: off > total ? total : off, charges: added};
  });
  const sum = (key: 'total' | 'discount' | 'charges') => items.reduce((all, item) => all + item[key], 0n);
  return {subtotal: formatMoney(sum('total')), discount: formatMoney(sum('discount')), charges: formatMoney(sum('charges')),
    amount: formatMoney(sum('total') - sum('discount') + sum('charges')),
    lines: items.map(item => ({lineId: item.lineId, quantity: item.quantity, total: formatMoney(item.total), discount: formatMoney(item.discount),
      charges: formatMoney(item.charges), net: formatMoney(item.total - item.discount + item.charges)}))};
}
