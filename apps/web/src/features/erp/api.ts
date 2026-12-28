import { BusinessError, request } from '../masters/master-api.ts';
import type { MaterialClass, Unit } from '../materials/material-model.ts';
import { sendPosting } from '../../app/submissions.ts';

export type Meta = {page: number; pageSize: number; total: number; totalPages: number};
export type Page<T> = {data: T[]; meta: Meta};
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function query(values: Record<string, string | number | undefined>) {
  const result = new URLSearchParams();
  for (const [key,value] of Object.entries(values)) if (value !== '' && value !== undefined) result.set(key, String(value));
  return '?' + result.toString();
}
export async function resource<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const response = body && 'requestId' in body && typeof body.requestId === 'string'
    ? await sendPosting(path, method, body as {requestId: string}) : await request(path, method, body, signal);
  if (!isObject(response) || !('data' in response)) throw new BusinessError(0, 'Unexpected response from the CRM.');
  return response.data as T;
}
export async function page<T>(path: string, signal?: AbortSignal) {
  const response = await request(path, 'GET', undefined, signal);
  if (!isObject(response) || !Array.isArray(response.data) || !isObject(response.meta) ||
    !['page','pageSize','total','totalPages'].every(key => Number.isSafeInteger((response.meta as Record<string,unknown>)[key]))) {
    throw new BusinessError(0, 'Unexpected records response from the CRM.');
  }
  return response as Page<T>;
}
export type Register = 'accounts' | 'employees' | 'expense-categories';
export type Ref = {id: string; name: string; isActive: boolean; revision: number};
export type Account = Ref & {kind: 'BANK'|'CASH'; openingDate: string; openingBalance: string; details: string; balance?: string};
export type Employee = Ref & {phone: string; address: string; designation: string; joiningDate: string; employmentType: string; notes: string};
export type BusinessKind = 'PURCHASE'|'SUPPLIER_PAYMENT'|'CUSTOMER_PAYMENT'|'SUPPLIER_OPENING'|'CUSTOMER_OPENING'|'PRODUCTION'|'ADJUSTMENT'|'DAMAGE'|'EXPENSE'|'CONTRIBUTION'|'WITHDRAWAL'|'TRANSFER'
  |'SALE_RETURN'|'PURCHASE_RETURN'|'CUSTOMER_REFUND'|'SUPPLIER_REFUND'|'CUSTOMER_OPENING_CREDIT'|'SUPPLIER_OPENING_ADVANCE'|'ACCOUNT_OPENING_CORRECTION'
  |'RECYCLING'|'MATERIAL_ADJUSTMENT'|'MATERIAL_DAMAGE'|'MATERIAL_COUNT';
/// Business and party details as they were at posting. Null for documents from
/// before they were kept.
export type IssuedAs = {business: {name: string; address: string; phone: string; email: string; footer: string};
  party: {name: string; address: string; city: string; phone: string; email: string}|null}|null;
type Linked = {id: string; number: number; kind: string};
export type Allocation = {id: string; amount: string; date: string; releasedOn: string|null; releaseReason: string|null; source: Linked; target: Linked};
export type Child = {id: string; number: number; amount: string; date: string; reversed: boolean};
export type OpenItem = Linked & {date: string; amount: string; remaining: string};
export type OpenItems = Page<OpenItem> & {name: string; owed: string; unallocated: string; balance: string};
export type ReturnQuote = {subtotal: string; discount: string; charges: string; amount: string; appliedToBalance: string; excess: string};
export type Line = {id: string; productId: string; productName: string; quantity: number; rate: string; total: string; returned: number;
  unitCost: string|null; damagedQuantity?: number;
  costCorrections: {id:string;previousCost:string|null;correctedCost:string;reason:string;date:string}[]};
/// A material bought, used, made or corrected, or a service on a bill.
export type Supply = {id:string;materialId:string|null;category:{name:string}|null;description:string;classification:MaterialClass|null;unit:Unit|null;
  quantity:string;rate:string;total:string;basis:'ENTERED'|'ESTIMATED'|'MEASURED'|'COUNTED';bookQuantity:string|null;countedQuantity:string|null;returned:string};
export type Transaction = {
  id: string; number: number; kind: BusinessKind; state: 'DRAFT'|'POSTED'|'CANCELLED'; date: string; partyName: string;
  subtotal: string; discount: string; charges: string; amount: string; reference: string; notes: string; actorId: string;
  category: {name: string}|null; employee: {name: string}|null; incoming: {name: string}|null; outgoing: {name: string}|null;
  reversesId: string|null; reversal: {id: string; number: number}|null; supplierId: string|null; billId: string|null;
  effectiveStatus: string; acceptsPayment: boolean; reversible: boolean;
  customerId: string|null; invoice: {id: string; number: number}|null; source: Linked|null; available: string|null; issuedAs: IssuedAs;
  allocations: Allocation[]; settlements: Allocation[]; refunds: Child[]; returns: Child[]; returnStatus: 'NONE'|'PARTIAL'|'FULL'|null; acceptsReturn: boolean;
  lines: Line[]; supplies: Supply[]; payments: {id: string; number: number; amount: string; reversesId: string|null}[];
  outstanding: string|null; status: 'PAID'|'PARTIALLY_PAID'|'UNPAID'|null;
};
export type Settings = {name: string; phone: string; email: string; address: string; invoiceFooter: string; revision: number};
export const getSettings = (signal?: AbortSignal) => resource<Settings>('/erp/settings','GET',undefined,signal);
export const getRegister = <T extends Ref>(register: Register, id: string, signal?: AbortSignal) => resource<T>('/erp/registers/'+register+'/'+encodeURIComponent(id),'GET',undefined,signal);
export const getTransaction = (id: string, signal?: AbortSignal) => resource<Transaction>('/erp/transactions/'+encodeURIComponent(id),'GET',undefined,signal);
export const createTransaction = (body: object) => resource<Transaction>('/erp/transactions','POST',body);
