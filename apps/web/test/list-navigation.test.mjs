import assert from 'node:assert/strict';
import test from 'node:test';
import {readListState} from '../src/app/list-state.ts';
import {returnDistance} from '../src/app/history-state.ts';

test('shareable list state restores parties, dates, sort, pagination and view tabs',()=>{
  const defaults={party:'',from:'',to:'',sort:'date',direction:'desc',page:1,size:20,tab:'entries'};
  const params=new URLSearchParams('party=customer-id&from=2025-01-01&to=2025-01-31&sort=amount&direction=asc&page=5&size=50&tab=receipts');
  assert.deepEqual(readListState(params,defaults),{party:'customer-id',from:'2025-01-01',to:'2025-01-31',sort:'amount',direction:'asc',page:5,size:50,tab:'receipts'});
});
test('invalid page numbers, unsupported page sizes and oversized search strings fall back safely',()=>{
  const parameters=new URLSearchParams({page:'-1',size:'17',auditPage:'100001',auditSize:'5000',search:'x'.repeat(150)});
  assert.deepEqual(readListState(parameters,{page:1,size:20,auditPage:2,auditSize:10,search:''}),
    {page:1,size:20,auditPage:2,auditSize:10,search:'x'.repeat(100)});
  assert.equal(readListState(new URLSearchParams('page=3.7'),{page:1}).page,1);
});
test('application Back uses only an origin visited in this authenticated workspace',()=>{
  const list={key:'list',path:'/customers?page=5',index:4};
  const ledger={key:'ledger',path:'/customer-ledgers?party=customer-id',index:6};
  assert.equal(returnDistance(ledger,ledger,7),1);
  assert.equal(returnDistance(list,list,6),2);
  assert.equal(returnDistance(ledger,undefined,7),0);
  assert.equal(returnDistance({...ledger,path:'/elsewhere'},ledger,7),0);
  assert.equal(returnDistance({...ledger,index:0},ledger,7),0);
  assert.equal(returnDistance(ledger,ledger,5),0);
  assert.equal(returnDistance(ledger,ledger,99),0);
});
