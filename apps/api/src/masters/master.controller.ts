import { Body, Controller, Get, Param, Post, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentIdentity, RequireAccess, type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { ApiCreatedRecord, ApiPage, ApiRecord, ApiStandardErrors, ApiZodBody, ApiZodQuery } from '../common/http/openapi.js';
import * as contract from '../common/http/contract.js';
import { MasterService } from './master.service.js';
import { idSchema,listSchema,productListSchema,productCreateSchema,partyCreateSchema,productUpdateSchema,partyUpdateSchema,statusSchema,type ListQuery,type ProductListQuery,type ProductInput,type PartyInput,type ProductCreateInput,type PartyCreateInput,type StatusInput } from './master.schemas.js';

@ApiTags('products')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('products')
export class ProductController {
  constructor(private readonly service:MasterService) {}
  @Get() @RequireAccess({permissions:['products.read']})
  @ApiOperation({summary:'List products with search, filtering, sorting and pagination'})
  @ApiPage('A page of products.', contract.product)
  @ApiZodQuery(productListSchema)
  list(@Query(new SchemaPipe(productListSchema)) query:ProductListQuery) {return this.service.productList(query);}
  @Get(':id') @RequireAccess({permissions:['products.read']})
  @ApiOperation({summary:'Get a product by id'})
  @ApiRecord('A product.', contract.product)
  get(@Param('id',new SchemaPipe(idSchema)) id:string) {return this.service.productGet(id);}
  @Post() @RequireAccess({permissions:['products.write']})
  @ApiOperation({summary:'Create a product'})
  @ApiZodBody(productCreateSchema,'Only `name` is required. Prices are exact decimal strings. Send a `requestId` (UUID) and repeat it after an uncertain result: the first record is returned instead of a second being created.')
  @ApiCreatedRecord('The created product.', contract.productWrite)
  create(@Body(new SchemaPipe(productCreateSchema)) input:ProductCreateInput,@CurrentIdentity() user:Identity) {return this.service.productCreate(input,user.data.id);}
  @Patch(':id') @RequireAccess({permissions:['products.write']})
  @ApiOperation({summary:'Update a product (optimistic concurrency via revision)'})
  @ApiZodBody(productUpdateSchema,'Send the `revision` you last read; a stale value returns 409 STALE_RECORD.')
  @ApiRecord('The updated product with an incremented `revision`.', contract.productWrite)
  update(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(productUpdateSchema)) input:ProductInput&{revision:number},@CurrentIdentity() user:Identity) {return this.service.productUpdate(id,input,user.data.id);}
  @Patch(':id/status') @RequireAccess({permissions:['products.write']})
  @ApiOperation({summary:'Activate or deactivate a product'})
  @ApiZodBody(statusSchema)
  @ApiRecord('The product with its new status.', contract.productWrite)
  status(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(statusSchema)) input:StatusInput,@CurrentIdentity() user:Identity) {return this.service.productStatus(id,input,user.data.id);}
}

@ApiTags('customers')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('customers')
export class CustomerController {
  constructor(private readonly service:MasterService) {}
  @Get() @RequireAccess({permissions:['customers.read']})
  @ApiOperation({summary:'List customers with search, filtering, sorting and pagination'})
  @ApiPage('A page of customers.', contract.party)
  @ApiZodQuery(listSchema)
  list(@Query(new SchemaPipe(listSchema)) query:ListQuery) {return this.service.customerList(query);}
  @Get(':id') @RequireAccess({permissions:['customers.read']})
  @ApiOperation({summary:'Get a customer by id'})
  @ApiRecord('A customer.', contract.party)
  get(@Param('id',new SchemaPipe(idSchema)) id:string) {return this.service.customerGet(id);}
  @Post() @RequireAccess({permissions:['customers.write']})
  @ApiOperation({summary:'Create a customer'})
  @ApiZodBody(partyCreateSchema,'Only `name` is required. Record an opening balance from the ledger, not here. Send a `requestId` (UUID) and repeat it after an uncertain result: the first record is returned instead of a second being created.')
  @ApiCreatedRecord('The created customer.', contract.party)
  create(@Body(new SchemaPipe(partyCreateSchema)) input:PartyCreateInput,@CurrentIdentity() user:Identity) {return this.service.customerCreate(input,user.data.id);}
  @Patch(':id') @RequireAccess({permissions:['customers.write']})
  @ApiOperation({summary:'Update a customer (optimistic concurrency via revision)'})
  @ApiZodBody(partyUpdateSchema,'Send the `revision` you last read; a stale value returns 409 STALE_RECORD.')
  @ApiRecord('The updated customer with an incremented `revision`.', contract.party)
  update(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(partyUpdateSchema)) input:PartyInput&{revision:number},@CurrentIdentity() user:Identity) {return this.service.customerUpdate(id,input,user.data.id);}
  @Patch(':id/status') @RequireAccess({permissions:['customers.write']})
  @ApiOperation({summary:'Activate or deactivate a customer'})
  @ApiZodBody(statusSchema)
  @ApiRecord('The customer with its new status.', contract.party)
  status(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(statusSchema)) input:StatusInput,@CurrentIdentity() user:Identity) {return this.service.customerStatus(id,input,user.data.id);}
}

@ApiTags('suppliers')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('suppliers')
export class SupplierController {
  constructor(private readonly service:MasterService) {}
  @Get() @RequireAccess({permissions:['suppliers.read']})
  @ApiOperation({summary:'List suppliers with search, filtering, sorting and pagination'})
  @ApiPage('A page of suppliers.', contract.party)
  @ApiZodQuery(listSchema)
  list(@Query(new SchemaPipe(listSchema)) query:ListQuery) {return this.service.supplierList(query);}
  @Get(':id') @RequireAccess({permissions:['suppliers.read']})
  @ApiOperation({summary:'Get a supplier by id'})
  @ApiRecord('A supplier.', contract.party)
  get(@Param('id',new SchemaPipe(idSchema)) id:string) {return this.service.supplierGet(id);}
  @Post() @RequireAccess({permissions:['suppliers.write']})
  @ApiOperation({summary:'Create a supplier'})
  @ApiZodBody(partyCreateSchema,'Only `name` is required. Record an opening balance from the ledger, not here. Send a `requestId` (UUID) and repeat it after an uncertain result: the first record is returned instead of a second being created.')
  @ApiCreatedRecord('The created supplier.', contract.party)
  create(@Body(new SchemaPipe(partyCreateSchema)) input:PartyCreateInput,@CurrentIdentity() user:Identity) {return this.service.supplierCreate(input,user.data.id);}
  @Patch(':id') @RequireAccess({permissions:['suppliers.write']})
  @ApiOperation({summary:'Update a supplier (optimistic concurrency via revision)'})
  @ApiZodBody(partyUpdateSchema,'Send the `revision` you last read; a stale value returns 409 STALE_RECORD.')
  @ApiRecord('The updated supplier with an incremented `revision`.', contract.party)
  update(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(partyUpdateSchema)) input:PartyInput&{revision:number},@CurrentIdentity() user:Identity) {return this.service.supplierUpdate(id,input,user.data.id);}
  @Patch(':id/status') @RequireAccess({permissions:['suppliers.write']})
  @ApiOperation({summary:'Activate or deactivate a supplier'})
  @ApiZodBody(statusSchema)
  @ApiRecord('The supplier with its new status.', contract.party)
  status(@Param('id',new SchemaPipe(idSchema)) id:string,@Body(new SchemaPipe(statusSchema)) input:StatusInput,@CurrentIdentity() user:Identity) {return this.service.supplierStatus(id,input,user.data.id);}
}
