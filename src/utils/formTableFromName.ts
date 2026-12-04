/**
 * Which table a form is over, when the caller named none.
 *
 * The templates used to write the form's own name as the table, which only builds when the
 * two happen to match. Shipped names often differ by a suffix or an abbreviation
 * (CustInvoiceJournal over CustInvoiceJour), so those are looked for too. Only a single
 * match is used; several, or none, are for the caller to settle.
 */

/** Words a form name ends with that its table's name does not. */
const FORM_SUFFIX = /(ListPage|DetailsPage|Details|Lookup|Dialog|Form|Page|List)$/;

/** Templates that write no data source when no table is named; all others write one. */
const TEMPLATES_WITHOUT_TABLE: ReadonlySet<string> = new Set(['Dialog', 'TableOfContents']);

export function templateNeedsTable(template: string): boolean {
  return !TEMPLATES_WITHOUT_TABLE.has(template);
}

/** The start of a name that every table worth comparing with it shares. */
export function candidatePrefix(formName: string): string {
  const head = (words(formName)[0] ?? formName).slice(0, 3);
  return head.charAt(0).toUpperCase() + head.slice(1);
}

function words(name: string): string[] {
  return name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [];
}

/** Abbreviations with a fixed meaning in D365FO names: Trans is Transaction(s), never Transfer. */
const FIXED_ABBREVIATIONS: Record<string, readonly string[]> = {
  trans: ['transaction', 'transactions'],
};

/** Same words, each either equal or one an abbreviation (3+ letters) of the other. */
function abbreviates(a: string, b: string): boolean {
  const x = words(a).map(w => w.toLowerCase());
  const y = words(b).map(w => w.toLowerCase());
  return x.length > 1 && x.length === y.length && x.every((w, i) => {
    const [short, long] = w.length <= y[i].length ? [w, y[i]] : [y[i], w];
    if (short === long) return true;
    const meanings = FIXED_ABBREVIATIONS[short];
    return meanings ? meanings.includes(long) : short.length >= 3 && long.startsWith(short);
  });
}

/**
 * The tables that fit `formNames` (the name as given, and as it will be written), from the
 * closest kind of match that has any: the name itself, then the name without its form
 * suffix or with `Table`, then an abbreviation.
 */
export function matchTablesToFormName(formNames: readonly string[], tableNames: readonly string[]): string[] {
  const lower = (s: string) => s.toLowerCase();
  const names = [...new Set(formNames)];
  const bases = names.map(n => n.replace(FORM_SUFFIX, '') || n);
  const equalsAny = (wanted: string[]) => {
    const set = new Set(wanted.map(lower));
    return (t: string) => set.has(lower(t));
  };
  const tiers = [
    equalsAny(names),
    equalsAny([...bases, ...bases.map(b => `${b}Table`)]),
    (t: string) => bases.some(b => abbreviates(b, t)),
  ];
  for (const fits of tiers) {
    const found = [...new Set(tableNames.filter(fits))];
    if (found.length > 0) return found.sort();
  }
  return [];
}

/** Why no table was taken from the name, for a refusal. */
export function noTableReason(formName: string, candidates: readonly string[]): string {
  return candidates.length > 1
    ? `Several tables fit the name "${formName}": ${candidates.slice(0, 10).join(', ')}.`
    : `No table fits the name "${formName}".`;
}
