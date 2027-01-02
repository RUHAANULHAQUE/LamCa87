import type {
  ResourceNodeRecord,
  SketchStroke,
  SkillNodeRecord,
  SubjectNodeRecord,
  TimeLogDocContext,
  TimeLogSource,
} from '../types/lamca';
import { clampMinutes, localDateKey, makeResourceNodeId } from './masteryEngine.ts';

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
  note?: string;
  sketchMark?: SketchStroke[];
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
  hasActivity: boolean;
  drawnMarks: SketchStroke[][];
  sessions: CalendarSessionItem[];
}

export interface CalendarMonthStats {
  totalMinutes: number;
  activeDays: number;
  sessionCount: number;
  drawnMarkCount: number;
}

/**
 * Collects all study sessions for the active map, grouped by local calendar day (`YYYY-MM-DD`).
 * Includes both timed sessions and drawn-only marks (0 minutes + sketchMark).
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
      const hasSketch = Array.isArray(log.sketchMark) && log.sketchMark.length > 0;
      if (cleanMinutes <= 0 && !hasSketch) continue;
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
        note: log.note,
        sketchMark: hasSketch ? log.sketchMark : undefined,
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
    const drawnMarks = sessions
      .map((s) => s.sketchMark)
      .filter((m): m is SketchStroke[] => Boolean(m && m.length > 0));
    cells.push({
      dateKey,
      year: d.getFullYear(),
      month: d.getMonth(),
      dayOfMonth: d.getDate(),
      isCurrentMonth: d.getFullYear() === normYear && d.getMonth() === normMonth,
      isToday: dateKey === todayKey,
      totalMinutes,
      sessionCount: sessions.length,
      hasActivity: sessions.length > 0,
      drawnMarks,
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
  let drawnMarkCount = 0;

  for (const cell of cells) {
    if (!cell.isCurrentMonth) continue;
    totalMinutes += cell.totalMinutes;
    sessionCount += cell.sessionCount;
    drawnMarkCount += cell.drawnMarks.length;
    if (cell.hasActivity) {
      activeDays += 1;
    }
  }

  return { totalMinutes, activeDays, sessionCount, drawnMarkCount };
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
