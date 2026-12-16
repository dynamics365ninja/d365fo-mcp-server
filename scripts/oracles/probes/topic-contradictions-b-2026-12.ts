/**
 * Probe batch — pairs of knowledge rules that disagreed, 2026-12-16 (H-063).
 *
 *   npm run oracle:probe -- --file scripts/oracles/probes/topic-contradictions-b-2026-12.ts
 */
import type { Probe } from '../xppcProbe.js';

const probes: Probe[] = [
  {
    id: 'SqlWithParameters', question: 'Statement.executeQueryWithParameters(sql, SqlParams::create())?', expect: 'compiles',
    body: "Connection conn = new Connection(); Statement stmt = conn.createStatement(); str sql = 'SELECT RECID FROM CUSTGROUP WHERE CUSTGROUP = @custGroup'; Map params = SqlParams::create(); params.add('custGroup', '10'); new SqlStatementExecutePermission(sql).assert(); ResultSet rs = stmt.executeQueryWithParameters(sql, params); CodeAccessPermission::revertAssert();",
  },
  { id: 'ConfigKeyRuntime', question: 'isConfigurationkeyEnabled(configurationKeyNum(X)) at run time?', body: 'boolean b = isConfigurationkeyEnabled(configurationKeyNum(LedgerBasic));', expect: 'compiles' },
  { id: 'SelectForUpdate', question: 'buffer.selectForUpdate(true), concurrencyModel(...)?', body: 'CustGroup g; g.selectForUpdate(true); g.concurrencyModel(ConcurrencyModel::Optimistic); select firstonly g;', expect: 'compiles' },
];

export default probes;
