import test from 'node:test';
import assert from 'node:assert/strict';
import { wholeList } from '../src/app/whole-list.ts';

const server = (rows, size = 2) => {
  const state = {rows, reads:0, before:()=>{}};
  state.load = async page => {
    state.before(++state.reads);
    return structuredClone({data:state.rows.slice((page-1)*size,page*size),meta:{total:state.rows.length,totalPages:Math.max(1,Math.ceil(state.rows.length/size))}});
  };
  return state;
};
test('an export holds one consistent list even when an entry arrives half way', async () => {
  const list = server(['e','d','c','b','a']);
  // Newest first: without a second look, "d" would appear twice and "f" never.
  list.before = read => {if(read===2)list.rows=['f',...list.rows];};
  assert.deepEqual(await wholeList(list.load), ['f','e','d','c','b','a']);
});
test('a figure that changes without changing the count is noticed', async () => {
  const list = server([1,2,3,4]);
  list.before = read => {if(read===2)list.rows=[10,2,3,4];};
  assert.deepEqual(await wholeList(list.load), [10,2,3,4]);
});
test('an export that never settles is refused, and small ones cost one read', async () => {
  const busy = server([1,2,3]);
  busy.before = () => {busy.rows=[...busy.rows,0];};
  await assert.rejects(wholeList(busy.load), /Try again/);
  const small = server([1]), none = server([]);
  assert.deepEqual([await wholeList(small.load), small.reads, await wholeList(none.load)], [[1],1,[]]);
});
