/**
 * XML013 — an index over a field that is not stored.
 *
 * A table field with SaveContents = No has no database column. From 10.0.50 the compiler
 * rejects an index that contains one (IndexCannotContainVirtualField); before that, the
 * index failed or lost the field at database synchronization. A disabled index is rejected
 * too (xppc 7.0.8358.21), although one of the 18,858 shipped tables still has one.
 * https://learn.microsoft.com/dynamics365/fin-ops-core/fin-ops/get-started/whats-new-platform-updates-10-0-50
 */
import { firstChild, parseNodes, textValueOf, type XmlNode } from '../../utils/xmlNodeTree.js';
import { lineNumber } from '../../utils/lineNumber.js';
import type { ValidationViolation } from './validateXpp.js';

export function checkIndexOnUnsavedField(code: string): ValidationViolation[] {
  if (!code.includes('<SaveContents>No')) return [];
  const root = parseNodes(code);
  if (!root || root.name !== 'AxTable') return [];
  const children = (n: XmlNode | undefined, name: string) => n?.children.filter(c => c.name === name) ?? [];
  const value = (n: XmlNode, name: string) => {
    const child = firstChild(n, name);
    return child ? textValueOf(code, child) : '';
  };

  const unsaved = new Set(children(firstChild(root, 'Fields'), 'AxTableField')
    .filter(f => value(f, 'SaveContents') === 'No')
    .map(f => value(f, 'Name').toLowerCase()));
  const violations: ValidationViolation[] = [];
  for (const index of children(firstChild(root, 'Indexes'), 'AxTableIndex')) {
    for (const field of children(firstChild(index, 'Fields'), 'AxTableIndexField')) {
      const name = value(field, 'DataField');
      if (!unsaved.has(name.toLowerCase())) continue;
      violations.push({
        rule: 'XML013',
        severity: 'error',
        line: lineNumber(code, field.start),
        excerpt: `index "${value(index, 'Name')}": field ${name} has SaveContents = No`,
        fix: `${name} has no database column, so it cannot be part of an index (the compiler rejects it ` +
          'from 10.0.50 on, also when the index is disabled: IndexCannotContainVirtualField). Remove it from the index, or set ' +
          'SaveContents to Yes.',
      });
    }
  }
  return violations;
}
