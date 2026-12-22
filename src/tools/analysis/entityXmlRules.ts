/**
 * Static checks for data-entity metadata whose failures show only when data is
 * imported through DMF or OData (#1285): no build error and no BP rule catches
 * them, and each is decidable from one XML document.
 *
 *   ENT001  AxDataEntityView child data source with UseRelations=Yes and no
 *           <Relations> of its own (the generated saveDataSources() can leave it out)
 *   XML011  Staging table (name contains Staging; DefinitionGroup + ExecutionId fields)
 *           whose alternate key contains ExecutionId but not DefinitionGroup
 *
 * Both are warnings, not errors: shipped Microsoft metadata contains the ENT001
 * shape on writable DMF entities that import correctly, so the rule can only point
 * at a place worth checking, never prove a defect.
 */
import { parseNodes, firstChild, textValueOf, type XmlNode } from '../../utils/xmlNodeTree.js';

export interface EntityRuleViolation {
  rule: string;
  severity: 'error' | 'warning';
  line?: number;
  excerpt: string;
  fix: string;
}

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

function childrenNamed(n: XmlNode | undefined, name: string): XmlNode[] {
  return n ? n.children.filter(c => c.name === name) : [];
}

/** ENT001 — child data source UseRelations=Yes with an empty <Relations>. */
export function checkEntityChildRelations(code: string): EntityRuleViolation[] {
  if (!code.includes('<AxDataEntityView')) return [];
  const root = parseNodes(code);
  if (!root || root.name !== 'AxDataEntityView') return [];
  const view = firstChild(root, 'ViewMetadata');
  const rootDs = firstChild(firstChild(view ?? root, 'DataSources') ?? root, 'AxQuerySimpleRootDataSource');
  if (!view || !rootDs) return [];

  const out: EntityRuleViolation[] = [];
  const walk = (ds: XmlNode): void => {
    for (const child of childrenNamed(firstChild(ds, 'DataSources'), 'AxQuerySimpleEmbeddedDataSource')) {
      const use = firstChild(child, 'UseRelations');
      const rels = childrenNamed(firstChild(child, 'Relations'), 'AxQuerySimpleDataSourceRelation');
      if (use && textValueOf(code, use) === 'Yes' && rels.length === 0) {
        const name = textValueOf(code, firstChild(child, 'Name') ?? use);
        const table = textValueOf(code, firstChild(child, 'Table') ?? use);
        out.push({
          rule: 'ENT001',
          severity: 'warning',
          line: lineNumber(code, child.start),
          excerpt: `data source "${name}" (${table}): <UseRelations>Yes</UseRelations> with no <Relations>`,
          fix:
            'The compiler can fail to build a static path for this child, and the generated ' +
            'saveDataSources() then leaves it out: an import reports Completed and writes only the ' +
            'root. Add an explicit <AxQuerySimpleDataSourceRelation> joining it to its parent, or ' +
            'confirm a table relation exists and that a test import writes this child. Some shipped ' +
            'entities use this shape and import correctly, so this is advice, not a proof.',
        });
      }
      walk(child);
    }
  };
  walk(rootDs);
  return out;
}

/** XML011 — staging table whose alternate key is not scoped by DefinitionGroup. */
export function checkStagingAlternateKey(code: string): EntityRuleViolation[] {
  if (!code.includes('<AxTable>') && !/<AxTable[\s>]/.test(code)) return [];
  const root = parseNodes(code);
  if (!root || root.name !== 'AxTable') return [];
  const fields = childrenNamed(firstChild(root, 'Fields'), 'AxTableField')
    .map(f => textValueOf(code, firstChild(f, 'Name') ?? f));
  if (!fields.includes('DefinitionGroup') || !fields.includes('ExecutionId')) return [];
  if (!/Staging/.test(textValueOf(code, firstChild(root, 'Name') ?? root))) return [];

  const out: EntityRuleViolation[] = [];
  for (const idx of childrenNamed(firstChild(root, 'Indexes'), 'AxTableIndex')) {
    const alt = firstChild(idx, 'AlternateKey');
    if (!alt || textValueOf(code, alt) !== 'Yes') continue;
    const cols = childrenNamed(firstChild(idx, 'Fields'), 'AxTableIndexField')
      .map(f => textValueOf(code, firstChild(f, 'DataField') ?? f));
    // Only the shape that is wrong by construction: ExecutionId without DefinitionGroup. A key of
    // exactly (DefinitionGroup, ExecutionId) is how shipped single-row parameter entities are
    // staged (114 of them), so it cannot be called a defect without seeing the entity.
    if (!cols.includes('ExecutionId') || cols.includes('DefinitionGroup')) continue;
    out.push({
      rule: 'XML011',
      severity: 'warning',
      line: lineNumber(code, idx.start),
      excerpt: `staging index "${textValueOf(code, firstChild(idx, 'Name') ?? idx)}": alternate key (${cols.join(', ')})`,
      fix:
        'A staging table holds many rows per execution, so its alternate key must include ' +
        'DefinitionGroup and the entity key fields: with ExecutionId alone only one row per execution can exist and every ' +
        'row after the first fails with "The record already exists", although the source has no ' +
        'duplicates. Use DefinitionGroup, ExecutionId, <entity key fields>, as ' +
        'SalesOrderLineV2Staging does.',
    });
  }
  return out;
}

/** ENT002 — data entity with no class declaration in <SourceCode>. */
export function checkEntityDeclaration(code: string): EntityRuleViolation[] {
  if (!code.includes('<AxDataEntityView')) return [];
  const root = parseNodes(code);
  if (!root || root.name !== 'AxDataEntityView') return [];
  const decl = firstChild(firstChild(root, 'SourceCode') ?? root, 'Declaration');
  if (decl && /\bclass\b/.test(textValueOf(code, decl))) return [];
  const name = textValueOf(code, firstChild(root, 'Name') ?? root) || '<entity>';
  return [{
    rule: 'ENT002',
    severity: 'error',
    line: lineNumber(code, (decl ?? firstChild(root, 'SourceCode') ?? root).start),
    excerpt: `data entity "${name}": ${decl ? 'empty <Declaration>' : 'no <SourceCode><Declaration>'}`,
    fix:
      'A data entity is a class as well as a view: the compiler builds its methods, ' +
      'its DMF and OData code and every CoC on it from that declaration, and none of the ' +
      '5,995 shipped entities is without one. Add, as the first child of <SourceCode>, ' +
      `<Declaration><![CDATA[\npublic class ${name} extends common\n{\n}\n]]></Declaration>.`,
  }];
}

const lc = (s: string) => s.toLowerCase();
const SYSTEM_KEY_FIELDS = new Set(['dataareaid', 'recid', 'partition']);

/** The staging table an entity names, or undefined when it has none. */
export function entityStagingTableName(code: string): string | undefined {
  if (!code.includes('<AxDataEntityView')) return undefined;
  const m = /<DataManagementStagingTable>\s*([A-Za-z_][A-Za-z0-9_]*)\s*<\/DataManagementStagingTable>/.exec(code);
  return m?.[1];
}

/**
 * XML012 — the staging table of a DMF entity has no alternate key that holds the
 * entity key fields.
 *
 * Read from the entity, because only the entity says which fields are its key; the
 * staging table is passed in (from disk or by the caller). A staging key of
 * (DefinitionGroup, ExecutionId) is right for a single-row parameter entity, whose
 * entity key is empty or a constant field, so the rule compares against the entity
 * key and does not guess from the staging table alone.
 */
export function checkStagingKeyCoversEntityKey(entityXml: string, stagingXml: string): EntityRuleViolation[] {
  const entity = parseNodes(entityXml);
  if (!entity || entity.name !== 'AxDataEntityView') return [];
  const staging = parseNodes(stagingXml);
  if (!staging || staging.name !== 'AxTable') return [];

  // A parameters entity stages one row per execution: (DefinitionGroup, ExecutionId) is its key.
  const category = firstChild(entity, 'EntityCategory');
  if (category && textValueOf(entityXml, category) === 'Parameters') return [];
  const keys = childrenNamed(firstChild(entity, 'Keys'), 'AxDataEntityViewKey');
  const pkName = textValueOf(entityXml, firstChild(entity, 'PrimaryKey') ?? entity);
  const pk = keys.find(k => lc(textValueOf(entityXml, firstChild(k, 'Name') ?? k)) === lc(pkName)) ?? keys[0];
  if (!pk) return [];
  const keyFields = childrenNamed(firstChild(pk, 'Fields'), 'AxDataEntityViewKeyField')
    .map(f => textValueOf(entityXml, firstChild(f, 'DataField') ?? f))
    // The system fields: a staging row is already scoped to a company by DMF, and an entity
    // keyed on RecId stages new rows that have no RecId yet (shipped entities do both).
    .filter(f => f && !SYSTEM_KEY_FIELDS.has(lc(f)));
  if (keyFields.length === 0) return [];

  const altKeys = childrenNamed(firstChild(staging, 'Indexes'), 'AxTableIndex')
    .filter(idx => textValueOf(stagingXml, firstChild(idx, 'AlternateKey') ?? idx) === 'Yes')
    .map(idx => ({
      name: textValueOf(stagingXml, firstChild(idx, 'Name') ?? idx),
      cols: childrenNamed(firstChild(idx, 'Fields'), 'AxTableIndexField')
        .map(f => textValueOf(stagingXml, firstChild(f, 'DataField') ?? f)),
    }));
  if (altKeys.length === 0) return [];
  const covers = (cols: string[]) => {
    const have = new Set(cols.map(lc));
    return keyFields.every(f => have.has(lc(f)));
  };
  if (altKeys.some(k => covers(k.cols))) return [];

  const stagingName = textValueOf(stagingXml, firstChild(staging, 'Name') ?? staging);
  const shown = altKeys[0];
  const missing = keyFields.filter(f => !shown.cols.map(lc).includes(lc(f)));
  const stagingTag = firstChild(entity, 'DataManagementStagingTable');
  return [{
    rule: 'XML012',
    severity: 'warning',
    line: lineNumber(entityXml, (stagingTag ?? pk).start),
    excerpt:
      `staging table "${stagingName}": alternate key "${shown.name}" (${shown.cols.join(', ')}) ` +
      `lacks entity key field(s) ${missing.join(', ')}`,
    fix:
      'DMF writes one staging row per source row and the staging alternate key decides which rows ' +
      'are duplicates. A key without the entity key fields lets two different records collide ' +
      '("The record already exists") or merges them. Make the staging alternate key ' +
      `DefinitionGroup, ExecutionId, ${keyFields.join(', ')}, as SalesOrderLineV2Staging does, ` +
      'or regenerate the staging table from the entity.',
  }];
}
