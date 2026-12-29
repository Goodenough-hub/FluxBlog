import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { API_PREFIX, type Draft, type DraftInput, type ID } from "../api.js";
import type { Context } from "../context.js";
import { ApiError, CliError } from "../errors.js";
import {
  keyLine,
  parseMarkdownFile,
  readMeta,
  stringifyMarkdownFile,
  writeBackIds,
  type PostMeta,
} from "../frontmatter.js";
import {
  applyReplacements,
  findImageRefs,
  isLocalImage,
  resolveImagePath,
  resolveLocalImages,
} from "../images.js";
import { resolveProject } from "../projects.js";

export interface PushOptions {
  force?: boolean;
  dryRun?: boolean;
}

export interface PushResult {
  // dry-run 且是新文章时没有 id
  id?: ID;
  version?: number;
  created: boolean;
  meta: PostMeta;
  // 提交给服务端的正文（图片地址已替换）
  markdown: string;
  cover: string;
}

// push：本地 md → 远端草稿。本地正文不改，只回写 frontmatter 的 id、version。
export async function pushFile(
  ctx: Context,
  filePath: string,
  opts: PushOptions = {}
): Promise<PushResult> {
  const { api, log } = ctx;
  const source = await readFile(filePath, "utf8");
  const file = parseMarkdownFile(source);
  const meta = readMeta(file);
  const baseDir = dirname(filePath);

  // 0. 项目按名称解析为 id（dry-run 不发请求，也不提前校验存在性）
  let projectId: number | undefined;
  if (meta.project) {
    if (opts.dryRun) {
      log(`项目：${meta.project}（push 时解析为 projectId）`);
    } else {
      projectId = (await resolveProject(api, meta.project)).id;
    }
  }

  // 1. 定位本地图片（正文 + cover），缺失文件带行号报错
  const images = resolveLocalImages(findImageRefs(file.body), baseDir, file.bodyLine);
  let coverPath: string | null = null;
  if (meta.cover && isLocalImage(meta.cover)) {
    coverPath = resolveImagePath(meta.cover, baseDir);
    if (!coverPath) {
      throw new CliError(
        `第 ${keyLine(file, "cover") ?? "?"} 行：cover 图片不存在 ${meta.cover}`
      );
    }
  }

  // 2. 预处理并上传；同一文件本次只传一次
  const urls = new Map<string, string>();
  const display = (p: string) => relative(process.cwd(), p) || p;
  for (const path of [...images.map(i => i.path), ...(coverPath ? [coverPath] : [])]) {
    if (urls.has(path)) continue;
    const prepared = await ctx.prepare(path);
    if (opts.dryRun) {
      // 后端按上传内容的 sha256 生成地址，本地可直接算出
      const sha = createHash("sha256").update(prepared.data).digest("hex");
      urls.set(path, `${API_PREFIX}/media/${sha}`);
      log(`将上传：${display(path)}（${prepared.mime}，${prepared.data.byteLength} 字节）`);
    } else {
      const asset = await api.uploadAsset(prepared.data, prepared.filename, prepared.mime);
      urls.set(path, asset.url);
      log(`已上传：${display(path)} → ${asset.url}`);
    }
  }

  const markdown = applyReplacements(
    file.body,
    images.map(i => ({ start: i.ref.start, end: i.ref.end, text: urls.get(i.path)! }))
  );
  const cover = coverPath ? urls.get(coverPath)! : (meta.cover ?? "");

  const input: DraftInput = {
    slug: meta.slug,
    title: meta.title,
    description: meta.description,
    tags: meta.tags,
    cover,
    markdown,
    ...(meta.kind ? { kind: meta.kind } : {}),
    ...(meta.reportDate ? { reportDate: meta.reportDate } : {}),
    ...(meta.kind && meta.kind !== "post" ? { visibility: "private" as const } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
  };

  if (opts.dryRun) {
    for (const i of images) {
      log(`第 ${i.fileLine} 行：${i.ref.url} → ${urls.get(i.path)}`);
    }
    if (coverPath) log(`cover：${meta.cover} → ${cover}`);
    if (meta.id === undefined) {
      log(`将新建草稿：POST /drafts（slug=${meta.slug}）`);
    } else if (opts.force) {
      log(`将更新草稿：PATCH /drafts/${meta.id}（--force：baseVersion 取远端最新）`);
    } else {
      log(`将更新草稿：PATCH /drafts/${meta.id}（baseVersion=${meta.version}）`);
    }
    log("dry-run：未发送任何写请求");
    return { id: meta.id, version: meta.version, created: false, meta, markdown, cover };
  }

  // 3. 写入远端
  let draft: Draft;
  const created = meta.id === undefined;
  if (meta.id === undefined) {
    draft = await createDraft(ctx, input);
  } else {
    draft = await updateDraft(ctx, meta.id, meta.version, input, opts.force === true);
  }

  // 4. 回写 frontmatter 的 id、version；正文保持原样
  writeBackIds(file, { id: draft.id, version: draft.version });
  await writeFile(filePath, stringifyMarkdownFile(file), "utf8");
  log(
    `${created ? "已新建" : "已更新"}草稿：${draft.slug}（id=${draft.id}，version=${draft.version}）`
  );
  return { id: draft.id, version: draft.version, created, meta, markdown, cover };
}

async function createDraft(ctx: Context, input: DraftInput): Promise<Draft> {
  try {
    return await ctx.api.createDraft(input);
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      throw new CliError(
        `slug ${input.slug} 已存在：用 fluxblog pull ${input.slug} 获取远端文章，或修改 slug`
      );
    }
    throw e;
  }
}

function serverVersionOf(body: unknown): number | undefined {
  if (body && typeof body === "object" && "serverVersion" in body) {
    return typeof body.serverVersion === "number" ? body.serverVersion : undefined;
  }
  return undefined;
}

async function updateDraft(
  ctx: Context,
  id: ID,
  version: number | undefined,
  input: DraftInput,
  force: boolean
): Promise<Draft> {
  const notFound = () =>
    new CliError(
      `远端草稿不存在（id=${id}）：可能已删除；删掉 frontmatter 的 id、version 后再 push 会新建`
    );
  let baseVersion = version;
  try {
    if (force) {
      baseVersion = (await ctx.api.getDraft(id)).version;
    } else if (baseVersion === undefined) {
      throw new CliError(
        "frontmatter 有 id 但缺少 version：先 fluxblog pull 获取最新版本，或加 --force 覆盖"
      );
    }
    return await ctx.api.updateDraft(id, input, baseVersion);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.status === 404) throw notFound();
    if (e.status === 409) {
      // 版本一致仍冲突，说明是 slug 唯一约束
      const serverVersion = serverVersionOf(e.body);
      if (serverVersion !== undefined && serverVersion === baseVersion) {
        throw new CliError(`slug ${input.slug} 已被其他文章占用，请修改 slug`);
      }
      throw new CliError(
        `远端已有更新（远端 version=${serverVersion ?? "?"}，本地 version=${baseVersion}）：` +
          `先 fluxblog pull ${input.slug} 合并，或加 --force 覆盖远端`
      );
    }
    throw e;
  }
}
