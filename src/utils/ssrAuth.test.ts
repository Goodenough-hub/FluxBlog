import { beforeEach, describe, expect, it, vi } from "vitest";
import { withSsrAuth } from "./ssrAuth";

vi.mock("./blogApi", () => ({
  refreshAuthToken: vi.fn(),
}));

import { refreshAuthToken } from "./blogApi";

function makeAstro(initialToken?: string) {
  const store = new Map<string, string>();
  if (initialToken) store.set("fluxblog_token", initialToken);
  store.set("fluxblog_session", "1");

  const deleted: string[] = [];
  const setCalls: Array<{ name: string; value: string; opts: any }> = [];

  const cookies = {
    get: (name: string) => {
      const v = store.get(name);
      return v !== undefined ? { value: v } : undefined;
    },
    set: (name: string, value: string, opts: any) => {
      store.set(name, value);
      setCalls.push({ name, value, opts });
    },
    delete: (name: string) => {
      store.delete(name);
      deleted.push(name);
    },
  };

  const astro = {
    cookies: cookies as any,
    request: new Request("https://fangming.sh.cn/blog/reports/", {
      headers: { "x-forwarded-proto": "https" },
    }),
    url: new URL("https://fangming.sh.cn/blog/reports/"),
  };

  return { astro, store, deleted, setCalls };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("withSsrAuth", () => {
  it("clears stale session cookie when fluxblog_token is missing", async () => {
    const { astro, deleted } = makeAstro(undefined);
    const res = await withSsrAuth(astro, async () => "never");
    expect(res).toEqual({ status: "unauthorized" });
    expect(deleted).toEqual(["fluxblog_token", "fluxblog_session"]);
  });

  it("refreshes expired token on 401, sets new cookies, and retries", async () => {
    const { astro, setCalls } = makeAstro("expired-jwt");
    vi.mocked(refreshAuthToken).mockResolvedValueOnce({
      token: "fresh-jwt",
      expiresAt: 9999999999,
      userId: "1",
      username: "admin",
    });

    const fn = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("401"), { status: 401 }))
      .mockResolvedValueOnce(["report-1"]);

    const res = await withSsrAuth(astro, fn);
    expect(res).toEqual({ status: "ok", data: ["report-1"] });
    expect(refreshAuthToken).toHaveBeenCalledWith("expired-jwt");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith("fresh-jwt");
    expect(setCalls.map(c => c.name)).toEqual(["fluxblog_token", "fluxblog_session"]);
    expect(setCalls[0]!.opts.httpOnly).toBe(true);
    expect(setCalls[0]!.opts.secure).toBe(true);
    expect(setCalls[1]!.opts.httpOnly).toBe(false);
  });

  it("clears both cookies when refresh fails (>7d or revoked)", async () => {
    const { astro, deleted } = makeAstro("dead-jwt");
    vi.mocked(refreshAuthToken).mockRejectedValueOnce(
      Object.assign(new Error("401"), { status: 401 })
    );

    const res = await withSsrAuth(astro, async () => {
      throw Object.assign(new Error("401"), { status: 401 });
    });
    expect(res).toEqual({ status: "unauthorized" });
    expect(deleted).toEqual(["fluxblog_token", "fluxblog_session"]);
  });

  it("returns forbidden on 403 without clearing cookies or calling refresh", async () => {
    const { astro, deleted } = makeAstro("user-jwt");
    const res = await withSsrAuth(astro, async () => {
      throw Object.assign(new Error("403"), { status: 403 });
    });
    expect(res).toEqual({ status: "forbidden" });
    expect(refreshAuthToken).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });

  it("preserves both cookies when refresh is temporarily unavailable", async () => {
    const { astro, deleted, setCalls } = makeAstro("expired-jwt");
    const unavailable = Object.assign(new Error("503"), { status: 503 });
    vi.mocked(refreshAuthToken).mockRejectedValueOnce(unavailable);

    await expect(withSsrAuth(astro, async () => {
      throw Object.assign(new Error("401"), { status: 401 });
    })).rejects.toBe(unavailable);
    expect(deleted).toEqual([]);
    expect(setCalls).toEqual([]);
  });
});
