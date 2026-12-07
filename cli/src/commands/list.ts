import type { DraftKind, DraftSummary } from "../api.js";
import type { Context } from "../context.js";
import { CliError } from "../errors.js";

export interface ListOptions {
  status?: string;
  kind?: string;
  json?: boolean;
}

// 中文按两列宽计，保证表格对齐
function width(s: string): number {
  let w = 0;
  for (const ch of s) w += /[\u1100-\uffff]/.test(ch) ? 2 : 1;
  return w;
}

function pad(s: string, w: number): string {
  return s + " ".repeat(Math.max(0, w - width(s)));
}

export function formatTable(drafts: DraftSummary[]): string {
  const header = ["ID", "状态", "可见性", "版本", "更新时间", "SLUG", "标题"];
  const rows = drafts.map(d => [
    String(d.id),
    d.status,
    d.visibility,
    String(d.version),
    d.updatedAt ? new Date(d.updatedAt).toLocaleString("zh-CN", { hour12: false }) : "",
    d.slug,
    d.title,
  ]);
  const widths = header.map((h, i) =>
    Math.max(width(h), ...rows.map(r => width(r[i]!)))
  );
  return [header, ...rows]
    .map(r =>
      r
        .map((c, i) => (i === r.length - 1 ? c : pad(c, widths[i]!)))
        .join("  ")
    )
    .join("\n");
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
  if (opts.json) {
    ctx.log(JSON.stringify(drafts, null, 2));
  } else if (drafts.length === 0) {
    ctx.log("没有文章");
  } else {
    ctx.log(formatTable(drafts));
  }
}
