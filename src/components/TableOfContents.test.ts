import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// TOC 组件契约测试：
// 1) 飞书文档式大纲关键结构与视觉特征（章节分组折叠/单行省略+tooltip/中性导轨+滑动强调色指示条）
// 2) 不在暗色模式误用亮橙色 --color-border 作导轨线
// 3) 兼容 Astro View Transitions 的脚本钩子与预览页 data-toc-link 白名单
const src = readFileSync(
  fileURLToPath(new URL("./TableOfContents.astro", import.meta.url)),
  "utf8"
);

describe("TableOfContents 飞书文档 × FluxBlog 大纲设计契约", () => {
  it("具备章节分组、可折叠小节与全部收起/展开能力", () => {
    expect(src).toContain("data-toc-group");
    expect(src).toContain("data-toc-group-toggle");
    expect(src).toContain("data-toc-toggle-all");
    expect(src).toContain("toc-children-wrap");
  });

  it("采用单行省略 + title 全文提示，搭配中性导轨与滑动激活条", () => {
    expect(src).toContain("white-space: nowrap");
    expect(src).toContain("text-overflow: ellipsis");
    expect(src).toContain("title={h.text}");
    expect(src).toContain("title={section.parent.text}");
    expect(src).toContain("title={child.text}");
    expect(src).toContain("data-toc-indicator");
    expect(src).toContain("var(--color-accent)");
    expect(src).not.toContain("var(--color-border)");
  });

  it("脚本支持 Astro ClientRouter 重跑与清理，保留预览 iframe 钩子", () => {
    expect(src).toContain("data-toc-link");
    expect(src).toContain("data-toc-id");
    expect(src).toContain("data-astro-rerun");
    expect(src).toContain("astro:before-swap");
    expect(src).toContain("__tocCleanup");
  });

  it("宽屏以下隐藏、目录与正文并排 sticky", () => {
    expect(src).toContain("max-width: 1279.98px");
    expect(src).toContain("display: none");
    expect(src).toContain("position: sticky");
  });
});

// 回归：无 h2/h3 时组件早退不渲染 <aside>，若容器仍无条件带 xl:max-w-6xl，
// main 的 flex-1 会撑满 1152px 容器并左移到目录原位（曾经的线上表现）。
// 容器加宽必须与目录同时存在，否则退回站点标准宽 max-w-3xl 居中。
const postPages = [
  "../pages/posts/[...slug]/index.astro",
  "../pages/private/[...slug]/index.astro",
  "../pages/preview/[...slug]/index.astro",
  "../pages/preview-draft/[id].astro",
] as const;

describe("文章页容器宽度随目录存在与否切换", () => {
  it.each(postPages)("%s 不再无条件加宽到 xl:max-w-6xl", page => {
    const pageSrc = readFileSync(
      fileURLToPath(new URL(page, import.meta.url)),
      "utf8"
    );
    expect(pageSrc).not.toContain('class="app-layout flex gap-8 xl:max-w-6xl"');
  });

  it.each(postPages)("%s 的 xl:max-w-6xl 绑定在有目录时", page => {
    const pageSrc = readFileSync(
      fileURLToPath(new URL(page, import.meta.url)),
      "utf8"
    );
    expect(pageSrc).toContain('"app-layout flex gap-8"');
    expect(pageSrc).toContain('{ "xl:max-w-6xl": tocHeadings.length > 0 }');
  });
});
