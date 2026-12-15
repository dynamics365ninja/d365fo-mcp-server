/**
 * A privilege's entry point reference has its own <Name> and the <ObjectName> of the
 * menu item or service operation it grants. They usually match, but not always (about one
 * reference in ten in shipped code). The index must store the grant under ObjectName, or a
 * lookup by the menu item's name (security_info coverage, the change-set wiring check)
 * misses the privilege.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The menu placement section reads the machine's real menus: not what this file tests.
vi.mock('../../src/tools/readers/menuPlacement.js', () => ({
  findMenuItemPlacements: vi.fn(async () => ({ placements: [], filesRead: 0, notRead: [] })),
  renderPlacements: vi.fn(() => []),
}));
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { securityChainFromIndex } from '../../src/tools/readers/securityCoverageInfo';
import { menuItemInfoTool } from '../../src/tools/readers/menuItemInfo';
import type { XppServerContext } from '../../src/types/context';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sec-ep-objname-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

async function writePrivilege(root: string, model: string, data: Record<string, unknown>): Promise<void> {
  const dir = path.join(root, model, 'security-privileges');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${data.name}.json`), JSON.stringify({ ...data, model, type: 'security-privilege' }));
}

describe('indexSecurityPrivileges stores the entry point by ObjectName', () => {
  it('keys the grant by the object it points at, not by the reference name', async () => {
    const extracted = path.join(tmpDir, 'extracted');
    await writePrivilege(extracted, 'ContosoCore', {
      name: 'ContosoRecurrenceInvoicePost',
      entryPoints: [
        {
          name: 'ContosoRecurrenceInvoicePostRef',
          objectName: 'ContosoRecurrInvoicePostServiceOperation',
          objectType: 'MenuItemAction',
          accessLevel: 'Invoke:Allow',
        },
      ],
    });

    const index = new XppSymbolIndex(':memory:', ':memory:');
    await index.indexMetadataDirectory(extracted, 'ContosoCore');
    const db = index.getReadDb();

    const rows = db.prepare(
      'SELECT privilege_name, entry_point_name, object_type FROM security_privilege_entries',
    ).all();
    expect(rows).toEqual([
      {
        privilege_name: 'ContosoRecurrenceInvoicePost',
        entry_point_name: 'ContosoRecurrInvoicePostServiceOperation',
        object_type: 'MenuItemAction',
      },
    ]);

    const chain = securityChainFromIndex(db, ['ContosoRecurrInvoicePostServiceOperation']);
    expect(chain.privilegesByEntryPoint.get('ContosoRecurrInvoicePostServiceOperation')?.map(p => p.privilege_name))
      .toEqual(['ContosoRecurrenceInvoicePost']);
    index.close?.();
  });

  it('finds the grant when ObjectName is spelled in another case than the menu item', async () => {
    const extracted = path.join(tmpDir, 'extracted');
    await writePrivilege(extracted, 'ContosoCore', {
      name: 'ContosoCalendarMaintain',
      entryPoints: [
        { name: 'ContosoCalendarBuilder', objectName: 'contosoCalendarBuilder', objectType: 'MenuItemDisplay', accessLevel: 'Read:Allow' },
      ],
    });

    const index = new XppSymbolIndex(':memory:', ':memory:');
    await index.indexMetadataDirectory(extracted, 'ContosoCore');
    const db = index.getReadDb();

    const chain = securityChainFromIndex(db, ['ContosoCalendarBuilder']);
    expect(chain.privilegesByEntryPoint.get('ContosoCalendarBuilder')?.map(p => p.privilege_name))
      .toEqual(['ContosoCalendarMaintain']);

    const plan = db.prepare(
      `EXPLAIN QUERY PLAN SELECT privilege_name FROM security_privilege_entries
       WHERE entry_point_name COLLATE NOCASE IN (?)`,
    ).all('ContosoCalendarBuilder') as Array<{ detail: string }>;
    expect(plan.map(r => r.detail).join(' ')).toContain('idx_spe_entry_nocase');
    index.close?.();
  });

  it('get_object_info on the menu item shows the privilege in its security chain', async () => {
    const extracted = path.join(tmpDir, 'extracted');
    await writePrivilege(extracted, 'ContosoCore', {
      name: 'ContosoCalendarMaintain',
      entryPoints: [
        { name: 'ContosoCalendarBuilderRef', objectName: 'contosoCalendarBuilder', objectType: 'MenuItemDisplay', accessLevel: 'Read:Allow' },
      ],
    });
    const miDir = path.join(extracted, 'ContosoCore', 'menu-item-displays');
    await fs.mkdir(miDir, { recursive: true });
    await fs.writeFile(path.join(miDir, 'ContosoCalendarBuilder.json'), JSON.stringify({
      name: 'ContosoCalendarBuilder', targetObject: 'ContosoCalendarBuilder', targetType: 'Form', type: 'menu-item-display',
    }));

    const index = new XppSymbolIndex(':memory:', ':memory:');
    await index.indexMetadataDirectory(extracted, 'ContosoCore');
    const context = { symbolIndex: index } as unknown as XppServerContext;

    const result = await menuItemInfoTool(
      { method: 'tools/call', params: { name: 'get_menu_item_info', arguments: { name: 'ContosoCalendarBuilder', itemType: 'display' } } },
      context,
    );
    expect((result as any).content[0].text).toContain('Privilege: ContosoCalendarMaintain');
    index.close?.();
  });

  it('falls back to the reference name when a JSON has no objectName', async () => {
    const extracted = path.join(tmpDir, 'extracted');
    await writePrivilege(extracted, 'ContosoCore', {
      name: 'ContosoLogView',
      entryPoints: [{ name: 'ContosoLogForm', objectType: 'MenuItemDisplay', accessLevel: 'Read:Allow' }],
    });

    const index = new XppSymbolIndex(':memory:', ':memory:');
    await index.indexMetadataDirectory(extracted, 'ContosoCore');

    const rows = index.getReadDb().prepare(
      'SELECT entry_point_name FROM security_privilege_entries',
    ).all();
    expect(rows).toEqual([{ entry_point_name: 'ContosoLogForm' }]);
    index.close?.();
  });
});
