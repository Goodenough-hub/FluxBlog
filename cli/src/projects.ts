import type { Api, Project } from "./api.js";
import { CliError } from "./errors.js";

// 按项目名查（优先），纯数字且名称不匹配时按 id 查。列不出项目即报错并提示创建。
export async function resolveProject(api: Api, ref: string): Promise<Project> {
  const key = ref.trim();
  if (!key) throw new CliError("项目名称不能为空");
  const projects = await api.listProjects();
  const byName = projects.find(p => p.name === key);
  if (byName) return byName;
  if (/^\d+$/.test(key)) {
    const byId = projects.find(p => String(p.id) === key);
    if (byId) return byId;
  }
  throw new CliError(
    `项目不存在：${key}（用 fluxblog project list 查看，或 fluxblog project create ${key}）`
  );
}
