/// The query parameters this client may send, per endpoint.
///
/// Every list endpoint validates its query with a Zod strict object, so an
/// unexpected parameter is a 400 the user reads as "Please correct the request
/// fields" — a dead page, not a degraded one. That has happened three times,
/// each time because a page grew a filter the endpoint does not accept.
///
/// So the allowlists live here instead of being implied by whatever each page
/// happens to spread into a query string, `apiQuery` enforces them, and
/// test/query-contract.test.mjs checks every list below against the published
/// openapi-v1.json. `spec` names the path to check against, so the test needs
/// no guessing about which operation an endpoint maps to.
export const endpointQuery = {
  '/products':                 {spec:'/api/v1/products',                      keys:['page','pageSize','search','status','variant','sort','direction']},
  '/materials':                {spec:'/api/v1/materials',                     keys:['page','pageSize','search','status','classification','stock','sort','direction']},
  '/materials/movements':      {spec:'/api/v1/materials/{id}/movements',      keys:['page','pageSize','from','to']},
  '/materials/report':         {spec:'/api/v1/materials/report',              keys:['page','pageSize','search','classification','from','to']},
  '/customers':                {spec:'/api/v1/customers',                     keys:['page','pageSize','search','status','sort','direction']},
  '/suppliers':                {spec:'/api/v1/suppliers',                     keys:['page','pageSize','search','status','sort','direction']},
  '/erp/registers':            {spec:'/api/v1/erp/registers/{register}',      keys:['page','pageSize','search','status']},
  '/erp/transactions':         {spec:'/api/v1/erp/transactions',              keys:['page','pageSize','sort','direction','minAmount','maxAmount','kind','partyId','employeeId','productId','materialId','categoryId','from','to','search','status']},
  '/erp/ledgers':              {spec:'/api/v1/erp/ledgers/{scope}/{id}',      keys:['page','pageSize','from','to']},
  '/erp/open-items':           {spec:'/api/v1/erp/open-items/{scope}/{id}',   keys:['page','pageSize','side']},
  '/erp/reports/breakdown':    {spec:'/api/v1/erp/reports/breakdown',         keys:['page','pageSize','group','from','to','search','variant','order']},
  '/erp/reports/summary':      {spec:'/api/v1/erp/reports/summary',           keys:['from','to']},
  '/erp/users':                {spec:'/api/v1/erp/users',                     keys:['page','pageSize']},
  '/erp/audit':                {spec:'/api/v1/erp/audit',                     keys:['page','pageSize']},
  '/sales/invoices':           {spec:'/api/v1/sales/invoices',                keys:['page','pageSize','customerId','from','to','sort','direction','search','status']},
  '/sales/receipts':           {spec:'/api/v1/sales/receipts',                keys:['page','pageSize','customerId','from','to','sort','direction','search','status']},
  '/sales/prices':             {spec:'/api/v1/sales/prices/{id}',             keys:['page','pageSize']},
  '/finished-stock':           {spec:'/api/v1/finished-stock',                keys:['page','pageSize','search','status','variant','direction']},
  '/finished-stock/movements': {spec:'/api/v1/finished-stock/{id}/movements', keys:['page','pageSize','from','to']},
} as const satisfies Record<string,{spec:string;keys:readonly string[]}>;
export type Endpoint = keyof typeof endpointQuery;

// Vite substitutes import.meta.env at build time; it is absent under the node
// test runner, hence the guard rather than a direct read.
const development = (import.meta as {env?:{DEV?:boolean}}).env?.DEV === true;

/// Builds a query string for `endpoint`, dropping empty values.
///
/// A parameter the endpoint does not accept throws in development, where the
/// mistake is a developer's to fix, and is dropped in production, where losing
/// one filter beats showing a validation error for the whole page.
export function apiQuery(endpoint: Endpoint, values: Record<string, string|number|undefined>) {
  const allowed: readonly string[] = endpointQuery[endpoint].keys;
  const result = new URLSearchParams();
  for (const [key,value] of Object.entries(values)) {
    if (value === '' || value === undefined) continue;
    if (!allowed.includes(key)) {
      if (development) throw new Error(`Query parameter "${key}" is not accepted by ${endpoint}.`);
      continue;
    }
    result.set(key, String(value));
  }
  return '?' + result.toString();
}

/// Value rules for state that reaches a request from the address bar.
///
/// readListState caps string length but cannot know which values an endpoint
/// accepts, so a stale bookmark or a hand-edited URL used to send its contents
/// verbatim into a strict enum. These are the vocabularies to validate against.
export const listStatus = ['active','inactive','all'] as const;
export const sortDirection = ['asc','desc'] as const;
export const invoiceStatus = ['OPEN','UNPAID','PARTIALLY_PAID','PAID','DRAFT','CANCELLED','REVERSED','REVERSAL'] as const;
export const receiptStatus = ['ACTIVE','REVERSED'] as const;
export const transactionStatus = ['OPEN','PAID','DRAFT','POSTED','CANCELLED','REVERSED','REVERSAL'] as const;
export const productVariant = ['PURE','RECYCLED','NONE'] as const;
export const materialStock = ['low'] as const;
export const recordSort = ['name','updatedAt'] as const;
export const documentSort = ['date','number','amount'] as const;
export const breakdownOrder = ['name','value'] as const;
export const breakdownGroup = ['customer-sales','product-sales','supplier-purchases','product-production',
  'employee-production','customer-balances','supplier-balances'] as const;
export const reportPeriod = ['today','yesterday','week','month','year','custom'] as const;
/// A business date as the API expects it, and a record id as Postgres returns it.
export const businessDate = /^\d{4}-\d{2}-\d{2}$/;
export const recordId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
