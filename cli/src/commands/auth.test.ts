import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FetchFn } from "../api.js";
import { readConfig, saveConfig } from "../config.js";
import { loginCommand, logoutCommand } from "./auth.js";

let dir: string;
let configPath: string;
let logs: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxblog-auth-"));
  configPath = join(dir, "fluxblog", "config.json");
  logs = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fetchReturning(status: number, json?: unknown, seen?: string[]): FetchFn {
  return async (input, init) => {
    seen?.push(`${init?.method ?? "GET"} ${String(input)}`);
    return new Response(json === undefined ? null : JSON.stringify(json), { status });
  };
}

describe("loginCommand", () => {
  it("whoami 校验通过后写配置，目录 0700、文件 0600", async () => {
    const seen: string[] = [];
    await loginCommand(
      { server: "https://b.test/", withToken: true },
      {
        log: m => logs.push(m),
        configPath,
        readStdin: async () => "fbt_abc\n",
        fetchFn: fetchReturning(
          200,
          { username: "fm", tokenId: "3", tokenName: "Mac", isAdmin: true },
          seen
        ),
      }
    );
    expect(seen).toEqual(["GET https://b.test/api/v1/blog/cli/whoami"]);
    expect(await readConfig(configPath)).toEqual({
      server: "https://b.test",
      token: "fbt_abc",
    });
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, "fluxblog"))).mode & 0o777).toBe(0o700);
    expect(logs).toEqual(["已登录 https://b.test：fm（设备 Mac）"]);
  });

  it("token 无效（401）时不写配置", async () => {
    await expect(
      loginCommand(
        { withToken: true },
        {
          log: m => logs.push(m),
          configPath,
          readStdin: async () => "fbt_bad",
          fetchFn: fetchReturning(401, { error: "invalid token" }),
        }
      )
    ).rejects.toThrow("token 无效或已吊销");
    expect(await readConfig(configPath)).toBeNull();
  });

  it("不是 fbt_ 开头时直接拒绝，不发请求", async () => {
    const seen: string[] = [];
    await expect(
      loginCommand(
        {},
        {
          log: m => logs.push(m),
          configPath,
          readHidden: async () => "eyJhbGciOi",
          fetchFn: fetchReturning(200, {}, seen),
        }
      )
    ).rejects.toThrow("应以 fbt_ 开头");
    expect(seen).toEqual([]);
  });
});

describe("logoutCommand", () => {
  it("吊销远端 token 后删除本地配置", async () => {
    await saveConfig({ server: "https://b.test", token: "fbt_abc" }, configPath);
    const seen: string[] = [];
    await logoutCommand({
      log: m => logs.push(m),
      configPath,
      fetchFn: fetchReturning(204, undefined, seen),
    });
    expect(seen).toEqual(["POST https://b.test/api/v1/blog/cli/logout"]);
    expect(await readConfig(configPath)).toBeNull();
  });

  it("token 已失效（401）时仍删除本地配置", async () => {
    await saveConfig({ server: "https://b.test", token: "fbt_abc" }, configPath);
    await logoutCommand({
      log: m => logs.push(m),
      configPath,
      fetchFn: fetchReturning(401, { error: "x" }),
    });
    expect(await readConfig(configPath)).toBeNull();
    expect(logs[0]).toBe("token 已失效，仅删除本地配置");
  });
});
