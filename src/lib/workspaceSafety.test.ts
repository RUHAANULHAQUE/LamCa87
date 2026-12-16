import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignUniqueNodeColors,
  computeWeeklyCadence,
  latestLogTimestamp,
  validateWorkspaceImport,
} from './masteryEngine.ts';
import { buildTopicIndex, selectContinueLearning } from './learnFirst.ts';
import { resolveStoredWorkspace } from './workspaceLoad.ts';
import { createHistory, recordEntry } from './history.ts';
import { pauseIfUnseen, MAX_UNSEEN_MS } from './timer.ts';
import type { ActiveTimerSession, ResourceNodeRecord } from '../types/lamca.ts';

function resource(overrides: Partial<ResourceNodeRecord> & { id: string }): ResourceNodeRecord {
  return {
    tabId: 't1',
    skillId: 'sk1',
    subjectId: 'sub1',
    name: overrides.id,
    status: 'not_started',
    timeSpentMinutes: 0,
    timeLogs: [],
    links: [],
    referenceNotes: '',
    lastStudiedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function workspace(extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 2,
    tabs: [{ id: 't1', name: 'Main' }],
    activeTabId: 't1',
    skills: [{ id: 'sk1', tabId: 't1', name: 'Music' }],
    subjects: [{ id: 'sub1', tabId: 't1', skillId: 'sk1', name: 'Chords' }],
    resources: [resource({ id: 'r1' })],
    ...extra,
  };
}

test('one damaged record is repaired instead of losing the whole workspace', () => {
  const result = validateWorkspaceImport(
    workspace({
      subjects: [
        { id: 'sub1', tabId: 't1', skillId: 'sk1', name: 'Chords' },
        { id: 'sub2', tabId: 't1', skillId: 'missing-skill', name: 'Scales' },
      ],
      resources: [
        resource({ id: 'r1' }),
        resource({ id: 'r2', subjectId: 'missing-subject' }),
        resource({ id: 'r4', subjectId: null, skillId: 'missing-skill' }),
        resource({ id: 'r1', name: 'duplicate id' }),
        { id: 'r3' }, // no name
        null,
      ],
    })
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const { data, repairs } = result;
  assert.ok(repairs.length >= 4, repairs.join('\n'));

  const recoveredSkill = data.skills.find((s) => s.name === 'Recovered')!;
  assert.ok(recoveredSkill, 'a Recovered Skill is made');
  assert.equal(data.subjects.find((s) => s.id === 'sub2')!.skillId, recoveredSkill.id);
  // A Resource whose Subject is missing stays with its Skill, directly under it.
  const r2 = data.resources.find((r) => r.id === 'r2')!;
  assert.equal(r2.subjectId, null);
  assert.equal(r2.skillId, 'sk1');
  // One whose Skill is missing too goes directly under the Recovered Skill.
  const r4 = data.resources.find((r) => r.id === 'r4')!;
  assert.equal(r4.subjectId, null);
  assert.equal(r4.skillId, recoveredSkill.id);
  assert.deepEqual(
    data.resources.map((r) => r.id),
    ['r1', 'r2', 'r4']
  );
});

test('a clean workspace loads with no repairs, and a bad activeTabId is fixed', () => {
  const clean = validateWorkspaceImport(workspace());
  assert.equal(clean.ok, true);
  if (clean.ok) assert.deepEqual(clean.repairs, []);

  const badActive = validateWorkspaceImport(workspace({ activeTabId: 'gone' }));
  assert.equal(badActive.ok, true);
  if (badActive.ok) assert.equal(badActive.data.activeTabId, 't1');
});

test('a file from a newer Lamca is refused and flagged, never repaired', () => {
  const result = validateWorkspaceImport(workspace({ schemaVersion: 6 }));
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.newerVersion, true);
});

test('resolveStoredWorkspace never turns saved data into a blank start', () => {
  assert.deepEqual(resolveStoredWorkspace([]), { kind: 'fresh' });
  assert.equal(resolveStoredWorkspace([workspace()]).kind, 'loaded');
  assert.equal(resolveStoredWorkspace([workspace({ schemaVersion: 9 })]).kind, 'newer');
  assert.equal(resolveStoredWorkspace([{ hello: 'world' }]).kind, 'unreadable');
  // With more than one candidate, the first one that can be read is used.
  assert.equal(resolveStoredWorkspace([{ junk: true }, workspace()]).kind, 'loaded');
});

test('weekly cadence counts study on the local calendar day', () => {
  const originalTz = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    // 9 PM on Dec 13 in Los Angeles is already Dec 14 in UTC.
    const lateEvening = '2026-12-14T05:00:00.000Z';
    const res = resource({
      id: 'r1',
      timeLogs: [{ id: 'l1', timestamp: lateEvening, durationMinutes: 30, source: 'manual' }],
    });
    const cadence = computeWeeklyCadence([res], new Date('2026-12-14T20:00:00.000Z'));
    const dec13 = cadence.days.find((d) => d.dateKey === '2026-12-13')!;
    const dec14 = cadence.days.find((d) => d.dateKey === '2026-12-14')!;
    assert.equal(dec13.minutes, 30);
    assert.equal(dec14.minutes, 0);
    assert.equal(cadence.days[6].dateKey, '2026-12-14');
  } finally {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  }
});

test('node colours depend only on the node, not on what else is on the map', () => {
  const before = assignUniqueNodeColors(['skill:a', 'skill:b']);
  const after = assignUniqueNodeColors(['skill:0', 'skill:a', 'skill:b', 'subject:c']);
  assert.equal(before.get('skill:a'), after.get('skill:a'));
  assert.equal(before.get('skill:b'), after.get('skill:b'));
});

test('latestLogTimestamp finds the newest log even when logs are out of order', () => {
  assert.equal(latestLogTimestamp([]), null);
  assert.equal(
    latestLogTimestamp([
      { id: 'a', timestamp: '2026-03-01T00:00:00.000Z', durationMinutes: 5, source: 'manual' },
      { id: 'b', timestamp: '2026-05-01T00:00:00.000Z', durationMinutes: 5, source: 'manual' },
      { id: 'c', timestamp: '2026-04-01T00:00:00.000Z', durationMinutes: 5, source: 'manual' },
    ]),
    '2026-05-01T00:00:00.000Z'
  );
});

test('Continue learning never suggests a completed Resource as "next"', () => {
  const ws = workspace({
    resources: [
      resource({ id: 'a-done', name: 'A done', status: 'completed' }),
      resource({ id: 'b-new', name: 'B new' }),
    ],
  });
  const rec = selectContinueLearning(
    buildTopicIndex(ws.skills as never, ws.subjects as never, ws.resources as ResourceNodeRecord[], 't1'),
    []
  )!;
  assert.equal(rec.resource.id, 'b-new');
  assert.equal(rec.reason, 'next');
});

test('a change with side effects is its own undo step, even while typing', () => {
  let history = createHistory<number>();
  history = recordEntry(history, { kind: 'snapshot', label: 'type', before: 0, after: 1, mergeKey: 'k', at: 0 });
  history = recordEntry(history, {
    kind: 'snapshot',
    label: 'delete',
    before: 1,
    after: 2,
    mergeKey: 'k',
    at: 10,
    effects: { undo: () => undefined, redo: () => undefined },
  });
  assert.equal(history.past.length, 2);
});

test('a timer left running while Lamca was closed is paused where it was last seen', () => {
  const start = 1_000_000;
  const session: ActiveTimerSession = {
    resourceId: 'r1',
    tabId: 't1',
    mode: 'stopwatch',
    presetMinutes: 90,
    accumulatedSeconds: 60,
    runningSinceMs: start,
    scratchpad: '',
    expanded: false,
    notesRevealed: false,
    startedAtIso: new Date(start).toISOString(),
    lastSeenMs: start + 10 * 60_000,
  };
  // Seen recently: unchanged.
  assert.equal(pauseIfUnseen(session, start + 10 * 60_000 + 1000), session);
  // Away for 9 hours: only the 10 watched minutes count.
  const paused = pauseIfUnseen(session, start + 9 * 60 * 60_000);
  assert.equal(paused.runningSinceMs, null);
  assert.equal(paused.accumulatedSeconds, 60 + 10 * 60);
  assert.ok((paused.pausedAfterGapMinutes ?? 0) * 60_000 > MAX_UNSEEN_MS);
});
