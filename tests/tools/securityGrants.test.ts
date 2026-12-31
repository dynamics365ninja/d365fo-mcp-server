/**
 * A role can name a privilege without a duty in between, and can contain other roles. The
 * replies about access knew neither, so they showed too few roles or none, and the totals
 * counted only the names printed above them.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertGrant, type SecurityKind } from '../../src/metadata/securityGrantRows';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { menuItemInfoTool } from '../../src/tools/readers/menuItemInfo';
import { securityArtifactInfoTool } from '../../src/tools/readers/securityArtifactInfo';
import { securityCoverageInfoTool } from '../../src/tools/readers/securityCoverageInfo';
import { rolesContaining } from '../../src/tools/readers/securityGrants';

let index: XppSymbolIndex;

const symbol = (name: string, type: string, model = 'ContosoCore') =>
  index.addSymbol({ name, type: type as any, filePath: `/${type}/${name}.xml`, model });

/** `grant('role A', 'duty B')`; the extension gives the grant when there is one. */
function grant(from: string, to: string, extension: string | null = null): void {
  const [fromType, fromName] = from.split(' ') as [SecurityKind, string];
  const [toType, toName] = to.split(' ') as [SecurityKind, string];
  const [sql, ...params] = insertGrant({ fromType, from: fromName, toType, to: toName, extension }, 'ContosoCore');
  index.db.prepare(sql).run(...(params as any[]));
}

async function ask(tool: (r: any, c: any) => Promise<any>, args: object, bridge?: object): Promise<string> {
  const result = await tool(
    { method: 'tools/call', params: { name: 'x', arguments: args } },
    { symbolIndex: index, bridge },
  );
  expect(result.isError).toBeFalsy();
  return result.content[0].text;
}
const coverage = () => ask(securityCoverageInfoTool, { objectName: 'ContosoRentOrder', objectType: 'menu-item' });
const artifact = (artifactType: string, name: string, bridge?: object) =>
  ask(securityArtifactInfoTool, { artifactType, name }, bridge);

beforeEach(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  symbol('ContosoRentOrder', 'menu-item-display');
  symbol('ContosoRentView', 'security-privilege');
  symbol('ContosoRentClerk', 'security-role');
  index.db
    .prepare(
      'INSERT INTO security_privilege_entries (privilege_name, entry_point_name, object_type, access_level, model) VALUES (?, ?, ?, ?, ?)',
    )
    .run('ContosoRentView', 'ContosoRentOrder', 'MenuItemDisplay', 'Read:Allow', 'ContosoCore');
});

afterEach(() => index.close());

describe('a role that names the privilege itself', () => {
  it('has access without a duty', async () => {
    grant('role ContosoRentClerk', 'privilege contosoRentVIEW');
    const text = await coverage();
    expect(text).toContain('ContosoRentView [Read:Allow] → Role (direct): ContosoRentClerk\n');
    expect(text).toContain('Total roles with any access: 1\n');
    expect(await ask(menuItemInfoTool, { name: 'ContosoRentOrder' })).toContain(
      '    → Role (direct): ContosoRentClerk\n',
    );
  });

  it('is shown after the roles of a duty, with its extension, and cut after three', async () => {
    grant('duty ContosoRentInquire', 'privilege ContosoRentView', 'ContosoRentInquire.ContosoExt');
    grant('role ContosoRentReader', 'duty ContosoRentInquire', 'ContosoRentReader.ContosoExt');
    for (const n of ['A', 'B', 'C']) grant(`role ContosoRole${n}`, 'privilege ContosoRentView');
    grant('role ContosoRole0', 'privilege ContosoRentView', 'ContosoRole0.ContosoExt');
    expect(await coverage()).toContain(
      '→ Duty: ContosoRentInquire (from ContosoRentInquire.ContosoExt)' +
        ' → Role: ContosoRentReader (from ContosoRentReader.ContosoExt)' +
        '; Role (direct): ContosoRole0 (from ContosoRole0.ContosoExt), ContosoRoleA, ContosoRoleB (+1 more)\n',
    );
  });

  it('is not mixed up with a duty, or a contained role, of the same name', async () => {
    grant('role ContosoRentClerk', 'duty ContosoRentView');
    grant('role ContosoRentClerk', 'role ContosoRentView');
    expect(await coverage()).toContain('Total roles with any access: 0\n');
  });

  it('is shown with the privilege, also when the bridge answers', async () => {
    grant('role ContosoRentClerk', 'privilege ContosoRentView');
    grant('role ContosoRentReader', 'privilege ContosoRentView', 'ContosoRentReader.ContosoExt');
    const roles = 'Directly in Roles (2):\n  ContosoRentClerk, ContosoRentReader (from ContosoRentReader.ContosoExt)\n';
    expect(await artifact('privilege', 'ContosoRentView')).toContain(roles);
    const readSecurityPrivilege = async (name: string) => ({ name, entryPoints: [], parentDuties: [] });
    const bridge = { isReady: true, metadataAvailable: true, readSecurityPrivilege };
    expect(await artifact('privilege', 'ContosoRentView', bridge)).toContain(`Used in Duties: none\n\n${roles}`);
  });
});

describe('the details of a role', () => {
  it('list its privileges and roles, and say that it has no duties', async () => {
    grant('role ContosoRentClerk', 'privilege ContosoRentView');
    grant('role ContosoRentClerk', 'role ContosoRentReader');
    const text = await artifact('role', 'ContosoRentClerk');
    expect(text).toContain(
      'Duties: none\n\nDirect Privileges (1):\n  • ContosoRentView\n\nSub-Roles (1):\n  • ContosoRentReader\n\n' +
        'Total entry points covered: 1\n',
    );
    expect(text).not.toContain('NO DATA');
  });

  it('do not take the rows of an extension for those of the role', async () => {
    grant('role ContosoRentClerk', 'privilege ContosoRentView', 'ContosoRentClerk.ContosoExt');
    expect(await artifact('role', 'ContosoRentClerk')).toContain('Duties: NO DATA');
  });

  it('add the privileges of extensions to what the bridge read, without repeating one', async () => {
    grant('role ContosoRentClerk', 'privilege ContosoRentView');
    grant('role ContosoRentClerk', 'privilege ContosoRentPost', 'ContosoRentClerk.ContosoExt');
    const readSecurityRole = async (name: string) => ({
      name,
      childDuties: [],
      childPrivileges: [{ name: 'ContosoRentView' }],
      subRoles: [],
    });
    const bridge = { isReady: true, metadataAvailable: true, readSecurityRole };
    expect(await artifact('role', 'ContosoRentClerk', bridge)).toContain(
      'Direct Privileges (2):\n  • ContosoRentView → 1 entry point(s): ContosoRentOrder[Read]\n  • ContosoRentPost (from ContosoRentClerk.ContosoExt)\n',
    );
  });
});

describe('roles that contain a role with access', () => {
  it('are named once, on every level, and counted', async () => {
    grant('role ContosoRentClerk', 'privilege ContosoRentView');
    grant('role ContosoRentManager', 'role contosoRentCLERK');
    grant('role ContosoRentLead', 'role ContosoRentClerk');
    grant('role ContosoAdmin', 'role ContosoRentManager');
    grant('role ContosoAdmin', 'role ContosoRentLead');
    const section =
      'Roles that contain these roles (3):\n' +
      '  ContosoRentLead (contains ContosoRentClerk)\n' +
      '  ContosoRentManager (contains ContosoRentClerk)\n' +
      '  ContosoAdmin (contains ContosoRentLead)\n';
    const text = await coverage();
    expect(text).toContain(section);
    expect(text).toContain('Total roles with any access: 4\n');
    expect(await ask(menuItemInfoTool, { name: 'ContosoRentOrder' })).toContain(section);
  });

  it('do not loop when roles contain each other or themselves', () => {
    grant('role ContosoA', 'role ContosoB');
    grant('role ContosoB', 'role ContosoC');
    grant('role ContosoC', 'role ContosoA');
    grant('role ContosoA', 'role ContosoA');
    const db = index.getReadDb();
    expect(rolesContaining(db, ['contosoa']).map(r => r.name)).toEqual(['ContosoC', 'ContosoB']);
    expect(rolesContaining(db, ['ContosoA', 'ContosoB', 'ContosoC'])).toEqual([]);
  });
});

it('the totals count the names that the lines leave out', async () => {
  for (let d = 1; d <= 6; d++) {
    grant(`duty ContosoDuty${d}`, 'privilege ContosoRentView');
    for (let r = 1; r <= 4; r++) grant(`role ContosoRole${d}${r}`, `duty ContosoDuty${d}`);
  }
  grant('role contosoROLE11', 'privilege ContosoRentView');
  const text = await coverage();
  expect(text).toContain('Total duties: 6\n');
  expect(text).toContain('Total roles with any access: 24\n');
});

it('the totals say that changes made in the client are not included', async () => {
  expect(await coverage()).toMatch(/Total roles with any access: 0\n.*From code only: .*Security configuration/s);
});

describe('a version that does not know the table', () => {
  // What 1.28 runs when it re-indexes or deletes a duty or role: it never names security_grants.
  const deleteSymbol = (type: string, name: string) =>
    index.db.prepare('DELETE FROM symbols WHERE file_path COLLATE NOCASE IN (?)').run(`/${type}/${name}.xml`);
  const left = () =>
    (index.db.prepare('SELECT to_name FROM security_grants ORDER BY id').all() as any[]).map(r => r.to_name);

  it('leaves no grants of a role or role extension behind, and keeps those of others', () => {
    symbol('ContosoRentClerk.ContosoExt', 'security-role-extension');
    symbol('ContosoRentClerk', 'security-duty');
    grant('role ContosoRentClerk', 'role ContosoRentReader');
    grant('role ContosoRentClerk', 'privilege ContosoRentView', 'ContosoRentClerk.ContosoExt');
    grant('role ContosoRentManager', 'role ContosoRentClerk');
    deleteSymbol('security-duty', 'ContosoRentClerk');
    expect(left()).toEqual(['ContosoRentReader', 'ContosoRentView', 'ContosoRentClerk']);
    deleteSymbol('security-role', 'ContosoRentClerk');
    expect(left()).toEqual(['ContosoRentView', 'ContosoRentClerk']);
    deleteSymbol('security-role-extension', 'ContosoRentClerk.ContosoExt');
    expect(left()).toEqual(['ContosoRentClerk']);
  });

  it('leaves no grants of a duty or duty extension behind, and keeps those of a role with its name', () => {
    symbol('ContosoRentClerk', 'security-duty');
    symbol('ContosoRentClerk.ContosoExt', 'security-duty-extension');
    grant('duty ContosoRentClerk', 'privilege ContosoRentView');
    grant('duty ContosoRentClerk', 'privilege ContosoRentPost', 'ContosoRentClerk.ContosoExt');
    grant('role ContosoRentClerk', 'duty ContosoRentInquire');
    grant('role ContosoRentClerk', 'duty ContosoRentMaintain', 'ContosoRentClerk.ContosoExt');
    deleteSymbol('security-duty', 'ContosoRentClerk');
    expect(left()).toEqual(['ContosoRentPost', 'ContosoRentInquire', 'ContosoRentMaintain']);
    deleteSymbol('security-duty-extension', 'ContosoRentClerk.ContosoExt');
    expect(left()).toEqual(['ContosoRentInquire', 'ContosoRentMaintain']);
  });

  it.each(['ON', 'OFF'])('leaves none when it replaces the symbol, recursive_triggers %s', setting => {
    index.db.pragma(`recursive_triggers = ${setting}`);
    grant('role ContosoRentClerk', 'role ContosoRentReader');
    grant('role ContosoRentManager', 'role ContosoRentReader');
    symbol('ContosoRentClerk', 'security-role');
    expect(index.db.prepare('SELECT from_name FROM security_grants').all()).toEqual([
      { from_name: 'ContosoRentManager' },
    ]);
  });
});
