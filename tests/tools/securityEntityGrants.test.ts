import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getLabelInfoTool } from '../../src/tools/readers/getLabelInfo';
import { entityStem, privilegeGrants, privilegeGrantsText, privilegesOfEntity } from '../../src/tools/readers/securityEntityGrants';

const grant = (...allowed: string[]) => `<Grant>${allowed.map(a => `<${a}>Allow</${a}>`).join('')}</Grant>`;
const PRIVILEGE = `<AxSecurityPrivilege><Name>ContosoRentMaintain</Name><DataEntityPermissions>
<AxSecurityDataEntityPermission>${grant('Read', 'Update')}<Name>ContosoRentV2Entity</Name></AxSecurityDataEntityPermission>
</DataEntityPermissions><DirectAccessPermissions>
<AxSecurityDataEntityReference>${grant('Read')}<Name>ContosoRentTable</Name></AxSecurityDataEntityReference>
</DirectAccessPermissions><EntryPoints /></AxSecurityPrivilege>`;

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-grants-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function indexWith(files: Record<string, string>) {
  const rows = Object.entries(files).map(([name, xml]) => {
    const file = path.join(dir, 'ContosoExt', 'ContosoExt', 'AxSecurityPrivilege', `${name}.xml`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, xml);
    return { name, type: 'security-privilege', model: 'ContosoExt', file_path: file, filePath: file };
  });
  return {
    prepare: (sql: string) => ({
      all: (...p: unknown[]) => (sql.includes('DISTINCT name')
        ? rows
        : rows.filter(r => p.some(v => String(v).toLowerCase() === r.name.toLowerCase()))),
      get: (...p: unknown[]) => rows.find(r => p.some(v => String(v).toLowerCase() === r.name.toLowerCase())),
    }),
  } as any;
}

describe('grants of a privilege besides entry points', () => {
  it('reads entities and tables with the allowed operations', () => {
    expect(privilegeGrants(PRIVILEGE)).toEqual([
      { kind: 'data entity', name: 'ContosoRentV2Entity', access: 'Read, Update' },
      { kind: 'table', name: 'ContosoRentTable', access: 'Read' },
    ]);
    expect(privilegeGrants('<AxSecurityPrivilege><DataEntityPermissions /></AxSecurityPrivilege>')).toEqual([]);
  });

  it('are shown for the privilege and found from the entity', async () => {
    const db = indexWith({ ContosoRentMaintain: PRIVILEGE, ContosoRentOther: '<AxSecurityPrivilege />' });
    expect(await privilegeGrantsText(db, 'ContosoRentMaintain')).toContain('Data entity permissions (1):\n  ✓ ContosoRentV2Entity  → Read, Update');
    expect(await privilegesOfEntity(db, 'contosorentv2entity')).toEqual({
      privileges: [{ name: 'ContosoRentMaintain', access: 'Read, Update' }], read: 2, stem: 'contosorent', cut: false,
    });
  });

  it('are searched by the name without version and Entity', () => {
    expect(['CustCustomerV3Entity', 'CustGroupEntity', 'CustGroup', 'Entity'].map(entityStem)).toEqual(['CustCustomer', 'CustGroup', 'CustGroup', 'Entity']);
  });
});

describe('labels(action="info") for a label file without labels', () => {
  it('names the file instead of asking for a new index', async () => {
    const file = path.join(dir, 'ContosoExt', 'ContosoExt', 'AxLabelFile', 'LabelResources', 'en-US', 'ContosoExt.en-US.label.txt');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    const symbolIndex = { getLabelFileIds: () => [], getIndexedFilePaths: () => [file], getAllLabelFilePaths: () => [file] };
    const info = async (model: string) =>
      (await getLabelInfoTool({ params: { arguments: { model } } } as any, { symbolIndex } as any)).content[0].text;
    expect(await info('ContosoExt')).toContain(file);
    expect(await info('ContosoExt')).not.toContain('build-database');
    expect(await info('ContosoCore')).toContain('No label files found');
  });
});
