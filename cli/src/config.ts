import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CliError } from "./errors.js";

// 本地凭据：~/.config/fluxblog/config.json（目录 0700、文件 0600），只支持一个站点。
export const DEFAULT_SERVER = "https://fangming.sh.cn";

export interface Config {
  server: string;
  token: string;
}

export function defaultConfigPath(): string {
  return join(homedir(), ".config", "fluxblog", "config.json");
}

// 去掉末尾斜杠，保证拼接 /api/v1/blog 时不出现双斜杠。
export function normalizeServer(server: string): string {
  const s = server.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/]+/i.test(s)) {
    throw new CliError(`server 地址无效：${server}（需以 http:// 或 https:// 开头）`);
  }
  return s;
}

// 读取配置；不存在返回 null，内容损坏报错。
export async function readConfig(
  path = defaultConfigPath()
): Promise<Config | null> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return null;
    throw e;
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new CliError(`配置文件损坏：${path}，请重新 fluxblog login`);
  }
  if (
    !data ||
    typeof data !== "object" ||
    !("server" in data) ||
    !("token" in data) ||
    typeof data.server !== "string" ||
    typeof data.token !== "string"
  ) {
    throw new CliError(`配置文件缺少 server/token：${path}，请重新 fluxblog login`);
  }
  return { server: data.server, token: data.token };
}

// 读取配置；未登录时报错。
export async function loadConfig(path = defaultConfigPath()): Promise<Config> {
  const c = await readConfig(path);
  if (!c) throw new CliError("尚未登录，请先运行 fluxblog login");
  return c;
}

export async function saveConfig(
  config: Config,
  path = defaultConfigPath()
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  // 目录可能早已存在且权限更宽，显式收紧
  await chmod(dir, 0o700);
  await writeFile(path, JSON.stringify(config, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(path, 0o600);
}

export async function deleteConfig(path = defaultConfigPath()): Promise<void> {
  await rm(path, { force: true });
}
