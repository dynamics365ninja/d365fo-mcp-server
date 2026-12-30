/** Shared by setup-aware publication, the tool and the bridge launcher. */
export interface AxDbConfig {
  server: string;
  database: string;
  trustServerCertificate: boolean;
  commandTimeoutSeconds: number;
  maxRows: number;
  /** TABLE or TABLE.COLUMN entries a query may not read; empty when blocking is switched off. */
  blockedData: string[];
}
/** Shown wherever the SQL tool is offered or reported, so that turning it on is an informed choice. */
export const SQL_DATA_NOTICE =
  'What the agent reads with SQL is sent to your AI provider. ' +
  'If the database holds real, unmasked data, mask it first or look the data up yourself.';
/**
 * Bank, identity, HR, pay, health and contact data in the standard tables, and credentials. SQL goes
 * around D365FO security roles, so without a list every one of them is readable. A column rule goes by
 * name over all tables (`*.*EMAIL`), because the same data sits in hundreds of them, staging copies and
 * extensions included. Party names stay readable: they are what is left to debug a record by.
 * Use physical table names: DirPerson, for one, is stored in DIRPARTYTABLE.
 */
export const DEFAULT_BLOCKED_DATA = [
  // Bank accounts and payment cards.
  'VENDBANKACCOUNT*', 'VENDVENDORBANKACCOUNT*', 'CUSTBANKACCOUNT*', 'CUSTOMERBANKACCOUNT*',
  'HCMWORKERBANKACCOUNT*', 'BANKACCOUNTSTAGING', 'BANKACCOUNTTABLE.ACCOUNTNUM', 'BANKCLIENTPAYMENT*', '*.*IBAN',
  '*.*IBAN_CH', '*.*BANKACCOUNTNUM*', '*.OTHERPARTYBANKACCOUNT*', '*.RELATEDBANKACCOUNT', 'CREDITCARDCUST',
  'CUSTCREDITCARD*', 'TRVCREDITCARDS', 'TRVEMPCREDITCARD*', '*.*CARDNUMBER', '*.*CARDHOLDER*', '*.*CARDTOKEN*',
  '*.CARDORACCOUNT', '*.PAYMENTAUTHORIZATION',
  // Government and tax IDs of a person (a 1099 number can be an SSN).
  '*PERSONIDENTIFICATIONNUMBER*', 'HCMI9DOCUMENT*', 'VENDREQUESTPROSPECTIVE*', 'VENDREQUESTDISALLOWEDVENDOR',
  '*.*SOCIALSEC*', '*.PAN', '*.*PANNUMBER', '*.*PERMANENTACC*', '*.*PASSPORT*', '*.*DRIVERLICENSE*',
  '*.*DRIVINGLICENSE*', '*.*NATIONALID*', '*.*NATIONALINSURANCE*', '*.IDENTITYCARD*', '*.*IDENTIFICATIONNUMBER',
  '*.GOVERNMENTID*', '*.FOREIGNERID*', '*.*CPF*', '*.CURP*', '*.*CURP_MX', '*.UNIQUEPOPULATIONREGISTRYCODE',
  '*.RFC*', '*.*RFC_MX', '*.*FISCALCODE*', '*.*1099REGNUM*', '*.FEDERAL1099*', '*.*1099*TAXID',
  '*.FEDERALTAXID', 'TAXREGISTRATION*.REGISTRATIONNUMBER',
  // Private details, family and emergency contacts. The names themselves stay readable.
  'HCMPERSONDETAILS*', 'HCMPERSONPRIVATE*', 'HCMPERSONCOUNTRYSPECIFIC*', 'HCMPERSONLABORUNION*',
  'HCMPERSONSCREENING*', '*PERSONIMAGE*', 'DIRPARTYIMAGE', '*EMERGENCYCONTACT*', '*PERSONALCONTACT*',
  'HCMDEPENDENT*', 'HCMBENEFICIARY*', 'HCMCOVERED*', 'VENDDEPENDENTS_BR', '*.*BIRTH*', '*.*GENDER',
  '*.*MARITALSTATUS', '*.*ETHNIC*', '*.*NATIONALITY*', '*.*CITIZENSHIP*', '*.*VETERAN*', '*.MILITARY*',
  '*.*SPOUSE*', '*.NUMBEROFDEPENDENTS', '*.DISABLEDVERIFICATIONDATE', '*.DECEASEDDATE',
  'HCM*STAGING.ISDISABLED',
  // Health and absence.
  '*INJURY*', 'HCMFMLA*', 'HCMPERSONACCOMMODATION*', 'LEAVEREQUEST*', 'HRMABSENCE*', 'HCMEMPLOYMENTLEAVE*',
  // Pay and benefits, the Russian payroll and HR modules (RPAY, RHRM) included.
  'PAYROLL*', 'PAYINTV*', 'PRL*', 'RPAY*', 'RHRM*', '*COMPFIXEDEMPL*', '*COMPVARAWARDEMPL*', 'HRMCOMPEVENT*',
  'HRMCOMPVARENROLLEMPL*', 'HCMWORKERACTIONCOMPEMPL*', 'HCMTMPTOTALCOMP*', 'BENEFITWORKER*',
  'BENEFITPLANEMPLOYEE*', 'BENEFITPERIODEMPL*', 'BENEFITDESIGNEE*', 'BENEFITEMPLOYMENTBENEFIT*',
  'HCMWORKERENROLLEDBENEFIT*',
  // Performance reviews and applicants.
  'HCMDISCUSSION*', 'HCMPERFJOURNAL*', 'HCMAPPLICA*', 'HRMAPPLICA*', 'APPLICANTINTEGRATION', 'HCMCANDIDATE*',
  // Email, phone, social media and postal addresses, wherever a table keeps its own copy.
  '*.*LOCATOR', '*.*EMAIL', '*.*EMAILADDRESS*', '*.*EMAILEXTERNAL', '*.DESTINATIONEMAIL*', '*.MAILTO',
  '*.MAILFROM', '*.*NETWORKALIAS', '*.*PHONE', '*.*PHONENUMBER', '*.*PHONELOCAL', '*.PHONEMOBILE',
  '*.CUSTOMERPHONE*', '*.*FAX', '*.*FAXNUMBER', '*.CUSTOMERTELEFAX*', '*.*SMS', '*.*PAGER', '*.*FACEBOOK',
  '*.*LINKEDIN', '*.*TWITTER', 'LOGISTICSPOSTALADDRESS*', '*.*STREET', '*.*STREETNAME', '*.*STREETINKANA',
  '*.*FORMATTED*ADDRESS', '*.FULLPRIMARY*ADDRESS', '*.ADDRESS', '*.DEL_ADDRESS', '*.DELIVERYADDRESS',
  '*.INVOICINGADDRESS', '*.CUSTADDRESS', '*.CUSTOMERADDRESS', '*.VENDADDRESS', '*.VENDORADDRESS',
  // Copies of any of the above: the database log, attachments, sent and received email.
  'SYSDATABASELOG.*DATA', 'SYSDATABASELOGLINES.*VALUE', 'EEREADDATABASELOG.DATA', 'DOCUVALUE.FILE',
  'SYSOUTGOINGEMAIL*', 'SYSEMAILMESSAGEREAD*', 'SYSEMAILHISTORY', '*COPILOT*EMAIL*', '*.*EMAILCONTENT',
  '*.EMAILMESSAGE',
  // Passwords, secrets and tokens, encrypted or hashed ones included.
  '*.*PASSWORD', '*.*PASSWORDDATA', '*.*PASSWORDHASH', '*.*PASSWORDSALT', '*.*SECRET', '*.*SECRETKEY',
  '*.*TOKEN', '*.*APIKEY', '*.HASHEDCREDENTIAL',
];
/**
 * The entries in force. Blank means the defaults, so that an emptied setting never opens the data.
 * `default` stands for the built-in list, `-ENTRY` takes one entry off, `none` alone switches blocking off.
 */
export function parseBlockedData(raw: string | undefined): string[] {
  const entries = (raw ?? '').split(',').map(e => e.trim()).filter(Boolean);
  if (entries.length === 0) return [...DEFAULT_BLOCKED_DATA];
  if (entries.length === 1 && entries[0].toLowerCase() === 'none') return [];
  const fail = (problem: string): never => { throw new Error(`D365FO_SQL_BLOCKED_DATA (sql.blockedData) ${problem}`); };
  const listed = new Set<string>();
  for (const entry of entries.filter(e => !e.startsWith('-'))) {
    if (entry.toLowerCase() === 'default') { DEFAULT_BLOCKED_DATA.forEach(e => listed.add(e)); continue; }
    // `none` beside other entries is a contradiction, and would otherwise pass as a table name.
    if (entry.toLowerCase() === 'none' || !/^[A-Za-z0-9_*]+(\.[A-Za-z0-9_*]+)?$/.test(entry))
      fail(`has an invalid entry "${entry}": use TABLE or TABLE.COLUMN with * as a wildcard, "default" for the built-in list, or "none" alone`);
    listed.add(entry.toUpperCase());
  }
  for (const entry of entries.filter(e => e.startsWith('-')))
    if (!listed.delete(entry.slice(1).trim().toUpperCase()))
      fail(`removes "${entry.slice(1)}", which is not an entry of the list: name an entry exactly as action=status shows it, and put "default" first to start from the built-in list`);
  if (listed.size === 0) fail('removes every entry: use "none" alone to switch blocking off');
  return [...listed];
}
const yes = (value?: string) => /^(true|1|yes|on)$/i.test(value?.trim() ?? '');
export function isAxDbConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return yes(env.D365FO_SQL_ENABLED) && !!env.D365FO_SQL_SERVER?.trim();
}
export function resolveAxDbConfig(env: NodeJS.ProcessEnv = process.env): AxDbConfig | undefined {
  if (!isAxDbConfigured(env)) return undefined;
  const integer = (key: string, fallback: number, max: number) => {
    const value = Number(env[key] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${key} must be between 1 and ${max}`);
    return value;
  };
  const server = env.D365FO_SQL_SERVER!.trim();
  const database = env.D365FO_SQL_DATABASE?.trim() || 'AxDB';
  if (/[;\r\n]/.test(server) || server.includes('\0') || server.length > 256 || database.length > 128 || /[\r\n]/.test(database) || database.includes('\0'))
    throw new Error('Invalid SQL server/database name; use setup values, not a connection string.');
  return { server, database,
    trustServerCertificate: yes(env.D365FO_SQL_TRUST_CERTIFICATE),
    commandTimeoutSeconds: integer('D365FO_SQL_TIMEOUT', 30, 30), maxRows: integer('D365FO_SQL_MAX_ROWS', 100, 1000),
    blockedData: parseBlockedData(env.D365FO_SQL_BLOCKED_DATA) };
}
