/**
 * Up to 1.28 the privileges of duties and the duties of roles had a table each. Opening such
 * an index moves the rows to security_grants, without a re-index.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Database } from '../../src/database/sqlite';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

const oldTables = (extensionColumn: string) => `
  CREATE TABLE IF NOT EXISTS security_duty_privileges (
    id INTEGER PRIMARY KEY AUTOINCREMENT, duty_name TEXT NOT NULL, privilege_name TEXT NOT NULL, model TEXT NOT NULL${extensionColumn});
  CREATE TABLE IF NOT EXISTS security_role_duties (
    id INTEGER PRIMARY KEY AUTOINCREMENT, role_name TEXT NOT NULL, duty_name TEXT NOT NULL, model TEXT NOT NULL${extensionColumn});
  CREATE INDEX IF NOT EXISTS idx_sdp_duty ON security_duty_privileges(duty_name);
`;

let dir: string;
let raw: Database;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-grants-'));
  openIndex();
  raw = new Database(path.join(dir, 'xpp.db'));
});

afterEach(() => {
  raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** What a server does at its start. */
function openIndex(): void {
  new XppSymbolIndex(path.join(dir, 'xpp.db'), path.join(dir, 'labels.db'), { backgroundIndexBuilds: false }).close();
}

const symbol = (name: string, type = 'security-duty', model = 'ContosoCore') =>
  raw
    .prepare('INSERT OR REPLACE INTO symbols (name, type, file_path, model) VALUES (?, ?, ?, ?)')
    .run(name, type, `/${type}/${name}.xml`, model);

const oldTablesLeft = () =>
  raw
    .prepare(
      `SELECT name FROM sqlite_master WHERE name GLOB 'security_duty_*' OR name GLOB 'security_role_*' OR name GLOB 'idx_sdp_*'`,
    )
    .all();
/** `role ContosoClerk > duty ContosoInquire (ContosoExt)`, with the extension behind it if there is one. */
const grants = () =>
  (raw.prepare('SELECT * FROM security_grants ORDER BY id').all() as Array<Record<string, string | null>>).map(
    g =>
      `${g.from_type} ${g.from_name} > ${g.to_type} ${g.to_name} (${g.model})${g.extension_name ? ` ${g.extension_name}` : ''}`,
  );

describe('opening an index with the old grant tables', () => {
  it('moves the rows of 1.28 and drops the tables', () => {
    symbol('ContosoInquire');
    symbol('ContosoClerk', 'security-role');
    raw.exec(`${oldTables('')}
      INSERT INTO security_duty_privileges (duty_name, privilege_name, model) VALUES
        ('ContosoInquire', 'ContosoView', 'ContosoCore'), ('ContosoInquire', 'ContosoPrint', 'ContosoCore');
      INSERT INTO security_role_duties (role_name, duty_name, model) VALUES ('ContosoClerk', 'contosoINQUIRE', 'ContosoCore');
    `);
    openIndex();
    expect(grants()).toEqual([
      'duty ContosoInquire > privilege ContosoView (ContosoCore)',
      'duty ContosoInquire > privilege ContosoPrint (ContosoCore)',
      'role ContosoClerk > duty contosoINQUIRE (ContosoCore)',
    ]);
    expect(oldTablesLeft()).toEqual([]);
    const before = grants();
    openIndex();
    expect(grants()).toEqual(before);
  });

  it('keeps which extension adds a grant, and the other kinds of grants that are there', () => {
    symbol('ContosoClerk', 'security-role');
    symbol('ContosoClerk.ContosoExt', 'security-role-extension', 'ContosoExt');
    raw.exec(`${oldTables(', extension_name TEXT')}
      INSERT INTO security_grants (from_type, from_name, to_type, to_name, model) VALUES
        ('role', 'ContosoClerk', 'privilege', 'ContosoPost', 'ContosoCore');
      INSERT INTO security_role_duties (role_name, duty_name, model, extension_name) VALUES
        ('ContosoClerk', 'ContosoInquire', 'ContosoCore', NULL),
        ('ContosoClerk', 'ContosoMaintain', 'ContosoExt', 'ContosoClerk.ContosoExt');
    `);
    openIndex();
    expect(grants()).toEqual([
      'role ContosoClerk > privilege ContosoPost (ContosoCore)',
      'role ContosoClerk > duty ContosoInquire (ContosoCore)',
      'role ContosoClerk > duty ContosoMaintain (ContosoExt) ContosoClerk.ContosoExt',
    ]);
  });

  it('takes over what 1.28 indexed after the move, unless the duty was indexed again since', () => {
    symbol('ContosoMaintain');
    raw.exec(`INSERT INTO security_grants (from_type, from_name, to_type, to_name, model) VALUES
      ('duty', 'ContosoInquire', 'privilege', 'ContosoBefore', 'ContosoCore'),
      ('duty', 'ContosoMaintain', 'privilege', 'ContosoNewest', 'ContosoCore');`);
    // 1.28 creates its tables again and re-indexes ContosoInquire; the row of ContosoMaintain is older.
    raw.exec(oldTables(''));
    symbol('ContosoInquire');
    raw.exec(`INSERT INTO security_duty_privileges (duty_name, privilege_name, model) VALUES
      ('ContosoInquire', 'ContosoAfter', 'ContosoCore'), ('ContosoMaintain', 'ContosoOutdated', 'ContosoCore');`);
    openIndex();
    expect(grants()).toEqual([
      'duty ContosoMaintain > privilege ContosoNewest (ContosoCore)',
      'duty ContosoInquire > privilege ContosoAfter (ContosoCore)',
    ]);
  });

  it('leaves out the grants of a duty that was deleted since', () => {
    symbol('ContosoInquire', 'security-role');
    raw.exec(`${oldTables('')}
      INSERT INTO security_duty_privileges (duty_name, privilege_name, model) VALUES ('ContosoInquire', 'ContosoView', 'ContosoCore');`);
    openIndex();
    expect(grants()).toEqual([]);
  });

  it('sees two spellings of a model as one', () => {
    raw.exec(`INSERT INTO security_grants (from_type, from_name, to_type, to_name, model) VALUES
      ('duty', 'ContosoInquire', 'privilege', 'ContosoBefore', 'ContosoCore');`);
    symbol('ContosoInquire', 'security-duty', 'contosocore'); // the trigger
    expect(grants()).toEqual([]);
    raw.exec(`${oldTables('')}
      INSERT INTO security_duty_privileges (duty_name, privilege_name, model) VALUES ('ContosoInquire', 'ContosoAfter', 'ContosoCore');`);
    openIndex();
    expect(grants()).toEqual(['duty ContosoInquire > privilege ContosoAfter (ContosoCore)']);
  });

  it('changes nothing when a row cannot be moved, and says what to do', () => {
    symbol('ContosoInquire');
    symbol('ContosoClerk', 'security-role');
    raw.exec(`${oldTables('').replace('duty_name TEXT NOT NULL, model', 'duty_name TEXT, model')}
      INSERT INTO security_duty_privileges (duty_name, privilege_name, model) VALUES ('ContosoInquire', 'ContosoView', 'ContosoCore');
      INSERT INTO security_role_duties (role_name, duty_name, model) VALUES ('ContosoClerk', NULL, 'ContosoCore');
    `);
    expect(openIndex).toThrow(/could not be upgraded.*nothing was changed.*NOT NULL.*Restart/s);
    expect(grants()).toEqual([]);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM security_duty_privileges').get()).toEqual({ n: 1 });
  });
});
