import { formatMoney, parseMoney } from '../common/utils/money.js';

/// What a returned quantity is worth, at the prices the document was made with.
///
/// The document's discount and charges are spread over its lines in proportion
/// to their value, and each line's share over its quantity. Both steps round
/// the running total, not each part, so the parts always add up: returning
/// everything, in any number of steps, credits exactly the document total.
///
/// Quantities are bigints in whatever unit the caller counts, as long as it is
/// the same for a line and what is returned of it.

const half = (value: bigint, by: bigint, over: bigint) => (2n * value * by + over) / (2n * over);

/// Splits an amount over lines in proportion to their value.
export function spread(amount: bigint, values: bigint[]) {
  const all = values.reduce((sum, value) => sum + value, 0n);
  let upto = 0n;
  return values.map(value => {
    const before = upto;
    upto += value;
    return half(amount, upto, all) - half(amount, before, all);
  });
}

export type ReturnableLine = {id: string; quantity: bigint; total: string;
  /// This line's share of the document's discount and charges.
  discount: string; charges: string;
  /// What returns still standing have already taken from this line.
  returned: bigint; returnedTotal: string; returnedDiscount: string; returnedCharges: string};

export function valueReturn(lines: ReturnableLine[], wanted: {lineId: string; quantity: bigint}[]) {
  const items = wanted.map(({lineId, quantity}) => {
    const line = lines.find(row => row.id === lineId);
    if (!line) throw new RangeError('UNKNOWN_LINE');
    if (quantity > line.quantity - line.returned) throw new RangeError('EXCESS_QUANTITY');
    const part = (whole: string, taken: string) => {
      const due = half(parseMoney(whole), line.returned + quantity, line.quantity) - parseMoney(taken);
      return due > 0n ? due : 0n;
    };
    const total = part(line.total, line.returnedTotal), off = part(line.discount, line.returnedDiscount), charges = part(line.charges, line.returnedCharges);
    return {lineId, quantity, total, discount: off > total ? total : off, charges};
  });
  const sum = (key: 'total' | 'discount' | 'charges') => items.reduce((all, item) => all + item[key], 0n);
  return {subtotal: formatMoney(sum('total')), discount: formatMoney(sum('discount')), charges: formatMoney(sum('charges')),
    amount: formatMoney(sum('total') - sum('discount') + sum('charges')),
    lines: items.map(item => ({lineId: item.lineId, quantity: item.quantity, total: formatMoney(item.total), discount: formatMoney(item.discount),
      charges: formatMoney(item.charges), net: formatMoney(item.total - item.discount + item.charges)}))};
}
