import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLearningPath,
  buildTopicIndex,
  checkLearnFirstLink,
  computeLearnFlow,
  computeLearningPath,
  keepValidLinks,
  learnFirstCandidates,
  readLearnFirstLinks,
  selectContinueLearning,
  topicLinks,
} from './learnFirst.ts';
import { validateWorkspaceImport } from './masteryEngine.ts';
import type {
  LearnFirstLink,
  ResourceNodeRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
} from '../types/lamca.ts';

const T = 'tab-1';
const skill = (id: string, name = id): SkillNodeRecord => ({ id, tabId: T, name, createdAt: '' });
const subject = (id: string, skillId: string, name = id): SubjectNodeRecord => ({
  id,
  tabId: T,
  skillId,
  name,
  createdAt: '',
});
/** A Resource in a Subject. Its skillId only matters for Resources directly under a Skill. */
function resource(
  id: string,
  subjectId: string | null,
  extra: Partial<ResourceNodeRecord> = {}
): ResourceNodeRecord {
  return {
    id,
    tabId: T,
    skillId: '',
    subjectId,
    name: id,
    status: 'not_started',
    timeSpentMinutes: 0,
    timeLogs: [],
    links: [],
    referenceNotes: '',
    lastStudiedAt: null,
    createdAt: '',
    ...extra,
  };
}
let linkCount = 0;
const link = (firstId: string, thenId: string): LearnFirstLink => ({
  id: `lf-${(linkCount += 1)}`,
  tabId: T,
  firstId,
  thenId,
  createdAt: '',
});

/**
 * The roadmap's example: Math (Algebra, Calculus) and Physics (Mechanics, Optics), with
 * Algebra -> Calculus -> Mechanics -> Optics. Algebra is done.
 */
function exampleMap(resourceExtras: Record<string, Partial<ResourceNodeRecord>> = {}) {
  const skills = [skill('math', 'Math'), skill('physics', 'Physics')];
  const subjects = [
    subject('algebra', 'math', 'Algebra'),
    subject('calculus', 'math', 'Calculus'),
    subject('mechanics', 'physics', 'Mechanics'),
    subject('optics', 'physics', 'Optics'),
  ];
  const resources = [
    resource('alg-book', 'algebra', { status: 'completed', ...resourceExtras['alg-book'] }),
    resource('calc-course', 'calculus', resourceExtras['calc-course']),
    resource('mech-lectures', 'mechanics', resourceExtras['mech-lectures']),
    resource('optics-book', 'optics', resourceExtras['optics-book']),
  ];
  const links = [
    link('subject:algebra', 'subject:calculus'),
    link('subject:calculus', 'subject:mechanics'),
    link('subject:mechanics', 'subject:optics'),
  ];
  return { skills, subjects, resources, links, index: buildTopicIndex(skills, subjects, resources, T) };
}

test('Continue learning suggests the topic whose learn-first topics are done', () => {
  const { index, links } = exampleMap();
  const rec = selectContinueLearning(index, links)!;
  assert.equal(rec.resource.id, 'calc-course');
  assert.equal(rec.reason, 'next');

  const path = computeLearningPath(index, links);
  assert.deepEqual(
    path.map((s) => [s.resource.id, s.state]),
    [
      ['calc-course', 'ready'],
      ['mech-lectures', 'waiting'],
      ['optics-book', 'waiting'],
    ]
  );
  // Mechanics waits on Calculus even though it sits in another Skill.
  assert.deepEqual(path[1].waitingOn, ['subject:calculus']);
  assert.equal(path[1].skillName, 'Physics');
});

test('without links the path keeps map order, and a completed map falls back to review', () => {
  const { skills, subjects, resources } = exampleMap();
  const index = buildTopicIndex(skills, subjects, resources, T);
  assert.deepEqual(
    computeLearningPath(index, []).map((s) => s.resource.id),
    ['calc-course', 'mech-lectures', 'optics-book']
  );
  const allDone = resources.map((r) => ({ ...r, status: 'completed' as const }));
  allDone[2].lastStudiedAt = '2026-12-01T10:00:00.000Z';
  const rec = selectContinueLearning(buildTopicIndex(skills, subjects, allDone, T), [])!;
  assert.equal(rec.reason, 'review');
  assert.equal(rec.resource.id, 'mech-lectures');
});

test('a long chain of links is laid out in order, one Subject after another', () => {
  // 60 Subjects, each to be learned before the one above it on the map, so the path runs
  // backwards through the map. One Resource in the middle is already done.
  const pad = (i: number) => `u${String(i).padStart(2, '0')}`;
  const skills = [skill('s', 'Skill')];
  const subjects: SubjectNodeRecord[] = [];
  const resources: ResourceNodeRecord[] = [];
  const links: LearnFirstLink[] = [];
  for (let i = 0; i < 60; i += 1) {
    subjects.push(subject(pad(i), 's'));
    resources.push(resource(`${pad(i)}-a`, pad(i)));
    resources.push(resource(`${pad(i)}-b`, pad(i), { status: i === 30 ? 'completed' : 'not_started' }));
    if (i > 0) links.push(link(`subject:${pad(i)}`, `subject:${pad(i - 1)}`));
  }
  const index = buildTopicIndex(skills, subjects, resources, T);
  const expected: string[] = [];
  for (let i = 59; i >= 0; i -= 1) {
    expected.push(`${pad(i)}-a`);
    if (i !== 30) expected.push(`${pad(i)}-b`);
  }
  const analysis = analyzeLearningPath(index, links);
  assert.deepEqual(
    analysis.steps.map((s) => s.resource.id),
    expected
  );
  assert.deepEqual(
    analysis.steps.filter((s) => s.state === 'ready').map((s) => s.resource.id),
    ['u59-a', 'u59-b']
  );
  // Continue learning gives the same answer whether or not the path is passed in.
  const rec = selectContinueLearning(index, links, analysis)!;
  assert.deepEqual(rec, selectContinueLearning(index, links));
  assert.equal(rec.resource.id, 'u59-a');
  assert.equal(rec.reason, 'next');
});

test('Continue learning resumes recent work, or points to what it needs first', () => {
  // Mechanics was studied most recently, but Calculus isn't done: learn Calculus first.
  const blocked = exampleMap({
    'mech-lectures': { status: 'in_progress', lastStudiedAt: '2026-12-10T10:00:00.000Z' },
  });
  const first = selectContinueLearning(blocked.index, blocked.links)!;
  assert.equal(first.resource.id, 'calc-course');
  assert.equal(first.reason, 'first');
  assert.equal(first.forName, 'mech-lectures');

  // Calculus in progress and ready: resume it.
  const ready = exampleMap({
    'calc-course': { status: 'in_progress', lastStudiedAt: '2026-12-11T10:00:00.000Z' },
  });
  const resume = selectContinueLearning(ready.index, ready.links)!;
  assert.equal(resume.resource.id, 'calc-course');
  assert.equal(resume.reason, 'resume');
});

test('links are refused when they would make a loop, even through Skills and Subjects', () => {
  const { index, links } = exampleMap();
  const loop = checkLearnFirstLink(index, links, 'subject:optics', 'subject:algebra');
  assert.equal(loop.ok, false);
  assert.equal(!loop.ok && loop.reason, 'loop');
  assert.match(!loop.ok ? loop.message : '', /loop/);

  // Physics holds Mechanics, which needs Calculus, which needs Algebra.
  const viaSkill = checkLearnFirstLink(index, links, 'skill:physics', 'subject:algebra');
  assert.equal(!viaSkill.ok && viaSkill.reason, 'loop');

  // A topic and what holds it are on one branch.
  const inside = checkLearnFirstLink(index, links, 'skill:math', 'subject:algebra');
  assert.equal(!inside.ok && inside.reason, 'inside');
  const insideOther = checkLearnFirstLink(index, links, 'resource:alg-book', 'subject:algebra');
  assert.equal(!insideOther.ok && insideOther.reason, 'inside');

  const repeat = checkLearnFirstLink(index, links, 'subject:algebra', 'subject:calculus');
  assert.equal(!repeat.ok && repeat.reason, 'duplicate');
  const same = checkLearnFirstLink(index, links, 'subject:algebra', 'subject:algebra');
  assert.equal(!same.ok && same.reason, 'same');

  assert.equal(checkLearnFirstLink(index, links, 'subject:algebra', 'subject:optics').ok, true);
  assert.equal(checkLearnFirstLink(index, links, 'resource:alg-book', 'skill:physics').ok, true);
});

test('a loop that runs through two Skills is caught', () => {
  // a1 (in A) comes before B, so b1 (in B) can't come before A.
  const skills = [skill('A'), skill('B')];
  const subjects = [subject('a1', 'A'), subject('b1', 'B')];
  const resources = [resource('ra', 'a1'), resource('rb', 'b1')];
  const index = buildTopicIndex(skills, subjects, resources, T);
  const links = [link('subject:a1', 'skill:B')];
  const check = checkLearnFirstLink(index, links, 'subject:b1', 'skill:A');
  assert.equal(!check.ok && check.reason, 'loop');
  assert.equal(checkLearnFirstLink(index, links, 'subject:b1', 'skill:B').ok, false);
});

test('the learn-first picker marks topics that would be refused', () => {
  const { index, links } = exampleMap();
  const candidates = learnFirstCandidates(index, links, 'subject:algebra');
  assert.equal(candidates.has('subject:algebra'), false);
  assert.equal(candidates.get('skill:math'), 'inside');
  assert.equal(candidates.get('resource:alg-book'), 'inside');
  assert.equal(candidates.get('subject:calculus'), 'loop');
  assert.equal(candidates.get('skill:physics'), 'loop');
  assert.equal(candidates.get('resource:optics-book'), 'loop');

  const forOptics = learnFirstCandidates(index, links, 'subject:optics');
  assert.equal(forOptics.get('subject:mechanics'), 'linked');
  assert.equal(forOptics.get('subject:algebra'), 'ok');
  assert.equal(forOptics.get('skill:math'), 'ok');
});

test('selecting a topic highlights what it needs and what builds on it', () => {
  const { index, links } = exampleMap();
  const flow = computeLearnFlow(index, links, ['subject:calculus'])!;
  assert.deepEqual([...flow.needsLinkIds], [links[0].id]);
  assert.deepEqual(new Set(flow.buildsOnLinkIds), new Set([links[1].id, links[2].id]));
  assert.ok(flow.nodeIds.has('subject:algebra') && flow.nodeIds.has('subject:optics'));

  // A Resource inside Calculus needs what Calculus needs.
  const fromResource = computeLearnFlow(index, links, ['resource:calc-course'])!;
  assert.ok(fromResource.needsLinkIds.has(links[0].id));
  assert.ok(fromResource.buildsOnLinkIds.has(links[1].id));

  // A Skill's own inner order is not something it needs from elsewhere.
  const physics = computeLearnFlow(index, links, ['skill:physics'])!;
  assert.equal(physics.needsLinkIds.has(links[2].id), false);
  assert.equal(physics.buildsOnLinkIds.has(links[2].id), false);
  assert.ok(physics.needsLinkIds.has(links[1].id));

  assert.equal(computeLearnFlow(index, [], ['subject:calculus']), null);
});

test("a topic's panel lists its own, inherited and dependent links", () => {
  const { index, links } = exampleMap();
  const forResource = topicLinks(index, links, 'resource:calc-course');
  assert.equal(forResource.needs.length, 0);
  assert.equal(forResource.inherited.length, 1);
  assert.equal(forResource.inherited[0].topic.name, 'Algebra');
  assert.equal(forResource.inherited[0].via.name, 'Calculus');
  assert.equal(forResource.inherited[0].done, true);

  const forCalculus = topicLinks(index, links, 'subject:calculus');
  assert.deepEqual(forCalculus.needs.map((r) => r.topic.name), ['Algebra']);
  assert.deepEqual(forCalculus.buildsOn.map((r) => [r.topic.name, r.done]), [['Mechanics', false]]);
});

test('a Skill or Subject with no Resources never counts as done', () => {
  const skills = [skill('math', 'Math')];
  const subjects = [subject('empty', 'math', 'Empty'), subject('calc', 'math', 'Calc')];
  const resources = [resource('calc-1', 'calc'), resource('calc-2', 'calc')];
  const index = buildTopicIndex(skills, subjects, resources, T);
  const links = [link('subject:empty', 'resource:calc-2')];
  const path = computeLearningPath(index, links);
  assert.deepEqual(path.map((s) => [s.resource.id, s.state]), [
    ['calc-1', 'ready'],
    ['calc-2', 'waiting'],
  ]);
  assert.equal(selectContinueLearning(index, links)!.resource.id, 'calc-1');
});

test('saved links are checked: missing topics, other maps, repeats and loops are dropped', () => {
  const { skills, subjects, resources } = exampleMap();
  const other: SkillNodeRecord = { id: 'other', tabId: 'tab-2', name: 'Other', createdAt: '' };
  const { links, dropped } = readLearnFirstLinks(
    [
      { id: 'a', firstId: 'subject:algebra', thenId: 'subject:calculus' },
      { id: 'b', firstId: 'subject:calculus', thenId: 'subject:algebra' }, // loop
      { id: 'c', firstId: 'subject:algebra', thenId: 'subject:calculus' }, // repeat
      { id: 'd', firstId: 'subject:gone', thenId: 'subject:calculus' }, // missing
      { id: 'e', firstId: 'skill:other', thenId: 'subject:calculus' }, // another map
      { id: 'f', firstId: 'skill:math', thenId: 'subject:algebra' }, // inside
      'not a link',
      { id: 'a', firstId: 'subject:mechanics', thenId: 'subject:optics' }, // repeated id
    ],
    { skills: [...skills, other], subjects, resources }
  );
  assert.equal(dropped, 6);
  assert.deepEqual(
    links.map((l) => [l.firstId, l.thenId, l.tabId]),
    [
      ['subject:algebra', 'subject:calculus', T],
      ['subject:mechanics', 'subject:optics', T],
    ]
  );
  assert.notEqual(links[0].id, links[1].id);

  const kept = keepValidLinks(buildTopicIndex(skills, subjects, resources, T), [
    link('subject:algebra', 'subject:calculus'),
    { ...link('subject:algebra', 'subject:optics'), tabId: 'tab-2' },
  ]);
  assert.equal(kept.links.length, 1);
  assert.equal(kept.dropped, 1);
});

test('workspaces from before links still open, and links survive a save and load', () => {
  const { skills, subjects, resources, links } = exampleMap();
  const v2 = validateWorkspaceImport({
    schemaVersion: 2,
    tabs: [{ id: T, name: 'Main' }],
    activeTabId: T,
    skills,
    subjects,
    resources,
  });
  assert.ok(v2.ok);
  assert.equal(v2.ok && v2.data.schemaVersion, 5);
  assert.deepEqual(v2.ok && v2.data.learnFirstLinks, []);

  const v3 = validateWorkspaceImport(
    JSON.parse(
      JSON.stringify({
        schemaVersion: 3,
        tabs: [{ id: T, name: 'Main' }],
        activeTabId: T,
        skills,
        subjects,
        resources,
        learnFirstLinks: [...links, link('subject:optics', 'subject:algebra')],
      })
    )
  );
  assert.ok(v3.ok);
  if (!v3.ok) return;
  assert.deepEqual(
    v3.data.learnFirstLinks.map((l) => l.id),
    links.map((l) => l.id)
  );
  assert.equal(v3.repairs.length, 1);
  assert.match(v3.repairs[0], /learn-first link/);

  const newer = validateWorkspaceImport({ schemaVersion: 6, tabs: [] });
  assert.equal(!newer.ok && newer.newerVersion, true);
});
