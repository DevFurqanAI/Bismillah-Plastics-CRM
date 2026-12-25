import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, pageLabel, roleLabel, workspaceModules } from '../src/app/navigation.ts';
test('navigation exposes administration only with explicit role and permission',()=>{
 for(const access of [{role:'OWNER',permissions:['users.read']},{role:'SUPER_ADMIN',permissions:[]},{role:'UNKNOWN',permissions:['users.read']}]) assert.equal(navigation(access).some(x=>x.path==='/administration'),false);
 assert.equal(navigation({role:'SUPER_ADMIN',permissions:['users.read']}).at(-1).path,'/administration');
});
test('planned modules are labels only; known routes and role labels remain consistent',()=>{
 const access={role:'OWNER',permissions:[]};assert.deepEqual(navigation(access).map(x=>x.path),['/','/account','/security']);assert.equal(pageLabel('/security',access),'Account security');assert.equal(pageLabel('/sales',access),'Page');assert.equal(roleLabel('OWNER'),'Owner');assert.equal(roleLabel('SUPER_ADMIN'),'Super Admin');assert.equal(roleLabel('invalid'),'Unknown role');assert.equal(new Set(workspaceModules).size,7);
});
