import { describe, expect, it } from "vitest";
import {
  draftToMarkdown,
  isValidSlug,
  keyLine,
  newPostTemplate,
  parseMarkdownFile,
  readMeta,
  stringifyMarkdownFile,
  writeBackIds,
  writeProject,
} from "./frontmatter.js";
import type { Draft } from "./api.js";

const SOURCE = `---
# 文章元信息
id: 42            # CLI 维护：首次 push 后写入
version: 7        # CLI 维护：乐观锁基线
title: 文章标题
slug: my-post     # 与后端 ValidSlug 同规则
description: 摘要
tags: [go, k8s]
cover: ./images/cover.png   # 可为本地路径
visibility: public
---
正文第一行

![图](./a.png)
`;

describe("writeBackIds", () => {
  it("回写 id、version 时保留注释与字段顺序，正文不变", () => {
    const file = parseMarkdownFile(SOURCE);
    writeBackIds(file, { id: 42, version: 8 });
    const out = stringifyMarkdownFile(file);
    expect(out).toBe(SOURCE.replace("version: 7 ", "version: 8 "));
  });

  it("缺少 id、version 时插到开头，其他字段与注释不动", () => {
    const src = `---
title: 标题 # 行尾注释
# 独立注释
slug: hello
tags:
  - a
  - b
---
正文
`;
    const file = parseMarkdownFile(src);
    writeBackIds(file, { id: "15", version: 1 });
    expect(stringifyMarkdownFile(file)).toBe(`---
id: 15
version: 1
title: 标题 # 行尾注释
# 独立注释
slug: hello
tags:
  - a
  - b
---
正文
`);
  });

  it("只有 id 时 version 插在 id 之后", () => {
    const file = parseMarkdownFile("---\ntitle: T\nid: 3\nslug: s\n---\n");
    writeBackIds(file, { id: 3, version: 2 });
    expect(stringifyMarkdownFile(file)).toBe(
      "---\ntitle: T\nid: 3\nversion: 2\nslug: s\n---\n"
    );
  });

  it("长标题不被自动折行", () => {
    const title = "很长".repeat(60);
    const file = parseMarkdownFile(`---\ntitle: ${title}\nslug: s\n---\nbody\n`);
    writeBackIds(file, { id: 1, version: 1 });
    expect(stringifyMarkdownFile(file)).toContain(`title: ${title}\n`);
  });

  it("id 空值时写成 `id: 值`", () => {
    const file = parseMarkdownFile("---\nid:\ntitle: T\n---\n");
    writeBackIds(file, { id: 5, version: 1 });
    expect(stringifyMarkdownFile(file)).toBe("---\nid: 5\nversion: 1\ntitle: T\n---\n");
  });

  it("空 frontmatter 也能插入", () => {
    const file = parseMarkdownFile("---\n---\n正文\n");
    writeBackIds(file, { id: 1, version: 2 });
    expect(stringifyMarkdownFile(file)).toBe("---\nid: 1\nversion: 2\n---\n正文\n");
  });

  it("引号、空行、缩进等其余原文逐字保留", () => {
    const src = "---\nversion: 1\n\ntitle: 'a: b'\ntags:\n    - x\n---\n";
    const file = parseMarkdownFile(src);
    writeBackIds(file, { id: 9, version: 2 });
    expect(stringifyMarkdownFile(file)).toBe(
      "---\nid: 9\nversion: 2\n\ntitle: 'a: b'\ntags:\n    - x\n---\n"
    );
  });
});

describe("parseMarkdownFile", () => {
  it("拆出正文并给出正文起始行号", () => {
    const file = parseMarkdownFile(SOURCE);
    expect(file.body).toBe("正文第一行\n\n![图](./a.png)\n");
    expect(file.bodyLine).toBe(12);
  });

  it("缺少 frontmatter 时报错", () => {
    expect(() => parseMarkdownFile("# 标题\n")).toThrow("缺少 frontmatter");
  });

  it("frontmatter 未闭合时报错", () => {
    expect(() => parseMarkdownFile("---\ntitle: a\n")).toThrow("未闭合");
  });

  it("keyLine 返回字段所在的文件行号", () => {
    expect(keyLine(parseMarkdownFile(SOURCE), "cover")).toBe(9);
  });
});

describe("readMeta", () => {
  it("读取字段并规范 tags", () => {
    const meta = readMeta(parseMarkdownFile(SOURCE));
    expect(meta).toEqual({
      id: 42,
      version: 7,
      title: "文章标题",
      slug: "my-post",
      description: "摘要",
      tags: ["go", "k8s"],
      cover: "./images/cover.png",
      visibility: "public",
    });
  });

  it("title、slug 必填", () => {
    expect(() => readMeta(parseMarkdownFile("---\nslug: a\n---\n"))).toThrow(
      "缺少 title"
    );
    expect(() => readMeta(parseMarkdownFile("---\ntitle: a\n---\n"))).toThrow(
      "缺少 slug"
    );
  });

  it("slug 格式不合法时报错", () => {
    expect(() =>
      readMeta(parseMarkdownFile("---\ntitle: a\nslug: My_Post\n---\n"))
    ).toThrow("slug 无效");
  });

  it("visibility 只接受 public/private", () => {
    expect(() =>
      readMeta(parseMarkdownFile("---\ntitle: a\nslug: a\nvisibility: x\n---\n"))
    ).toThrow("visibility");
  });

  it("读取 project 字段，空值不设置", () => {
    const withProject = readMeta(
      parseMarkdownFile("---\ntitle: a\nslug: a\nproject: 技术 # 注释\n---\n")
    );
    expect(withProject.project).toBe("技术");
    const without = readMeta(
      parseMarkdownFile("---\ntitle: a\nslug: a\nproject: \"  \"\n---\n")
    );
    expect(without.project).toBeUndefined();
  });

  it("日报/周报设置 project 时报错", () => {
    expect(() =>
      readMeta(
        parseMarkdownFile(
          "---\ntitle: a\nslug: a\nkind: daily\nreportDate: 2026-01-01\nproject: 技术\n---\n"
        )
      )
    ).toThrow("日报与周报不能归属项目");
  });
});

describe("writeProject", () => {
  it("添加、替换、移除 project 时保留注释与字段顺序", () => {
    const file = parseMarkdownFile(SOURCE);
    writeProject(file, "技术");
    const added = stringifyMarkdownFile(file);
    expect(added).toBe(
      SOURCE.replace("tags: [go, k8s]\n", "tags: [go, k8s]\nproject: 技术\n")
    );

    const replaced = parseMarkdownFile(added);
    writeProject(replaced, "生活");
    expect(stringifyMarkdownFile(replaced)).toBe(
      SOURCE.replace("tags: [go, k8s]\n", "tags: [go, k8s]\nproject: 生活\n")
    );

    const removed = parseMarkdownFile(stringifyMarkdownFile(replaced));
    writeProject(removed, undefined);
    expect(stringifyMarkdownFile(removed)).toBe(SOURCE);
  });

  it("移除不存在的 project 字段是 no-op", () => {
    const file = parseMarkdownFile(SOURCE);
    writeProject(file, undefined);
    expect(stringifyMarkdownFile(file)).toBe(SOURCE);
  });

  it("tags 是块级列表时插在列表之后而不是列表中间", () => {
    const src = "---\ntitle: T\nslug: s\ntags:\n  - a\n  - b\n---\n正文\n";
    const file = parseMarkdownFile(src);
    writeProject(file, "技术");
    expect(stringifyMarkdownFile(file)).toBe(
      "---\ntitle: T\nslug: s\ntags:\n  - a\n  - b\nproject: 技术\n---\n正文\n"
    );
  });
});

describe("newPostTemplate", () => {
  it("带 project 时按顺序插入 project 字段", () => {
    const md = newPostTemplate("a", "标题", "技术");
    expect(md).toBe(
      '---\ntitle: 标题\nslug: a\ndescription: ""\ntags: []\nproject: 技术\nvisibility: public\n---\n\n'
    );
  });
});

describe("isValidSlug", () => {
  it("与后端 ValidSlug 同规则", () => {
    expect(isValidSlug("my-post")).toBe(true);
    expect(isValidSlug("k8s-调度-2026")).toBe(true);
    expect(isValidSlug("中文")).toBe(true);
    expect(isValidSlug("")).toBe(false);
    expect(isValidSlug("-a")).toBe(false);
    expect(isValidSlug("a-")).toBe(false);
    expect(isValidSlug("a--b")).toBe(false);
    expect(isValidSlug("A")).toBe(false);
    expect(isValidSlug("a_b")).toBe(false);
  });
});

describe("draftToMarkdown", () => {
  it("生成含 id、version 的 frontmatter，正文原样", () => {
    const draft: Draft = {
      id: 9,
      slug: "s",
      title: "T",
      description: "",
      tags: ["a", "b"],
      cover: null,
      markdown: "# 标题\n正文\n",
      status: "draft",
      visibility: "private",
      version: 3,
      createdAt: "",
      updatedAt: "",
    };
    const md = draftToMarkdown(draft);
    expect(md).toBe(
      '---\nid: 9\nversion: 3\ntitle: T\nslug: s\ndescription: ""\ntags: [a, b]\nvisibility: private\n---\n# 标题\n正文\n'
    );
    const file = parseMarkdownFile(md);
    expect(file.body).toBe(draft.markdown);
    expect(readMeta(file).visibility).toBe("private");
  });

  it("文章归属项目时输出 project 字段，未归属不输出", () => {
    const base: Draft = {
      id: 9,
      slug: "s",
      title: "T",
      description: "",
      tags: ["a"],
      cover: null,
      markdown: "正文\n",
      status: "draft",
      visibility: "public",
      version: 3,
      createdAt: "",
      updatedAt: "",
    };
    const md = draftToMarkdown({ ...base, projectName: "技术" });
    expect(md).toContain("tags: [a]\nproject: 技术\nvisibility: public\n");
    expect(draftToMarkdown({ ...base, projectName: null })).not.toContain("project:");
  });
});
