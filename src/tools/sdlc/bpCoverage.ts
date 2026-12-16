/**
 * What a whole-model xppbp run left out.
 *
 * `-all` checks every object whose kind xppbp knows and says nothing about the rest: a
 * model's EDT and enum extensions, tiles or workflow objects were covered by a "BP Check
 * passed" that never saw them. It also skips known kinds without a word (the 42 enums of
 * Ledger, the 169 of Tax: "0 elements processed"), which only its count gives away.
 */

import fs from 'fs/promises';
import path from 'path';
import { elementTypeForFolder, holdsObjects } from './bpElementTypes.js';

/** Up to this many objects are named; above it they are counted per kind. */
const NAMED_LIMIT = 8;

export interface ModelCoverage {
  /** AOT folder → its objects, for the kinds xppbp does not check. */
  uncheckable: Array<{ folder: string; names: string[] }>;
  /** Objects of the kinds xppbp does check. */
  checkable: number;
}

/** Read the model folder, or undefined when it cannot be listed. */
export async function readModelCoverage(modelDir: string): Promise<ModelCoverage | undefined> {
  let folders: string[];
  try {
    folders = await fs.readdir(modelDir);
  } catch {
    return undefined;
  }
  const coverage: ModelCoverage = { uncheckable: [], checkable: 0 };
  for (const folder of folders.sort()) {
    if (!holdsObjects(folder)) continue;
    const files = await fs.readdir(path.join(modelDir, folder)).catch(() => [] as string[]);
    const names = files.filter(f => /\.xml$/i.test(f)).map(f => f.slice(0, -4));
    if (names.length === 0) continue;
    const token = elementTypeForFolder(folder);
    if (!token) coverage.uncheckable.push({ folder, names });
    // xppbp counts something else than the files for a macro dictionary.
    else if (token !== 'macro') coverage.checkable += names.length;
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
export function describeEmptyRun(coverage: ModelCoverage): string {
  if (coverage.checkable > 0) {
    return `xppbp processed 0 of the ${coverage.checkable} objects of this model that it should check, so nothing was verified.`;
  }
  return 'The model has no object xppbp checks' +
    (coverage.uncheckable.length > 0 ? `, only: ${describeUncheckable(coverage.uncheckable)}.` : '.');
}
