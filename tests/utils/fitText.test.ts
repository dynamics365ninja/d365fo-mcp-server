/** Text lists over their budget lose whole rows and say so (#1569). */
import { describe, expect, it } from 'vitest';
import { fitText } from '../../src/utils/fitText';

const reply = [
  'Security coverage for: ContosoRentTable (table)', '',
  'Exposed via 2 menu item(s):', '',
  '  ContosoRentA (MenuItemDisplay):', '    Privileges (60):',
  ...Array.from({ length: 60 }, (_, i) => `      ContosoPrivilege${i} [Read] → Duty: ContosoDuty${i}`),
  '',
  'Summary:', '  Total duties: 60', '  Total roles with any access: 7',
].join('\n');

describe('fitText', () => {
  it('leaves a reply within its budget alone', () => {
    expect(fitText(reply, reply.length, 'x')).toBe(reply);
  });

  it('drops whole rows from the end, counts them, and keeps headings and the summary', () => {
    const out = fitText(reply, 1_500, 'Ask for one object.');
    expect(out.length).toBeLessThanOrEqual(1_500);
    const rows = out.match(/^ {6}ContosoPrivilege\d+ \[Read\] → Duty: ContosoDuty\d+$/gm)!;
    expect(out).toContain(`Listed ${rows.length} of 60 rows (stopped by reply size).\n> Ask for one object.`);
    expect(rows.at(-1)).toContain(`ContosoPrivilege${rows.length - 1} `);
    expect(out).toContain('    Privileges (60):');
    expect(out).toMatch(/Summary:\n {2}Total duties: 60\n {2}Total roles with any access: 7$/);
  });

  it('keeps the detail lines of a row with it', () => {
    const list = ['Extensions', '', ...Array.from({ length: 40 }, (_, i) => `[${i + 1}] ContosoExt${i}\n    Wraps methods: m${i}`)].join('\n');
    const out = fitText(list, 800, 'x');
    const heads = out.match(/^\[\d+\]/gm)!.length;
    expect(out.match(/Wraps methods/g)).toHaveLength(heads);
    expect(out).toContain(`Listed ${heads} of 40 rows`);
  });

  it('does not take table headings for rows', () => {
    const table = ['Head', '', '| Object | Type |', '|---|---|', ...Array.from({ length: 50 }, (_, i) => `| Contoso${i} | class |`)].join('\n');
    const out = fitText(table, 700, 'x');
    expect(out).toContain('| Object | Type |\n|---|---|\n| Contoso0 |');
    expect(out).toMatch(/of 50 rows/);
  });

  it('cuts an XML file at a boundary, never row by row', () => {
    const xml = ['X', '<AxTable>', ...Array.from({ length: 80 }, (_, i) => `  <Name>Contoso${i}</Name>`), '</AxTable>'].join('\n');
    const out = fitText(xml, 900, 'Read it alone.');
    expect(out.length).toBeLessThanOrEqual(900);
    expect(out).toMatch(/<\/Name>\n\n> ✂️ Response truncated at \d+ chars \(\d+ in all\)\. Read it alone\.$/);
  });
});
