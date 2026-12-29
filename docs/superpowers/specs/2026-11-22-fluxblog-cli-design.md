# FluxBlog CLI 设计

## 概述

新增命令行工具 `fluxblog`：在本地用 Markdown 写文章，通过 CLI 新建/更新草稿、上传图片、发布与撤回。涉及三处改动：

1. **AppPilot 后端**（`AppPilot/server/internal/blog/`）：CLI 个人令牌（PAT）+ 公开图片读取。
2. **Studio**（`FluxBlog/studio-react/`）：令牌管理页；图片插入改用公开地址。
3. **CLI**（`FluxBlog/cli/`，新增）：Node/TS 命令行。

参考实现：
- 令牌：WordPress Application Passwords（每个应用一个具名凭据、只显示一次、存哈希、可单独吊销、显示最后使用 IP）、Halo 个人令牌。
- 图片：obsidian-halo / Halo VSCode 插件 / Ghost Images API / `gh --attach`——上传到站点自己的附件库，正文引用公开 URL。
- 命令形态：halo-dev/cli（`auth login --token`）、devto-cli（frontmatter 回写 `id`、`--dry-run`）。

## 核心约束

- 只支持 token 登录，不支持账号密码登录。
- 一台机器一个 token；两台机器在 Studio 开两个 token，分别吊销。token 为 bearer 凭据，被复制后同样可用（与 WordPress/Halo 一致，不做设备绑定）。
- token 不设有效期，失效途径只有：Studio 吊销、`fluxblog logout`、所属 blog 账号停用或软删除。
- 只有 Studio 的 admin 用户能创建 token；CLI token 的权限等同该账号在 Studio 的权限（经过现有 `adminOnlyGuard`）。
- CLI token 不能管理 token（不能创建/列出/吊销其他 token）。
- 图片上传后得到公开、不可枚举（sha256）、内容不变的 URL；私有文章引用的图片同样公开可读（与 GitHub 2023 年前的附件模型一致）。
- push 不回写本地正文：本地 md 一直保留本地图片路径，只在提交给服务端的副本里替换；本地只回写 frontmatter 的 `id`、`version`。

---

## 1. 后端：CLI 个人令牌

### 1.1 新增表 `blog_cli_tokens`

追加到 `internal/db/migrations.go` 的 `blogSchema`（幂等，`serve` 启动时自动执行）：

```sql
CREATE TABLE IF NOT EXISTS blog_cli_tokens (
    id           BIGSERIAL PRIMARY KEY,
    user_id      BIGINT NOT NULL REFERENCES blog_users(id) ON DELETE CASCADE,
    name         VARCHAR(64) NOT NULL,          -- 设备名，如 "MacBook-Pro"
    token_hash   CHAR(64) NOT NULL UNIQUE,      -- sha256(token) 十六进制
    token_hint   VARCHAR(16) NOT NULL,          -- 展示用，如 "fbt_Ab3x9Kq2"
    last_used_at TIMESTAMPTZ,
    last_used_ip VARCHAR(64),
    revoked_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_blog_cli_tokens_user_name_active
    ON blog_cli_tokens(user_id, name) WHERE revoked_at IS NULL;
```

### 1.2 token 格式

- `fbt_` + 32 字节随机数的 base64url（无填充，43 字符）。前缀便于肉眼识别与密钥扫描。
- 库里只存 `sha256(token)`。token 有 256 位熵，用 sha256 即可，不用 bcrypt；按 `token_hash` 唯一索引查找。
- `token_hint` = `fbt_` + 随机部分前 8 位，仅用于列表展示。

### 1.3 鉴权中间件

改 `blog_auth.go` 的 `AuthRequired`，`requestToken` 取到的值：

- 以 `fbt_` 开头 → PAT 分支：
  1. `sha256` 后查 `blog_cli_tokens`，要求 `revoked_at IS NULL`。
  2. `repo.FindActiveByID(user_id)`，要求账号存在且 `IsEnabled`。
  3. `c.Set("blogUserID")`、`c.Set("blogUsername")`，另设 `c.Set("blogAuthVia", "cli")`、`c.Set("blogCliTokenID", id)`。
  4. 节流更新使用记录：`UPDATE blog_cli_tokens SET last_used_at=NOW(), last_used_ip=$2 WHERE id=$1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')`。
- 其他 → 原 JWT 分支，不变。

PAT 不参与 `token_version` 比较：改密码不影响 CLI token；停用/软删除账号经第 2 步直接失效。失败一律 401，与现有行为一致。

新增 `jwtOnly()` 中间件：`blogAuthVia == "cli"` 时返回 403，用于令牌管理接口。

### 1.4 接口

令牌管理（Studio 使用；`blogAuth` + `adminOnlyGuard` + `jwtOnly`）：

|方法|路径|说明|
|---|---|---|
|GET|`/api/v1/blog/cli-tokens`|列出本人未吊销的 token：`id,name,tokenHint,lastUsedAt,lastUsedIp,createdAt`|
|POST|`/api/v1/blog/cli-tokens`|body `{name}`（1–64 字符）→ 201 `{id,name,token,tokenHint,createdAt}`，`token` 明文只在此返回一次；同名未吊销 → 409|
|DELETE|`/api/v1/blog/cli-tokens/:id`|吊销（置 `revoked_at`），只能吊销本人的；不存在或非本人 → 404；成功 204|

CLI 专用（`blogAuth`，要求 `blogAuthVia == "cli"`，否则 400）：

|方法|路径|说明|
|---|---|---|
|GET|`/api/v1/blog/cli/whoami`|`{username, tokenId, tokenName, isAdmin}`；`fluxblog login` 用它校验 token|
|POST|`/api/v1/blog/cli/logout`|吊销当前 token，204|

审计：`InsertAudit` 记录 `cli_token_create`、`cli_token_revoke`（detail 为设备名）。

## 2. 后端：图片公开读取

### 2.1 现状问题

- `uploadAsset` 返回 `previewUrl: /api/v1/blog/assets/<id>`，Studio 直接把它写进正文（`VditorEditor.tsx:88`）。
- `GET /assets/:id` 挂在 `blogAuth + adminOnlyGuard` 下且校验属主（`handler.go:105-107,670-687`），匿名访问 401（线上实测）。公开文章里的图片匿名读者看不到。
- `blog_assets` 注释写的"发布路径（公开 /blog/media/...）"是 Git 发布时代的设计，迁到 DB 后这一步缺失。
- `uploadAsset` 扩展名推断只处理 png/jpeg，GIF 落盘为 `.webp`（`handler.go:620-625`）。

### 2.2 改动

1. 新增公开接口 `GET /api/v1/blog/media/:sha256`（无需登录，仍受 `configGuard` 约束）：
   - 参数必须是 64 位小写十六进制，否则 404。
   - `SELECT mime, staging_path FROM blog_assets WHERE sha256=$1 LIMIT 1`（已有 `idx_blog_assets_sha`），查不到 404。
   - 用库里的 MIME 作 `Content-Type`，加 `Cache-Control: public, max-age=31536000, immutable`、`X-Content-Type-Options: nosniff`。
2. `uploadAsset`：
   - 按 `(user_id, sha256)` 去重：已存在则直接返回已有记录（200），不新建行、不重写文件；新建返回 201。
   - 响应字段 `previewUrl` 改为 `url: "/api/v1/blog/media/<sha256>"`。
   - 修正扩展名：`image/gif` → `.gif`、`image/webp` → `.webp`。
3. 删除 `GET /assets/:id` 路由与 `getAsset`（唯一调用方 Studio 改用 `url`）。
4. 存量数据迁移（追加到 `MigrateBlog`，幂等）：把正文与历史版本里的 `/api/v1/blog/assets/<id>` 改写为 `/api/v1/blog/media/<sha256>`。`(?![0-9])` 防止 `/assets/1` 误伤 `/assets/12`：

   ```sql
   DO $$
   DECLARE a RECORD;
   BEGIN
     FOR a IN SELECT id, sha256 FROM blog_assets LOOP
       UPDATE blog_drafts
          SET markdown = regexp_replace(markdown, '/api/v1/blog/assets/' || a.id || '(?![0-9])', '/api/v1/blog/media/' || a.sha256, 'g')
        WHERE markdown LIKE '%/api/v1/blog/assets/' || a.id || '%';
       UPDATE blog_draft_versions
          SET markdown = regexp_replace(markdown, '/api/v1/blog/assets/' || a.id || '(?![0-9])', '/api/v1/blog/media/' || a.sha256, 'g')
        WHERE markdown LIKE '%/api/v1/blog/assets/' || a.id || '%';
     END LOOP;
   END $$;
   ```

   线上目前只有 1 篇 `draft/private` 草稿引用旧地址。

nginx 不改：`/api/v1/` 已反代到后端。

## 3. Studio 改动

1. `studio-react/src/lib/image-utils.ts` 的 `uploadImage` 返回 `data.url`；`VditorEditor.tsx` 插入的 `<img src>` 随之变为公开地址。
2. 新增页面 `studio-react/src/pages/CliTokens.tsx`，路由 `/cli-tokens`（`App.tsx`），文章列表页头部加入口"CLI 令牌"：
   - 表格：设备名、`tokenHint`、最后使用时间、最后使用 IP、创建时间、吊销按钮（二次确认）。
   - 新建弹窗：输入设备名 → 展示一次 token 明文与命令 `fluxblog login`，带复制按钮，关闭后不可再查看。
3. `studio-react/src/api/client.ts` 增加三个令牌接口的调用函数。

## 4. CLI

### 4.1 工程位置

- `FluxBlog/cli/`：独立 `package.json`（`bin: { "fluxblog": "dist/index.js" }`，`engines.node >=22.12.0`），`tsc` 编译到 `cli/dist/`。
- 依赖：`yaml`（保留注释的 frontmatter 读写）、`unified` + `remark-parse` + `remark-gfm`（定位图片节点，版本与根 `package.json` 一致）、`sharp`（图片压缩）。参数解析用 `node:util` 的 `parseArgs`，HTTP 用全局 `fetch`。
- 安装：`cd FluxBlog/cli && npm install && npm run build && npm link`（私有仓库，不发布 npm）。
- 根 `tsconfig.json` 的 `exclude` 加 `"cli"`（避免 astro check 处理）；根 `vitest.config.ts` 的 `include` 加 `"cli/src/**/*.test.ts"`（与 studio-react 一致，测试走根 `npm test`）；根 `eslint.config.js` 的 `ignores` 加 `"cli/dist/**"`。

### 4.2 本地凭据

`~/.config/fluxblog/config.json`（目录 0700、文件 0600）：`{ "server": "https://fangming.sh.cn", "token": "fbt_..." }`。只支持一个站点。

### 4.3 命令

```
fluxblog login [--server URL] [--with-token]   # 交互式隐藏输入 token；--with-token 从 stdin 读
fluxblog whoami                                 # 账号、设备名、token 编号
fluxblog logout                                 # 调 /cli/logout 吊销本机 token，删除本地配置

fluxblog list [--status draft|published] [--project 项目] [--json]
fluxblog new <slug> [--title T] [--project 项目] [--edit]  # 生成 ./<slug>.md 模板，--edit 打开 $EDITOR
fluxblog pull <slug> [-o file.md] [--force]     # 远端 → 本地 md；目标已存在需 --force
fluxblog push <file.md> [--force] [--dry-run]
fluxblog edit <slug>                            # pull 到临时文件 → $EDITOR → 有改动则 push
fluxblog upload <image...>                      # 只上传图片，打印 URL 与 Markdown 片段
fluxblog publish <slug|file.md> [--private] [--at <时间>] [--schedule <时间>]
fluxblog unpublish <slug|file.md>

fluxblog project list [--json]                  # GET /admin-preview/projects
fluxblog project create <name> [--intro T]      # POST /projects
fluxblog project rename <id|name> <新名称> [--intro T]  # PATCH /projects/:id
fluxblog project delete <id|name>               # DELETE /projects/:id
fluxblog project set <slug|file.md> <项目>      # PUT /drafts/:id/project；文件同时写 frontmatter
fluxblog project unset <slug|file.md>           # PUT /drafts/:id/project（projectId: null）
```

- 项目按名称解析（纯数字时兜底按 id），不存在时报错并提示 `fluxblog project create`。

- `login`：`GET /cli/whoami` 校验通过才写配置；`server` 默认 `https://fangming.sh.cn`。
- 时间参数接受 `YYYY-MM-DD`、`YYYY-MM-DD HH:mm`（本地时区）与 RFC3339。

### 4.4 frontmatter

```yaml
---
id: 42            # CLI 维护：首次 push 后写入
version: 7        # CLI 维护：乐观锁基线，push/pull/publish 后写回
title: 文章标题
slug: my-post     # 与后端 ValidSlug 同规则：小写字母、数字、中文、单个连字符
description: 摘要
tags: [go, k8s]
project: 技术               # 项目名；push 时解析为 projectId，日报/周报禁止
cover: ./images/cover.png   # 可为本地路径，push 时上传替换
visibility: public          # public | private，publish 时生效
---
```

### 4.5 push 流程

1. 解析 frontmatter，校验 `title`、`slug` 必填与 slug 格式；有 `project` 时按名称解析为 `projectId`（不存在报错，不写草稿、不上传图片；`--dry-run` 不解析、不发请求）。
2. 图片处理：
   - 用 remark 解析正文，收集 `image` 节点 URL 与 `html` 节点中 `<img src="...">`；代码块、行内代码天然不在这两类节点里，不会被处理。
   - 跳过 `http://`、`https://`、`data:`、`/` 开头的地址；其余按 md 所在目录解析为本地文件，不存在则报错并给出行号。
   - frontmatter `cover` 是本地路径时同样处理。
   - 预处理与 Studio `prepareImage` 一致：JPEG/PNG/WebP 用 sharp `rotate()` 应用 EXIF 方向后缩放到最长边 2560px、转 WebP 质量 82 并丢弃元数据；GIF 原样；SVG 及其他类型拒绝；原文件 ≤25MiB，处理后 ≤8MiB。
   - 逐张 `POST /assets` 上传（同一文件在本次 push 内只传一次；后端按 sha256 去重），按节点位置从后往前替换为返回的 `url`，alt、title、`<img>` 其他属性保持不变。
   - `--dry-run`：只打印将上传的文件与替换结果，不发任何写请求。
3. 写入远端：
   - 无 `id`：`POST /drafts`。409（slug 已存在）→ 提示用 `fluxblog pull <slug>` 获取或修改 slug。
   - 有 `id`：`PATCH /drafts/:id`，`baseVersion = version`。409 → 提示远端已有更新，先 `pull` 合并或加 `--force`；`--force` 先 `GET /drafts/:id` 取最新 version 再 PATCH。404 → 远端草稿不存在。
4. 回写本地 frontmatter 的 `id`、`version`（`yaml` Document API，保留注释与字段顺序）；正文不改。

### 4.6 其他命令要点

- `pull`：`GET /drafts` 按 slug 找到 id → `GET /drafts/:id` → 写 md（frontmatter 含 `id`、`version`）。
- `edit`：临时文件放 `os.tmpdir()`；`$EDITOR` 未设置时用 `vi`；push 失败保留临时文件并打印路径。临时文件里的相对图片路径无法解析，`edit` 适合改文字，加图片用本地文件 + `push`。
- `publish`：参数是文件时先 push 再发布；`POST /drafts/:id/publish` 带 `visibility`（`--private` 或 frontmatter）、`publishedAt`（`--at`）、`scheduledPublishAt`（`--schedule`）；参数是文件时完成后回写 `version`。
- `unpublish`：`POST /drafts/:id/unpublish`。
- 错误提示统一中文：401 →「token 无效或已吊销，请重新 fluxblog login」；403 →「当前账号没有 Studio 权限」；网络错误给出 server 地址。

## 5. 测试

AppPilot（`go test ./...`）：
- PAT 鉴权：有效 token 访问 `/drafts` 200；已吊销、不存在、账号停用 → 401；JWT 分支行为不变。
- 令牌管理：创建只返回一次明文、库里只有哈希；同名未吊销 409，吊销后可重建同名；只能吊销本人的；用 PAT 调 `/cli-tokens` → 403。
- `/cli/whoami`、`/cli/logout`：JWT 调用 400；logout 后同 token 401。
- `last_used_*` 节流：一分钟内多次请求只更新一次。
- `/media/:sha256`：匿名 200 且 MIME/缓存头正确；格式非法、不存在 → 404；GIF 返回 `image/gif`。
- 上传去重：同用户同内容第二次返回同一记录（200）。
- 存量迁移：`/assets/1` 与 `/assets/12` 并存时各自替换正确；重复执行无变化（PG 集成测试 `pg_integration_test.go`）。

FluxBlog（`npm test`，`it` 描述中文）：
- 图片引用识别：`![a](p)`、`![a](p "t")`、`![a](<带空格 路径.png>)`、`<img src>`；代码块和行内代码里的不处理；外链、`data:`、`/` 开头不处理。
- 相对路径按 md 所在目录解析；文件缺失报错带行号。
- 替换后 alt、title、属性保持；本地文件正文不变，只回写 `id`、`version`。
- push 分支：无 id 新建、有 id 更新、409 提示、`--force` 取最新 version、`--dry-run` 无写请求（mock `fetch`）。
- frontmatter 回写保留注释与字段顺序。
- Studio `uploadImage` 返回 `url`。

冒烟：
1. Studio 新建 token → `fluxblog login` → `whoami`。
2. 写一篇带本地图片和本地 cover 的私有测试文章 → `push` → `publish --private`；无痕窗口直接打开图片 URL 可见。
3. Studio 修改该文章后本地再 `push` → 得到 409 提示。
4. `unpublish` → Studio 删除测试文章 → `logout` → 再执行 `list` 得到 401 提示。

## 6. 上线顺序

1. AppPilot 后端（§5.0）：新表 + 存量数据改写，部署前 `pg_dump`。
2. FluxBlog（§5.2）：Studio 改动随 `npm run build` 进入 `studio-app`。
3. CLI：本地 `npm link` 安装。
4. 文档：`FluxBlog/README.md` 增加 CLI 章节；`AGENTS.md` §5.1 补充 `cli/` 子包与 token 管理入口。

## 7. 不做

- 账号密码登录、token 有效期、设备绑定/签名。
- 系统 keyring 存储 token。
- 删除文章、标签管理、历史版本查看与回滚、多站点 profile。
- 私有文章图片的访问控制（按引用关系鉴权）。
- push 前检查外链图片可访问性。
