import { ApiError, CliError } from "./errors.js";

// 服务端 ID：Draft JSON 中为数字，上传/发布等接口为十进制字符串，两者都接受。
export type ID = number | string;
export type DraftKind = "post" | "daily" | "weekly";

export interface Draft {
  id: ID;
  slug: string;
  title: string;
  description: string;
  tags: string[] | null;
  cover: string | null;
  markdown: string;
  status: string;
  visibility: string;
  kind?: DraftKind;
  reportDate?: string | null;
  version: number;
  publishedVersion?: number | null;
  publishedAt?: string | null;
  scheduledPublishAt?: string | null;
  projectId?: number | null;
  projectName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DraftSummary = Omit<Draft, "markdown" | "createdAt">;

export interface DraftInput {
  slug: string;
  title: string;
  description: string;
  tags: string[];
  cover: string;
  markdown: string;
  kind?: DraftKind;
  reportDate?: string;
  visibility?: "public" | "private";
  projectId?: number;
}

export interface Project {
  id: number;
  name: string;
  intro?: string;
  postCount?: number;
}

export interface CreateProjectInput {
  name: string;
  intro?: string;
}

export interface UpdateProjectInput {
  name?: string;
  intro?: string;
}

export interface ReportWeekResponse {
  weekStart: string;
  weekEnd: string;
  weekly: Draft | null;
  dailies: Draft[];
}

export interface PublishInput {
  visibility?: "public" | "private";
  publishedAt?: string;
  scheduledPublishAt?: string;
}

export interface PublishResult {
  id: ID;
  status: string;
  visibility: string;
  publishedVersion?: number | null;
  publishedAt?: string | null;
  scheduled?: boolean;
  scheduledPublishAt?: string | null;
  noop?: boolean;
}

export interface UploadedAsset {
  id: ID;
  sha256: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
  createdAt: string;
}

export interface WhoAmI {
  username: string;
  tokenId: ID;
  tokenName: string;
  isAdmin: boolean;
}

export type FetchFn = typeof fetch;

export const API_PREFIX = "/api/v1/blog";

interface RequestOptions {
  json?: unknown;
  form?: FormData;
}

// 按状态码给出统一中文提示；其余状态沿用服务端 error 字段。
export function errorMessage(status: number, body: unknown): string {
  if (status === 401) return "token 无效或已吊销，请重新 fluxblog login";
  if (status === 403) return "当前账号没有 Studio 权限";
  const serverMsg =
    body && typeof body === "object" && "error" in body
      ? String(body.error)
      : "";
  return serverMsg
    ? `请求失败（HTTP ${status}）：${serverMsg}`
    : `请求失败（HTTP ${status}）`;
}

export class Api {
  readonly server: string;
  private readonly token: string;
  private readonly fetchFn: FetchFn;

  constructor(server: string, token: string, fetchFn: FetchFn = fetch) {
    this.server = server;
    this.token = token;
    this.fetchFn = fetchFn;
  }

  async request<T>(
    method: string,
    path: string,
    opts: RequestOptions = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/json",
    };
    let body: string | FormData | undefined;
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.json);
    } else if (opts.form) {
      body = opts.form;
    }
    let res: Response;
    try {
      res = await this.fetchFn(this.server + API_PREFIX + path, {
        method,
        headers,
        body,
      });
    } catch (e) {
      // undici 把底层原因（ECONNREFUSED 等）放在 cause 里
      const cause = e instanceof Error ? e.cause : undefined;
      const detail =
        cause instanceof Error
          ? cause.message
          : e instanceof Error
            ? e.message
            : String(e);
      throw new CliError(`无法连接服务器 ${this.server}：${detail}`);
    }
    const text = await res.text();
    let data: unknown = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      throw new ApiError(res.status, errorMessage(res.status, data), data);
    }
    return data as T;
  }

  whoami(): Promise<WhoAmI> {
    return this.request("GET", "/cli/whoami");
  }

  logout(): Promise<void> {
    return this.request("POST", "/cli/logout");
  }

  async listDrafts(kind?: DraftKind | "report"): Promise<DraftSummary[]> {
    const qs = kind ? `?kind=${encodeURIComponent(kind)}` : "";
    return (await this.request<DraftSummary[] | null>("GET", `/drafts${qs}`)) ?? [];
  }

  getReportWeek(week: string, includeDrafts = true): Promise<ReportWeekResponse> {
    const qs = includeDrafts ? "?includeDrafts=true" : "";
    return this.request("GET", `/reports/week/${encodeURIComponent(week)}${qs}`);
  }

  getDraft(id: ID): Promise<Draft> {
    return this.request("GET", `/drafts/${id}`);
  }

  createDraft(input: DraftInput): Promise<Draft> {
    return this.request("POST", "/drafts", { json: input });
  }

  updateDraft(id: ID, input: DraftInput, baseVersion: number): Promise<Draft> {
    return this.request("PATCH", `/drafts/${id}`, {
      json: { ...input, baseVersion },
    });
  }

  publish(id: ID, input: PublishInput): Promise<PublishResult> {
    return this.request("POST", `/drafts/${id}/publish`, { json: input });
  }

  unpublish(id: ID): Promise<{ id: ID; status: string }> {
    return this.request("POST", `/drafts/${id}/unpublish`);
  }

  uploadAsset(
    data: Uint8Array,
    filename: string,
    mime: string
  ): Promise<UploadedAsset> {
    const form = new FormData();
    form.append("file", new Blob([data], { type: mime }), filename);
    return this.request("POST", "/assets", { form });
  }

  async listProjects(): Promise<Project[]> {
    // 公开的 /projects 只返回有公开已发布文章的 project，CLI 需要完整列表。
    return (await this.request<Project[] | null>("GET", "/admin-preview/projects")) ?? [];
  }

  createProject(input: CreateProjectInput): Promise<Project> {
    return this.request("POST", "/projects", { json: input });
  }

  updateProject(id: ID, input: UpdateProjectInput): Promise<Project> {
    return this.request("PATCH", `/projects/${id}`, { json: input });
  }

  deleteProject(id: ID): Promise<void> {
    return this.request("DELETE", `/projects/${id}`);
  }

  setDraftProject(id: ID, projectId: number | null): Promise<void> {
    return this.request("PUT", `/drafts/${id}/project`, { json: { projectId } });
  }
}

// 按 slug 查找草稿；找不到报错。
export async function findDraftBySlug(
  api: Api,
  slug: string
): Promise<DraftSummary> {
  const drafts = await api.listDrafts();
  const d = drafts.find(x => x.slug === slug);
  if (!d) throw new CliError(`远端没有 slug 为 ${slug} 的文章`);
  return d;
}
