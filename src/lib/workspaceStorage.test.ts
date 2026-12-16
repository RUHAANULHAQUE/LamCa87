import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkspaceData } from '../types/lamca';

// A pretend desktop app, in place before the save module loads.
const saved: string[] = [];
const savedOnClose: string[] = [];
let failWith: Error | null = null;
const listeners = new Map<string, Array<() => void>>();
(globalThis as unknown as { window: unknown }).window = {
  lamca: {
    isDesktop: true,
    saveWorkspace: async (json: string) => {
      if (failWith) throw failWith;
      saved.push(json);
    },
    saveWorkspaceSync: (json: string) => {
      savedOnClose.push(json);
    },
  },
  dispatchEvent: (event: Event) => {
    for (const listener of listeners.get(event.type) ?? []) listener();
    return true;
  },
};

mock.timers.enable({ apis: ['setTimeout'] });
const storage = await import('./workspaceStorage.ts');

const problems: Array<string | null> = [];
storage.onSaveProblemChange((problem) => problems.push(problem));

const settle = () => new Promise((resolve) => setImmediate(resolve));
const workspace = (name: string) => ({ tabs: [{ name }] }) as unknown as WorkspaceData;
const lastSavedName = () => JSON.parse(saved[saved.length - 1]).tabs[0].name;

test('save errors are put in plain words', () => {
  assert.equal(storage.describeSaveError(new Error("ENOSPC: no space left on device, open 'x'")), 'the disk is full');
  assert.equal(
    storage.describeSaveError(new Error("Error invoking remote method 'workspace:save': Error: EACCES: permission denied")),
    'Lamca is not allowed to write to its data folder'
  );
  assert.equal(
    storage.describeSaveError(new Error("Error invoking remote method 'workspace:save': Error: EISDIR: illegal operation")),
    'of an error: EISDIR: illegal operation'
  );
});

test('a failed save is reported, tried again, and the report clears once it works', async () => {
  failWith = new Error('ENOSPC: no space left on device');
  storage.scheduleWorkspaceSave(workspace('one'));
  mock.timers.tick(300);
  await settle();
  assert.equal(problems.at(-1), 'the disk is full');
  assert.equal(saved.length, 0);

  failWith = null;
  mock.timers.tick(15_000);
  await settle();
  assert.equal(lastSavedName(), 'one');
  assert.equal(problems.at(-1), null);
});

test('a retry never writes over a newer save', async () => {
  failWith = new Error('ENOSPC: no space left on device');
  storage.scheduleWorkspaceSave(workspace('old'));
  mock.timers.tick(300);
  await settle();
  assert.equal(problems.at(-1), 'the disk is full');

  failWith = null;
  storage.scheduleWorkspaceSave(workspace('new'));
  mock.timers.tick(300);
  await settle();
  assert.equal(lastSavedName(), 'new');
  mock.timers.tick(15_000);
  await settle();
  assert.equal(lastSavedName(), 'new', 'the older failed save must not be retried');
  assert.equal(problems.at(-1), null);
});

test('closing the window saves edits that were still being typed', () => {
  // Notes wait for a pause in typing. On close they are handed over before the final save.
  listeners.set(storage.FLUSH_EDITS_EVENT, [() => storage.scheduleWorkspaceSave(workspace('with notes'))]);
  storage.flushWorkspaceSave();
  assert.equal(JSON.parse(savedOnClose.at(-1)!).tabs[0].name, 'with notes');
  listeners.clear();
});

test('closing the window tries a failed save once more', async () => {
  failWith = new Error('ENOSPC: no space left on device');
  storage.scheduleWorkspaceSave(workspace('failed before closing'));
  mock.timers.tick(300);
  await settle();
  assert.equal(problems.at(-1), 'the disk is full');
  failWith = null;
  storage.flushWorkspaceSave();
  assert.equal(JSON.parse(savedOnClose.at(-1)!).tabs[0].name, 'failed before closing');
  // Nothing is left to retry afterwards.
  const savesBefore = saved.length;
  mock.timers.tick(15_000);
  await settle();
  assert.equal(saved.length, savesBefore);
});
