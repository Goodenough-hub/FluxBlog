import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Api, type FetchFn } from "../api.js";
import type { Context } from "../context.js";
import { parseMarkdownFile, readMeta } from "../frontmatter.js";
import {
  normalizeWeekStart,
  reportDailyCommand,
  reportPushCommand,
  reportWeeklyCommand,
} from "./report.js";

const SERVER = "https://blog.test";

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function mockFetch(handler: (call: Call) => { status: number; json?: unknown }) {
  const calls: Call[] = [];
  const fn: FetchFn = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const raw = init?.body;
    const call: Call = {
      method: init?.method ?? "GET",
      path: url.replace(`${SERVER}/api/v1/blog`, ""),
      body: typeof raw === "string" ? JSON.parse(raw) : raw,
    };
    calls.push(call);
    const reply = handler(call);
    return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), {
      status: reply.status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, fn };
}

let dir: string;
let logs: string[];

function ctx(fetchFn: FetchFn): Context {
  return {
    api: new Api(SERVER, "fbt_test", fetchFn),
    prepare: async () => {
      throw new Error("unexpected prepare");
    },
    log: m => logs.push(m),
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxblog-report-"));
  logs = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("report CLI commands", () => {
  it("normalizes ISO week and date to Monday", () => {
    const fromDate = normalizeWeekStart("2026-12-09");
    expect(fromDate.monday).toBe("2026-12-07");
    expect(fromDate.weekSlugPart).toBe("2026-w50");

    const fromIso = normalizeWeekStart("2026-W50");
    expect(fromIso.monday).toBe("2026-12-07");
    expect(fromIso.isoWeek).toBe(50);
  });

  it("creates daily report template when not present remotely", async () => {
    const { fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/drafts?kind=daily") {
        return { status: 200, json: [] };
      }
      return { status: 500 };
    });
    const out = join(dir, "daily.md");
    await reportDailyCommand(ctx(fn), "2026-12-07", { output: out });
    const content = await readFile(out, "utf8");
    const meta = readMeta(parseMarkdownFile(content));
    expect(meta.kind).toBe("daily");
    expect(meta.reportDate).toBe("2026-12-07");
    expect(meta.visibility).toBe("private");
    expect(meta.slug).toBe("daily-2026-12-07");
  });

  it("creates weekly template with --from-dailies pulling week dailies", async () => {
    const { fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/drafts?kind=weekly") {
        return { status: 200, json: [] };
      }
      if (
        call.method === "GET" &&
        call.path === "/reports/week/2026-12-07?includeDrafts=true"
      ) {
        return {
          status: 200,
          json: {
            weekStart: "2026-12-07",
            weekEnd: "2026-12-13",
            weekly: null,
            dailies: [
              {
                id: 9,
                slug: "daily-2026-12-07",
                title: "2026-12-07 日报",
                reportDate: "2026-12-07",
                markdown: "- 完成原型",
              },
            ],
          },
        };
      }
      return { status: 500 };
    });
    const out = join(dir, "weekly.md");
    await reportWeeklyCommand(ctx(fn), "2026-W50", {
      output: out,
      fromDailies: true,
    });
    const content = await readFile(out, "utf8");
    expect(content).toContain("kind: weekly");
    expect(content).toContain("reportDate: 2026-12-07");
    expect(content).toContain("完成原型");
  });

  it("pushes and publishes report as private", async () => {
    const file = join(dir, "daily-2026-12-07.md");
    await writeFile(
      file,
      "---\ntitle: 2026-12-07 日报\nslug: daily-2026-12-07\nkind: daily\nreportDate: 2026-12-07\nvisibility: private\n---\n- done\n",
      "utf8"
    );
    const { calls, fn } = mockFetch(call => {
      if (call.method === "POST" && call.path === "/drafts") {
        return { status: 201, json: { ...(call.body as object), id: 88, version: 1 } };
      }
      if (call.method === "POST" && call.path === "/drafts/88/publish") {
        return { status: 200, json: { id: "88", status: "published", visibility: "private" } };
      }
      if (call.method === "GET" && call.path === "/drafts/88") {
        return { status: 200, json: { id: 88, version: 1 } };
      }
      return { status: 500 };
    });

    await reportPushCommand(ctx(fn), file, { publish: true });
    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "POST /drafts",
      "POST /drafts/88/publish",
      "GET /drafts/88",
    ]);
    const createBody = calls[0]!.body as Record<string, unknown>;
    expect(createBody.kind).toBe("daily");
    expect(createBody.reportDate).toBe("2026-12-07");
    expect(createBody.visibility).toBe("private");
  });
});
