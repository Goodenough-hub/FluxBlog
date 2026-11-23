import { existsSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { findDraftBySlug, type ID, type PublishInput } from "../api.js";
import type { Context } from "../context.js";
import { CliError } from "../errors.js";
import {
  assertValidSlug,
  parseMarkdownFile,
  readMeta,
  stringifyMarkdownFile,
  writeBackIds,
} from "../frontmatter.js";
import { parseTimeArg } from "../time.js";
import { pushFile } from "./push.js";

export interface PublishOptions {
  private?: boolean;
  at?: string;
  schedule?: string;
}

// 参数以 .md 结尾或是已存在的文件 → 按文件处理，否则视为 slug。
export function isFileTarget(target: string): boolean {
  return target.endsWith(".md") || (existsSync(target) && statSync(target).isFile());
}

export function buildPublishInput(
  opts: PublishOptions,
  fileVisibility?: "public" | "private"
): PublishInput {
  if (opts.at && opts.schedule) {
    throw new CliError("--at 与 --schedule 不能同时使用");
  }
  const input: PublishInput = {};
  const visibility = opts.private ? "private" : fileVisibility;
  if (visibility) input.visibility = visibility;
  if (opts.at) input.publishedAt = parseTimeArg(opts.at);
  if (opts.schedule) input.scheduledPublishAt = parseTimeArg(opts.schedule);
  return input;
}

// publish：文件参数先 push 再发布，完成后回写 version；slug 参数直接发布。
export async function publishCommand(
  ctx: Context,
  target: string,
  opts: PublishOptions = {}
): Promise<void> {
  let id: ID;
  let input: PublishInput;
  const fromFile = isFileTarget(target);
  if (fromFile) {
    // 先校验参数，避免 push 成功后才发现时间格式错误
    const meta = readMeta(parseMarkdownFile(await readFile(target, "utf8")));
    input = buildPublishInput(opts, meta.visibility);
    const pushed = await pushFile(ctx, target);
    id = pushed.id!;
  } else {
    assertValidSlug(target);
    input = buildPublishInput(opts);
    id = (await findDraftBySlug(ctx.api, target)).id;
  }

  const res = await ctx.api.publish(id, input);
  if (res.scheduled) {
    ctx.log(`已设置定时发布：${res.scheduledPublishAt}（${res.visibility}）`);
  } else if (res.noop) {
    ctx.log("已是最新发布版本，无需重复发布");
  } else {
    ctx.log(`已发布（${res.visibility}，status=${res.status}）`);
  }

  if (fromFile) {
    // 发布会创建检查点，以远端最新 version 为准回写
    const draft = await ctx.api.getDraft(id);
    const file = parseMarkdownFile(await readFile(target, "utf8"));
    writeBackIds(file, { version: draft.version });
    await writeFile(target, stringifyMarkdownFile(file), "utf8");
  }
}

// unpublish：POST /drafts/:id/unpublish。文件参数优先用 frontmatter 的 id。
export async function unpublishCommand(ctx: Context, target: string): Promise<void> {
  let id: ID;
  if (isFileTarget(target)) {
    const meta = readMeta(parseMarkdownFile(await readFile(target, "utf8")));
    id = meta.id ?? (await findDraftBySlug(ctx.api, meta.slug)).id;
  } else {
    assertValidSlug(target);
    id = (await findDraftBySlug(ctx.api, target)).id;
  }
  const res = await ctx.api.unpublish(id);
  ctx.log(`已撤回（status=${res.status}）`);
}
