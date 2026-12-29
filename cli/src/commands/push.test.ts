import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Api, type FetchFn } from "../api.js";
import type { Context } from "../context.js";
import type { PreparedImage } from "../prepare.js";
import { pushFile } from "./push.js";

interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Reply = { status: number; json?: unknown };

const SERVER = "https://blog.test";

// mock fetch：记录请求，按 handler 返回响应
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

function draftReply(body: unknown, id: number, version: number): Reply {
  const b = body && typeof body === "object" ? body : {};
  return { status: 200, json: { ...b, id, version } };
}

const prepared: PreparedImage = {
  data: new Uint8Array([1, 2, 3]),
  mime: "image/webp",
  filename: "a.webp",
};
const SHA = createHash("sha256").update(prepared.data).digest("hex");

let dir: string;
let logs: string[];
let prepareCalls: string[];

function ctx(fetchFn: FetchFn): Context {
  return {
    api: new Api(SERVER, "fbt_test", fetchFn),
    prepare: async path => {
      prepareCalls.push(path);
      return prepared;
    },
    log: m => logs.push(m),
  };
}

const BODY = `正文

![图一](./img/a.png "标题")

再引用一次 <img src="./img/a.png" width="300">

![外链](https://example.com/x.png)
`;

async function writePost(frontmatter: string): Promise<string> {
  const file = join(dir, "post.md");
  await writeFile(file, `---\n${frontmatter}---\n${BODY}`, "utf8");
  return file;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxblog-push-"));
  await mkdir(join(dir, "img"));
  await writeFile(join(dir, "img", "a.png"), "fake");
  await writeFile(join(dir, "cover.png"), "fake");
  logs = [];
  prepareCalls = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("pushFile", () => {
  it("无 id 时新建草稿，图片只上传一次并替换地址，本地只回写 id、version", async () => {
    const file = await writePost(
      "title: 标题 # 注释\nslug: my-post\ntags: [go]\n"
    );
    const { calls, fn } = mockFetch(call => {
      if (call.method === "POST" && call.path === "/assets") {
        return { status: 201, json: { id: "5", sha256: SHA, url: `/api/v1/blog/media/${SHA}` } };
      }
      if (call.method === "POST" && call.path === "/drafts") {
        return { ...draftReply(call.body, 42, 1), status: 201 };
      }
      return { status: 500 };
    });

    const res = await pushFile(ctx(fn), file);

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "POST /assets",
      "POST /drafts",
    ]);
    expect(prepareCalls).toEqual([join(dir, "img", "a.png")]);
    const sent = calls[1]!.body as { markdown: string; slug: string; tags: string[] };
    const url = `/api/v1/blog/media/${SHA}`;
    expect(sent.markdown).toBe(
      BODY.replace('](./img/a.png "', `](${url} "`).replace(
        'src="./img/a.png"',
        `src="${url}"`
      )
    );
    expect(sent.slug).toBe("my-post");
    expect(sent.tags).toEqual(["go"]);
    expect(res).toMatchObject({ id: 42, version: 1, created: true });

    const after = await readFile(file, "utf8");
    expect(after).toBe(
      `---\nid: 42\nversion: 1\ntitle: 标题 # 注释\nslug: my-post\ntags: [go]\n---\n${BODY}`
    );
  });

  it("有 id 时按 baseVersion 更新，并回写新 version", async () => {
    const file = await writePost("id: 42\nversion: 7\ntitle: T\nslug: my-post\n");
    const { calls, fn } = mockFetch(call => {
      if (call.path === "/assets") return { status: 200, json: { url: "/m/x" } };
      if (call.method === "PATCH" && call.path === "/drafts/42") {
        return draftReply(call.body, 42, 8);
      }
      return { status: 500 };
    });

    await pushFile(ctx(fn), file);

    const patch = calls.find(c => c.method === "PATCH")!;
    expect(patch.body).toMatchObject({ baseVersion: 7, title: "T", slug: "my-post" });
    // 未写 project 时不下发 projectId，保留 Studio 中的项目归属
    expect(patch.body).not.toHaveProperty("projectId");
    const after = await readFile(file, "utf8");
    expect(after).toBe(`---\nid: 42\nversion: 8\ntitle: T\nslug: my-post\n---\n${BODY}`);
  });

  it("新建时 409 提示用 pull 获取或修改 slug", async () => {
    const file = await writePost("title: T\nslug: my-post\n");
    const { fn } = mockFetch(call =>
      call.path === "/assets"
        ? { status: 200, json: { url: "/m/x" } }
        : { status: 409, json: { error: "slug 已存在" } }
    );
    await expect(pushFile(ctx(fn), file)).rejects.toThrow(
      "slug my-post 已存在：用 fluxblog pull my-post 获取远端文章，或修改 slug"
    );
  });

  it("更新时 409 提示先 pull 合并或加 --force，本地文件不变", async () => {
    const file = await writePost("id: 42\nversion: 7\ntitle: T\nslug: my-post\n");
    const before = await readFile(file, "utf8");
    const { fn } = mockFetch(call =>
      call.path === "/assets"
        ? { status: 200, json: { url: "/m/x" } }
        : { status: 409, json: { error: "version conflict", serverVersion: 9 } }
    );
    await expect(pushFile(ctx(fn), file)).rejects.toThrow(
      /远端已有更新（远端 version=9，本地 version=7）.*fluxblog pull my-post.*--force/
    );
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("--force 先取远端最新 version 再更新", async () => {
    const file = await writePost("id: 42\nversion: 7\ntitle: T\nslug: my-post\n");
    const { calls, fn } = mockFetch(call => {
      if (call.path === "/assets") return { status: 200, json: { url: "/m/x" } };
      if (call.method === "GET" && call.path === "/drafts/42") {
        return { status: 200, json: { id: 42, version: 10 } };
      }
      if (call.method === "PATCH") return draftReply(call.body, 42, 11);
      return { status: 500 };
    });

    await pushFile(ctx(fn), file, { force: true });

    expect(calls.filter(c => c.path !== "/assets").map(c => c.method)).toEqual([
      "GET",
      "PATCH",
    ]);
    expect(calls.find(c => c.method === "PATCH")!.body).toMatchObject({
      baseVersion: 10,
    });
    expect(await readFile(file, "utf8")).toContain("version: 11\n");
  });

  it("远端草稿不存在（404）时给出提示", async () => {
    const file = await writePost("id: 42\nversion: 7\ntitle: T\nslug: my-post\n");
    const { fn } = mockFetch(call =>
      call.path === "/assets"
        ? { status: 200, json: { url: "/m/x" } }
        : { status: 404, json: { error: "draft not found" } }
    );
    await expect(pushFile(ctx(fn), file)).rejects.toThrow("远端草稿不存在（id=42）");
  });

  it("--dry-run 不发任何请求，只打印将上传的文件与替换结果", async () => {
    const file = await writePost("id: 42\nversion: 7\ntitle: T\nslug: my-post\n");
    const before = await readFile(file, "utf8");
    const { calls, fn } = mockFetch(() => ({ status: 500 }));

    const res = await pushFile(ctx(fn), file, { dryRun: true });

    expect(calls).toEqual([]);
    expect(await readFile(file, "utf8")).toBe(before);
    expect(logs.some(l => l.startsWith("将上传：") && l.includes("a.png"))).toBe(true);
    // frontmatter 占 1-6 行，正文从第 7 行开始，图片在第 9 行
    expect(logs).toContain(`第 9 行：./img/a.png → /api/v1/blog/media/${SHA}`);
    expect(logs).toContain("将更新草稿：PATCH /drafts/42（baseVersion=7）");
    expect(res.markdown).toContain(`![图一](/api/v1/blog/media/${SHA} "标题")`);
  });

  it("本地 cover 一并上传，提交的 cover 为返回地址", async () => {
    const file = await writePost("title: T\nslug: my-post\ncover: ./cover.png\n");
    const { calls, fn } = mockFetch(call => {
      if (call.path === "/assets") return { status: 201, json: { url: "/m/same" } };
      return { ...draftReply(call.body, 1, 1), status: 201 };
    });

    await pushFile(ctx(fn), file);

    expect(prepareCalls).toEqual([join(dir, "img", "a.png"), join(dir, "cover.png")]);
    expect(calls.find(c => c.path === "/drafts")!.body).toMatchObject({
      cover: "/m/same",
    });
    expect(await readFile(file, "utf8")).toContain("cover: ./cover.png\n");
  });

  it("图片缺失时报错带文件行号，且不发请求", async () => {
    await rm(join(dir, "img", "a.png"));
    const file = await writePost("title: T\nslug: my-post\n");
    const { calls, fn } = mockFetch(() => ({ status: 500 }));
    // frontmatter 占 1-4 行，正文从第 5 行开始，图片在第 7 行与第 9 行
    await expect(pushFile(ctx(fn), file)).rejects.toThrow(
      "第 7 行：图片不存在 ./img/a.png\n第 9 行：图片不存在 ./img/a.png"
    );
    expect(calls).toEqual([]);
  });

  it("frontmatter 的 project 按名称解析为 projectId 后随草稿提交", async () => {
    const file = await writePost("title: T\nslug: my-post\nproject: 技术\n");
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return {
          status: 200,
          json: [
            { id: 7, name: "技术", postCount: 2 },
            { id: 8, name: "生活", postCount: 0 },
          ],
        };
      }
      if (call.path === "/assets") return { status: 200, json: { url: "/m/x" } };
      return { ...draftReply(call.body, 42, 1), status: 201 };
    });

    await pushFile(ctx(fn), file);

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /admin-preview/projects",
      "POST /assets",
      "POST /drafts",
    ]);
    expect(calls[2]!.body).toMatchObject({ projectId: 7 });
    // 本地 frontmatter 保留 project 名称
    expect(await readFile(file, "utf8")).toContain("project: 技术\n");
  });

  it("project 不存在时报错，不写草稿也不上传图片", async () => {
    const file = await writePost("title: T\nslug: my-post\nproject: 不存在\n");
    const before = await readFile(file, "utf8");
    const { calls, fn } = mockFetch(call => {
      if (call.method === "GET" && call.path === "/admin-preview/projects") {
        return { status: 200, json: [{ id: 7, name: "技术", postCount: 2 }] };
      }
      return { status: 500 };
    });

    await expect(pushFile(ctx(fn), file)).rejects.toThrow(
      /项目不存在：不存在.*fluxblog project create 不存在/
    );
    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /admin-preview/projects",
    ]);
    expect(prepareCalls).toEqual([]);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("--dry-run 带 project 时也不发任何请求", async () => {
    const file = await writePost("id: 42\nversion: 7\ntitle: T\nslug: my-post\nproject: 技术\n");
    const { calls, fn } = mockFetch(() => ({ status: 500 }));

    await pushFile(ctx(fn), file, { dryRun: true });

    expect(calls).toEqual([]);
    expect(logs.some(l => l.includes("项目：技术"))).toBe(true);
  });
});
