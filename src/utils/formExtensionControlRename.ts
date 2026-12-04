/**
 * rename-control on an AxFormExtension: give a control the extension itself defines a new name.
 *
 * A control's name is written in more places than its own <Name>, and a rename that only touches
 * that one leaves a file the deserializer reads without complaint and that no longer says what it
 * means:
 *
 *   - the <Name> of the control (inside <FormControl> of an envelope, or a bare <AxFormControl>);
 *   - the wrapper <Name> of its <AxFormExtensionControl> envelope, when it has one — the wrapper
 *     name this tool derives from the control name ("<Control>Extension"), or the designer's
 *     FormExtensionControl<random>, goes with it; a wrapper name somebody chose by hand stays;
 *   - every <Parent> and <PreviousSibling> in the extension that points at the control — an
 *     envelope parented to a renamed container would otherwise name a control that no longer
 *     exists, and the deserializer drops such a control silently.
 *
 * Pure and offset-preserving like the other form writers: every byte outside the edited names is
 * left as it was.
 */

import { type XmlNode, parseNodes, firstChild, textValueOf } from './xmlNodeTree.js';
import { collectExtensionControls, discardedControlRoots } from './formExtensionControlXml.js';

export type RenameControlResult =
  | { kind: 'renamed'; xml: string; detail: string; notes: string[] }
  /** The control is already called the new name — nothing to do (idempotent re-run). */
  | { kind: 'unchanged'; detail: string }
  | { kind: 'not-found'; present: string[] }
  | { kind: 'refused'; message: string }
  | { kind: 'unsupported' };

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const escapeXmlText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

interface Edit { start: number; end: number; text: string }

/** The wrapper names this tool and the designer produce for a control called `controlName`. */
function isGeneratedWrapperName(wrapper: string, controlName: string): boolean {
  const w = wrapper.toLowerCase();
  const c = controlName.toLowerCase();
  return w === c
    || new RegExp(`^${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}extension\\d*$`).test(w)
    || /^formextensioncontrol[a-z0-9]*$/.test(w);
}

export function renameFormExtensionControl(
  xml: string,
  spec: { controlName: string; newName: string },
): RenameControlResult {
  const root = parseNodes(xml);
  if (!root || root.name !== 'AxFormExtension') return { kind: 'unsupported' };

  const { controlName, newName } = spec;
  if (!IDENTIFIER.test(newName)) {
    return {
      kind: 'refused',
      message:
        `"${newName}" is not a valid control name — a name starts with a letter or underscore and ` +
        `holds letters, digits and underscores only. Nothing was written.`,
    };
  }

  const owned = collectExtensionControls(xml, root, discardedControlRoots(xml, root));
  const oldKey = controlName.toLowerCase();
  const newKey = newName.toLowerCase();

  const control = owned.live.get(oldKey);
  if (!control) {
    // Run twice, the second time finds the new name and nothing under the old one.
    if (owned.live.has(newKey)) {
      return { kind: 'unchanged', detail: `Control '${newName}' already exists and '${controlName}' does not — already renamed` };
    }
    return { kind: 'not-found', present: [...owned.live.values()].map(n => textValueOf(xml, firstChild(n, 'Name')!)) };
  }
  if (newKey !== oldKey && (owned.live.has(newKey) || owned.discarded.has(newKey))) {
    return {
      kind: 'refused',
      message: `A control named '${newName}' already exists in this extension — a form needs a name of its own per control. Nothing was written.`,
    };
  }

  const nameNode = firstChild(control, 'Name')!;
  const currentName = textValueOf(xml, nameNode);
  if (currentName === newName) {
    return { kind: 'unchanged', detail: `Control '${controlName}' is already named '${newName}'` };
  }

  const edits: Edit[] = [];
  const notes: string[] = [];
  const nameEdit = (n: XmlNode, value: string): Edit => ({ start: n.openEnd, end: n.closeStart, text: escapeXmlText(value) });
  edits.push(nameEdit(nameNode, newName));

  const rootControls = firstChild(root, 'Controls');
  const envelopes = (rootControls?.children ?? []).filter(c => c.name === 'AxFormExtensionControl');

  // The control's own envelope: its <FormControl> is the control, so the wrapper is one level up.
  const envelope = envelopes.find(e => e.children.includes(control));
  const wrapperChanged: string[] = [];
  if (envelope) {
    const wrapperNode = firstChild(envelope, 'Name');
    if (wrapperNode) {
      const wrapper = textValueOf(xml, wrapperNode);
      if (isGeneratedWrapperName(wrapper, currentName)) {
        const taken = new Set(
          envelopes.filter(e => e !== envelope).map(e => textValueOf(xml, firstChild(e, 'Name')!).toLowerCase()),
        );
        let next = `${newName}Extension`;
        for (let n = 2; taken.has(next.toLowerCase()); n++) next = `${newName}Extension${n}`;
        if (next !== wrapper) {
          edits.push(nameEdit(wrapperNode, next));
          wrapperChanged.push(`${wrapper} → ${next}`);
        }
      } else {
        notes.push(`the wrapper name "${wrapper}" looks chosen by hand, so it was kept as it is.`);
      }
    }
  }

  // References inside this extension. Names compare case-insensitively, as the AOT does.
  const refs: string[] = [];
  for (const env of envelopes) {
    for (const tag of ['Parent', 'PreviousSibling'] as const) {
      const ref = firstChild(env, tag);
      if (ref && !ref.selfClosing && textValueOf(xml, ref).toLowerCase() === oldKey) {
        edits.push(nameEdit(ref, newName));
        const owner = firstChild(env, 'FormControl');
        const ownerName = owner ? firstChild(owner, 'Name') : undefined;
        refs.push(`<${tag}> of ${ownerName ? `'${textValueOf(xml, ownerName)}'` : 'an envelope'}`);
      }
    }
  }

  if (/<AutoDeclaration>Yes<\/AutoDeclaration>/.test(xml.slice(control.start, control.end).split(/<Controls[ >]/)[0])) {
    notes.push(
      `'${currentName}' has AutoDeclaration=Yes: X++ in the form that refers to it as '${currentName}' ` +
      `must be updated to '${newName}'.`,
    );
  }

  // Occurrences the writer did not touch — X++ source, hand-written properties — are not guessed at.
  const edited = edits.map(e => [e.start, e.end] as const);
  const wordRe = new RegExp(`\\b${currentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
  let leftover = 0;
  for (const m of xml.matchAll(wordRe)) {
    const at = m.index ?? 0;
    if (edited.some(([s, e]) => at >= s && at < e)) continue;
    // A <DataField>/<DataSource> value is a table field or data source, not this control, even when the names agree.
    const line = xml.slice(xml.lastIndexOf('\n', at) + 1, xml.indexOf('\n', at) < 0 ? xml.length : xml.indexOf('\n', at));
    if (/^\s*<(DataField|DataSource)>[^<]*<\/\1>\s*$/.test(line)) continue;
    leftover++;
  }
  if (leftover > 0) {
    notes.push(
      `${leftover} other occurrence(s) of "${currentName}" remain in this file (a property value); ` +
      `they were not changed — check that they should still say "${currentName}".`,
    );
  }
  // The extension file holds no X++, so the references that break live in other objects and were not searched.
  notes.push(
    `X++ in other objects was not searched: a CoC class using formControlStr(<Form>, ${currentName}) or ` +
    `element.${currentName} must be updated to '${newName}' — find them with find_references.`,
  );

  let updated = xml;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    updated = updated.slice(0, e.start) + e.text + updated.slice(e.end);
  }

  // A rename must leave exactly one live control under the new name and none under the old one.
  const check = parseNodes(updated);
  const after = check ? collectExtensionControls(updated, check, discardedControlRoots(updated, check)) : undefined;
  if (!after || !after.live.has(newKey) || (newKey !== oldKey && after.live.has(oldKey))) {
    return {
      kind: 'refused',
      message:
        `Internal check failed: renaming '${currentName}' to '${newName}' produced a file that does not read back ` +
        `with exactly that control renamed. The file was left unchanged. Please report this with the extension XML.`,
    };
  }

  const parts = [`renamed control '${currentName}' to '${newName}'`];
  if (wrapperChanged.length) parts.push(`wrapper ${wrapperChanged.join(', ')}`);
  if (refs.length) parts.push(`updated ${refs.join('; ')}`);
  return { kind: 'renamed', xml: updated, detail: parts.join(' — '), notes };
}
