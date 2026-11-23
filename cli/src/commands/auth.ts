import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { Api, type FetchFn } from "../api.js";
import {
  DEFAULT_SERVER,
  defaultConfigPath,
  deleteConfig,
  loadConfig,
  normalizeServer,
  readConfig,
  saveConfig,
} from "../config.js";
import { ApiError, CliError } from "../errors.js";

export interface AuthDeps {
  log: (message: string) => void;
  configPath?: string;
  fetchFn?: FetchFn;
  readHidden?: (prompt: string) => Promise<string>;
  readStdin?: () => Promise<string>;
}

// 交互式隐藏输入：readline 的回显写到丢弃流，提示语写 stderr。
export async function readHiddenLine(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new CliError("当前不是交互式终端，请用 --with-token 从 stdin 传入 token");
  }
  process.stderr.write(prompt);
  const muted = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
  rl.on("SIGINT", () => {
    rl.close();
    process.stderr.write("\n");
    process.exit(130);
  });
  try {
    return await rl.question("");
  } finally {
    rl.close();
    process.stderr.write("\n");
  }
}

export async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface LoginOptions {
  server?: string;
  withToken?: boolean;
}

// login：GET /cli/whoami 校验通过才写配置。
export async function loginCommand(opts: LoginOptions, deps: AuthDeps): Promise<void> {
  const path = deps.configPath ?? defaultConfigPath();
  const existing = await readConfig(path).catch(() => null);
  const server = normalizeServer(opts.server ?? existing?.server ?? DEFAULT_SERVER);
  const raw = opts.withToken
    ? await (deps.readStdin ?? readAllStdin)()
    : await (deps.readHidden ?? readHiddenLine)("粘贴 token（输入不回显）：");
  const token = raw.trim();
  if (!token) throw new CliError("未输入 token");
  if (!token.startsWith("fbt_")) {
    throw new CliError("token 格式不正确：应以 fbt_ 开头，请在 Studio「CLI 令牌」页面生成");
  }
  const api = new Api(server, token, deps.fetchFn);
  let who;
  try {
    who = await api.whoami();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      throw new CliError("token 无效或已吊销，请在 Studio「CLI 令牌」页面重新生成");
    }
    throw e;
  }
  await saveConfig({ server, token }, path);
  deps.log(`已登录 ${server}：${who.username}（设备 ${who.tokenName}）`);
}

export async function whoamiCommand(deps: AuthDeps): Promise<void> {
  const config = await loadConfig(deps.configPath);
  const who = await new Api(config.server, config.token, deps.fetchFn).whoami();
  deps.log(`服务器：${config.server}`);
  deps.log(`账号：${who.username}${who.isAdmin ? "（admin）" : ""}`);
  deps.log(`设备：${who.tokenName}`);
  deps.log(`token 编号：${who.tokenId}`);
}

// logout：吊销本机 token 并删除本地配置；token 已失效时只删本地配置。
export async function logoutCommand(deps: AuthDeps): Promise<void> {
  const config = await loadConfig(deps.configPath);
  try {
    await new Api(config.server, config.token, deps.fetchFn).logout();
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) throw e;
    deps.log("token 已失效，仅删除本地配置");
  }
  await deleteConfig(deps.configPath);
  deps.log("已退出登录");
}
