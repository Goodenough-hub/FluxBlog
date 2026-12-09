/**
 * FluxBlog 服务端 API 客户端（SSR 页面在 Node 进程内调用 AppPilot Go 后端）。
 *
 * 运行时基址来自环境变量，需绝对地址（Node fetch 不接受相对路径）：
 *   BLOG_API_INTERNAL 或 PUBLIC_BLOG_API，回退 http://127.0.0.1:8080/api/v1/blog
 * 客户端（Studio）不走这里，仍用 src/scripts/auth.ts 的相对地址 + cookie。
 *
 * 公开读无需鉴权；私有读带 Bearer（token 来自 SSR 读取的 cookie，见 Phase 3）。
 */
import type {
  Post,
  PostSummary,
  ProjectSummary,
  Project,
  ReportWeekResponse,
} from "./blogTypes";

const API_BASE =
  process.env.BLOG_API_INTERNAL ||
  process.env.PUBLIC_BLOG_API ||
  "http://127.0.0.1:8080/api/v1/blog";

async function fetchJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    throw Object.assign(new Error(`blog API ${path}: HTTP ${res.status}`), {
      status: res.status,
    });
  }
  return res.json() as Promise<T>;
}

function authHeader(token?: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** 列出公开已发布文档（不含正文）。可选 projectId 过滤。 */
export function listPublicPosts(projectId?: number): Promise<PostSummary[]> {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return fetchJSON<PostSummary[]>(`/posts${qs}`);
}

/** 取单篇公开已发布文档（含 markdown 正文）。 */
export function getPublicPost(slug: string): Promise<Post> {
  return fetchJSON<Post>(`/posts/${encodeURIComponent(slug)}`);
}

/** 全文搜索公开已发布文档。 */
export function searchPublic(
  q: string,
  page = 1,
  pageSize = 10
): Promise<{ items: PostSummary[]; total: number; page: number; pageSize: number }> {
  const qs = new URLSearchParams({ q, page: String(page), pageSize: String(pageSize) });
  return fetchJSON(`/posts/search?${qs}`);
}

/** 列出本人私有已发布文档。 */
export function listMyPrivatePosts(token: string): Promise<PostSummary[]> {
  return fetchJSON<PostSummary[]>("/me/posts", { headers: authHeader(token) });
}

/** 取本人私有已发布文档（含正文）。 */
export function getMyPrivatePost(slug: string, token: string): Promise<Post> {
  return fetchJSON<Post>(`/me/posts/${encodeURIComponent(slug)}`, {
    headers: authHeader(token),
  });
}

/** 刷新过期的 blog JWT（7 天刷新窗口内有效），返回新 token。 */
export function refreshAuthToken(token: string): Promise<{
  token: string;
  expiresAt: number;
  userId: string;
  username: string;
}> {
  return fetchJSON("/auth/refresh", {
    method: "POST",
    headers: authHeader(token),
  });
}

/** 列出所有已发布文档（公开+私有），供 admin 预览页 /blog/preview/ 使用。
 *  走 admin-preview 端点，需要 admin 身份的 blog JWT。 */
export function listAllPostsForAdmin(token: string): Promise<PostSummary[]> {
  return fetchJSON<PostSummary[]>("/admin-preview/posts", { headers: authHeader(token) });
}

/** 取任意已发布文档（含正文，含 private），供 admin 预览详情页使用。 */
export function getAdminPreviewPost(slug: string, token: string): Promise<Post> {
  return fetchJSON<Post>(`/admin-preview/posts/${encodeURIComponent(slug)}`, {
    headers: authHeader(token),
  });
}

/** 列出所有 project 及已发布文章数（公开+私有），供 admin 预览页 /blog/preview/projects 使用。
 *  走 admin-preview 端点，需要 admin 身份的 blog JWT。 */
export function listAllProjectsForAdmin(token: string): Promise<ProjectSummary[]> {
  return fetchJSON<ProjectSummary[]>("/admin-preview/projects", { headers: authHeader(token) });
}

/** 取本人草稿（含正文，按 ID 查，用于工作室预览）。 */
export function getDraft(id: number, token: string): Promise<Post> {
  return fetchJSON<Post>(`/drafts/${id}`, { headers: authHeader(token) });
}

/** 列出所有 project（含公开文章数）。 */
export function listPublicProjects(): Promise<ProjectSummary[]> {
  return fetchJSON<ProjectSummary[]>("/projects");
}

/** 取单个 project 元数据。 */
export function getPublicProject(id: number): Promise<Project> {
  return fetchJSON<Project>(`/projects/${id}`);
}

/** 列出日报/周报（仅 admin JWT，含正文）。 */
export function listAdminReports(
  token: string,
  opts?: {
    kind?: "daily" | "weekly" | "all";
    from?: string;
    to?: string;
    includeDrafts?: boolean;
  }
): Promise<Post[]> {
  const qs = new URLSearchParams();
  if (opts?.kind) qs.set("kind", opts.kind);
  if (opts?.from) qs.set("from", opts.from);
  if (opts?.to) qs.set("to", opts.to);
  if (opts?.includeDrafts) qs.set("includeDrafts", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return fetchJSON<Post[]>(`/reports${suffix}`, { headers: authHeader(token) });
}

/** 按周取周报 + 本周日报（仅 admin JWT）。 */
export function getAdminReportWeek(
  token: string,
  week: string,
  includeDrafts = false
): Promise<ReportWeekResponse> {
  const qs = includeDrafts ? "?includeDrafts=true" : "";
  return fetchJSON<ReportWeekResponse>(
    `/reports/week/${encodeURIComponent(week)}${qs}`,
    { headers: authHeader(token) }
  );
}

/** 按 slug 取单篇日报/周报（仅 admin JWT）。 */
export function getAdminReportBySlug(
  token: string,
  slug: string,
  includeDrafts = false
): Promise<Post> {
  const qs = includeDrafts ? "?includeDrafts=true" : "";
  return fetchJSON<Post>(`/reports/${encodeURIComponent(slug)}${qs}`, {
    headers: authHeader(token),
  });
}

export type { Post, PostSummary, ProjectSummary, Project, ReportWeekResponse };
