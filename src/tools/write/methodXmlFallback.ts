/**
 * add-method / remove-method through the bridge, with the XML writer behind it for
 * object types the bridge has no arm for.
 *
 * MetadataWriteService.AddMethod / RemoveMethod end in a default branch that refuses
 * any objectType it does not list — data-entity was one, and the refusal surfaced as a
 * hard failure ("0/3 operations applied") while its own text said "use XML fallback".
 * Only that refusal falls back: the object was never even read, so nothing the bridge
 * could still do is being bypassed. Every other bridge outcome is returned unchanged,
 * so resolution failures keep their refresh+retry in the dispatcher.
 */

import type { BridgeClient } from '../../bridge/bridgeClient.js';
import { bridgeAddMethod, bridgeRemoveMethod } from '../../bridge/index.js';
import { xppMethodSourceForXml, methodBaseDepth } from '../../utils/xppFormat.js';
import { ensureXppDocComment } from '../../utils/xppDocGen.js';
import { readFileEol } from '../../utils/eolUtils.js';
import * as fs from 'fs/promises';
import { withFileLock, writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import { removeFormOwnerMethod, replaceFormOwnerMethod, type FormOwnerMethodOutcome } from '../../utils/formOwnerMethodXml.js';
import { addFormDataSourceFieldMethod, fieldMethodParts, fieldMethodSourceSpans } from '../../utils/formFieldMethodXml.js';
import {
  directXmlAddFormControlMethod, directXmlAddMethod, directXmlRemoveMethod, viaXmlFallback,
} from './directXmlWriters.js';

type WriteResult = { success: boolean; message: string; viaXmlFallback?: boolean } | null;

/** The bridge's own "no arm for this objectType" refusal. */
export function isBridgeUnsupportedTypeDecline(result: WriteResult): boolean {
  return !!result && !result.success && /not supported for objectType '[^']*' via bridge/i.test(result.message);
}

/**
 * "Owner.method" on a form (a data source's or a control's method): run `edit` on the file's XML and
 * write the result. Null when the file is not a form or the name is not an owner method, so the
 * caller carries on to the bridge.
 */
async function editFormOwnerMethod(
  filePath: string,
  methodName: string,
  verb: 'remove-method' | 'add-method',
  edit: (xml: string) => FormOwnerMethodOutcome,
  forExistingOnly: boolean,
): Promise<WriteResult> {
  return withFileLock(filePath, async () => {
    let content: string;
    try {
      content = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    } catch {
      return null;
    }
    const outcome = edit(content);
    switch (outcome.kind) {
      case 'not-applicable':
        return null;
      case 'not-found':
        // Adding: the method is new, the caller carries on. Removing: say what is there.
        if (forExistingOnly) return null;
        return {
          success: false,
          message:
            `❌ ${verb}: no method '${methodName}' in ${filePath} — nothing was removed.` +
            (outcome.owners.length ? ` Owners that have methods: ${outcome.owners.join(', ')}.` : ''),
        };
      case 'refused':
        return { success: false, message: `❌ ${verb} '${methodName}': ${outcome.reason} Nothing was written.` };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const after = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const still = edit(after).kind === 'removed';
    if (outcome.kind === 'removed' && still) {
      return { success: false, message: `❌ remove-method: wrote ${filePath} but '${methodName}' is still in it — do not assume the change landed.` };
    }
    return {
      success: true,
      viaXmlFallback: true,
      message: outcome.kind === 'removed'
        ? `✅ Method '${outcome.method}' removed from '${outcome.owner}' and verified on disk in ${filePath}.` +
          (outcome.holderRemoved ? ` Its holder, which carried no other override, was removed too.` : '')
        : `✅ Method '${outcome.method}' of '${outcome.owner}' replaced in place in ${filePath}.`,
    };
  });
}

const declineReason = (r: WriteResult) => `the bridge was reachable but declined: ${r!.message}`;

/** Whether the object's file has the method (names ignore case, as in X++); false when it cannot be read. */
async function hasMethod(filePath: string, methodName: string): Promise<boolean> {
  try {
    const xml = await fs.readFile(filePath, 'utf-8');
    for (const m of xml.matchAll(/<Method(?: [^>]*)?>\s*<Name>([^<]+)<\/Name>/g)) {
      if (m[1].toLowerCase() === methodName.toLowerCase()) return true;
    }
  } catch { /* unknown */ }
  return false;
}

export async function addMethodWithXmlFallback(
  bridge: BridgeClient | undefined,
  objectType: string,
  objectName: string,
  filePath: string,
  methodName: string,
  source: string,
): Promise<WriteResult> {
  // "Control.method" on a form: a NEW control override is written to the XML. The bridge
  // has no arm for it and would add a form method with a dot in its name. Null means the
  // name is a data source's, or the override exists already: both stay with the bridge.
  if (objectType === 'form' && methodName.includes('.')) {
    // A method of a data source, a data source field or a control that exists is updated in place,
    // as a form-level one is. A NEW one carries on: a control override to the XML writer below, a
    // data source or field method to the bridge (and, for a field method, to the XML when there is
    // no bridge).
    const updated = methodName.split('.').length === 2 || fieldMethodParts(methodName)
      ? await editFormOwnerMethod(
        filePath, methodName, 'add-method',
        xml => replaceFormOwnerMethod(
          xml, methodName,
          xppMethodSourceForXml(ensureXppDocComment(source), methodBaseDepth(objectType, methodName)),
        ),
        true,
      )
      : null;
    if (updated) return updated;
    const controlOverride = await directXmlAddFormControlMethod(
      filePath, objectName, methodName,
      xppMethodSourceForXml(ensureXppDocComment(source), methodBaseDepth(objectType, methodName)),
    );
    if (controlOverride) return viaXmlFallback(controlOverride);
  }
  // The bridge writes the source verbatim; in a CRLF file an LF source left its lines
  // LF-only (the next bridge write of the file re-saved them, so the method added last
  // in a call kept them). The XML path below normalises on write by itself.
  const eol = await readFileEol(filePath);
  const replaced = await hasMethod(filePath, methodName);
  const viaBridge = await bridgeAddMethod(bridge, objectType, objectName, methodName, source, eol);
  if (replaced && viaBridge?.success) {
    return { ...viaBridge, message: `${viaBridge.message}\nReplaced the existing method '${methodName}'.` };
  }
  // No bridge (not started, or no metadata on this machine): a new field method is written to the XML.
  if (viaBridge === null && objectType === 'form' && fieldMethodParts(methodName)) {
    const viaXml = await directXmlAddFormFieldMethod(
      filePath, objectName, methodName,
      xppMethodSourceForXml(ensureXppDocComment(source), methodBaseDepth(objectType, methodName)),
    );
    if (viaXml) return viaXmlFallback(viaXml);
  }
  if (!isBridgeUnsupportedTypeDecline(viaBridge)) return viaBridge;
  // Same doc comment + indentation pass bridgeAddMethod applies, so both paths write alike.
  const viaXml = await directXmlAddMethod(
    filePath, methodName,
    xppMethodSourceForXml(ensureXppDocComment(source), methodBaseDepth(objectType, methodName)),
    declineReason(viaBridge),
  );
  return viaXml ? viaXmlFallback(viaXml) : viaBridge;
}

export async function removeMethodWithXmlFallback(
  bridge: BridgeClient | undefined,
  objectType: string,
  objectName: string,
  filePath: string,
  methodName: string,
): Promise<WriteResult> {
  // "DataSource.method" / "Control.method": the bridge only reads the form class, so it never finds these.
  if (objectType === 'form' && methodName.includes('.')) {
    const owned = await editFormOwnerMethod(filePath, methodName, 'remove-method', xml => removeFormOwnerMethod(xml, methodName), false);
    if (owned) return owned;
  }
  const viaBridge = await bridgeRemoveMethod(bridge, objectType, objectName, methodName);
  if (!isBridgeUnsupportedTypeDecline(viaBridge)) return viaBridge;
  const viaXml = await directXmlRemoveMethod(filePath, methodName, declineReason(viaBridge));
  return viaXml ? viaXmlFallback(viaXml) : viaBridge;
}

/**
 * A NEW data source field method ("DS.Field.method") written to the form's XML, then read back.
 * Null when the file cannot be read or is not a form: the caller keeps the bridge's answer.
 */
async function directXmlAddFormFieldMethod(
  filePath: string,
  objectName: string,
  methodName: string,
  source: string,
): Promise<{ success: boolean; message: string } | null> {
  return withFileLock(filePath, async () => {
    let content: string;
    try {
      content = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    } catch {
      return null;
    }
    const outcome = addFormDataSourceFieldMethod(content, methodName, source.replace(/\r\n/g, '\n'));
    switch (outcome.kind) {
      case 'not-applicable':
      case 'exists':
        return null;
      case 'refused':
        return { success: false, message: `❌ add-method '${methodName}' on form ${objectName}: ${outcome.reason} Nothing was written.` };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const after = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    if (fieldMethodSourceSpans(after, methodName).length === 0) {
      return {
        success: false,
        message: `❌ add-method: wrote ${filePath} but '${methodName}' is not in it afterwards — do not assume the change landed.`,
      };
    }
    const qualified = `${outcome.ds}.${outcome.field}.${outcome.methodName}`;
    return {
      success: true,
      message:
        `✅ Method '${outcome.methodName}' added to field '${outcome.field}' of data source '${outcome.ds}' and verified on ` +
        `disk in ${filePath}. Change it later with replace-code or add-method, methodName="${qualified}".`,
    };
  });
}
