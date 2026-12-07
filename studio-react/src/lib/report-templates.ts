import type { Draft } from "../api/client";

function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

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

export function todayLocalDate(now = new Date()): string {
  return formatLocalDate(now);
}

export function weekMondayOf(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  const offset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - offset);
  return formatUtcDate(d);
}

export function isoWeekParts(dateStr: string): { year: number; week: number; key: string } {
  const d = parseUtcDate(dateStr);
  const thursday = new Date(d.getTime());
  thursday.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1Mon = parseUtcDate(weekMondayOf(formatUtcDate(jan4)));
  const curMon = parseUtcDate(weekMondayOf(dateStr));
  const week = Math.round((curMon.getTime() - week1Mon.getTime()) / (7 * 86400_000)) + 1;
  return { year, week, key: `${year}-w${String(week).padStart(2, "0")}` };
}

export function buildDailyTemplate(dateStr: string) {
  return {
    kind: "daily" as const,
    reportDate: dateStr,
    slug: `daily-${dateStr}`,
    title: `${dateStr} 日报`,
    visibility: "private" as const,
    markdown: `### 今日完成\n\n- \n\n### 问题与思考\n\n- \n\n### 明日计划\n\n- \n`,
  };
}

export function buildWeeklyTemplate(dateStr: string) {
  const monday = weekMondayOf(dateStr);
  const { year, week, key } = isoWeekParts(monday);
  return {
    kind: "weekly" as const,
    reportDate: monday,
    slug: `weekly-${key}`,
    title: `${year} 年第 ${String(week).padStart(2, "0")} 周周报`,
    visibility: "private" as const,
    markdown: `### 本周核心产出\n\n- \n\n### 重点复盘与问题\n\n- \n\n### 下周规划\n\n- \n`,
  };
}

export function formatDailiesSummaryMarkdown(dailies: Draft[]): string {
  if (!dailies.length) return "";
  const blocks = dailies.map((d) => {
    const label = d.reportDate || d.title;
    const body = (d.markdown || "").trim() || "_（空）_";
    return `#### ${label}（${d.title}）\n\n${body}`;
  });
  return `\n\n---\n\n### 本周日报汇总\n\n${blocks.join("\n\n")}\n`;
}
