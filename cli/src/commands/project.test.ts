import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Api, type FetchFn } from "../api.js";
import type { Context } from "../context.js";
import { listCommand } from "./list.js";
import {
  projectCreateCommand,
  projectDeleteCommand,
  projectListCommand,
  projectRenameCommand,
  projectSetCommand,
  projectUnsetCommand,
} from "./project.js";

interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Reply = { status: number; json?: unknown };

const SERVER = "https://blog.test";

function mockFetch(handler: (call: Call) => Reply) {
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

const PROJECTS = [
  { id: 7, name: "技术", intro: "技术文章", postCount: 2 },
  { id: 8, name: "生活", intro: "", postCount: 0 },
];

let dir: string;
let logs: string[];

function ctx(fetchFn: FetchFn): Context {
  return {
    api: new Api(SERVER, "fbt_test", fetchFn),
    prepare: async () => {
      throw new Error("不应上传图片");
    },
    log: m => logs.push(m),
  };
}

function draftSummary(extra: Record<string, unknown> = {}) {
  return {
    id: 42,
    slug: "my-post",
    title: "标题",
    status: "draft",
    visibility: "public",
    version: 1,
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxblog-project-"));
  logs = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("projectCreateCommand", () => {
  it("trim 名称后 POST /projects 并输出 id", async () => {
    const { calls, fn } = mockFetch(call => {
      if (call.method === "POST" && call.path === "/projects") {
        return { status: 201, json: { id: 9, ...(call.body as object) } };
      }
      return { status: 500 };
    });

    const p = await projectCreateCommand(ctx(fn), "  新项目  ", { intro: "简介" });

    expect(p).toMatchObject({ id: 9, name: "新项目", intro: "简介" });
    expect(calls).toEqual([
      { method: "POST", path: "/projects", body: { name: "新项目", intro: "简介" } },
    ]);
    expect(logs).toContain("已创建项目：新项目（id=9）");
  });

  it("名称为空时不发请求", async () => {
    const { calls, fn } = mockFetch(() => ({ status: 500 }));
    await expect(projectCreateCommand(ctx(fn), "   ")).rejects.toThrow(
      "项目名称不能为空"
    );
    expect(calls).toEqual([]);
  });

  it("409 转成明确的重名提示", async () => {
    const { fn } = mockFetch(() => ({
      status: 409,
      json: { error: "project name already exists" },
    }));
    await expect(projectCreateCommand(ctx(fn), "技术")).rejects.toThrow(
      "项目名称已存在：技术"
    );
  });
});

describe("projectRenameCommand / projectDeleteCommand", () => {
  it("按名称解析后 PATCH /projects/:id", async () => {
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      if (call.method === "PATCH" && call.path === "/projects/7") {
        return { status: 200, json: { id: 7, ...(call.body as object) } };
      }
      return { status: 500 };
    });

    await projectRenameCommand(ctx(fn), "技术", "工程", { intro: "新简介" });

    expect(calls[1]).toEqual({
      method: "PATCH",
      path: "/projects/7",
      body: { name: "工程", intro: "新简介" },
    });
  });

  it("按 id 解析后 DELETE /projects/:id", async () => {
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      if (call.method === "DELETE" && call.path === "/projects/8") {
        return { status: 204 };
      }
      return { status: 500 };
    });

    await projectDeleteCommand(ctx(fn), "8");

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /admin-preview/projects",
      "DELETE /projects/8",
    ]);
  });

  it("项目不存在时报错并提示创建", async () => {
    const { fn } = mockFetch(() => ({ status: 200, json: PROJECTS }));
    await expect(projectDeleteCommand(ctx(fn), "不存在")).rejects.toThrow(
      /项目不存在：不存在.*fluxblog project create 不存在/
    );
  });
});

describe("projectSetCommand / projectUnsetCommand", () => {
  it("文件带 id：写 frontmatter 并 PUT /drafts/:id/project", async () => {
    const file = join(dir, "post.md");
    await writeFile(
      file,
      "---\nid: 42\nversion: 3\ntitle: T\nslug: my-post\ntags: [go]\n---\n正文\n",
      "utf8"
    );
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      if (call.method === "PUT" && call.path === "/drafts/42/project") {
        return { status: 204 };
      }
      return { status: 500 };
    });

    await projectSetCommand(ctx(fn), file, "技术");

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /admin-preview/projects",
      "PUT /drafts/42/project",
    ]);
    expect(calls[1]!.body).toEqual({ projectId: 7 });
    expect(await readFile(file, "utf8")).toBe(
      "---\nid: 42\nversion: 3\ntitle: T\nslug: my-post\ntags: [go]\nproject: 技术\n---\n正文\n"
    );
  });

  it("文件无 id：只写本地 frontmatter，不写远端", async () => {
    const file = join(dir, "post.md");
    await writeFile(file, "---\ntitle: T\nslug: my-post\ntags: []\n---\n正文\n", "utf8");
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      return { status: 500 };
    });

    await projectSetCommand(ctx(fn), file, "生活");

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /admin-preview/projects",
    ]);
    expect(await readFile(file, "utf8")).toContain("project: 生活\n");
    expect(logs.some(l => l.includes("首次 push 时生效"))).toBe(true);
  });

  it("slug 目标：查草稿后 PUT /drafts/:id/project", async () => {
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      if (call.method === "GET" && call.path === "/drafts") {
        return { status: 200, json: [draftSummary()] };
      }
      if (call.method === "PUT" && call.path === "/drafts/42/project") {
        return { status: 204 };
      }
      return { status: 500 };
    });

    await projectSetCommand(ctx(fn), "my-post", "技术");

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /admin-preview/projects",
      "GET /drafts",
      "PUT /drafts/42/project",
    ]);
    expect(calls[2]!.body).toEqual({ projectId: 7 });
  });

  it("unset 文件：移除 project 并 PUT null", async () => {
    const file = join(dir, "post.md");
    await writeFile(
      file,
      "---\nid: 42\nversion: 3\ntitle: T\nslug: my-post\nproject: 技术\n---\n正文\n",
      "utf8"
    );
    const { calls, fn } = mockFetch(call => {
      if (call.method === "PUT" && call.path === "/drafts/42/project") {
        return { status: 204 };
      }
      return { status: 500 };
    });

    await projectUnsetCommand(ctx(fn), file);

    expect(calls).toEqual([
      { method: "PUT", path: "/drafts/42/project", body: { projectId: null } },
    ]);
    expect(await readFile(file, "utf8")).toBe(
      "---\nid: 42\nversion: 3\ntitle: T\nslug: my-post\n---\n正文\n"
    );
  });

  it("unset slug：PUT null", async () => {
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/drafts") {
        return { status: 200, json: [draftSummary({ projectId: 7, projectName: "技术" })] };
      }
      if (call.method === "PUT" && call.path === "/drafts/42/project") {
        return { status: 204 };
      }
      return { status: 500 };
    });

    await projectUnsetCommand(ctx(fn), "my-post");

    expect(calls[1]).toEqual({
      method: "PUT",
      path: "/drafts/42/project",
      body: { projectId: null },
    });
  });

  it("日报/周报文件拒绝设置项目", async () => {
    const file = join(dir, "daily.md");
    await writeFile(
      file,
      "---\ntitle: 日报\nslug: daily-1\nkind: daily\nreportDate: 2026-01-01\n---\n正文\n",
      "utf8"
    );
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      return { status: 500 };
    });

    await expect(projectSetCommand(ctx(fn), file, "技术")).rejects.toThrow(
      "日报与周报不能归属项目"
    );
    expect(calls).toHaveLength(1);
  });

  it("远端草稿 404 时给出明确提示", async () => {
    const file = join(dir, "post.md");
    await writeFile(
      file,
      "---\nid: 99\nversion: 1\ntitle: T\nslug: my-post\n---\n正文\n",
      "utf8"
    );
    const { fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: PROJECTS };
      }
      return { status: 404, json: { error: "draft not found" } };
    });

    await expect(projectSetCommand(ctx(fn), file, "技术")).rejects.toThrow(
      "远端草稿不存在（id=99）"
    );
  });
});

describe("projectListCommand / listCommand --project", () => {
  it("表格展示项目列表，--json 输出 JSON", async () => {
    const { fn } = mockFetch(() => ({ status: 200, json: PROJECTS }));

    const list = await projectListCommand(ctx(fn));
    expect(list).toHaveLength(2);
    expect(logs[0]).toContain("技术");
    expect(logs[0]).toContain("技术文章");

    logs = [];
    await projectListCommand(ctx(fn), { json: true });
    expect(JSON.parse(logs[0]!)).toEqual(PROJECTS);
  });

  it("list --project 按项目名过滤并显示项目列", async () => {
    const drafts = [
      draftSummary({ id: 1, slug: "a", projectName: "技术" }),
      draftSummary({ id: 2, slug: "b", projectName: "生活" }),
      draftSummary({ id: 3, slug: "c", projectName: null }),
    ];
    const { fn } = mockFetch(() => ({ status: 200, json: drafts }));

    await listCommand(ctx(fn), { project: "技术" });

    expect(logs[0]).toContain("项目");
    expect(logs[0]).toContain("a");
    expect(logs[0]).toContain("技术");
    expect(logs[0]).not.toContain("生活");

    logs = [];
    await listCommand(ctx(fn), { project: "技术", json: true });
    expect((JSON.parse(logs[0]!) as { slug: string }[]).map(d => d.slug)).toEqual(["a"]);
  });
});
