import { parseMoney, formatMoney } from '../common/utils/money.js';
export function invoiceTotal(lines: readonly {quantity:number;rate:string}[]):string {
 if(lines.length<1||lines.length>100)throw new RangeError('Invalid line count');
 let total=0n;
 for(const line of lines){
  if(!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>1000000)throw new RangeError('Invalid quantity');
  const rate=parseMoney(line.rate);if(rate<=0n)throw new RangeError('Rate must be positive');
  total+=rate*BigInt(line.quantity);
 }
 return formatMoney(total);
}
export function receiptBalance(total:string,received:string):string {
 const t=parseMoney(total),r=parseMoney(received);if(t<0n||r<0n||r>t)throw new RangeError('Invalid receipt amount');return formatMoney(t-r);
}
