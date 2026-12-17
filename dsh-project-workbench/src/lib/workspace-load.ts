import type { Project, WorkspaceData } from '../types';
import { parseWorkspace } from './validation';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface LoadedWorkspace {
  workspace: WorkspaceData;
  /** One message per project that could not be read; valid projects are still returned. */
  warnings: string[];
}

/**
 * Parse a workspace read from the Host. If one project folder contains data the
 * strict validator rejects, keep the other projects accessible instead of treating
 * the entire folder store as unavailable. The rejected folder stays on disk.
 */
export function parseLoadedWorkspace(raw: unknown, folders: Record<string, string> = {}): LoadedWorkspace {
  try {
    return { workspace: parseWorkspace(raw), warnings: [] };
  } catch (wholeError) {
    if (!isRecord(raw) || !Array.isArray(raw.projects)) throw wholeError;
    // Never apply v1 per-project parsing to a newer workspace format.
    if (raw.version !== undefined && raw.version !== 1) throw wholeError;
    const projects: Project[] = [];
    const warnings: string[] = [];
    const seenIds = new Set<string>();

    raw.projects.forEach((item, index) => {
      try {
        const candidateId = isRecord(item) && typeof item.id === 'string' ? item.id : null;
        const single = parseWorkspace({
          version: 1,
          projects: [item],
          activeProjectId: candidateId,
        });
        const project = single.projects[0];
        if (!project) throw new Error('项目数据为空');
        if (seenIds.has(project.id)) {
          warnings.push(`发现重复的项目 id「${project.id}」，已跳过其中一个`);
          return;
        }
        seenIds.add(project.id);
        projects.push(project);
      } catch (error) {
        const candidateId = isRecord(item) && typeof item.id === 'string' ? item.id : null;
        const folder = candidateId ? folders[candidateId] : undefined;
        const label = folder
          ? `项目文件夹「${folder}」`
          : candidateId
            ? `项目「${candidateId}」`
            : `第 ${index + 1} 个项目`;
        warnings.push(`${label}的数据无法读取，已跳过：${messageOf(error)}`);
      }
    });

    if (projects.length === 0) throw wholeError;
    const rawActive = isRecord(raw) ? raw.activeProjectId : null;
    const activeProjectId =
      typeof rawActive === 'string' && projects.some((project) => project.id === rawActive)
        ? rawActive
        : projects[0].id;
    return { workspace: { version: 1, projects, activeProjectId }, warnings };
  }
}
