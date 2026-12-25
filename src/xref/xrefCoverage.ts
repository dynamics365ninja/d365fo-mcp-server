/**
 * Does the cross-reference database cover the custom models?
 *
 * The bridge connects to the database named by the XPP config. With no
 * `xppConfigName` it picks the newest config on the machine, and with several
 * environments on one machine that can be another environment's database. Its
 * answers then leave the custom models out without a word: one where-used returned
 * 16 extensions where the code had 21.
 *
 * One Modules query per cross-reference source, cached: the module list only changes
 * with a Visual Studio build with cross-references, and a restart picks that up.
 * The result names each configured custom model that has no module in the database,
 * so `doctor`, `get_workspace_info` and every cross-reference answer can say so, and
 * find_references can add the symbol index's results for exactly those models.
 */

import { getAutoDetectedCustomModels, getConfiguredModelName, getCustomModels } from '../utils/modelClassifier.js';
import { xrefSourceLabel, type XrefSource } from './xrefSource.js';

export interface XrefCoverage {
  /** Wording of the source, as in "_Source:_" lines. */
  source: string;
  /** Module (package) names the database holds references for. */
  modules: string[];
  /** The custom models it holds nothing for. Empty when every custom model is covered. */
  missing: string[];
  /** The custom models that were checked. */
  checked: string[];
}

/** Module lists by source label: one Modules query per source and process. */
const cache = new Map<string, Promise<string[] | null>>();

/** For tests. */
export function clearXrefCoverageCache(): void {
  cache.clear();
}

/** The configured and auto-detected custom models, wildcard patterns left out. */
export function expectedCustomModels(): string[] {
  const names = new Map<string, string>();
  const add = (m: string | undefined) => {
    if (m && !m.includes('*')) names.set(m.toLowerCase(), m);
  };
  for (const m of getCustomModels()) add(m);
  for (const m of getAutoDetectedCustomModels()) add(m);
  add(getConfiguredModelName() || undefined);
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * The package a model belongs to, from the path of any of its files
 * (`<Package>\<Model>\Ax…\<Object>.xml`). The xref Modules table holds module (package)
 * names, and a model's package often has another name. `symbols.package_name` cannot tell:
 * the build stores the model name there.
 */
function packageOf(rdb: any, model: string): string | undefined {
  try {
    const r = rdb?.prepare(
      'SELECT file_path FROM symbols WHERE model = ? LIMIT 1',
    ).get(model) as { file_path?: string } | undefined;
    return /([^\\/]+)[\\/][^\\/]+[\\/]Ax\w+[\\/][^\\/]+$/i.exec(r?.file_path ?? '')?.[1];
  } catch {
    return undefined;
  }
}

/** Compare a module list with the custom models (pure, for tests). */
export function compareCoverage(
  modules: string[],
  customModels: string[],
  packageOfModel: (model: string) => string | undefined = () => undefined,
): string[] {
  const have = new Set(modules.map(m => m.toLowerCase()));
  return customModels.filter(m => {
    if (have.has(m.toLowerCase())) return false;
    const pkg = packageOfModel(m);
    return !(pkg && have.has(pkg.toLowerCase()));
  });
}

/**
 * The coverage of `source`, from one cached Modules query per source. Null when there
 * is no cross-reference source, it cannot list its modules, or no custom model is
 * known. The comparison itself is redone on every call, because custom models are
 * auto-detected after the bridge starts.
 */
export async function getXrefCoverage(source: XrefSource | undefined, rdb?: any): Promise<XrefCoverage | null> {
  if (!source?.isReady || !source.xrefAvailable || typeof source.listModules !== 'function') return null;
  const checked = expectedCustomModels();
  if (checked.length === 0) return null;
  const label = xrefSourceLabel(source);
  let pending = cache.get(label);
  if (!pending) {
    pending = source.listModules().catch(() => {
      // A failed query is retried on the next call rather than cached as "covered".
      cache.delete(label);
      return null;
    });
    cache.set(label, pending);
  }
  const modules = await pending;
  if (!modules) {
    // No list this time (the source could not read it): ask again on the next call.
    cache.delete(label);
    return null;
  }
  return { source: label, modules, missing: compareCoverage(modules, checked, m => packageOf(rdb, m)), checked };
}

/** The warning for an answer from a database that misses custom models, or '' when none are missing. */
export function coverageWarning(cov: XrefCoverage | null): string {
  if (!cov || cov.missing.length === 0) return '';
  return `> ⚠️ The cross-reference database has no references for the custom model(s) ` +
    `${cov.missing.map(m => `\`${m}\``).join(', ')}, so this answer leaves them out. It may belong to ` +
    `another environment (set \`xppConfigName\` to pin the XPP config) or was built before those models ` +
    `were compiled with cross-references.\n`;
}

/** One line for doctor and get_workspace_info. */
export function coverageSummary(cov: XrefCoverage | null): string {
  if (!cov) return 'not checked (no cross-reference database answered, or no custom model is configured)';
  return cov.missing.length === 0
    ? `covers all ${cov.checked.length} custom model(s) (${cov.modules.length} modules)`
    : `MISSING ${cov.missing.length} of ${cov.checked.length} custom model(s): ${cov.missing.join(', ')} ` +
      `(${cov.modules.length} modules in the database)`;
}

/** `result` with the coverage warning appended to its first text block (unchanged when nothing is missing). */
export function withCoverageWarning<T extends { content: Array<{ type: string; text?: string }> }>(
  result: T,
  cov: XrefCoverage | null,
): T {
  const warning = coverageWarning(cov);
  if (!warning || !result.content?.[0]?.text) return result;
  const [first, ...rest] = result.content;
  return { ...result, content: [{ ...first, text: `${first.text}\n${warning}` }, ...rest] };
}
