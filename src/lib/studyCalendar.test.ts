import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarMonth,
  computeCalendarMonthStats,
  inferEffortFromMinutes,
  nextEffortLevel,
  resolveLogEffort,
} from './studyCalendar.ts';
import type { ResourceNodeRecord, SkillNodeRecord, SubjectNodeRecord } from '../types/lamca';

test('inferEffortFromMinutes maps duration buckets cleanly', () => {
  assert.equal(inferEffortFromMinutes(0), 'light');
  assert.equal(inferEffortFromMinutes(15), 'light');
  assert.equal(inferEffortFromMinutes(19), 'light');
  assert.equal(inferEffortFromMinutes(20), 'steady');
  assert.equal(inferEffortFromMinutes(50), 'steady');
  assert.equal(inferEffortFromMinutes(51), 'deep');
  assert.equal(inferEffortFromMinutes(90), 'deep');
});

test('resolveLogEffort respects explicit 1-tap tag and falls back to duration', () => {
  assert.equal(resolveLogEffort({ durationMinutes: 10 }), 'light');
  assert.equal(resolveLogEffort({ durationMinutes: 10, effort: 'deep' }), 'deep');
  assert.equal(resolveLogEffort({ durationMinutes: 65, effort: 'light' }), 'light');
  assert.equal(nextEffortLevel('light'), 'steady');
  assert.equal(nextEffortLevel('steady'), 'deep');
  assert.equal(nextEffortLevel('deep'), 'light');
});

test('buildCalendarMonth groups sessions by local day, computes effort, and preserves docContext', () => {
  const skills: SkillNodeRecord[] = [
    { id: 'sk-1', tabId: 'tab-1', name: 'Biology', createdAt: '2026-05-01T09:00:00.000Z' },
  ];
  const subjects: SubjectNodeRecord[] = [
    { id: 'sub-1', tabId: 'tab-1', skillId: 'sk-1', name: 'Cells', createdAt: '2026-05-01T09:00:00.000Z' },
  ];
  const day5 = new Date(2026, 4, 5, 14, 0, 0).toISOString();
  const day5Evening = new Date(2026, 4, 5, 19, 30, 0).toISOString();
  const day12 = new Date(2026, 4, 12, 11, 15, 0).toISOString();

  const resources: ResourceNodeRecord[] = [
    {
      id: 'res-1',
      tabId: 'tab-1',
      skillId: 'sk-1',
      subjectId: 'sub-1',
      name: 'Cell Respiration PDF',
      status: 'in_progress',
      timeSpentMinutes: 75,
      timeLogs: [
        {
          id: 'log-1',
          timestamp: day5,
          durationMinutes: 25,
          source: 'timer',
          docContext: { docId: 'pdf-bio', docTitle: 'biology-notes.pdf', pageNumber: 14 },
        },
        {
          id: 'log-2',
          timestamp: day5Evening,
          durationMinutes: 35,
          source: 'stopwatch',
          effort: 'deep',
          note: 'Finished pathway diagram',
        },
        {
          id: 'log-3',
          timestamp: day12,
          durationMinutes: 15,
          source: 'manual',
        },
      ],
      links: [],
      referenceNotes: '',
      lastStudiedAt: day12,
      createdAt: '2026-05-01T09:00:00.000Z',
    },
  ];

  const today = new Date(2026, 4, 12, 12, 0, 0);
  const cells = buildCalendarMonth(skills, subjects, resources, 'tab-1', 2026, 4, today);
  assert.equal(cells.length, 42);

  const cell5 = cells.find((c) => c.dateKey === '2026-05-05');
  assert.ok(cell5);
  assert.equal(cell5.totalMinutes, 60);
  assert.equal(cell5.sessionCount, 2);
  assert.equal(cell5.effort, 'deep');
  assert.equal(cell5.sessions[1].docContext?.docId, 'pdf-bio');
  assert.equal(cell5.sessions[1].docContext?.pageNumber, 14);

  const cell12 = cells.find((c) => c.dateKey === '2026-05-12');
  assert.ok(cell12);
  assert.equal(cell12.isToday, true);
  assert.equal(cell12.totalMinutes, 15);
  assert.equal(cell12.effort, 'light');

  const stats = computeCalendarMonthStats(cells);
  assert.equal(stats.totalMinutes, 75);
  assert.equal(stats.activeDays, 2);
  assert.equal(stats.deepDays, 1);
  assert.equal(stats.lightDays, 1);
  assert.equal(stats.steadyDays, 0);
});
