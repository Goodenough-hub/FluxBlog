import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { findDraftBySlug, type Draft } from "../api.js";
import type { Context } from "../context.js";
import { CliError } from "../errors.js";
import { assertValidSlug, draftToMarkdown } from "../frontmatter.js";

export interface PullOptions {
  output?: string;
  force?: boolean;
}

// 按 slug 取远端完整草稿：GET /drafts 找 id → GET /drafts/:id。
export async function fetchDraftBySlug(ctx: Context, slug: string): Promise<Draft> {
  assertValidSlug(slug);
  const summary = await findDraftBySlug(ctx.api, slug);
  return ctx.api.getDraft(summary.id);
}

// pull：远端 → 本地 md（frontmatter 含 id、version）；目标已存在需 --force。
export async function pullCommand(
  ctx: Context,
  slug: string,
  opts: PullOptions = {}
): Promise<string> {
  const target = opts.output ?? `${slug}.md`;
  if (existsSync(target) && !opts.force) {
    throw new CliError(`${target} 已存在，加 --force 覆盖`);
  }
  const draft = await fetchDraftBySlug(ctx, slug);
  await writeFile(target, draftToMarkdown(draft), "utf8");
  ctx.log(`已拉取：${draft.slug} → ${target}（id=${draft.id}，version=${draft.version}）`);
  return target;
}
