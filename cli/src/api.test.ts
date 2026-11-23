import { describe, expect, it } from "vitest";
import { Api, type FetchFn } from "./api.js";
import { ApiError } from "./errors.js";
import { parseTimeArg } from "./time.js";

function replyWith(status: number, json: unknown): FetchFn {
  return async () => new Response(JSON.stringify(json), { status });
}

describe("Api 错误提示", () => {
  it("401 提示重新 login", async () => {
    const api = new Api("https://b.test", "fbt_x", replyWith(401, { error: "x" }));
    await expect(api.listDrafts()).rejects.toThrow(
      "token 无效或已吊销，请重新 fluxblog login"
    );
  });

  it("403 提示没有 Studio 权限", async () => {
    const api = new Api("https://b.test", "fbt_x", replyWith(403, { error: "x" }));
    await expect(api.listDrafts()).rejects.toThrow("当前账号没有 Studio 权限");
  });

  it("其他错误带上状态码与服务端 error，并保留 status", async () => {
    const api = new Api("https://b.test", "fbt_x", replyWith(409, { error: "slug 已存在" }));
    const err = await api.listDrafts().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, message: "请求失败（HTTP 409）：slug 已存在" });
  });

  it("网络错误给出 server 地址", async () => {
    const fail: FetchFn = async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
    };
    const api = new Api("https://b.test", "fbt_x", fail);
    await expect(api.whoami()).rejects.toThrow(
      "无法连接服务器 https://b.test：connect ECONNREFUSED"
    );
  });

  it("请求带 Bearer token，上传用 multipart 并带文件名", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const fn: FetchFn = async (input, init) => {
      seen = { url: String(input), init };
      return new Response(JSON.stringify({ url: "/api/v1/blog/media/abc" }), { status: 201 });
    };
    const api = new Api("https://b.test", "fbt_abc", fn);
    const res = await api.uploadAsset(new Uint8Array([1]), "a.webp", "image/webp");
    expect(res.url).toBe("/api/v1/blog/media/abc");
    expect(seen!.url).toBe("https://b.test/api/v1/blog/assets");
    const headers = new Headers(seen!.init!.headers);
    expect(headers.get("Authorization")).toBe("Bearer fbt_abc");
    const form = seen!.init!.body;
    if (!(form instanceof FormData)) throw new Error("请求体应为 FormData");
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("file 字段应为文件");
    expect(file.name).toBe("a.webp");
    expect(file.type).toBe("image/webp");
  });
});

describe("parseTimeArg", () => {
  it("YYYY-MM-DD 按本地时区零点解析", () => {
    expect(parseTimeArg("2026-03-05")).toBe(new Date(2026, 2, 5).toISOString());
  });

  it("YYYY-MM-DD HH:mm 按本地时区解析", () => {
    expect(parseTimeArg("2026-03-05 08:30")).toBe(
      new Date(2026, 2, 5, 8, 30).toISOString()
    );
  });

  it("RFC3339 带时区偏移", () => {
    expect(parseTimeArg("2026-03-05T08:30:00+08:00")).toBe("2026-03-05T00:30:00.000Z");
    expect(parseTimeArg("2026-03-05T08:30:00Z")).toBe("2026-03-05T08:30:00.000Z");
  });

  it("非法日期与格式报错", () => {
    expect(() => parseTimeArg("2026-02-30")).toThrow("时间格式无效");
    expect(() => parseTimeArg("2026-03-05 25:00")).toThrow("时间格式无效");
    expect(() => parseTimeArg("明天")).toThrow("时间格式无效");
    expect(() => parseTimeArg("2026-03-05T08:30:00")).toThrow("时间格式无效");
  });
});
