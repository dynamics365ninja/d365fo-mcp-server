/**
 * Whether an EDT extension may change a property of its base: the property must be one of the
 * base's own type, and one that an extension controls (utils/edtExtensionValidator.ts).
 *
 * Nothing after this objects. NoOfDecimals on the extension of a string EDT was stored and
 * reported as done (H-078), and a create ran none of the checks that a modify ran.
 */
import type { BridgeClient } from '../../bridge/bridgeClient.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { extractBaseEdtName, validateEdtExtensionChange, type EdtBaseInfo } from '../../utils/edtExtensionValidator.js';
import { rootElementOf } from '../write/serializerOmittedDefaults.js';
import { edtModifications } from './edtExtensionXml.js';
import { notA } from './extensionPropertyName.js';
import { checkScalarValue } from './metamodelScalars.js';
import { rootScalarName } from './rootScalarWrite.js';

interface Index { getReadDb(): unknown }

/** What the size rules ask about an EDT, read from its file and from the files of the EDTs it extends. */
async function edtFromFile(edtName: string, xml: string, symbolIndex: Index | undefined): Promise<EdtBaseInfo> {
  const text = (from: string, tag: string) => new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`).exec(from)?.[1].trim() || null;
  const info: EdtBaseInfo = {
    edtName, extends: text(xml, 'Extends'), stringSize: text(xml, 'StringSize'), databaseStringSize: text(xml, 'DatabaseStringSize'),
  };
  const seen = new Set<string>();
  for (let link: string | null = xml, name: string | null = edtName; link && name && !seen.has(name.toLowerCase());) {
    if (/^yes$/i.test(text(link, 'StringSizeIsExtensible') ?? '')) { info.sizeIsExtensible = true; break; }
    seen.add(name.toLowerCase());
    name = text(link, 'Extends');
    link = name ? await findBaseObjectXml('edt', name, symbolIndex) : null;
  }
  return info;
}

/** Why `changes` cannot be recorded in extension `name`; undefined when they can, or the base is not to be found. */
export async function edtExtensionRefusal(
  name: string, changes: readonly { name: string; value: unknown }[], symbolIndex: Index | undefined, bridge: BridgeClient | undefined,
): Promise<string | undefined> {
  if (changes.length === 0) return undefined;
  const base = extractBaseEdtName(name);
  const xml = symbolIndex ? await findBaseObjectXml('edt', base, symbolIndex) : null;
  const type = xml ? rootElementOf(xml) : null;
  const fromFile = xml && changes.some(c => /^(Database)?StringSize$/i.test(c.name)) ? await edtFromFile(base, xml, symbolIndex) : undefined;
  for (const change of changes) {
    if (type && /^AxEdt./.test(type) && !rootScalarName(type, change.name)) {
      return `❌ EDT '${base}' is of another type: ${notA(change.name, [type])} Nothing was written.`;
    }
    const checked = type && /^AxEdt./.test(type) ? checkScalarValue(type, change.name, String(change.value ?? '')) : undefined;
    if (checked && 'refusal' in checked) return `❌ ${checked.refusal} Nothing was written.`;
    const guard = await validateEdtExtensionChange(name, change.name, String(change.value), symbolIndex?.getReadDb(), bridge, fromFile);
    if (!guard.ok) return guard.message ?? 'EDT extension change rejected.';
  }
  return undefined;
}

/** The same for what a create is given. */
export const edtExtensionCreateRefusal = (
  name: string, properties: Record<string, unknown> | undefined, symbolIndex: Index | undefined, bridge: BridgeClient | undefined,
): Promise<string | undefined> => edtExtensionRefusal(name, edtModifications(properties), symbolIndex, bridge);
