/**
 * Every place an AOT object uses a label: in a property, in X++ code or in a report expression.
 *
 * The cross-reference database misses some of them for good: a label in `literalStr()` or in
 * an attribute, a report expression, and properties such as a relation's
 * EntityRelationshipRole. The index therefore keeps all uses (table label_uses), and
 * find_references adds the ones the database does not have.
 */

import { createXmlTokenScanner } from '../utils/xmlScan.js';
import { scanXpp } from '../utils/xppLexer.js';
import { reportLabelExpressions } from './reportReferences.js';

/**
 * property: a metadata property. literal: `literalStr("@…")`. attribute: `[Attr("@…")]`.
 * code: any other string in X++. report: an expression in a report design.
 */
export type LabelUseKind = 'property' | 'literal' | 'attribute' | 'code' | 'report';

export interface LabelUse {
  label: string;
  kind: LabelUseKind;
  /** The field, control, relation or method that holds it; '' for the object itself. */
  member: string;
  /** The property, or the design element of a report expression; '' in code. */
  property: string;
  uses: number;
}

/** "@SYS5209" or "@ContosoExt:Order", and nothing else. */
const LABEL = /^@(?:\w+:[\w.-]+|[A-Za-z]+\d+)$/;

/** The elements that hold a property as a name and a value. */
const NAMED_PROPERTY = /^Ax(?:PropertyModification|FormControlExtensionProperty)$/;

export function labelUses(xml: string): LabelUse[] {
  const found = new Map<string, LabelUse>();
  const add = (use: Omit<LabelUse, 'uses'>, uses = 1): void => {
    const key = `${use.kind}|${use.member}|${use.property}|${use.label.toLowerCase()}`;
    const known = found.get(key);
    if (known) known.uses += uses;
    else found.set(key, { ...use, uses });
  };
  if (!xml.includes('@')) return [];

  /** The open elements, each with its <Name> once that was read. */
  const open: Array<{ tag: string; contentAt: number; name: string; leaf: boolean }> = [];
  /** Names from the outside in, without the object's own (the root's). */
  const members = (): string[] =>
    open
      .slice(1)
      .map(e => e.name)
      .filter(Boolean);
  const tokens = createXmlTokenScanner();
  for (let token = tokens.exec(xml); token; token = tokens.exec(xml)) {
    const [text, closing, starting, , selfClosing] = token;
    if (starting) {
      const parent = open.at(-1);
      if (parent) parent.leaf = false;
      if (!selfClosing) open.push({ tag: starting, contentAt: token.index + text.length, name: '', leaf: true });
    } else if (closing) {
      const element = open.pop();
      if (!element?.leaf) continue;
      const value = xml.slice(element.contentAt, token.index).trim();
      if (closing === 'Name' && open.length > 0) open.at(-1)!.name = value;
      else if (LABEL.test(value)) {
        const names = members();
        // <Name>Label</Name><Value>@SYS1</Value>: the name is the property, not the member.
        const property = (closing === 'Value' && NAMED_PROPERTY.test(open.at(-1)?.tag ?? '') && names.pop()) || closing;
        add({ label: value, kind: 'property', member: names.at(-1) ?? '', property });
      }
    } else if (text.startsWith('<![CDATA[') && text.includes('@')) {
      const member = members().join('.');
      for (const { label, kind } of labelsInCode(text.slice(9))) add({ label, kind, member, property: '' });
    }
  }
  for (const { target, place, uses } of reportLabelExpressions(xml))
    add({ label: target, kind: 'report', member: '', property: place }, uses);
  return [...found.values()];
}

/** The strings of X++ source that are a label id. */
export function labelsInCode(source: string): Array<{ label: string; kind: LabelUseKind }> {
  const { masked, spans } = scanXpp(source);
  const labels = spans
    .filter(s => s.kind === 'string')
    .map(s => ({ start: s.start, label: source.slice(s.start + (s.verbatim ? 2 : 1), s.end - 1) }))
    .filter(s => LABEL.test(s.label));
  if (labels.length === 0) return [];
  // The masked text keeps the comment marks; without them only code is left before a string.
  let code = masked;
  for (const s of spans)
    if (s.kind !== 'string') code = code.slice(0, s.start) + ' '.repeat(s.end - s.start) + code.slice(s.end);
  return labels.map(({ start, label }) => ({
    label,
    kind: inAttribute(code, start)
      ? 'attribute'
      : /\bliteralStr\s*\(\s*$/i.test(code.slice(Math.max(0, start - 60), start))
        ? 'literal'
        : 'code',
  }));
}

/** Inside `[...]` where a declaration can start (also after a macro line): `a["@SYS1"]` is no attribute. */
function inAttribute(code: string, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = code[i];
    if (c === ']') depth++;
    else if (c === '[' && depth-- === 0)
      return /(?:^|[;{}\]]|(?:^|\n)[ \t]*#[^\n]*\n)\s*$/.test(code.slice(Math.max(0, i - 200), i));
    else if (depth === 0 && (c === ';' || c === '{' || c === '}')) return false;
  }
  return false;
}
