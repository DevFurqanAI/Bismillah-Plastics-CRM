import { Body,Controller,Get,Param,Post,Put,Query } from '@nestjs/common';
import { ApiBearerAuth,ApiCookieAuth,ApiOperation,ApiTags } from '@nestjs/swagger';
import { CurrentIdentity,RequireAccess,type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { paginationSchema,type Pagination } from '../common/pagination/pagination.js';
import { ApiCreatedRecord, ApiPage, ApiRecord, ApiStandardErrors, ApiZodBody, ApiZodQuery } from '../common/http/openapi.js';
import { idSchema } from '../masters/master.schemas.js';
import { ErpService } from '../erp/erp.service.js';
import { ledgerSchema, postingSchema, reversalSchema, type LedgerQuery, type PostingInput, type ReversalInput } from '../erp/erp.schemas.js';
import { SalesService } from './sales.service.js';
import { priceSchema,stockSchema,stockListSchema,type StockQuery,invoiceSchema,receiptSchema,salesListSchema,type PriceInput,type StockInput,type InvoiceInput,type ReceiptInput,type SalesQuery } from './sales.schemas.js';
@ApiTags('sales') @ApiCookieAuth('session') @ApiBearerAuth('bearer') @ApiStandardErrors() @Controller('sales')
export class SalesController {
 constructor(private readonly service:SalesService, private readonly erp: ErpService){}
 @Get('prices/:id') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'List customer-specific product prices'})
 @ApiPage('A page of customer-specific prices.')
 @ApiZodQuery(paginationSchema)
 prices(@Param('id',new SchemaPipe(idSchema)) id:string,@Query(new SchemaPipe(paginationSchema)) q:Pagination){return this.service.prices(id,q);}
 @Get('prices/:id/:productId') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'Get a single customer price for a product'})
 getPrice(@Param('id',new SchemaPipe(idSchema)) id:string,@Param('productId',new SchemaPipe(idSchema)) productId:string){return this.service.price(id,productId);}
 @Put('prices') @RequireAccess({permissions:['sales.write']})
 @ApiOperation({summary:'Set a customer-specific product price (optimistic concurrency)'})
 @ApiZodBody(priceSchema,'Pass `expectedRevision: 0` when no price exists yet.')
 @ApiRecord('The saved customer price.')
 price(@Body(new SchemaPipe(priceSchema)) input:PriceInput){return this.service.savePrice(input);}
 @Get('invoices') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'List sales invoices with filtering, sorting and pagination'})
 @ApiPage('A page of invoices. `reversal` is non-null when the invoice has been reversed.')
 @ApiZodQuery(salesListSchema)
 invoices(@Query(new SchemaPipe(salesListSchema)) q:SalesQuery){return this.service.invoices(q);}
 @Get('invoices/:id') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'Get a sales invoice with lines and receipts'})
 @ApiRecord('An invoice with its lines, receipts and reversal link.')
 invoice(@Param('id',new SchemaPipe(idSchema)) id:string){return this.service.invoice(id);}
 @Post('invoices') @RequireAccess({permissions:['sales.write']})
 @ApiOperation({summary:'Create a draft or immediately-issued sales invoice'})
 @ApiZodBody(invoiceSchema,'Set `draft: true` to stage without touching stock. Drafts cannot carry a payment.')
 @ApiCreatedRecord('The created invoice, or the original one when a `requestId` is replayed.')
 create(@Body(new SchemaPipe(invoiceSchema)) input:InvoiceInput,@CurrentIdentity() identity:Identity){return this.service.postInvoice(input,identity.data.id);}
 @Post('receipts') @RequireAccess({permissions:['sales.write']})
 @ApiOperation({summary:'Record a payment against an issued invoice'})
 @ApiZodBody(receiptSchema,'Capped at the invoice outstanding amount; the date cannot precede the invoice.')
 @ApiCreatedRecord('The recorded receipt.')
 receipt(@Body(new SchemaPipe(receiptSchema)) input:ReceiptInput,@CurrentIdentity() identity:Identity){return this.service.receipt(input,identity.data.id);}
 @Post('invoices/:id/issue') @RequireAccess({permissions:['sales.write']})
 @ApiOperation({summary:'Issue a draft invoice: deducts stock and optionally records payment'})
 @ApiZodBody(postingSchema,'Supply `accountId` only when `paid` is greater than zero.')
 @ApiCreatedRecord('The issued invoice.')
 issue(@Param('id',new SchemaPipe(idSchema)) id: string,@Body(new SchemaPipe(postingSchema)) input: PostingInput,@CurrentIdentity() user: Identity) {
   return this.service.issue(id,input,user.data.id);
 }
 @Post('invoices/:id/cancel') @RequireAccess({permissions:['sales.write']})
 @ApiOperation({summary:'Cancel a draft invoice, or reverse a posted invoice by creating a linked reversal'})
 @ApiZodBody(reversalSchema,'Reverse any receipts first. A reason in `notes` is required.')
 @ApiCreatedRecord('The cancelled draft, or the newly created reversal invoice.')
 cancel(@Param('id',new SchemaPipe(idSchema)) id: string,@Body(new SchemaPipe(reversalSchema)) input: ReversalInput,@CurrentIdentity() user: Identity) {
   return this.service.cancel(id,input,user.data.id);
 }
 @Get('receipts') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'List invoice receipts with filtering, sorting and pagination'})
 @ApiPage('A page of invoice receipts.')
 @ApiZodQuery(salesListSchema)
 receipts(@Query(new SchemaPipe(salesListSchema)) q: SalesQuery) { return this.service.receipts(q); }
 @Get('receipts/:id') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'Get an invoice receipt by id'})
 @ApiRecord('An invoice receipt.')
 getReceipt(@Param('id',new SchemaPipe(idSchema)) id: string) { return this.service.getReceipt(id); }
 @Post('receipts/:id/reverse') @RequireAccess({permissions:['sales.write']})
 @ApiOperation({summary:'Reverse a recorded invoice receipt'})
 @ApiZodBody(reversalSchema,'A reason in `notes` is required.')
 @ApiCreatedRecord('The reversed receipt.')
 reverseReceipt(@Param('id',new SchemaPipe(idSchema)) id: string,@Body(new SchemaPipe(reversalSchema)) input: ReversalInput,@CurrentIdentity() user: Identity) {
   return this.service.reverseReceipt(id,input,user.data.id);
 }
 @Get('ledger/:id') @RequireAccess({permissions:['sales.read']})
 @ApiOperation({summary:'Get a customer ledger with running balance'})
 @ApiPage('A page of customer ledger entries, plus `name`, `opening` and closing `balance`.')
 @ApiZodQuery(ledgerSchema)
 ledger(@Param('id',new SchemaPipe(idSchema)) id:string,@Query(new SchemaPipe(ledgerSchema)) q:LedgerQuery){return this.erp.ledger('customers',id,q);}
}
@ApiTags('finished-stock') @ApiCookieAuth('session') @ApiBearerAuth('bearer') @ApiStandardErrors() @Controller('finished-stock')
export class StockController {
 constructor(private readonly service:SalesService){}
 @Get() @RequireAccess({permissions:['stock.read']})
 @ApiOperation({summary:'List products with current finished-stock quantity'})
 @ApiPage('A page of products with their current stock quantity and low-stock threshold.')
 @ApiZodQuery(stockListSchema)
 list(@Query(new SchemaPipe(stockListSchema)) q:StockQuery){return this.service.stocks(q);}
 @Get(':id/movements') @RequireAccess({permissions:['stock.read']})
 @ApiOperation({summary:'List stock movements for a product'})
 @ApiPage('A page of stock movements, newest first.')
 @ApiZodQuery(paginationSchema)
 movements(@Param('id',new SchemaPipe(idSchema)) id:string,@Query(new SchemaPipe(paginationSchema)) q:Pagination){return this.service.movements(id,q);}
 @Post('opening') @RequireAccess({permissions:['stock.write']})
 @ApiOperation({summary:'Record one-time opening stock for a product'})
 @ApiZodBody(stockSchema,'Permitted once per product; a second attempt returns 409 OPENING_EXISTS.')
 @ApiCreatedRecord('The opening stock movement.')
 opening(@Body(new SchemaPipe(stockSchema)) input:StockInput,@CurrentIdentity() identity:Identity){return this.service.opening(input,identity.data.id);}
}
