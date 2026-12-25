import { Body,Controller,Get,Param,Post,Put,Query } from '@nestjs/common';
import { ApiCookieAuth,ApiTags } from '@nestjs/swagger';
import { CurrentIdentity,RequireAccess,type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { paginationSchema,type Pagination } from '../common/pagination/pagination.js';
import { idSchema } from '../masters/master.schemas.js';
import { SalesService } from './sales.service.js';
import { priceSchema,stockSchema,invoiceSchema,receiptSchema,salesListSchema,type PriceInput,type StockInput,type InvoiceInput,type ReceiptInput,type SalesQuery } from './sales.schemas.js';
@ApiTags('sales') @ApiCookieAuth('session') @Controller('sales')
export class SalesController {
 constructor(private readonly service:SalesService){}
 @Get('prices/:id') @RequireAccess({permissions:['sales.read']})
 prices(@Param('id',new SchemaPipe(idSchema)) id:string,@Query(new SchemaPipe(paginationSchema)) q:Pagination){return this.service.prices(id,q);}
 @Get('prices/:id/:productId') @RequireAccess({permissions:['sales.read']})
 getPrice(@Param('id',new SchemaPipe(idSchema)) id:string,@Param('productId',new SchemaPipe(idSchema)) productId:string){return this.service.price(id,productId);}
 @Put('prices') @RequireAccess({permissions:['sales.write']})
 price(@Body(new SchemaPipe(priceSchema)) input:PriceInput){return this.service.savePrice(input);}
 @Get('invoices') @RequireAccess({permissions:['sales.read']})
 invoices(@Query(new SchemaPipe(salesListSchema)) q:SalesQuery){return this.service.invoices(q);}
 @Get('invoices/:id') @RequireAccess({permissions:['sales.read']})
 invoice(@Param('id',new SchemaPipe(idSchema)) id:string){return this.service.invoice(id);}
 @Post('invoices') @RequireAccess({permissions:['sales.write']})
 create(@Body(new SchemaPipe(invoiceSchema)) input:InvoiceInput,@CurrentIdentity() identity:Identity){return this.service.postInvoice(input,identity.data.id);}
 @Post('receipts') @RequireAccess({permissions:['sales.write']})
 receipt(@Body(new SchemaPipe(receiptSchema)) input:ReceiptInput,@CurrentIdentity() identity:Identity){return this.service.receipt(input,identity.data.id);}
 @Get('ledger/:id') @RequireAccess({permissions:['sales.read']})
 ledger(@Param('id',new SchemaPipe(idSchema)) id:string,@Query(new SchemaPipe(paginationSchema)) q:Pagination){return this.service.ledger(id,q);}
}
@ApiTags('finished-stock') @ApiCookieAuth('session') @Controller('finished-stock')
export class StockController {
 constructor(private readonly service:SalesService){}
 @Get() @RequireAccess({permissions:['stock.read']})
 list(@Query(new SchemaPipe(paginationSchema)) q:Pagination){return this.service.stocks(q);}
 @Get(':id/movements') @RequireAccess({permissions:['stock.read']})
 movements(@Param('id',new SchemaPipe(idSchema)) id:string,@Query(new SchemaPipe(paginationSchema)) q:Pagination){return this.service.movements(id,q);}
 @Post('opening') @RequireAccess({permissions:['stock.write']})
 opening(@Body(new SchemaPipe(stockSchema)) input:StockInput,@CurrentIdentity() identity:Identity){return this.service.opening(input,identity.data.id);}
}
