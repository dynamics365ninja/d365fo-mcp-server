/**
 * What to do with a modify that names an extension nobody has created yet. Moved out of
 * modifyD365File.ts, which is at its line ceiling (tests/utils/layering.test.ts).
 */

import { canBridgeModify } from '../../bridge/bridgeAdapter.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { getConfigManager } from '../../utils/configManager.js';
import { enforceGrounding } from '../../utils/provenanceStore.js';
import { D365FO_FILE_OP_SPECS } from '../specs/d365foFileOpSpecs.js';
import { baseObjectNameCandidates } from './baseObjectNames.js';

/** The call to send when the server may not create the extension on its own. */
export function renderCreateWithOperations(
  objectType: string,
  objectName: string,
  operation: string,
  args: Record<string, unknown>,
): string {
  const spec = D365FO_FILE_OP_SPECS[operation];
  const params = [...(spec?.required ?? []), ...(spec?.optional ?? [])]
    .filter(name => args[name] !== undefined)
    .map(name => `${name}: ${JSON.stringify(args[name])}`);
  return (
    `d365fo_file(action="create", objectType="${objectType}", objectName="${objectName}", ` +
    `operations:[{operation: "${operation}"${params.length ? ', ' + params.join(', ') : ''}}])`
  );
}

/**
 * Whether an operation can be the FIRST edit of an extension: it adds a member, or overrides
 * something of the base object. Every other one edits or removes a member the extension already
 * declares, so on an extension that does not exist it can only fail, after leaving an empty
 * object in the model and the project. Stated as what MAY create, so that a new operation does
 * not create by default.
 */
export function startsAnExtension(operation: string): boolean {
  return operation.startsWith('add-') || operation === 'modify-property' || operation === 'replace-all-fields';
}

/** Control restructuring: the parent of a base control belongs to the base form. */
const FORM_ONLY = new Set(['move-control', 'wrap-controls']);

/** The operation that changes a member of the BASE object from an extension, where there is one. */
const BASE_MEMBER_ROUTE: Record<string, string> = {
  'table-extension': 'a base-table field\'s label or mandatory: operation="add-field-modification"',
  'form-extension': 'a property of a base-form control: operation="modify-property" with controlName',
  'class-extension': 'a base method: operation="add-method" with a Chain of Command wrapper',
};

function nothingToEditRefusal(objectType: string, objectName: string, operation: string, modelName?: string): string {
  const route = BASE_MEMBER_ROUTE[objectType];
  return (
    `❌ ${operation} NOT applied: ${objectType} "${objectName}" was not found${modelName ? ` in model ${modelName}` : ''}. ` +
    `${operation} only works on what an extension itself declares, so no extension was created.\n` +
    `- The extension has another name or model: pass that objectName, modelName or filePath.\n` +
    `- The member belongs to the BASE object: an extension cannot remove, rename or restructure it.` +
    (route ? ` It can change ${route}.` : '')
  );
}

/** Finds an object's file by exact name: modifyD365File.ts passes its own lookup in. */
type ResolveObjectFile = (
  symbolIndex: any, objectType: string, objectName: string, modelName?: string, packagePath?: string,
) => Promise<string | null>;

interface MissingExtensionVerdict {
  /** The extension to create before the edit can run. */
  createFirst?: { objectType: string; objectName: string };
  /** Complete reply to return instead: it must not be created on our behalf. */
  refusal?: string;
}

/**
 * Decide whether a modify that found no file is really a missing extension.
 *
 * Only ever for an "-extension" objectType whose BASE object exists: without a
 * base there is nothing to extend, and the "not found" answer with its lookup
 * options is then the right one. Never for a plain object - a modify naming a
 * table that does not exist is a mistake, not a missing scaffold.
 *
 * Grounding is re-checked against the CREATE that would follow. It is the same
 * token and the same object the modify was already gated on, so in practice it
 * passes; the explicit check is what guarantees that turning GROUNDING_ENFORCE
 * on cannot be side-stepped by asking for a modify instead of a create. When it
 * refuses, the reply is the exact create call to send by hand.
 */
export async function missingExtensionVerdict(
  args: Record<string, unknown>,
  objectType: string,
  objectName: string,
  operation: string,
  symbolIndex: any,
  resolveFile: ResolveObjectFile,
): Promise<MissingExtensionVerdict> {
  const modelName = (args.modelName as string | undefined) || getConfigManager().getModelName() || undefined;
  const baseType = objectType.slice(0, -'-extension'.length);
  const packagePath = args.packagePath as string | undefined;

  let baseFound: string | null = null;
  for (const candidate of baseObjectNameCandidates(objectName, modelName)) {
    baseFound = await resolveFile(symbolIndex, baseType, candidate, undefined, packagePath);
    // The name lookup reads security types in the configured model only, and the
    // base of a role extension is usually Microsoft's: ask the index as well.
    if (!baseFound && baseType.startsWith('security-')) baseFound = await findBaseObjectXml(baseType, candidate, symbolIndex);
    if (baseFound) break;
  }
  // Nothing to extend — fall through to the ordinary "file not found" answer,
  // whose lookup options are exactly what a mistyped base name needs.
  if (!baseFound) return {};

  if (FORM_ONLY.has(operation) || !canBridgeModify(objectType, operation)) {
    return {
      refusal:
        `❌ ${operation} does not work on objectType="${objectType}"` +
        `${FORM_ONLY.has(operation) ? ', only on objectType="form" (a form of your own model)' : ''}. ` +
        `"${objectName}" was not found and was NOT created.`,
    };
  }
  if (!startsAnExtension(operation)) {
    return { refusal: nothingToEditRefusal(objectType, objectName, operation, modelName) };
  }

  const groundingRefusal = enforceGrounding(
    args.groundingToken as string | undefined,
    `d365fo_file(action="create", objectType="${objectType}", objectName="${objectName}")`,
    objectName,
  );
  if (groundingRefusal) {
    return {
      refusal:
        `❌ ${objectType} "${objectName}" does not exist yet, and GROUNDING_ENFORCE=true means it ` +
        `cannot be created on your behalf without a groundingToken for it.\n\n` +
        `Create it and apply the same edit in ONE call:\n  ` +
        renderCreateWithOperations(objectType, objectName, operation, args) +
        `\n\n(prepare(mode="change", objectName="${objectName}") returns the groundingToken.)`,
    };
  }

  return { createFirst: { objectType, objectName } };
}
