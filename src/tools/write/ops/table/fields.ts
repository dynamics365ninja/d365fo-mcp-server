/**
 * Table field operations of d365fo_file modify: add-field, modify-field, rename-field,
 * remove-field, replace-all-fields and add-field-modification.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import { bridgeAddField, bridgeAddFieldModification, bridgeModifyField, bridgeRemoveField, bridgeRenameField, bridgeReplaceAllFields } from '../../../../bridge/index.js';
import { bridgeEdtBaseType, heuristicEdtBaseType, resolveEdtBaseType } from '../../../smart/generateSmartTable.js';
import { directXmlAddDataEntityExtensionField, directXmlAddViewField, viaXmlFallback, withRemovedFieldCleanup } from '../../directXmlWriters.js';
import { entityAddField, entityAddFieldBindingError, entityAddUnmappedField, entityRemoveField, groupPromptRefusal, isUnmappedEntityField, modifyEntityFieldOp, modifyFieldOp } from '../../dataEntityOps.js';
import { renderOpSpec } from '../../../specs/d365foFileOpSpecs.js';
import { tagsOnlyResult } from '../../tagsApply.js';
import { noteAutoCorrection, type ModifyBridgeResult, type ModifyOpContext, type ModifyOperation } from '../operation.js';
import { addEntityFieldToStaging } from '../../stagingTableProvisioning.js';
import { TABLE_OP_SPECS } from './specs.js';
import { addViewComputedField, applyAddFieldGroupPrompt } from './fieldExtras.js';
import { baseFieldGroupPromptRefusal } from '../../../xml/tableFieldPropertyEdit.js';

/**
 * A data entity field also goes onto the entity's staging table (stagingTableProvisioning.ts),
 * unless the entity write failed or autoCorrect=false keeps the call to the entity alone. A field
 * that was already on the entity still gets its staging field when the staging table lacks it.
 */
async function stagingNote(ctx: ModifyOpContext, result: ModifyBridgeResult | null): Promise<string | undefined> {
  if (!result?.success || !ctx.args.fieldName || !ctx.autoCorrect) return undefined;
  return (await addEntityFieldToStaging(ctx.actualFilePath, ctx.args.fieldName, ctx.symbolIndex)) || undefined;
}

export const addField: ModifyOperation = {
  name: 'add-field',
  spec: TABLE_OP_SPECS['add-field'],
  async run(ctx) {
    const { objectType, objectName, actualFilePath, args, bridge, symbolIndex, autoCorrect, autoCorrectNotes, preprefixFieldName } = ctx;
    let bridgeResult: ModifyBridgeResult | null = null;
    // GroupPrompt is an AxTableField property: refused up front anywhere else, so nothing is half-written.
    const groupPrompt = typeof (args as any).fieldGroupPrompt === 'string' ? ((args as any).fieldGroupPrompt as string).trim() : '';
    if (groupPrompt && args.fieldName) {
      const refusal = objectType === 'table' || objectType === 'table-extension'
        ? await groupPromptRefusal(actualFilePath, objectName, args.fieldName, false)
        : `❌ fieldGroupPrompt applies to table and table-extension fields only (GroupPrompt is an AxTableField property) — nothing was written.`;
      if (refusal) return { content: [{ type: 'text', text: refusal }], isError: true };
    }
    // The bridge's AddField takes no GroupPrompt: written to the XML once the field exists.
    const withGroupPrompt = (r: ModifyBridgeResult | null) => applyAddFieldGroupPrompt(r, actualFilePath, args.fieldName, groupPrompt);
    // A data-entity-extension field is an AxDataEntityViewMappedField
    // (Name/DataField/DataSource/Label/Mandatory) — it has no EDT and no base type,
    // so none of the fieldType/fieldBaseType resolution below applies. It goes
    // through the same bridge op with the mapped-field binding attached; the bridge
    // routes on that binding, not on the object name.
    if ((objectType === 'data-entity' || objectType === 'data-entity-extension') && args.fieldName && isUnmappedEntityField(args as any)) {
      bridgeResult = await entityAddUnmappedField(actualFilePath, args as any, symbolIndex);
      return { bridgeResult, note: objectType === 'data-entity' ? await stagingNote(ctx, bridgeResult) : undefined };
    } // unmapped field
    if (objectType === 'data-entity-extension' && args.fieldName) {
      const dataField = (args as any).dataField as string | undefined;
      const dataSource = (args as any).dataSource as string | undefined;
      if (!dataField || !dataSource) {
        return {
          content: [{
            type: 'text',
            text:
              `❌ add-field on a data-entity-extension needs BOTH dataField and dataSource — ` +
              `nothing was written.\n` +
              `A mapped field has no EDT of its own: it names an entity-side field (fieldName) that ` +
              `points at dataField on the entity data source dataSource.\n` +
              `Half of the binding serialises fine and then fails to compile, so it is refused here.\n` +
              `\n${renderOpSpec('add-field')}`,
          }],
          isError: true,
        };
      }
      // Insert into the file first: the bridge re-serialises the whole extension, which drops
      // or reformats elements it does not model (labels, BOM, indentation). The bridge only
      // runs when the file is not an extension shape the direct writer understands.
      const inserted = await directXmlAddDataEntityExtensionField(
        actualFilePath, args.fieldName, dataField, dataSource, args.fieldLabel, (args as any).fieldGroupName,
        args.fieldMandatory === undefined ? undefined : !!args.fieldMandatory);
      if (inserted) return { bridgeResult: viaXmlFallback(inserted) };
      bridgeResult = await bridgeAddField(
        bridge,
        objectName,
        args.fieldName,
        '',              // no base type — the mapped-field path ignores it
        undefined,       // no EDT
        args.fieldMandatory,
        args.fieldLabel,
        { dataField, dataSource, fieldGroupName: (args as any).fieldGroupName },
      );
      // Same-session fallback, same shape as add-index/add-control: the bridge
      // provider resolves against metadata roots fixed at startup, so an extension
      // CREATED THIS SESSION reports "not found" no matter what (ec07ca3).
      if (!bridgeResult || !bridgeResult.success) {
        const xmlFallbackResult = await directXmlAddDataEntityExtensionField(
          actualFilePath,
          args.fieldName,
          dataField,
          dataSource,
          args.fieldLabel,
          (args as any).fieldGroupName,
        );
        if (xmlFallbackResult) bridgeResult = viaXmlFallback(xmlFallbackResult);
      }
      return { bridgeResult };
    }
    // A data-entity's own mapped field (the bridge only maps fields on an EXTENSION).
    if (objectType === 'data-entity' && args.fieldName) {
      const bindingError = entityAddFieldBindingError(args as any);
      if (bindingError) return { content: [{ type: 'text', text: bindingError }], isError: true };
      bridgeResult = await entityAddField(actualFilePath, args as any);
      return { bridgeResult, note: await stagingNote(ctx, bridgeResult) };
    }
    // A view field is an AxViewFieldBound: a field of one of the view's data
    // sources, with no EDT of its own. Views used to fall through to the table
    // path below — dataField/dataSource were refused as "data-entity only", and
    // fieldType reached the bridge, whose AddField resolves tables only.
    if (objectType === 'view' && args.fieldName) {
      const dataSource = ((args as any).dataSource as string | undefined)?.trim();
      const dataField = ((args as any).dataField as string | undefined)?.trim() || args.fieldName;
      const computedMethod = ((args as any).computedFieldMethod as string | undefined)?.trim();
      if (computedMethod) return addViewComputedField(actualFilePath, args as any, computedMethod, !!(dataSource || (args as any).dataField), symbolIndex);
      if (!dataSource) {
        return {
          content: [{
            type: 'text',
            text:
              `❌ add-field on a view needs dataSource — nothing was written.\n` +
              `A view field has no EDT of its own: it binds fieldName to dataField (default: fieldName) ` +
              `on dataSource, one of the view's data sources.` +
              (args.fieldType || (args as any).fieldEnumType
                ? ` fieldType/fieldEnumType do not apply to a view field.` : '') +
              `\n\n${renderOpSpec('add-field')}`,
          }],
          isError: true,
        };
      }
      const bad = [args.fieldName, dataField, dataSource].find(v => !/^[A-Za-z_]\w*$/.test(v));
      if (bad) {
        return {
          content: [{ type: 'text', text: `❌ "${bad}" is not a valid AOT name — nothing was written.` }],
          isError: true,
        };
      }
      bridgeResult = viaXmlFallback(
        await directXmlAddViewField(actualFilePath, args.fieldName, dataField, dataSource, args.fieldLabel),
      );
      return { bridgeResult };
    }

    // Everything else is an AxTableField. `required` on add-field is only fieldName
    // (the mapped-field path above has no fieldType at all), so the type-specific half
    // of the contract is enforced here instead of silently falling through to a null
    // bridge result and a generic "required parameters may be missing".
    let enumTypeArg = ((args as any).fieldEnumType as string | undefined)?.trim() || undefined;

    // fieldType is an EDT NAME here. In `create` the sibling key fields[].fieldType is
    // the XML element name ("AxTableFieldEnum"), and that collision gets carried over
    // into add-field, where it used to be accepted and produce a bare AxTableFieldString
    // referencing a non-existent EDT — a wrong field, discovered only at build time.
    // Anchored on the metamodel's own container names, not on "starts with Ax
    // and contains Field": that broader shape also rejected any legitimate EDT
    // whose name happens to read that way, and refusing a valid EDT is the
    // same class of wrong answer this check exists to prevent.
    if (args.fieldType && /^Ax(Table|View|Query|Map|DataEntityView)[A-Za-z]*Field[A-Za-z0-9]*$/i.test(args.fieldType)) {
      // ── AUTO-CORRECT ──────────────────────────────────────────────────
      // The *Enum element is the one member of that family that names its own
      // fix: it says "this is an enum field", and the enum itself is either in
      // the same payload (fieldEnumType) or is the field's own name confirmed
      // as an enum in the symbol index. Both leave exactly ONE valid reading,
      // so apply it. Every other element name (AxTableFieldString, …) carries
      // no EDT to derive and still errors.
      const derivedEnum = autoCorrect
        ? resolveEnumForFieldElement(args.fieldType, enumTypeArg, [args.fieldName, preprefixFieldName], symbolIndex)
        : undefined;
      if (derivedEnum) {
        noteAutoCorrection(
          autoCorrectNotes,
          `fieldType="${args.fieldType}" is an XML element name; treated as fieldEnumType="${derivedEnum}". ` +
          `Pass fieldEnumType (and no fieldType) for an enum field.`,
        );
        enumTypeArg = derivedEnum;
        args.fieldType = undefined;   // an enum field takes no EDT
      } else {
        return {
          content: [{
            type: 'text',
            text:
              `❌ fieldType="${args.fieldType}" is an XML element name, not an EDT — nothing was written.\n` +
              `On add-field, fieldType is the EDT NAME (e.g. "TransDate", "ItemId"); the XML element is ` +
              `chosen from fieldBaseType.\n` +
              `For an enum field pass fieldEnumType="<enum name>" instead — no EDT is needed:\n` +
              `  d365fo_file(action="modify", objectType="${objectType}", objectName="…", ` +
              `operation="add-field", fieldName="${args.fieldName ?? 'MyField'}", fieldEnumType="MyEnum")\n` +
              `\n${renderOpSpec('add-field')}`,
          }],
          isError: true,
        };
      }
    }

    // Container field with NO EDT — the minority spelling (52 of 332 shipped
    // container fields; the other 280 name a container EDT and never reach here,
    // the ladder below resolves AxEdtContainer on its own). `container` is a
    // primitive, never an EDT name, so it used to be refused with "extended data
    // type 'Container' does not exist — create the EDT first". The bridge has
    // handled it all along; only this side never routed to it. See
    // tests/tools/addFieldContainer.test.ts for the census and the BP cost.
    const containerRequested =
      /^container$/i.test((((args as Record<string, unknown>).fieldBaseType as string | undefined) ?? '').trim())
      || /^container$/i.test((args.fieldType ?? '').trim());
    if (args.fieldName && containerRequested && !enumTypeArg) {
      bridgeResult = await bridgeAddField(
        bridge,
        objectName,
        args.fieldName,
        'Container',
        undefined,           // a container field takes no EDT
        args.fieldMandatory,
        args.fieldLabel,
      );
      return { bridgeResult: await withGroupPrompt(bridgeResult) };
    }

    if (args.fieldName && !args.fieldType && !enumTypeArg) {
      const mappedOnly = (args as any).dataField || (args as any).dataSource;
      return {
        content: [{
          type: 'text',
          text:
            (mappedOnly
              ? `❌ dataField/dataSource describe a data-entity mapped field and do not apply to ` +
                `objectType="${objectType}" — nothing was written.\n` +
                `On a table or table-extension a field needs fieldType (its EDT), or ` +
                `fieldEnumType for an enum field.\n`
              : `❌ add-field on objectType="${objectType}" requires fieldType (the EDT), ` +
                `fieldEnumType for an enum field, or fieldBaseType="Container" for a container field — nothing was written.\n`) +
            `\n${renderOpSpec('add-field')}`,
        }],
        isError: true,
      };
    }

    // Enum field: AxTableFieldEnum + <EnumType>, and NO EDT — an enum-typed table
    // field does not need one. Requiring an EDT here is what used to send callers off
    // building an AxEdtEnum wrapper, guessing at <Extends>, and failing the build twice
    // before getting there. fieldType stays accepted for the rarer "enum EDT" case.
    if (args.fieldName && enumTypeArg) {
      bridgeResult = await bridgeAddField(
        bridge,
        objectName,
        args.fieldName,
        'Enum',
        args.fieldType,      // usually undefined; an enum EDT when the caller has one
        args.fieldMandatory,
        args.fieldLabel,
      );
      // EnumType is set in a second call on purpose: the bridge's AddField RPC has no
      // enumType parameter, while ModifyField does. Doing it here keeps this a
      // single tool call for the caller AND works with the bridge already deployed —
      // no rebuild, which is the part that silently keeps the old binary.
      // Never after a skip: the rollback below would delete the EXISTING field.
      if (bridgeResult?.success && !bridgeResult.skipped) {
        const enumSet = await bridgeModifyField(
          bridge,
          objectName,
          args.fieldName,
          { enumType: enumTypeArg },
        );
        if (enumSet && !enumSet.success) {
          // Undo the half-written field. Two calls are not atomic, and what
          // they can leave behind — an AxTableFieldEnum with no enum — is a
          // field the caller did not ask for. (AddField now skips a field that
          // exists, so a repeat no longer adds it twice, and the skip guard
          // above keeps this rollback off an existing field.) Rolling back
          // restores the pre-call state, which is the
          // only state a failed operation may leave.
          const undone = await bridgeRemoveField(bridge, objectName, args.fieldName);
          bridgeResult = {
            success: false,
            message: undone?.success
              ? `EnumType could not be set (${enumSet.message}) — the field was rolled back and ` +
                `nothing was written. Check that enum "${enumTypeArg}" exists ` +
                `(get_object_info objectType="enum"), then retry add-field.`
              : `Field '${args.fieldName}' was created but EnumType could not be set ` +
                `(${enumSet.message}), and rolling the field back failed too. The field is an ` +
                `AxTableFieldEnum with no enum — do NOT repeat add-field, it would add a SECOND ` +
                `field of the same name. Fix it with operation="modify-field", ` +
                `fieldEnumType="${enumTypeArg}", or remove it with operation="remove-field".`,
          };
        }
      }
      return { bridgeResult: await withGroupPrompt(bridgeResult) };
    }

    if (args.fieldName && args.fieldType) {
      // fieldType is the EDT name; fieldBaseType is the primitive base type.
      // When fieldBaseType is omitted, auto-resolve it from the symbol index so the
      // correct AxTableField XML element is emitted. Always pass fieldType as edtName
      // so the <ExtendedDataType> reference is always written — previously, omitting
      // fieldBaseType left edtName undefined and produced fields with no EDT reference.
      const edtName = args.fieldType;
      let baseType: string = (args as any).fieldBaseType ?? '';
      if (!baseType) {
        // Same resolution ladder as create's fields[] (createD365File.ts): the live
        // metadata first, then the edt_metadata chain, then the name heuristic.
        // The old chain walk alone handed the bridge the ROOT EDT NAME for any EDT
        // whose root is not a primitive in the index (FromDate → TransDate), and
        // the bridge then wrote an AxTableFieldString — "Data type mismatch" at
        // build (Phase F, L2-date-effective-table: ValidFrom/ValidTo).
        let rdb: any;
        try { rdb = symbolIndex.getReadDb(); } catch { rdb = undefined; }
        baseType =
          (await bridgeEdtBaseType(bridge, edtName))
          ?? (rdb ? resolveEdtBaseType(edtName, rdb) : undefined)
          ?? heuristicEdtBaseType(edtName)
          ?? (rdb ? resolveEdtBaseTypeForField(edtName, rdb) : edtName);
      }
      bridgeResult = await bridgeAddField(
        bridge,
        objectName,
        args.fieldName,
        baseType,
        edtName,
        args.fieldMandatory,
        args.fieldLabel,
      );
    }
    return { bridgeResult: await withGroupPrompt(bridgeResult) };
  },
};

export const modifyField: ModifyOperation = {
  name: 'modify-field',
  spec: TABLE_OP_SPECS['modify-field'],
  async run({ operation, objectType, objectName, actualFilePath, args, bridge, symbolIndex }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((objectType === 'data-entity-extension' || objectType === 'data-entity') && args.fieldName && !(args as any).computedFieldMethod) {
      const a = args as any;
      const tagsOnly = await tagsOnlyResult(actualFilePath, operation, a);
      if (tagsOnly) return { bridgeResult: tagsOnly };
      const r = await modifyEntityFieldOp(actualFilePath, a, objectType);
      if (r) return { bridgeResult: viaXmlFallback(r) };
    }
    if (args.fieldName) bridgeResult = (await tagsOnlyResult(actualFilePath, operation, args as any)) ?? await modifyFieldOp(bridge, objectName, actualFilePath, args as any, symbolIndex);
    return { bridgeResult };
  },
};

export const renameField: ModifyOperation = {
  name: 'rename-field',
  spec: TABLE_OP_SPECS['rename-field'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if (args.fieldName && (args as any).fieldNewName) {
      bridgeResult = await bridgeRenameField(
        bridge,
        objectName,
        args.fieldName,
        (args as any).fieldNewName,
      );
    }
    return { bridgeResult };
  },
};

export const removeField: ModifyOperation = {
  name: 'remove-field',
  spec: TABLE_OP_SPECS['remove-field'],
  async run({ objectType, objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if (objectType === 'data-entity') { bridgeResult = await entityRemoveField(actualFilePath, args as any); return { bridgeResult }; }
    if (args.fieldName) {
      bridgeResult = await withRemovedFieldCleanup(await bridgeRemoveField(
        bridge,
        objectName,
        args.fieldName,
      ), actualFilePath, args.fieldName);
    }
    return { bridgeResult };
  },
};

export const replaceAllFields: ModifyOperation = {
  name: 'replace-all-fields',
  spec: TABLE_OP_SPECS['replace-all-fields'],
  async run({ objectName, args, bridge, symbolIndex }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).fields) {
      const rawFields: any[] = (args as any).fields;
      const resolvedFields = rawFields.map((f: any) => {
        if (!f.type && f.edt) {
          try {
            const rdb = symbolIndex.getReadDb();
            return { ...f, type: resolveEdtBaseTypeForField(f.edt, rdb) };
          } catch {
            return f;
          }
        }
        return f;
      });
      bridgeResult = await bridgeReplaceAllFields(
        bridge,
        objectName,
        resolvedFields,
      );
    }
    return { bridgeResult };
  },
};

export const addFieldModification: ModifyOperation = {
  name: 'add-field-modification',
  spec: TABLE_OP_SPECS['add-field-modification'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // Refused before the Label/Mandatory half is written: a base-table field's GroupPrompt is
    // not an extension-modifiable property (see baseFieldGroupPromptRefusal).
    if (args.fieldName && (args as any).fieldGroupPrompt !== undefined) {
      return { content: [{ type: 'text', text: baseFieldGroupPromptRefusal(objectName, args.fieldName) }], isError: true };
    }
    if (args.fieldName) {
      bridgeResult = await bridgeAddFieldModification(
        bridge,
        objectName,
        args.fieldName,
        (args as any).fieldLabel,
        (args as any).fieldMandatory,
      );
    }
    return { bridgeResult };
  },
};

/**
 * add-field was given an XML element name as fieldType. For the *Enum element
 * — and only that one — the intent is unambiguous ("this field is enum-typed"),
 * so the enum name is all that is missing. It comes from the payload itself
 * (fieldEnumType), or from the field name when the symbol index confirms an enum
 * of exactly that name. Anything else returns undefined and the call still fails.
 */
function resolveEnumForFieldElement(
  fieldTypeElement: string,
  explicitEnumType: string | undefined,
  fieldNameCandidates: readonly (string | undefined)[],
  symbolIndex: any,
): string | undefined {
  if (!/Enum$/i.test(fieldTypeElement)) return undefined;
  if (explicitEnumType) return explicitEnumType;

  for (const candidate of fieldNameCandidates) {
    if (!candidate) continue;
    try {
      const row = symbolIndex.getReadDb().prepare(
        `SELECT name FROM symbols WHERE type = 'enum' AND name = ? COLLATE NOCASE LIMIT 1`
      ).get(candidate) as { name?: string } | undefined;
      // Use the INDEXED spelling — the caller's casing may differ from the AOT name.
      if (row?.name) return row.name;
    } catch { /* index unavailable — no derivation, keep erroring */ }
  }
  return undefined;
}

/**
 * Resolve the primitive base type for an EDT by walking the edt_metadata chain.
 * Used by add-field to auto-fill fieldBaseType when the caller omits it.
 * A newly-created EDT not yet in the index returns the EDT name so the bridge
 * can still apply its own name-based heuristics.
 */
function resolveEdtBaseTypeForField(edtName: string, db: any, depth = 0): string {
  const PRIMITIVES = new Set([
    'String', 'Integer', 'Int64', 'Real', 'Date', 'UtcDateTime', 'DateTime',
    'Enum', 'Container', 'Guid', 'GUID',
  ]);
  if (depth > 8) return edtName;
  if (PRIMITIVES.has(edtName)) return edtName;
  try {
    const row = db.prepare(
      `SELECT extends, enum_type FROM edt_metadata WHERE edt_name = ? LIMIT 1`
    ).get(edtName) as { extends: string | null; enum_type: string | null } | undefined;
    if (!row) return edtName; // not yet indexed — let bridge use name heuristics
    if (row.enum_type && !row.extends) return 'Enum';
    if (!row.extends) return edtName;
    if (PRIMITIVES.has(row.extends)) return row.extends;
    return resolveEdtBaseTypeForField(row.extends, db, depth + 1);
  } catch {
    return edtName;
  }
}
