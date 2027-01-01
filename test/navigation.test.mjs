import test from 'node:test';
import assert from 'node:assert/strict';
import { menuGroups, visibleMenuGroups, isMenuItemActive, allowedWorkspaceTabs } from '../public/js/navigation.js';
import { createWorkspace } from '../public/js/workspace.js';

test('each tool has one navigation destination and groups omit tools outside the member role', () => {
  assert.equal(menuGroups.length, 6);
  const all = menuGroups.flatMap(g => g.items);
  assert.equal(new Set(all.map(i => `${i.action}:${i.id}`)).size, all.length);
  for (const access of ['owner', 'coordinator', 'guest_manager', 'checkin']) {
    const items = visibleMenuGroups(access).flatMap(g => g.items);
    assert.ok(items.every(i => i.label && i.description));
    assert.ok(items.filter(i => i.action === 'x-tab').every(i => allowedWorkspaceTabs(access).includes(i.id)));
    if (access !== 'owner') assert.ok(items.every(i => !['finance', 'backups', 'notifications', 'history', 'portals', 'photos', 'gifts', 'settings', 'ai'].includes(i.id)));
    if (access === 'checkin') assert.deepEqual(items.map(i => i.id).sort(), ['account', 'checkin', 'workspace']);
  }
});

test('active navigation distinguishes workspace pages and the two AI destinations', () => {
  const items = visibleMenuGroups().flatMap(g => g.items);
  for (const [page, tab, action, id] of [['workspace', 'guests', 'x-tab', 'guests'], ['workspace', 'home', 'nav', 'workspace'], ['workspace', 'ai', 'x-tab', 'ai'], ['ai', 'guests', 'nav', 'ai'], ['calendar', 'seating', 'nav', 'calendar']]) {
    const active = items.filter(i => isMenuItemActive(i, page, tab));
    assert.equal(active.length, 1);
    assert.equal(active[0].action, action); assert.equal(active[0].id, id);
  }
});

test('direct workspace menu switches from other pages, loads data and rejects inaccessible tools', async t => {
  const previous = globalThis.document;
  globalThis.document = { addEventListener() {} };
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  let page = 'calendar', requests = 0, renders = 0, message = '';
  const data = { profile: { access: 'guest_manager' }, guests: [], tables: [], vendors: [], timeline: [] };
  const workspace = createWorkspace({
    api: async path => { assert.equal(path, 'manage'); requests++; return data; },
    esc: v => String(v ?? ''), isDemo: () => false, isVisible: () => true, activePage: () => page,
    getState: () => ({ access: 'guest_manager' }), showWorkspace: () => { page = 'workspace'; renders++; }, render: () => renders++, toast: value => { message = value; },
  });
  await workspace.click({ dataset: { action: 'x-tab', id: 'seating' } });
  assert.equal(page, 'workspace'); assert.equal(workspace.currentTab(), 'seating'); assert.equal(requests, 1);
  assert.match(workspace.page(), /จัดโต๊ะและที่นั่งร่าง/); assert.doesNotMatch(workspace.page(), /workspace-tabs/);
  await workspace.click({ dataset: { action: 'x-tab', id: 'backups' } });
  assert.equal(workspace.currentTab(), 'seating'); assert.match(message, /ไม่สามารถเปิด/);
  workspace.tab('home');
  const hub = workspace.page();
  assert.match(hub, /menu-directory/); assert.match(hub, /แขกและคำเชิญ/);
  assert.doesNotMatch(hub, /data-id="backups"|data-id="finance"|data-id="settings"/);
  assert.ok(renders >= 2);
});
