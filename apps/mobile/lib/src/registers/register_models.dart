import 'package:decimal/decimal.dart';

import '../common/business_date.dart';
import '../common/money.dart';

/// The three registers behind /erp/registers/:register.
enum RegisterKind {
  accounts('accounts', 'Accounts', 'Account'),
  employees('employees', 'Employees', 'Employee'),
  expenseCategories('expense-categories', 'Expense categories', 'Category');

  const RegisterKind(this.path, this.plural, this.singular);

  final String path;
  final String plural;
  final String singular;

  static RegisterKind fromPath(String path) =>
      RegisterKind.values.firstWhere((kind) => kind.path == path);
}

abstract class RegisterRecord {
  const RegisterRecord({
    required this.id,
    required this.name,
    required this.isActive,
    required this.revision,
  });

  final String id;
  final String name;
  final bool isActive;
  final int revision;
}

class PaymentAccount extends RegisterRecord {
  const PaymentAccount({
    required super.id,
    required super.name,
    required super.isActive,
    required super.revision,
    required this.kind,
    required this.details,
    required this.openingBalance,
    required this.openingDate,
    this.balance,
  });

  /// 'CASH' or 'BANK'.
  final String kind;
  final String details;
  final Decimal openingBalance;
  final String openingDate;

  /// Present on the list endpoint only; derived from postings, never editable.
  final Decimal? balance;

  bool get isBank => kind == 'BANK';

  factory PaymentAccount.fromJson(Map<String, dynamic> json) => PaymentAccount(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    isActive: json['isActive'] as bool? ?? true,
    revision: json['revision'] as int? ?? 1,
    kind: json['kind'] as String? ?? 'CASH',
    details: json['details'] as String? ?? '',
    openingBalance: Money.parse(json['openingBalance'] as String?),
    openingDate: BusinessDate.parse(json['openingDate'] as String?),
    balance: Money.parseNullable(json['balance'] as String?),
  );
}

class Employee extends RegisterRecord {
  const Employee({
    required super.id,
    required super.name,
    required super.isActive,
    required super.revision,
    required this.phone,
    required this.address,
    required this.joiningDate,
    required this.designation,
    required this.employmentType,
    required this.notes,
  });

  final String phone;
  final String address;
  final String joiningDate;
  final String designation;
  final String employmentType;
  final String notes;

  factory Employee.fromJson(Map<String, dynamic> json) => Employee(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    isActive: json['isActive'] as bool? ?? true,
    revision: json['revision'] as int? ?? 1,
    phone: json['phone'] as String? ?? '',
    address: json['address'] as String? ?? '',
    joiningDate: BusinessDate.parse(json['joiningDate'] as String?),
    designation: json['designation'] as String? ?? '',
    employmentType: json['employmentType'] as String? ?? '',
    notes: json['notes'] as String? ?? '',
  );
}

class ExpenseCategory extends RegisterRecord {
  const ExpenseCategory({
    required super.id,
    required super.name,
    required super.isActive,
    required super.revision,
  });

  factory ExpenseCategory.fromJson(Map<String, dynamic> json) =>
      ExpenseCategory(
        id: json['id'] as String? ?? '',
        name: json['name'] as String? ?? '',
        isActive: json['isActive'] as bool? ?? true,
        revision: json['revision'] as int? ?? 1,
      );
}

RegisterRecord parseRegister(RegisterKind kind, Map<String, dynamic> json) =>
    switch (kind) {
      RegisterKind.accounts => PaymentAccount.fromJson(json),
      RegisterKind.employees => Employee.fromJson(json),
      RegisterKind.expenseCategories => ExpenseCategory.fromJson(json),
    };
