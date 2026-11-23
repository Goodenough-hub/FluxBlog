import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Context } from "../context.js";
import { CliError } from "../errors.js";

// upload：只上传图片，打印公开 URL 与 Markdown 片段。
export async function uploadCommand(ctx: Context, files: string[]): Promise<void> {
  if (files.length === 0) throw new CliError("用法：fluxblog upload <image...>");
  const paths = [...new Set(files.map(f => resolve(f)))];
  const missing = paths.filter(p => !existsSync(p));
  if (missing.length > 0) throw new CliError(`文件不存在：${missing.join("、")}`);
  for (const path of paths) {
    const prepared = await ctx.prepare(path);
    const asset = await ctx.api.uploadAsset(prepared.data, prepared.filename, prepared.mime);
    const alt = basename(path).replace(/\.[^.]+$/, "");
    ctx.log(`${path}`);
    ctx.log(`  URL：${ctx.api.server}${asset.url}`);
    ctx.log(`  Markdown：![${alt}](${asset.url})`);
  }
}
