/**
 * The reply line for a table whose two title fields are the same field.
 *
 * xppbp reports such a table as BPErrorTableTitleField2NotDeclared, a text that says nothing about
 * the first one. It is a note, not a refusal: 568 of 12,079 shipped tables with both are like that.
 */
import { rootElementOf } from './serializerOmittedDefaults.js';
import { rootChild } from '../../utils/rootElementEdit.js';

/** A title field of the table itself, or the one an extension sets in its property modifications. */
function titleField(xml: string, name: string): string {
  const own = rootChild(xml, name);
  if (own) return />([^<]*)</.exec(xml.slice(own.start, own.end))?.[1].trim() ?? '';
  const list = rootChild(xml, 'PropertyModifications');
  if (!list) return '';
  return new RegExp(`<Name>${name}</Name>\\s*<Value>([^<]*)<`).exec(xml.slice(list.start, list.end))?.[1].trim() ?? '';
}

export function sameTitleFieldsNote(xml: string): string {
  if (!/^AxTable(Extension)?$/.test(rootElementOf(xml) ?? '')) return '';
  const first = titleField(xml, 'TitleField1');
  if (!first || first.toLowerCase() !== titleField(xml, 'TitleField2').toLowerCase()) return '';
  return `\n⚠️ TitleField1 and TitleField2 are both "${first}"; xppbp reports BPErrorTableTitleField2NotDeclared. Set one of them to another field.`;
}

/** Whether a modify operation sets a title field: the only time the pair is worth a word. */
export function setsTitleField(operation: unknown, propertyPath: unknown): boolean {
  return operation === 'modify-property' && /^titlefield[12]$/i.test(String(propertyPath ?? '').trim());
}
