import { randomBytes } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEditor, type Context } from "../context.js";
import { draftToMarkdown } from "../frontmatter.js";
import { fetchDraftBySlug } from "./pull.js";
import { pushFile } from "./push.js";

// edit：pull 到临时文件 → $EDITOR → 有改动则 push。
// push 失败保留临时文件并打印路径，避免丢失修改。
export async function editCommand(
  ctx: Context,
  slug: string,
  editor: (file: string) => void = openEditor
): Promise<void> {
  const draft = await fetchDraftBySlug(ctx, slug);
  const original = draftToMarkdown(draft);
  const tmp = join(tmpdir(), `fluxblog-${slug}-${randomBytes(4).toString("hex")}.md`);
  await writeFile(tmp, original, "utf8");
  editor(tmp);
  const edited = await readFile(tmp, "utf8");
  if (edited === original) {
    await rm(tmp, { force: true });
    ctx.log("没有改动，未推送");
    return;
  }
  try {
    await pushFile(ctx, tmp);
  } catch (e) {
    ctx.log(`推送失败，修改保留在：${tmp}`);
    throw e;
  }
  await rm(tmp, { force: true });
}
