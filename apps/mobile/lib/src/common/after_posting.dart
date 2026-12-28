import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../dashboard/dashboard_repository.dart';
import '../masters/master_repository.dart';
import '../materials/material_repository.dart';
import '../registers/register_repository.dart';
import '../reports/profit_loss_screen.dart';
import '../reports/reports_screen.dart';
import '../sales/sales_repository.dart';
import '../transactions/settlement.dart';
import '../transactions/transaction_repository.dart';

/// Marks every figure a posting can move as out of date.
///
/// One sale touches the invoice, stock, the customer's ledger, an account and
/// every report. Listing them once, here, is what stops a screen from quietly
/// showing yesterday's balance. Only what is on screen reloads now; the rest
/// reloads when it is next opened.
void refreshAfterPosting(WidgetRef ref) {
  ref.invalidate(invoiceListProvider);
  ref.invalidate(invoiceProvider);
  ref.invalidate(receiptListProvider);
  ref.invalidate(receiptProvider);
  ref.invalidate(txListProvider);
  ref.invalidate(transactionProvider);
  ref.invalidate(stockListProvider);
  ref.invalidate(movementsProvider);
  ref.invalidate(materialListProvider);
  ref.invalidate(materialProvider);
  ref.invalidate(materialMovementsProvider);
  ref.invalidate(materialReportProvider);
  ref.invalidate(ledgerProvider);
  ref.invalidate(openItemsProvider);
  ref.invalidate(registerListProvider);
  ref.invalidate(masterListProvider);
  ref.invalidate(dashboardSummaryProvider);
  ref.invalidate(profitLossProvider);
  ref.invalidate(breakdownProvider);
}
