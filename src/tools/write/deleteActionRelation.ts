/**
 * add-delete-action that names a relation: look at the relation before writing.
 *
 * xppc fails a table whose delete action names a relation that ALSO carries an OnDelete
 * ("The delete action is specified in both the DeleAction node, and the OnDelete property
 * of the relation"). The create writer gives every new relation OnDelete=Restricted, and
 * the op-spec told callers to name the relation (it avoids BPUpgradeMetadataDeleteAction),
 * so the documented sequence produced a table that does not build — with a clean reply
 * from the write that caused it and a failure one full build later, at the other table.
 *
 * The relation sits in the RELATED table's file, so this reads that table through the
 * symbol index (a table written moments ago is indexed in place). It never writes there:
 * the caller states which rule to keep.
 */

import { readIndexedXml } from '../../utils/indexedXmlLookup.js';
import { onDeleteConflictsWithDeleteAction, readRelationOnDelete } from '../xml/tableBpDefaults.js';

export type DeleteActionRelationCheck =
  | { kind: 'ok' }
  /** The relation could not be read, so the build is the only judge. */
  | { kind: 'unchecked'; note: string }
  | { kind: 'conflict'; message: string };

export async function checkDeleteActionRelation(
  symbolIndex: { getReadDb?: () => unknown } | undefined,
  ownerTable: string,
  relatedTable: string,
  relation: string,
): Promise<DeleteActionRelationCheck> {
  let xml: string | undefined;
  try {
    const db = symbolIndex?.getReadDb?.();
    if (db) xml = (await readIndexedXml(db, relatedTable, ['table']))?.xml;
  } catch {
    xml = undefined;
  }
  if (!xml) {
    return {
      kind: 'unchecked',
      note:
        `\nℹ️ Could not read table "${relatedTable}" to check relation "${relation}". If that relation carries an ` +
        `OnDelete, xppc rejects the pair ("The delete action is specified in both the DeleAction node, and the ` +
        `OnDelete property of the relation") — only a full build tells.`,
    };
  }

  const onDelete = readRelationOnDelete(xml, relation);
  // undefined: the relation is not declared on the related table (a delete action may name one declared on
  // its own table, which builds with an OnDelete set) — nothing to compare here.
  if (!onDeleteConflictsWithDeleteAction(onDelete)) return { kind: 'ok' };

  return {
    kind: 'conflict',
    message:
      `❌ add-delete-action on ${ownerTable} refused — nothing was written.\n\n` +
      `Relation '${relation}' on ${relatedTable} has OnDelete=${onDelete}. xppc rejects a delete action that names a ` +
      `relation which also carries OnDelete ("The delete action is specified in both the DeleAction node, and the ` +
      `OnDelete property of the relation"). Both state the same rule, so keep one:\n` +
      `• Keep the delete action: clear the relation's OnDelete, then repeat this call —\n` +
      `  d365fo_file(action="modify", objectType="table", objectName="${relatedTable}", operation="add-relation", ` +
      `params={relationName:"${relation}", relationOnDelete:"None"})\n` +
      `  (A relation created with onDelete:"None" starts that way; the create default is Restricted.)\n` +
      `• Or keep OnDelete=${onDelete} on the relation and skip the delete action: on its own it is a complete delete rule.`,
  };
}
