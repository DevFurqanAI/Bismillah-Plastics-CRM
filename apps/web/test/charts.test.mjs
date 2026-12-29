import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// Charts.tsx holds JSX, which node cannot load, so the axis is taken out of it.
const source=readFileSync(new URL('../src/features/erp/Charts.tsx',import.meta.url),'utf8');
const start=source.indexOf('export function axisTicks'),code=source.slice(start,source.indexOf('\n}',start)+2);
const {axisTicks}=await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(code)));

test('chart axes cover the data in round steps and include zero',()=>{
  assert.deepEqual(axisTicks(0,3_700_000),[0,1e6,2e6,3e6,4e6]);
  for(const [low,high] of [[-302_500,997_500],[-900,-100],[0,0.5],[0,0],[-1,1e9]]) {
    const ticks=axisTicks(low,high);
    assert.ok(ticks.includes(0)||ticks.some(t=>Object.is(t,-0)),`${low}..${high}`);
    assert.ok(ticks[0]<=low&&ticks.at(-1)>=high,`${low}..${high}`);
    assert.ok(ticks.length>=2&&ticks.length<=7,`${low}..${high}`);
  }
});
