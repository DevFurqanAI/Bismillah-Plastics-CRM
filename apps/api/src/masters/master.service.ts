import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { ApiError } from '../common/http/api-error.js';
import { paginated, paginationOffset, single } from '../common/pagination/pagination.js';
import { productIds } from '../common/utils/search.js';
import { post } from '../erp/posting.js';
import { literalSearch, type ListQuery, type ProductListQuery, type ProductInput, type PartyInput, type ProductCreateInput, type PartyCreateInput, type StatusInput } from './master.schemas.js';

function missing(): never { throw new ApiError('NOT_FOUND','Record not found.',404); }
function stale(): never { throw new ApiError('STALE_RECORD','This record has changed. Reload it before making another change.',409); }
export const variantWhere=(variant?:'PURE'|'RECYCLED'|'NONE')=>variant?{variant:variant==='NONE'?null:variant}:{};
function queryParts(query:ListQuery) {
  const search = {contains:literalSearch(query.search),mode:'insensitive' as const};
  return {search, active:query.status==='all'?{}:{isActive:query.status==='active'},
    orderBy:[query.sort==='updatedAt'?{updatedAt:query.direction}:{name:query.direction},{id:'asc' as const}], ...paginationOffset(query)};
}
/// Leaves a trace of who changed a record. Masters feed prices and costs into
/// every later document, so a change has to have a name against it.
const audit=(tx:Prisma.TransactionClient,actorId:string,action:string,subjectId:string)=>tx.businessAudit.create({data:{actorId,subjectId,action}});
@Injectable()
export class MasterService {
  constructor(private readonly database:DatabaseService) {}

  async productList(query:ProductListQuery) {
    const db=this.database.requireClient(), q=queryParts(query);
    const where={...q.active,...variantWhere(query.variant),...(query.search?{id:{in:await productIds(db,query.search)}}:{})};
    const [rows,total]=await db.$transaction([db.product.findMany({where,include:{stock:{select:{quantity:true}}},orderBy:q.orderBy,skip:q.skip,take:q.take}),db.product.count({where})],{isolationLevel:'RepeatableRead'});
    return paginated(rows,query,total);
  }
  async productGet(id:string) {
    const row=await this.database.requireClient().product.findUnique({where:{id},include:{stock:{select:{quantity:true}}}});
    return single(row??missing());
  }
  async productCreate({requestId,...data}:ProductCreateInput,actorId:string) {
    const db=this.database.requireClient();
    const create=async (tx:Prisma.TransactionClient)=>{
      const row=await tx.product.create({data});
      await audit(tx,actorId,'PRODUCT_CREATE',row.id);
      return row;
    };
    if(!requestId) return single(await db.$transaction(create));
    return post(db,'PRODUCT_CREATE',actorId,'products.write',{requestId,...data},
      async tx=>(await create(tx)).id, (tx,id)=>tx.product.findUniqueOrThrow({where:{id}}));
  }
  async productUpdate(id:string,input:ProductInput&{revision:number},actorId:string) {
    const {revision,...data}=input;
    return this.database.requireClient().$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM products WHERE id=${id}::uuid FOR UPDATE`;
      const before=await tx.product.findUnique({where:{id},select:{variant:true,revision:true}});
      if(before?.revision===revision&&before.variant&&data.variant!==undefined&&data.variant!==before.variant
        &&(await tx.stockMovement.findFirst({where:{productId:id},select:{id:true}})||await tx.saleLine.findFirst({where:{productId:id},select:{id:true}}))) {
        throw new ApiError('VARIANT_FIXED','This product already has stock or sales history as '+before.variant.toLowerCase()+'. Create a separate product for the other variant.',409);
      }
      const changed=await tx.product.updateMany({where:{id,revision},data:{...data,revision:{increment:1}}});
      if(!changed.count) { if(!await tx.product.findUnique({where:{id},select:{id:true}})) missing(); stale(); }
      await audit(tx,actorId,'PRODUCT_UPDATE',id);
      return single(await tx.product.findUniqueOrThrow({where:{id}}));
    });
  }
  async productStatus(id:string,input:StatusInput,actorId:string) {
    return this.database.requireClient().$transaction(async tx=>{
      const changed=await tx.product.updateMany({where:{id,revision:input.revision},data:{isActive:input.isActive,revision:{increment:1}}});
      if(!changed.count) { if(!await tx.product.findUnique({where:{id},select:{id:true}})) missing(); stale(); }
      await audit(tx,actorId,input.isActive?'PRODUCT_ACTIVATE':'PRODUCT_DEACTIVATE',id);
      return single(await tx.product.findUniqueOrThrow({where:{id}}));
    });
  }

  async customerList(query:ListQuery) {
    const db=this.database.requireClient(), q=queryParts(query);
    const where={...q.active,...(query.search?{OR:[{name:q.search}, {phone:q.search}, {contactName:q.search}, {city:q.search}]}:{})};
    const [rows,total]=await db.$transaction([db.customer.findMany({where,orderBy:q.orderBy,skip:q.skip,take:q.take}),db.customer.count({where})],{isolationLevel:'RepeatableRead'});
    return paginated(rows,query,total);
  }
  async customerGet(id:string) {
    const row=await this.database.requireClient().customer.findUnique({where:{id}});
    return single(row??missing());
  }
  async customerCreate({requestId,...data}:PartyCreateInput,actorId:string) {
    const db=this.database.requireClient();
    const create=async (tx:Prisma.TransactionClient)=>{
      const row=await tx.customer.create({data});
      await audit(tx,actorId,'CUSTOMER_CREATE',row.id);
      return row;
    };
    if(!requestId) return single(await db.$transaction(create));
    return post(db,'CUSTOMER_CREATE',actorId,'customers.write',{requestId,...data},
      async tx=>(await create(tx)).id, (tx,id)=>tx.customer.findUniqueOrThrow({where:{id}}));
  }
  async customerUpdate(id:string,input:PartyInput&{revision:number},actorId:string) {
    const {revision,...data}=input;
    return this.database.requireClient().$transaction(async tx=>{
      const changed=await tx.customer.updateMany({where:{id,revision},data:{...data,revision:{increment:1}}});
      if(!changed.count) { if(!await tx.customer.findUnique({where:{id},select:{id:true}})) missing(); stale(); }
      await audit(tx,actorId,'CUSTOMER_UPDATE',id);
      return single(await tx.customer.findUniqueOrThrow({where:{id}}));
    });
  }
  async customerStatus(id:string,input:StatusInput,actorId:string) {
    return this.database.requireClient().$transaction(async tx=>{
      const changed=await tx.customer.updateMany({where:{id,revision:input.revision},data:{isActive:input.isActive,revision:{increment:1}}});
      if(!changed.count) { if(!await tx.customer.findUnique({where:{id},select:{id:true}})) missing(); stale(); }
      await audit(tx,actorId,input.isActive?'CUSTOMER_ACTIVATE':'CUSTOMER_DEACTIVATE',id);
      return single(await tx.customer.findUniqueOrThrow({where:{id}}));
    });
  }

  async supplierList(query:ListQuery) {
    const db=this.database.requireClient(), q=queryParts(query);
    const where={...q.active,...(query.search?{OR:[{name:q.search}, {phone:q.search}, {contactName:q.search}, {city:q.search}]}:{})};
    const [rows,total]=await db.$transaction([db.supplier.findMany({where,orderBy:q.orderBy,skip:q.skip,take:q.take}),db.supplier.count({where})],{isolationLevel:'RepeatableRead'});
    return paginated(rows,query,total);
  }
  async supplierGet(id:string) {
    const row=await this.database.requireClient().supplier.findUnique({where:{id}});
    return single(row??missing());
  }
  async supplierCreate({requestId,...data}:PartyCreateInput,actorId:string) {
    const db=this.database.requireClient();
    const create=async (tx:Prisma.TransactionClient)=>{
      const row=await tx.supplier.create({data});
      await audit(tx,actorId,'SUPPLIER_CREATE',row.id);
      return row;
    };
    if(!requestId) return single(await db.$transaction(create));
    return post(db,'SUPPLIER_CREATE',actorId,'suppliers.write',{requestId,...data},
      async tx=>(await create(tx)).id, (tx,id)=>tx.supplier.findUniqueOrThrow({where:{id}}));
  }
  async supplierUpdate(id:string,input:PartyInput&{revision:number},actorId:string) {
    const {revision,...data}=input;
    return this.database.requireClient().$transaction(async tx=>{
      const changed=await tx.supplier.updateMany({where:{id,revision},data:{...data,revision:{increment:1}}});
      if(!changed.count) { if(!await tx.supplier.findUnique({where:{id},select:{id:true}})) missing(); stale(); }
      await audit(tx,actorId,'SUPPLIER_UPDATE',id);
      return single(await tx.supplier.findUniqueOrThrow({where:{id}}));
    });
  }
  async supplierStatus(id:string,input:StatusInput,actorId:string) {
    return this.database.requireClient().$transaction(async tx=>{
      const changed=await tx.supplier.updateMany({where:{id,revision:input.revision},data:{isActive:input.isActive,revision:{increment:1}}});
      if(!changed.count) { if(!await tx.supplier.findUnique({where:{id},select:{id:true}})) missing(); stale(); }
      await audit(tx,actorId,input.isActive?'SUPPLIER_ACTIVATE':'SUPPLIER_DEACTIVATE',id);
      return single(await tx.supplier.findUniqueOrThrow({where:{id}}));
    });
  }
}
