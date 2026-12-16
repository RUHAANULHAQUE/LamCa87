import type { TaxonomyTier } from '../types/lamca';

/** Every Skill, Subject and Resource is a node on the map, with an id like "subject:<id>". */
export function makeSkillNodeId(skillId: string): string {
  return `skill:${skillId}`;
}

export function makeSubjectNodeId(subjectId: string): string {
  return `subject:${subjectId}`;
}

export function makeResourceNodeId(resourceId: string): string {
  return `resource:${resourceId}`;
}

/** Splits a node id into its tier and record id, or returns null when it is not a node id. */
export function parseNodeId(nodeId: string): { tier: TaxonomyTier; entityId: string } | null {
  const sep = nodeId.indexOf(':');
  if (sep <= 0) return null;
  const tier = nodeId.slice(0, sep);
  const entityId = nodeId.slice(sep + 1);
  if (!entityId) return null;
  if (tier !== 'skill' && tier !== 'subject' && tier !== 'resource') return null;
  return { tier, entityId };
}
