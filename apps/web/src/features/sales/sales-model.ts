export type Method='CASH'|'BANK';
export type InvoiceLineDraft={productId:string;bundles:string;rate:string};
export type InvoiceDraft={customerId:string;date:string;notes:string;lines:InvoiceLineDraft[];received:string;method:Method};
export function todayKarachi(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const part=(t:string)=>parts.find(p=>p.type===t)?.value??'';
 return `${part('year')}-${part('month')}-${part('day')}`;
}
export function cents(value:string){if(!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value))throw new Error('Enter a valid PKR amount with at most two decimal places.');const [w,f='']=value.split('.');return BigInt(w)*100n+BigInt(f.padEnd(2,'0'));}
export function decimal(value:bigint){if(value<0n||value>99999999999999n)throw new Error('Amount is outside the supported range.');return `${value/100n}.${String(value%100n).padStart(2,'0')}`;}
export function quantity(value:string){if(!/^[1-9]\d{0,6}$/.test(value)||Number(value)>1000000)throw new Error('Enter a whole bundle quantity from 1 to 1,000,000.');return Number(value);}
export function invoiceAmounts(lines:InvoiceLineDraft[],received:string){
 if(lines.length<1||lines.length>100)throw new Error('Add between 1 and 100 products.');
 let total=0n;const seen=new Set<string>();for(const row of lines){if(!row.productId)throw new Error('Choose a product for every line.');if(seen.has(row.productId))throw new Error('Each product may appear only once.');seen.add(row.productId);const rate=cents(row.rate);if(rate<=0n)throw new Error('Selling rates must be positive.');total+=rate*BigInt(quantity(row.bundles));}
 const paid=cents(received);if(paid>total)throw new Error('Receipt exceeds invoice total.');return {total:decimal(total),received:decimal(paid),balance:decimal(total-paid)};
}
export function invoicePayload(d:InvoiceDraft,requestId:string){if(!d.customerId)throw new Error('Choose a customer.');const amounts=invoiceAmounts(d.lines,d.received);return {requestId,customerId:d.customerId,date:d.date,notes:d.notes.trim(),lines:d.lines.map(l=>({productId:l.productId,bundles:quantity(l.bundles),rate:decimal(cents(l.rate))})),received:amounts.received,...(cents(d.received)>0n?{method:d.method}:{})};}
export function balance(total:string,received:string){return decimal(cents(total)-cents(received));}
