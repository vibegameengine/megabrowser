import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function importTs(rel) {
  const built = await esbuild.build({
    entryPoints: [path.join(root, rel)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'));
}

const { cleanTrackingUrl, hasTrackingParams } = await importTs('src/shared/lib/cleanUrl.ts');
const { scoreFuzzyEntry } = await importTs('src/features/command-palette/fuzzyScore.ts');
const { sortTabsByMru, stepSwitcherIndex } = await importTs('src/features/tab-switcher/mruOrder.ts');
const { TabSwitcherController } = await importTs('src/features/tab-switcher/switcherStore.ts');
const { SplitViewController } = await importTs('src/features/split-view/splitState.ts');
const { clampDevtoolsWidth, clampSidebarWidth, clampSplitRatio, computeSplitDividerX } = await importTs('src/shared/ui/shellDragResize.ts');

assert.equal(
  cleanTrackingUrl('https://example.com/path?utm_source=twitter&id=42&fbclid=xyz&gclid=9'),
  'https://example.com/path?id=42',
);
assert.equal(hasTrackingParams('https://example.com/path?utm_medium=email'), true);
assert.equal(hasTrackingParams('https://example.com/path?id=42'), false);
assert.equal(cleanTrackingUrl('about:blank'), 'about:blank');

const prefixScore = scoreFuzzyEntry('YouTube', 'https://youtube.com', '', 'yt', 'tab');
const subScore = scoreFuzzyEntry('My Notes', 'https://notes.local', 'something youtube', 'yt', 'history');
assert.ok(prefixScore > 0, 'fuzzy subsequence yt must match YouTube');
assert.ok(prefixScore > subScore, 'tab match must rank above history match');
assert.equal(scoreFuzzyEntry('GitHub', 'https://github.com', '', 'zzz', 'tab'), 0);

const mruTabs = sortTabsByMru(
  [
    { id: 't1', lastActive: 100 },
    { id: 't2', lastActive: 500 },
    { id: 't3', lastActive: 300 },
  ],
  't1',
);
assert.deepEqual(
  mruTabs.map((t) => t.id),
  ['t1', 't2', 't3'],
);
assert.equal(stepSwitcherIndex(0, -1, 3), 2);
assert.equal(stepSwitcherIndex(2, 1, 3), 0);

const ctrl = new TabSwitcherController();
assert.equal(ctrl.step(['t1'], 1), false);
assert.equal(ctrl.step(['t1', 't2', 't3'], 1), true);
assert.equal(ctrl.selectedIndex, 1);
assert.equal(ctrl.step(['t1', 't2', 't3'], 1), true);
assert.equal(ctrl.selectedIndex, 2);
assert.equal(ctrl.commit(), 't3');
assert.equal(ctrl.open, false);

let splitTicks = 0;
const split = new SplitViewController(() => { splitTicks += 1; });
split.open('t2');
assert.equal(split.secondaryTabId, 't2');
split.setRatio(0.95);
assert.equal(split.ratio, 0.8);
split.setRatio(0.05);
assert.equal(split.ratio, 0.2);
split.prune(new Set(['t1', 't2']), 't2');
assert.equal(split.secondaryTabId, null);
assert.ok(splitTicks >= 3);

assert.equal(clampDevtoolsWidth(100, 1440, 0), 260);
assert.equal(clampDevtoolsWidth(1300, 1200, 248), 712);
assert.equal(clampSidebarWidth(90, 1440), 180);
assert.equal(clampSidebarWidth(600, 1440), 380);
assert.equal(clampSplitRatio(0.95), 0.8);
assert.equal(clampSplitRatio(0.05), 0.2);
assert.equal(computeSplitDividerX(1408, 0, 0, 0.5, 8), 700);
assert.equal(computeSplitDividerX(1408, 248, 0, 0.5, 8), 824);

console.log('ux_helpers: PASS (cleanUrl, fuzzyScore, tabSwitcher, splitView, dragResize)');
