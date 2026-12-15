/**
 * Base-object names an extension name can refer to. Moved out of modifyD365File.ts
 * so the operation modules under ops/ can use it without importing the write tool.
 */

import { resolveObjectPrefix, deriveExtensionInfix } from '../../utils/modelClassifier.js';
import { normalizeModelToken } from '../../utils/modelToken.js';

/**
 * Base-object names an extension name can refer to, best guess first.
 *
 * Dot notation (`CustTable.FmExtension`) says it outright. The element-style
 * class form (`CustTable_Extension`, `CustTableFm_Extension`) carries the model
 * infix in front of the word, so the plain strip is tried first and the
 * infix-stripped form after it - both are real spellings this repo produces.
 */
export function baseObjectNameCandidates(objectName: string, modelName?: string): string[] {
  const dot = objectName.indexOf('.');
  if (dot > 0) return [objectName.slice(0, dot)];
  if (!/extension$/i.test(objectName)) return [];

  const stripped = objectName.slice(0, -'Extension'.length).replace(/_+$/, '');
  if (!stripped) return [];
  const out = [stripped];
  const prefix = resolveObjectPrefix(modelName ?? '');
  // The model token too: model-name style (and naming.prefixSource=none, which
  // forces it) writes Base_Model_Extension, whose base is Base.
  const modelToken = modelName ? normalizeModelToken(modelName) : '';
  for (const token of [deriveExtensionInfix(prefix, modelName), prefix, modelToken]) {
    if (!token) continue;
    if (stripped.toLowerCase().endsWith(token.toLowerCase())) {
      const shorter = stripped.slice(0, -token.length).replace(/_+$/, '');
      if (shorter && !out.includes(shorter)) out.push(shorter);
    }
  }
  return out;
}
