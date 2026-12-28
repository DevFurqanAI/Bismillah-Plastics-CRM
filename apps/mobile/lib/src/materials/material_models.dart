import 'package:decimal/decimal.dart';
import 'package:flutter/services.dart';

import '../common/business_date.dart';
import '../common/money.dart';

/// What sort of material it is. Labels match the web's `classLabels`.
enum MaterialClass {
  pureDana('PURE_DANA', 'Pure dana'),
  boughtRecycled('RECYCLED_DANA_PURCHASED', 'Recycled dana, bought'),
  ownRecycled('RECYCLED_DANA_INTERNAL', 'Recycled dana, made here'),
  scrap('SCRAP', 'Scrap'),
  colour('COLOUR', 'Colour'),
  other('OTHER', 'Other');

  const MaterialClass(this.wire, this.label);

  final String wire;
  final String label;

  static const dana = [pureDana, boughtRecycled, ownRecycled];

  /// What can be bought. Dana made here comes from recycling only.
  static final bought = [
    for (final kind in values)
      if (kind != ownRecycled) kind,
  ];

  static MaterialClass fromWire(Object? wire) => values.firstWhere(
    (kind) => kind.wire == wire,
    orElse: () => throw unreadableFigure(),
  );
}

/// What a material is weighed or counted in. Never converted into another.
enum MaterialUnit {
  kg('KG', 'kg', 'kg'),
  g('G', 'g', 'g'),
  litre('L', 'L', 'L'),
  piece('PIECE', 'pieces', 'piece'),
  bag('BAG', 'bags', 'bag'),
  roll('ROLL', 'rolls', 'roll');

  const MaterialUnit(this.wire, this.label, this.one);

  final String wire;
  final String label;
  final String one;

  /// Up to three decimals, except for pieces, which are counted whole.
  TextInputFormatter get input => FilteringTextInputFormatter.allow(
    this == piece ? RegExp(r'^\d{0,9}') : RegExp(r'^\d{0,9}(\.\d{0,3})?'),
  );

  TextInputFormatter get signedInput => FilteringTextInputFormatter.allow(
    this == piece ? RegExp(r'^-?\d{0,9}') : RegExp(r'^-?\d{0,9}(\.\d{0,3})?'),
  );

  static MaterialUnit fromWire(Object? wire) => values.firstWhere(
    (unit) => unit.wire == wire,
    orElse: () => throw unreadableFigure(),
  );
}

/// "12.500" in kilograms reads "12.5 kg".
String measure(Decimal? quantity, [MaterialUnit? unit]) =>
    quantity == null ? '—' : [quantity, if (unit != null) unit.label].join(' ');

/// What a weight costs, rounded half up to the paisa as the server does.
Decimal valueOf(Decimal quantity, Decimal rate) =>
    (quantity * rate).round(scale: 2);

class StockMaterial {
  const StockMaterial({
    required this.id,
    required this.name,
    required this.classification,
    required this.unit,
    required this.notes,
    required this.quantity,
    required this.lowStockThreshold,
    required this.isActive,
    required this.revision,
  });

  final String id;
  final String name;
  final MaterialClass classification;
  final MaterialUnit unit;
  final String notes;
  final Decimal quantity;
  final Decimal? lowStockThreshold;
  final bool isActive;
  final int revision;

  bool get isLow => lowStockThreshold != null && quantity <= lowStockThreshold!;

  factory StockMaterial.fromJson(Map<String, dynamic> json) => StockMaterial(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    classification: MaterialClass.fromWire(json['classification']),
    unit: MaterialUnit.fromWire(json['unit']),
    notes: json['notes'] as String? ?? '',
    quantity: Money.parse(json['quantity']),
    lowStockThreshold: Money.parseNullable(json['lowStockThreshold']),
    isActive: json['isActive'] as bool? ?? true,
    revision: json['revision'] as int? ?? 1,
  );
}

class MaterialMovement {
  const MaterialMovement({
    required this.id,
    required this.date,
    required this.kind,
    required this.quantity,
    required this.notes,
    this.transactionId,
    this.actorName,
  });

  final String id;
  final String date;
  final String kind;

  /// Signed: negative removes stock.
  final Decimal quantity;
  final String notes;
  final String? transactionId;
  final String? actorName;

  String get label => switch (kind) {
    'OPENING' => 'Opening stock',
    'PURCHASE' => 'Purchase bill',
    'PURCHASE_RETURN' => 'Purchase return',
    'SCRAP_USED' => 'Used in recycling',
    'RECYCLED' => 'Made by recycling',
    'CONSUMPTION' => 'Used in production',
    'ADJUSTMENT' => 'Adjustment',
    'DAMAGE' => 'Damaged',
    'COUNT' => 'Physical count',
    'REVERSAL' => 'Reversal',
    _ => kind,
  };

  factory MaterialMovement.fromJson(Map<String, dynamic> json) =>
      MaterialMovement(
        id: json['id'] as String? ?? '',
        date: BusinessDate.parse(json['date'] as String?),
        kind: json['kind'] as String? ?? '',
        quantity: Money.parse(json['quantity']),
        notes: json['notes'] as String? ?? '',
        transactionId: json['transactionId'] as String?,
        actorName: json['actorName'] as String?,
      );
}

/// One material over a period, in its own unit.
class MaterialReportRow {
  const MaterialReportRow(
    this.id,
    this.name,
    this.classification,
    this.unit,
    this.figures,
  );

  final String id;
  final String name;
  final MaterialClass classification;
  final MaterialUnit unit;
  final Map<String, Decimal> figures;

  /// In the order the web's report gives them.
  static const columns = {
    'opening': 'Opening',
    'purchased': 'Purchased',
    'returned': 'Returned',
    'recycled': 'Recycled',
    'used': 'Used',
    'damaged': 'Damaged',
    'adjusted': 'Adjusted',
    'closing': 'Closing',
  };

  factory MaterialReportRow.fromJson(Map<String, dynamic> json) =>
      MaterialReportRow(
        json['id'] as String? ?? '',
        json['name'] as String? ?? '',
        MaterialClass.fromWire(json['classification']),
        MaterialUnit.fromWire(json['unit']),
        {for (final key in columns.keys) key: Money.parse(json[key])},
      );
}

/// How the quantity on a line is known.
enum Basis {
  entered('ENTERED', 'Entered'),
  estimated('ESTIMATED', 'Estimated'),
  measured('MEASURED', 'Measured'),
  counted('COUNTED', 'Counted');

  const Basis(this.wire, this.label);

  final String wire;
  final String label;
}

/// A material bought, used, made or corrected, or a service on a bill.
class SupplyLine {
  const SupplyLine({
    required this.id,
    required this.materialId,
    required this.description,
    required this.categoryName,
    required this.classification,
    required this.unit,
    required this.quantity,
    required this.returned,
    required this.rate,
    required this.total,
    required this.basis,
    required this.bookQuantity,
    required this.countedQuantity,
  });

  final String id;

  /// Null for a service or supply that is not kept in stock.
  final String? materialId;
  final String description;
  final String categoryName;
  final MaterialClass? classification;
  final MaterialUnit? unit;

  /// Signed as it moved the stock: what production used is negative.
  final Decimal quantity;
  final Decimal returned;
  final Decimal rate;
  final Decimal total;
  final Basis basis;

  /// On a count, what the books said and what was found.
  final Decimal? bookQuantity;
  final Decimal? countedQuantity;

  String get about =>
      classification?.label ??
      [
        'Service or supply',
        if (categoryName.isNotEmpty) categoryName,
      ].join(': ');

  /// Without its sign, for lists where the heading says which way it went.
  String get size => unit == null ? '—' : measure(quantity.abs(), unit);

  factory SupplyLine.fromJson(Map<String, dynamic> json) => SupplyLine(
    id: json['id'] as String? ?? '',
    materialId: json['materialId'] as String?,
    description: json['description'] as String? ?? '',
    categoryName: (json['category'] as Map?)?['name'] as String? ?? '',
    classification: json['classification'] == null
        ? null
        : MaterialClass.fromWire(json['classification']),
    unit: json['unit'] == null ? null : MaterialUnit.fromWire(json['unit']),
    quantity: Money.parse(json['quantity']),
    returned: Money.parseNullable(json['returned']) ?? Decimal.zero,
    rate: Money.parse(json['rate']),
    total: Money.parse(json['total']),
    basis: Basis.values.firstWhere(
      (basis) => basis.wire == json['basis'],
      orElse: () => Basis.entered,
    ),
    bookQuantity: Money.parseNullable(json['bookQuantity']),
    countedQuantity: Money.parseNullable(json['countedQuantity']),
  );
}
