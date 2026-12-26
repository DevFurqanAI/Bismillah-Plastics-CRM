import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentIdentity, RequireAccess, type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { ApiCreatedRecord, ApiPage, ApiRecord, ApiStandardErrors, ApiZodBody, ApiZodQuery } from '../common/http/openapi.js';
import { ErpService } from './erp.service.js';
import { id, ledgerSchema, listingSchema, postingSchema, reversalSchema, transactionSchema,
  type LedgerQuery, type Listing, type PostingInput, type ReversalInput, type TransactionInput } from './erp.schemas.js';

@ApiTags('Operations and finance')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('erp')
export class ErpController {
  constructor(private readonly service: ErpService) {}

  @Get('transactions') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'List business transactions (purchases, payments, production, adjustments, expenses, transfers, …) with filtering, sorting and pagination'})
  @ApiPage('A page of business transactions. Purchase bills also carry computed `outstanding` and `status`.')
  @ApiZodQuery(listingSchema)
  list(@Query(new SchemaPipe(listingSchema)) q: Listing) { return this.service.list(q); }

  @Get('transactions/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Get a business transaction by id, including lines, payments and reversal link'})
  @ApiRecord('A business transaction with lines, posted payments and its reversal link, if any.')
  get(@Param('id', new SchemaPipe(id)) key: string) { return this.service.get(key); }

  @Post('transactions') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Create a business transaction (purchase, payment, production, adjustment, damage, expense, contribution, withdrawal or transfer)'})
  @ApiZodBody(transactionSchema, 'Discriminated on `kind`. Requires a client-generated `requestId` (UUID v4) for safe replay.')
  @ApiCreatedRecord('The created transaction, or the original one when a `requestId` is replayed.')
  create(@Body(new SchemaPipe(transactionSchema)) input: TransactionInput, @CurrentIdentity() user: Identity) {
    return this.service.create(input, user.data.id);
  }

  @Post('transactions/:id/receive') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Receive a draft purchase bill: increases stock and optionally records immediate payment'})
  @ApiZodBody(postingSchema, 'Supply `accountId` only when `paid` is greater than zero.')
  @ApiCreatedRecord('The received purchase bill.')
  receive(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(postingSchema)) input: PostingInput, @CurrentIdentity() user: Identity) {
    return this.service.receive(key, input, user.data.id);
  }

  @Post('transactions/:id/reverse') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Cancel a draft, or reverse a posted transaction by creating a linked reversal'})
  @ApiZodBody(reversalSchema, 'A reason in `notes` is required. The reversal date cannot precede the original.')
  @ApiCreatedRecord('The cancelled draft, or the newly created reversal transaction.')
  reverse(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(reversalSchema)) input: ReversalInput, @CurrentIdentity() user: Identity) {
    return this.service.reverse(key, input, user.data.id);
  }

  @Get('ledgers/:scope/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Get a customer, supplier or account ledger with running balance'})
  @ApiPage('A page of ledger entries, plus `name`, `opening` and closing `balance` as exact decimal strings.')
  @ApiZodQuery(ledgerSchema)
  ledger(@Param('scope', new SchemaPipe(z.enum(['customers','suppliers','accounts']))) scope: 'customers'|'suppliers'|'accounts',
    @Param('id', new SchemaPipe(id)) key: string, @Query(new SchemaPipe(ledgerSchema)) q: LedgerQuery) {
    return this.service.ledger(scope, key, q);
  }
}
