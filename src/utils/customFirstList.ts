/**
 * Custom models first, and a compact list of every name before the details.
 *
 * extension_info is capped at 6,000 characters (responseCaps.ts), and its lists came
 * sorted alphabetically or by model, so on a busy base object (SalesTable, CustTable)
 * the custom extensions, which are usually the reason for the question, were the ones
 * the cap cut off. Listing custom models first, plus one compact line with every name,
 * keeps them in the answer whatever the details cost.
 */

import { rankCustomFirst } from './exactMatchRanking.js';
import { isCustomModel } from './modelClassifier.js';

/** `items` with those of custom models first, order otherwise kept. */
export function customFirst<T>(items: T[], nameOf: (item: T) => string, modelOf: (item: T) => string | undefined): T[] {
  return rankCustomFirst('', items, nameOf, item => {
    const model = modelOf(item);
    return !!model && isCustomModel(model);
  });
}

/**
 * One line naming every item, custom models first, e.g.
 * `All 23 (custom first): ContosoSalesTable_Extension [ContosoExt], SalesTable_ApplicationSuite_Extension [ApplicationSuite], …`.
 * Stops at `budget` characters and says how many names it left out.
 */
export function compactNameList<T>(
  items: T[],
  nameOf: (item: T) => string,
  modelOf: (item: T) => string | undefined,
  budget = 2500,
): string {
  if (items.length === 0) return '';
  const ordered = customFirst(items, nameOf, modelOf);
  const head = `All ${items.length} (custom models first): `;
  let line = head;
  let shown = 0;
  for (const item of ordered) {
    const model = modelOf(item);
    const part = `${shown > 0 ? ', ' : ''}${nameOf(item)}${model ? ` [${model}]` : ''}`;
    if (line.length + part.length > budget) break;
    line += part;
    shown++;
  }
  if (shown < items.length) line += `, … ${items.length - shown} more`;
  return `${line}\n\n`;
}
