import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = await esbuild.build({
  entryPoints: [path.join(root, 'src', 'entities', 'browser', 'model.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
});
const modUrl = 'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64');
const { MbModel, upgradeState } = await import(modUrl);

function makeCorruptedState() {
  return {
    version: 1,
    identities: [
      { id: 'default', name: 'Default', color: '#7c3aed', isPrivate: false },
      { id: 'private', name: 'Private', color: '#4b5563', isPrivate: true },
    ],
    groups: [
      {
        id: 'loose-1',
        name: 'Tabs',
        color: '#9ca3af',
        identityId: 'default',
        tabIds: ['cdp-1', 'cdp-1', 'tab-2'],
        activeTabId: 'cdp-1',
        collapsed: false,
        loose: true,
        windowId: '1',
      },
      {
        id: 'grp-2',
        name: 'Other',
        color: '#3b82f6',
        identityId: 'default',
        tabIds: ['cdp-1', 'tab-3'],
        activeTabId: 'cdp-1',
        collapsed: false,
        windowId: '1',
      },
    ],
    savedGroups: [],
    windows: { '1': { id: '1', name: 'Window 1', identityId: 'default', lastSeen: 1 } },
    tabs: {
      'cdp-1': { id: 'cdp-1', url: 'http://127.0.0.1:5188/', title: 'One', icon: null, identityId: null, state: 'active', lastActive: 1 },
      'tab-2': { id: 'tab-2', url: 'https://example.com/', title: 'Two', icon: null, identityId: null, state: 'active', lastActive: 1 },
      'tab-3': { id: 'tab-3', url: 'https://example.org/', title: 'Three', icon: null, identityId: null, state: 'active', lastActive: 1 },
    },
    closed: [],
    bookmarks: [],
    history: [],
    activeGroupId: 'loose-1',
    oobeCompleted: true,
    settings: {},
  };
}

const upgraded = upgradeState(makeCorruptedState());
const model = new MbModel(upgraded, () => undefined);

const g1 = model.group('loose-1');
const g2 = model.group('grp-2');
assert.deepEqual(g1.tabIds, ['cdp-1', 'tab-2'], 'upgradeState must deduplicate duplicate tabIds in group');
assert.deepEqual(g2.tabIds, ['tab-3'], 'upgradeState must remove duplicate tabIds across groups');
assert.equal(g2.activeTabId, 'tab-3', 'upgradeState must repair activeTabId when removed from group');

model.openTabWithId('loose-1', 'cdp-1', 'http://127.0.0.1:5188/?reopened=1');
assert.equal(
  model.group('loose-1').tabIds.filter((id) => id === 'cdp-1').length,
  1,
  'openTabWithId must never duplicate an existing tabId',
);

model.closeTab('loose-1', 'cdp-1');
assert.ok(!model.group('loose-1').tabIds.includes('cdp-1'), 'closeTab must remove tabId completely');
assert.equal(model.group('loose-1').activeTabId, 'tab-2', 'closeTab must advance activeTabId to remaining tab');
assert.equal(model.state.tabs['cdp-1'], undefined, 'closeTab must delete tab record');

model.renameGroup('grp-2', '  Renamed Live  ');
assert.equal(model.group('grp-2').name, 'Renamed Live', 'renameGroup must trim and update live group name');
model.renameGroup('grp-2', '   ');
assert.equal(model.group('grp-2').name, 'Renamed Live', 'renameGroup must ignore blank names');
model.renameGroup('loose-1', 'ShouldNotChange');
assert.equal(model.group('loose-1').name, 'Tabs', 'renameGroup must not rename loose group');

const saved = model.saveGroup('grp-2', false);
assert.ok(saved, 'saveGroup must snapshot live group');
model.renameSavedGroup(saved.id, '  Renamed Saved  ');
assert.equal(model.state.savedGroups[0].name, 'Renamed Saved', 'renameSavedGroup must trim and update saved group name');
model.renameSavedGroup(saved.id, '   ');
assert.equal(model.state.savedGroups[0].name, 'Renamed Saved', 'renameSavedGroup must ignore blank names');

console.log('tab_model: PASS (dedup, openTabWithId, closeTab, renameGroup, renameSavedGroup)');
