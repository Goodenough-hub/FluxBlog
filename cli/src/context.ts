import { spawnSync } from "node:child_process";
import type { Api } from "./api.js";
import { CliError } from "./errors.js";
import type { PrepareFn } from "./prepare.js";

// 命令运行所需的外部依赖，测试时注入假实现（mock fetch、假图片处理）。
export interface Context {
  api: Api;
  prepare: PrepareFn;
  log: (message: string) => void;
}

// 项目 lint 禁用 console，输出统一走 stdout/stderr。
export function printOut(message: string): void {
  process.stdout.write(message + "\n");
}

export function printErr(message: string): void {
  process.stderr.write(message + "\n");
}

// 用 $EDITOR 打开文件（未设置时用 vi）。EDITOR 可带参数（如 "code -w"），交给 shell 解析。
export function openEditor(file: string): void {
  const editor = process.env.EDITOR || "vi";
  const quoted = `'${file.replace(/'/g, `'\\''`)}'`;
  const r = spawnSync(`${editor} ${quoted}`, { stdio: "inherit", shell: true });
  if (r.error) throw new CliError(`无法启动编辑器 ${editor}：${r.error.message}`);
  if (r.status !== 0) throw new CliError(`编辑器 ${editor} 异常退出（code ${r.status}）`);
}
