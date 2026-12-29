import { describe, expect, it } from "vitest";
import { extractHeadings } from "./extractHeadings";
import { renderMarkdown } from "./renderMarkdown";

describe("extractHeadings", () => {
  it("剥离行内代码、加粗、链接等 markdown 语法", () => {
    const md = [
      "## 1. 先分清 **ACP** 和 [MCP](https://example.com)",
      "### 2.1 握手：对版本，报能力（`initialize`）",
      "### 第 1 步：用 `_meta` 给回复贴上编号",
    ].join("\n\n");

    expect(extractHeadings(md)).toEqual([
      { depth: 2, text: "1. 先分清 ACP 和 MCP", id: "1-先分清-acp-和-mcp" },
      {
        depth: 3,
        text: "2.1 握手：对版本，报能力（initialize）",
        id: "21-握手对版本报能力initialize",
      },
      {
        depth: 3,
        text: "第 1 步：用 _meta 给回复贴上编号",
        id: "第-1-步用-_meta-给回复贴上编号",
      },
    ]);
  });

  it("忽略围栏代码块和引用块中的 # 行", () => {
    const md = [
      "## 真实标题",
      "```markdown",
      "## 代码块里的伪标题",
      "### 也是伪标题",
      "```",
      "> ## 引用里的伪标题",
      "### 真实子标题",
    ].join("\n\n");

    expect(extractHeadings(md).map(h => h.text)).toEqual([
      "真实标题",
      "真实子标题",
    ]);
  });

  it("生成的 id 与 renderMarkdown/rehype-slug 完全一致（含重名标题）", async () => {
    const md = [
      "# 主标题",
      "## 注意事项",
      "正文",
      "### 子节 `foo/bar`",
      "## 注意事项",
    ].join("\n\n");

    const headings = extractHeadings(md);
    const html = await renderMarkdown(md);
    const renderedIds = Array.from(
      html.matchAll(/<h[23][^>]*id="([^"]+)"/g),
      m => m[1]
    );

    expect(headings.map(h => h.id)).toEqual(renderedIds);
    expect(headings.map(h => h.id)).toEqual([
      "注意事项",
      "子节-foobar",
      "注意事项-1",
    ]);
  });

  it("空输入或无 h2/h3 时返回空数组", () => {
    expect(extractHeadings("")).toEqual([]);
    expect(extractHeadings("# 只有 H1\n\n#### 只有 H4")).toEqual([]);
  });
});
