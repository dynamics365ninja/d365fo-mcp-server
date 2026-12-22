/**
 * Methods that belong to a data source or a control of a FORM ("LineDs.init", "OkButton.clicked"):
 * remove one, or replace the source of one that exists.
 *
 * They live beside the form's own methods, in a holder per owner:
 *
 *   <SourceCode>
 *     <DataSources xmlns="">
 *       <DataSource><Name>LineDs</Name><Methods><Method>…</Method></Methods></DataSource>
 *     </DataSources>
 *     <DataControls xmlns="">
 *       <Control><Name>OkButton</Name><Type>CommandButton</Type><Methods>…</Methods></Control>
 *     </DataControls>
 *   </SourceCode>
 *
 * A data source FIELD's methods ("LineDs.ItemId.modified") sit one level further down, in the data
 * source holder's <Fields><Field> (see formFieldMethodXml.ts); they are removed and replaced here too.
 *
 * The bridge's RemoveMethod looks only at the form class, so "LineDs.init" was never found, and its
 * AddMethod on an owner method that already exists answers "already exists" instead of updating it
 * the way it does for a form-level method. Both are done on the XML here.
 *
 * Pure and offset-preserving, like the other form writers. LF line endings.
 */

import { type XmlNode, parseNodes, firstChild, textValueOf, lineIndentOf } from './xmlNodeTree.js';
import { renderSourceMethod } from './formControlMethodXml.js';
import { fieldMethodParts, locateFieldMethod } from './formFieldMethodXml.js';

export type FormOwnerMethodOutcome =
  /** Not an AxForm, or a name that is not "Owner.method": the caller carries on elsewhere. */
  | { kind: 'not-applicable' }
  /** Owner or method is not in the file. `owners` lists the owners that do have methods. */
  | { kind: 'not-found'; owners: string[] }
  | { kind: 'refused'; reason: string }
  | { kind: 'removed'; xml: string; owner: string; method: string; holderRemoved: boolean }
  | { kind: 'replaced'; xml: string; owner: string; method: string };

interface Located {
  holder: XmlNode;
  isControl: boolean;
  /** A data source field's method: `holder` is the <Field>, `collection` its <Fields>. */
  isField?: boolean;
  methods: XmlNode;
  method: XmlNode;
  owner: string;
  methodName: string;
  /** The collection the holder sits in (<DataSources> or <DataControls>). */
  collection: XmlNode;
}

const nameOf = (xml: string, node: XmlNode): string => {
  const n = firstChild(node, 'Name');
  return n ? textValueOf(xml, n) : '';
};

/** Every owner holder of the form's <SourceCode>, with the name of its collection. */
function holders(root: XmlNode): Array<{ holder: XmlNode; isControl: boolean; collection: XmlNode }> {
  const sourceCode = firstChild(root, 'SourceCode');
  const out: Array<{ holder: XmlNode; isControl: boolean; collection: XmlNode }> = [];
  if (!sourceCode || sourceCode.selfClosing) return out;
  const ds = firstChild(sourceCode, 'DataSources');
  for (const h of ds?.children ?? []) out.push({ holder: h, isControl: false, collection: ds! });
  const dc = firstChild(sourceCode, 'DataControls');
  for (const h of dc?.children ?? []) if (h.name === 'Control') out.push({ holder: h, isControl: true, collection: dc! });
  return out;
}

function locate(xml: string, qualifiedName: string): Located | FormOwnerMethodOutcome {
  const root = parseNodes(xml);
  if (!root || root.name !== 'AxForm') return { kind: 'not-applicable' };
  const parts = qualifiedName.split('.').map(p => p.trim());
  if (parts.length < 2 || parts.some(p => !p)) return { kind: 'not-applicable' };
  if (parts.length > 2) {
    if (!fieldMethodParts(qualifiedName)) {
      return { kind: 'refused', reason: `"${qualifiedName}" is not "DataSource.method", "DataSource.Field.method" or "Control.method".` };
    }
    const field = locateFieldMethod(xml, root, qualifiedName);
    if (!field) {
      const owners = [...new Set(holders(root).filter(h => !h.isControl).flatMap(h => {
        const fields = firstChild(h.holder, 'Fields');
        return (fields?.children ?? [])
          .filter(c => c.name === 'Field' && firstChild(c, 'Methods') && !firstChild(c, 'Methods')!.selfClosing)
          .map(c => `${nameOf(xml, h.holder)}.${textValueOf(xml, firstChild(c, 'DataField') ?? c)}`);
      }))];
      return { kind: 'not-found', owners };
    }
    return {
      holder: field.fieldHolder, isControl: false, isField: true, methods: field.methods, method: field.method,
      owner: `${field.ds}.${field.field}`, methodName: field.methodName, collection: field.fields,
    };
  }
  const [owner, methodName] = parts;
  const all = holders(root);
  const withMethods = (h: XmlNode): XmlNode | undefined => {
    const m = firstChild(h, 'Methods');
    return m && !m.selfClosing ? m : undefined;
  };
  for (const { holder, isControl, collection } of all) {
    if (nameOf(xml, holder).toLowerCase() !== owner.toLowerCase()) continue;
    const methods = withMethods(holder);
    const method = methods?.children.find(c => c.name === 'Method' && nameOf(xml, c).toLowerCase() === methodName.toLowerCase());
    if (methods && method) {
      return { holder, isControl, methods, method, owner: nameOf(xml, holder), methodName: nameOf(xml, method), collection };
    }
  }
  const owners = [...new Set(all.filter(h => withMethods(h.holder)).map(h => nameOf(xml, h.holder)))];
  return { kind: 'not-found', owners };
}

const isLocated = (v: Located | FormOwnerMethodOutcome): v is Located => !('kind' in v);

/** The text from the end of the previous element to `node.start`, so a removal takes its own line. */
function lineStartBefore(xml: string, offset: number): number {
  let at = offset;
  while (at > 0 && /[ \t]/.test(xml[at - 1])) at--;
  if (at > 0 && xml[at - 1] === '\n') at--;
  return at;
}

/**
 * Remove `Owner.method`. The last method of a data source leaves `<Methods />` in its holder; the last
 * override of a control removes the control's whole holder (it exists only to carry overrides), and an
 * emptied <DataControls> collapses to a self-closing element. The last method of a data source field
 * removes its <Field> holder the same way, and an emptied <Fields> collapses to <Fields />.
 */
export function removeFormOwnerMethod(xml: string, qualifiedName: string): FormOwnerMethodOutcome {
  const found = locate(xml, qualifiedName);
  if (!isLocated(found)) return found;
  const { holder, isControl, isField, methods, method, collection, owner, methodName } = found;

  const others = methods.children.filter(c => c !== method && c.name === 'Method');
  let from: number;
  let to: number;
  let insert = '';
  let holderRemoved = false;
  if (others.length > 0) {
    from = lineStartBefore(xml, method.start);
    to = method.end;
  } else if (isControl || isField) {
    holderRemoved = true;
    const remaining = collection.children.filter(c => c !== holder);
    if (remaining.length === 0) {
      from = collection.start;
      to = collection.end;
      const open = xml.slice(collection.start, collection.openEnd).replace(/\s*>$/, ' />');
      insert = open;
    } else {
      from = lineStartBefore(xml, holder.start);
      to = holder.end;
    }
  } else {
    from = methods.start;
    to = methods.end;
    insert = '<Methods />';
  }
  return {
    kind: 'removed',
    xml: xml.slice(0, from) + insert + xml.slice(to),
    owner,
    method: methodName,
    holderRemoved,
  };
}

/** Replace the source of `Owner.method` that exists, keeping its position in the holder. */
export function replaceFormOwnerMethod(xml: string, qualifiedName: string, source: string): FormOwnerMethodOutcome {
  if (source.includes(']]>')) {
    return { kind: 'refused', reason: `method source contains ']]>', which cannot be stored inside a CDATA section.` };
  }
  const found = locate(xml, qualifiedName);
  if (!isLocated(found)) return found;
  const { method, owner, methodName } = found;
  const indent = lineIndentOf(xml, method.start);
  const unit = indent.includes('\t') ? '\t' : '    ';
  const element = renderSourceMethod(methodName, source, indent, unit).trimStart();
  return {
    kind: 'replaced',
    xml: xml.slice(0, method.start) + element + xml.slice(method.end),
    owner,
    method: methodName,
  };
}
