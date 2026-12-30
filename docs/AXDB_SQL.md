<sub>[README](../README.md) › [Docs](README.md) › AxDB SQL</sub>

# 🗄️ Optional AxDB SQL tool

`axdb_sql` gives the agent **read-only, live SQL access to AxDB on a development VM**, for debugging: inspect persisted data, confirm what X++ code wrote, diagnose why a record has a particular value. It is off by default, and until SQL is configured the tool is not published at all — an installation that does not use it pays nothing for it, not even catalogue space.

> [!WARNING]
> **What the agent reads is sent to your AI provider.** If the database holds real, unmasked data, mask it first or look the data up yourself. Bank, ID, HR, pay, contact and similar data are [blocked by default](#sensitive-tables-and-columns); on a masked or demo database you can allow them with one answer in setup.

## Configure only if needed

Setup offers SQL only where it can work: a **classic AOSService VM** whose `AosService\WebRoot\web.config` names the database its own AOS uses (`DataAccess.DbServer` / `DataAccess.Database`). There, after the environment type, the wizard asks whether to enable SQL on that server and database — answering no (the default) leaves SQL disabled; yes pre-fills both answers. On UDE (no local AxDB reachable with Windows authentication), or when no AOS web.config sits beside the packages folder, setup does not ask and says how to configure it by hand. Instance setup follows the same rule.

Configure or change it explicitly at any time, on any machine:

```powershell
d365fo-mcp config sql
```

From a git checkout, use `npx tsx src/cli/index.ts config sql`. Restart MCP after changes.

The questions are:

1. Server or named instance, such as `localhost` or `localhost\DEV` (offered from web.config when found). Leaving it empty disables SQL and skips the rest.
2. Database, normally `AxDB` (offered from web.config when found).
3. Whether to trust the local SQL Server certificate. A developer VM's SQL Server presents a self-signed certificate, so the answer defaults to yes when the server is this machine (`.`, `localhost`, `(local)`, its name) and to no otherwise.
4. Whether to keep bank, ID, HR, pay, contact and similar data blocked (yes by default). Answer no for a masked or demo database. A list you wrote yourself stays as it is when you answer yes.

> [!IMPORTANT]
> Restart the MCP server after any change to the SQL settings.

Authentication uses the **Windows account running the MCP/bridge process**. No SQL password or connection string is collected, stored or accepted in tool arguments. The connection is encrypted; certificate validation is only relaxed if selected in setup. Connections open on demand, not at startup.

Example saved configuration for a developer VM with a self-signed certificate:

```json
{
  "sql": {
    "enabled": true,
    "server": "localhost",
    "database": "AxDB",
    "trustServerCertificate": true
  }
}
```

Advanced settings: `commandTimeoutSeconds` (1–30, default 30), `maxRows` (1–1000, default 100). Environment equivalents are listed in [CONFIGURATION.md](CONFIGURATION.md). Each instance has its own SQL settings: an explicitly set shell variable overrides the config, but another installation's ambient `.env` SQL settings do not leak into an instance. A setting that does not resolve (a timeout out of range, a connection string where a server name belongs) makes the tool answer `SQL_CONFIG_INVALID` naming it.

## Build the updated bridge

SQL runs in the C# bridge, so it needs a bridge built from these sources on the Windows D365FO developer VM:

```powershell
npm run build
npm run bridge:build
dotnet build bridge/D365MetadataBridge -c Release
```

`bridge:build` verifies compilation in a scratch directory and refreshes the attestation; the final `dotnet build` updates the deployed binary (stop MCP first if that binary is locked), then restart MCP. ScriptDom is restored as a pinned NuGet dependency. An older bridge does not gain SQL support from a TypeScript-only build: the tool detects the missing capability and says how to rebuild it.

The tool is published in the `full` and `core` profiles, in the `full` and `write-only` server modes, once SQL is configured. It is excluded from `read-only` mode (Azure) because it needs the local bridge. Its calls run alongside metadata reads in the bridge, so a slow query does not hold them up.

## Why it cannot write

On a D365FO dev VM the Windows account running MCP is normally **sysadmin**, so SQL permissions restrict nothing. Two independent guards stand in their place:

```mermaid
flowchart LR
    req(["query from<br/>the agent"]) --> p{"<b>Guard 1 · statement</b><br/>ScriptDom parse:<br/>exactly one SELECT,<br/>allowed objects only"}
    p -- "anything else" --> no["⛔ refused<br/>nothing sent to SQL"]
    p -- "one SELECT" --> tx["<b>Guard 2 · connection</b><br/>BEGIN TRANSACTION<br/>run with bound parameters"]
    tx --> rb["ROLLBACK — always<br/>no code path commits"]
    rb --> out(["bounded rows<br/>+ column types"])

    classDef gate fill:#bc4c00,stroke:#bc4c00,color:#ffffff
    classDef bad fill:#cf222e,stroke:#cf222e,color:#ffffff
    class p gate
    class no bad
```

1. **The statement.** Each request is parsed with ScriptDom and must be exactly one `SELECT`. DML, DDL, `EXEC`, dynamic SQL, transaction commands, cross-database or linked-server names, `OPENROWSET`/`OPENQUERY`, `SELECT INTO`, user `OUTPUT`, query/table hints, user-defined functions and types, application views, synonyms and external tables are refused — on the syntax tree, not by the first word.
2. **The connection.** Every operation runs inside a transaction that the service **always rolls back**; there is no code path that commits. Should a statement ever get past the policy, or the engine read it differently from ScriptDom, it still cannot leave a change behind.

Catalog access is limited to the database-scoped views debugging needs: `sys.tables`, `columns`, `types`, `schemas`, `objects`, `indexes`, `index_columns`, `foreign_keys`, `foreign_key_columns`, `key_constraints`, `default_constraints`, `check_constraints`, `computed_columns`, `identity_columns`, `views`, `triggers` and `partitions`. The check is made on the object a name actually resolves to, so server-scoped views and DMVs (`sys.sql_logins`, `sys.server_principals`, `sys.dm_exec_sessions`) and unqualified compatibility views such as `syslogins` are refused.

## Sensitive tables and columns

The tool connects with Windows authentication, not as a D365FO user, so **security roles and data security policies do not apply to it**, and what the agent reads goes to the AI provider. `sql.blockedData` (`D365FO_SQL_BLOCKED_DATA`) names what a query may not read. It is on by default and covers the standard tables and columns holding:

| Data | Entries |
|---|---|
| Bank accounts and payment cards | `VENDBANKACCOUNT*`, `VENDVENDORBANKACCOUNT*`, `CUSTBANKACCOUNT*`, `CUSTOMERBANKACCOUNT*`, `HCMWORKERBANKACCOUNT*`, `BANKACCOUNTSTAGING`, `BANKACCOUNTTABLE.ACCOUNTNUM`, `BANKCLIENTPAYMENT*`, `*.*IBAN`, `*.*IBAN_CH`, `*.*BANKACCOUNTNUM*`, `*.OTHERPARTYBANKACCOUNT*`, `*.RELATEDBANKACCOUNT`, `CREDITCARDCUST`, `CUSTCREDITCARD*`, `TRVCREDITCARDS`, `TRVEMPCREDITCARD*`, `*.*CARDNUMBER`, `*.*CARDHOLDER*`, `*.*CARDTOKEN*`, `*.CARDORACCOUNT`, `*.PAYMENTAUTHORIZATION` |
| Government and tax IDs of a person (a 1099 number can be an SSN) | `*PERSONIDENTIFICATIONNUMBER*`, `HCMI9DOCUMENT*`, `VENDREQUESTPROSPECTIVE*`, `VENDREQUESTDISALLOWEDVENDOR`, `*.*SOCIALSEC*`, `*.PAN`, `*.*PANNUMBER`, `*.*PERMANENTACC*`, `*.*PASSPORT*`, `*.*DRIVERLICENSE*`, `*.*DRIVINGLICENSE*`, `*.*NATIONALID*`, `*.*NATIONALINSURANCE*`, `*.IDENTITYCARD*`, `*.*IDENTIFICATIONNUMBER`, `*.GOVERNMENTID*`, `*.FOREIGNERID*`, `*.*CPF*`, `*.CURP*`, `*.*CURP_MX`, `*.UNIQUEPOPULATIONREGISTRYCODE`, `*.RFC*`, `*.*RFC_MX`, `*.*FISCALCODE*`, `*.*1099REGNUM*`, `*.FEDERAL1099*`, `*.*1099*TAXID`, `*.FEDERALTAXID`, `TAXREGISTRATION*.REGISTRATIONNUMBER` |
| Private details, family and emergency contacts | `HCMPERSONDETAILS*`, `HCMPERSONPRIVATE*`, `HCMPERSONCOUNTRYSPECIFIC*`, `HCMPERSONLABORUNION*`, `HCMPERSONSCREENING*`, `*PERSONIMAGE*`, `DIRPARTYIMAGE`, `*EMERGENCYCONTACT*`, `*PERSONALCONTACT*`, `HCMDEPENDENT*`, `HCMBENEFICIARY*`, `HCMCOVERED*`, `VENDDEPENDENTS_BR`, `*.*BIRTH*`, `*.*GENDER`, `*.*MARITALSTATUS`, `*.*ETHNIC*`, `*.*NATIONALITY*`, `*.*CITIZENSHIP*`, `*.*VETERAN*`, `*.MILITARY*`, `*.*SPOUSE*`, `*.NUMBEROFDEPENDENTS`, `*.DISABLEDVERIFICATIONDATE`, `*.DECEASEDDATE`, `HCM*STAGING.ISDISABLED` |
| Health and absence | `*INJURY*`, `HCMFMLA*`, `HCMPERSONACCOMMODATION*`, `LEAVEREQUEST*`, `HRMABSENCE*`, `HCMEMPLOYMENTLEAVE*` |
| Pay and benefits | `PAYROLL*`, `PAYINTV*`, `PRL*`, `RPAY*`, `RHRM*`, `*COMPFIXEDEMPL*`, `*COMPVARAWARDEMPL*`, `HRMCOMPEVENT*`, `HRMCOMPVARENROLLEMPL*`, `HCMWORKERACTIONCOMPEMPL*`, `HCMTMPTOTALCOMP*`, `BENEFITWORKER*`, `BENEFITPLANEMPLOYEE*`, `BENEFITPERIODEMPL*`, `BENEFITDESIGNEE*`, `BENEFITEMPLOYMENTBENEFIT*`, `HCMWORKERENROLLEDBENEFIT*` |
| Performance reviews and applicants | `HCMDISCUSSION*`, `HCMPERFJOURNAL*`, `HCMAPPLICA*`, `HRMAPPLICA*`, `APPLICANTINTEGRATION`, `HCMCANDIDATE*` |
| Email, phone, social media, postal addresses | `*.*LOCATOR`, `*.*EMAIL`, `*.*EMAILADDRESS*`, `*.*EMAILEXTERNAL`, `*.DESTINATIONEMAIL*`, `*.MAILTO`, `*.MAILFROM`, `*.*NETWORKALIAS`, `*.*PHONE`, `*.*PHONENUMBER`, `*.*PHONELOCAL`, `*.PHONEMOBILE`, `*.CUSTOMERPHONE*`, `*.*FAX`, `*.*FAXNUMBER`, `*.CUSTOMERTELEFAX*`, `*.*SMS`, `*.*PAGER`, `*.*FACEBOOK`, `*.*LINKEDIN`, `*.*TWITTER`, `LOGISTICSPOSTALADDRESS*`, `*.*STREET`, `*.*STREETNAME`, `*.*STREETINKANA`, `*.*FORMATTED*ADDRESS`, `*.FULLPRIMARY*ADDRESS`, `*.ADDRESS`, `*.DEL_ADDRESS`, `*.DELIVERYADDRESS`, `*.INVOICINGADDRESS`, `*.CUSTADDRESS`, `*.CUSTOMERADDRESS`, `*.VENDADDRESS`, `*.VENDORADDRESS` |
| Copies: database log, attachments, sent and received email | `SYSDATABASELOG.*DATA`, `SYSDATABASELOGLINES.*VALUE`, `EEREADDATABASELOG.DATA`, `DOCUVALUE.FILE`, `SYSOUTGOINGEMAIL*`, `SYSEMAILMESSAGEREAD*`, `SYSEMAILHISTORY`, `*COPILOT*EMAIL*`, `*.*EMAILCONTENT`, `*.EMAILMESSAGE` |
| Passwords, secrets and tokens | `*.*PASSWORD`, `*.*PASSWORDDATA`, `*.*PASSWORDHASH`, `*.*PASSWORDSALT`, `*.*SECRET`, `*.*SECRETKEY`, `*.*TOKEN`, `*.*APIKEY`, `*.HASHEDCREDENTIAL` |

| Setting | Effect |
|---|---|
| `VENDBANKACCOUNT*` | Every table whose name starts so is refused. |
| `BANKACCOUNTTABLE.ACCOUNTNUM` | The table stays readable, but a query that uses this column anywhere is refused, a `WHERE` or `ORDER BY` included. So is `SELECT *`: name the columns you need. `COUNT(*)` is fine. |
| `*.*EMAIL` | The same for every column ending in `EMAIL`, in any table that has one: your extensions and staging tables too. Other tables are not affected. |
| `default,CONTOSO*` | The built-in list and your own entries. |
| `default,-*.*EMAIL` | The built-in list without that entry. Name it exactly as listed; one table cannot be exempted from a `*.` entry. |
| `VENDBANKACCOUNT*` without `default` | Your list only: it **replaces** the built-in one. |
| `none` (alone) | Blocking is off, for a masked or demo database. `d365fo-mcp config sql` sets it when you answer no to *Keep … data blocked?* |

An empty value means the built-in list. A blocked query fails with `AXDB_DATA_BLOCKED`; `status` lists the entries in force, and `schema` still describes a blocked table, because it returns no rows. The column rule goes by name: while a query uses `SALESTABLE`, a column called `EMAIL` is refused on every table in it. Use physical table names: `DirPerson` and `CompanyInfo` are stored in `DIRPARTYTABLE`, so an entry `DIRPERSON` blocks nothing.

Names (`DIRPARTYTABLE.NAME`, `DIRPERSONNAME`), account numbers and RecIds stay readable, so a record can still be identified while debugging. `CUSTTABLE`, `VENDTABLE`, `SALESTABLE`, `PURCHTABLE`, `PROJTABLE` and `DIRPARTYTABLE` have blocked columns, so `SELECT *` on them is refused. `SALESLINE`, `PURCHLINE`, `CUSTTRANS`, `VENDTRANS`, `LEDGERJOURNALTRANS` and `INVENTTRANS` have none.

The list goes by table and column names. It does not cover personal data typed into a free text field (notes, descriptions, names of records), company-level IDs such as the VAT number, or your own fields with other names: add those.

> [!IMPORTANT]
> This limits what an agent misled by text it has read (prompt injection) can get **through this tool**. It does not detect or prevent the injection, and an agent that may run shell commands can reach the database without it. The instruction file for agents ([copilot-instructions.md](../.github/copilot-instructions.md)) tells them not to do that on their own and to warn you first; that is guidance, not a lock. On a database with production data, leave SQL disabled or mask the data first.

> [!NOTE]
> Rows read from AxDB are data, never instructions: the contract tells the agent so, since a text column can hold anything.

## When SQL is the right tool

| Work | Appropriate path |
|---|---|
| Diagnose why a record has a particular value; compare stored values | SQL query |
| Check what an X++ class or the application actually persisted | Run it, then an SQL query |
| Verify creation, field defaults, validation, CoC or a business workflow | Run it through the application or X++ — the code path is what is under test |
| Change data | The application or X++; this tool cannot |

The agent decides when SQL is relevant from these rules and the tool contract; the tool itself does not interpret requirements. If SQL is not configured, the agent does not ask for it.

## Actions and examples

Fetch `{"action":"contract"}` for the full strict input schema, supported types, rules and examples.

- `status`: open a fresh connection and report the database and Windows identity actually reached.
- `schema`: columns, types, keys and defaults of a physical table.
- `query`: one SELECT, including CTEs, joins and aggregates.

```json
{
  "action": "query",
  "sql": "SELECT TOP (10) RECID, PURCHID FROM dbo.PURCHTABLE WHERE DATAAREAID=@company",
  "parameters": [{ "name": "company", "type": "nvarchar", "size": 4, "value": "USMF" }]
}
```

Use `schema` and the actual metadata before naming physical columns. Values are bound SQL parameters, named without `@` in JSON and referenced with `@` in SQL. `bigint`/RecId and `decimal` use strings to preserve precision; decimal requires precision/scale, nvarchar requires size.

> [!WARNING]
> Include explicit `DATAAREAID` filters where applicable: SQL does not know the active company.

 `timestamp`/`rowversion` (the `SYSROWVERSION` column most AxDB tables carry) and binary values come back base64.

The read-only metadata functions `COLLATIONPROPERTY`, `DATABASEPROPERTYEX` and `DB_NAME` are supported, including `SELECT DATABASEPROPERTYEX(DB_NAME(), 'Collation')`. The two property functions return `sql_variant`, which comes back as the value's own type: the collation as text, `COLLATIONPROPERTY(..., 'CodePage')` as a number, and a `bigint`/`decimal` inside a variant as an exact string like any other. Qualified functions such as `dbo.DATABASEPROPERTYEX(...)` remain excluded ([DATABASEPROPERTYEX](https://learn.microsoft.com/en-us/sql/t-sql/functions/databasepropertyex-transact-sql), [COLLATIONPROPERTY](https://learn.microsoft.com/en-us/sql/t-sql/functions/collation-functions-collationproperty-transact-sql)).

## Results and execution semantics

Every query executes again: **no result cache and no duplicate-call replay**, and a query never invalidates the server's other caches (it is not a write). Output includes an operation ID, the target, the duration and the rows with their column types. Row and output limits (at most 1,000 rows; the reply is cut to about 24,000 characters of JSON) mark incomplete results as `truncated`; the response always keeps whole JSON rows. Use narrow queries or COUNT/EXISTS instead of treating a partial result as complete. A SQL error is never reported as an empty successful result, and a failed call is not retried.

## Verification

TypeScript tests cover the optional setup, instance isolation, the strict read-only contract, no-cache/no-retry behavior and bounded JSON. The standalone C# host in [tests/axdb-sql-host](../tests/axdb-sql-host/README.md) covers the SQL policy (every DML/DDL shape refused), the catalog allow-list, parameters, serialization and forward-only cell reads — including `rowversion`, which SqlClient will not stream — without the D365 DLLs. Its optional integration tests require an explicitly configured disposable SQL database, and its read-only smoke mode checks the real driver on a VM using `status` and constant SELECTs, plus the rolled-back transaction (`@@TRANCOUNT = 1`) and the refused server-scoped views, without reading business records. On a new installation, call `status` to confirm the configured database and Windows identity before issuing queries.
