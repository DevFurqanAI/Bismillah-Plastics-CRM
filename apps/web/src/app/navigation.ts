export const workspaceModules = ['Sales','Purchases','Production','Inventory','Employees','Accounts','Reports'] as const;
export function roleLabel(role:string){return role==='SUPER_ADMIN'?'Super Admin':role==='OWNER'?'Owner':'Unknown role';}
export function navigation(roles:{role:string;permissions:readonly string[]}) {
  const masters=[{path:'/products',label:'Products'},{path:'/customers',label:'Customers'},{path:'/suppliers',label:'Suppliers'}].filter(item=>(roles.role==='OWNER'||roles.role==='SUPER_ADMIN')&&roles.permissions.includes(item.path.slice(1)+'.read'));
  return [{path:'/',label:'Foundation'},...masters,{path:'/account',label:'My account'},{path:'/security',label:'Account security'},...(roles.role==='SUPER_ADMIN'&&roles.permissions.includes('users.read')?[{path:'/administration',label:'Administration'}]:[])];
}
export function pageLabel(path:string, access:{role:string;permissions:readonly string[]}){return navigation(access).find(item=>item.path===path||item.path!=='/'&&path.startsWith(item.path+'/'))?.label??'Page';}
