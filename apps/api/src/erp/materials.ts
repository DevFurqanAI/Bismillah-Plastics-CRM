import type { Material, MaterialClass, Prisma, Product } from '../generated/prisma/client.js';
import { costOf, formatQuantity, parseQuantity } from '../common/utils/quantity.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { spread } from './return-math.js';
import type { PurchaseLine } from './erp.schemas.js';
import { active, conflict, found, type Tx } from './posting.js';

export const quantityOf = (value: Prisma.Decimal) => parseQuantity(value.toFixed(3));
const recycled: MaterialClass[] = ['RECYCLED_DANA_PURCHASED', 'RECYCLED_DANA_INTERNAL'];
const dana: MaterialClass[] = ['PURE_DANA', ...recycled];

export async function lockedMaterial(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM materials WHERE id = ${id}::uuid FOR UPDATE`;
  return found(await tx.material.findUnique({where: {id}}));
}
/// Half a piece cannot be bought or counted. Bags and rolls can be part used.
export function checkUnit(material: Pick<Material, 'name' | 'unit'>, quantity: bigint) {
  if (material.unit === 'PIECE' && quantity % 1000n !== 0n) conflict('WHOLE_UNITS', material.name + ' is counted in whole pieces.');
}

/// The only writer of material stock. Follows moveStock for finished products.
export async function moveMaterial(tx: Tx, input: {
  materialId: string; quantity: bigint; date: Date; kind: string; actorId: string; notes?: string; transactionId?: string; requestId?: string;
}, allowInactive = false) {
  const material = await lockedMaterial(tx, input.materialId);
  if (!allowInactive) active(material);
  checkUnit(material, input.quantity);
  const later = await tx.materialMovement.findFirst({where: {materialId: material.id, date: {gt: input.date}}, select: {id: true}});
  if (later) conflict('STOCK_DATE_CONFLICT', 'The date precedes an existing movement for ' + material.name + '.');
  if (input.kind === 'OPENING' && await tx.materialMovement.findFirst({where: {materialId: material.id}, select: {id: true}})) {
    conflict('OPENING_EXISTS', 'Stock has already been established for this material.');
  }
  const quantity = quantityOf(material.quantity) + input.quantity;
  if (quantity < 0n) conflict('INSUFFICIENT_STOCK', 'Insufficient stock for ' + material.name + '.');
  if (quantity > 99999999999999n) conflict('STOCK_LIMIT', 'Stock quantity exceeds the supported limit.');
  await tx.material.update({where: {id: material.id}, data: {quantity: formatQuantity(quantity)}});
  return tx.materialMovement.create({data: {...input, quantity: formatQuantity(input.quantity)}});
}

/// A material's name, class and unit as they are now, to keep with a line.
export const snapshot = (material: Material) =>
  ({materialId: material.id, description: material.name, classification: material.classification, unit: material.unit});

export function lineTotal(line: PurchaseLine) {
  if ('categoryId' in line) return parseMoney(line.amount);
  return 'materialId' in line ? costOf(parseQuantity(line.quantity), parseMoney(line.rate)) : BigInt(line.quantity) * parseMoney(line.rate);
}

/// The lines of a new bill: materials for stock, and services or supplies that
/// are not stocked. Nothing moves until the bill is received.
export async function purchaseLines(tx: Tx, lines: PurchaseLine[], discount: string, charges: string) {
  const values = lines.map(lineTotal), off = spread(parseMoney(discount), values), added = spread(parseMoney(charges), values);
  const rows: Prisma.SupplyLineUncheckedCreateWithoutTransactionInput[] = [];
  for (const [position, line] of lines.entries()) {
    const amounts = {position, total: formatMoney(values[position]), discount: formatMoney(off[position]), charges: formatMoney(added[position])};
    if ('productId' in line) {
      // Kept until here, and not refused by the schema, so that repeating a
      // request recorded before the change still returns its bill.
      conflict('LEGACY_PURCHASE', 'Purchases now record materials or services, not finished products. Reload the page or install the latest app.');
    }
    if ('categoryId' in line) {
      const category = active(found(await tx.expenseCategory.findUnique({where: {id: line.categoryId}})));
      rows.push({...amounts, categoryId: category.id, description: line.description, quantity: '1', rate: line.amount});
      continue;
    }
    const material = active(await lockedMaterial(tx, line.materialId));
    if (material.classification === 'RECYCLED_DANA_INTERNAL') {
      conflict('INTERNAL_MATERIAL', material.name + ' is made here by recycling. Record bought recycled dana as its own material.');
    }
    checkUnit(material, parseQuantity(line.quantity));
    if (values[position] === 0n) conflict('ZERO_VALUE', 'The value of ' + material.name + ' rounds to nothing. Check the quantity and rate.');
    rows.push({...amounts, ...snapshot(material), quantity: line.quantity, rate: line.rate});
  }
  return rows;
}

/// What making cans used up, each material on its own line: pure dana for a pure
/// product; bought and own recycled dana, either or both, for a recycled one; and
/// colour if any was added.
export async function consumption(tx: Tx, product: Pick<Product, 'name' | 'variant'>, used: {materialId: string; quantity: string; basis: string}[]) {
  const rows = [];
  for (const [position, item] of used.entries()) {
    const material = active(await lockedMaterial(tx, item.materialId));
    if (!dana.includes(material.classification) && material.classification !== 'COLOUR') {
      conflict('MATERIAL_CLASS', 'Cans are made from dana and colour. ' + material.name + ' is neither.');
    }
    rows.push({...snapshot(material), position, quantity: formatQuantity(-parseQuantity(item.quantity)), basis: item.basis});
  }
  const kinds = rows.map(row => row.classification).filter(kind => dana.includes(kind));
  if (!kinds.length) conflict('DANA_REQUIRED', 'Choose the dana the cans were made from.');
  if (kinds.includes('PURE_DANA') && kinds.some(kind => recycled.includes(kind))) {
    conflict('MIXED_DANA', 'Pure and recycled dana are not mixed. Record each as its own production.');
  }
  if (new Set(kinds).size < kinds.length) conflict('ONE_DANA', 'Record one material of each dana type for each production entry.');
  const variant = kinds.includes('PURE_DANA') ? 'PURE' : 'RECYCLED';
  if (!product.variant) conflict('VARIANT_REQUIRED', 'Say whether ' + product.name + ' is a pure or recycled product before recording production.');
  if (product.variant !== variant) {
    conflict('VARIANT_MISMATCH', product.name + ' is a ' + product.variant.toLowerCase() + ' product. It cannot be made from ' + variant.toLowerCase() + ' dana.');
  }
  if (rows.length - kinds.length > 1) conflict('ONE_COLOUR', 'Record one colour for each production entry.');
  return rows;
}

export async function recycling(tx: Tx, input: {scrapId: string; scrapQuantity: string; danaId: string; danaQuantity: string}) {
  const scrap = active(await lockedMaterial(tx, input.scrapId)), made = active(await lockedMaterial(tx, input.danaId));
  if (scrap.classification !== 'SCRAP') conflict('MATERIAL_CLASS', 'Choose scrap as the material that was recycled.');
  if (made.classification !== 'RECYCLED_DANA_INTERNAL') conflict('MATERIAL_CLASS', 'Choose internally recycled dana as the material that was made.');
  return [{...snapshot(scrap), position: 0, quantity: formatQuantity(-parseQuantity(input.scrapQuantity))},
    {...snapshot(made), position: 1, quantity: input.danaQuantity}];
}
