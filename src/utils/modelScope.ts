/**
 * Model scope: limit analysis answers to the custom models one project uses.
 *
 * One server can read several custom repositories while a project uses only some
 * of them, so extensions and references from the other projects' models crowd its
 * answers. `MODEL_SCOPE` (setting `environment.modelScope`) names the custom models
 * that count. Results from a custom model outside it are left out of search,
 * find_references and extension_info, and the answer says how many and from which
 * models, so nothing disappears without a word. find_references filters its symbol index
 * scan only: a cross-reference answer keeps every model, as its totals are counted by the
 * database. Microsoft and other standard models
 * are never filtered: the scope is about which of YOUR models count.
 *
 * A config setting, not a tool parameter: it costs nothing in the tool schemas, and a
 * project sets it once in its own `.mcp.json` env instead of on every call.
 */

import { isCustomModel } from './modelClassifier.js';

/** The scoped model names, lower-cased. Empty = no scope (every model counts). */
export function getModelScope(): string[] {
  return (process.env.MODEL_SCOPE ?? '')
    .split(',')
    .map(m => m.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * True when `model` is a custom model (or package) outside the scope. False with no
 * scope, for an unknown model and for every standard model.
 */
export function isOutOfScope(model: string | null | undefined, scope: string[] = getModelScope()): boolean {
  if (scope.length === 0 || !model) return false;
  if (scope.includes(model.toLowerCase())) return false;
  return isCustomModel(model);
}

export interface ScopedList<T> {
  kept: T[];
  /** Items left out. */
  hidden: number;
  /** The out-of-scope models they came from, in first-seen order. */
  hiddenModels: string[];
}

/** Drop the items whose model is a custom model outside the scope. */
export function applyModelScope<T>(items: T[], modelOf: (item: T) => string | null | undefined): ScopedList<T> {
  const scope = getModelScope();
  if (scope.length === 0) return { kept: items, hidden: 0, hiddenModels: [] };
  const kept: T[] = [];
  const models = new Set<string>();
  let hidden = 0;
  for (const item of items) {
    const model = modelOf(item);
    if (isOutOfScope(model, scope)) {
      hidden++;
      models.add(String(model));
    } else {
      kept.push(item);
    }
  }
  return { kept, hidden, hiddenModels: [...models] };
}

/** One line naming what the scope left out, or '' when it left out nothing. */
export function modelScopeNote(scoped: Pick<ScopedList<unknown>, 'hidden' | 'hiddenModels'>): string {
  if (scoped.hidden === 0) return '';
  const shown = scoped.hiddenModels.slice(0, 5).join(', ');
  const more = scoped.hiddenModels.length > 5 ? ` and ${scoped.hiddenModels.length - 5} more` : '';
  return `\n> Model scope: ${scoped.hidden} result(s) from custom models outside MODEL_SCOPE ` +
    `(${shown}${more}) left out. Clear MODEL_SCOPE to see every model.\n`;
}
