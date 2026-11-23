// CliError：面向用户的错误，入口只打印 message，不打印堆栈。
export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

// ApiError：服务端返回非 2xx。status 供命令层按场景改写提示（如 409）。
export class ApiError extends CliError {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}
