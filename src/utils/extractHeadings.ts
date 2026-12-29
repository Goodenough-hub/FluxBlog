/**
 * 从 markdown 提取 h2/h3 标题（AST 解析，与 renderMarkdown/rehype-slug 同源）。
 * - 使用 remark-parse + remark-gfm：自动跳过代码块、注释、引用块里的伪标题
 * - 提取纯文本作为展示文案，剥离反引号、加粗、链接等行内语法
 * - 用 GithubSlugger 实例按文档顺序生成 id（含 h1~h6），保证与 rehype-slug 重名序号一致
 */
import GithubSlugger from "github-slugger";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

export interface TocHeading {
  depth: 2 | 3;
  text: string;
  id: string;
}

interface MdastNode {
  type: string;
  depth?: number;
  value?: string;
  alt?: string;
  children?: MdastNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** 提取 mdast 节点纯文本，对齐 hast-util-to-string 对标题文本的处理。 */
function extractText(node: MdastNode): string {
  if (typeof node.value === "string") {
    return node.type === "html" ? "" : node.value;
  }
  if (node.type === "image") {
    return node.alt ?? "";
  }
  if (!Array.isArray(node.children)) {
    return "";
  }
  return node.children.map(extractText).join("");
}

/** 从 markdown 字符串提取所有 h2/h3 标题及其与 rehype-slug 一致的 id。 */
export function extractHeadings(md: string): TocHeading[] {
  if (!md) return [];
  const tree = parser.parse(md) as MdastNode;
  const slugger = new GithubSlugger();
  const headings: TocHeading[] = [];

  for (const node of tree.children ?? []) {
    if (node.type !== "heading" || typeof node.depth !== "number") continue;
    const text = extractText(node).trim();
    const id = slugger.slug(text);
    if (node.depth === 2 || node.depth === 3) {
      headings.push({ depth: node.depth, text, id });
    }
  }

  return headings;
}
