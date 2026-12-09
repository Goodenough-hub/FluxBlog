import type { AstroGlobal } from "astro";
import { refreshAuthToken } from "./blogApi";

const TOKEN_COOKIE = "fluxblog_token";
const SESSION_COOKIE = "fluxblog_session";
// 与 AppPilot 的 RefreshGraceTTL 一致，单位为秒。
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export type SsrAuthResult<T> =
  | { status: "ok"; data: T }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "not_found" };

type AstroLike = Pick<AstroGlobal, "cookies" | "request" | "url">;

function isSecureRequest(astro: AstroLike): boolean {
  const proto = astro.request.headers.get("x-forwarded-proto");
  if (proto) {
    return proto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return astro.url.protocol === "https:";
}

function clearBlogCookies(astro: AstroLike): void {
  const secure = isSecureRequest(astro);
  astro.cookies.delete(TOKEN_COOKIE, { path: "/", sameSite: "lax", secure, httpOnly: true });
  astro.cookies.delete(SESSION_COOKIE, { path: "/", sameSite: "lax", secure });
}

function writeBlogCookies(astro: AstroLike, token: string): void {
  const secure = isSecureRequest(astro);
  astro.cookies.set(TOKEN_COOKIE, token, {
    path: "/",
    maxAge: COOKIE_MAX_AGE,
    sameSite: "lax",
    httpOnly: true,
    secure,
  });
  astro.cookies.set(SESSION_COOKIE, "1", {
    path: "/",
    maxAge: COOKIE_MAX_AGE,
    sameSite: "lax",
    httpOnly: false,
    secure,
  });
}

/**
 * 统一 SSR 鉴权执行器：
 * 1. 读取 fluxblog_token；缺失则清理残留 session cookie 并返回 unauthorized。
 * 2. 调用业务 API；若返回 401（2h JWT 过期），自动用 /auth/refresh 续期并写回浏览器 cookie 后重试一次。
 * 3. 若 refresh 返回 401，清理两个 cookie。网络错误和服务端故障交由页面返回错误。
 */
export async function withSsrAuth<T>(
  astro: AstroLike,
  fn: (token: string) => Promise<T>
): Promise<SsrAuthResult<T>> {
  const token = astro.cookies.get(TOKEN_COOKIE)?.value;
  if (!token) {
    if (astro.cookies.get(SESSION_COOKIE)) clearBlogCookies(astro);
    return { status: "unauthorized" };
  }

  try {
    const data = await fn(token);
    return { status: "ok", data };
  } catch (err) {
    if (!hasHttpStatus(err)) throw err;
    if (err.status === 403) return { status: "forbidden" };
    if (err.status === 404) return { status: "not_found" };
    if (err.status !== 401) throw err;
  }

  let newToken: string;
  try {
    const refreshed = await refreshAuthToken(token);
    newToken = refreshed.token;
  } catch (err) {
    if (!hasHttpStatus(err) || err.status !== 401) throw err;
    clearBlogCookies(astro);
    return { status: "unauthorized" };
  }
  if (!newToken) throw new Error("Blog API returned no refreshed token");

  writeBlogCookies(astro, newToken);

  try {
    const data = await fn(newToken);
    return { status: "ok", data };
  } catch (err) {
    if (!hasHttpStatus(err)) throw err;
    if (err.status === 403) return { status: "forbidden" };
    if (err.status === 404) return { status: "not_found" };
    if (err.status === 401) {
      clearBlogCookies(astro);
      return { status: "unauthorized" };
    }
    throw err;
  }
}

function hasHttpStatus(error: unknown): error is { status: number } {
  return error instanceof Error && "status" in error && typeof error.status === "number";
}
