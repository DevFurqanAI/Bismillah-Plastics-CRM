import 'package:decimal/decimal.dart';

import '../common/money.dart';

/// Which master entity a screen is working with. All three share the same
/// list/detail/create/update/status endpoint shape.
enum MasterKind {
  products('products', 'Products', 'Product'),
  customers('customers', 'Customers', 'Customer'),
  suppliers('suppliers', 'Suppliers', 'Supplier');

  const MasterKind(this.path, this.plural, this.singular);

  final String path;
  final String plural;
  final String singular;

  String get readPermission => '$path.read';
  String get writePermission => '$path.write';

  static MasterKind fromPath(String path) =>
      MasterKind.values.firstWhere((kind) => kind.path == path);
}

/// Fields common to every master record.
abstract class MasterRecord {
  const MasterRecord({
    required this.id,
    required this.name,
    required this.notes,
    required this.isActive,
    required this.revision,
  });

  final String id;
  final String name;
  final String notes;
  final bool isActive;

  /// Send this back on update; a stale value returns 409 STALE_RECORD.
  final int revision;
}

class Product extends MasterRecord {
  const Product({
    required super.id,
    required super.name,
    required super.notes,
    required super.isActive,
    required super.revision,
    required this.size,
    required this.sellingPrice,
    required this.costPrice,
    required this.lowStockThreshold,
  });

  final String size;
  final Decimal sellingPrice;

  /// Null when no cost has been entered. Without it the server cannot report
  /// COGS or profit for anything sold.
  final Decimal? costPrice;
  final int? lowStockThreshold;

  factory Product.fromJson(Map<String, dynamic> json) => Product(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    notes: json['notes'] as String? ?? '',
    isActive: json['isActive'] as bool? ?? true,
    revision: json['revision'] as int? ?? 1,
    size: json['size'] as String? ?? '',
    sellingPrice: Money.parse(json['sellingPrice'] as String?),
    costPrice: Money.parseNullable(json['costPrice'] as String?),
    lowStockThreshold: json['lowStockThreshold'] as int?,
  );
}

/// Customers and suppliers share one shape.
class Party extends MasterRecord {
  const Party({
    required super.id,
    required super.name,
    required super.notes,
    required super.isActive,
    required super.revision,
    required this.contactName,
    required this.phone,
    required this.email,
    required this.address,
    required this.city,
  });

  final String contactName;
  final String phone;
  final String email;
  final String address;
  final String city;

  factory Party.fromJson(Map<String, dynamic> json) => Party(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    notes: json['notes'] as String? ?? '',
    isActive: json['isActive'] as bool? ?? true,
    revision: json['revision'] as int? ?? 1,
    contactName: json['contactName'] as String? ?? '',
    phone: json['phone'] as String? ?? '',
    email: json['email'] as String? ?? '',
    address: json['address'] as String? ?? '',
    city: json['city'] as String? ?? '',
  );
}

/// Parses whichever record type the kind implies.
MasterRecord parseMaster(MasterKind kind, Map<String, dynamic> json) =>
    kind == MasterKind.products ? Product.fromJson(json) : Party.fromJson(json);
