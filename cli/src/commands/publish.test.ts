import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Api, type FetchFn } from "../api.js";
import type { Context } from "../context.js";
import { buildPublishInput, publishCommand } from "./publish.js";

interface Call {
  method: string;
  path: string;
  body: unknown;
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxblog-publish-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function setup(handler: (call: Call) => unknown) {
  const calls: Call[] = [];
  const fn: FetchFn = async (input, init) => {
    const raw = init?.body;
    const call: Call = {
      method: init?.method ?? "GET",
      path: String(input).replace("https://b.test/api/v1/blog", ""),
      body: typeof raw === "string" ? JSON.parse(raw) : undefined,
    };
    calls.push(call);
    return new Response(JSON.stringify(handler(call)), { status: 200 });
  };
  const ctx: Context = {
    api: new Api("https://b.test", "fbt_x", fn),
    prepare: async () => {
      throw new Error("不应处理图片");
    },
    log: () => {},
  };
  return { calls, ctx };
}

describe("buildPublishInput", () => {
  it("--private 优先于 frontmatter visibility", () => {
    expect(buildPublishInput({ private: true }, "public")).toEqual({
      visibility: "private",
    });
    expect(buildPublishInput({}, "public")).toEqual({ visibility: "public" });
    expect(buildPublishInput({})).toEqual({});
  });

  it("--at 与 --schedule 不能同时使用", () => {
    expect(() =>
      buildPublishInput({ at: "2026-01-01", schedule: "2026-12-01" })
    ).toThrow("不能同时使用");
  });

  it("时间参数转成 ISO 字符串", () => {
    expect(buildPublishInput({ schedule: "2026-12-01T10:00:00Z" })).toEqual({
      scheduledPublishAt: "2026-12-01T10:00:00.000Z",
    });
  });
});

describe("publishCommand", () => {
  it("参数是文件时先 push 再发布，完成后回写 version", async () => {
    const file = join(dir, "p.md");
    await writeFile(
      file,
      "---\nid: 42\nversion: 7\ntitle: T\nslug: p\nvisibility: private # 私有\n---\n正文\n"
    );
    const { calls, ctx } = setup(call => {
      if (call.method === "PATCH") return { id: 42, slug: "p", version: 8 };
      if (call.path === "/drafts/42/publish") {
        return { id: "42", status: "published", visibility: "private" };
      }
      if (call.method === "GET") return { id: 42, version: 9 };
      return {};
    });

    await publishCommand(ctx, file);

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "PATCH /drafts/42",
      "POST /drafts/42/publish",
      "GET /drafts/42",
    ]);
    expect(calls[1]!.body).toEqual({ visibility: "private" });
    expect(await readFile(file, "utf8")).toBe(
      "---\nid: 42\nversion: 9\ntitle: T\nslug: p\nvisibility: private # 私有\n---\n正文\n"
    );
  });

  it("参数是 slug 时按 slug 查 id 后发布", async () => {
    const { calls, ctx } = setup(call => {
      if (call.path === "/drafts") return [{ id: 5, slug: "hello" }];
      return { id: "5", status: "published", visibility: "public" };
    });

    await publishCommand(ctx, "hello", { private: true });

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      "GET /drafts",
      "POST /drafts/5/publish",
    ]);
    expect(calls[1]!.body).toEqual({ visibility: "private" });
  });
});
