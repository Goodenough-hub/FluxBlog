import {
  Document,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  type YAMLMap,
} from "yaml";
import type { Draft, DraftKind, ID } from "./api.js";
import { CliError } from "./errors.js";

// 与后端 ValidSlug（Go `\p{Han}`）同规则：小写字母、数字、中文，单个连字符分隔。
// JS 正则里 Han 文字需写成 \p{Script=Han}。
const SLUG_RE = /^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u;

export function isValidSlug(slug: string): boolean {
  return slug !== "" && SLUG_RE.test(slug);
}

export function assertValidSlug(slug: string): void {
  if (!isValidSlug(slug)) {
    throw new CliError(
      `slug 无效：${slug}（只允许小写字母、数字、中文，用单个连字符分隔）`
    );
  }
}

// 不折行，避免长标题/摘要被 yaml 自动换行；流式数组写成 [go, k8s] 而不是 [ go, k8s ]。
const STRINGIFY_OPTS = { lineWidth: 0, flowCollectionPadding: false } as const;

export interface MarkdownFile {
  // 开头 `---` 行（含换行）
  head: string;
  // frontmatter 原文（不含分隔行），用于把节点偏移换算成行号
  yamlText: string;
  doc: Document;
  close: string;
  // 正文原文，push 时不回写
  body: string;
  // 正文第一行在整个文件中的行号（1 起）
  bodyLine: number;
}

function isDelimiter(line: string): boolean {
  return line.replace(/\r?\n$/, "").trimEnd() === "---";
}

// 拆分 frontmatter 与正文。frontmatter 用 yaml Document 解析，保留注释与字段顺序。
export function parseMarkdownFile(source: string): MarkdownFile {
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const first = lines[0]?.replace(/^\uFEFF/, "");
  if (first === undefined || !isDelimiter(first)) {
    throw new CliError("缺少 frontmatter：文件需以 --- 开头");
  }
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (isDelimiter(lines[i]!)) {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx < 0) throw new CliError("frontmatter 未闭合：缺少结尾的 ---");
  const yamlText = lines.slice(1, closeIdx).join("");
  return {
    head: lines[0]!,
    yamlText,
    doc: parseYaml(yamlText),
    close: lines[closeIdx]!,
    body: lines.slice(closeIdx + 1).join(""),
    bodyLine: closeIdx + 2,
  };
}

function parseYaml(yamlText: string): Document {
  // 声明为宽类型 Document，空 frontmatter 时才能替换成新建的空对象节点
  const doc: Document = parseDocument(yamlText);
  if (doc.errors.length > 0) {
    throw new CliError(`frontmatter YAML 解析失败：${doc.errors[0]!.message}`);
  }
  if (doc.contents === null) {
    doc.contents = doc.createNode({});
  } else if (!isMap(doc.contents)) {
    throw new CliError("frontmatter 必须是键值对象");
  }
  return doc;
}

// frontmatter 原文直接输出：回写只改动 id/version 所在片段，其余字节（注释、对齐、引号）不变。
export function stringifyMarkdownFile(file: MarkdownFile): string {
  let close = file.close;
  // 闭合行在文件末尾且无换行时，补换行避免与正文粘连
  if (!close.endsWith("\n") && file.body) close += "\n";
  return file.head + file.yamlText + close + file.body;
}

function rootMap(doc: Document): YAMLMap {
  if (!isMap(doc.contents)) throw new CliError("frontmatter 必须是键值对象");
  return doc.contents;
}

function keyIndex(map: YAMLMap, key: string): number {
  return map.items.findIndex(p => isScalar(p.key) && p.key.value === key);
}

// 服务端 ID 统一写成数字（Draft JSON 的 id 本来就是数字）。
export function toYamlId(id: ID): number | string {
  if (typeof id === "number") return id;
  const n = Number(id);
  return /^\d+$/.test(id) && Number.isSafeInteger(n) ? n : id;
}

// 设置顶层标量字段：已有字段只替换值的原文区间（保留行尾注释与对齐），
// 缺失字段在 afterKey 所在行之后（无 afterKey 时在开头）插入新行。改完重新解析保持 doc 同步。
function setScalar(
  file: MarkdownFile,
  key: string,
  value: number | string,
  afterKey?: string
): void {
  const text =
    typeof value === "number"
      ? String(value)
      : /^[\p{L}\p{N}_][\p{L}\p{N} _.-]*$/u.test(value)
        ? value
        : JSON.stringify(value);
  const map = rootMap(file.doc);
  const src = file.yamlText;
  const node = map.items[keyIndex(map, key)]?.value;
  let next: string;
  if (node !== undefined) {
    if (!isScalar(node) || !node.range) {
      throw new CliError(`frontmatter ${key} 必须是单个值（由 CLI 维护，请勿手改）`);
    }
    const [start, end] = node.range;
    // `id:` 空值时区间为空，补一个空格避免写成 `id:42`
    const lead = start === end && src[start - 1] === ":" ? " " : "";
    next = src.slice(0, start) + lead + text + src.slice(end);
  } else {
    let at = 0;
    // 用值的区间（块级列表覆盖到末项）而非键的区间，避免插进多行列表中间
    const anchorPair = afterKey
      ? map.items[keyIndex(map, afterKey)]
      : undefined;
    const anchor = anchorPair?.value ?? anchorPair?.key;
    if (isNode(anchor) && anchor.range) {
      const eol = src.indexOf("\n", anchor.range[1]);
      at = eol < 0 ? src.length : eol + 1;
    }
    const prefix = at > 0 && !src.slice(0, at).endsWith("\n") ? "\n" : "";
    next = src.slice(0, at) + prefix + `${key}: ${text}\n` + src.slice(at);
  }
  file.yamlText = next;
  file.doc = parseYaml(next);
}

// 只回写 id、version；缺失时 id 插到开头、version 紧随 id。
export function writeBackIds(
  file: MarkdownFile,
  values: { id?: ID; version?: number }
): void {
  if (values.id !== undefined) setScalar(file, "id", toYamlId(values.id));
  if (values.version !== undefined) setScalar(file, "version", values.version, "id");
}

// 设置/移除 frontmatter 的 project 字段（项目名）。
export function writeProject(file: MarkdownFile, project: string | undefined): void {
  if (project === undefined) {
    deleteScalar(file, "project");
    return;
  }
  setScalar(file, "project", project, "tags");
}

function deleteScalar(file: MarkdownFile, key: string): void {
  const map = rootMap(file.doc);
  const idx = keyIndex(map, key);
  if (idx < 0) return;
  const pair = map.items[idx]!;
  const keyNode = pair.key;
  const node = pair.value;
  if (!isScalar(keyNode) || !keyNode.range) {
    throw new CliError(`frontmatter ${key} 必须是单个值（由 CLI 维护，请勿手改）`);
  }
  if (node !== null && (!isScalar(node) || !node.range)) {
    throw new CliError(`frontmatter ${key} 必须是单个值（由 CLI 维护，请勿手改）`);
  }
  const src = file.yamlText;
  const start = keyNode.range[0];
  const end = node && isScalar(node) && node.range ? node.range[1] : start;
  const lineStart = src.lastIndexOf("\n", start - 1) + 1;
  const nl = src.indexOf("\n", end);
  const lineEnd = nl < 0 ? src.length : nl + 1;
  // 只删除独立成行的键（顶层字段）；同一行还有别的内容时不猜，要求手改。
  if (src.slice(lineStart, start).trim() !== "") {
    throw new CliError(`frontmatter ${key} 必须独占一行`);
  }
  const next = src.slice(0, lineStart) + src.slice(lineEnd);
  file.yamlText = next;
  file.doc = parseYaml(next);
}

export interface PostMeta {
  id?: ID;
  version?: number;
  title: string;
  slug: string;
  description: string;
  tags: string[];
  project?: string;
  cover?: string;
  visibility?: "public" | "private";
  kind?: DraftKind;
  reportDate?: string;
}

function optString(data: Record<string, unknown>, key: string): string {
  const v = data[key];
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  throw new CliError(`frontmatter ${key} 必须是字符串`);
}

function readTags(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (typeof v === "string") {
    return v
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(v)) {
    return v.map(x => String(x).trim()).filter(Boolean);
  }
  throw new CliError("frontmatter tags 必须是数组或逗号分隔的字符串");
}

// 读取并校验 frontmatter：title、slug 必填，slug 与后端同规则。
export function readMeta(file: MarkdownFile): PostMeta {
  const raw: unknown = file.doc.toJS();
  const data: Record<string, unknown> =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw))
      : {};

  const title = optString(data, "title").trim();
  if (!title) throw new CliError("frontmatter 缺少 title");
  const slug = optString(data, "slug").trim();
  if (!slug) throw new CliError("frontmatter 缺少 slug");
  assertValidSlug(slug);

  const meta: PostMeta = {
    title,
    slug,
    description: optString(data, "description"),
    tags: readTags(data.tags),
  };

  const id = data.id;
  if (id !== undefined && id !== null) {
    if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) {
      meta.id = id;
    } else if (typeof id === "string" && /^\d+$/.test(id)) {
      meta.id = id;
    } else {
      throw new CliError("frontmatter id 必须是正整数（由 CLI 维护，请勿手改）");
    }
  }
  const version = data.version;
  if (version !== undefined && version !== null) {
    if (typeof version !== "number" || !Number.isSafeInteger(version)) {
      throw new CliError("frontmatter version 必须是整数（由 CLI 维护，请勿手改）");
    }
    meta.version = version;
  }
  const project = optString(data, "project").trim();
  if (project) meta.project = project;
  const cover = optString(data, "cover").trim();
  if (cover) meta.cover = cover;
  const visibility = optString(data, "visibility").trim();
  if (visibility) {
    if (visibility !== "public" && visibility !== "private") {
      throw new CliError("frontmatter visibility 只能是 public 或 private");
    }
    meta.visibility = visibility;
  }
  const kind = optString(data, "kind").trim();
  if (kind) {
    if (kind !== "post" && kind !== "daily" && kind !== "weekly") {
      throw new CliError("frontmatter kind 只能是 post、daily 或 weekly");
    }
    meta.kind = kind;
  }
  const reportDate = optString(data, "reportDate").trim();
  if (reportDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      throw new CliError("frontmatter reportDate 格式须为 YYYY-MM-DD");
    }
    meta.reportDate = reportDate;
  }
  if (meta.kind === "daily" || meta.kind === "weekly") {
    if (!meta.reportDate) {
      throw new CliError("日报/周报 frontmatter 必须包含 reportDate (YYYY-MM-DD)");
    }
    if (meta.visibility === "public") {
      throw new CliError("日报与周报仅管理员可见，visibility 不能为 public");
    }
    if (meta.project) {
      throw new CliError("日报与周报不能归属项目");
    }
  }
  return meta;
}

// 返回 frontmatter 中某个顶层键的值所在行号（整个文件，1 起），找不到返回 undefined。
export function keyLine(file: MarkdownFile, key: string): number | undefined {
  const map = rootMap(file.doc);
  const node = map.items[keyIndex(map, key)]?.value;
  if (!node || typeof node !== "object" || !("range" in node)) return undefined;
  const range = node.range;
  if (!Array.isArray(range) || typeof range[0] !== "number") return undefined;
  // 第 1 行是开头的 ---，frontmatter 从第 2 行开始
  return 2 + (file.yamlText.slice(0, range[0]).match(/\n/g)?.length ?? 0);
}

// 远端草稿 → 本地 md（pull/edit 使用）。正文原样写入，push 时可无损回传。
export function draftToMarkdown(draft: Draft): string {
  const data: Record<string, unknown> = {
    id: toYamlId(draft.id),
    version: draft.version,
    title: draft.title,
    slug: draft.slug,
    description: draft.description ?? "",
    tags: draft.tags ?? [],
  };
  if (draft.kind && draft.kind !== "post") {
    data.kind = draft.kind;
    if (draft.reportDate) data.reportDate = draft.reportDate;
  } else if (draft.projectName) {
    data.project = draft.projectName;
  }
  if (draft.cover) data.cover = draft.cover;
  data.visibility =
    draft.kind && draft.kind !== "post"
      ? "private"
      : draft.visibility || "public";
  return buildFile(data, draft.markdown ?? "");
}

// new 命令的模板。
export function newPostTemplate(slug: string, title: string, project?: string): string {
  const data: Record<string, unknown> = {
    title,
    slug,
    description: "",
    tags: [],
  };
  if (project) data.project = project;
  data.visibility = "public";
  return buildFile(data, "\n");
}

export function newReportTemplate(opts: {
  kind: "daily" | "weekly";
  reportDate: string;
  slug: string;
  title: string;
  body: string;
}): string {
  return buildFile(
    {
      title: opts.title,
      slug: opts.slug,
      kind: opts.kind,
      reportDate: opts.reportDate,
      description: "",
      tags: [],
      visibility: "private",
    },
    opts.body
  );
}

function buildFile(data: Record<string, unknown>, body: string): string {
  const doc = new Document(data);
  const tags = doc.get("tags", true);
  if (isSeq(tags)) tags.flow = true;
  return `---\n${doc.toString(STRINGIFY_OPTS)}---\n${body}`;
}
