import { describe, expect, it } from "vitest";
import {
  buildDailyTemplate,
  buildWeeklyTemplate,
  formatDailiesSummaryMarkdown,
  weekMondayOf,
} from "./report-templates";

describe("studio report templates", () => {
  it("normalizes weekly reportDate to Monday and produces lowercase slug", () => {
    expect(weekMondayOf("2026-12-09")).toBe("2026-12-07");
    const wk = buildWeeklyTemplate("2026-12-09");
    expect(wk.kind).toBe("weekly");
    expect(wk.reportDate).toBe("2026-12-07");
    expect(wk.slug).toBe("weekly-2026-w50");
    expect(wk.visibility).toBe("private");
  });

  it("builds daily template with date slug and private visibility", () => {
    const d = buildDailyTemplate("2026-12-07");
    expect(d.kind).toBe("daily");
    expect(d.slug).toBe("daily-2026-12-07");
    expect(d.visibility).toBe("private");
  });

  it("formats dailies summary markdown", () => {
    const md = formatDailiesSummaryMarkdown([
      {
        id: 1,
        userId: 1,
        slug: "daily-2026-12-07",
        title: "2026-12-07 日报",
        description: "",
        tags: [],
        cover: null,
        markdown: "- 完成接口设计",
        status: "published",
        visibility: "private",
        kind: "daily",
        reportDate: "2026-12-07",
        version: 1,
        createdAt: "",
        updatedAt: "",
      },
    ]);
    expect(md).toContain("本周日报汇总");
    expect(md).toContain("2026-12-07");
    expect(md).toContain("完成接口设计");
  });
});
