import { Body, Controller, Get, Param, Post, Patch, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { RequireAccess } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { MasterService } from './master.service.js';
import { idSchema,listSchema,productSchema,partySchema,productUpdateSchema,partyUpdateSchema,statusSchema,type ListQuery,type ProductInput,type PartyInput,type StatusInput } from './master.schemas.js';

@ApiTags('products')
@ApiCookieAuth('session')
@Controller('products')
export class ProductController {
  constructor(private readonly service:MasterService) {}
  @Get() @RequireAccess({permissions:['products.read']})
  list(@Query(new SchemaPipe(listSchema)) query:ListQuery) {return this.service.productList(query);}
  @Get(':id') @RequireAccess({permissions:['products.read']})
  get(@Param('id',new SchemaPipe(idSchema)) id:string) {return this.service.productGet(id);}
  @Post() @RequireAccess({permissions:['products.write']})
  create(@Body(new SchemaPipe(productSchema)) input:ProductInput) {return this.service.productCreate(input);}
  @Patch(':id') @RequireAccess({permissions:['products.write']})
  update(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(productUpdateSchema)) input:ProductInput&{revision:number}) {return this.service.productUpdate(id,input);}
  @Patch(':id/status') @RequireAccess({permissions:['products.write']})
  status(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(statusSchema)) input:StatusInput) {return this.service.productStatus(id,input);}
}

@ApiTags('customers')
@ApiCookieAuth('session')
@Controller('customers')
export class CustomerController {
  constructor(private readonly service:MasterService) {}
  @Get() @RequireAccess({permissions:['customers.read']})
  list(@Query(new SchemaPipe(listSchema)) query:ListQuery) {return this.service.customerList(query);}
  @Get(':id') @RequireAccess({permissions:['customers.read']})
  get(@Param('id',new SchemaPipe(idSchema)) id:string) {return this.service.customerGet(id);}
  @Post() @RequireAccess({permissions:['customers.write']})
  create(@Body(new SchemaPipe(partySchema)) input:PartyInput) {return this.service.customerCreate(input);}
  @Patch(':id') @RequireAccess({permissions:['customers.write']})
  update(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(partyUpdateSchema)) input:PartyInput&{revision:number}) {return this.service.customerUpdate(id,input);}
  @Patch(':id/status') @RequireAccess({permissions:['customers.write']})
  status(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(statusSchema)) input:StatusInput) {return this.service.customerStatus(id,input);}
}

@ApiTags('suppliers')
@ApiCookieAuth('session')
@Controller('suppliers')
export class SupplierController {
  constructor(private readonly service:MasterService) {}
  @Get() @RequireAccess({permissions:['suppliers.read']})
  list(@Query(new SchemaPipe(listSchema)) query:ListQuery) {return this.service.supplierList(query);}
  @Get(':id') @RequireAccess({permissions:['suppliers.read']})
  get(@Param('id',new SchemaPipe(idSchema)) id:string) {return this.service.supplierGet(id);}
  @Post() @RequireAccess({permissions:['suppliers.write']})
  create(@Body(new SchemaPipe(partySchema)) input:PartyInput) {return this.service.supplierCreate(input);}
  @Patch(':id') @RequireAccess({permissions:['suppliers.write']})
  update(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(partyUpdateSchema)) input:PartyInput&{revision:number}) {return this.service.supplierUpdate(id,input);}
  @Patch(':id/status') @RequireAccess({permissions:['suppliers.write']})
  status(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(statusSchema)) input:StatusInput) {return this.service.supplierStatus(id,input);}
}
