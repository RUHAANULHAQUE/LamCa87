import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

// A pretend desktop app with nothing in settings.json yet, and what Lamca 0.2 left in the
// window's own storage.
let settingsFile: string | null = null;
const writes: string[] = [];
const oldStorage = new Map<string, string>([
  ['lamca.tutorialSeen.v2', '1'],
  ['strata_active_timer_v1', JSON.stringify({ resourceId: 'r1', tabId: 't1', mode: 'stopwatch' })],
]);
(globalThis as unknown as { window: unknown }).window = {
  lamca: {
    isDesktop: true,
    loadSettings: () => settingsFile,
    saveSettingsSync: (json: string) => {
      settingsFile = json;
      writes.push(json);
    },
  },
  localStorage: {
    getItem: (key: string) => oldStorage.get(key) ?? null,
    removeItem: (key: string) => oldStorage.delete(key),
  },
};

mock.timers.enable({ apis: ['setTimeout'] });
const settings = await import('./settings.ts');

test('settings from Lamca 0.2 move into settings.json once, and leave the old storage', () => {
  const loaded = settings.getSettings();
  assert.deepEqual(loaded.timer, { resourceId: 'r1', tabId: 't1', mode: 'stopwatch' });
  assert.equal(writes.length, 1, 'written to settings.json straight away');
  assert.deepEqual(JSON.parse(settingsFile!).timer, loaded.timer);
  assert.equal(oldStorage.size, 0, 'the old copies are removed');
});

test('changes are written shortly afterwards, together', () => {
  const before = writes.length;
  settings.updateSettings({ timer: { step: 1 } });
  settings.updateSettings({ timer: null });
  assert.equal(writes.length, before, 'nothing written yet');
  mock.timers.tick(300);
  assert.equal(writes.length, before + 1, 'one write for both changes');
  assert.deepEqual(JSON.parse(settingsFile!), {
    timer: null,
    theme: 'paper',
    hideTimerClock: false,
    recallEnabled: true,
  });
});

test('a change still waiting is written when the window closes', () => {
  settings.updateSettings({ timer: { step: 4 } });
  settings.flushSettings();
  assert.deepEqual(JSON.parse(settingsFile!).timer, { step: 4 });
  const before = writes.length;
  mock.timers.tick(300);
  assert.equal(writes.length, before, 'not written a second time');
});

test('a change asked for "now" is written at once', () => {
  settings.updateSettings({ timer: { step: 5 } }, { now: true });
  assert.deepEqual(JSON.parse(settingsFile!).timer, { step: 5 });
});
