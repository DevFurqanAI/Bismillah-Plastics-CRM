import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/masters/master_models.dart';
import 'package:mobile/src/materials/material_models.dart';
import 'package:mobile/src/common/business_date.dart';
import 'package:mobile/src/common/paged_query.dart';
import 'package:mobile/src/common/widgets/list_filters.dart';
import 'package:mobile/src/sales/sales_repository.dart';
import 'package:mobile/src/transactions/transaction_models.dart';
import 'package:mobile/src/transactions/transaction_repository.dart';

/// The server's query schemas are strict objects: an unsupported parameter is
/// rejected with 400 VALIDATION_ERROR rather than ignored. These tests read the
/// published contract and prove every allowlist the app sends is accepted, so a
/// backend change or a careless edit fails here instead of on a user's phone.
void main() {
  late Map<String, dynamic> spec;

  setUpAll(() {
    // openapi-v1.json lives at the repository root, two levels above apps/mobile.
    final file = File('../../openapi-v1.json');
    expect(
      file.existsSync(),
      isTrue,
      reason: 'openapi-v1.json not found. Run "npm run openapi:export".',
    );
    spec = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
  });

  /// Query parameter names the spec documents for a GET endpoint.
  Set<String> documented(String path) {
    final paths = spec['paths'] as Map<String, dynamic>;
    final entry = paths[path] as Map<String, dynamic>?;
    expect(entry, isNotNull, reason: 'No such path in the contract: $path');
    final get = entry!['get'] as Map<String, dynamic>?;
    expect(get, isNotNull, reason: 'No GET operation documented for $path');
    final parameters = (get!['parameters'] as List?) ?? const [];
    return parameters
        .whereType<Map>()
        .where((p) => p['in'] == 'query')
        .map((p) => '${p['name']}')
        .toSet();
  }

  /// Everything the app would send for this allowlist, worst case: a search
  /// term present and page 2 requested.
  Set<String> sent(Set<String> allow) =>
      const ListQuery(search: 'anything')
          .toParams(2, allow: allow)
          .keys
          .toSet();

  const cases = <String, (String, Set<String>)>{
    'masters': ('/api/v1/products', ListQuery.everything),
    'registers': ('/api/v1/erp/registers/{register}', ListQuery.registers),
    'transactions': ('/api/v1/erp/transactions', ListQuery.transactions),
    'invoices': ('/api/v1/sales/invoices', ListQuery.sales),
    'receipts': ('/api/v1/sales/receipts', ListQuery.sales),
    'stock': ('/api/v1/finished-stock', ListQuery.stock),
  };

  cases.forEach((label, value) {
    final (path, allow) = value;
    test('$label sends only parameters the contract accepts', () {
      final allowed = documented(path);
      final extra = sent(allow).difference(allowed);
      expect(
        extra,
        isEmpty,
        reason:
            'The app would send $extra to $path, which the server rejects '
            'with 400 VALIDATION_ERROR. Allowed: $allowed',
      );
    });
  });

  test(
    'registers reject sort and direction, which once broke those screens',
    () {
      // Regression guard: Accounts, Employees and Expense categories all failed
      // to load because `direction` was still being sent here.
      final allowed = documented('/api/v1/erp/registers/{register}');
      expect(allowed.contains('sort'), isFalse);
      expect(allowed.contains('direction'), isFalse);
      expect(sent(ListQuery.registers), {
        'page',
        'pageSize',
        'search',
        'status',
      });
    },
  );

  test('finished-stock takes a direction but no sort key', () {
    final allowed = documented('/api/v1/finished-stock');
    expect(allowed.contains('direction'), isTrue);
    expect(allowed.contains('sort'), isFalse);
    expect(sent(ListQuery.stock).contains('direction'), isTrue);
    expect(sent(ListQuery.stock).contains('sort'), isFalse);
  });

  test('sales lists send a search, and only states the contract names', () {
    expect(sent(ListQuery.sales), {
      'page',
      'pageSize',
      'search',
      'sort',
      'direction',
    });
    final get =
        ((spec['paths'] as Map)['/api/v1/sales/invoices'] as Map)['get'] as Map;
    final status = (get['parameters'] as List).cast<Map>().firstWhere(
      (p) => p['name'] == 'status',
    );
    final allowed = ((status['schema'] as Map)['enum'] as List).toSet();
    for (final filter in InvoiceFilter.values) {
      if (filter.wire != null) expect(allowed, contains(filter.wire));
    }
  });

  /// The values the contract allows for a parameter.
  Set<Object?> choices(String path, String name) {
    final get = ((spec['paths'] as Map)[path] as Map)['get'] as Map;
    final found = (get['parameters'] as List).cast<Map>().firstWhere(
      (p) => p['name'] == name,
    );
    return ((found['schema'] as Map)['enum'] as List).toSet();
  }

  test('every filter and order offered is one the contract accepts', () {
    void check(String path, ListFilters filters) {
      expect(documented(path), containsAll(filters.parameters), reason: path);
      for (final option in filters.sorts) {
        expect(choices(path, 'sort'), contains(option.sort), reason: path);
        expect(choices(path, 'direction'), contains(option.direction));
      }
      if (filters.statuses.isNotEmpty) {
        expect(choices(path, 'status'), containsAll(filters.statuses.keys));
      }
    }

    for (final kind in TxKind.known) {
      check('/api/v1/erp/transactions', transactionFilters(kind));
    }
    check('/api/v1/sales/invoices', invoiceFilters);
    check('/api/v1/sales/receipts', receiptFilters);
    for (final path in ['/api/v1/products', '/api/v1/finished-stock']) {
      expect(documented(path), contains('variant'));
      expect(
        choices(path, 'variant'),
        containsAll(ProductVariant.choice.$2.keys),
      );
    }
    expect(
      choices('/api/v1/erp/reports/breakdown', 'variant'),
      containsAll(ProductVariant.choice.$2.keys),
    );
    expect(choices('/api/v1/materials', 'classification'), {
      for (final kind in MaterialClass.values) kind.wire,
    });
    for (final path in ['products', 'customers', 'suppliers']) {
      check('/api/v1/$path', const ListFilters(sorts: SortOption.masters));
    }
  });

  test('chosen filters are sent under the names the contract uses', () {
    final query = const ListQuery(sort: 'amount', direction: 'asc').copyWith(
      period: () => const Period.custom(DateRange('2026-01-02', '2026-02-03')),
      filters: {
        'status': const FilterValue('OPEN', 'Awaiting payment'),
        'partyId': const FilterValue('p', 'Someone'),
        'minAmount': const FilterValue('5', '5'),
      },
    );
    expect(query.filterCount, 4);
    expect(query.toParams(1, allow: ListQuery.transactions), {
      'page': '1',
      'pageSize': '20',
      'sort': 'amount',
      'direction': 'asc',
      'from': '2026-01-02',
      'to': '2026-02-03',
      'status': 'OPEN',
      'partyId': 'p',
      'minAmount': '5',
    });
    final cleared = query.withoutFilters();
    expect(cleared.filterCount, 0);
    expect(cleared.sort, 'amount');
    expect(cleared == query, isFalse);
  });

  test('endpoints that paginate only receive nothing else', () {
    // These are called with a literal map rather than ListQuery, so just
    // confirm the contract still agrees they take no filters.
    for (final path in ['/api/v1/erp/users', '/api/v1/erp/audit']) {
      expect(documented(path), {'page', 'pageSize'}, reason: path);
    }
    for (final path in [
      '/api/v1/finished-stock/{id}/movements',
      '/api/v1/sales/prices/{id}',
      '/api/v1/erp/ledgers/{scope}/{id}',
    ]) {
      expect(documented(path), containsAll(['page', 'pageSize']), reason: path);
    }
  });
}
