/**
 * What a whole-model xppbp run left out.
 *
 * `-all` checks every object whose kind xppbp knows and says nothing about the rest: a
 * model's EDT and enum extensions, tiles or workflow objects were covered by a "BP Check
 * passed" that never saw them. It also skips known kinds without a word, which only its count
 * gives away: the 42 enums of Ledger, the 169 of Tax. The cause is the model's rule list,
 * AxRuleSet/BPRules.xml. An object is processed only when an enabled rule covers its kind, and in
 * most shipped lists BPErrorUnknownLabel is the only one for enums, configuration keys and license
 * codes: Leave has it and all its 38 enums are processed, without it none; Currency lacks it and
 * none of its 19 are, with it all. A model without the file runs every rule.
 */

import fs from 'fs/promises';
import path from 'path';
import { scanXmlLeaves } from '../../utils/xmlScan.js';
import { elementTypeForFolder, holdsObjects } from './bpElementTypes.js';

/** Up to this many objects are named; above it they are counted per kind. */
const NAMED_LIMIT = 8;

export interface ModelCoverage {
  /** AOT folder → its objects, for the kinds xppbp does not check. */
  uncheckable: Array<{ folder: string; names: string[] }>;
  /** Objects of the kinds xppbp does check. */
  checkable: number;
  /** The same per element type. */
  perKind: Map<string, number>;
}

/** The kinds few rules cover, so that a model's rule list can leave them out altogether. */
const FEW_RULE_KINDS: Record<string, string> = {
  enum: 'enum', configurationkey: 'configuration key', licensecode: 'license code', service: 'service', servicegroup: 'service group', infopart: 'info part',
  aggregatedimension: 'aggregate dimension', aggregatemeasurement: 'aggregate measurement',
};
/** Those BPErrorUnknownLabel covers. */
const LABEL_RULE_KINDS = new Set(['enum', 'configurationkey', 'licensecode']);
const LABEL_RULE = 'BPErrorUnknownLabel';

/** The rules a model's AxRuleSet/BPRules.xml enables; undefined when it has none (then all rules run). */
export async function readEnabledRules(modelDir: string): Promise<string[] | undefined> {
  try {
    const xml = await fs.readFile(path.join(modelDir, 'AxRuleSet', 'BPRules.xml'), 'utf8');
    const rules = scanXmlLeaves(xml).filter(l => l.name === 'Moniker').map(l => l.text.trim()).filter(Boolean);
    return rules.length > 0 ? rules : undefined;
  } catch {
    return undefined;
  }
}

/** What to do about kinds the rule list leaves out, as far as it is known. */
function ruleAdvice(kinds: string[], rules: string[]): string {
  return kinds.some(k => LABEL_RULE_KINDS.has(k)) && !rules.includes(LABEL_RULE)
    ? ` ${LABEL_RULE} would cover ${kinds.filter(k => LABEL_RULE_KINDS.has(k)).map(k => `${FEW_RULE_KINDS[k]}s`).join(' and ')}.` : '';
}

/** Why one requested object (or kind) was not processed although xppbp knows its kind. */
export function describeUncoveredKind(elementType: string, rules: string[]): string {
  const kind = FEW_RULE_KINDS[elementType] ?? elementType;
  return `xppbp processed 0 elements: none of the ${rules.length} rules this model enables in AxRuleSet/BPRules.xml covers the kind "${kind}", ` +
    'so it was not checked, nor whether the object exists. Repeating the check does not help.' + ruleAdvice([elementType], rules);
}

/**
 * Which kinds a whole-model run skipped, when the numbers leave one answer: as many objects are
 * missing as one set of the kinds few rules cover has. Otherwise ''. The number is no proof, and
 * the text says so; a check of one such object by name is.
 */
export function describeSkippedKinds(coverage: ModelCoverage, processed: number, rules: string[] | undefined): string {
  if (!rules) return '';
  const present = Object.keys(FEW_RULE_KINDS).filter(k =>
    coverage.perKind.has(k) && !(LABEL_RULE_KINDS.has(k) && rules.includes(LABEL_RULE)));
  const matches: string[][] = [];
  for (let set = 1; set < 1 << present.length; set++) {
    const kinds = present.filter((_, i) => set & (1 << i));
    if (kinds.reduce((n, k) => n + coverage.perKind.get(k)!, 0) === coverage.checkable - processed) matches.push(kinds);
  }
  if (matches.length !== 1) return '';
  const names = matches[0].map(k => `${coverage.perKind.get(k)} ${FEW_RULE_KINDS[k]}${coverage.perKind.get(k) === 1 ? '' : 's'}`);
  return `by the number the ${names.join(', ')}, which probably no rule enabled in the model's AxRuleSet/BPRules.xml covers ` +
    `(one checked by name tells for sure).${ruleAdvice(matches[0], rules)}`;
}

/** Read the model folder, or undefined when it cannot be listed. */
export async function readModelCoverage(modelDir: string): Promise<ModelCoverage | undefined> {
  let folders: string[];
  try {
    folders = await fs.readdir(modelDir);
  } catch {
    return undefined;
  }
  const coverage: ModelCoverage = { uncheckable: [], checkable: 0, perKind: new Map() };
  for (const folder of folders.sort()) {
    if (!holdsObjects(folder)) continue;
    const files = await fs.readdir(path.join(modelDir, folder)).catch(() => [] as string[]);
    const names = files.filter(f => /\.xml$/i.test(f)).map(f => f.slice(0, -4));
    if (names.length === 0) continue;
    const token = elementTypeForFolder(folder);
    if (!token) coverage.uncheckable.push({ folder, names });
    // xppbp counts something else than the files for a macro dictionary.
    else if (token !== 'macro') {
      coverage.checkable += names.length;
      coverage.perKind.set(token, names.length);
    }
  }
  return coverage;
}

/** "AxEdtExtension CustName.ContosoExt; AxTile ContosoA, ContosoB", or counts per kind when there are many. */
export function describeUncheckable(groups: ModelCoverage['uncheckable']): string {
  const total = groups.reduce((n, g) => n + g.names.length, 0);
  return total <= NAMED_LIMIT
    ? groups.map(g => `${g.folder} ${g.names.join(', ')}`).join('; ')
    : groups.map(g => `${g.names.length} ${g.folder}`).join(', ');
}

/** The last "N elements processed." of a run: it prints a running count every 100. */
export function processedElements(output: string): number | undefined {
  const last = [...output.matchAll(/^(\d+) elements processed/gm)].at(-1);
  return last ? Number(last[1]) : undefined;
}

/** Why a whole-model run that processed nothing did so. */
export function describeEmptyRun(coverage: ModelCoverage, rules?: string[]): string {
  if (coverage.checkable > 0) {
    const kinds = describeSkippedKinds(coverage, 0, rules);
    return `xppbp processed 0 of the ${coverage.checkable} objects of this model that it should check, so nothing was verified.` +
      (kinds ? ` Skipped: ${kinds}` : '');
  }
  return 'The model has no object xppbp checks' +
    (coverage.uncheckable.length > 0 ? `, only: ${describeUncheckable(coverage.uncheckable)}.` : '.');
}
