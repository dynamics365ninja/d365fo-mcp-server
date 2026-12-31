/**
 * A duty extension adds privileges to a duty, a role extension adds duties to a role. The
 * replies about access left them out: a menu item reached only through extensions looked
 * as if no role had it, and the bridge said "Used in Duties: none".
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { insertGrant, type SecurityKind } from '../../src/metadata/securityGrantRows';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { XppMetadataParser } from '../../src/metadata/xmlParser';
import { menuItemInfoTool } from '../../src/tools/readers/menuItemInfo';
import { securityArtifactInfoTool } from '../../src/tools/readers/securityArtifactInfo';
import { securityCoverageInfoTool } from '../../src/tools/readers/securityCoverageInfo';

let index: XppSymbolIndex;

const symbol = (name: string, type: string) =>
  index.addSymbol({ name, type: type as any, filePath: `/${type}/${name}.xml`, model: 'ContosoCore' });
const grant = (fromType: SecurityKind, from: string, toType: SecurityKind, to: string, extension: string | null, model = extension ? 'ContosoExt' : 'ContosoCore') => {
  const [sql, ...params] = insertGrant({ fromType, from, toType, to, extension }, model);
  index.db.prepare(sql).run(...params);
};
const dutyGrant = (duty: string, privilege: string, extension: string | null = null) =>
  grant('duty', duty, 'privilege', privilege, extension);
const roleGrant = (role: string, duty: string, extension: string | null = null) =>
  grant('role', role, 'duty', duty, extension);

async function ask(tool: (r: any, c: any) => Promise<any>, args: object, bridge?: object): Promise<string> {
  const result = await tool(
    { method: 'tools/call', params: { name: 'x', arguments: args } },
    { symbolIndex: index, bridge },
  );
  expect(result.isError).toBeFalsy();
  return result.content[0].text;
}
const artifact = (artifactType: string, name: string, bridge?: object) =>
  ask(securityArtifactInfoTool, { artifactType, name }, bridge);

beforeEach(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  symbol('ContosoRentOrder', 'menu-item-display');
  symbol('ContosoRentView', 'security-privilege');
  symbol('ContosoRentInquire', 'security-duty');
  symbol('ContosoRentClerk', 'security-role');
  index.db
    .prepare(
      'INSERT INTO security_privilege_entries (privilege_name, entry_point_name, object_type, access_level, model) VALUES (?, ?, ?, ?, ?)',
    )
    .run('ContosoRentView', 'ContosoRentOrder', 'MenuItemDisplay', 'Read:Allow', 'ContosoCore');
  dutyGrant('ContosoRentInquire', 'ContosoRentView', 'ContosoRentInquire.ContosoExt');
  // Two extensions add the same duty; the names differ in case, as they do in real files.
  roleGrant('ContosoRentClerk', 'ContosoRentInquire', 'ContosoRentClerk.ContosoExt');
  roleGrant('ContosoRentClerk', 'contosoRentINQUIRE', 'ContosoRentClerk.ContosoWarehouse');
  // The same extension name in another model is named once.
  roleGrant('ContosoRentClerk', 'ContosoRentInquire', 'ContosoRentClerk.ContosoExt');
});

afterEach(() => index.close());

const DUTY = 'ContosoRentInquire (from ContosoRentInquire.ContosoExt)';
const ROLE = 'ContosoRentClerk (from ContosoRentClerk.ContosoExt, ContosoRentClerk.ContosoWarehouse)';

describe('grants that extensions add', () => {
  it('are followed from the menu item to the role', async () => {
    const text = await ask(securityCoverageInfoTool, { objectName: 'ContosoRentOrder', objectType: 'menu-item' });
    expect(text).toContain(`→ Duty: ${DUTY} → Role: ${ROLE}\n`);
    expect(text).toContain('Total roles with any access: 1');
    expect(text).toContain('  Roles: ContosoRentClerk\n');
  });

  it('are shown with the menu item', async () => {
    const text = await ask(menuItemInfoTool, { name: 'ContosoRentOrder' });
    expect(text).toContain(`→ Duty: ${DUTY}\n      → Role: ${ROLE}\n`);
  });

  it('are listed once with the privilege, duty and role', async () => {
    expect(await artifact('privilege', 'ContosoRentView')).toContain(`Used in Duties (1):\n  ${DUTY}\n`);
    const duty = await artifact('duty', 'ContosoRentInquire');
    expect(duty).toContain('Privileges (1):\n  • ContosoRentView (from ContosoRentInquire.ContosoExt)');
    expect(duty).toContain(`Assigned to Roles (1):\n  ${ROLE}\n`);
    expect(await artifact('role', 'ContosoRentClerk')).toContain('Duties (1):\n  • ContosoRentInquire (from ');
  });

  it('do not name an extension when the duty or role has the grant itself', async () => {
    dutyGrant('ContosoRentInquire', 'ContosoRentView');
    expect(await artifact('privilege', 'ContosoRentView')).toContain('Used in Duties (1):\n  ContosoRentInquire\n');
  });
});

describe('grants that extensions add, when the bridge answers', () => {
  const bridge = (over: object) => ({ isReady: true, metadataAvailable: true, ...over });
  const privilege = (over: object) =>
    bridge({ readSecurityPrivilege: async (name: string) => ({ name, entryPoints: [], parentDuties: [], ...over }) });

  it('are added to what the bridge read', async () => {
    expect(await artifact('privilege', 'ContosoRentView', privilege({}))).toContain(`Used in Duties (1):\n  ${DUTY}\n`);
    const duty = bridge({
      readSecurityDuty: async (name: string) => ({
        name,
        childPrivileges: [{ name: 'ContosoRentPost' }],
        subDuties: [],
        parentRoles: [],
      }),
    });
    const text = await artifact('duty', 'ContosoRentInquire', duty);
    expect(text).toContain(
      'Privileges (2):\n  • ContosoRentPost\n  • ContosoRentView (from ContosoRentInquire.ContosoExt) → 1 entry point(s): ContosoRentOrder[Read]\n',
    );
    expect(text).toContain(`Assigned to Roles (1):\n  ${ROLE}\n`);
    const role = bridge({
      readSecurityRole: async (name: string) => ({ name, childDuties: [], childPrivileges: [], subRoles: [] }),
    });
    expect(await artifact('role', 'ContosoRentClerk', role)).toContain('Duties (1):\n  • ContosoRentInquire (from ');
  });

  it('are not repeated when the bridge names them too, and an unfinished scan is still said', async () => {
    const known = privilege({ parentDuties: [{ name: 'contosorentinquire' }] });
    expect(await artifact('privilege', 'ContosoRentView', known)).toContain(
      'Used in Duties (1):\n  contosorentinquire\n',
    );
    const unfinished = privilege({ parentDutiesComplete: false });
    expect(await artifact('privilege', 'ContosoRentView', unfinished)).toContain('the duty scan could not complete');
  });
});

describe('the index', () => {
  it('keeps the rows of the duty when its extension in the same model is deleted', () => {
    const file = '/x/ContosoRentInquire.ContosoExt.xml';
    index.addSymbol({
      name: 'ContosoRentInquire.ContosoExt',
      type: 'security-duty-extension',
      parentName: 'ContosoRentInquire',
      filePath: file,
      model: 'ContosoExt',
    });
    grant('duty', 'ContosoRentInquire', 'privilege', 'ContosoRentPost', null, 'ContosoExt');
    index.removeSymbolsByFile(file);
    expect(index.db.prepare("SELECT to_name, extension_name FROM security_grants WHERE from_type = 'duty'").all()).toEqual([
      { to_name: 'ContosoRentPost', extension_name: null },
    ]);
  });

  it('reads the privileges a role extension names, and not as duties', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'role-extension-'));
    try {
      const file = path.join(dir, 'ContosoRentClerk.ContosoExt.xml');
      fs.writeFileSync(
        file,
        '<AxSecurityRoleExtension><Name>ContosoRentClerk.ContosoExt</Name><Duties /><Privileges>' +
          '<AxSecurityPrivilegeReference><Name>ContosoRentView</Name></AxSecurityPrivilegeReference></Privileges></AxSecurityRoleExtension>',
      );
      const { data } = await new XppMetadataParser().parseExtensionFile(file, 'security-role-extension');
      expect(data!.duties).toEqual([]);
      expect(data!.privileges).toEqual(['ContosoRentView']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
