import type {
  ResourceNodeRecord,
  SkillNodeRecord,
  StudyEffort,
  SubjectNodeRecord,
  TimeLogDocContext,
  TimeLogEntry,
  TimeLogSource,
} from '../types/lamca';
import { clampMinutes, localDateKey, makeResourceNodeId } from './masteryEngine.ts';

export const EFFORT_LABELS: Record<StudyEffort, string> = {
  light: 'Light',
  steady: 'Steady',
  deep: 'Deep',
};

export const EFFORT_DESCRIPTIONS: Record<StudyEffort, string> = {
  light: 'Quick skim or warm-up (< 20m)',
  steady: 'Solid focused session (20–50m)',
  deep: 'Heavy push or breakthrough (> 50m)',
};

const EFFORT_ORDER: Record<StudyEffort, number> = {
  light: 1,
  steady: 2,
  deep: 3,
};

/**
 * Automatically infers effort from study duration when the student has not tapped a custom tag.
 * - < 20m  -> light
 * - 20–50m -> steady
 * - > 50m  -> deep
 */
export function inferEffortFromMinutes(durationMinutes: number): StudyEffort {
  const mins = clampMinutes(durationMinutes);
  if (mins > 50) return 'deep';
  if (mins >= 20) return 'steady';
  return 'light';
}

/** Resolves the displayed effort for a single TimeLogEntry. */
export function resolveLogEffort(log: Pick<TimeLogEntry, 'durationMinutes' | 'effort'>): StudyEffort {
  if (log.effort === 'light' || log.effort === 'steady' || log.effort === 'deep') {
    return log.effort;
  }
  return inferEffortFromMinutes(log.durationMinutes);
}

/** Next effort level when cycling with a single tap (Light -> Steady -> Deep -> Light). */
export function nextEffortLevel(current: StudyEffort): StudyEffort {
  if (current === 'light') return 'steady';
  if (current === 'steady') return 'deep';
  return 'light';
}

export interface CalendarSessionItem {
  logId: string;
  resourceId: string;
  resourceName: string;
  subjectName: string | null;
  skillName: string;
  nodeId: string;
  timestamp: string;
  dateKey: string;
  durationMinutes: number;
  source: TimeLogSource;
  effort: StudyEffort;
  isCustomEffort: boolean;
  note?: string;
  docContext?: TimeLogDocContext;
}

export interface CalendarDayCell {
  dateKey: string;
  year: number;
  month: number; // 0-indexed (0 = Jan)
  dayOfMonth: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  totalMinutes: number;
  sessionCount: number;
  effort: StudyEffort | 'none';
  sessions: CalendarSessionItem[];
}

export interface CalendarMonthStats {
  totalMinutes: number;
  activeDays: number;
  sessionCount: number;
  deepDays: number;
  steadyDays: number;
  lightDays: number;
}

function compositeDayEffort(totalMinutes: number, sessions: CalendarSessionItem[]): StudyEffort | 'none' {
  if (sessions.length === 0 || totalMinutes <= 0) return 'none';
  const customSessions = sessions.filter((s) => s.isCustomEffort);
  if (customSessions.length === 0) {
    return inferEffortFromMinutes(totalMinutes);
  }
  const untaggedMinutes = sessions
    .filter((s) => !s.isCustomEffort)
    .reduce((sum, s) => sum + s.durationMinutes, 0);

  let best: StudyEffort = customSessions[0].effort;
  for (const s of customSessions) {
    if (EFFORT_ORDER[s.effort] > EFFORT_ORDER[best]) {
      best = s.effort;
    }
  }
  if (untaggedMinutes > 0) {
    const inferredUntagged = inferEffortFromMinutes(untaggedMinutes);
    if (EFFORT_ORDER[inferredUntagged] > EFFORT_ORDER[best]) {
      best = inferredUntagged;
    }
  }
  return best;
}

/**
 * Collects all study sessions for the active map, grouped by local calendar day (`YYYY-MM-DD`).
 */
export function collectSessionsByDate(
  skills: SkillNodeRecord[],
  subjects: SubjectNodeRecord[],
  resources: ResourceNodeRecord[],
  tabId: string
): Map<string, CalendarSessionItem[]> {
  const skillById = new Map(skills.map((s) => [s.id, s]));
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const byDate = new Map<string, CalendarSessionItem[]>();

  for (const res of resources) {
    if (res.tabId !== tabId) continue;
    const skillName = skillById.get(res.skillId)?.name ?? 'Skill';
    const subjectName = res.subjectId ? subjectById.get(res.subjectId)?.name ?? null : null;
    const nodeId = makeResourceNodeId(res.id);

    for (const log of res.timeLogs) {
      const cleanMinutes = clampMinutes(log.durationMinutes);
      if (cleanMinutes <= 0) continue;
      const when = new Date(log.timestamp);
      if (Number.isNaN(when.getTime())) continue;
      const dateKey = localDateKey(when);
      const item: CalendarSessionItem = {
        logId: log.id,
        resourceId: res.id,
        resourceName: res.name,
        subjectName,
        skillName,
        nodeId,
        timestamp: log.timestamp,
        dateKey,
        durationMinutes: cleanMinutes,
        source: log.source,
        effort: resolveLogEffort(log),
        isCustomEffort: Boolean(log.effort),
        note: log.note,
        docContext: log.docContext,
      };
      const list = byDate.get(dateKey) ?? [];
      list.push(item);
      byDate.set(dateKey, list);
    }
  }

  for (const list of byDate.values()) {
    list.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }

  return byDate;
}

/**
 * Builds a 42-day (6 rows x 7 columns, Sunday -> Saturday) calendar grid for the given local year & month.
 */
export function buildCalendarMonth(
  skills: SkillNodeRecord[],
  subjects: SubjectNodeRecord[],
  resources: ResourceNodeRecord[],
  tabId: string,
  year: number,
  month: number,
  todayDate: Date = new Date()
): CalendarDayCell[] {
  const byDate = collectSessionsByDate(skills, subjects, resources, tabId);
  const todayKey = localDateKey(todayDate);

  const firstOfMonth = new Date(year, month, 1, 12);
  const normYear = firstOfMonth.getFullYear();
  const normMonth = firstOfMonth.getMonth();
  const startWeekday = firstOfMonth.getDay(); // 0 = Sun
  const startDay = new Date(normYear, normMonth, 1 - startWeekday, 12);

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate() + i, 12);
    const dateKey = localDateKey(d);
    const sessions = byDate.get(dateKey) ?? [];
    const totalMinutes = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
    cells.push({
      dateKey,
      year: d.getFullYear(),
      month: d.getMonth(),
      dayOfMonth: d.getDate(),
      isCurrentMonth: d.getFullYear() === normYear && d.getMonth() === normMonth,
      isToday: dateKey === todayKey,
      totalMinutes,
      sessionCount: sessions.length,
      effort: compositeDayEffort(totalMinutes, sessions),
      sessions,
    });
  }

  return cells;
}

/** Summarizes study stats for only the days inside the displayed month. */
export function computeCalendarMonthStats(cells: CalendarDayCell[]): CalendarMonthStats {
  let totalMinutes = 0;
  let activeDays = 0;
  let sessionCount = 0;
  let deepDays = 0;
  let steadyDays = 0;
  let lightDays = 0;

  for (const cell of cells) {
    if (!cell.isCurrentMonth) continue;
    totalMinutes += cell.totalMinutes;
    sessionCount += cell.sessionCount;
    if (cell.totalMinutes > 0) {
      activeDays += 1;
      if (cell.effort === 'deep') deepDays += 1;
      else if (cell.effort === 'steady') steadyDays += 1;
      else if (cell.effort === 'light') lightDays += 1;
    }
  }

  return { totalMinutes, activeDays, sessionCount, deepDays, steadyDays, lightDays };
}

/** Formats YYYY-MM-DD into a human-friendly heading like "Wednesday, Dec 15". */
export function formatCalendarDayHeading(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return dateKey;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(y, m - 1, d, 12);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return dateKey;
  }
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

/** Formats year + 0-indexed month into "December 2026". */
export function formatCalendarMonthTitle(year: number, month: number): string {
  const date = new Date(year, month, 1, 12);
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
