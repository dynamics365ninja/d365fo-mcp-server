import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { settingByPath } from '../../src/config/settings.js';
import { DEFAULT_BLOCKED_DATA, parseBlockedData, resolveAxDbConfig } from '../../src/config/axdbSql.js';
import { loadEnv } from '../../src/utils/loadEnv.js';

afterEach(() => vi.unstubAllEnvs());
describe('optional AxDB configuration', () => {
  it('does not assume localhost when SQL was skipped', () => {
    expect(resolveAxDbConfig({})).toBeUndefined();
    expect(resolveAxDbConfig({ D365FO_SQL_ENABLED: 'true', D365FO_SQL_SERVER: ' ' })).toBeUndefined();
    expect(resolveAxDbConfig({ D365FO_SQL_ENABLED: 'false', D365FO_SQL_SERVER: 'localhost' })).toBeUndefined();
    expect(settingByPath('sql.server')?.default).toBeUndefined();
  });
  it('uses Windows auth and explicit instance with bounded defaults', () => {
    expect(resolveAxDbConfig({ D365FO_SQL_ENABLED: 'true', D365FO_SQL_SERVER: 'localhost\\DEV' })).toEqual({
      server: 'localhost\\DEV', database: 'AxDB', trustServerCertificate: false,
      commandTimeoutSeconds: 30, maxRows: 100, blockedData: DEFAULT_BLOCKED_DATA,
    });
    expect(() => resolveAxDbConfig({ D365FO_SQL_ENABLED: 'true', D365FO_SQL_SERVER: 'localhost', D365FO_SQL_MAX_ROWS: '0' })).toThrow();
  });
  it('blocks sensitive tables by default and only `none` switches that off', () => {
    for (const blank of [undefined, '', ' , ']) expect(parseBlockedData(blank)).toEqual(DEFAULT_BLOCKED_DATA);
    expect(parseBlockedData(DEFAULT_BLOCKED_DATA.join(','))).toEqual(DEFAULT_BLOCKED_DATA);
    expect(settingByPath('sql.blockedData')?.default).toEqual(['default']);
    expect(parseBlockedData('None')).toEqual([]);
    expect(parseBlockedData(' CONTOSO*, ContosoTable.Secret* ')).toEqual(['CONTOSO*', 'CONTOSOTABLE.SECRET*']);
    for (const bad of ['A.B.C', 'A.', 'dbo.[T]', 'A B', 'none,CUSTTABLE', 'default,none']) expect(() => parseBlockedData(bad), bad).toThrow('sql.blockedData');
  });
  it('adds to the default list or takes one entry off it, without copying it', () => {
    expect(parseBlockedData('default')).toEqual(DEFAULT_BLOCKED_DATA);
    expect(parseBlockedData('Default, CONTOSO*')).toEqual([...DEFAULT_BLOCKED_DATA, 'CONTOSO*']);
    expect(parseBlockedData('-*.*email,default')).toEqual(DEFAULT_BLOCKED_DATA.filter(e => e !== '*.*EMAIL'));
    // An entry that removes nothing, or everything, is a mistake and must not pass for a choice.
    for (const bad of ['-*.*EMAIL', 'default,-CONTOSO*', 'default,-SALESTABLE.EMAIL', 'default,-none', 'CONTOSO*,-CONTOSO*'])
      expect(() => parseBlockedData(bad), bad).toThrow('sql.blockedData');
  });
  it('covers sensitive standard data by default and leaves names and transactions readable', () => {
    const pattern = (name: string) => new RegExp(`^${name.replace(/\*/g, '.*')}$`);
    const blocks = (table: string, column: string) => DEFAULT_BLOCKED_DATA.some(entry => {
      const [t, c] = entry.split('.');
      return pattern(t).test(table) && (c === undefined || pattern(c).test(column));
    });
    for (const [table, column] of [
      ['VENDBANKACCOUNT', 'ACCOUNTNUM'], ['BANKACCOUNTTABLE', 'IBAN'], ['CREDITCARDCUST', 'CARDNUMBER'], ['RETAILTRANSACTIONPAYMENTTRANS', 'CARDORACCOUNT'],
      ['HCMPERSONIDENTIFICATIONNUMBER', 'PERSONIDENTIFICATIONNUMBER'], ['VENDTABLE', 'TAX1099REGNUM'], ['CUSTTABLE', 'PASSPORTNO_HU'], ['CUSTTABLE', 'CURP_MX'], ['VENDVENDORV2STAGING', 'TAX1099FEDERALTAXID'],
      ['HCMPERSONPRIVATEDETAILS', 'BIRTHDATE'], ['DIRPARTYTABLE', 'BIRTHYEAR'], ['DIRPARTYTABLE', 'DEL_BIRTHDATE'], ['HCMPERSONDETAILS', 'VETERANSTATUS'],
      ['HCMEMERGENCYCONTACTRELATIONSHIP', 'PERSONALCONTACTRELATIONSHIP'], ['BENEFITPERSONALCONTACTPERSONSTAGING', 'FIRSTNAME'],
      ['HRMINJURYINCIDENT', 'CASEDESCRIPTION'], ['LEAVEREQUEST', 'COMMENT'], ['HRMCOMPFIXEDEMPL', 'PAYRATE'], ['PAYROLLEARNINGSTATEMENTLINE', 'RATE'], ['BENEFITWORKERANNUALSALARY', 'ANNUALSALARYAMOUNT'],
      ['LOGISTICSELECTRONICADDRESS', 'LOCATOR'], ['LOGISTICSPOSTALADDRESS', 'ADDRESS'], ['SALESTABLE', 'EMAIL'], ['USERINFO', 'NETWORKALIAS'], ['CUSTCUSTOMERV3STAGING', 'PRIMARYCONTACTPHONE'],
      ['SYSDATABASELOG', 'DATA'], ['DOCUVALUE', 'FILE'], ['PURCHCOPILOTFOLLOWUPTASKRESULTEMAIL', 'EMAILBODY'], ['RETAILSTAFFTABLE', 'PASSWORD'],
    ]) expect(blocks(table, column), `${table}.${column}`).toBe(true);
    // Names and keys are what is left to debug a record by.
    for (const [table, column] of [
      ['DIRPARTYTABLE', 'NAME'], ['DIRPARTYTABLE', 'KNOWNAS'], ['DIRPERSONNAME', 'FIRSTNAME'], ['HCMWORKER', 'PERSONNELNUMBER'], ['CUSTTABLE', 'ACCOUNTNUM'], ['VENDTABLE', 'VATNUM'],
      ['SALESLINE', 'ITEMID'], ['SALESTABLE', 'DELIVERYPOSTALADDRESS'], ['PURCHLINE', 'PURCHID'], ['CUSTTRANS', 'AMOUNTCUR'], ['LEDGERJOURNALTRANS', 'BANKACCOUNTID'], ['LEDGERJOURNALTRANS', 'INFORMBYPHONE_LT'],
      ['BATCHJOB', 'CAPTION'], ['SYSDATABASELOG', 'USERNAME'], ['DOCUREF', 'NAME'],
    ]) expect(blocks(table, column), `${table}.${column}`).toBe(false);
  });
  it('documents every default entry', () => {
    const doc = readFileSync(new URL('../../docs/AXDB_SQL.md', import.meta.url), 'utf8');
    for (const entry of DEFAULT_BLOCKED_DATA) expect(doc, entry).toContain(`\`${entry}\``);
  });
  it('does not import another installation SQL target', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sql-isolation-'));
    const original = { ...process.env };
    try {
      const instance = join(dir, 'instances', 'other');
      mkdirSync(instance, { recursive: true });
      writeFileSync(join(instance, 'd365fo-mcp.json'), '{}');
      writeFileSync(join(dir, '.env'), 'D365FO_SQL_ENABLED=true\nD365FO_SQL_SERVER=wrong\nD365FO_SQL_TIMEOUT=5\n');
      for (const key of Object.keys(process.env)) if (key.startsWith('D365FO_SQL_') || key === 'ENV_FILE') delete process.env[key];
      process.env.D365FO_CONFIG = join(instance, 'd365fo-mcp.json');
      loadEnv(pathToFileURL(join(dir, 'src', 'index.ts')).href);
      expect(resolveAxDbConfig()).toBeUndefined();
      expect(process.env.D365FO_SQL_TIMEOUT).toBeUndefined();
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
      Object.assign(process.env, original);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
