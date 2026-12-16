import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyResourceTimeLog,
  assignUniqueNodeColors,
  buildGraphTopology,
  computeWeeklyCadence,
  exportResourceToMarkdown,
  formatClockHMS,
  formatDuration,
  getGraphNeighborhood,
  inferLinkKind,
  makeResourceNodeId,
  makeSkillNodeId,
  makeSubjectNodeId,
  normalizeExternalUrl,
  searchGraphItems,
  validateWorkspaceImport,
} from './masteryEngine.ts';
import { buildTopicIndex, selectContinueLearning } from './learnFirst.ts';
import type {
  ResourceNodeRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
} from '../types/lamca.ts';

function sampleHierarchy(): {
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
} {
  const now = '2026-12-14T10:00:00.000Z';
  const skills: SkillNodeRecord[] = [
    { id: 'sk-1', tabId: 'tab-1', name: 'Consensus Systems', createdAt: now },
    { id: 'sk-2', tabId: 'tab-1', name: 'Storage Internals', createdAt: now },
  ];
  const subjects: SubjectNodeRecord[] = [
    { id: 'sub-1', tabId: 'tab-1', skillId: 'sk-1', name: 'Raft Protocol', createdAt: now },
    { id: 'sub-2', tabId: 'tab-1', skillId: 'sk-1', name: 'Paxos Variants', createdAt: now },
    { id: 'sub-3', tabId: 'tab-1', skillId: 'sk-2', name: 'LSM-Trees', createdAt: now },
  ];
  const resources: ResourceNodeRecord[] = [
    {
      id: 'res-1',
      tabId: 'tab-1',
      skillId: 'sk-1',
      subjectId: 'sub-1',
      name: 'Ongaro Raft Thesis',
      status: 'in_progress',
      timeSpentMinutes: 135,
      timeLogs: [
        { id: 'l1', timestamp: '2026-12-13T10:00:00.000Z', durationMinutes: 90, source: 'timer' },
        { id: 'l2', timestamp: '2026-12-14T08:00:00.000Z', durationMinutes: 45, source: 'manual' },
      ],
      links: [{ id: 'k1', title: 'Raft Paper', url: 'https://raft.github.io', kind: 'docs' }],
      referenceNotes: 'Leader completeness invariant.',
      lastStudiedAt: '2026-12-14T08:00:00.000Z',
      createdAt: now,
    },
    {
      id: 'res-2',
      tabId: 'tab-1',
      skillId: 'sk-1',
      subjectId: 'sub-1',
      name: 'PreVote Extension',
      status: 'completed',
      timeSpentMinutes: 90,
      timeLogs: [
        { id: 'l3', timestamp: '2026-12-10T10:00:00.000Z', durationMinutes: 90, source: 'timer' },
      ],
      links: [],
      referenceNotes: '',
      lastStudiedAt: '2026-12-10T10:00:00.000Z',
      createdAt: now,
    },
    {
      id: 'res-3',
      tabId: 'tab-1',
      skillId: 'sk-1',
      subjectId: 'sub-2',
      name: 'Lamport Paxos Paper',
      status: 'not_started',
      timeSpentMinutes: 0,
      timeLogs: [],
      links: [],
      referenceNotes: '',
      lastStudiedAt: null,
      createdAt: now,
    },
    {
      id: 'res-4',
      tabId: 'tab-1',
      skillId: 'sk-2',
      subjectId: 'sub-3',
      name: 'RocksDB Compaction Guide',
      status: 'in_progress',
      timeSpentMinutes: 120,
      timeLogs: [
        { id: 'l4', timestamp: '2026-12-12T10:00:00.000Z', durationMinutes: 120, source: 'stopwatch' },
      ],
      links: [],
      referenceNotes: '',
      lastStudiedAt: '2026-12-12T10:00:00.000Z',
      createdAt: now,
    },
  ];
  return { skills, subjects, resources };
}

test('formatDuration and formatClockHMS format accurately', () => {
  assert.equal(formatDuration(0), '0m');
  assert.equal(formatDuration(45), '45m');
  assert.equal(formatDuration(90), '1h 30m');
  assert.equal(formatDuration(120), '2h');
  assert.equal(formatClockHMS(5400), '01:30:00');
  assert.equal(formatClockHMS(65), '00:01:05');
});

test('buildGraphTopology enforces exact time rollups, 3D Layered Strata elevations, and empty-branch safety', () => {
  const { skills, subjects, resources } = sampleHierarchy();
  // Add an empty skill to ensure author-time empty nodes never produce NaN
  skills.push({ id: 'sk-empty', tabId: 'tab-1', name: 'New Empty Skill', createdAt: '2026-12-14T10:00:00.000Z' });

  const topo = buildGraphTopology(skills, subjects, resources, 'tab-1');

  assert.equal(topo.center.totalMinutes, 345); // 135 + 90 + 0 + 120
  assert.equal(topo.center.completedResources, 1);

  const consensus = topo.nodes.find((n) => n.id === makeSkillNodeId('sk-1'))!;
  const raft = topo.nodes.find((n) => n.id === makeSubjectNodeId('sub-1'))!;
  const paxos = topo.nodes.find((n) => n.id === makeSubjectNodeId('sub-2'))!;
  const ongaro = topo.nodes.find((n) => n.id === makeResourceNodeId('res-1'))!;
  const emptySkill = topo.nodes.find((n) => n.id === makeSkillNodeId('sk-empty'))!;

  assert.equal(raft.totalMinutes, 225); // 135 + 90
  assert.equal(paxos.totalMinutes, 0);
  assert.equal(consensus.totalMinutes, raft.totalMinutes + paxos.totalMinutes);

  // Verify 3D Layered Strata vertical planes strictly descend: Hub > Skills > Subjects > Resources
  assert.ok(topo.center.y3d > consensus.y3d);
  assert.ok(consensus.y3d > raft.y3d);
  assert.ok(raft.y3d > ongaro.y3d);

  // Verify empty skill has finite 3D coordinates
  assert.ok(Number.isFinite(emptySkill.x3d) && Number.isFinite(emptySkill.z3d));
});

test('every Skill, Subject, and Resource receives a unique auto-assigned color', () => {
  const { skills, subjects, resources } = sampleHierarchy();
  const topo = buildGraphTopology(skills, subjects, resources, 'tab-1');
  const colors = topo.nodes.map((n) => n.color);
  assert.equal(new Set(colors).size, topo.nodes.length);

  const map2 = assignUniqueNodeColors(['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(new Set(map2.values()).size, 6);
});

test('applyResourceTimeLog increments Resource, Subject, Skill, and auto-advances status from not_started', () => {
  const { skills, subjects, resources } = sampleHierarchy();
  const updated = applyResourceTimeLog(
    resources,
    'res-3',
    40,
    'stopwatch',
    'Read Paxos Made Simple',
    '2026-12-14T11:00:00.000Z',
    'tlog-new'
  );

  const res3 = updated.find((r) => r.id === 'res-3')!;
  assert.equal(res3.timeSpentMinutes, 40);
  assert.equal(res3.status, 'in_progress');
  assert.equal(res3.lastStudiedAt, '2026-12-14T11:00:00.000Z');

  const topo = buildGraphTopology(skills, subjects, updated, 'tab-1');
  assert.equal(topo.center.totalMinutes, 385);
  assert.equal(topo.nodes.find((n) => n.id === makeSubjectNodeId('sub-2'))!.totalMinutes, 40);
  assert.equal(topo.nodes.find((n) => n.id === makeSkillNodeId('sk-1'))!.totalMinutes, 265);
});

test('computeWeeklyCadence and selectContinueLearning guide the learner accurately', () => {
  const { skills, subjects, resources } = sampleHierarchy();
  const cadence = computeWeeklyCadence(resources, new Date('2026-12-14T12:00:00.000Z'));

  assert.equal(cadence.days.length, 7);
  assert.equal(cadence.thisWeekMinutes, 345);
  assert.equal(cadence.activeDays, 4);
  assert.equal(cadence.maxDayMinutes, 120);

  const rec = selectContinueLearning(buildTopicIndex(skills, subjects, resources, 'tab-1'), [])!;
  assert.equal(rec.resource.id, 'res-1'); // Most recently studied in_progress
  assert.equal(rec.reason, 'resume');
});

test('lineage spotlight, search, and external URL helpers work cleanly', () => {
  const { skills, subjects, resources } = sampleHierarchy();
  const topo = buildGraphTopology(skills, subjects, resources, 'tab-1');

  const hood = getGraphNeighborhood(topo, [makeResourceNodeId('res-1')]);
  assert.ok(hood.nodeIds.has(makeSkillNodeId('sk-1')));
  assert.ok(hood.nodeIds.has(makeSubjectNodeId('sub-1')));
  assert.ok(hood.nodeIds.has(makeResourceNodeId('res-1')));
  assert.ok(!hood.nodeIds.has(makeSkillNodeId('sk-2')));

  const hits = searchGraphItems(topo, 'raft');
  assert.ok(hits.some((h) => h.label === 'Raft Protocol'));
  assert.ok(hits.some((h) => h.label === 'Ongaro Raft Thesis'));

  assert.equal(normalizeExternalUrl('youtube.com/watch?v=123'), 'https://youtube.com/watch?v=123');
  assert.equal(inferLinkKind('https://youtube.com/watch?v=123'), 'video');
  assert.equal(inferLinkKind('https://github.com/etcd-io/raft'), 'repo');
  assert.equal(normalizeExternalUrl('javascript:alert(1)'), null);
});

test('exportResourceToMarkdown and validateWorkspaceImport handle both v2 and legacy v1 backups', () => {
  const { skills, subjects, resources } = sampleHierarchy();
  const md = exportResourceToMarkdown(resources[0], 'Consensus Systems', 'Raft Protocol');
  assert.ok(md.includes('# Ongaro Raft Thesis'));
  // Time goals are no longer shown (0.3), so the export gives the time studied only.
  assert.ok(md.includes('**Time Spent**: 2h 15m'));
  assert.ok(!md.includes('/ 4h'));
  assert.ok(md.includes('https://raft.github.io'));

  // Validate v2 roundtrip
  const v2Res = validateWorkspaceImport({
    schemaVersion: 2,
    tabs: [{ id: 'tab-1', name: 'Core', createdAt: '2026-12-14T00:00:00.000Z' }],
    activeTabId: 'tab-1',
    skills,
    subjects,
    resources,
  });
  assert.equal(v2Res.ok, true);
  if (v2Res.ok) {
    assert.equal(v2Res.data.resources.length, 4);
  }

  // Validate legacy v1 topic migration
  const v1Res = validateWorkspaceImport({
    schemaVersion: 1,
    tabs: [{ id: 't1', name: 'Legacy Tab', createdAt: '2026-01-01T00:00:00.000Z' }],
    activeTabId: 't1',
    tasks: [
      {
        id: 'task-1',
        tabId: 't1',
        title: 'Prove Paxos',
        skill: 'Consensus',
        subject: 'Paxos',
        topic: 'Lamport Paper',
        priority: 'high',
        dueDate: '2026-12-30',
        drillCount: 2,
        checklist: [{ id: 'c1', text: 'Quorum intersection', done: true }],
        referenceNotes: 'Majority overlap.',
      },
    ],
  });
  assert.equal(v1Res.ok, true);
  if (v1Res.ok) {
    assert.equal(v1Res.data.schemaVersion, 5);
    assert.equal(v1Res.data.skills[0].name, 'Consensus');
    assert.equal(v1Res.data.subjects[0].name, 'Paxos');
    assert.equal(v1Res.data.resources[0].name, 'Lamport Paper');
    assert.equal(v1Res.data.resources[0].timeSpentMinutes, 90);
    assert.equal(v1Res.data.resources[0].status, 'in_progress');
  }
});
