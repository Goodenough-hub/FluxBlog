import { readFile, writeFile } from "node:fs/promises";
import type { Project } from "../api.js";
import { findDraftBySlug } from "../api.js";
import type { Context } from "../context.js";
import { ApiError, CliError } from "../errors.js";
import {
  assertValidSlug,
  parseMarkdownFile,
  readMeta,
  stringifyMarkdownFile,
  writeProject,
} from "../frontmatter.js";
import { resolveProject } from "../projects.js";
import { formatRows } from "../table.js";
import { isFileTarget } from "./publish.js";

export interface ProjectListOptions {
  json?: boolean;
}

export interface ProjectCreateOptions {
  intro?: string;
}

export interface ProjectRenameOptions {
  intro?: string;
}

export function formatProjectTable(projects: Project[]): string {
  const header = ["ID", "名称", "已发布文章", "简介"];
  const rows = projects.map(p => [
    String(p.id),
    p.name,
    String(p.postCount ?? 0),
    p.intro ?? "",
  ]);
  return formatRows(header, rows);
}

export async function projectListCommand(
  ctx: Context,
  opts: ProjectListOptions = {}
): Promise<Project[]> {
  const projects = await ctx.api.listProjects();
  if (opts.json) {
    ctx.log(JSON.stringify(projects, null, 2));
  } else if (projects.length === 0) {
    ctx.log("没有项目");
  } else {
    ctx.log(formatProjectTable(projects));
  }
  return projects;
}

export async function projectCreateCommand(
  ctx: Context,
  name: string,
  opts: ProjectCreateOptions = {}
): Promise<Project> {
  const trimmed = name.trim();
  if (!trimmed) throw new CliError("项目名称不能为空");
  try {
    const p = await ctx.api.createProject({ name: trimmed, intro: opts.intro });
    ctx.log(`已创建项目：${p.name}（id=${p.id}）`);
    return p;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      throw new CliError(`项目名称已存在：${trimmed}`);
    }
    throw e;
  }
}

export async function projectRenameCommand(
  ctx: Context,
  ref: string,
  newName: string,
  opts: ProjectRenameOptions = {}
): Promise<Project> {
  const name = newName.trim();
  if (!name) throw new CliError("项目名称不能为空");
  const project = await resolveProject(ctx.api, ref);
  try {
    const updated = await ctx.api.updateProject(project.id, {
      name,
      ...(opts.intro !== undefined ? { intro: opts.intro } : {}),
    });
    ctx.log(`已重命名项目：${project.name} → ${updated.name}（id=${updated.id}）`);
    return updated;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      throw new CliError(`项目名称已存在：${name}`);
    }
    throw e;
  }
}

export async function projectDeleteCommand(
  ctx: Context,
  ref: string
): Promise<void> {
  const project = await resolveProject(ctx.api, ref);
  await ctx.api.deleteProject(project.id);
  ctx.log(`已删除项目：${project.name}（id=${project.id}），其文章变为未归类`);
}

// 远端草稿不存在时把 404 改写成明确提示。
async function setDraftProjectChecked(
  ctx: Context,
  id: number | string,
  projectId: number | null
): Promise<void> {
  try {
    await ctx.api.setDraftProject(id, projectId);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      throw new CliError(
        `远端草稿不存在（id=${id}）：可能已删除；删掉 frontmatter 的 id、version 后会新建`
      );
    }
    throw e;
  }
}

export async function projectSetCommand(
  ctx: Context,
  target: string,
  ref: string
): Promise<void> {
  const project = await resolveProject(ctx.api, ref);
  if (isFileTarget(target)) {
    const source = await readFile(target, "utf8");
    const file = parseMarkdownFile(source);
    const meta = readMeta(file);
    if (meta.kind && meta.kind !== "post") {
      throw new CliError("日报与周报不能归属项目");
    }
    writeProject(file, project.name);
    await writeFile(target, stringifyMarkdownFile(file), "utf8");
    if (meta.id !== undefined) {
      await setDraftProjectChecked(ctx, meta.id, project.id);
      ctx.log(`已设置项目：${meta.slug} → ${project.name}（id=${project.id}）`);
    } else {
      ctx.log(`已写入 frontmatter project: ${project.name}（首次 push 时生效）`);
    }
    return;
  }
  assertValidSlug(target);
  const draft = await findDraftBySlug(ctx.api, target);
  await setDraftProjectChecked(ctx, draft.id, project.id);
  ctx.log(`已设置项目：${draft.slug} → ${project.name}（id=${project.id}）`);
}

export async function projectUnsetCommand(
  ctx: Context,
  target: string
): Promise<void> {
  if (isFileTarget(target)) {
    const source = await readFile(target, "utf8");
    const file = parseMarkdownFile(source);
    const meta = readMeta(file);
    writeProject(file, undefined);
    await writeFile(target, stringifyMarkdownFile(file), "utf8");
    if (meta.id !== undefined) {
      await setDraftProjectChecked(ctx, meta.id, null);
      ctx.log(`已清空项目：${meta.slug}`);
    } else {
      ctx.log("已移除 frontmatter 的 project（首次 push 时生效）");
    }
    return;
  }
  assertValidSlug(target);
  const draft = await findDraftBySlug(ctx.api, target);
  await setDraftProjectChecked(ctx, draft.id, null);
  ctx.log(`已清空项目：${draft.slug}`);
}
