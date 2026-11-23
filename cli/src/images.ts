import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Html, Image, Nodes, Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { CliError } from "./errors.js";

// 正文中的一处图片引用。start/end 是图片地址原文在正文中的偏移（左闭右开），
// 替换只动这一段，alt、title、<img> 其他属性原样保留。
export interface ImageRef {
  kind: "markdown" | "html";
  url: string;
  start: number;
  end: number;
  // 地址所在行（正文内，1 起）
  line: number;
}

export interface LocalImage {
  ref: ImageRef;
  path: string;
  // 地址所在行（整个文件，1 起）
  fileLine: number;
}

export interface Replacement {
  start: number;
  end: number;
  text: string;
}

const IMG_SRC_RE =
  /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < offset; i = text.indexOf("\n", i + 1)) {
    line++;
  }
  return line;
}

// 在 `![alt](dest "title")` 原文里定位 dest：先按方括号配对跳过 alt，再读目标地址。
// 返回相对 src 的偏移；`<...>` 形式包含尖括号，替换时整体换成新地址。
export function locateDestination(
  src: string
): { start: number; end: number } | null {
  let i = 2;
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      i++;
    } else if (c === "[") {
      depth++;
    } else if (c === "]") {
      if (depth === 0) break;
      depth--;
    }
  }
  if (src[i + 1] !== "(") return null;
  let j = i + 2;
  while (j < src.length && /\s/.test(src[j]!)) j++;
  if (src[j] === "<") {
    let k = j + 1;
    while (k < src.length && src[k] !== ">") k += src[k] === "\\" ? 2 : 1;
    return { start: j, end: Math.min(k + 1, src.length) };
  }
  let k = j;
  let paren = 0;
  for (; k < src.length; k++) {
    const c = src[k]!;
    if (c === "\\") {
      k++;
      continue;
    }
    if (/\s/.test(c)) break;
    if (c === "(") {
      paren++;
    } else if (c === ")") {
      if (paren === 0) break;
      paren--;
    }
  }
  return { start: j, end: k };
}

function collect(node: Nodes, out: Array<Image | Html>): void {
  if (node.type === "image" || node.type === "html") {
    out.push(node);
    return;
  }
  if ("children" in node) {
    for (const child of node.children) collect(child, out);
  }
}

// 收集正文里的 `image` 节点与 html 节点中的 `<img src>`。
// 代码块、行内代码是 code/inlineCode 节点，天然不会被收集。
export function findImageRefs(body: string): ImageRef[] {
  const tree: Root = unified().use(remarkParse).use(remarkGfm).parse(body);
  const nodes: Array<Image | Html> = [];
  collect(tree, nodes);

  const refs: ImageRef[] = [];
  for (const node of nodes) {
    const begin = node.position?.start.offset;
    const finish = node.position?.end.offset;
    if (begin === undefined || finish === undefined) continue;
    const src = body.slice(begin, finish);
    if (node.type === "image") {
      const dest = locateDestination(src);
      if (!dest) continue;
      const start = begin + dest.start;
      refs.push({
        kind: "markdown",
        url: node.url,
        start,
        end: begin + dest.end,
        line: lineAt(body, start),
      });
      continue;
    }
    // html 节点：在原文（而非 node.value，引用块里会去掉 `> ` 前缀）上匹配，偏移才能对上
    for (const m of src.matchAll(IMG_SRC_RE)) {
      const value = m[1] ?? m[2] ?? m[3] ?? "";
      const quoted = m[3] === undefined ? 1 : 0;
      const start = begin + m.index + m[0].length - value.length - quoted;
      refs.push({
        kind: "html",
        url: value,
        start,
        end: start + value.length,
        line: lineAt(body, start),
      });
    }
  }
  return refs.sort((a, b) => a.start - b.start);
}

// 外链、data URI、站内绝对路径（/ 开头）不处理，其余视为本地文件。
export function isLocalImage(url: string): boolean {
  return url !== "" && !/^(https?:|data:)/i.test(url) && !url.startsWith("/");
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

// 按 md 所在目录解析本地图片路径；兼容 URL 编码写法（如 a%20b.png）。找不到返回 null。
export function resolveImagePath(
  url: string,
  baseDir: string,
  exists: (path: string) => boolean = isFile
): string | null {
  const candidates = [url];
  try {
    const decoded = decodeURIComponent(url);
    if (decoded !== url) candidates.push(decoded);
  } catch {
    // 非法百分号编码，按原文解析
  }
  for (const c of candidates) {
    const p = resolve(baseDir, c);
    if (exists(p)) return p;
  }
  return null;
}

// 筛出本地图片并解析路径；缺失的文件一次性报出，带文件行号。
export function resolveLocalImages(
  refs: ImageRef[],
  baseDir: string,
  bodyLine: number,
  exists: (path: string) => boolean = isFile
): LocalImage[] {
  const found: LocalImage[] = [];
  const missing: string[] = [];
  for (const ref of refs) {
    if (!isLocalImage(ref.url)) continue;
    const fileLine = bodyLine + ref.line - 1;
    const path = resolveImagePath(ref.url, baseDir, exists);
    if (path) {
      found.push({ ref, path, fileLine });
    } else {
      missing.push(`第 ${fileLine} 行：图片不存在 ${ref.url}`);
    }
  }
  if (missing.length > 0) throw new CliError(missing.join("\n"));
  return found;
}

// 从后往前替换，前面的偏移不受影响。
export function applyReplacements(text: string, reps: Replacement[]): string {
  let out = text;
  for (const r of [...reps].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, r.start) + r.text + out.slice(r.end);
  }
  return out;
}
