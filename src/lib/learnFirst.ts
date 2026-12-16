/**
 * "Learn this first" links between topics, and the suggested path they create.
 *
 * A link says: learn topic `firstId` before topic `thenId`. Topics are Skills, Subjects and
 * Resources on one map. A link on a Skill or Subject covers everything inside it:
 *
 *   - "Calculus needs Algebra" means every Resource in Calculus waits until every Resource in
 *     Algebra is done.
 *   - A Skill or Subject is done when it has Resources and all of them are completed.
 *
 * Nothing is ever locked: links only shape what Continue learning suggests and what the map
 * highlights. A link that would make a loop (so that some topics could never come first) is
 * refused, including loops that run through Skills and Subjects.
 */
import type {
  ContinueLearningRecommendation,
  LearnFirstLink,
  LearnFlowHighlight,
  LearningPathStep,
  ResourceNodeRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
  TaxonomyTier,
} from '../types/lamca';
import { makeResourceNodeId, makeSkillNodeId, makeSubjectNodeId } from './nodeIds.ts';

export interface TopicInfo {
  nodeId: string;
  tier: TaxonomyTier;
  entityId: string;
  name: string;
  /** Node id of the Skill or Subject that holds this topic. */
  parentId: string | null;
  childIds: string[];
  /** "Skill / Subject / Resource", for lists. */
  path: string;
}

/** The topics of one map, in map order, with their place in the tree. */
export interface TopicIndex {
  tabId: string;
  topics: Map<string, TopicInfo>;
  /**
   * Node ids in map order: each Skill, then each of its Subjects followed by its Resources,
   * then the Skill's Resources that have no Subject.
   */
  ordered: string[];
  skills: Map<string, SkillNodeRecord>;
  subjects: Map<string, SubjectNodeRecord>;
  resources: Map<string, ResourceNodeRecord>;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** Indexes one map. The order matches the 3D map: Skills, Subjects and Resources by name. */
export function buildTopicIndex(
  skills: SkillNodeRecord[],
  subjects: SubjectNodeRecord[],
  resources: ResourceNodeRecord[],
  tabId: string
): TopicIndex {
  const index: TopicIndex = {
    tabId,
    topics: new Map(),
    ordered: [],
    skills: new Map(),
    subjects: new Map(),
    resources: new Map(),
  };
  const subjectsBySkill = groupBy(
    subjects.filter((s) => s.tabId === tabId),
    (s) => s.skillId
  );
  const tabResources = resources.filter((r) => r.tabId === tabId);
  const resourcesBySubject = groupBy(
    tabResources.filter((r) => r.subjectId !== null),
    (r) => r.subjectId!
  );
  const directResourcesBySkill = groupBy(
    tabResources.filter((r) => r.subjectId === null),
    (r) => r.skillId
  );

  const addResource = (resource: ResourceNodeRecord, parent: TopicInfo) => {
    const resourceNodeId = makeResourceNodeId(resource.id);
    parent.childIds.push(resourceNodeId);
    index.resources.set(resource.id, resource);
    index.topics.set(resourceNodeId, {
      nodeId: resourceNodeId,
      tier: 'resource',
      entityId: resource.id,
      name: resource.name,
      parentId: parent.nodeId,
      childIds: [],
      path: `${parent.path} / ${resource.name}`,
    });
    index.ordered.push(resourceNodeId);
  };

  for (const skill of skills.filter((s) => s.tabId === tabId).sort(byName)) {
    const skillNodeId = makeSkillNodeId(skill.id);
    const skillInfo: TopicInfo = {
      nodeId: skillNodeId,
      tier: 'skill',
      entityId: skill.id,
      name: skill.name,
      parentId: null,
      childIds: [],
      path: skill.name,
    };
    index.skills.set(skill.id, skill);
    index.topics.set(skillNodeId, skillInfo);
    index.ordered.push(skillNodeId);

    for (const subject of [...(subjectsBySkill.get(skill.id) ?? [])].sort(byName)) {
      const subjectNodeId = makeSubjectNodeId(subject.id);
      const subjectInfo: TopicInfo = {
        nodeId: subjectNodeId,
        tier: 'subject',
        entityId: subject.id,
        name: subject.name,
        parentId: skillNodeId,
        childIds: [],
        path: `${skill.name} / ${subject.name}`,
      };
      skillInfo.childIds.push(subjectNodeId);
      index.subjects.set(subject.id, subject);
      index.topics.set(subjectNodeId, subjectInfo);
      index.ordered.push(subjectNodeId);

      for (const resource of [...(resourcesBySubject.get(subject.id) ?? [])].sort(byName)) {
        addResource(resource, subjectInfo);
      }
    }
    // Resources with no Subject come after the Skill's Subjects, as on the 3D map.
    for (const resource of [...(directResourcesBySkill.get(skill.id) ?? [])].sort(byName)) {
      addResource(resource, skillInfo);
    }
  }
  return index;
}

// ---------- Where a topic sits in the tree ----------

/** The topic, then the Subject and Skill that hold it. */
function selfAndAncestors(index: TopicIndex, nodeId: string): string[] {
  const out: string[] = [];
  let current = index.topics.get(nodeId);
  while (current) {
    out.push(current.nodeId);
    current = current.parentId ? index.topics.get(current.parentId) : undefined;
  }
  return out;
}

/** The topic and everything inside it. */
export function selfAndDescendants(index: TopicIndex, nodeId: string): string[] {
  const out: string[] = [];
  const stack = [nodeId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const topic = index.topics.get(id);
    if (!topic) continue;
    out.push(id);
    for (let i = topic.childIds.length - 1; i >= 0; i -= 1) stack.push(topic.childIds[i]);
  }
  return out;
}

/** Everything on the same branch line as a topic: what holds it, itself, and what it holds. */
function branchOf(index: TopicIndex, nodeId: string): string[] {
  const ancestors = selfAndAncestors(index, nodeId);
  return [...ancestors.slice(1), ...selfAndDescendants(index, nodeId)];
}

/** The Skill that holds a Resource, and its Subject (null when it sits directly under the Skill). */
function holdersOf(
  index: TopicIndex,
  resourceNodeId: string
): { subject: SubjectNodeRecord | null; skill: SkillNodeRecord } {
  const parent = index.topics.get(index.topics.get(resourceNodeId)!.parentId!)!;
  if (parent.tier === 'skill') return { subject: null, skill: index.skills.get(parent.entityId)! };
  const subject = index.subjects.get(parent.entityId)!;
  return { subject, skill: index.skills.get(subject.skillId)! };
}

/** True when `innerId` sits somewhere inside `outerId`. */
export function isInside(index: TopicIndex, innerId: string, outerId: string): boolean {
  return selfAndAncestors(index, innerId).slice(1).includes(outerId);
}

/** The Resources inside a topic (a Resource is its own only Resource). */
function resourcesIn(index: TopicIndex, nodeId: string): string[] {
  return selfAndDescendants(index, nodeId).filter((id) => index.topics.get(id)?.tier === 'resource');
}

// ---------- Checking a new link ----------

export type LearnFirstCheck =
  | { ok: true }
  | {
      ok: false;
      reason: 'missing' | 'same' | 'inside' | 'duplicate' | 'loop';
      message: string;
    };

function linksByEnd(links: LearnFirstLink[], end: 'firstId' | 'thenId') {
  return groupBy(links, (l) => l[end]);
}

/**
 * Follows links forward from the branches of `startIds`: each link found waits on those
 * topics, directly or through other links. Calls `visit` for each link once; stops early when
 * `visit` returns true, and then returns true.
 */
function walkDownstream(
  index: TopicIndex,
  byFirst: Map<string, LearnFirstLink[]>,
  startIds: string[],
  visit: (link: LearnFirstLink) => boolean | void
): boolean {
  const seenNodes = new Set<string>();
  const seenLinks = new Set<string>();
  const queue: string[] = [];
  const addBranch = (nodeId: string) => {
    for (const id of branchOf(index, nodeId)) {
      if (seenNodes.has(id)) continue;
      seenNodes.add(id);
      queue.push(id);
    }
  };
  for (const id of startIds) addBranch(id);
  while (queue.length > 0) {
    const nodeId = queue.pop()!;
    for (const link of byFirst.get(nodeId) ?? []) {
      if (seenLinks.has(link.id)) continue;
      seenLinks.add(link.id);
      if (visit(link) === true) return true;
      addBranch(link.thenId);
    }
  }
  return false;
}

/**
 * Whether "learn `firstId` before `thenId`" can be added to a map's links, with a short
 * message when it can't.
 */
export function checkLearnFirstLink(
  index: TopicIndex,
  links: LearnFirstLink[],
  firstId: string,
  thenId: string
): LearnFirstCheck {
  const first = index.topics.get(firstId);
  const then = index.topics.get(thenId);
  if (!first || !then) {
    return { ok: false, reason: 'missing', message: 'That topic is no longer on this map.' };
  }
  if (firstId === thenId) {
    return { ok: false, reason: 'same', message: "A topic can't come before itself." };
  }
  if (isInside(index, thenId, firstId)) {
    return {
      ok: false,
      reason: 'inside',
      message: `"${then.name}" is inside "${first.name}", so "${first.name}" can't come before it.`,
    };
  }
  if (isInside(index, firstId, thenId)) {
    return {
      ok: false,
      reason: 'inside',
      message: `"${first.name}" is inside "${then.name}". To learn it before the rest of "${then.name}", link it to the other topics there.`,
    };
  }
  if (links.some((l) => l.firstId === firstId && l.thenId === thenId)) {
    return {
      ok: false,
      reason: 'duplicate',
      message: `"${first.name}" is already set to come before "${then.name}".`,
    };
  }
  const firstBranch = new Set(branchOf(index, firstId));
  const loops = walkDownstream(index, linksByEnd(links, 'firstId'), [thenId], (link) =>
    firstBranch.has(link.thenId)
  );
  if (loops) {
    return {
      ok: false,
      reason: 'loop',
      message: `That would make a loop: "${then.name}" already comes before "${first.name}".`,
    };
  }
  return { ok: true };
}

export type LearnFirstCandidateStatus = 'ok' | 'linked' | 'inside' | 'loop';

/**
 * For the "Learn first" picker of topic `thenId`: whether each other topic on the map can be
 * added, is already added, or would be refused (and why).
 */
export function learnFirstCandidates(
  index: TopicIndex,
  links: LearnFirstLink[],
  thenId: string
): Map<string, LearnFirstCandidateStatus> {
  const result = new Map<string, LearnFirstCandidateStatus>();
  if (!index.topics.has(thenId)) return result;
  const sameBranch = new Set(branchOf(index, thenId));
  const linked = new Set(links.filter((l) => l.thenId === thenId).map((l) => l.firstId));
  // Anything on the branch of a topic that already waits on `thenId` would close a loop.
  const loopIds = new Set<string>();
  walkDownstream(index, linksByEnd(links, 'firstId'), [thenId], (link) => {
    for (const id of branchOf(index, link.thenId)) loopIds.add(id);
  });
  for (const nodeId of index.ordered) {
    if (nodeId === thenId) continue;
    result.set(
      nodeId,
      sameBranch.has(nodeId)
        ? 'inside'
        : linked.has(nodeId)
        ? 'linked'
        : loopIds.has(nodeId)
        ? 'loop'
        : 'ok'
    );
  }
  return result;
}

/**
 * Keeps the links that still make sense for a map: both topics exist on it, they are on
 * different branches, no link repeats, and no loop. Links are kept in order, so when two
 * links clash the older one stays. Returns how many were dropped.
 */
export function keepValidLinks(
  index: TopicIndex,
  links: LearnFirstLink[]
): { links: LearnFirstLink[]; dropped: number } {
  const kept: LearnFirstLink[] = [];
  let dropped = 0;
  for (const link of links) {
    if (link.tabId !== index.tabId) {
      dropped += 1;
      continue;
    }
    if (checkLearnFirstLink(index, kept, link.firstId, link.thenId).ok) kept.push(link);
    else dropped += 1;
  }
  return { links: kept, dropped };
}

/** Keeps only the links whose two topics are both still on the map. */
export function linksBetween(links: LearnFirstLink[], nodeIds: Set<string>): LearnFirstLink[] {
  return links.filter((l) => nodeIds.has(l.firstId) && nodeIds.has(l.thenId));
}

// ---------- What a topic needs, and what builds on it ----------

/**
 * What to highlight for the focused topics: every link they need (directly, through what holds
 * them, or through what those links need in turn), and every link that builds on them.
 * Links between two topics inside a focused Skill or Subject are its own order, not what it
 * needs, so they are left out.
 */
export function computeLearnFlow(
  index: TopicIndex,
  links: LearnFirstLink[],
  focusIds: string[]
): LearnFlowHighlight | null {
  const focus = focusIds.filter((id) => index.topics.has(id));
  if (focus.length === 0 || links.length === 0) return null;
  const insideFocus = focus.map((id) => new Set(selfAndDescendants(index, id)));
  const isInternal = (link: LearnFirstLink) =>
    insideFocus.some((set) => set.has(link.firstId) && set.has(link.thenId));

  const needsLinkIds = new Set<string>();
  const buildsOnLinkIds = new Set<string>();
  const nodeIds = new Set<string>();

  const walk = (
    byEnd: Map<string, LearnFirstLink[]>,
    nextEnd: 'firstId' | 'thenId',
    into: Set<string>
  ) => {
    const seenNodes = new Set<string>();
    const queue: string[] = [];
    const addBranch = (nodeId: string) => {
      for (const id of branchOf(index, nodeId)) {
        if (seenNodes.has(id)) continue;
        seenNodes.add(id);
        queue.push(id);
      }
    };
    for (const id of focus) addBranch(id);
    while (queue.length > 0) {
      const nodeId = queue.pop()!;
      for (const link of byEnd.get(nodeId) ?? []) {
        if (into.has(link.id) || isInternal(link)) continue;
        into.add(link.id);
        nodeIds.add(link.firstId);
        nodeIds.add(link.thenId);
        addBranch(link[nextEnd]);
      }
    }
  };

  walk(linksByEnd(links, 'thenId'), 'firstId', needsLinkIds);
  walk(linksByEnd(links, 'firstId'), 'thenId', buildsOnLinkIds);
  if (needsLinkIds.size === 0 && buildsOnLinkIds.size === 0) return null;
  return { needsLinkIds, buildsOnLinkIds, nodeIds };
}

/** Whether a topic is done: a completed Resource, or a Skill or Subject whose Resources all are. */
export function isTopicDone(index: TopicIndex, nodeId: string): boolean {
  const resourceIds = resourcesIn(index, nodeId);
  if (resourceIds.length === 0) return false;
  return resourceIds.every(
    (id) => index.resources.get(index.topics.get(id)!.entityId)?.status === 'completed'
  );
}

export interface TopicLinkRow {
  link: LearnFirstLink;
  topic: TopicInfo;
  done: boolean;
}

export interface TopicLinks {
  /** Topics this one names as "learn first". */
  needs: TopicLinkRow[];
  /** Topics it needs because the Subject or Skill holding it needs them. */
  inherited: Array<TopicLinkRow & { via: TopicInfo }>;
  /** Topics that name this one as "learn first". */
  buildsOn: TopicLinkRow[];
}

/** The links of one topic, for its panel. */
export function topicLinks(index: TopicIndex, links: LearnFirstLink[], nodeId: string): TopicLinks {
  const row = (link: LearnFirstLink, otherId: string): TopicLinkRow | null => {
    const topic = index.topics.get(otherId);
    return topic ? { link, topic, done: isTopicDone(index, otherId) } : null;
  };
  const needs: TopicLinkRow[] = [];
  const inherited: Array<TopicLinkRow & { via: TopicInfo }> = [];
  const buildsOn: TopicLinkRow[] = [];
  const ancestors = selfAndAncestors(index, nodeId).slice(1);
  for (const link of links) {
    if (link.thenId === nodeId) {
      const r = row(link, link.firstId);
      if (r) needs.push(r);
    } else if (ancestors.includes(link.thenId)) {
      const r = row(link, link.firstId);
      const via = index.topics.get(link.thenId);
      if (r && via) inherited.push({ ...r, via });
    }
    if (link.firstId === nodeId) {
      const r = row(link, link.thenId);
      if (r) buildsOn.push(r);
    }
  }
  const order = new Map(index.ordered.map((id, i) => [id, i]));
  const byOrder = (a: TopicLinkRow, b: TopicLinkRow) =>
    (order.get(a.topic.nodeId) ?? 0) - (order.get(b.topic.nodeId) ?? 0);
  needs.sort(byOrder);
  inherited.sort(byOrder);
  buildsOn.sort(byOrder);
  return { needs, inherited, buildsOn };
}

// ---------- The suggested path ----------

export interface PathAnalysis {
  /** For each Resource node: the topics it waits on (its own links and those of its Subject and Skill). */
  needsOf: Map<string, string[]>;
  steps: LearningPathStep[];
}

/** Hands out numbers smallest first (a binary heap), so the path never rescans the whole map. */
function smallestFirst() {
  const heap: number[] = [];
  const swap = (i: number, j: number) => {
    const t = heap[i];
    heap[i] = heap[j];
    heap[j] = t;
  };
  return {
    get size() {
      return heap.length;
    },
    push(value: number) {
      heap.push(value);
      for (let i = heap.length - 1; i > 0; ) {
        const parent = (i - 1) >> 1;
        if (heap[parent] <= heap[i]) break;
        swap(parent, i);
        i = parent;
      }
    },
    pop(): number {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const left = 2 * i + 1;
          let smallest = i;
          if (left < heap.length && heap[left] < heap[smallest]) smallest = left;
          if (left + 1 < heap.length && heap[left + 1] < heap[smallest]) smallest = left + 1;
          if (smallest === i) break;
          swap(smallest, i);
          i = smallest;
        }
      }
      return top;
    },
  };
}

/**
 * Lays out the suggested path, and what each Resource waits on. Compute it once per change and
 * pass it to selectContinueLearning.
 */
export function analyzeLearningPath(index: TopicIndex, links: LearnFirstLink[]): PathAnalysis {
  const byThen = linksByEnd(links, 'thenId');
  const resourceNodeIds = index.ordered.filter((id) => index.topics.get(id)!.tier === 'resource');
  const recordOf = (nodeId: string) => index.resources.get(index.topics.get(nodeId)!.entityId)!;

  // What each Resource waits on, and the other way round: which Resources wait on a topic.
  const needsOf = new Map<string, string[]>();
  const neededBy = new Map<string, string[]>();
  for (const nodeId of resourceNodeIds) {
    const ids = new Set<string>();
    for (const holder of selfAndAncestors(index, nodeId)) {
      for (const link of byThen.get(holder) ?? []) ids.add(link.firstId);
    }
    needsOf.set(nodeId, [...ids]);
    for (const id of ids) {
      const list = neededBy.get(id);
      if (list) list.push(nodeId);
      else neededBy.set(id, [nodeId]);
    }
  }

  // Done-ness of every topic, kept up to date while the path is laid out.
  const total = new Map<string, number>();
  const remaining = new Map<string, number>();
  const done = new Set<string>();
  for (const nodeId of resourceNodeIds) {
    const completed = recordOf(nodeId).status === 'completed';
    if (completed) done.add(nodeId);
    for (const holder of selfAndAncestors(index, nodeId).slice(1)) {
      total.set(holder, (total.get(holder) ?? 0) + 1);
      if (!completed) remaining.set(holder, (remaining.get(holder) ?? 0) + 1);
    }
  }
  const isDone = (nodeId: string) =>
    index.topics.get(nodeId)?.tier === 'resource'
      ? done.has(nodeId)
      : (total.get(nodeId) ?? 0) > 0 && (remaining.get(nodeId) ?? 0) === 0;

  // What each unfinished Resource waits on today.
  const waitingOn = new Map<string, string[]>();
  for (const nodeId of resourceNodeIds) {
    if (!done.has(nodeId)) waitingOn.set(nodeId, needsOf.get(nodeId)!.filter((id) => !isDone(id)));
  }

  // Lay out the path: always take the unfinished Resource that comes first on the map among
  // those whose learn-first topics are done, as if each one were finished in turn.
  const stillWaiting = new Map<string, number>();
  const ready = smallestFirst();
  resourceNodeIds.forEach((nodeId, position) => {
    const waits = waitingOn.get(nodeId);
    if (!waits) return;
    stillWaiting.set(nodeId, waits.length);
    if (waits.length === 0) ready.push(position);
  });
  const position = new Map(resourceNodeIds.map((id, i) => [id, i]));
  const finishTopic = (topicId: string) => {
    for (const nodeId of neededBy.get(topicId) ?? []) {
      const left = stillWaiting.get(nodeId);
      if (left === undefined) continue;
      stillWaiting.set(nodeId, left - 1);
      if (left === 1) ready.push(position.get(nodeId)!);
    }
  };
  const order: string[] = [];
  while (ready.size > 0) {
    const nodeId = resourceNodeIds[ready.pop()];
    order.push(nodeId);
    stillWaiting.delete(nodeId);
    done.add(nodeId);
    finishTopic(nodeId);
    for (const holder of selfAndAncestors(index, nodeId).slice(1)) {
      const left = remaining.get(holder)! - 1;
      remaining.set(holder, left);
      if (left === 0) finishTopic(holder);
    }
  }
  // Anything left waits on a topic that can't be finished yet (a Skill or Subject with no
  // Resources). It goes last, in map order.
  for (const nodeId of resourceNodeIds) if (stillWaiting.has(nodeId)) order.push(nodeId);

  const steps = order.map((nodeId): LearningPathStep => {
    const { subject, skill } = holdersOf(index, nodeId);
    const waits = waitingOn.get(nodeId)!;
    return {
      nodeId,
      resource: recordOf(nodeId),
      subjectName: subject?.name ?? null,
      skillName: skill.name,
      state: waits.length === 0 ? 'ready' : 'waiting',
      waitingOn: waits,
    };
  });
  return { needsOf, steps };
}

/**
 * The suggested order for the Resources not completed yet. Each Resource comes after what it
 * needs first; otherwise the map's own order is kept.
 */
export function computeLearningPath(index: TopicIndex, links: LearnFirstLink[]): LearningPathStep[] {
  return analyzeLearningPath(index, links).steps;
}

/** Every Resource that has to be done before `resourceNodeId` can start, through any chain of links. */
function resourcesNeededBefore(
  index: TopicIndex,
  needsOf: Map<string, string[]>,
  resourceNodeId: string
): Set<string> {
  const result = new Set<string>();
  const queue = [resourceNodeId];
  while (queue.length > 0) {
    const nodeId = queue.pop()!;
    for (const firstId of needsOf.get(nodeId) ?? []) {
      for (const id of resourcesIn(index, firstId)) {
        if (result.has(id) || id === resourceNodeId) continue;
        result.add(id);
        queue.push(id);
      }
    }
  }
  return result;
}

/**
 * Picks the clearest next step for Continue learning:
 * 1. The Resource studied most recently, if what it needs first is done.
 * 2. Otherwise, the first thing it needs that can be started now.
 * 3. Another Resource in progress that is ready.
 * 4. The first Resource on the suggested path that is ready.
 * 5. If nothing is left to start, the Resource studied most recently, for review.
 */
export function selectContinueLearning(
  index: TopicIndex,
  links: LearnFirstLink[],
  analysis: PathAnalysis = analyzeLearningPath(index, links)
): ContinueLearningRecommendation | null {
  const resourceNodeIds = index.ordered.filter((id) => index.topics.get(id)!.tier === 'resource');
  if (resourceNodeIds.length === 0) return null;

  const make = (
    nodeId: string,
    reason: ContinueLearningRecommendation['reason'],
    forName?: string
  ): ContinueLearningRecommendation => {
    const resource = index.resources.get(index.topics.get(nodeId)!.entityId)!;
    const { subject, skill } = holdersOf(index, nodeId);
    return { resource, subject, skill, nodeId, reason, ...(forName ? { forName } : {}) };
  };

  const { needsOf, steps } = analysis;
  const epochOf = (iso: string | null): number => {
    if (!iso) return Number.NEGATIVE_INFINITY;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  };
  const recentFirst = (a: LearningPathStep, b: LearningPathStep) =>
    epochOf(b.resource.lastStudiedAt) - epochOf(a.resource.lastStudiedAt) ||
    b.resource.timeSpentMinutes - a.resource.timeSpentMinutes;
  const inProgress = steps.filter((s) => s.resource.status === 'in_progress').sort(recentFirst);

  const latest = inProgress[0];
  if (latest) {
    if (latest.state === 'ready') return make(latest.nodeId, 'resume');
    const needed = resourcesNeededBefore(index, needsOf, latest.nodeId);
    const first = steps.find((s) => s.state === 'ready' && needed.has(s.nodeId));
    if (first) return make(first.nodeId, 'first', latest.resource.name);
  }

  const readyInProgress = inProgress.find((s) => s.state === 'ready');
  if (readyInProgress) return make(readyInProgress.nodeId, 'resume');

  const next = steps.find((s) => s.state === 'ready');
  if (next) return make(next.nodeId, 'next');

  const recent = [...resourceNodeIds].sort((a, b) => {
    const ra = index.resources.get(index.topics.get(a)!.entityId)!;
    const rb = index.resources.get(index.topics.get(b)!.entityId)!;
    return epochOf(rb.lastStudiedAt) - epochOf(ra.lastStudiedAt);
  });
  return make(recent[0], 'review');
}

// ---------- Reading saved links ----------

/**
 * Reads the learn-first links of a saved workspace or backup. Links whose topics are missing or
 * on different maps, repeats and links that would make a loop are dropped and counted, never
 * fatal. The map a link belongs to comes from its topics.
 */
export function readLearnFirstLinks(
  raw: unknown,
  data: {
    skills: SkillNodeRecord[];
    subjects: SubjectNodeRecord[];
    resources: ResourceNodeRecord[];
  },
  nowIso: string = new Date().toISOString()
): { links: LearnFirstLink[]; dropped: number } {
  if (!Array.isArray(raw)) return { links: [], dropped: 0 };
  const tabOfNode = new Map<string, string>();
  for (const s of data.skills) tabOfNode.set(makeSkillNodeId(s.id), s.tabId);
  for (const s of data.subjects) tabOfNode.set(makeSubjectNodeId(s.id), s.tabId);
  for (const r of data.resources) tabOfNode.set(makeResourceNodeId(r.id), r.tabId);

  let dropped = 0;
  const usedIds = new Set<string>();
  const position = new Map<string, number>();
  const byTab = new Map<string, LearnFirstLink[]>();
  raw.forEach((item, i) => {
    if (!item || typeof item !== 'object') {
      dropped += 1;
      return;
    }
    const r = item as Record<string, unknown>;
    const firstId = typeof r.firstId === 'string' ? r.firstId : '';
    const thenId = typeof r.thenId === 'string' ? r.thenId : '';
    const tabId = tabOfNode.get(firstId);
    if (!tabId || tabOfNode.get(thenId) !== tabId) {
      dropped += 1;
      return;
    }
    let id = typeof r.id === 'string' && r.id.trim() ? r.id : `lf-${i}`;
    while (usedIds.has(id)) id = `${id}-x`;
    usedIds.add(id);
    position.set(id, i);
    const link: LearnFirstLink = {
      id,
      tabId,
      firstId,
      thenId,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : nowIso,
    };
    const list = byTab.get(tabId);
    if (list) list.push(link);
    else byTab.set(tabId, [link]);
  });

  const links: LearnFirstLink[] = [];
  for (const [tabId, tabLinks] of byTab) {
    const index = buildTopicIndex(data.skills, data.subjects, data.resources, tabId);
    const kept = keepValidLinks(index, tabLinks);
    dropped += kept.dropped;
    links.push(...kept.links);
  }
  links.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
  return { links, dropped };
}
