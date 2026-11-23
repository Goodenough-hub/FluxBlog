import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { prepareImage } from "./prepare.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxblog-prepare-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function solid(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 50, b: 50 } },
  });
}

describe("prepareImage", () => {
  it("PNG 转 WebP，最长边缩到 2560，文件名改 .webp", async () => {
    const path = join(dir, "big.png");
    await solid(3000, 1500).png().toFile(path);
    const res = await prepareImage(path);
    expect(res.mime).toBe("image/webp");
    expect(res.filename).toBe("big.webp");
    const meta = await sharp(res.data).metadata();
    expect(meta.format).toBe("webp");
    expect([meta.width, meta.height]).toEqual([2560, 1280]);
  });

  it("小图不放大", async () => {
    const path = join(dir, "small.jpg");
    await solid(100, 50).jpeg().toFile(path);
    const meta = await sharp((await prepareImage(path)).data).metadata();
    expect([meta.width, meta.height]).toEqual([100, 50]);
  });

  it("按 EXIF 方向摆正并丢弃元数据", async () => {
    const path = join(dir, "rotated.jpg");
    // orientation 6：需顺时针旋转 90°，摆正后宽高互换
    await solid(200, 100).jpeg().withMetadata({ orientation: 6 }).toFile(path);
    const meta = await sharp((await prepareImage(path)).data).metadata();
    expect([meta.width, meta.height]).toEqual([100, 200]);
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
  });

  it("GIF 原样上传", async () => {
    const path = join(dir, "a.gif");
    await solid(10, 10).gif().toFile(path);
    const res = await prepareImage(path);
    expect(res.mime).toBe("image/gif");
    expect(res.filename).toBe("a.gif");
    expect(Buffer.from(res.data).equals(await readFile(path))).toBe(true);
  });

  it("SVG 与非图片文件拒绝", async () => {
    const svg = join(dir, "a.svg");
    await writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
    await expect(prepareImage(svg)).rejects.toThrow("仅接受 JPEG/PNG/WebP/GIF");
    const txt = join(dir, "a.png");
    await writeFile(txt, "not an image");
    await expect(prepareImage(txt)).rejects.toThrow("仅接受 JPEG/PNG/WebP/GIF");
  });
});
