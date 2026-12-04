/**
 * What writes a requested form pattern, for scaffold and create alike. A pattern is never
 * swapped for another: a name that resolves to nothing writable is refused.
 */
import { type FormPattern, FormPatternTemplates } from '../../utils/formPatternTemplates.js';
import { templateNeedsTable } from '../../utils/formTableFromName.js';
import { canExpandPattern } from '../../utils/formControlExpander.js';
import { FORM_PATTERN_CATALOG, resolvePattern } from './index.js';
import type { FormPatternSpec } from './types.js';

/**
 * Patterns FormPatternTemplates has a dedicated, hand-tuned builder for. Any other is
 * expanded deterministically from the catalog.
 */
const TEMPLATED_PATTERNS: ReadonlySet<string> = new Set([
  'SimpleList', 'SimpleListDetails', 'DetailsMaster', 'DetailsTransaction',
  'Dialog', 'TableOfContents', 'ListPage',
]);

/** Expanded output that matches its pattern and still fails xppc. */
const DOES_NOT_BUILD: ReadonlySet<string> = new Set(['HubPartChart']);

export interface FormPatternChoice {
  spec: FormPatternSpec;
  /** Set when a hand-tuned template writes it; otherwise the catalog expander does. */
  template?: FormPattern;
  /** The form cannot be written without a table. */
  needsTable: boolean;
  /** It is over a header table and a lines table. */
  needsLines: boolean;
}

export function chooseFormPattern(requested: string): FormPatternChoice {
  const spec = resolvePattern(requested);
  const template = spec && TEMPLATED_PATTERNS.has(spec.xmlName)
    ? FormPatternTemplates.normalizePattern(spec.xmlName)
    : undefined;
  if (!spec || DOES_NOT_BUILD.has(spec.id) || (!template && !canExpandPattern(spec))) {
    const known = FORM_PATTERN_CATALOG.patterns.map(p => p.id).filter(id => id !== 'Custom' && !DOES_NOT_BUILD.has(id));
    throw new Error(
      `Form pattern "${requested}" ${spec ? 'has no generator that builds' : 'is not known'}. Known: ${known.join(', ')}.`,
    );
  }
  return {
    spec,
    template,
    needsTable: template ? templateNeedsTable(template) : spec.requiresDataSource !== 'none',
    needsLines: spec.requiresDataSource === 'headerLines',
  };
}
