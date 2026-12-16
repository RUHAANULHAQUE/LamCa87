import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHistory,
  MERGE_WINDOW_MS,
  recordEntry,
  takeRedo,
  takeUndo,
  type HistoryEntry,
} from './history.ts';

function snap(label: string, before: number, after: number, at: number, mergeKey?: string) {
  return { kind: 'snapshot' as const, label, before, after, at, mergeKey };
}

test('undo and redo walk back and forward through snapshot changes', () => {
  let h = createHistory<number>();
  h = recordEntry(h, snap('a', 0, 1, 1000));
  h = recordEntry(h, snap('b', 1, 2, 2000));

  const u1 = takeUndo(h);
  assert.ok(u1);
  assert.equal(u1.entry.label, 'b');
  assert.equal((u1.entry as { before: number }).before, 1);
  h = u1.state;

  const u2 = takeUndo(h);
  assert.ok(u2);
  assert.equal(u2.entry.label, 'a');
  h = u2.state;
  assert.equal(takeUndo(h), null);

  const r1 = takeRedo(h);
  assert.ok(r1);
  assert.equal(r1.entry.label, 'a');
  assert.equal((r1.entry as { after: number }).after, 1);
  h = r1.state;
  assert.equal(h.past.length, 1);
  assert.equal(h.future.length, 1);
});

test('a new change clears the redo stack', () => {
  let h = createHistory<number>();
  h = recordEntry(h, snap('a', 0, 1, 1000));
  h = takeUndo(h)!.state;
  assert.equal(h.future.length, 1);
  h = recordEntry(h, snap('b', 0, 5, 3000));
  assert.equal(h.future.length, 0);
  assert.equal(takeRedo(h), null);
});

test('typing with the same merge key inside the window becomes one undo step', () => {
  let h = createHistory<string>();
  h = recordEntry(h, { kind: 'snapshot', label: 'Edit notes', before: '', after: 'h', at: 1000, mergeKey: 'notes:r1' });
  h = recordEntry(h, { kind: 'snapshot', label: 'Edit notes', before: 'h', after: 'hi', at: 1000 + MERGE_WINDOW_MS - 1, mergeKey: 'notes:r1' });
  assert.equal(h.past.length, 1);
  const only = h.past[0] as { before: string; after: string };
  assert.equal(only.before, '');
  assert.equal(only.after, 'hi');

  // A pause longer than the window starts a new step.
  h = recordEntry(h, { kind: 'snapshot', label: 'Edit notes', before: 'hi', after: 'hi!', at: 1000 + 3 * MERGE_WINDOW_MS, mergeKey: 'notes:r1' });
  assert.equal(h.past.length, 2);

  // A different key never merges.
  h = recordEntry(h, { kind: 'snapshot', label: 'Edit notes', before: 'x', after: 'y', at: 1000 + 3 * MERGE_WINDOW_MS + 1, mergeKey: 'notes:r2' });
  assert.equal(h.past.length, 3);
});

test('history keeps only the newest entries up to the limit', () => {
  let h = createHistory<number>();
  for (let i = 0; i < 10; i += 1) {
    h = recordEntry(h, snap(`c${i}`, i, i + 1, i * 10_000), 4);
  }
  assert.equal(h.past.length, 4);
  assert.deepEqual(
    h.past.map((e) => e.label),
    ['c6', 'c7', 'c8', 'c9']
  );
});

test('external entries sit in the same history as snapshot changes', () => {
  const calls: string[] = [];
  const external: HistoryEntry<number> = {
    kind: 'external',
    label: 'Attached PDF',
    undo: () => {
      calls.push('undo');
    },
    redo: () => {
      calls.push('redo');
    },
  };
  let h = createHistory<number>();
  h = recordEntry(h, snap('a', 0, 1, 1000));
  h = recordEntry(h, external);
  const u = takeUndo(h);
  assert.ok(u);
  assert.equal(u.entry.kind, 'external');
  if (u.entry.kind === 'external') u.entry.undo();
  assert.deepEqual(calls, ['undo']);
});
