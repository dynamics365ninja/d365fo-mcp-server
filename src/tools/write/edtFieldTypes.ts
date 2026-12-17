/**
 * The base type of every table field that only names its EDT (the documented usage: "EDT
 * auto-resolved when omitted"). Neither writer knows an EDT's base type, and both write a field
 * without one as a String: a Real or Date EDT silently became a string field.
 */

import type { BridgeClient } from '../../bridge/bridgeClient.js';
import { normalizeFieldBaseType } from '../../utils/axFieldTypes.js';
import { bridgeEdtBaseType, heuristicEdtBaseType, isEnumName, resolveEdtBaseType, resolveEdtEnumType } from '../smart/generateSmartTable.js';

interface TypeSources {
  bridge?: BridgeClient;
  symbolIndex?: { getReadDb?: () => unknown };
}

/** Sets `type` (and `enumType`) on `fields` in place: bridge, then the indexed EDT chain, then the name. */
export async function resolveFieldBaseTypes(fields: Record<string, unknown>[], context: TypeSources | undefined): Promise<void> {
  const db = context?.symbolIndex?.getReadDb?.() as any;
  for (const f of fields) {
    if (f.type) {
      // A type that is no base type is an EDT name ("type?|edt?"); the writers would lose it.
      const isEdtName = typeof f.type === 'string' && !normalizeFieldBaseType(f.type) && !f.edt && !f.enumType;
      if (!isEdtName) continue;
      f.edt = f.type;
      delete f.type;
    } else if (f.enumType) {
      f.type = 'Enum';
    }
  }
  const fieldsToResolve = fields.filter(f => {
    const edt = f.edt as string | undefined;
    if (!edt || f.type) return false;
    // An "EDT" that is really an enum name needs AxTableFieldEnum + EnumType;
    // decided from the local index, so it never reaches the bridge.
    if (db && !f.enumType && isEnumName(edt, db)) {
      f.enumType = edt;
      f.type = 'Enum';
      delete f.edt;
      return false;
    }
    return true;
  });

  // One readEdt per DISTINCT EDT, all in flight at once. Sequentially awaiting
  // one round trip per field made a wide table's create wait out N latencies
  // into the C# process end to end, and fields repeating an EDT paid for it
  // twice. The bridge dispatch loop is single-threaded, so this pipelines the
  // requests rather than truly parallelising them — the win is the round trips.
  const baseTypes = new Map<string, string | undefined>();
  await Promise.all(
    [...new Set(fieldsToResolve.map(f => f.edt as string))].map(async edt => {
      baseTypes.set(edt, await bridgeEdtBaseType(context?.bridge, edt));
    }),
  );

  for (const f of fieldsToResolve) {
    const edt = f.edt as string;
    const resolved = baseTypes.get(edt)
      ?? (db ? resolveEdtBaseType(edt, db) : undefined)
      ?? heuristicEdtBaseType(edt);
    if (resolved) {
      f.type = resolved;
      // An EDT whose OWN base type is Enum (e.g. "Posted" extends "NoYes") only
      // gets the literal string "Enum" back from the resolvers above — without
      // the actual enum name, the bridge cannot emit a valid AxTableFieldEnum and
      // silently falls back to AxTableFieldString. Look up the underlying enum
      // name so the field is created correctly instead of building "successfully"
      // as a mistyped string field.
      if (resolved === 'Enum' && !f.enumType && db) {
        const enumType = resolveEdtEnumType(edt, db);
        if (enumType) f.enumType = enumType;
      }
    }
  }
}

/** `properties` of a table or table-extension create, its fields typed; any other as it is. */
export async function withFieldBaseTypes<T extends Record<string, any>>(
  objectType: string,
  properties: T,
  context: TypeSources | undefined,
): Promise<T> {
  if ((objectType !== 'table' && objectType !== 'table-extension') || !Array.isArray(properties.fields)) return properties;
  const fields = properties.fields.map((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return raw;
    const { fieldType, ...f } = raw as Record<string, unknown>;
    if (fieldType === undefined) return f;
    // An explicit AxTableField* element stays; anything else is what `type` takes.
    return typeof fieldType === 'string' && !fieldType.startsWith('AxTableField') && !f.type ? { ...f, type: fieldType } : { ...f, fieldType };
  });
  await resolveFieldBaseTypes(
    fields.filter((f: any): f is Record<string, unknown> => typeof f === 'object' && f !== null && !f.fieldType),
    context,
  );
  return { ...properties, fields };
}
