import 'package:decimal/decimal.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/api_exception.dart';
import 'package:mobile/src/transactions/transaction_models.dart';

/// Shaped after a real GET /erp/transactions/:id response for a purchase bill.
Map<String, dynamic> bill({
  String state = 'POSTED',
  String? status = 'PARTIALLY_PAID',
  String? outstanding = '40.00',
  Map<String, dynamic>? reversal,
  String? reversesId,
  List<Map<String, dynamic>> payments = const [],
}) => {
  'id': 'a1',
  'number': 7,
  'kind': 'PURCHASE',
  'state': state,
  'date': '2026-12-26T00:00:00.000Z',
  'partyName': 'Karachi Polymers',
  'subtotal': '52.10',
  'discount': '2.10',
  'charges': '1.00',
  'amount': '51',
  'reference': 'INV-8821',
  'notes': '',
  'lines': [
    {
      'productId': 'p1',
      'productName': '20 litre bottle',
      'quantity': 10,
      'rate': '5.21',
      'total': '52.10',
    },
  ],
  'payments': payments,
  'reversesId': reversesId,
  'reversal': reversal,
  'supplierId': 's1',
  'outstanding': outstanding,
  'status': status,
};

void main() {
  group('TxKind', () {
    test('maps every wire value and keeps field requirements straight', () {
      expect(TxKind.fromWire('PURCHASE'), TxKind.purchase);
      expect(TxKind.fromWire('TRANSFER'), TxKind.transfer);

      // A purchase carries lines and a draft lifecycle, not a single amount.
      expect(TxKind.purchase.isBill, isTrue);
      expect(TxKind.purchase.needsAccount, isFalse);

      // Inventory kinds move stock, so they take no payment account.
      for (final kind in [
        TxKind.production,
        TxKind.adjustment,
        TxKind.damage,
      ]) {
        expect(kind.isInventory, isTrue, reason: kind.name);
        expect(kind.needsAccount, isFalse, reason: kind.name);
      }

      // Opening balances sit against the party, not an account.
      expect(TxKind.customerOpening.isOpening, isTrue);
      expect(TxKind.customerOpening.needsAccount, isFalse);
      expect(TxKind.customerOpening.needsCustomer, isTrue);

      // These three require a reason server-side.
      for (final kind in [TxKind.adjustment, TxKind.damage, TxKind.expense]) {
        expect(kind.requiresNotes, isTrue, reason: kind.name);
      }
      expect(TxKind.transfer.requiresNotes, isFalse);
    });

    test('an unknown kind degrades instead of throwing', () {
      // A kind added server-side must not crash an older build.
      expect(TxKind.fromWire('SOMETHING_NEW'), isA<TxKind>());
    });
  });

  group('Transaction status', () {
    test('reports payment progress for a posted bill', () {
      expect(Transaction.fromJson(bill()).statusLabel, 'Partially paid');
      expect(
        Transaction.fromJson(bill(status: 'PAID', outstanding: '0'))
            .statusLabel,
        'Paid',
      );
      // Posted, with nothing paid yet. The web calls it the same.
      expect(
        Transaction.fromJson(bill(status: 'UNPAID', outstanding: '51'))
            .statusLabel,
        'Unpaid',
      );
    });

    test('money moved between accounts is named by those accounts', () {
      Transaction money(String kind, {String? out, String? into}) =>
          Transaction.fromJson({
            ...bill(),
            'kind': kind,
            'partyName': '',
            'lines': <Object>[],
            'outgoing': out == null ? null : {'name': out},
            'incoming': into == null ? null : {'name': into},
          });
      expect(money('TRANSFER', out: 'Till', into: 'Bank').title, 'Till → Bank');
      expect(money('CONTRIBUTION', into: 'Bank').title, 'Bank');
      expect(money('WITHDRAWAL', out: 'Till').title, 'Till');
      expect(money('CONTRIBUTION').title, 'Owner contribution');
      expect(Transaction.fromJson(bill()).title, bill()['partyName']);
    });

    test('distinguishes a reversal from a reversed original', () {
      final reversed = Transaction.fromJson(
        bill(reversal: {'id': 'b2', 'number': 9}),
      );
      expect(reversed.isReversed, isTrue);
      expect(reversed.isReversal, isFalse);
      expect(reversed.statusLabel, 'Reversed');
      // Already reversed, so it must not offer another reversal.
      expect(reversed.isReversible, isFalse);

      final reversal = Transaction.fromJson(bill(reversesId: 'a1'));
      expect(reversal.isReversal, isTrue);
      expect(reversal.statusLabel, 'Reversal');
      expect(reversal.isReversible, isFalse);
    });

    test('a draft is reversible and a cancelled record is not', () {
      expect(Transaction.fromJson(bill(state: 'DRAFT')).isReversible, isTrue);
      expect(Transaction.fromJson(bill(state: 'DRAFT')).statusLabel, 'Draft');
      expect(
        Transaction.fromJson(bill(state: 'CANCELLED')).isReversible,
        isFalse,
      );
    });

    test('non-bill kinds read as simply posted', () {
      final expense = Transaction.fromJson({
        ...bill(),
        'kind': 'EXPENSE',
        'status': null,
        'outstanding': null,
      });
      expect(expense.statusLabel, 'Posted');
      expect(expense.outstanding, isNull);
    });
  });

  group('Transaction parsing', () {
    test('reads amounts, lines, payments and the document reference', () {
      final tx = Transaction.fromJson(
        bill(
          payments: [
            {
              'id': 'p1',
              'number': 3,
              'amount': '11.00',
              'date': '2026-12-26',
              'reversesId': null,
            },
            {
              'id': 'p2',
              'number': 4,
              'amount': '11.00',
              'date': '2026-12-26',
              'reversesId': 'p1',
            },
          ],
        ),
      );

      expect(tx.reference_, 'BILL-7');
      expect(tx.amount, Decimal.parse('51'));
      expect(tx.outstanding, Decimal.parse('40.00'));
      expect(tx.date, '2026-12-26');
      expect(tx.lines.single.productName, '20 litre bottle');

      // The second entry reverses the first and must be shown as a deduction.
      expect(tx.payments.first.isReversal, isFalse);
      expect(tx.payments.last.isReversal, isTrue);
    });

    test('refuses a payload with no amount rather than showing zero', () {
      // This used to expect Decimal.zero, which is finding FIN-10: a record the
      // app could not read appeared as a real transaction worth nothing.
      expect(
        () => Transaction.fromJson(const {'id': 'x', 'kind': 'EXPENSE'}),
        throwsA(isA<ApiException>()),
      );
    });
  });
}
