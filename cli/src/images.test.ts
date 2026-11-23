import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import {
  applyReplacements,
  findImageRefs,
  isLocalImage,
  resolveLocalImages,
} from "./images.js";

function urls(body: string): string[] {
  return findImageRefs(body).map(r => r.url);
}

// 把每处引用替换成 NEW，便于断言替换后的原文
function replaceAll(body: string): string {
  return applyReplacements(
    body,
    findImageRefs(body).map(r => ({ start: r.start, end: r.end, text: "NEW" }))
  );
}

describe("findImageRefs", () => {
  it("识别 ![a](p)", () => {
    expect(urls("![a](./a.png)\n")).toEqual(["./a.png"]);
  });

  it("识别带 title 的 ![a](p \"t\")", () => {
    expect(urls('![a](images/b.png "标题")\n')).toEqual(["images/b.png"]);
  });

  it("识别尖括号包裹的带空格路径 ![a](<带空格 路径.png>)", () => {
    expect(urls("![a](<带空格 路径.png>)\n")).toEqual(["带空格 路径.png"]);
  });

  it("识别 html 中的 <img src>，单引号、双引号、无引号都支持", () => {
    const body = [
      '<img src="./a.png" alt="x">',
      "",
      "段落里 <img width=100 src='b.png'> 行内",
      "",
      "<p><img src=c.png></p>",
      "",
    ].join("\n");
    expect(urls(body)).toEqual(["./a.png", "b.png", "c.png"]);
  });

  it("代码块和行内代码里的图片不处理", () => {
    const body = [
      "```md",
      "![a](./in-fence.png)",
      '<img src="./in-fence.png">',
      "```",
      "",
      "    ![a](./indented.png)",
      "",
      "行内 `![a](./inline.png)` 与 `<img src=\"x.png\">`",
      "",
      "![真](./real.png)",
      "",
    ].join("\n");
    expect(urls(body)).toEqual(["./real.png"]);
  });

  it("引用块里的 <img> 偏移也能对上原文", () => {
    const body = '> <img src="./q.png">\n';
    expect(replaceAll(body)).toBe('> <img src="NEW">\n');
  });

  it("行号按正文行计算", () => {
    const refs = findImageRefs("第一行\n\n![a](./a.png)\n\n<img src=\"b.png\">\n");
    expect(refs.map(r => r.line)).toEqual([3, 5]);
  });
});

describe("isLocalImage", () => {
  it("外链、data:、/ 开头不处理", () => {
    expect(isLocalImage("https://example.com/a.png")).toBe(false);
    expect(isLocalImage("http://example.com/a.png")).toBe(false);
    expect(isLocalImage("data:image/png;base64,AAAA")).toBe(false);
    expect(isLocalImage("/api/v1/blog/media/abc")).toBe(false);
    expect(isLocalImage("//cdn.example.com/a.png")).toBe(false);
    expect(isLocalImage("")).toBe(false);
  });

  it("相对路径视为本地图片", () => {
    expect(isLocalImage("./a.png")).toBe(true);
    expect(isLocalImage("images/a.png")).toBe(true);
    expect(isLocalImage("../a.png")).toBe(true);
  });

  it("外链图片不进入本地解析列表", () => {
    const refs = findImageRefs(
      "![a](https://x.com/a.png) ![b](data:image/png;base64,AA) ![c](/m/c.png) ![d](./d.png)\n"
    );
    const local = resolveLocalImages(refs, "/post", 1, () => true);
    expect(local.map(l => l.ref.url)).toEqual(["./d.png"]);
  });
});

describe("resolveLocalImages", () => {
  it("相对路径按 md 所在目录解析", () => {
    const refs = findImageRefs("![a](./img/a.png)\n![b](../b.png)\n");
    const seen: string[] = [];
    const local = resolveLocalImages(refs, "/notes/post", 1, p => {
      seen.push(p);
      return true;
    });
    expect(local.map(l => l.path)).toEqual([
      resolve("/notes/post/img/a.png"),
      resolve("/notes/b.png"),
    ]);
    expect(seen).toEqual(local.map(l => l.path));
  });

  it("URL 编码的路径解码后能找到文件", () => {
    const refs = findImageRefs("![a](my%20pic.png)\n");
    const target = resolve("/post/my pic.png");
    const local = resolveLocalImages(refs, "/post", 1, p => p === target);
    expect(local[0]!.path).toBe(target);
  });

  it("文件缺失时报错并带文件行号（含 frontmatter 偏移）", () => {
    const refs = findImageRefs("正文\n\n![a](./missing.png)\n");
    // 正文从文件第 6 行开始 → 图片在文件第 8 行
    expect(() => resolveLocalImages(refs, "/post", 6, () => false)).toThrow(
      "第 8 行：图片不存在 ./missing.png"
    );
  });

  it("多个缺失文件一次性报出", () => {
    const refs = findImageRefs("![a](a.png)\n\n![b](b.png)\n");
    expect(() => resolveLocalImages(refs, "/post", 1, () => false)).toThrow(
      /第 1 行：图片不存在 a\.png\n第 3 行：图片不存在 b\.png/
    );
  });
});

describe("applyReplacements", () => {
  it("替换后 alt、title 保持不变", () => {
    expect(replaceAll('![猫 [小] 图](./a.png "标 题")\n')).toBe(
      '![猫 [小] 图](NEW "标 题")\n'
    );
  });

  it("尖括号写法整体替换为新地址，title 保留", () => {
    expect(replaceAll("![a](<带空格 路径.png> 'T')\n")).toBe("![a](NEW 'T')\n");
  });

  it("<img> 其他属性保持不变", () => {
    expect(
      replaceAll('<img class="w-1/2" src="./a.png" alt="说明" width="300">\n')
    ).toBe('<img class="w-1/2" src="NEW" alt="说明" width="300">\n');
  });

  it("多处引用从后往前替换，偏移互不影响", () => {
    const body = "![a](./a.png) 中间 ![b](./bb.png)\n\n<img src='./c.png'>\n";
    expect(replaceAll(body)).toBe("![a](NEW) 中间 ![b](NEW)\n\n<img src='NEW'>\n");
  });

  it("带括号的路径完整替换", () => {
    expect(replaceAll("![a](./img(1).png)\n")).toBe("![a](NEW)\n");
  });
});
