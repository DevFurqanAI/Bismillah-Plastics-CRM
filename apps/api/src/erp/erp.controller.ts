import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentIdentity, RequireAccess, type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { ApiCreatedRecord, ApiPage, ApiRecord, ApiStandardErrors, ApiZodBody, ApiZodQuery } from '../common/http/openapi.js';
import * as contract from '../common/http/contract.js';
import { ErpService } from './erp.service.js';
import { ReturnsService } from './returns.service.js';
import { allocationSchema, openItemsSchema, purchaseReturnQuoteSchema, purchaseReturnSchema, releaseSchema,
  costCorrectionSchema, type CostCorrectionInput, type AllocationInput, type OpenItemsQuery, type PurchaseReturnInput, type ReleaseInput, type PurchaseReturnQuoteInput } from './erp.schemas.js';
import { id, ledgerSchema, listingSchema, postingSchema, reversalSchema, discardSchema, transactionSchema,
  type LedgerQuery, type Listing, type PostingInput, type ReversalInput, type TransactionInput } from './erp.schemas.js';

@ApiTags('Operations and finance')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('erp')
export class ErpController {
  constructor(private readonly service: ErpService, private readonly returns: ReturnsService) {}

  @Get('transactions') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'List business transactions (purchases, payments, production, adjustments, expenses, transfers, …) with filtering, sorting and pagination'})
  @ApiPage('A page of business transactions. Purchase bills also carry computed `outstanding` and `status`.', contract.transaction)
  @ApiZodQuery(listingSchema)
  list(@Query(new SchemaPipe(listingSchema)) q: Listing) { return this.service.list(q); }

  @Get('transactions/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Get a business transaction by id, including lines, payments and reversal link'})
  @ApiRecord('A business transaction with lines, posted payments and its reversal link, if any.', contract.transaction)
  get(@Param('id', new SchemaPipe(id)) key: string) { return this.service.get(key); }

  @Get('requests/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Look up one of your own submissions by its requestId after an uncertain result'})
  @ApiRecord('Whether the submission was committed, and the record it produced. `committed: false` is not final; resubmit the identical body and requestId to settle it, or discard it.', contract.requestResult)
  request(@Param('id', new SchemaPipe(id)) key: string, @CurrentIdentity() user: Identity) { return this.service.request(key, user.data.id); }

  @Post('requests/discard') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Give up one of your own submissions so that it can never be recorded'})
  @ApiZodBody(discardSchema, 'The `requestId` the submission was sent with.')
  @ApiRecord('`committed: false` is final: nothing was recorded, and the original is refused with 409 `REQUEST_DISCARDED` if it still arrives. `committed: true` means it had been recorded, and nothing changed. Safe to repeat.', contract.requestResult)
  @HttpCode(200)
  discardRequest(@Body(new SchemaPipe(discardSchema)) input: {requestId: string}, @CurrentIdentity() user: Identity) { return this.service.discardRequest(input.requestId, user.data.id); }

  @Post('transactions') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Create a business transaction (purchase, payment, production, recycling, stock correction, expense, contribution, withdrawal or transfer)'})
  @ApiZodBody(transactionSchema, 'Discriminated on `kind`. A purchase lists materials, which enter material stock, and services or supplies, which enter no stock and count as an expense of their category. Requires a client-generated `requestId` (UUID v4) for safe replay.')
  @ApiCreatedRecord('The created transaction, or the original one when a `requestId` is replayed.', contract.transaction)
  create(@Body(new SchemaPipe(transactionSchema)) input: TransactionInput, @CurrentIdentity() user: Identity) {
    return this.service.create(input, user.data.id);
  }

  @Post('transactions/:id/receive') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Receive a draft purchase bill: puts its materials into stock and optionally records immediate payment'})
  @ApiZodBody(postingSchema, 'Supply `accountId` only when `paid` is greater than zero.')
  @ApiCreatedRecord('The received purchase bill.', contract.transaction)
  receive(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(postingSchema)) input: PostingInput, @CurrentIdentity() user: Identity) {
    return this.service.receive(key, input, user.data.id);
  }

  @Post('transactions/:id/reverse') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Cancel a draft, or reverse a posted transaction by creating a linked reversal'})
  @ApiZodBody(reversalSchema, 'A reason in `notes` is required. The reversal date cannot precede the original.')
  @ApiCreatedRecord('The cancelled draft, or the newly created reversal transaction.', contract.transaction)
  reverse(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(reversalSchema)) input: ReversalInput, @CurrentIdentity() user: Identity) {
    return this.service.reverse(key, input, user.data.id);
  }

  @Post('transactions/:id/return-quote') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Price a partial purchase return without recording anything'})
  @ApiZodBody(purchaseReturnQuoteSchema, 'Lines of the bill and the quantities to send back.')
  @ApiRecord('What the return is worth and how it would settle.', contract.purchaseReturnQuote)
  @HttpCode(200)
  quoteReturn(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(purchaseReturnQuoteSchema)) input: PurchaseReturnQuoteInput) {
    return this.returns.quotePurchase(key, input);
  }

  @Post('transactions/:id/returns') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Return part of a received purchase bill to the supplier'})
  @ApiZodBody(purchaseReturnSchema, 'The value first reduces what the bill has outstanding. `refund` may take up to the rest into `accountId`; what remains is kept as an advance.')
  @ApiCreatedRecord('The return, a transaction of kind `PURCHASE_RETURN`.', contract.transaction)
  returnPurchase(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(purchaseReturnSchema)) input: PurchaseReturnInput, @CurrentIdentity() user: Identity) {
    return this.returns.purchase(key, input, user.data.id);
  }

  @Post('transactions/:id/cost-corrections') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Supply the unit cost of damaged stock that was recorded without one'})
  @ApiZodBody(costCorrectionSchema, 'A reason in `notes` is required. Nothing already recorded changes; reports for the date of the damage then include the loss.')
  @ApiCreatedRecord('The damage, with every correction made to its cost.', contract.transaction)
  correctCost(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(costCorrectionSchema)) input: CostCorrectionInput, @CurrentIdentity() user: Identity) {
    return this.service.correctCost(key, input, user.data.id);
  }

  @Post('allocations') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Allocate a payment or credit to one or more open documents of the same party'})
  @ApiZodBody(allocationSchema, 'Moves no money. All items succeed or none do. Give `invoiceId` for a sales invoice, `documentId` for a purchase bill or opening balance.')
  @ApiCreatedRecord('The payment or credit, with its allocations and what is left.', contract.transaction)
  allocate(@Body(new SchemaPipe(allocationSchema)) input: AllocationInput, @CurrentIdentity() user: Identity) { return this.service.allocate(input, user.data.id); }

  @Post('allocations/:id/release') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Remove an allocation, making the document owed and the money available again'})
  @ApiZodBody(releaseSchema, 'A reason in `notes` is required. The allocation stays in the history.')
  @ApiCreatedRecord('The payment or credit, with its allocations and what is left.', contract.transaction)
  release(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(releaseSchema)) input: ReleaseInput, @CurrentIdentity() user: Identity) {
    return this.service.release(key, input, user.data.id);
  }

  @Get('open-items/:scope/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'List a customer’s or supplier’s open documents, or their unallocated payments and credits'})
  @ApiPage('A page of open items, oldest first, with the totals that make up the party’s balance.', contract.openItem, contract.openItemExtras)
  @ApiZodQuery(openItemsSchema)
  openItems(@Param('scope', new SchemaPipe(z.enum(['customers','suppliers']))) scope: 'customers'|'suppliers',
    @Param('id', new SchemaPipe(id)) key: string, @Query(new SchemaPipe(openItemsSchema)) q: OpenItemsQuery) {
    return this.service.openItems(scope, key, q);
  }

  @Get('ledgers/:scope/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Get a customer, supplier or account ledger with running balance'})
  @ApiPage('A page of ledger entries, plus `name`, `opening` and closing `balance` as exact decimal strings.', contract.ledgerEntry, contract.ledgerExtras)
  @ApiZodQuery(ledgerSchema)
  ledger(@Param('scope', new SchemaPipe(z.enum(['customers','suppliers','accounts']))) scope: 'customers'|'suppliers'|'accounts',
    @Param('id', new SchemaPipe(id)) key: string, @Query(new SchemaPipe(ledgerSchema)) q: LedgerQuery) {
    return this.service.ledger(scope, key, q);
  }
}
