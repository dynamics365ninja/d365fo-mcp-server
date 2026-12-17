/**
 * Record a change of the base object's property in an extension document.
 *
 * The metadata bridge does this for table, form, enum and EDT extensions only. For the others
 * (data entity, menu items) the write was refused, so a label could not be changed at all (H-022).
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { createXmlTokenScanner } from '../../utils/xmlScan.js';
import { placeRootElement, rootChild } from '../../utils/rootElementEdit.js';

/** What the platform writes after <PropertyModifications> in the extensions that have something there. */
const AFTER = ['RelationExtensions', 'RelationModifications', 'Relations', 'ValueModifications', 'Ranges', 'RangeModifications', 'RootDataSources'];
const ORDER = ['PropertyModifications', ...AFTER];

/** Each <AxPropertyModification> of the list: where it stands and the property it names. */
function entries(list: string): { start: number; end: number; name: string }[] {
  const out: { start: number; end: number; name: string }[] = [];
  const scanner = createXmlTokenScanner();
  let start = -1;
  let token: RegExpExecArray | null;
  while ((token = scanner.exec(list)) !== null) {
    if ((token[1] ?? token[2]) !== 'AxPropertyModification' && !token[0].startsWith('</AxPropertyModification')) continue;
    if (!token[1]) start = token.index;
    else {
      const end = token.index + token[0].length;
      out.push({ start, end, name: /<Name>\s*([^<]*?)\s*<\/Name>/.exec(list.slice(start, end))?.[1] ?? '' });
    }
  }
  return out;
}

/** The document with `name` recorded as `value`; an empty value takes the record out. Null when it is not an extension. */
export function upsertPropertyModification(xml: string, name: string, value: string): { xml: string; changed: boolean } | null {
  const eol = xml.includes('\r\n') ? '\r\n' : '\n';
  const at = rootChild(xml, 'PropertyModifications');
  const list = at ? xml.slice(at.start, at.end) : '';
  const all = entries(list);
  const mine = all.find(e => e.name.toLowerCase() === name.toLowerCase());
  if (value.trim() === '' && !mine) return { xml, changed: false };

  // Menu item and menu extensions have a default namespace, which the reader wants off again on each record.
  const root = /<Ax\w+Extension\b[^>]*>/.exec(xml)?.[0] ?? '';
  const record = [`<AxPropertyModification${/\sxmlns="[^"]/.test(root) ? ' xmlns=""' : ''}>`, `\t<Name>${escapeXml(name)}</Name>`, `\t<Value>${escapeXml(value)}</Value>`, '</AxPropertyModification>']
    .map(l => `\t\t${l}`).join(eol);
  const kept = all.filter(e => e !== mine || value.trim() !== '')
    .map(e => (e === mine ? record : `\t\t${list.slice(e.start, e.end)}`));
  if (!mine) kept.push(record);
  const body = kept.length === 0 ? '<PropertyModifications />' : ['<PropertyModifications>', ...kept, '\t</PropertyModifications>'].join(eol);
  const placed = placeRootElement(xml, ORDER, 'PropertyModifications', body);
  return placed === null ? null : { xml: placed, changed: placed !== xml };
}
