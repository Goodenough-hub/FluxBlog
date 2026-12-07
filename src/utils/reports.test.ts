import { describe, expect, it } from "vitest";
import type { Post } from "./blogTypes";
import {
  formatWeekdayZh,
  getIsoWeekKey,
  getWeekMonday,
  getWeekSunday,
  groupDailiesByMonth,
  groupReportsByWeek,
  groupWeeksByMonth,
} from "./reports";

function makeReport(overrides: Partial<Post>): Post {
  return {
    id: 1,
    userId: 1,
    slug: "daily-2026-12-07",
    title: "2026-12-07 日报",
    description: "",
    tags: [],
    status: "published",
    visibility: "private",
    kind: "daily",
    reportDate: "2026-12-07",
    version: 1,
    markdown: "内容",
    createdAt: "2026-12-07T10:00:00Z",
    updatedAt: "2026-12-07T10:00:00Z",
    ...overrides,
  };
}

describe("reports utils", () => {
  it("computes ISO week monday, sunday, and key", () => {
    expect(getWeekMonday("2026-12-09")).toBe("2026-12-07");
    expect(getWeekSunday("2026-12-07")).toBe("2026-12-13");
    expect(getIsoWeekKey("2026-12-09")).toBe("2026-W50");
    expect(formatWeekdayZh("2026-12-07")).toBe("周一");
    expect(formatWeekdayZh("2026-12-13")).toBe("周日");
  });

  it("groups weekly and daily reports into weeks sorted newest first", () => {
    const groups = groupReportsByWeek([
      makeReport({ id: 1, kind: "daily", reportDate: "2026-12-09", slug: "daily-2026-12-09" }),
      makeReport({ id: 2, kind: "daily", reportDate: "2026-12-07", slug: "daily-2026-12-07" }),
      makeReport({ id: 3, kind: "weekly", reportDate: "2026-12-07", slug: "weekly-2026-w50" }),
      makeReport({ id: 4, kind: "daily", reportDate: "2026-12-01", slug: "daily-2026-12-01" }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.weekKey).toBe("2026-W50");
    expect(groups[0]!.weekly?.slug).toBe("weekly-2026-w50");
    expect(groups[0]!.dailies.map(d => d.reportDate)).toEqual([
      "2026-12-09",
      "2026-12-07",
    ]);
    expect(groups[1]!.weekStart).toBe("2026-11-30");
    // 2026-11-30 周一所在的 ISO 周（W49）周四是 12-03，归属 2026-12 月
    const months = groupWeeksByMonth([
      makeReport({ id: 1, kind: "daily", reportDate: "2026-12-07" }),
      makeReport({ id: 2, kind: "daily", reportDate: "2026-11-30" }),
      makeReport({ id: 3, kind: "daily", reportDate: "2026-11-27" }),
    ]);
    expect(months.map(m => m.monthKey)).toEqual(["2026-12", "2026-11"]);
    expect(months[0]!.weeks).toHaveLength(2);
    expect(months[1]!.weeks).toHaveLength(1);
  });

  it("groups dailies by month descending", () => {
    const months = groupDailiesByMonth([
      makeReport({ id: 1, kind: "daily", reportDate: "2026-11-30" }),
      makeReport({ id: 2, kind: "daily", reportDate: "2026-12-07" }),
      makeReport({ id: 3, kind: "weekly", reportDate: "2026-12-07" }),
    ]);
    expect(months.map(m => m.month)).toEqual(["2026-12", "2026-11"]);
    expect(months[0]!.items).toHaveLength(1);
  });
});
