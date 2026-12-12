/**
 * SEL018 — direct SQL (Statement.executeQuery / executeUpdate) on text built from
 * variable parts. A warning: it compiles, and the concatenated part may be a
 * dictionary name rather than user input.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const sel018 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'SEL018');

describe('SEL018 — direct SQL built from variable parts', () => {
  it('flags a concatenated argument', () => {
    const v = sel018(`
    void run(str _name)
    {
        Connection connection = new Connection();
        Statement statement = connection.createStatement();
        ResultSet rs = statement.executeQuery("SELECT FIRSTNAME FROM CUSTOMER WHERE NAME = '" + _name + "'");
    }`);
    expect(v).toHaveLength(1);
    expect(v[0].severity).toBe('warning');
    expect(v[0].line).toBe(6);
    expect(v[0].fix).toMatch(/executeQueryWithParameters/);
    expect(v[0].fix).toMatch(/query-with-parameters/);
  });

  it('flags strFmt with a variable argument, and a local built that way', () => {
    expect(sel018(`
        statement.executeUpdate(strFmt('DELETE FROM %1 WHERE ID = %2', tableName, id));`)).toHaveLength(1);
    expect(sel018(`
    void run(str _name)
    {
        str sql = 'SELECT * FROM CUSTOMER WHERE NAME = ';
        sql += _name;
        statement.executeQuery(sql);
    }`)).toHaveLength(1);
    expect(sel018(`
    void run(str _name)
    {
        str sql;
        sql = strFmt("UPDATE T SET A = '%1'", _name);
        statement.executeUpdate(sql);
    }`)).toHaveLength(1);
  });

  it('accepts literal SQL, literal concatenation, macros and the WithParameters methods', () => {
    expect(sel018(`
    void run(str _name)
    {
        str sql = 'SELECT COUNT(*) FROM CUSTOMER';
        statement.executeQuery(sql);
        statement.executeQuery('SELECT 1 ' + 'FROM T');
        statement.executeUpdate(strFmt('TRUNCATE TABLE %1', #TableName));
        Map params = SqlParams::create();
        params.insert('Name', _name);
        statement.executeQueryWithParameters("SELECT X FROM T WHERE NAME = @Name", params);
        statement.executeUpdateWithParameters('DELETE FROM T WHERE NAME = ' + '@Name', params);
    }`)).toHaveLength(0);
  });

  it('ignores a form data source executeQuery() and a local from another method', () => {
    expect(sel018(`
    void a(str _name)
    {
        str sql = 'x' + _name;
    }
    void b()
    {
        str sql = 'SELECT 1';
        statement.executeQuery(sql);
        custTable_ds.executeQuery();
        super();
    }`)).toHaveLength(0);
  });
});

describe('SEL018 — escaped and dictionary parts are fixed', () => {
  it('accepts strFmt whose arguments are sqlLiteral, comparisonLiteral, dictionary names or numbers', () => {
    expect(runRules(`
    void run(str _lockName)
    {
        str sql = strFmt('SELECT APPLOCK_TEST(%1, %2, %3) FROM %4',
            new SqlSystem().sqlLiteral(_lockName),
            SysComputedColumnBase::comparisonLiteral(curUserId()),
            enum2int(NoYes::Yes),
            dictTable.name(DbBackend::Sql));
        statement.executeQuery(sql);
    }`, 'xpp').map(v => v.rule)).not.toContain('SEL018');
  });

  it('still flags the same statement when one argument is a raw value', () => {
    expect(runRules(`
    void run(str _lockName)
    {
        str sql = strFmt('SELECT %1 FROM %2', _lockName, dictTable.name(DbBackend::Sql));
        statement.executeQuery(sql);
    }`, 'xpp').map(v => v.rule)).toContain('SEL018');
  });
});
