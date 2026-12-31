/**
 * Table relation and delete-action operations of d365fo_file modify: add-relation,
 * remove-relation, add-delete-action and remove-delete-action.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import * as fs from 'fs/promises';
import { bridgeAddRelation, bridgeRemoveRelation } from '../../../../bridge/index.js';
import { checkDeleteActionRelation } from '../../deleteActionRelation.js';
import { directXmlAddTableRelation, directXmlDeleteAction, directXmlEditExistingRelation, directXmlEnsureRelationProperties, directXmlSetRelationOnDelete, viaXmlFallback } from '../../directXmlWriters.js';
import { hasTagsToWrite } from '../../tagsApply.js';
import { entityAddRelation, entityRemoveRelation } from '../../dataEntityOps.js';
import { ignoreEdtRelationOnConstrainedFields } from '../../relationEdtIgnore.js';
import { readRelationOnDelete } from '../../../xml/tableBpDefaults.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { TABLE_OP_SPECS } from './specs.js';

/** The members of the metamodel enums (SDK reflection); a relation of a table knows no ForeignKey type. */
const RELATION_VALUES = {
  relationCardinality: ['ZeroOne', 'ExactlyOne', 'ZeroMore', 'OneMore', 'NotSpecified'],
  relatedTableCardinality: ['ZeroOne', 'ExactlyOne', 'NotSpecified'],
  relationshipType: ['Association', 'Composition', 'Aggregation', 'Link', 'Specialization', 'NotSpecified'],
} as const;
const RELATION_ELEMENTS = {
  relationCardinality: 'Cardinality', relatedTableCardinality: 'RelatedTableCardinality', relationshipType: 'RelationshipType',
} as const;
type RelationParam = keyof typeof RELATION_VALUES;
const RELATION_PARAMS = Object.keys(RELATION_VALUES) as RelationParam[];

/**
 * Spell the enum parameters the way the metamodel does, or say what is wrong with them. The bridge
 * checks them itself; the on-disk writer for a table it does not know yet writes them as given.
 */
function normalizeRelationValues(args: Record<string, unknown>): string | undefined {
  const problems: string[] = [];
  for (const p of RELATION_PARAMS) {
    if (args[p] === undefined || args[p] === '') continue;
    const value = RELATION_VALUES[p].find(v => v.toLowerCase() === String(args[p]).trim().toLowerCase());
    if (value) args[p] = value;
    else problems.push(`${p} must be one of ${RELATION_VALUES[p].join(', ')}, got "${args[p]}"`);
  }
  return problems.length ? `❌ ${problems.join('; ')}. Nothing was written.` : undefined;
}

/** The enum parameters an in-place edit was sent that differ from what the relation has. */
async function unappliedRelationValues(filePath: string, relationName: string, args: Record<string, unknown>): Promise<RelationParam[]> {
  const xml = await fs.readFile(filePath, 'utf-8');
  const want = relationName.trim().toLowerCase();
  const block = [...xml.matchAll(/<AxTableRelation\b[^>]*>[\s\S]*?<\/AxTableRelation>/g)]
    .map(m => m[0]).find(b => /<Name>\s*([^<]*?)\s*<\/Name>/.exec(b)?.[1].toLowerCase() === want) ?? '';
  return RELATION_PARAMS.filter(p => args[p] &&
    (new RegExp(`<${RELATION_ELEMENTS[p]}>\\s*([^<]*?)\\s*<`).exec(block)?.[1] ?? 'NotSpecified') !== args[p]);
}

export const addRelation: ModifyOperation = {
  name: 'add-relation',
  spec: TABLE_OP_SPECS['add-relation'],
  // A data entity has its own value set (ForeignKey), checked by its writer.
  refuse: args => (args.objectType === 'data-entity' ? undefined : normalizeRelationValues(args)),
  async run({ objectType, objectName, actualFilePath, args, bridge, symbolIndex }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if (objectType === 'data-entity') { bridgeResult = await entityAddRelation(actualFilePath, objectName, args as any, symbolIndex); return { bridgeResult }; }
    // relationConstraints is documented as [{ fieldName, relatedFieldName }], but the
    // bridge/C# WriteRelationConstraint deserializes the JSON keys { field, relatedField }.
    // Without this remap the keys don't match: C# sees no `field`/`relatedField`, leaves
    // both null, and silently writes a relation with EMPTY constraints (no hard error —
    // the corruption only surfaces at compile time). Map the field names explicitly.
    const constraints: Array<{ field?: string; relatedField?: string }> | undefined =
      Array.isArray((args as any).relationConstraints)
        ? (args as any).relationConstraints.map((c: any) => ({
            field: c?.field ?? c?.fieldName,
            relatedField: c?.relatedField ?? c?.relatedFieldName,
          }))
        : undefined;
    // A relation the table already has: relationOnDelete / validate / tags change only that property.
    const wantsEdit = (args as any).relationOnDelete || (args as any).validate !== undefined || hasTagsToWrite((args as any).tags);
    const edited = wantsEdit && (args as any).relationName
      ? await directXmlEditExistingRelation(actualFilePath, objectName, (args as any).relationName, {
          onDelete: (args as any).relationOnDelete,
          validate: (args as any).validate,
          want: { relatedTable: (args as any).relatedTable, constraints },
        })
      : null;
    if (edited) {
      if (!edited.success) return { content: [{ type: 'text', text: edited.message }], isError: true };
      const unapplied = await unappliedRelationValues(actualFilePath, (args as any).relationName, args as any);
      const note = unapplied.length
        ? `\n⚠️ Not applied: ${unapplied.join(', ')} — the relation exists and keeps its own. To change them, remove-relation then add-relation.`
        : '';
      // Skipped also stops the tags from being written, so with tags it is not one.
      const skipped = edited.unchanged === true && !hasTagsToWrite((args as any).tags);
      bridgeResult = viaXmlFallback({ success: true, message: edited.message + note, ...(skipped ? { skipped } : {}) });
      return { bridgeResult };
    }
    if ((args as any).relationName && (args as any).relatedTable) {
      const relationProperties = {
        relationCardinality: (args as any).relationCardinality || 'ZeroMore',
        relatedTableCardinality: (args as any).relatedTableCardinality || 'ExactlyOne',
        relationshipType: (args as any).relationshipType || 'Association',
      };
      bridgeResult = await bridgeAddRelation(
        bridge,
        objectName,
        (args as any).relationName,
        (args as any).relatedTable,
        constraints,
        relationProperties,
      );
      // When the bridge cannot find the table (e.g. it was just created in this
      // session and has not been compiled yet), fall back to on-disk XML. The XML
      // writer validates constraint fields against the table's <Fields> section and
      // writes the same element order the bridge would produce. The table must be
      // built afterwards to register the relation in compiled metadata.
      if (bridgeResult !== null && !bridgeResult.success &&
          /table or table-extension .* not found/i.test(bridgeResult.message)) {
        const xmlFallback = await directXmlAddTableRelation(actualFilePath, objectName, {
          name: (args as any).relationName,
          relatedTable: (args as any).relatedTable,
          constraints: (constraints ?? []).map(c => ({ field: c.field ?? '', relatedField: c.relatedField ?? '' })).filter(c => c.field && c.relatedField),
          cardinality: relationProperties.relationCardinality,
          relatedTableCardinality: relationProperties.relatedTableCardinality,
          relationshipType: relationProperties.relationshipType,
        });
        if (xmlFallback !== null) {
          bridgeResult = {
            success: xmlFallback.success,
            skipped: false,
            message: xmlFallback.success
              ? xmlFallback.message
              : `❌ Bridge: ${bridgeResult.message}; on-disk XML: ${xmlFallback.message.replace(/^❌\s*/, '')}`,
          };
          if (xmlFallback.success) (bridgeResult as any).propertiesWritten = true;
        } else {
          // XML file not on disk — give a clearer diagnostic than the raw bridge error.
          bridgeResult = {
            ...bridgeResult,
            message:
              `Table '${objectName}' has not been compiled yet — build the model first, then add the relation. ` +
              `(Bridge: ${bridgeResult.message})`,
          };
        }
      }
      // The bridge now sets Cardinality/RelatedTableCardinality/RelationshipType
      // through the provider (verified on the VM: they serialise in the SDK's own
      // element order). Dropping them is what raised
      // BPErrorTableRelationshipPropertiesCompleteness on a relation reported as
      // added, with no repair path — modify-property rejects
      // Relations/<name>/RelationshipType (findings #5 / #35).
      //
      // The on-disk writer stays as the fallback for an OLD bridge binary, which
      // ignores the new params without complaint; it no-ops when the properties are
      // already present, so the bridge path costs one file read.
      if (bridgeResult?.success && !bridgeResult.skipped && !(bridgeResult as any).propertiesWritten) {
        const relProps = await directXmlEnsureRelationProperties(
          actualFilePath,
          (args as any).relationName,
          relationProperties.relationCardinality,
          relationProperties.relatedTableCardinality,
          relationProperties.relationshipType,
        );
        if (relProps && relProps.applied.length > 0) {
          bridgeResult = {
            success: true,
            message: `${bridgeResult.message} (+ ${relProps.applied.join(', ')} written directly to the XML)`,
          };
        }
      }
      const newOnDel = bridgeResult?.success && (args as any).relationOnDelete ? await directXmlSetRelationOnDelete(actualFilePath, objectName, (args as any).relationName, (args as any).relationOnDelete) : null;
      if (bridgeResult?.success && !bridgeResult.skipped && (args as any).validate !== undefined) {
        const newValidate = await directXmlEditExistingRelation(actualFilePath, objectName, (args as any).relationName, { validate: (args as any).validate });
        if (newValidate) bridgeResult = { ...bridgeResult, success: newValidate.success, message: `${bridgeResult.message}\n${newValidate.message}` };
      }
      if (newOnDel && bridgeResult) bridgeResult = { ...bridgeResult, success: bridgeResult.success && newOnDel.success, message: `${bridgeResult.message}\n${newOnDel.message}` };
      if (bridgeResult?.success && !bridgeResult.skipped && objectType === 'table' && constraints?.length) {
        const edtNote = await ignoreEdtRelationOnConstrainedFields(
          actualFilePath,
          constraints.map(c => c.field).filter((f): f is string => !!f),
          (() => { try { return symbolIndex?.getReadDb?.(); } catch { return undefined; } })(),
        );
        if (edtNote) bridgeResult = { ...bridgeResult, message: `${bridgeResult.message}${edtNote}` };
        if (!(args as any).relationOnDelete && readRelationOnDelete(await fs.readFile(actualFilePath, 'utf-8').catch(() => ''), (args as any).relationName) === null) {
          bridgeResult = { ...bridgeResult, message: `${bridgeResult.message}\n📝 Note: the relation has no OnDelete ` +
            `(xppbp: BPCheckMissingDeleteActions; create writes Restricted). Repeat this operation with ` +
            `relationName="${(args as any).relationName}" and relationOnDelete="Restricted" (or Cascade, CascadeRestricted) to set it.` };
        }
      }
    }
    return { bridgeResult };
  },
};

export const removeRelation: ModifyOperation = {
  name: 'remove-relation',
  spec: TABLE_OP_SPECS['remove-relation'],
  async run({ objectType, objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if (objectType === 'data-entity') { bridgeResult = await entityRemoveRelation(actualFilePath, args as any); return { bridgeResult }; }
    if ((args as any).relationName) {
      bridgeResult = await bridgeRemoveRelation(
        bridge,
        objectName,
        (args as any).relationName,
      );
    }
    return { bridgeResult };
  },
};

/** Both delete-action operations share one implementation, branching on the operation name. */
export const addDeleteAction: ModifyOperation = {
  name: 'add-delete-action',
  spec: TABLE_OP_SPECS['add-delete-action'],
  async run({ operation, objectName, actualFilePath, args, symbolIndex }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // No bridge op exists for DeleteActions (#36) — this is the only path.
    const daName = (args as any).deleteActionName ?? (args as any).deleteActionTable;
    let relationNote = '';
    if (daName && operation === 'add-delete-action' && (args as any).deleteActionRelation) {
      // A relation that carries OnDelete cannot also be named by a delete action: xppc fails the table.
      const check = await checkDeleteActionRelation(
        symbolIndex,
        objectName,
        (args as any).deleteActionTable ?? daName,
        (args as any).deleteActionRelation,
      );
      if (check.kind === 'conflict') return { content: [{ type: 'text', text: check.message }], isError: true };
      if (check.kind === 'unchecked') relationNote = check.note;
    }
    if (daName) {
      bridgeResult = viaXmlFallback(await directXmlDeleteAction(
        actualFilePath,
        operation === 'add-delete-action' ? 'add' : 'remove',
        daName,
        (args as any).deleteActionTable,
        (args as any).deleteActionType,
        (args as any).deleteActionRelation,
      ));
      if (relationNote && bridgeResult?.success) bridgeResult = { ...bridgeResult, message: bridgeResult.message + relationNote };
    }
    return { bridgeResult };
  },
};

export const removeDeleteAction: ModifyOperation = { name: 'remove-delete-action', spec: TABLE_OP_SPECS['remove-delete-action'], run: addDeleteAction.run };
