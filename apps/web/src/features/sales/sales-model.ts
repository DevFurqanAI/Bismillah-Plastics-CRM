export type InvoiceLineDraft = {productId: string; quantity: string; rate: string};
export type InvoiceDraft = {
  customerId: string; date: string; notes: string; lines: InvoiceLineDraft[]; received: string; accountId: string;
  discount: string; charges: string; draft: boolean;
};
export function todayKarachi(now=new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = (type: string) => parts.find(p=>p.type===type)?.value??'';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export const dayBefore = (day:string) => new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10);
export function cents(value:string) {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter a valid PKR amount with at most two decimal places.');
  const [whole, fraction=''] = value.split('.');
  return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
export function decimal(value:bigint) {
  if (value<0n||value>99999999999999n) throw new Error('Amount is outside the supported range.');
  return `${value/100n}.${String(value%100n).padStart(2,'0')}`;
}
export function quantity(value:string) {
  if (!/^[1-9]\d{0,6}$/.test(value)||Number(value)>1000000) throw new Error('Enter a whole quantity from 1 to 1,000,000.');
  return Number(value);
}
export function invoiceAmounts(lines:InvoiceLineDraft[], received:string, discount='0', charges='0') {
  if (lines.length<1||lines.length>100) throw new Error('Add between 1 and 100 products.');
  let subtotal=0n;
  const seen=new Set<string>();
  for (const row of lines) {
    if (!row.productId) throw new Error('Choose a product for every line.');
    if (seen.has(row.productId)) throw new Error('Each product may appear only once.');
    seen.add(row.productId);
    const rate=cents(row.rate);
    if (rate<=0n) throw new Error('Rates must be positive.');
    subtotal+=rate*BigInt(quantity(row.quantity));
  }
  const deducted = cents(discount);
  const total = subtotal-deducted+cents(charges);
  if (deducted>subtotal || total<=0n) throw new Error('Check the discount and invoice total.');
  const paid=cents(received);
  if (paid>total) throw new Error('Payment exceeds the total.');
  return {subtotal:decimal(subtotal),total:decimal(total),received:decimal(paid),balance:decimal(total-paid)};
}
export function invoicePayload(d:InvoiceDraft,requestId:string) {
  if (!d.customerId) throw new Error('Choose a customer.');
  const amounts=invoiceAmounts(d.lines,d.received,d.discount,d.charges);
  if (cents(d.received)>0n && (!d.accountId || d.draft)) throw new Error('Choose an account for immediate payment. Drafts cannot accept payments.');
  return {requestId,customerId:d.customerId,date:d.date,notes:d.notes.trim(),draft:d.draft,
    discount:decimal(cents(d.discount)),charges:decimal(cents(d.charges)),
    lines:d.lines.map(l=>({productId:l.productId,quantity:quantity(l.quantity),rate:decimal(cents(l.rate))})),
    received:amounts.received,...(cents(d.received)>0n?{accountId:d.accountId}:{})};
}
export function balance(total:string,received:string) {return decimal(cents(total)-cents(received));}
