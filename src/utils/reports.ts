import type { Post } from "./blogTypes";

export interface WeekGroup {
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  monthKey: string;
  weekly: Post | null;
  dailies: Post[];
}

export interface MonthGroup {
  monthKey: string;
  weeks: WeekGroup[];
}

const WEEKDAY_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 返回 YYYY-MM-DD 所在周的周一（YYYY-MM-DD）。 */
export function getWeekMonday(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  const offset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - offset);
  return formatUtcDate(d);
}

/** 返回周一对应的周日（YYYY-MM-DD）。 */
export function getWeekSunday(weekMonday: string): string {
  const d = parseUtcDate(weekMonday);
  d.setUTCDate(d.getUTCDate() + 6);
  return formatUtcDate(d);
}

/** 返回 ISO 周编号，如 2026-W50。 */
export function getIsoWeekKey(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  // ISO week date: Thursday of current week determines the ISO year.
  const thursday = new Date(d.getTime());
  thursday.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const week1Mon = parseUtcDate(getWeekMonday(formatUtcDate(jan4)));
  const curMon = parseUtcDate(getWeekMonday(dateStr));
  const diffWeeks = Math.round((curMon.getTime() - week1Mon.getTime()) / (7 * 86400_000));
  const weekNo = String(diffWeeks + 1).padStart(2, "0");
  return `${isoYear}-W${weekNo}`;
}

/** 返回中文星期标签，如 "周一"。 */
export function formatWeekdayZh(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  return WEEKDAY_ZH[d.getUTCDay()] ?? "";
}

/** 返回周一所在 ISO 周的归属月份（按周四所在年月，与 ISO 周一致）。 */
export function getWeekMonthKey(weekMonday: string): string {
  const d = parseUtcDate(weekMonday);
  d.setUTCDate(d.getUTCDate() + 3);
  return formatUtcDate(d).slice(0, 7);
}

/** 将日报和周报按周聚合：周按最新倒序，每周内日报按最新倒序（适配侧栏阅读顺序）。 */
export function groupReportsByWeek(reports: Post[]): WeekGroup[] {
  const map = new Map<string, WeekGroup>();
  for (const r of reports) {
    const dateStr = r.reportDate || r.updatedAt.slice(0, 10);
    const weekStart = getWeekMonday(dateStr);
    let group = map.get(weekStart);
    if (!group) {
      group = {
        weekKey: getIsoWeekKey(weekStart),
        weekStart,
        weekEnd: getWeekSunday(weekStart),
        monthKey: getWeekMonthKey(weekStart),
        weekly: null,
        dailies: [],
      };
      map.set(weekStart, group);
    }
    if (r.kind === "weekly") {
      group.weekly = r;
    } else {
      group.dailies.push(r);
    }
  }
  const groups = Array.from(map.values()).sort((a, b) =>
    b.weekStart.localeCompare(a.weekStart)
  );
  for (const g of groups) {
    g.dailies.sort((a, b) =>
      (b.reportDate || "").localeCompare(a.reportDate || "")
    );
  }
  return groups;
}

/** 按月聚合周分组（倒序），用于双栏侧栏树状导航。 */
export function groupWeeksByMonth(reports: Post[]): MonthGroup[] {
  const weeks = groupReportsByWeek(reports);
  const map = new Map<string, WeekGroup[]>();
  for (const w of weeks) {
    const arr = map.get(w.monthKey) ?? [];
    arr.push(w);
    map.set(w.monthKey, arr);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([monthKey, wkList]) => ({ monthKey, weeks: wkList }));
}

/** 将日报按月份分组（倒序）。 */
export function groupDailiesByMonth(
  reports: Post[]
): { month: string; items: Post[] }[] {
  const dailies = reports
    .filter(r => r.kind === "daily")
    .sort((a, b) => (b.reportDate || "").localeCompare(a.reportDate || ""));
  const map = new Map<string, Post[]>();
  for (const d of dailies) {
    const month = (d.reportDate || d.updatedAt).slice(0, 7);
    const arr = map.get(month) ?? [];
    arr.push(d);
    map.set(month, arr);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, items]) => ({ month, items }));
}
