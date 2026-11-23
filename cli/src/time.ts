import { CliError } from "./errors.js";

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/;
const RFC3339_RE =
  /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

// 解析时间参数：YYYY-MM-DD、YYYY-MM-DD HH:mm（本地时区）或 RFC3339，返回 ISO 字符串。
export function parseTimeArg(input: string): string {
  const s = input.trim();
  const invalid = () =>
    new CliError(
      `时间格式无效：${input}（支持 YYYY-MM-DD、YYYY-MM-DD HH:mm、RFC3339）`
    );
  const m = LOCAL_RE.exec(s);
  if (m) {
    const [y, mo, d, h, mi] = m.slice(1).map(v => (v === undefined ? 0 : Number(v)));
    const date = new Date(y!, mo! - 1, d!, h!, mi!);
    // 构造后回读校验，拒绝 2026-02-30、25:00 这类会被 Date 自动进位的值
    if (
      date.getFullYear() !== y ||
      date.getMonth() !== mo! - 1 ||
      date.getDate() !== d ||
      date.getHours() !== h ||
      date.getMinutes() !== mi
    ) {
      throw invalid();
    }
    return date.toISOString();
  }
  if (RFC3339_RE.test(s)) {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  throw invalid();
}
