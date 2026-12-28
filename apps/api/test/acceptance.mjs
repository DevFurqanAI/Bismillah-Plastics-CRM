// One fictional month at a small plastics factory, in PKR.
//
// Worked out on paper first:
//
//   Opening   cans 100, baskets 60; granules 200 kg, blue 5 kg, scrap 50 kg; cash 150,000; bank 400,000
//             Ravi owes 45,000; Chenab is 12,000 in credit
//             Lahore Polymers is owed 80,000; Faisal holds a 15,000 advance
//   Costs     can 400, basket 150 (materials carry no standard cost)
//
//    1 buy 500 kg granules at 250, less 1,000, plus 3,000     bill 127,000, 50,000 paid from bank
//    2 buy 100 kg blue at 140 from Faisal                  bill 14,000, all paid in cash
//    3 recycle 40.25 kg scrap into 36.125 kg of our own dana
//      make 200 cans from about 220.5 kg granules and 2.5 kg blue
//      make 100 baskets from about 79.5 kg granules
//    4 Ravi buys 40 cans at 650 less 1,000                 25,000 cash
//    5 Chenab buys 100 cans at 640 and 50 baskets at 320   80,000 - 4,000 + 2,000 = 78,000 credit
//    6 Ravi pays 60,000 into the bank; 45,000 of it settles the opening balance
//    7 Chenab pays 30,000 cash; that and the 12,000 credit go against 78,000, leaving 36,000
//    8 Lahore is paid 60,000 from the bank against the opening 80,000
//    9 6 cans crushed                                      loss 6 x 400 = 2,400
//   10 Chenab returns 10 cans (3 broken) and 10 baskets    6,400 + 3,200 = 9,600, less 5% plus 2.5%
//                                                          = 9,360; 26,640 still owed; loss 3 x 400
//   11 100 kg granules go back to Lahore                      25,000 - 200 + 600 = 25,400
//   12 20 kg blue go back to Faisal                         2,800, refunded in cash
//   13 an invoice of 5 cans at 650 was a mistake           reversed
//   14 electricity 18,000 cash; transport 4,500 bank; Ravi is refunded 5,000 cash
//
//   Cans      100 + 200 - 40 - 100 - 6 + 7 = 161    Baskets 60 + 100 - 50 + 10 = 120
//   Granules  200 + 500 - 300 - 100 = 300 kg        Blue 5 + 100 - 2.5 - 20 = 82.5 kg
//   Scrap     50 - 40.25 = 9.75 kg                  Value 161 x 400 + 120 x 150 = 82,400
//   Cash      150,000 - 14,000 + 25,000 + 30,000 + 2,800 - 18,000 - 5,000 = 170,800
//   Bank      400,000 - 50,000 + 60,000 - 60,000 - 4,500 = 345,500
//   Ravi      45,000 + 25,000 - 25,000 - 60,000 + 5,000 = -10,000
//   Chenab    -12,000 + 78,000 - 30,000 - 9,360 = 26,640
//   Lahore    80,000 + 127,000 - 50,000 - 60,000 - 25,400 = 71,600
//   Faisal    -15,000 + 14,000 - 14,000 - 2,800 + 2,800 = -15,000
//   Sales     25,000 + 78,000 - 9,360 = 93,640      Purchases 127,000 + 14,000 - 25,400 - 2,800 = 112,800
//   Cost      (40 + 100 - 10) x 400 + (50 - 10) x 150 = 58,000
//   Gross 35,640;  loss 2,400 + 1,200 = 3,600;  expenses 22,500;  net 9,540
import { randomUUID } from 'node:crypto';
import { actions, daysAgo, today } from './live-harness.mjs';

export const expected = {
  stock: { 'Water can 19L': 161, 'Laundry basket': 120 },
  materials: { 'HDPE granules': 300, 'Blue masterbatch': 82.5, 'Can scrap': 9.75, 'Own recycled dana': 36.125 },
  customers: { 'Ravi Traders': -10000, 'Chenab Stores': 26640 },
  suppliers: { 'Lahore Polymers': 71600, 'Faisal Packaging': -15000 },
  accounts: { 'Factory cash': 170800, 'Meezan current account': 345500 },
  financial: { sales: 93640, purchases: 112800, cogs: 58000, gross: 35640, inventoryLoss: 3600, expenses: 22500, net: 9540 },
  positions: { receivable: 26640, customerCredits: 10000, payable: 71600, supplierAdvances: 15000, cash: 170800, bank: 345500,
    invoiceOutstanding: 26640, customerOpening: 0, customerUnallocated: 10000, billOutstanding: 51600, supplierOpening: 20000, supplierUnallocated: 15000 },
  valuation: 82400,
};

/// Everything except step 14 and the use of Ravi's payment, which the phone does.
export async function play(web, native) {
  const act = actions(web), phone = actions(native), key = extra => ({ requestId: randomUUID(), ...extra });
  const start = daysAgo(28), on = days => daysAgo(28 - days);
  const make = (name, sellingPrice, costPrice) => act.post('/products', { name, sellingPrice, costPrice, variant: 'PURE' });
  const can = await make('Water can 19L', '650', '400'), basket = await make('Laundry basket', '240', '150');
  const substance = (name, classification) => act.post('/materials', key({ name, classification, unit: 'KG' }));
  const granules = await substance('HDPE granules', 'PURE_DANA'), blue = await substance('Blue masterbatch', 'COLOUR');
  const scrap = await substance('Can scrap', 'SCRAP'), own = await substance('Own recycled dana', 'RECYCLED_DANA_INTERNAL');
  for (const [m, quantity] of [[granules, '200'], [blue, '5'], [scrap, '50']]) await act.materialOpening(m.id, quantity, start);
  for (const [p, quantity] of [[can, 100], [basket, 60]]) await act.opening(p.id, quantity, start);
  const account = (name, kind, openingBalance) => act.post('/erp/registers/accounts', key({ name, kind, openingBalance, openingDate: start }));
  const cash = await account('Factory cash', 'CASH', '150000'), bank = await account('Meezan current account', 'BANK', '400000');
  const party = (path, name, address) => act.post(path, { name, address, city: 'Lahore' });
  const ravi = await party('/customers', 'Ravi Traders', '4 Shah Alam Market'), chenab = await party('/customers', 'Chenab Stores', '9 Ferozepur Road');
  const lahore = await party('/suppliers', 'Lahore Polymers', 'Sundar Estate'), faisal = await party('/suppliers', 'Faisal Packaging', 'Kot Lakhpat');
  await act.post('/erp/registers/expense-categories', { name: 'Electricity' }); await act.post('/erp/registers/expense-categories', { name: 'Transport' });
  await act.transaction('CUSTOMER_OPENING', { customerId: ravi.id, amount: '45000', date: start });
  const credit = await act.transaction('CUSTOMER_OPENING_CREDIT', { customerId: chenab.id, amount: '12000', date: start });
  const owed = await phone.transaction('SUPPLIER_OPENING', { supplierId: lahore.id, amount: '80000', date: start });
  await phone.transaction('SUPPLIER_OPENING_ADVANCE', { supplierId: faisal.id, amount: '15000', date: start });

  const bill = await act.transaction('PURCHASE', { date: on(2), supplierId: lahore.id, discount: '1000', charges: '3000', paid: '50000', accountId: bank.id,
    lines: [{ materialId: granules.id, quantity: '500', rate: '250' }] });
  const colour = await phone.transaction('PURCHASE', { date: on(3), supplierId: faisal.id, paid: '14000', accountId: cash.id, lines: [{ materialId: blue.id, quantity: '100', rate: '140' }] });
  await act.transaction('RECYCLING', { date: on(4), scrapId: scrap.id, scrapQuantity: '40.25', danaId: own.id, danaQuantity: '36.125' });
  await phone.transaction('PRODUCTION', { date: on(5), productId: can.id, quantity: 200, materials: [{ materialId: granules.id, quantity: '220.5' }, { materialId: blue.id, quantity: '2.5' }] });
  await act.transaction('PRODUCTION', { date: on(5), productId: basket.id, quantity: 100, materials: [{ materialId: granules.id, quantity: '79.5' }] });
  await phone.invoice(ravi.id, [{ productId: can.id, quantity: 40, rate: '650' }], { date: on(8), discount: '1000', received: '25000', accountId: cash.id });
  const sale = await act.invoice(chenab.id, [{ productId: can.id, quantity: 100, rate: '640' }, { productId: basket.id, quantity: 50, rate: '320' }], { date: on(9), discount: '4000', charges: '2000' });
  await act.transaction('CUSTOMER_PAYMENT', { date: on(12), customerId: ravi.id, amount: '60000', accountId: bank.id });
  const paid = await phone.transaction('CUSTOMER_PAYMENT', { date: on(13), customerId: chenab.id, amount: '30000', accountId: cash.id });
  for (const [source, amount] of [[paid, '30000'], [credit, '12000']]) await act.post('/erp/allocations', key({ sourceId: source.id, items: [{ invoiceId: sale.id, amount }] }));
  const sent = await act.transaction('SUPPLIER_PAYMENT', { date: on(14), supplierId: lahore.id, amount: '60000', accountId: bank.id });
  await phone.post('/erp/allocations', key({ sourceId: sent.id, items: [{ documentId: owed.id, amount: '60000' }] }));
  await phone.transaction('DAMAGE', { date: on(15), productId: can.id, quantity: 6, notes: 'Crushed by the forklift' });
  const line = (row, product) => row.lines.find(item => item.productId === product.id).id;
  // Returns settle allocations made today, so they are dated today.
  await act.post(`/sales/invoices/${sale.id}/returns`, key({ date: today, notes: 'Wrong colour', lines: [{ lineId: line(sale, can), quantity: 10, damagedQuantity: 3 }, { lineId: line(sale, basket), quantity: 10 }] }));
  await phone.post(`/erp/transactions/${bill.id}/returns`, key({ date: today, notes: 'Damp bags', lines: [{ lineId: bill.supplies[0].id, quantity: '100' }] }));
  await act.post(`/erp/transactions/${colour.id}/returns`, key({ date: today, notes: 'Wrong shade', refund: '2800', accountId: cash.id, lines: [{ lineId: colour.supplies[0].id, quantity: '20' }] }));
  const mistake = await act.invoice(ravi.id, [{ productId: can.id, quantity: 5, rate: '650' }]);
  await phone.cancel(mistake.id);
  return { sale, bill, ravi, chenab, lahore, faisal, cash, bank };
}
