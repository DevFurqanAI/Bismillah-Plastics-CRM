# API v1 changelog

`openapi-v1.json` is the contract. A test fails if it differs from the code, and another checks real replies against it.

## 1.2.0, materials and manufacturing

**Changed.** `PURCHASE` lines are `materialId`, `quantity` (decimal text) and `rate`, or for a service `categoryId`, `description` and `amount`. A `productId` there answers
409 `LEGACY_PURCHASE`. `PRODUCTION` needs `materials` of `materialId`, `quantity` and `basis` (`ESTIMATED` or `MEASURED`).

- **New operations**: `/materials`, `/materials/{id}`, `/{id}/status`, `/{id}/movements`, `/materials/opening`, `/materials/report`.
- **New kinds**: `RECYCLING`, `MATERIAL_ADJUSTMENT`, `MATERIAL_DAMAGE`, `MATERIAL_COUNT`.
- **New reply fields**: `supplies` on transactions; `variant` (`PURE`, `RECYCLED` or null) on products, and with `size` on stock and prices; `billedExpenses` and `lowMaterials` on the summary.
- **New parameters**: `variant` (`PURE`, `RECYCLED`, `NONE`) on `/products`, `/finished-stock` and the product groupings of `/erp/reports/breakdown`; `materialId` on `/erp/transactions`.
- **New refusals** (409): `VARIANT_REQUIRED`, `VARIANT_MISMATCH`, `VARIANT_FIXED`, `MIXED_DANA`, `ONE_DANA`, `ONE_COLOUR`, `DANA_REQUIRED`, `MATERIAL_CLASS`, `MATERIALS_REQUIRED`, `MATERIAL_IN_USE`.
- **Header**: `X-BP-Features: settlement,materials`. Without `materials`, business operations answer 426 once a material exists.
- Names on documents and reports end in "(Pure)" or "(Recycled)" unless the product's name already says so.

## 1.2.0, charts

- `GET /erp/reports/summary` also returns `series`: the figures of `financial` by day, or by month for periods over 46 days. Only an addition. Deploy the API before the web app, which needs it;
  the phone app leaves the charts out when it is missing.

## 1.2.0, review of 28 December

- `POST /erp/registers/employees` and `/expense-categories` accept an optional `requestId`, as customers do. An API without this change answers 400 to it.
- `GET /erp/audit` returns more actions: `PRODUCT_`, `CUSTOMER_` and `SUPPLIER_` with `CREATE`, `UPDATE`, `ACTIVATE`, `DEACTIVATE`; `CUSTOMER_PRICE_SET`; `ACCOUNT_CREATE`;
  `SIGN_IN_WEB`, `SIGN_IN_PHONE`, `SIGN_OUT`, `SESSION_REVOKE`, `AUTHENTICATOR_ENROL`, `RECOVERY_CODES_CREATE`, `RECOVERY_CODE_USE`, `USER_RECOVERED_OFFLINE`.

## 1.2.0, maintenance update

Only additions. No migration. Deploy the API before the web app and the phones.

- `POST /erp/requests/discard` with `requestId` gives up a submission for good. `committed: false` is final here: if the original still arrives it is refused with
  409 `REQUEST_DISCARDED`. `committed: true` means it had been recorded. Clients must use this, not the lookup, before letting someone enter it again.
- `POST /customers`, `/suppliers` and `/products` accept an optional `requestId`. The same body under the same key returns the first record. Without
  a key they work as before.

## 1.2.0

No operation, field or parameter was removed.

**New operations**: `GET /health/ready`; `GET /auth/sessions`; `DELETE /auth/sessions` (all); `DELETE /auth/sessions/{id}`;
`GET /erp/requests/{id}` (what became of a submission; `committed: false` is not final while it may still be queued).

| Allocation and returns | Use |
| --- | --- |
| `POST /erp/allocations` | `sourceId` and `items` of `invoiceId` or `documentId` with `amount` |
| `POST /erp/allocations/{id}/release` | Remove one, with a reason |
| `GET /erp/open-items/customers/{id}`, `.../suppliers/{id}` | `side=documents` or `credits`, with `owed`, `unallocated` and `balance` |
| `POST /sales/invoices/{id}/return-quote`, `/returns` | Price, then post, a sales return. `damagedQuantity` per line, optional `refund` and `accountId` |
| `POST /erp/transactions/{id}/return-quote`, `/returns` | The same for a purchase bill |
| `POST /erp/transactions/{id}/cost-corrections` | Supply the unit cost of damage that was posted without one, with a reason. Listed in the line's `costCorrections`; `unitCost` stays null |

**New kinds**: `SALE_RETURN` and `PURCHASE_RETURN` (only through the operations above); through `POST /erp/transactions`:
`CUSTOMER_REFUND`, `SUPPLIER_REFUND`, `CUSTOMER_OPENING_CREDIT`, `SUPPLIER_OPENING_ADVANCE`, `ACCOUNT_OPENING_CORRECTION`.
Clients should show a kind they do not know by its name, not guess.

**New request header.** `X-BP-Features: settlement` says that a client shows `credited`, the new kinds and inventory loss correctly. Without it,
business operations answer **426 `APP_UPDATE_REQUIRED`** once such records exist. Until then nothing changes for older clients. Sign-in,
account and user administration are never refused.

**New optional parameters**

| Operation | Parameters |
| --- | --- |
| `GET /sales/invoices` | `search`, `status` |
| `GET /sales/receipts` | `search`, `status`, `invoiceId` |
| `GET /sales/prices/{id}` | `search` |
| `GET /finished-stock/{id}/movements` | `from`, `to` |
| `GET /erp/transactions` | `status` |

**New reply fields**: `effectiveStatus`, `outstanding`, `acceptsPayment` and `reversible` on invoices and bills; `net` on product sales;
`asOf`, `costBasis`, `valuationBasis`, `invoiceOutstanding` and `billOutstanding` on the summary; `mustChangePassword` on the account.
Use these instead of working state out from `state`.

For allocation and returns: `credited`, `settled`, `returns`, `allocations`, `returnStatus`, `acceptsReturn` and line `returned` on invoices;
`available`, `allocations`, `settlements`, `refunds`, `returns`, `returnStatus`, `acceptsReturn`, `invoice`, `source` on transactions, and
`unitCost`, `damagedQuantity`, `discount`, `charges`, `returned` on their lines; `issuedAs` on both and on receipts (null when never recorded);
`inventoryLoss`, `inventoryLossKnown`, `uncostedLosses`, `customerOpening`, `supplierOpening`, `customerUnallocated`, `supplierUnallocated` on the summary.

**Behaviour that is stricter or different**

| Change | Who notices |
| --- | --- |
| Cookie and bearer token together: 400 `AMBIGUOUS_CREDENTIALS` | Nobody using either client |
| `X-BP-Client: native` no longer excuses a cookie from CSRF checks | Same |
| Phone sessions end 90 days after sign-in | Phones: sign in again |
| Password set by an administrator: 403 `PASSWORD_CHANGE_REQUIRED` until changed | The old phone app has no screen for this. Change it on the web, or update the app |
| Payment or reversal on a reversed document: 409 `INVALID_STATE` | Attempts that used to corrupt balances |
| Access lost while queued: 403 `ACCESS_CHANGED` | Rare |
| Outstanding is total - received - **credited**. Paying more is refused as before with `OVERPAYMENT` | Older clients work it out from `received`, so they are stopped with 426 first |
| Statement `reference` of customers and suppliers is the voucher number, such as `REC-16`, not `CUSTOMER_PAYMENT-16` | Anyone who read the old text |
| Status 500 `INTERNAL_ERROR` is now documented. Send the same `requestId` again | Nobody; it could always happen |
| Net profit is after inventory loss, and null when a loss has no cost | Anyone comparing with earlier figures |
| `sales` and `returns` include partial returns | Same |
| Reversal refused with `ALLOCATIONS_EXIST`, `RETURNS_EXIST` or `REFUNDS_EXIST` until those are undone | Only where the new features were used |
| Balances and stock in the summary are as of `to`, not today | Anyone viewing a past period |

## When v1 can be frozen

The business decisions are settled and their operations are in. Freeze it when the staging rehearsal passes. After that, only add:
optional parameters, fields, operations.
