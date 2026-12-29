import type { DraftKind, DraftSummary } from "../api.js";
import type { Context } from "../context.js";
import { CliError } from "../errors.js";
import { formatRows } from "../table.js";

export interface ListOptions {
  status?: string;
  kind?: string;
  project?: string;
  json?: boolean;
}

export function formatTable(drafts: DraftSummary[]): string {
  const header = ["ID", "状态", "可见性", "项目", "版本", "更新时间", "SLUG", "标题"];
  const rows = drafts.map(d => [
    String(d.id),
    d.status,
    d.visibility,
    d.projectName ?? "",
    String(d.version),
    d.updatedAt ? new Date(d.updatedAt).toLocaleString("zh-CN", { hour12: false }) : "",
    d.slug,
    d.title,
  ]);
  return formatRows(header, rows);
}

export async function listCommand(ctx: Context, opts: ListOptions = {}): Promise<void> {
  if (opts.status && opts.status !== "draft" && opts.status !== "published") {
    throw new CliError("--status 只能是 draft 或 published");
  }
  if (
    opts.kind &&
    opts.kind !== "post" &&
    opts.kind !== "daily" &&
    opts.kind !== "weekly" &&
    opts.kind !== "report"
  ) {
    throw new CliError("--kind 只能是 post、daily、weekly 或 report");
  }
  let drafts = await ctx.api.listDrafts(opts.kind as DraftKind | "report" | undefined);
  if (opts.status) drafts = drafts.filter(d => d.status === opts.status);
  if (opts.project !== undefined) {
    const project = opts.project.trim();
    drafts = drafts.filter(d => (d.projectName ?? "") === project);
  }
  if (opts.json) {
    ctx.log(JSON.stringify(drafts, null, 2));
  } else if (drafts.length === 0) {
    ctx.log("没有文章");
  } else {
    ctx.log(formatTable(drafts));
  }
}
