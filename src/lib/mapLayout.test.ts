import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ResourceNodeRecord, SkillNodeRecord, SubjectNodeRecord } from '../types/lamca';
import { buildGraphTopology, planTierRings, spreadAngles } from './masteryEngine.ts';

const now = '2026-12-14T00:00:00.000Z';

/** A map with `sizes[s][j]` Resources in Subject j of Skill s. */
function makeMap(sizes: number[][]) {
  const skills: SkillNodeRecord[] = [];
  const subjects: SubjectNodeRecord[] = [];
  const resources: ResourceNodeRecord[] = [];
  sizes.forEach((subjectSizes, s) => {
    skills.push({ id: `sk${s}`, tabId: 't', name: `Skill ${String(s).padStart(2, '0')}`, createdAt: now } as SkillNodeRecord);
    subjectSizes.forEach((count, j) => {
      const id = `su${s}-${j}`;
      subjects.push({ id, tabId: 't', skillId: `sk${s}`, name: `Subject ${String(j).padStart(2, '0')}`, createdAt: now } as SubjectNodeRecord);
      for (let r = 0; r < count; r += 1) {
        resources.push({
          id: `r${s}-${j}-${r}`,
          tabId: 't',
          skillId: `sk${s}`,
          subjectId: id,
          name: `Resource ${String(r).padStart(2, '0')}`,
          status: 'not_started',
          timeSpentMinutes: 0,
          timeLogs: [],
          links: [],
          referenceNotes: '',
          lastStudiedAt: null,
          createdAt: now,
        } as ResourceNodeRecord);
      }
    });
  });
  return buildGraphTopology(skills, subjects, resources, 't');
}

function closestPair(points: Array<{ x3d: number; z3d: number }>): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      best = Math.min(best, Math.hypot(points[i].x3d - points[j].x3d, points[i].z3d - points[j].z3d));
    }
  }
  return best;
}

test('a tier stays one ring while it fits, then adds rings', () => {
  const small = planTierRings(12, 3.2, 10, 24, 3.2);
  assert.equal(small.rings, 1);
  assert.equal(small.baseRadius, 10, 'a small tier keeps its minimum radius');

  const big = planTierRings(300, 3.2, 20, 24, 3.2);
  assert.equal(big.rings, 7);
  assert.equal(big.slots, 301, 'one empty place, so all 7 rings hold 43');
  assert.ok(big.outerRadius < 45, `300 Resources fit within radius 45 (got ${big.outerRadius})`);
  // Neighbours on a ring are 7 places apart, all the way round.
  assert.ok((2 * Math.PI * big.baseRadius * big.rings) / big.slots >= 3.2 - 0.01);
});

test('spreading angles keeps their order and moves them as little as needed', () => {
  const already = [0, 1, 2, 3];
  assert.deepEqual(spreadAngles(already, 0.5), already, 'well spaced angles do not move');

  const bunched = spreadAngles([1, 1, 1], 0.2);
  assert.ok(Math.abs(bunched[0] - 0.8) < 1e-9 && Math.abs(bunched[1] - 1) < 1e-9 && Math.abs(bunched[2] - 1.2) < 1e-9);

  // Bunched across the start of the circle: neighbours end up at least the gap apart.
  const TAU = 2 * Math.PI;
  const around = spreadAngles([-1.5, -1.5, -1.49, 4.6, 4.7], 0.3);
  const sorted = around.map((a) => ((a % TAU) + TAU) % TAU).sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i += 1) {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + TAU;
    assert.ok(next - sorted[i] >= 0.3 - 1e-9, `gap ${next - sorted[i]} at ${i}`);
  }
});

test('small maps keep the layout they had before', () => {
  const topo = makeMap([[2, 1], [3]]);
  const r = topo.strata3d;
  const near = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be ${expected}`);
  near(r.skillRadius, 3.8);
  near(r.subjectRadius, 7.2);
  near(r.resourceRadius, 11);
  for (const node of topo.nodes.filter((n) => n.tier === 'resource')) {
    assert.ok(Math.abs(Math.hypot(node.x3d, node.z3d) - 11) < 0.01, 'every Resource on one ring');
  }
});

test('a map of 300 Resources is compact and nothing overlaps', () => {
  // 12 Skills with Subjects of very different sizes, 300 Resources in all.
  const pattern = [1, 15, 1, 1, 6, 2, 1, 3];
  const sizes: number[][] = [];
  let total = 0;
  for (let s = 0; s < 12; s += 1) {
    const skill: number[] = [];
    for (let j = 0; j < 4 && total < 300; j += 1) {
      const count = Math.min(pattern[(s * 4 + j) % pattern.length], 300 - total);
      skill.push(count);
      total += count;
    }
    sizes.push(skill);
  }
  while (total < 300) {
    sizes[0].push(Math.min(10, 300 - total));
    total += Math.min(10, 300 - total);
  }
  const topo = makeMap(sizes);
  const resources = topo.nodes.filter((n) => n.tier === 'resource');
  const subjects = topo.nodes.filter((n) => n.tier === 'subject');
  const skills = topo.nodes.filter((n) => n.tier === 'skill');
  assert.equal(resources.length, 300);

  assert.ok(topo.strata3d.resourceRadius < 55, `outer radius ${topo.strata3d.resourceRadius} (was 153 before)`);
  assert.ok(closestPair(resources) >= 3.0, `Resources ${closestPair(resources)} apart`);
  assert.ok(closestPair(subjects) >= 2.9, `Subjects ${closestPair(subjects)} apart`);
  assert.ok(closestPair(skills) >= 2.9, `Skills ${closestPair(skills)} apart`);
});
