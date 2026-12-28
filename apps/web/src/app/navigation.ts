const entries = [
  {path:'/',label:'Dashboard',group:'Overview',permission:'erp.read',icon:'dashboard'},
  {path:'/customers',label:'Customers',group:'Sales',permission:'customers.read',icon:'customers'},
  {path:'/sales',label:'Invoices',group:'Sales',permission:'sales.read',icon:'invoices'},
  {path:'/customer-payments',label:'Customer payments',group:'Sales',permission:'erp.read',icon:'payments'},
  {path:'/customer-ledgers',label:'Customer ledgers',group:'Sales',permission:'erp.read',icon:'ledger'},
  {path:'/suppliers',label:'Suppliers',group:'Purchases',permission:'suppliers.read',icon:'suppliers'},
  {path:'/purchases',label:'Purchase bills',group:'Purchases',permission:'erp.read',icon:'invoices'},
  {path:'/supplier-payments',label:'Supplier payments',group:'Purchases',permission:'erp.read',icon:'payments'},
  {path:'/supplier-ledgers',label:'Supplier ledgers',group:'Purchases',permission:'erp.read',icon:'ledger'},
  {path:'/products',label:'Products',group:'Operations',permission:'products.read',icon:'products'},
  {path:'/materials',label:'Materials',group:'Operations',permission:'products.read',icon:'materials'},
  {path:'/finished-stock',label:'Inventory',group:'Operations',permission:'stock.read',icon:'inventory'},
  {path:'/production',label:'Production',group:'Operations',permission:'erp.read',icon:'production'},
  {path:'/employees',label:'Employees',group:'Operations',permission:'erp.read',icon:'customers'},
  {path:'/accounts',label:'Accounts',group:'Finance',permission:'erp.read',icon:'accounts'},
  {path:'/expenses',label:'Expenses',group:'Finance',permission:'erp.read',icon:'expense'},
  {path:'/transfers',label:'Transfers',group:'Finance',permission:'erp.read',icon:'transfer'},
  {path:'/reports',label:'Reports',group:'Analytics',permission:'erp.read',icon:'reports'},
  {path:'/profit-loss',label:'Profit & loss',group:'Analytics',permission:'erp.read',icon:'profit'},
  {path:'/settings',label:'Settings',group:'System',permission:'erp.read',icon:'settings'},
  {path:'/administration',label:'Administration',group:'System',permission:'users.read',icon:'admin'},
] as const;
export const groups = ['Overview','Sales','Purchases','Operations','Finance','Analytics','System'] as const;
export function roleLabel(role:string){return role==='SUPER_ADMIN'?'Super Admin':role==='OWNER'?'Owner':'Unknown role';}
export function navigation(access:{role:string;permissions:readonly string[]}) {
  if(access.role!=='OWNER'&&access.role!=='SUPER_ADMIN')return [];
  return entries.filter(item=>access.permissions.includes(item.permission)&&(item.path!=='/administration'||access.role==='SUPER_ADMIN'));
}
const labels:Record<string,string>={
  '/account':'My profile','/security':'Account security','/transactions':'Transaction','/sales/receipts':'Invoice receipts','/sales/prices':'Customer prices',
  '/expense-categories':'Expense categories','/stock-adjustments':'Stock adjustments','/damaged-stock':'Damaged stock',
  '/recycling':'Recycling','/material-adjustments':'Material adjustments','/material-damage':'Damaged materials','/material-counts':'Material counts','/contributions':'Owner contributions','/withdrawals':'Owner withdrawals',
  '/sales-returns':'Sales returns','/purchase-returns':'Purchase returns','/customer-refunds':'Customer refunds','/supplier-refunds':'Supplier refunds',
};
export function pageLabel(path:string, access:{role:string;permissions:readonly string[]}) {
  return Object.entries(labels).find(([key])=>path===key||path.startsWith(key+'/'))?.[1]
    ?? navigation(access).find(item=>item.path===path||item.path!=='/'&&path.startsWith(item.path+'/'))?.label ?? 'Page';
}
/// The owning module for a path, when the current page sits below it. Lets the
/// breadcrumb offer a route back to the list from a record, instead of showing
/// the module as inert text.
export function parentPage(path:string, access:{role:string;permissions:readonly string[]}) {
  const owner=navigation(access).find(item=>item.path!=='/'&&path.startsWith(item.path+'/'));
  return owner&&owner.label!==pageLabel(path,access)?owner:undefined;
}
