import test from 'node:test';
import assert from 'node:assert/strict';
import { amount, amountText, boughtClasses, danaClasses, isLow, lineValue, measure, positiveAmount, purchaseAmounts, purchaseLine } from '../src/features/materials/material-model.ts';
import { navigation, pageLabel } from '../src/app/navigation.ts';

const material=(id,quantity,rate,unit='KG')=>({service:false,id,unit,quantity,rate,description:''});
const service=(id,rate,description='Freight')=>({service:true,id,quantity:'1',rate,description});

test('quantities are exact to three decimals and never converted', () => {
  assert.equal(amountText(amount('0.1')+amount('0.2')),'0.300');
  assert.equal(amountText(-amount('12.345')),'-12.345');
  assert.deepEqual([measure('12.500','KG'),measure('100.000','G'),measure('0.000','L'),measure('-3','BAG'),measure('120'),measure(null)],['12.5 kg','100 g','0 L','-3 bags','120','—']);
  for(const text of ['','-1','1.2345','1e3','01','1,000'])assert.throws(()=>amount(text));
  assert.throws(()=>positiveAmount('0'));
  assert.throws(()=>amount('1.5','PIECE'));
  assert.equal(amount('1.5','ROLL'),1500n);
});

test('a bill adds materials and services as the server does, rounding each line half up', () => {
  // 12.345 x 200.10 = 2,470.2345; 0.005 x 1 = 0.005, which rounds up to 0.01.
  assert.equal(lineValue(material('a','12.345','200.10')),247023n);
  assert.equal(lineValue(material('a','0.005','1')),1n);
  assert.deepEqual(purchaseAmounts([material('a','12.345','200.10'),service('f','500')],'100','70.23','0'),{subtotal:'2970.23',total:'2900.00',paid:'100.00',balance:'2800.00'});
  assert.throws(()=>purchaseAmounts([material('a','1','5'),material('a','2','5')],'0','0','0'),/only once/);
  assert.throws(()=>purchaseAmounts([material('a','0.001','1'),material('b','1','5')],'0','0','0'),/one paisa/);
  assert.throws(()=>purchaseAmounts([service('f','5','')],'0','0','0'),/Describe/);
  assert.throws(()=>purchaseAmounts([material('a','1','5')],'6','0','0'),/exceeds/);
  // The same category may be billed twice: two services are two services.
  assert.equal(purchaseAmounts([service('f','5'),service('f','6','Repair')],'0','0','0').total,'11.00');
  assert.deepEqual(purchaseLine(material('a','12.5','200')),{materialId:'a',quantity:'12.500',rate:'200.00'});
  assert.deepEqual(purchaseLine(service('f','500',' Freight ')),{categoryId:'f',description:'Freight',amount:'500.00'});
});

test('dana made here cannot be bought, and low stock includes the threshold itself', () => {
  assert.equal(boughtClasses.includes('RECYCLED_DANA_INTERNAL'),false);
  assert.equal(danaClasses.length,3);
  assert.deepEqual([['5.000','5.000'],['5.001','5.000'],['0.000',null]].map(([quantity,lowStockThreshold])=>isLow({quantity,lowStockThreshold})),[true,false,false]);
});

test('materials add one navigation entry; the rest is reached from it', () => {
  const access={role:'OWNER',permissions:['products.read','stock.read','erp.read']};
  const paths=navigation(access).map(item=>item.path);
  assert.ok(paths.includes('/materials'));
  for(const path of ['/recycling','/material-counts','/material-adjustments','/material-damage'])assert.equal(paths.includes(path),false,path);
  assert.equal(pageLabel('/recycling/new',access),'Recycling');
  assert.equal(pageLabel('/materials/report',access),'Materials');
});
