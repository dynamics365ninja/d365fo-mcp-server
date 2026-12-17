/**
 * The reply line for a table whose two title fields are the same field.
 *
 * xppbp reports such a table as BPErrorTableTitleField2NotDeclared, a text that says nothing about
 * the first one. It is a note, not a refusal: 568 of 12,079 shipped tables with both are like that.
 */
import { rootElementOf } from './serializerOmittedDefaults.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { rootChild } from '../../utils/rootElementEdit.js';

/** A title field of the table itself, or the one an extension sets in its property modifications. */
function titleField(xml: string, name: string): string {
  const own = rootChild(xml, name);
  if (own) return />([^<]*)</.exec(xml.slice(own.start, own.end))?.[1].trim() ?? '';
  const list = rootChild(xml, 'PropertyModifications');
  if (!list) return '';
  return new RegExp(`<Name>${name}</Name>\\s*<Value>([^<]*)<`).exec(xml.slice(list.start, list.end))?.[1].trim() ?? '';
}

/** `base`: the table an extension extends; what the extension does not set comes from there. */
export function sameTitleFieldsNote(xml: string, base?: string | null): string {
  if (!/^AxTable(Extension)?$/.test(rootElementOf(xml) ?? '')) return '';
  const field = (name: string): string => titleField(xml, name) || (base ? titleField(base, name) : '');
  const first = field('TitleField1');
  if (!first || first.toLowerCase() !== field('TitleField2').toLowerCase()) return '';
  return `\n⚠️ TitleField1 and TitleField2 are both "${first}"; xppbp reports BPErrorTableTitleField2NotDeclared. Set one of them to another field.`;
}

/** The note for a file as it stands, the base table of an extension included. */
export async function titleFieldNoteFor(xml: string, symbolIndex: unknown): Promise<string> {
  if (rootElementOf(xml) !== 'AxTableExtension') return sameTitleFieldsNote(xml);
  const base = /<Name>([^<.]+)\./.exec(xml)?.[1];
  return sameTitleFieldsNote(xml, base && symbolIndex ? await findBaseObjectXml('table', base, symbolIndex) : null);
}

/** Whether a modify operation sets a title field: the only time the pair is worth a word. */
export function setsTitleField(operation: unknown, propertyPath: unknown): boolean {
  return operation === 'modify-property' && /^titlefield[12]$/i.test(String(propertyPath ?? '').trim());
}

/** An alternate key alone does not make a replacement key, and xppbp asks for one when the primary index is the RecId. */
export function replacementKeyNote(operation: unknown, args: Record<string, unknown>, xml: string): string {
  if ((operation !== 'add-index' && operation !== 'modify-index') || args.indexAlternateKey !== true || rootElementOf(xml) !== 'AxTable') return '';
  const text = (name: string): string => {
    const own = rootChild(xml, name);
    return own ? />([^<]*)</.exec(xml.slice(own.start, own.end))?.[1].trim() ?? '' : '';
  };
  if (text('ReplacementKey') || (text('PrimaryIndex') && text('PrimaryIndex').toLowerCase() !== 'surrogatekey')) return '';
  return `\nℹ️ The table has no ReplacementKey; xppbp reports BPTableWithRecIdIndexMissingReplacementKey. ` +
    `modify-property propertyPath="ReplacementKey" propertyValue="${String(args.indexName)}" sets it.`;
}
