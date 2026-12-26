import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, pageLabel, roleLabel } from '../src/app/navigation.ts';
test('navigation exposes administration only with explicit role and permission',()=>{
 for(const access of [{role:'OWNER',permissions:['users.read']},{role:'SUPER_ADMIN',permissions:[]},{role:'UNKNOWN',permissions:['users.read']}]) assert.equal(navigation(access).some(x=>x.path==='/administration'),false);
 assert.equal(navigation({role:'SUPER_ADMIN',permissions:['users.read']}).at(-1).path,'/administration');
});
test('navigation grants the operations workspace without postponed modules',()=>{
 const access={role:'OWNER',permissions:[]};assert.deepEqual(navigation(access),[]);assert.equal(pageLabel('/security',access),'Account security');assert.equal(pageLabel('/sales',access),'Page');assert.equal(roleLabel('OWNER'),'Owner');assert.equal(roleLabel('SUPER_ADMIN'),'Super Admin');assert.equal(roleLabel('invalid'),'Unknown role');const granted=navigation({role:'OWNER',permissions:['erp.read']});assert.ok(granted.some(v=>v.path==='/production'));assert.equal(granted.some(v=>/payroll|attendance/.test(v.path)),false);
});
