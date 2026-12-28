import { cents, decimal } from '../sales/sales-model.ts';

export const classLabels = {
  PURE_DANA:'Pure dana', RECYCLED_DANA_PURCHASED:'Recycled dana, bought', RECYCLED_DANA_INTERNAL:'Recycled dana, made here',
  SCRAP:'Scrap', COLOUR:'Colour', OTHER:'Other',
} as const;
export const unitLabels = {KG:'kg',G:'g',L:'L',PIECE:'pieces',BAG:'bags',ROLL:'rolls'} as const;
export type MaterialClass = keyof typeof classLabels;
export type Unit = keyof typeof unitLabels;
export const materialClasses = Object.keys(classLabels) as MaterialClass[];
export const units = Object.keys(unitLabels) as Unit[];
export const danaClasses = ['PURE_DANA','RECYCLED_DANA_PURCHASED','RECYCLED_DANA_INTERNAL'] as const satisfies readonly MaterialClass[];
/// What can be bought. Dana made here comes from recycling only.
export const boughtClasses = materialClasses.filter(kind=>kind!=='RECYCLED_DANA_INTERNAL');
export type Material = {id:string;name:string;classification:MaterialClass;unit:Unit;notes:string;quantity:string;lowStockThreshold:string|null;
  isActive:boolean;revision:number;createdAt:string;updatedAt:string};

/// Quantities are counted in thousandths of the material's own unit, exactly.
/// Nothing here converts one unit into another.
export function amount(value:string, unit?:Unit|null) {
  const text=value.trim();
  if(!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(text))throw new Error('Enter a valid quantity with at most three decimal places.');
  const [whole,fraction='']=text.split('.');
  const result=BigInt(whole)*1000n+BigInt(fraction.padEnd(3,'0'));
  if(unit==='PIECE'&&result%1000n!==0n)throw new Error('Pieces are counted in whole numbers.');
  return result;
}
export function positiveAmount(value:string, unit?:Unit|null) {
  const result=amount(value,unit);
  if(result<=0n)throw new Error('Enter a quantity greater than zero.');
  return result;
}
export function amountText(thousandths:bigint) {
  const size=thousandths<0n?-thousandths:thousandths;
  return `${thousandths<0n?'-':''}${size/1000n}.${String(size%1000n).padStart(3,'0')}`;
}
/// "12.500" and KG read "12.5 kg".
export function measure(value:string|null|undefined, unit?:Unit|null) {
  if(value==null)return '—';
  const text=value.includes('.')?value.replace(/\.?0+$/,''):value;
  return (text==='-0'?'0':text)+(unit?' '+unitLabels[unit]:'');
}
export const withoutSign = (value:string) => value.replace(/^-/,'');
export const isLow = (row:Pick<Material,'quantity'|'lowStockThreshold'>) => row.lowStockThreshold!==null&&Number(row.quantity)<=Number(row.lowStockThreshold);

export type PurchaseDraft = {service:boolean;id:string;unit?:Unit;quantity:string;rate:string;description:string};
/// What a line costs, rounded half up to the paisa as the server does.
export function lineValue(line:PurchaseDraft) {
  const rate=cents(line.rate);
  if(rate<=0n)throw new Error('Rates and amounts must be greater than zero.');
  return line.service?rate:(positiveAmount(line.quantity,line.unit)*rate+500n)/1000n;
}
export function purchaseAmounts(lines:PurchaseDraft[], paid:string, discount:string, charges:string) {
  if(lines.length<1||lines.length>100)throw new Error('Add between 1 and 100 items.');
  const seen=new Set<string>();
  let subtotal=0n;
  for(const line of lines) {
    if(!line.id)throw new Error(line.service?'Choose an expense category for every service.':'Choose a material for every line.');
    if(line.service&&!line.description.trim())throw new Error('Describe every service or supply.');
    if(!line.service&&seen.has(line.id))throw new Error('Each material may appear only once.');
    if(!line.service)seen.add(line.id);
    const value=lineValue(line);
    if(value===0n)throw new Error('A line is worth less than one paisa. Check its quantity and rate.');
    subtotal+=value;
  }
  const deducted=cents(discount),total=subtotal-deducted+cents(charges),received=cents(paid);
  if(deducted>subtotal||total<=0n)throw new Error('Check the discount and bill total.');
  if(received>total)throw new Error('Payment exceeds the total.');
  return {subtotal:decimal(subtotal),total:decimal(total),paid:decimal(received),balance:decimal(total-received)};
}
export const purchaseLine = (line:PurchaseDraft) => line.service
  ? {categoryId:line.id,description:line.description.trim(),amount:decimal(cents(line.rate))}
  : {materialId:line.id,quantity:amountText(positiveAmount(line.quantity,line.unit)),rate:decimal(cents(line.rate))};
