/**
 * A reference spelled differently from the object it names (`contosoORDER` for
 * `ContosoOrder`) must not drop out of a tool's answer.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The menu placement section reads the machine's real menus: not what this file tests.
vi.mock('../../src/tools/readers/menuPlacement.js', () => ({
  findMenuItemPlacements: vi.fn(async () => ({ placements: [], filesRead: 0, notRead: [] })),
  renderPlacements: vi.fn(() => []),
}));
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { analyzeExtensionPointsTool } from '../../src/tools/knowledge/analyzeExtensionPoints';
import { findCocExtensionsTool } from '../../src/tools/knowledge/findCocExtensions';
import { menuItemInfoTool } from '../../src/tools/readers/menuItemInfo';
import { securityArtifactInfoTool } from '../../src/tools/readers/securityArtifactInfo';
import { securityChainFromIndex, securityCoverageInfoTool } from '../../src/tools/readers/securityCoverageInfo';
import { getSecurityPolicyInfoTool } from '../../src/tools/readers/securityPolicyInfo';
import { getFormPatternsTool, handleGetFormPatterns } from '../../src/tools/knowledge/getFormPatterns';
import { resolveBestEdt } from '../../src/tools/smart/generateSmartTable';
import { extensionContributes } from '../../src/tools/write/extensionTargets';
import { indexedTableFieldStatus } from '../../src/tools/write/queryFieldOp';
import { resolveXppReferences } from '../../src/tools/write/resolveReferences';
import { resolveEdtRelations } from '../../src/tools/xml/edtRelationResolver';
import type { XppServerContext } from '../../src/types/context';

let index: XppSymbolIndex;
let context: XppServerContext;

beforeEach(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  context = { symbolIndex: index } as unknown as XppServerContext;
  const symbol = index.db.prepare(`INSERT INTO symbols (name, type, file_path, model) VALUES (?, ?, ?, 'ContosoCore')`);
  for (const [name, type] of [
    ['ContosoOrder', 'class'],
    ['ContosoOrderItem', 'menu-item-display'],
    ['ContosoView', 'security-privilege'],
    ['ContosoDuty', 'security-duty'],
    ['ContosoRole', 'security-role'],
  ])
    symbol.run(name, type, `${name}.xml`);
  // Each reference differs in case from the object it names.
  index.db.exec(`
    INSERT INTO extension_metadata (extension_name, extension_type, base_object_name, added_methods, coc_methods, model) VALUES
      ('ContosoOrderA_Extension', 'class-extension', 'ContosoOrder', '["parmA"]', '["run"]', 'ContosoExt'),
      ('ContosoOrderB_Extension', 'class-extension', 'contosoORDER', '["parmB"]', '["validate"]', 'ContosoExt');
    INSERT INTO menu_item_targets (menu_item_name, menu_item_type, target_object, model) VALUES ('ContosoOrderItem', 'display', 'contosoORDER', 'ContosoCore');
    INSERT INTO security_privilege_entries (privilege_name, entry_point_name, object_type, access_level, model)
      VALUES ('ContosoView', 'contosoORDERitem', 'MenuItemDisplay', 'Read:Allow', 'ContosoCore');
    INSERT INTO security_duty_privileges (duty_name, privilege_name, model) VALUES ('ContosoDuty', 'contosoVIEW', 'ContosoCore');
    INSERT INTO security_role_duties (role_name, duty_name, model) VALUES ('ContosoRole', 'contosoDUTY', 'ContosoCore');
  `);
});

afterEach(() => index.close());

type Tool = (request: never, context: XppServerContext) => Promise<unknown>;
async function ask(tool: Tool, args: Record<string, unknown>): Promise<string> {
  const result = await tool({ method: 'tools/call', params: { name: 'x', arguments: args } } as never, context);
  return (result as { content: Array<{ text: string }> }).content[0].text;
}

describe('references that differ from the object only in case', () => {
  it('extension points list every extension', async () => {
    const text = await ask(analyzeExtensionPointsTool as Tool, {
      objectName: 'ContosoOrder',
      showExistingExtensions: true,
    });
    expect(text).toContain('Existing extensions (2)');
    expect(text).toContain('ContosoOrderB_Extension');
  });

  it('the CoC search lists every extension without the bridge', async () => {
    const text = await ask(findCocExtensionsTool as Tool, { className: 'ContosoOrder' });
    expect(text).toContain('ContosoOrderA_Extension');
    expect(text).toContain('ContosoOrderB_Extension');
  });

  it('a method added by such an extension exists for the X++ checks', () => {
    expect(extensionContributes(index.getReadDb(), 'ContosoOrder', 'parmB')).toBe(true);
    expect(extensionContributes(index.getReadDb(), 'ContosoOrder', 'parmC')).toBe(false);
  });

  it('a menu item shows its duty and role', async () => {
    const text = await ask(menuItemInfoTool as Tool, { name: 'ContosoOrderItem' });
    expect(text).toMatch(/ContosoView/);
    expect(text).toMatch(/ContosoDuty/i);
    expect(text).toMatch(/ContosoRole/);
  });

  it('coverage follows menu item, privilege, duty and role', async () => {
    const text = await ask(securityCoverageInfoTool as Tool, { objectName: 'ContosoOrder' });
    expect(text).toContain('Exposed via 1 menu item(s)');
    expect(text).toMatch(/ContosoView.*ContosoDuty.*ContosoRole/s);
  });

  it('the security chain is keyed by the spellings the caller gave', () => {
    // The wiring check passes names it read from disk.
    const chain = securityChainFromIndex(index.getReadDb(), ['CONTOSOORDERITEM'], {
      privileges: ['CONTOSOVIEW'],
      duties: ['CONTOSODUTY'],
    });
    expect(chain.privilegesByEntryPoint.get('CONTOSOORDERITEM')).toHaveLength(1);
    expect(chain.dutiesByPrivilege.get('CONTOSOVIEW')).toEqual([{ name: 'ContosoDuty', extensions: [] }]);
    expect(chain.rolesByDuty.get('CONTOSODUTY')).toEqual([{ name: 'ContosoRole', extensions: [] }]);
  });

  it('a duty known under two spellings has its roles under both', () => {
    // One spelling from the index, one from disk.
    const chain = securityChainFromIndex(index.getReadDb(), ['ContosoOrderItem'], { duties: ['CONTOSODUTY'] });
    expect(chain.rolesByDuty.get('ContosoDuty')).toEqual([{ name: 'ContosoRole', extensions: [] }]);
    expect(chain.rolesByDuty.get('CONTOSODUTY')).toEqual([{ name: 'ContosoRole', extensions: [] }]);
  });

  it('a privilege shows its duty', async () => {
    expect(await ask(securityArtifactInfoTool as Tool, { name: 'ContosoView', artifactType: 'privilege' })).toContain(
      'ContosoDuty',
    );
  });

  it('a duty shows its role and the entry points of its privileges', async () => {
    const text = await ask(securityArtifactInfoTool as Tool, {
      name: 'ContosoDuty',
      artifactType: 'duty',
      includeChain: true,
    });
    expect(text).toContain('ContosoRole');
    expect(text).toContain('1 entry points');
  });

  it('a role shows the privileges of its duties', async () => {
    const text = await ask(securityArtifactInfoTool as Tool, {
      name: 'ContosoRole',
      artifactType: 'role',
      includeChain: true,
    });
    expect(text).toContain('1 privilege(s)');
    expect(text).toContain('Total entry points covered: 1');
  });

  describe('single lookups', () => {
    beforeEach(() => {
      index.db.exec(`
        INSERT INTO symbols (name, type, file_path, model) VALUES ('ContosoTable', 'table', 'ContosoTable.xml', 'ContosoCore');
        INSERT INTO symbols (name, type, parent_name, file_path, model) VALUES ('Own', 'field', 'ContosoTable', 'ContosoTable.xml', 'ContosoCore');
        INSERT INTO form_datasources (form_name, datasource_name, table_name, model) VALUES ('ContosoTableForm', 'Ds', 'contosoTABLE', 'ContosoCore');
        INSERT INTO edt_metadata (edt_name, reference_table, model) VALUES ('ContosoTableId', 'ContosoTable', 'ContosoCore');
        INSERT INTO extension_metadata (extension_name, extension_type, base_object_name, added_fields, model)
          VALUES ('contosoTABLE.Extension', 'table-extension', 'contosoTABLE', '["Added"]', 'ContosoExt');
        INSERT INTO security_policies (policy_name, primary_table, model) VALUES ('ContosoPolicy', 'contosoTABLE', 'ContosoCore');
        INSERT INTO menu_item_targets (menu_item_name, menu_item_type, target_object, model) VALUES ('ContosoTargetOnly', 'display', 'ContosoTableForm', 'ContosoCore');
      `);
    });

    it('forms that use a table', async () => {
      const result = await handleGetFormPatterns({ tableName: 'ContosoTable' }, index);
      expect(result.content[0].text).toContain('ContosoTableForm');
    });

    it('forms on the same table in a pattern recommendation', async () => {
      const text = await ask(getFormPatternsTool as Tool, {
        recommend: { purpose: 'setup', tableName: 'ContosoTable' },
      });
      expect(text).toMatch(/Forms already using.*ContosoTableForm/);
    });

    it('the relation of an EDT', async () => {
      expect(await resolveEdtRelations(['contosoTABLEid'], index.getReadDb())).toMatchObject({
        contosoTABLEid: { table: 'ContosoTable' },
      });
    });

    it('an EDT named like a field', () => {
      expect(resolveBestEdt('contosoTABLEid', index.getReadDb())).toBe('ContosoTableId');
    });

    it('a field that a table extension adds', () => {
      expect(indexedTableFieldStatus(index.getReadDb(), 'ContosoTable', 'Added')).toBe('yes');
      expect(indexedTableFieldStatus(index.getReadDb(), 'ContosoTable', 'Missing')).toBe('no');
    });

    it('a security policy', async () => {
      expect(await ask(getSecurityPolicyInfoTool as Tool, { policyName: 'CONTOSOpolicy' })).toContain('ContosoPolicy');
    });

    it('a menu item in X++ code', () => {
      const unknown = (name: string) =>
        resolveXppReferences(`class ContosoRun { void run() { str s = menuItemDisplayStr(${name}); } }`, {
          db: index.getReadDb(),
          getLabelById: () => [],
        } as never).violations.map(v => v.identifier);
      expect(unknown('CONTOSOtargetonly')).toEqual([]);
      expect(unknown('ContosoNoSuchItem')).toHaveLength(1);
    });
  });
});
