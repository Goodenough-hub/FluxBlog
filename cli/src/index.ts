#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Api } from "./api.js";
import { loginCommand, logoutCommand, whoamiCommand } from "./commands/auth.js";
import { editCommand } from "./commands/edit.js";
import { listCommand } from "./commands/list.js";
import { newCommand } from "./commands/new.js";
import {
  projectCreateCommand,
  projectDeleteCommand,
  projectListCommand,
  projectRenameCommand,
  projectSetCommand,
  projectUnsetCommand,
} from "./commands/project.js";
import { publishCommand, unpublishCommand } from "./commands/publish.js";
import { pullCommand } from "./commands/pull.js";
import { pushFile } from "./commands/push.js";
import {
  reportDailyCommand,
  reportPushCommand,
  reportWeeklyCommand,
} from "./commands/report.js";
import { uploadCommand } from "./commands/upload.js";
import { loadConfig } from "./config.js";
import { printErr, printOut, type Context } from "./context.js";
import { CliError } from "./errors.js";
import { prepareImage } from "./prepare.js";

const HELP = `fluxblog — FluxBlog 命令行工具

用法：
  fluxblog login [--server URL] [--with-token]   交互式隐藏输入 token；--with-token 从 stdin 读
  fluxblog whoami                                 账号、设备名、token 编号
  fluxblog logout                                 吊销本机 token，删除本地配置

  fluxblog list [--status draft|published] [--kind post|daily|weekly|report] [--project 名称] [--json]
  fluxblog new <slug> [--title T] [--project 名称] [--edit]
                                                  生成 ./<slug>.md 模板，--edit 打开 $EDITOR
  fluxblog pull <slug> [-o file.md] [--force]     远端 → 本地 md；目标已存在需 --force
  fluxblog push <file.md> [--force] [--dry-run]   本地 md → 远端草稿（本地图片自动上传）
  fluxblog edit <slug>                            拉到临时文件 → $EDITOR → 有改动则 push
  fluxblog upload <image...>                      只上传图片，打印 URL 与 Markdown 片段
  fluxblog publish <slug|file.md> [--private] [--at <时间>] [--schedule <时间>]
  fluxblog unpublish <slug|file.md>

  fluxblog project list [--json]                  列出项目
  fluxblog project create <name> [--intro T]      创建项目
  fluxblog project rename <id|name> <新名称> [--intro T]
  fluxblog project delete <id|name>               删除项目（文章变未归类）
  fluxblog project set <slug|file.md> <项目>      设置文章项目（同步 frontmatter 的 project）
  fluxblog project unset <slug|file.md>           清空文章项目

  fluxblog report daily [YYYY-MM-DD] [-o file.md] [--title T] [--edit] [--force]
  fluxblog report weekly [YYYY-Www|YYYY-MM-DD] [--from-dailies] [-o file.md] [--edit] [--force]
  fluxblog report push <file.md> [--publish] [--force] [--dry-run]

时间格式：YYYY-MM-DD、YYYY-MM-DD HH:mm（本地时区）或 RFC3339
token 在 Studio「CLI 令牌」页面创建，配置保存在 ~/.config/fluxblog/config.json`;

function version(): string {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8")
  );
  return pkg && typeof pkg === "object" && "version" in pkg ? String(pkg.version) : "";
}

function positional(list: string[], count: number, usage: string): string[] {
  if (list.length !== count) throw new CliError(`用法：${usage}`);
  return list;
}

async function apiContext(): Promise<Context> {
  const config = await loadConfig();
  return {
    api: new Api(config.server, config.token),
    prepare: prepareImage,
    log: printOut,
  };
}

async function main(argv: string[]): Promise<void> {
  const [cmd, ...args] = argv;
  const authDeps = { log: printOut };

  switch (cmd) {
    case undefined:
    case "help":
    case "-h":
    case "--help":
      printOut(HELP);
      return;
    case "-v":
    case "--version":
      printOut(version());
      return;
    case "login": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          server: { type: "string" },
          "with-token": { type: "boolean" },
        },
      });
      positional(positionals, 0, "fluxblog login [--server URL] [--with-token]");
      await loginCommand(
        { server: values.server, withToken: values["with-token"] },
        authDeps
      );
      return;
    }
    case "whoami":
      parseArgs({ args, options: {} });
      await whoamiCommand(authDeps);
      return;
    case "logout":
      parseArgs({ args, options: {} });
      await logoutCommand(authDeps);
      return;
    case "list": {
      const { values } = parseArgs({
        args,
        options: {
          status: { type: "string" },
          kind: { type: "string" },
          project: { type: "string" },
          json: { type: "boolean" },
        },
      });
      await listCommand(await apiContext(), values);
      return;
    }
    case "new": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          title: { type: "string" },
          project: { type: "string" },
          edit: { type: "boolean" },
        },
      });
      const [slug] = positional(
        positionals,
        1,
        "fluxblog new <slug> [--title T] [--project 名称] [--edit]"
      );
      await newCommand(slug!, values, printOut);
      return;
    }
    case "pull": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          output: { type: "string", short: "o" },
          force: { type: "boolean" },
        },
      });
      const [slug] = positional(
        positionals,
        1,
        "fluxblog pull <slug> [-o file.md] [--force]"
      );
      await pullCommand(await apiContext(), slug!, values);
      return;
    }
    case "push": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { force: { type: "boolean" }, "dry-run": { type: "boolean" } },
      });
      const [file] = positional(
        positionals,
        1,
        "fluxblog push <file.md> [--force] [--dry-run]"
      );
      await pushFile(await apiContext(), file!, {
        force: values.force,
        dryRun: values["dry-run"],
      });
      return;
    }
    case "edit": {
      const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
      const [slug] = positional(positionals, 1, "fluxblog edit <slug>");
      await editCommand(await apiContext(), slug!);
      return;
    }
    case "upload": {
      const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
      await uploadCommand(await apiContext(), positionals);
      return;
    }
    case "publish": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          private: { type: "boolean" },
          at: { type: "string" },
          schedule: { type: "string" },
        },
      });
      const [target] = positional(
        positionals,
        1,
        "fluxblog publish <slug|file.md> [--private] [--at <时间>] [--schedule <时间>]"
      );
      await publishCommand(await apiContext(), target!, values);
      return;
    }
    case "unpublish": {
      const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
      const [target] = positional(positionals, 1, "fluxblog unpublish <slug|file.md>");
      await unpublishCommand(await apiContext(), target!);
      return;
    }
    case "project": {
      const [sub, ...subArgs] = args;
      switch (sub) {
        case "list": {
          const { values } = parseArgs({
            args: subArgs,
            options: { json: { type: "boolean" } },
          });
          await projectListCommand(await apiContext(), values);
          return;
        }
        case "create": {
          const { values, positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: { intro: { type: "string" } },
          });
          const [name] = positional(
            positionals,
            1,
            "fluxblog project create <name> [--intro T]"
          );
          await projectCreateCommand(await apiContext(), name!, values);
          return;
        }
        case "rename": {
          const { values, positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: { intro: { type: "string" } },
          });
          const [ref, newName] = positional(
            positionals,
            2,
            "fluxblog project rename <id|name> <新名称> [--intro T]"
          );
          await projectRenameCommand(await apiContext(), ref!, newName!, values);
          return;
        }
        case "delete": {
          const { positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: {},
          });
          const [ref] = positional(positionals, 1, "fluxblog project delete <id|name>");
          await projectDeleteCommand(await apiContext(), ref!);
          return;
        }
        case "set": {
          const { positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: {},
          });
          const [target, ref] = positional(
            positionals,
            2,
            "fluxblog project set <slug|file.md> <项目>"
          );
          await projectSetCommand(await apiContext(), target!, ref!);
          return;
        }
        case "unset": {
          const { positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: {},
          });
          const [target] = positional(
            positionals,
            1,
            "fluxblog project unset <slug|file.md>"
          );
          await projectUnsetCommand(await apiContext(), target!);
          return;
        }
        default:
          throw new CliError(
            "用法：fluxblog project <list|create|rename|delete|set|unset> ...\n\n" + HELP
          );
      }
    }
    case "report": {
      const [sub, ...subArgs] = args;
      switch (sub) {
        case "daily": {
          const { values, positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: {
              output: { type: "string", short: "o" },
              title: { type: "string" },
              edit: { type: "boolean" },
              force: { type: "boolean" },
            },
          });
          if (positionals.length > 1) {
            throw new CliError("用法：fluxblog report daily [YYYY-MM-DD] [-o file.md] [--title T] [--edit] [--force]");
          }
          await reportDailyCommand(await apiContext(), positionals[0], values);
          return;
        }
        case "weekly": {
          const { values, positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: {
              output: { type: "string", short: "o" },
              title: { type: "string" },
              edit: { type: "boolean" },
              force: { type: "boolean" },
              "from-dailies": { type: "boolean" },
            },
          });
          if (positionals.length > 1) {
            throw new CliError("用法：fluxblog report weekly [YYYY-Www|YYYY-MM-DD] [--from-dailies] [-o file.md] [--edit] [--force]");
          }
          await reportWeeklyCommand(await apiContext(), positionals[0], {
            output: values.output,
            title: values.title,
            edit: values.edit,
            force: values.force,
            fromDailies: values["from-dailies"],
          });
          return;
        }
        case "push": {
          const { values, positionals } = parseArgs({
            args: subArgs,
            allowPositionals: true,
            options: {
              publish: { type: "boolean" },
              force: { type: "boolean" },
              "dry-run": { type: "boolean" },
            },
          });
          const [file] = positional(
            positionals,
            1,
            "fluxblog report push <file.md> [--publish] [--force] [--dry-run]"
          );
          await reportPushCommand(await apiContext(), file!, {
            publish: values.publish,
            force: values.force,
            dryRun: values["dry-run"],
          });
          return;
        }
        default:
          throw new CliError(
            "用法：fluxblog report <daily|weekly|push> ...\n\n" + HELP
          );
      }
    }
    default:
      throw new CliError(`未知命令：${cmd}\n\n${HELP}`);
  }
}

main(process.argv.slice(2)).catch((e: unknown) => {
  if (e instanceof CliError) {
    printErr(`错误：${e.message}`);
  } else if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) {
    printErr(`参数错误：${e.message}`);
  } else {
    printErr(e instanceof Error ? (e.stack ?? e.message) : String(e));
  }
  process.exitCode = 1;
});
