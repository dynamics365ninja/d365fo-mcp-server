/**
 * Source generators of add-table-method (tableMethodType) and add-display-method
 * (displayMethodReturnEdt). Moved unchanged from modifyD365File.ts, which
 * re-exports both generators and still uses resolveFieldEdt for form controls.
 */

import { lookupSymbolNocase } from '../../../../utils/symbolLookup.js';

/** Lower-case the first character — D365FO convention for a table buffer variable. */
function bufferVarName(tableName: string): string {
  return tableName.charAt(0).toLowerCase() + tableName.slice(1);
}

/** Metadata base-type keywords (the stripped i:type, e.g. AxTableFieldString → "String").
 *  These are NOT valid X++ parameter types — a field's signature in the index stores
 *  the base type, not its EDT, so a resolved value matching one of these must be
 *  discarded in favour of the field name (D365 fields are conventionally named after
 *  their EDT, e.g. field ItemId uses EDT ItemId). */
const METADATA_BASE_TYPE_KEYWORDS = new Set([
  'string', 'integer', 'int', 'int64', 'real', 'date', 'time', 'datetime',
  'utcdatetime', 'guid', 'container', 'enum', 'boolean', 'memo',
]);

function isMetadataBaseTypeKeyword(t: string): boolean {
  return METADATA_BASE_TYPE_KEYWORDS.has(t.trim().toLowerCase());
}

/**
 * Resolve the EDT/type of a table field from the symbol index so generated
 * find/exist signatures use the correct parameter type. The field's `signature`
 * column stores its EDT name. Returns null when the field is not indexed.
 */
export function resolveFieldEdt(tableName: string, fieldName: string, db: any): string | null {
  try {
    // Canonicalize the parent — `parent_name = ? COLLATE NOCASE` cannot use
    // idx_parent_type_name and scans all 360k field rows (180 s cold). NOCASE
    // on the field name is fine inside the indexed parent+type range.
    const canonical = lookupSymbolNocase(db, tableName)?.name ?? tableName;
    const row = db.prepare(
      `SELECT signature FROM symbols WHERE type = 'field' AND parent_name = ? AND name = ? COLLATE NOCASE LIMIT 1`
    ).get(canonical, fieldName) as { signature: string | null } | undefined;
    const sig = row?.signature?.trim();
    // The signature is the field's EDT/EnumType, but it is a BASE TYPE (e.g. "String") for
    // a field that has neither, and for every field in an index built before the full build
    // stored the EDT. A base-type keyword is not a usable X++ parameter type, so treat it as
    // unresolved — the caller then falls back to the field name, which is conventionally the EDT.
    if (!sig || isMetadataBaseTypeKeyword(sig)) return null;
    return sig;
  } catch {
    return null;
  }
}

/**
 * Generate idiomatic X++ source for a standard table method from a high-level
 * `tableMethodType`. The method name is implied by the type (find/exist/…), so
 * callers need not pass methodName or sourceCode — only tableMethodType (plus
 * tableKeyField for find/exist).
 *
 * Returns the generated method name, source, and an optional advisory note
 * (e.g. when the key field's EDT could not be resolved from the index).
 */
export function generateTableMethodSource(
  tableName: string,
  methodType: 'find' | 'exist' | 'findByRecId' | 'validateWrite' | 'validateDelete' | 'initValue',
  keyField: string | undefined,
  db: any,
): { methodName: string; source: string; note?: string } {
  const buf = bufferVarName(tableName);

  switch (methodType) {
    case 'find':
    case 'exist': {
      if (!keyField) {
        throw new Error(
          `add-table-method with tableMethodType="${methodType}" requires tableKeyField ` +
          `(the primary key field to select on, e.g. tableKeyField="ItemId").`
        );
      }
      const resolvedEdt = resolveFieldEdt(tableName, keyField, db);
      const paramType = resolvedEdt ?? keyField;
      const note = resolvedEdt
        ? undefined
        : `⚠️ Could not resolve the EDT for field "${keyField}" on "${tableName}" from the index — ` +
          `the parameter type defaulted to "${keyField}". Verify it compiles, or pass full sourceCode instead.`;
      const param = `_${bufferVarName(keyField)}`;

      if (methodType === 'find') {
        const source =
          `/// <summary>\n` +
          `/// Finds the <c>${tableName}</c> record for the given ${keyField}.\n` +
          `/// </summary>\n` +
          `/// <param name = "${param}">The ${keyField} value to find.</param>\n` +
          `/// <param name = "_forUpdate">Select the record for update; optional.</param>\n` +
          `/// <returns>The matching <c>${tableName}</c> record; an empty buffer if none exists.</returns>\n` +
          `public static ${tableName} find(${paramType} ${param}, boolean _forUpdate = false)\n` +
          `{\n` +
          `    ${tableName} ${buf};\n` +
          `\n` +
          `    if (${param})\n` +
          `    {\n` +
          `        ${buf}.selectForUpdate(_forUpdate);\n` +
          `\n` +
          `        select firstonly ${buf}\n` +
          `            where ${buf}.${keyField} == ${param};\n` +
          `    }\n` +
          `\n` +
          `    return ${buf};\n` +
          `}`;
        return { methodName: 'find', source, note };
      }

      // exist
      const source =
        `/// <summary>\n` +
        `/// Checks whether a <c>${tableName}</c> record exists for the given ${keyField}.\n` +
        `/// </summary>\n` +
        `/// <param name = "${param}">The ${keyField} value to check.</param>\n` +
        `/// <returns>true if a matching record exists; otherwise false.</returns>\n` +
        `public static boolean exist(${paramType} ${param})\n` +
        `{\n` +
        `    return ${param} &&\n` +
        `        (select firstonly RecId from ${buf}\n` +
        `            where ${buf}.${keyField} == ${param}).RecId != 0;\n` +
        `}`;
      return { methodName: 'exist', source, note };
    }

    case 'findByRecId': {
      const source =
        `/// <summary>\n` +
        `/// Finds the <c>${tableName}</c> record for the given RecId.\n` +
        `/// </summary>\n` +
        `/// <param name = "_recId">The RecId to find.</param>\n` +
        `/// <param name = "_forUpdate">Select the record for update; optional.</param>\n` +
        `/// <returns>The matching <c>${tableName}</c> record; an empty buffer if none exists.</returns>\n` +
        `public static ${tableName} findByRecId(RefRecId _recId, boolean _forUpdate = false)\n` +
        `{\n` +
        `    ${tableName} ${buf};\n` +
        `\n` +
        `    if (_recId)\n` +
        `    {\n` +
        `        ${buf}.selectForUpdate(_forUpdate);\n` +
        `\n` +
        `        select firstonly ${buf}\n` +
        `            where ${buf}.RecId == _recId;\n` +
        `    }\n` +
        `\n` +
        `    return ${buf};\n` +
        `}`;
      return { methodName: 'findByRecId', source };
    }

    case 'validateWrite':
    case 'validateDelete': {
      const source =
        `/// <summary>\n` +
        `/// Validates the record before ${methodType === 'validateWrite' ? 'writing' : 'deletion'}.\n` +
        `/// </summary>\n` +
        `/// <returns>true if the record is valid; otherwise false.</returns>\n` +
        `public boolean ${methodType}()\n` +
        `{\n` +
        `    boolean ret;\n` +
        `\n` +
        `    ret = super();\n` +
        `\n` +
        `    // TODO: add custom ${methodType} validation\n` +
        `\n` +
        `    return ret;\n` +
        `}`;
      return { methodName: methodType, source };
    }

    case 'initValue': {
      const source =
        `/// <summary>\n` +
        `/// Initializes the record with default field values.\n` +
        `/// </summary>\n` +
        `public void initValue()\n` +
        `{\n` +
        `    super();\n` +
        `\n` +
        `    // TODO: set default field values\n` +
        `}`;
      return { methodName: 'initValue', source };
    }

    default: {
      // Exhaustiveness guard — the schema enum should keep this unreachable.
      throw new Error(`Unsupported tableMethodType: ${methodType as string}`);
    }
  }
}

/**
 * Generate an X++ display method stub returning the given EDT/type.
 * Used when add-display-method is called with displayMethodReturnEdt but no
 * explicit sourceCode/methodCode.
 */
export function generateDisplayMethodSource(methodName: string, returnEdt: string): string {
  return (
    `/// <summary>\n` +
    `/// Display method returning <c>${returnEdt}</c>.\n` +
    `/// </summary>\n` +
    `/// <returns>The computed ${returnEdt} value.</returns>\n` +
    `public display ${returnEdt} ${methodName}()\n` +
    `{\n` +
    `    ${returnEdt} ret;\n` +
    `\n` +
    `    // TODO: compute the display value\n` +
    `\n` +
    `    return ret;\n` +
    `}`
  );
}
