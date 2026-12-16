import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphTopology, validateWorkspaceImport } from './masteryEngine.ts';
import {
  analyzeLearningPath,
  buildTopicIndex,
  computeLearningPath,
  selectContinueLearning,
} from './learnFirst.ts';
import { buildMapPack, materializeMapPack, readMapPack } from './mapPack.ts';
import type {
  LearnFirstLink,
  ResourceNodeRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
  WorkspaceData,
} from '../types/lamca.ts';

// Subjects are optional: a Resource can sit in a Subject, or directly under its Skill.

const T = 'tab-1';
const skills: SkillNodeRecord[] = [
  { id: 'guitar', tabId: T, name: 'Guitar', createdAt: '' },
  { id: 'theory', tabId: T, name: 'Theory', createdAt: '' },
];
const subjects: SubjectNodeRecord[] = [
  { id: 'chords', tabId: T, skillId: 'guitar', name: 'Chords', createdAt: '' },
];

function resource(
  id: string,
  skillId: string,
  subjectId: string | null,
  extra: Partial<ResourceNodeRecord> = {}
): ResourceNodeRecord {
  return {
    id,
    tabId: T,
    skillId,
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

const resources: ResourceNodeRecord[] = [
  resource('Chord book', 'guitar', 'chords', { timeSpentMinutes: 30, status: 'completed' }),
  resource('Practice songs', 'guitar', null, { timeSpentMinutes: 60, status: 'in_progress' }),
  resource('Music theory course', 'theory', null),
];

test('the 3D map puts a Resource with no Subject directly under its Skill', () => {
  const topology = buildGraphTopology(skills, subjects, resources, T);
  const node = (id: string) => topology.nodes.find((n) => n.id === id)!;

  const songs = node('resource:Practice songs');
  assert.equal(songs.parentId, 'skill:guitar');
  assert.equal(songs.subjectId, undefined);
  assert.equal(songs.y3d, topology.strata3d.resourceY, 'on the Resource level like the others');
  assert.ok(
    topology.hierarchyLinks.some((l) => l.sourceId === 'skill:guitar' && l.targetId === songs.id)
  );

  const guitar = node('skill:guitar');
  assert.deepEqual(guitar.childIds, ['subject:chords', 'resource:Practice songs']);
  assert.equal(guitar.totalMinutes, 90, 'time adds up from the Subject and the Resource');
  assert.equal(guitar.totalResources, 2);
  assert.equal(guitar.completedResources, 1);

  const theory = node('skill:theory');
  assert.deepEqual(theory.childIds, ['resource:Music theory course']);
  assert.equal(topology.center.resourceCount, 3);
  assert.equal(topology.center.subjectCount, 1);
});

test('learn-first links and the path work for Resources with no Subject', () => {
  const index = buildTopicIndex(skills, subjects, resources, T);
  assert.equal(index.topics.get('resource:Practice songs')!.path, 'Guitar / Practice songs');

  // Learn Theory before Guitar: everything in Guitar waits, including Resources with no Subject.
  const links: LearnFirstLink[] = [
    { id: 'lf1', tabId: T, firstId: 'skill:theory', thenId: 'skill:guitar', createdAt: '' },
  ];
  const path = computeLearningPath(index, links);
  assert.deepEqual(
    path.map((s) => [s.resource.name, s.skillName, s.subjectName, s.state]),
    [
      ['Music theory course', 'Theory', null, 'ready'],
      ['Practice songs', 'Guitar', null, 'waiting'],
    ]
  );

  const rec = selectContinueLearning(index, links, analyzeLearningPath(index, links))!;
  assert.equal(rec.resource.name, 'Music theory course', 'what Practice songs needs comes first');
  assert.equal(rec.reason, 'first');
  assert.equal(rec.subject, null);
  assert.equal(rec.skill.name, 'Theory');
});

test('a map pack keeps Resources with no Subject, and older packs still open', () => {
  const workspace: WorkspaceData = {
    schemaVersion: 5,
    tabs: [{ id: T, name: 'Music', createdAt: '' }],
    activeTabId: T,
    skills,
    subjects,
    resources,
    learnFirstLinks: [],
    docLinks: [],
    boardDocs: [],
    docBoardPositions: {},
  };
  const pack = buildMapPack(workspace, T);
  const songs = pack.resources.find((r) => r.name === 'Practice songs')!;
  assert.equal(songs.subjectId, undefined);
  assert.equal(songs.skillId, pack.skills.find((s) => s.name === 'Guitar')!.id);

  const read = readMapPack(JSON.parse(JSON.stringify(pack)));
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.skipped, 0);
  let n = 0;
  const made = materializeMapPack(read.pack, { makeId: (p) => `${p}-${(n += 1)}`, takenMapNames: [] });
  const guitarId = made.skills.find((s) => s.name === 'Guitar')!.id;
  const madeSongs = made.resources.find((r) => r.name === 'Practice songs')!;
  assert.equal(madeSongs.subjectId, null);
  assert.equal(madeSongs.skillId, guitarId);
  const madeBook = made.resources.find((r) => r.name === 'Chord book')!;
  assert.equal(madeBook.skillId, guitarId, 'a Resource in a Subject knows its Skill too');

  const v1 = readMapPack({
    format: 'lamca-map-pack',
    formatVersion: 1,
    name: 'Old pack',
    skills: [{ id: 's', name: 'Skill' }],
    subjects: [{ id: 'u', skillId: 's', name: 'Subject' }],
    resources: [{ id: 'r', subjectId: 'u', name: 'Resource' }],
  });
  assert.ok(v1.ok && v1.pack.resources.length === 1);
});

test('maps saved by Lamca 0.3 open with every Resource still in its Subject', () => {
  const result = validateWorkspaceImport({
    schemaVersion: 3,
    tabs: [{ id: T, name: 'Main' }],
    activeTabId: T,
    skills,
    subjects,
    resources: [{ ...resource('Chord book', 'ignored', 'chords'), skillId: undefined }],
  });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.data.schemaVersion, 5);
  assert.deepEqual(result.repairs, []);
  assert.equal(result.data.resources[0].subjectId, 'chords');
  assert.equal(result.data.resources[0].skillId, 'guitar', 'its Skill comes from its Subject');

  const direct = validateWorkspaceImport({
    schemaVersion: 4,
    tabs: [{ id: T, name: 'Main' }],
    activeTabId: T,
    skills,
    subjects,
    resources,
  });
  assert.ok(direct.ok);
  if (!direct.ok) return;
  assert.deepEqual(direct.repairs, []);
  assert.deepEqual(
    direct.data.resources.map((r) => [r.id, r.skillId, r.subjectId]),
    [
      ['Chord book', 'guitar', 'chords'],
      ['Practice songs', 'guitar', null],
      ['Music theory course', 'theory', null],
    ]
  );
});
