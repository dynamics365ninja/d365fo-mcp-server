/**
 * Point an operation at the extension member that actually exists.
 *
 * Adding a member to an extension renames it (`QualityTier` becomes `CtsoSK_QualityTier`, because a
 * member added to someone else's object has to carry the model's prefix) and the reply says so. An
 * operation that names the SAME member afterwards, often in the same batch, used to keep the caller's
 * spelling: a field group or an index then pointed at nothing (the bridge validates neither), and
 * modify-index / remove-index answered "not found".
 *
 * Blind prefixing is the wrong repair: a group, an index or a relation may perfectly well name a BASE
 * field. So only the case with one reading is corrected: the extension has no such member, it has the
 * prefixed one, and the base object has none of the given name either.
 *
 * Advisory, like every other auto-correction: an unreadable extension file or
 * prefix rule means "no correction", not a failed modify. A base object that cannot be read does not
 * stop it: the extension has the prefixed member, and the reply names the correction.
 */

import * as fs from 'fs/promises';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { resolveRegularObjectPrefixToken } from '../../utils/modelClassifier.js';

interface MemberRef { element: string; what: string; holder: Record<string, any>; key: string }

const single = (element: string, what: string, key: string) =>
  (args: Record<string, any>): MemberRef[] => [{ element, what, holder: args, key }];
const listed = (list: string, keys: string[]) => (args: Record<string, any>): MemberRef[] =>
  (Array.isArray(args[list]) ? args[list] : []).flatMap((entry: any, i: number) => (typeof entry === 'string'
    ? [{ element: 'AxTableField', what: 'field', holder: args[list], key: String(i) }]
    : keys.filter(k => entry?.[k] !== undefined).map(k => ({ element: 'AxTableField', what: 'field', holder: entry, key: k }))));

const field = single('AxTableField', 'field', 'fieldName');
const TABLE_REFS: Record<string, (args: Record<string, any>) => MemberRef[]> = {
  'add-field-to-field-group': args => [...field(args), ...single('AxTableFieldGroup', 'field group', 'fieldGroupName')(args)],
  'remove-field-from-field-group': args => [...field(args), ...single('AxTableFieldGroup', 'field group', 'fieldGroupName')(args)],
  'remove-field-group': single('AxTableFieldGroup', 'field group', 'fieldGroupName'),
  'modify-field': field,
  'remove-field': field,
  'add-index': listed('indexFields', ['fieldName']),
  'add-full-text-index': listed('indexFields', ['fieldName']),
  'modify-index': single('AxTableIndex', 'index', 'indexName'),
  'remove-index': single('AxTableIndex', 'index', 'indexName'),
  'remove-full-text-index': single('AxTableFullTextIndex', 'full-text index', 'indexName'),
  'add-relation': listed('relationConstraints', ['fieldName', 'field']),
};
const enumValue = single('AxEnumValue', 'value', 'enumValueName');
const ENUM_REFS: Record<string, (args: Record<string, any>) => MemberRef[]> = {
  'modify-enum-value': enumValue,
  'remove-enum-value': enumValue,
};

/** The names of the members of one kind. `<Name>` is the first child of every one of them. */
function memberNames(xml: string, element: string): string[] {
  return [...xml.matchAll(new RegExp(`<${element}(?:\\s[^>]*)?>\\s*<Name>([^<]+)</Name>`, 'g'))].map(m => m[1].trim());
}

/** Corrects the names in `args` in place; returns what was corrected, or ''. */
export async function retargetExtensionMembers(
  args: Record<string, any>,
  objectType: string,
  operation: string,
  modelName: string,
  actualFilePath: string,
  symbolIndex: any,
): Promise<string> {
  const refsOf = objectType === 'table-extension' ? TABLE_REFS[operation] : objectType === 'enum-extension' ? ENUM_REFS[operation] : undefined;
  if (!refsOf) return '';
  try {
    const token = resolveRegularObjectPrefixToken(modelName);
    if (!token) return '';
    const bare = token.replace(/_+$/, '').toLowerCase();
    const extensionXml = await fs.readFile(actualFilePath, 'utf-8');
    const baseName = String(args.objectName ?? '').split('.')[0];
    let baseXml: string | null | undefined;
    const notes: string[] = [];

    for (const { element, what, holder, key } of refsOf(args)) {
      const given = holder[key];
      if (typeof given !== 'string' || given.trim() === '' || given.toLowerCase().startsWith(bare)) continue;
      const lower = given.trim().toLowerCase();
      const names = memberNames(extensionXml, element);
      if (names.some(n => n.toLowerCase() === lower)) continue;
      const match = names.find(n => n.toLowerCase() === `${token}${lower}`.toLowerCase());
      if (!match) continue;
      // A member of the base by the given name makes both readings valid: the caller's spelling stands.
      if (baseName) baseXml ??= await findBaseObjectXml(objectType === 'enum-extension' ? 'enum' : 'table', baseName, symbolIndex);
      if (baseXml && memberNames(baseXml, element).some(n => n.toLowerCase() === lower)) continue;
      holder[key] = match;
      notes.push(`'${given}' is not a ${what} of this extension, but '${match}' is — ${operation} now names it.`);
    }
    return notes.length
      ? `${notes.join(' ')} Members added to an extension carry the model's prefix \`${token}\`; use that name when referring to them.`
      : '';
  } catch {
    return '';
  }
}
