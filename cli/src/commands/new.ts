import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { openEditor } from "../context.js";
import { CliError } from "../errors.js";
import { assertValidSlug, newPostTemplate } from "../frontmatter.js";

export interface NewOptions {
  title?: string;
  edit?: boolean;
  project?: string;
}

// new：在当前目录生成 <slug>.md 模板，--edit 打开 $EDITOR。
export async function newCommand(
  slug: string,
  opts: NewOptions,
  log: (message: string) => void,
  editor: (file: string) => void = openEditor
): Promise<string> {
  assertValidSlug(slug);
  const project = opts.project?.trim();
  if (opts.project !== undefined && !project) {
    throw new CliError("项目名称不能为空");
  }
  const target = `${slug}.md`;
  if (existsSync(target)) throw new CliError(`${target} 已存在`);
  await writeFile(target, newPostTemplate(slug, opts.title ?? slug, project), "utf8");
  log(`已创建：${target}，写完后运行 fluxblog push ${target}`);
  if (opts.edit) editor(target);
  return target;
}
