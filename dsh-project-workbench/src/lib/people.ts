import type { Project } from '../types';

/** Distinct people/organisations already referenced in the project, for input suggestions. */
export function collectOwnerOptions(project: Project): string[] {
  const names = new Set<string>();
  const add = (value: string | undefined) => {
    const name = value?.trim();
    if (name) names.add(name);
  };
  add(project.owner);
  project.milestones.forEach((milestone) => add(milestone.owner));
  project.risks.forEach((risk) => add(risk.owner));
  project.documents.forEach((document) => add(document.owner));
  project.stakeholders.forEach((person) => add(person.name));
  (project.todos ?? []).forEach((todo) => add(todo.owner));
  return Array.from(names);
}
