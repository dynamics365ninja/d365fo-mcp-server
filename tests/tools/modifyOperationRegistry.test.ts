/**
 * The modify operation registry (src/tools/write/ops/).
 *
 * The table operations moved out of modifyD365File.ts's switch into
 * write/ops/table/, each as `{ name, spec, run }`, and their parameter specs moved
 * with them; the enum, method, security and form control operations followed into
 * write/ops/enum/, write/ops/methods/, write/ops/security/ and write/ops/form/.
 * Nothing a caller sees was meant to change, so this pins it:
 *
 *   - the published op-spec text of every moved operation (the error-path
 *     renderOpSpec and get_knowledge(kind="op-spec")) and the op-spec index, in a
 *     file snapshot per family taken BEFORE that family moved. A deliberate change
 *     to one of these specs updates the snapshot with `vitest -u`, the same as any
 *     other snapshot.
 *   - the order of the published operation list, which the moved specs are
 *     spliced back into in place.
 *   - that the registry and the spec table agree on names and spec objects.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { D365FO_FILE_OP_SPECS, renderOpSpec } from '../../src/tools/specs/d365foFileOpSpecs';
import { lookupOpSpec, renderOpSpecIndex } from '../../src/tools/specs/opSpecs';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';
import { ModifyD365FileArgsSchema } from '../../src/tools/write/modifyD365File';
import { MODIFY_OPERATIONS, TYPED_MODIFY_OPERATIONS, typedModifyOperation } from '../../src/tools/write/ops/registry';

const TABLE_OPERATION_NAMES = [
  'add-field', 'modify-field', 'rename-field', 'remove-field', 'replace-all-fields',
  'add-index', 'modify-index', 'remove-index', 'add-full-text-index', 'remove-full-text-index',
  'add-table-mapping', 'remove-table-mapping',
  'add-relation', 'remove-relation', 'add-delete-action', 'remove-delete-action',
  'add-field-group', 'remove-field-group', 'remove-field-from-field-group', 'add-field-to-field-group',
  'add-field-modification',
];
const METHOD_OPERATION_NAMES = [
  'add-method', 'remove-method', 'replace-code', 'add-display-method', 'add-table-method',
];
const ENUM_OPERATION_NAMES = ['add-enum-value', 'modify-enum-value', 'remove-enum-value'];

const SECURITY_OPERATION_NAMES = [
  'add-entry-point', 'remove-entry-point', 'add-data-entity-permission',
  'add-duty', 'remove-duty', 'add-privilege', 'remove-privilege',
];
const SERVICE_OPERATION_NAMES = [
  'add-service-operation', 'remove-service-operation',
];
const MENU_OPERATION_NAMES = ['remove-menu-element'];
const FORM_OPERATION_NAMES = [
  'add-control', 'rename-control', 'remove-control', 'move-control', 'wrap-controls', 'add-part', 'remove-part',
];

/** The published op-spec text of `ops`, plus the operation order and the op-spec index. */
function renderPublishedSpecs(ops: string[]): string {
  const parts: string[] = [
    '## operation order',
    Object.keys(D365FO_FILE_OP_SPECS).join('\n'),
    '',
    '## op-spec index',
    renderOpSpecIndex(),
    '',
  ];
  for (const op of ops) {
    // renderOpSpec renders everything in the spec except mutationOneOf, so that
    // one is added; get_knowledge(kind="op-spec") returns renderOpSpec verbatim.
    expect(lookupOpSpec(op)).toBe(renderOpSpec(op));
    parts.push(
      `## ${op}`,
      renderOpSpec(op),
      `mutationOneOf: ${JSON.stringify(D365FO_FILE_OP_SPECS[op].mutationOneOf ?? null)}`,
      '',
    );
  }
  return parts.join('\n');
}

describe('modify operation registry', () => {
  it('publishes the same op-spec text for every table operation', async () => {
    await expect(renderPublishedSpecs(TABLE_OPERATION_NAMES)).toMatchFileSnapshot('./__snapshots__/modifyOperationRegistry.tableOpSpecs.txt');
  });

  it('publishes the same op-spec text for every security operation', async () => {
    await expect(renderPublishedSpecs(SECURITY_OPERATION_NAMES)).toMatchFileSnapshot('./__snapshots__/modifyOperationRegistry.securityOpSpecs.txt');
  });

  it('publishes the same op-spec text for every form operation', async () => {
    await expect(renderPublishedSpecs(FORM_OPERATION_NAMES)).toMatchFileSnapshot('./__snapshots__/modifyOperationRegistry.formOpSpecs.txt');
  });

  it('publishes the same op-spec text for every service operation', async () => {
    await expect(renderPublishedSpecs(SERVICE_OPERATION_NAMES)).toMatchFileSnapshot('./__snapshots__/modifyOperationRegistry.serviceOpSpecs.txt');
  });

  it('registers exactly the moved operations, each with the spec D365FO_FILE_OP_SPECS publishes', () => {
    expect([...MODIFY_OPERATIONS.keys()]).toEqual([...TABLE_OPERATION_NAMES, ...ENUM_OPERATION_NAMES, ...METHOD_OPERATION_NAMES, ...SECURITY_OPERATION_NAMES, ...FORM_OPERATION_NAMES, ...SERVICE_OPERATION_NAMES, ...MENU_OPERATION_NAMES]);
    for (const [name, op] of MODIFY_OPERATIONS) {
      expect(op.name).toBe(name);
      expect(op.spec, name).toBe(D365FO_FILE_OP_SPECS[name]);
    }
  });

  it('registers the query-extension operations by object type, each with its published spec', () => {
    const ops = TYPED_MODIFY_OPERATIONS.get('query-extension')!;
    expect([...ops.keys()]).toEqual(['add-data-source', 'add-query-field', 'add-query-range']);
    for (const [name, op] of ops) {
      expect(op.name).toBe(name);
      expect(op.spec, name).toBe(D365FO_FILE_OP_SPECS[name]);
      expect(typedModifyOperation('query-extension', name)).toBe(op);
    }
    // The same names on every other object type stay with their switch arms.
    expect(typedModifyOperation('form-extension', 'add-data-source')).toBeUndefined();
    expect(typedModifyOperation('query', 'add-query-field')).toBeUndefined();
  });

  it('validates, publishes and documents the same operations', () => {
    // modify-index was published, documented and registered but missing from the argument
    // schema, so every call to it was refused while the writer's own tests passed.
    const accepted = [...ModifyD365FileArgsSchema.shape.operation.options].sort();
    expect([...d365foFileTool.inputSchema.properties.operation.enum].sort()).toEqual(accepted);
    expect(Object.keys(D365FO_FILE_OP_SPECS).sort()).toEqual(accepted);
  });

  it('validates every parameter an op-spec documents', () => {
    const declared = new Set(Object.keys(ModifyD365FileArgsSchema.shape));
    const undeclared = Object.entries(D365FO_FILE_OP_SPECS)
      .flatMap(([op, s]) => [...s.required, ...s.optional].filter(p => !declared.has(p)).map(p => `${op}.${p}`));
    expect(undeclared).toEqual([]);
  });

  it('leaves no switch arm for a registered operation', () => {
    // The registry is reached from the switch's default arm, so an arm left behind
    // (or added back) for the same name would silently win over the module.
    const src = readFileSync('src/tools/write/modifyD365File.ts', 'utf8');
    const shadowed = [...MODIFY_OPERATIONS.keys()].filter(name => src.includes(`case '${name}':`));
    expect(shadowed).toEqual([]);
  });
});

describe('modify operation registry: enum operations', () => {
  it('publishes the same op-spec text for every enum operation', async () => {
    const parts: string[] = [];
    for (const op of ENUM_OPERATION_NAMES) {
      expect(lookupOpSpec(op)).toBe(renderOpSpec(op));
      parts.push(
        `## ${op}`,
        renderOpSpec(op),
        `mutationOneOf: ${JSON.stringify(D365FO_FILE_OP_SPECS[op].mutationOneOf ?? null)}`,
        '',
      );
    }
    await expect(parts.join('\n')).toMatchFileSnapshot('./__snapshots__/modifyOperationRegistry.enumOpSpecs.txt');
  });
});

describe('modify operation registry: method operations', () => {
  it('publishes the same op-spec text for every method operation', async () => {
    const parts: string[] = [];
    for (const op of METHOD_OPERATION_NAMES) {
      expect(lookupOpSpec(op)).toBe(renderOpSpec(op));
      parts.push(
        `## ${op}`,
        renderOpSpec(op),
        `mutationOneOf: ${JSON.stringify(D365FO_FILE_OP_SPECS[op].mutationOneOf ?? null)}`,
        '',
      );
    }
    await expect(parts.join('\n')).toMatchFileSnapshot('./__snapshots__/modifyOperationRegistry.methodOpSpecs.txt');
  });
});
