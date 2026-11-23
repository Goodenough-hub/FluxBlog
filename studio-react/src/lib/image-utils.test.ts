import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadImage, type PreparedImage } from "./image-utils";

// 最小 XHR 桩：记录请求，send 时按预设响应回调 onload
class FakeXHR {
  static responses: { status: number; body: string }[] = [];
  static requests: { method: string; url: string; body: unknown }[] = [];
  status = 0;
  responseText = "";
  withCredentials = false;
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private method = "";
  private url = "";
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  send(body: unknown) {
    FakeXHR.requests.push({ method: this.method, url: this.url, body });
    const res = FakeXHR.responses.shift() ?? { status: 500, body: "" };
    this.status = res.status;
    this.responseText = res.body;
    queueMicrotask(() => this.onload?.());
  }
}

function prepared(): PreparedImage {
  return {
    blob: new Blob(["x"], { type: "image/webp" }),
    mime: "image/webp",
    filename: "a.webp",
    width: 10,
    height: 10,
  };
}

const ASSET = {
  id: "7",
  sha256: "ab".repeat(32),
  filename: "a.webp",
  mime: "image/webp",
  size: 1,
  url: `/api/v1/blog/media/${"ab".repeat(32)}`,
  createdAt: "2026-11-22T00:00:00Z",
};

describe("uploadImage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeXHR.responses = [];
    FakeXHR.requests = [];
  });

  it("返回响应中的公开地址 url 字段", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    FakeXHR.responses = [{ status: 201, body: JSON.stringify(ASSET) }];

    const url = await uploadImage(prepared(), 3);

    expect(url).toBe(ASSET.url);
    expect(FakeXHR.requests).toHaveLength(1);
    expect(FakeXHR.requests[0].method).toBe("POST");
    expect(FakeXHR.requests[0].url).toBe("/api/v1/blog/assets");
    const fd = FakeXHR.requests[0].body as FormData;
    expect(fd.get("draftId")).toBe("3");
  });

  it("去重命中（200）同样返回 url，首次失败会重试一次", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    FakeXHR.responses = [
      { status: 500, body: "" },
      { status: 200, body: JSON.stringify(ASSET) },
    ];

    await expect(uploadImage(prepared(), 3)).resolves.toBe(ASSET.url);
    expect(FakeXHR.requests).toHaveLength(2);
  });
});
