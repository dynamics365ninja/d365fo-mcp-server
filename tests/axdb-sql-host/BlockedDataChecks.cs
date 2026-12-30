using System;
using System.Linq;
using D365MetadataBridge.Services;

/// <summary>sql.blockedData: which statements are refused, given the tables SQL Server resolved.</summary>
internal static class BlockedDataChecks
{
    public static void Run()
    {
        var blocked = new AxDbBlockedData("VENDBANKACCOUNT*, *PERSONIDENTIFICATIONNUMBER*, BANKACCOUNTTABLE.ACCOUNTNUM, BANKACCOUNTTABLE.IBAN");
        if (blocked.Entries.Count != 4) throw new Exception("FAIL: entries are split and trimmed");

        // Whole tables: the resolved name decides, in any casing.
        foreach (var table in new[] { "VENDBANKACCOUNT", "VendBankAccount", "VENDBANKACCOUNTCHANGEPROPOSAL", "HCMPERSONIDENTIFICATIONNUMBERSTAGING" })
            Check("SELECT COUNT(*) FROM dbo.T", false, table);
        Check("SELECT 1 AS a FROM dbo.CUSTTABLE c JOIN dbo.T v ON 1=1", false, "CUSTTABLE", "VENDBANKACCOUNT");
        Check("SELECT * FROM dbo.CUSTTABLE", true, "CUSTTABLE");
        Check("SELECT * FROM dbo.MYVENDBANKACCOUNT", true, "MYVENDBANKACCOUNT");

        // Columns: refused wherever they stand, since a filter or a sort gives the value away too.
        const string bank = "BANKACCOUNTTABLE";
        foreach (var sql in new[] {
            "SELECT ACCOUNTNUM FROM dbo.BANKACCOUNTTABLE",
            "SELECT b.[iban] AS x FROM dbo.BANKACCOUNTTABLE b",
            "SELECT dbo.BANKACCOUNTTABLE.IBAN FROM dbo.BANKACCOUNTTABLE",
            "SELECT * FROM dbo.BANKACCOUNTTABLE",
            "SELECT b.* FROM dbo.BANKACCOUNTTABLE b",
            "SELECT ACCOUNTID FROM dbo.BANKACCOUNTTABLE WHERE IBAN LIKE @p",
            "SELECT ACCOUNTID FROM dbo.BANKACCOUNTTABLE ORDER BY IBAN",
            "SELECT COUNT(IBAN) FROM dbo.BANKACCOUNTTABLE",
            "SELECT MAX(SUBSTRING(IBAN, 1, 4)) FROM dbo.BANKACCOUNTTABLE",
            "SELECT STRING_AGG(IBAN, ',') FROM dbo.BANKACCOUNTTABLE",
            "SELECT CASE WHEN IBAN > @p THEN 1 ELSE 0 END AS x FROM dbo.BANKACCOUNTTABLE",
            "SELECT ROW_NUMBER() OVER (ORDER BY IBAN) AS n FROM dbo.BANKACCOUNTTABLE",
            "WITH c(a, b) AS (SELECT * FROM dbo.BANKACCOUNTTABLE) SELECT b FROM c",
            "SELECT x.v FROM (SELECT IBAN AS v FROM dbo.BANKACCOUNTTABLE) x",
            "SELECT 1 AS a UNION ALL SELECT IBAN FROM dbo.BANKACCOUNTTABLE",
            "SELECT ACCOUNTID FROM dbo.BANKACCOUNTTABLE WHERE EXISTS (SELECT 1 FROM dbo.OTHER o WHERE o.X = IBAN)",
            "SELECT ACCOUNTID FROM dbo.BANKACCOUNTTABLE WHERE CONTAINS(*, 'x')",
            "SELECT $IDENTITY FROM dbo.BANKACCOUNTTABLE",
            // Spellings the server's collation takes for the same name.
            "SELECT [\uFF29\uFF22\uFF21\uFF2E] FROM dbo.BANKACCOUNTTABLE",
            "SELECT [IBAN ] FROM dbo.BANKACCOUNTTABLE",
        }) Check(sql, false, bank);
        foreach (var sql in new[] {
            "SELECT ACCOUNTID, NAME FROM dbo.BANKACCOUNTTABLE WHERE DATAAREAID=@company",
            "SELECT COUNT(*) AS n, COUNT_BIG(*) AS m FROM dbo.BANKACCOUNTTABLE",
            "SELECT 'IBAN' AS literal, NAME AS [Bank name] FROM dbo.BANKACCOUNTTABLE",
        }) Check(sql, true, bank);
        // The column rule belongs to its table.
        Check("SELECT ACCOUNTNUM, * FROM dbo.CUSTTABLE", true, "CUSTTABLE");

        // Wildcards: the rule covers the columns a table has, and leaves a table without one alone.
        blocked = new AxDbBlockedData("*.*EMAIL, *.*BIRTH*, CONTOSO*.SECRET*");
        var orders = new AxDbResolvedTable("SALESTABLE", new[] { "SALESID", "EMAIL", "CUSTACCOUNT" });
        var lines = new AxDbResolvedTable("SALESLINE", new[] { "SALESID", "ITEMID" });
        CheckOn("SELECT * FROM dbo.SALESLINE", true, lines);
        CheckOn("SELECT SALESID, CUSTACCOUNT FROM dbo.SALESTABLE", true, orders);
        CheckOn("SELECT email FROM dbo.SALESTABLE", false, orders);
        CheckOn("SELECT * FROM dbo.SALESTABLE", false, orders);
        CheckOn("SELECT l.* FROM dbo.SALESLINE l JOIN dbo.SALESTABLE t ON t.SALESID=l.SALESID", false, lines, orders);
        CheckOn("SELECT CUSTACCOUNT FROM dbo.SALESTABLE WHERE EMAIL LIKE @p", false, orders);
        var person = new AxDbResolvedTable("CONTOSOPERSON", new[] { "NAME", "BIRTHDATE_IT", "SECRET1", "EMAILID" });
        CheckOn("SELECT NAME, EMAILID FROM dbo.CONTOSOPERSON", true, person);
        CheckOn("SELECT BIRTHDATE_IT FROM dbo.CONTOSOPERSON", false, person);
        CheckOn("SELECT SECRET1 FROM dbo.CONTOSOPERSON", false, person);
        // Columns that could not be read are not proof that there is nothing to block.
        CheckOn("SELECT NAME FROM dbo.CONTOSOPERSON", false, new AxDbResolvedTable("CONTOSOPERSON", new string[0]));

        var off = new AxDbBlockedData("");
        off.Check("SELECT * FROM dbo.VENDBANKACCOUNT", new[] { new AxDbResolvedTable("VENDBANKACCOUNT", new[] { "ACCOUNTNUM" }) });
        foreach (var bad in new[] { "A.B.C", "A.", ".B", "dbo.[T]", "A B", "T;", "A.B\n" + "C" })
        {
            var accepted = true;
            try { new AxDbBlockedData(bad); } catch (ArgumentException) { accepted = false; }
            if (accepted) throw new Exception("FAIL: accepted invalid entry " + bad);
        }
        Console.WriteLine("PASS: blocked tables and columns");

        void Check(string sql, bool allow, params string[] tables) =>
            CheckOn(sql, allow, tables.Select(t => new AxDbResolvedTable(t, new[] { "ACCOUNTID", "ACCOUNTNUM", "IBAN", "NAME" })).ToArray());
        void CheckOn(string sql, bool allow, params AxDbResolvedTable[] tables)
        {
            AxDbSqlPolicyAccepts(sql);
            var accepted = true;
            try { blocked.Check(sql, tables); }
            catch (AxDbFailure failure) when (failure.Code == "AXDB_DATA_BLOCKED") { accepted = false; }
            if (accepted != allow) throw new Exception("FAIL: " + (allow ? "refused " : "allowed ") + sql + " on " + string.Join(", ", tables.Select(t => t.Name)));
        }
        // Each case must reach this guard: one the SELECT policy refuses first would prove nothing.
        void AxDbSqlPolicyAccepts(string sql) => AxDbSqlPolicy.Validate(sql);
    }
}
