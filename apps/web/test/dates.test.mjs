import test from 'node:test';
import assert from 'node:assert/strict';
import { readDay, showDay, showMoment } from '../src/app/dates.ts';

test('dates read as 01 Jan 2027, in Pakistan time',()=>{
  assert.equal(showDay('2027-01-01'),'01 Jan 2027');
  assert.equal(showDay('2026-09-26T00:00:00.000Z'),'26 Sep 2026');
  assert.equal(showDay(''),'');
  assert.equal(showMoment('2026-12-31T20:05:00Z'),'01 Jan 2027, 01:05');
});
test('typed dates are day first, and impossible ones are refused',()=>{
  for(const typed of ['01 Jan 2027','1 january 2027','01/01/2027','1-1-2027','2027-01-01'])assert.equal(readDay(typed),'2027-01-01',typed);
  assert.equal(readDay('02/03/2027'),'2027-03-02');
  for(const typed of ['','31 Feb 2027','2027-13-01','00 Jan 2027','1 Foo 2027','1 Jan 27'])assert.equal(readDay(typed),undefined,typed);
});
