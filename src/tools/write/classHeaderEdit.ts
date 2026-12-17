/**
 * modify-property on a class: extends, implements, abstract and final.
 *
 * They stand in the class header, which is source text. The metadata bridge set them on the
 * metamodel object, whose file holds none of them, and reported a success (H-049).
 */
import { blankCommentsAndStrings } from '../../metadata/xppDeclaration.js';

export type ClassHeaderEdit = { ok: true; xml: string; changed: boolean; header: string } | { ok: false; error: string };

const PROPERTIES: Record<string, 'extends' | 'implements' | 'abstract' | 'final'> = {
  extends: 'extends', implements: 'implements', abstract: 'abstract', isabstract: 'abstract', final: 'final', isfinal: 'final',
};

/** "Properties.Extends" is what the property sheet calls it. */
const bare = (name: string): string => name.trim().toLowerCase().replace(/^properties[./]/, '');

/** The part of the class header that `name` means; undefined for a property of the class document. */
export const classHeaderProperty = (objectType: unknown, name: unknown) =>
  (objectType === 'class' || objectType === 'class-extension') && typeof name === 'string' && Object.hasOwn(PROPERTIES, bare(name)) ? PROPERTIES[bare(name)] : undefined;

const HEADER = /((?:\b(?:public|private|protected|internal|final|abstract|static|partial)\s+)*)\bclass\s+(\w+)(?:\s+extends\s+([\w.]+))?(?:\s+implements\s+([\w.]+(?:\s*,\s*[\w.]+)*))?(?=\s*\{)/i;
const NAME = /^[A-Za-z_]\w*(?:\.\w+)*$/;

export function editClassHeader(xml: string, property: 'extends' | 'implements' | 'abstract' | 'final', value: string): ClassHeaderEdit {
  const refuse = (error: string): ClassHeaderEdit => ({ ok: false, error });
  const open = /<Declaration>\s*<!\[CDATA\[/.exec(xml);
  const from = open ? open.index + open[0].length : -1;
  const to = open ? xml.indexOf(']]>', from) : -1;
  if (to < 0) return refuse('The file has no <Declaration> with source code.');
  const source = xml.slice(from, to);
  const match = HEADER.exec(blankCommentsAndStrings(source));
  if (!match) return refuse('No class header (an interface has none of these) was found in the declaration. Use operation="replace-code".');

  let modifiers = match[1].split(/\s+/).filter(Boolean);
  let base = match[3] ?? '';
  let interfaces = match[4]?.split(',').map(s => s.trim()) ?? [];
  const text = value.trim();
  if (property === 'abstract' || property === 'final') {
    const on = /^(true|yes|1)$/i.test(text);
    if (!on && !/^(false|no|0|)$/i.test(text)) return refuse(`'${value}' is not a value of ${property}. Valid values: true or false.`);
    const has = modifiers.some(m => m.toLowerCase() === property);
    if (on && !has) modifiers.push(property);
    if (!on) modifiers = modifiers.filter(m => m.toLowerCase() !== property);
  } else {
    const names = text ? text.split(',').map(s => s.trim()) : [];
    if (names.some(n => !NAME.test(n)) || (property === 'extends' && names.length > 1)) {
      return refuse(`'${value}' is not ${property === 'extends' ? 'the name of one class' : 'a list of interface names'}.`);
    }
    if (names.some(n => n.toLowerCase() === match[2].toLowerCase())) return refuse(`Class ${match[2]} cannot name itself.`);
    if (property === 'extends') base = names[0] ?? '';
    else interfaces = names;
  }
  const extension = /\[\s*ExtensionOf\s*\(|,\s*ExtensionOf\s*\(/i.test(blankCommentsAndStrings(source).slice(0, match.index));
  const is = (modifier: string): boolean => modifiers.some(m => m.toLowerCase() === modifier);
  if (extension && property === 'final' && !is('final')) return refuse('A class with [ExtensionOf] must be final.');
  if (extension && property === 'extends' && base) return refuse('A class with [ExtensionOf] cannot extend another class.');
  if ((property === 'abstract' || property === 'final') && is('abstract') && is('final')) return refuse('A class cannot be both abstract and final. Set the other one to false first.');
  const header = [...modifiers, 'class', match[2], ...(base ? ['extends', base] : []), ...(interfaces.length ? ['implements', interfaces.join(', ')] : [])].join(' ');
  const old = source.slice(match.index, match.index + match[0].length);
  // Its spacing stays when nothing else differs; a comment inside the header would be lost.
  if (old.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').toLowerCase() === header.toLowerCase()) return { ok: true, xml, changed: false, header: old };
  if (/\/\*|\/\//.test(old)) return refuse('The class header holds a comment. Use operation="replace-code".');
  const at = from + match.index;
  return { ok: true, xml: xml.slice(0, at) + header + xml.slice(at + old.length), changed: true, header };
}
