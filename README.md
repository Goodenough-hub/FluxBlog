# FluxBlog

基于 [AstroPaper](https://github.com/satnaing/astro-paper)（MIT）的静态技术博客，公开站点与在线写作后台位于同一仓库。

- 静态站点挂在 `/blog/` 子路径（`base: "/blog"`），完整站点地址由构建变量 `FLUXBLOG_SITE_URL` 注入
- 内容集合 schema：`title` / `slug` / `description` / `publishedAt` / `updatedAt` / `draft` / `tags` / `cover`
- Mermaid（按需客户端渲染）+ KaTeX（构建期输出）+ Shiki 双主题 + Pagefind 中文搜索
- 写作后台 `/blog/studio/`：草稿 CRUD、乐观锁自动保存、IndexedDB 恢复、图片上传、Git 发布

后端由 AppPilot 提供（独立 blog JWT / 账号 / 表族，与 FinFlow 隔离）。已发布内容以本仓库 `main` 为权威源，发布经 AppPilot → Git Data API 原子提交；GitHub Actions 只运行 CI，不自动部署。阿里云 `/var/www/fluxblog` 仅在明确要求时手动更新。

## 命令

```bash
npm install
npm run typecheck   # astro check
npm test            # vitest run
npm run build       # astro build && pagefind --site dist
npm run test:e2e    # 生产构建后的 Playwright 验证
```

构建时注入站点地址：`FLUXBLOG_SITE_URL=https://<host> npm run build`。

## CLI（`cli/`）

`fluxblog` 命令行：本地写 Markdown，新建/更新草稿、上传图片、发布与撤回。

```bash
cd cli && npm install && npm run build && npm link   # 安装 fluxblog 命令
```

登录只用 token：Studio「CLI 令牌」页（`/blog/studio-app/#/cli-tokens`）新建令牌，明文只显示一次；一台机器一个令牌，可单独吊销，不设有效期。

```bash
fluxblog login [--server https://fangming.sh.cn] [--with-token]   # 配置写入 ~/.config/fluxblog/config.json（0600）
fluxblog whoami | logout
fluxblog list [--status draft|published] [--project 项目] [--json]
fluxblog new <slug> [--title T] [--project 项目] [--edit]
fluxblog pull <slug> [-o file.md] [--force]
fluxblog push <file.md> [--force] [--dry-run]
fluxblog edit <slug>
fluxblog upload <image...>
fluxblog publish <slug|file.md> [--private] [--at <时间>] [--schedule <时间>]
fluxblog unpublish <slug|file.md>
fluxblog project list [--json]
fluxblog project create <name> [--intro T]
fluxblog project rename <id|name> <新名称> [--intro T]
fluxblog project delete <id|name>
fluxblog project set <slug|file.md> <项目>
fluxblog project unset <slug|file.md>
```

- 正文和 frontmatter `cover` 里的本地图片在 `push` 时自动压缩（最长边 2560px、WebP）并上传，提交给服务端的副本替换为公开地址 `/api/v1/blog/media/<sha256>`；本地文件正文不改，只回写 frontmatter 的 `id`、`version`。
- `version` 是乐观锁基线：Studio 改过后再 `push` 会提示冲突，先 `pull` 合并或加 `--force` 覆盖。
- `visibility` 在 `publish` 时生效（`--private` 优先）。
- 文章归属项目用 frontmatter `project: <项目名>` 表示：`pull` / `new --project` 写入，`push` 按名称解析成 `projectId` 提交（项目不存在会报错，不会自动创建）；本地 MD 没写 `project` 时 `push` 不改动远端已有项目归属。`project set` 对带 `id` 的本地文件会同时更新 frontmatter 与远端（不产生新版本），`project unset` 清空项目归属。`list --project` 只做本地过滤。日报/周报不能归属项目。

设计见 `docs/superpowers/specs/2026-11-22-fluxblog-cli-design.md`。

## License

MIT（继承自 AstroPaper 上游，见 `LICENSE`）。
