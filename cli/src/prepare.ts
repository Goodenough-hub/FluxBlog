import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import sharp from "sharp";
import { CliError } from "./errors.js";

// 与 Studio prepareImage 一致：JPEG/PNG/WebP 应用 EXIF 方向后缩放到最长边 2560px、
// 转 WebP 质量 82 并丢弃元数据；GIF 原样；SVG 及其他类型拒绝。
// 原文件 ≤25MiB，处理后 ≤8MiB（后端上限）。
export const MAX_RAW = 25 * 1024 * 1024;
export const MAX_PREPARED = 8 * 1024 * 1024;
const MAX_EDGE = 2560;
const QUALITY = 82;

export interface PreparedImage {
  data: Uint8Array;
  mime: string;
  filename: string;
}

export type PrepareFn = (path: string) => Promise<PreparedImage>;

export async function prepareImage(path: string): Promise<PreparedImage> {
  const name = basename(path);
  const info = await stat(path);
  if (info.size > MAX_RAW) throw new CliError(`${name}：原文件超过 25MiB`);
  const raw = await readFile(path);

  let format: string | undefined;
  try {
    format = (await sharp(raw).metadata()).format;
  } catch {
    format = undefined;
  }

  let prepared: PreparedImage;
  if (format === "gif") {
    prepared = { data: raw, mime: "image/gif", filename: name };
  } else if (format === "jpeg" || format === "png" || format === "webp") {
    // sharp 默认不保留元数据（EXIF/ICC 等），rotate() 先按 EXIF 方向摆正
    const data = await sharp(raw)
      .rotate()
      .resize({
        width: MAX_EDGE,
        height: MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: QUALITY })
      .toBuffer();
    prepared = {
      data,
      mime: "image/webp",
      filename: (name.replace(/\.[^.]+$/, "") || "image") + ".webp",
    };
  } else {
    throw new CliError(`${name}：仅接受 JPEG/PNG/WebP/GIF，拒绝 SVG 及其他类型`);
  }
  if (prepared.data.byteLength > MAX_PREPARED) {
    throw new CliError(`${name}：处理后超过 8MiB`);
  }
  return prepared;
}
