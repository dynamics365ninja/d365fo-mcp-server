/**
 * COC006 flags a table CoC that fetches its own record again. A static find on a
 * DIFFERENT table by this.RecId is a foreign-key lookup of another record, not a
 * re-read: LedgerJournalTableAsset_Extension (ApplicationSuite) calls
 * `LedgerJournalTable_Asset::findByLedgerJournalTable(this.RecId)`, and this.orig()
 * cannot stand in for it.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const coc006 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'COC006');

describe('COC006 — finds on the extended table only', () => {
  it('still flags a find on the extended table by this.RecId', () => {
    const code = `[ExtensionOf(tableStr(ContosoRentTable))]
final class ContosoRentTable_Extension
{
    public void update()
    {
        ContosoRentTable before = ContosoRentTable::findRecId(this.RecId);
        next update();
    }
}`;
    expect(coc006(code)).toHaveLength(1);
  });

  it('matches the extended table name in any case', () => {
    const code = `[ExtensionOf(tableStr(ContosoRentTable))]
final class ContosoRentTable_Extension
{
    public void update()
    {
        ContosoRentTable before = contosoRentTable::findRecId(this.RecId);
        next update();
    }
}`;
    expect(coc006(code)).toHaveLength(1);
  });

  it('leaves a find on a child table by this.RecId alone (shipped shape)', () => {
    const code = `[ExtensionOf(tableStr(ContosoRentTable))]
internal final class ContosoRentTableAsset_Extension
{
    private boolean shouldTransfer()
    {
        boolean shouldProcess = this.Posted == NoYes::Yes;

        if (shouldProcess)
        {
            ContosoRentTable_Asset rentAsset = ContosoRentTable_Asset::findByRentTable(this.RecId);
            if (rentAsset)
            {
                shouldProcess = rentAsset.isTransfer();
            }
        }

        return shouldProcess;
    }
}`;
    expect(coc006(code)).toEqual([]);
  });
});
