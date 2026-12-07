import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { openEditor, type Context } from "../context.js";
import { CliError } from "../errors.js";
import {
  draftToMarkdown,
  newReportTemplate,
  parseMarkdownFile,
  readMeta,
  stringifyMarkdownFile,
  writeBackIds,
} from "../frontmatter.js";
import { pushFile } from "./push.js";

export interface ReportInitOptions {
  output?: string;
  title?: string;
  edit?: boolean;
  force?: boolean;
  fromDailies?: boolean;
}

export interface ReportPushOptions {
  publish?: boolean;
  force?: boolean;
  dryRun?: boolean;
}

function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

function formatUtcDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function normalizeWeekStart(input?: string, now = new Date()): {
  monday: string;
  isoYear: number;
  isoWeek: number;
  weekSlugPart: string;
} {
  let targetDate: Date;
  if (!input) {
    targetDate = parseUtcDate(formatLocalDate(now));
  } else if (/^\d{4}-[Ww]\d{2}$/.test(input)) {
    const year = Number(input.slice(0, 4));
    const week = Number(input.slice(6));
    if (week < 1 || week > 53) throw new CliError(`无效的周编号：${input}`);
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const offset = (jan4.getUTCDay() + 6) % 7;
    const w1Mon = new Date(jan4.getTime());
    w1Mon.setUTCDate(jan4.getUTCDate() - offset);
    targetDate = new Date(w1Mon.getTime());
    targetDate.setUTCDate(w1Mon.getUTCDate() + (week - 1) * 7);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    targetDate = parseUtcDate(input);
  } else {
    throw new CliError("日期/周格式须为 YYYY-MM-DD 或 YYYY-Www");
  }

  const monOffset = (targetDate.getUTCDay() + 6) % 7;
  const mon = new Date(targetDate.getTime());
  mon.setUTCDate(targetDate.getUTCDate() - monOffset);
  const monday = formatUtcDate(mon);

  const thursday = new Date(mon.getTime());
  thursday.setUTCDate(mon.getUTCDate() + 3);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const j4Offset = (jan4.getUTCDay() + 6) % 7;
  const w1Mon = new Date(jan4.getTime());
  w1Mon.setUTCDate(jan4.getUTCDate() - j4Offset);
  const isoWeek =
    Math.round((mon.getTime() - w1Mon.getTime()) / (7 * 86400_000)) + 1;
  const weekSlugPart = `${isoYear}-w${String(isoWeek).padStart(2, "0")}`;
  return { monday, isoYear, isoWeek, weekSlugPart };
}

export async function reportDailyCommand(
  ctx: Context,
  dateArg: string | undefined,
  opts: ReportInitOptions = {},
  editor: (file: string) => void = openEditor
): Promise<string> {
  const dateStr = dateArg ?? formatLocalDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new CliError("日期格式须为 YYYY-MM-DD");
  }
  const slug = `daily-${dateStr}`;
  const target = opts.output ?? `${slug}.md`;
  if (existsSync(target) && !opts.force) {
    throw new CliError(`${target} 已存在，加 --force 覆盖`);
  }

  const existingList = await ctx.api.listDrafts("daily");
  const existing = existingList.find(
    d => d.reportDate === dateStr || d.slug === slug
  );
  if (existing) {
    const full = await ctx.api.getDraft(existing.id);
    await writeFile(target, draftToMarkdown(full), "utf8");
    ctx.log(
      `已拉取远端日报：${target}（id=${full.id}，version=${full.version}）`
    );
  } else {
    const title = opts.title ?? `${dateStr} 日报`;
    const body =
      "### 今日完成\n\n- \n\n### 问题与思考\n\n- \n\n### 明日计划\n\n- \n";
    await writeFile(
      target,
      newReportTemplate({
        kind: "daily",
        reportDate: dateStr,
        slug,
        title,
        body,
      }),
      "utf8"
    );
    ctx.log(`已创建日报模板：${target}，写完后运行 fluxblog report push ${target} --publish`);
  }

  if (opts.edit) editor(target);
  return target;
}

export async function reportWeeklyCommand(
  ctx: Context,
  weekArg: string | undefined,
  opts: ReportInitOptions = {},
  editor: (file: string) => void = openEditor
): Promise<string> {
  const { monday, isoYear, isoWeek, weekSlugPart } = normalizeWeekStart(weekArg);
  const slug = `weekly-${weekSlugPart}`;
  const target = opts.output ?? `${slug}.md`;
  if (existsSync(target) && !opts.force) {
    throw new CliError(`${target} 已存在，加 --force 覆盖`);
  }

  const existingList = await ctx.api.listDrafts("weekly");
  const existing = existingList.find(
    d => d.reportDate === monday || d.slug === slug
  );
  if (existing) {
    const full = await ctx.api.getDraft(existing.id);
    await writeFile(target, draftToMarkdown(full), "utf8");
    ctx.log(
      `已拉取远端周报：${target}（id=${full.id}，version=${full.version}）`
    );
  } else {
    let body =
      "### 本周核心产出\n\n- \n\n### 重点复盘与问题\n\n- \n\n### 下周规划\n\n- \n";
    if (opts.fromDailies) {
      const wk = await ctx.api.getReportWeek(monday, true);
      if (wk.dailies.length > 0) {
        const blocks = wk.dailies.map(
          d =>
            `#### ${d.reportDate ?? ""}（${d.title}）\n\n${(d.markdown || "").trim() || "_（空）_"}`
        );
        body += `\n---\n\n### 本周日报参考\n\n${blocks.join("\n\n")}\n`;
      }
    }
    const title =
      opts.title ?? `${isoYear} 年第 ${String(isoWeek).padStart(2, "0")} 周周报`;
    await writeFile(
      target,
      newReportTemplate({
        kind: "weekly",
        reportDate: monday,
        slug,
        title,
        body,
      }),
      "utf8"
    );
    ctx.log(`已创建周报模板：${target}，写完后运行 fluxblog report push ${target} --publish`);
  }

  if (opts.edit) editor(target);
  return target;
}

export async function reportPushCommand(
  ctx: Context,
  filePath: string,
  opts: ReportPushOptions = {}
): Promise<void> {
  const source = await readFile(filePath, "utf8");
  const meta = readMeta(parseMarkdownFile(source));
  if (meta.kind !== "daily" && meta.kind !== "weekly") {
    throw new CliError("该文件不是日报/周报（frontmatter 缺少 kind: daily|weekly）");
  }
  const pushed = await pushFile(ctx, filePath, {
    force: opts.force,
    dryRun: opts.dryRun,
  });
  if (opts.publish && !opts.dryRun && pushed.id !== undefined) {
    const res = await ctx.api.publish(pushed.id, { visibility: "private" });
    if (res.noop) {
      ctx.log("已是最新发布版本，无需重复发布");
    } else {
      ctx.log(`已发布（${res.visibility}，status=${res.status}）`);
    }
    const draft = await ctx.api.getDraft(pushed.id);
    const file = parseMarkdownFile(await readFile(filePath, "utf8"));
    writeBackIds(file, { version: draft.version });
    await writeFile(filePath, stringifyMarkdownFile(file), "utf8");
  }
}
