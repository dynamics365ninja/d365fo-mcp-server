import { describe, it, expect } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { d365foErrorHelpTool, lookupErrorFix } from '../../src/tools/knowledge/d365foErrorHelp';

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'get_knowledge', arguments: args },
});

function textOf(result: ReturnType<typeof d365foErrorHelpTool>): string {
  const content = (result as any).content;
  return content.map((c: any) => c.text).join('\n');
}

describe('d365foErrorHelp scoring — stopword false-positive regression', () => {
  // Reproduces a live eval-loop finding (docs/USAGE_EXAMPLES.md scenario 4): a
  // missing-model-reference compile error was misdiagnosed as "TTS Level Mismatch".
  // Root cause: the word-level partial-match fallback in scoreError() counted ANY
  // individual word overlap, including grammatical filler ("is", "not") and bare
  // numbers ("0") — both of which appear in totally unrelated error text purely by
  // coincidence (e.g. "Version=0.0.0.0" contains "0"; "...is required..." contains
  // "is"). The "tts is not 0" pattern's word list ["tts","is","not","0"] therefore
  // scored a hit against text that has nothing to do with transactions.
  const missingReferenceError =
    "A reference to 'Dynamics.AX.Directory, Version=0.0.0.0, Culture=neutral, " +
    "PublicKeyToken=null' is required to compile this module.";

  it('does not misdiagnose a missing-assembly-reference error as a TTS issue', () => {
    const result = lookupErrorFix(missingReferenceError);
    expect(result?.title).not.toBe('TTS Level Mismatch');
  });

  it('correctly diagnoses the assembly-reference error as a missing ModuleReferences entry', () => {
    // Gap 2 fix: ERROR_DB now has an entry for this error. The hint should tell the
    // agent to call d365fo_file add-module-reference rather than guess or fall back.
    const response = d365foErrorHelpTool(req({ errorText: missingReferenceError }));
    expect(textOf(response)).toContain('ModuleReferences');
  });

  it('does not call any error that names a Dynamics.AX namespace or assembly a missing module reference', () => {
    for (const text of [
      "Method 'foo' not found on type 'Microsoft.Dynamics.AX.Framework.Contoso'.",
      "A reference to 'Contoso.Utilities, Version=1.0.0.0' is required to compile this module.",
    ]) {
      expect(lookupErrorFix(text)?.title ?? '').not.toMatch(/Missing Model Reference/);
    }
  });

  it('still correctly matches a genuine TTS error (no regression on real matches)', () => {
    const result = lookupErrorFix('TTS level is not 0 after ttsbegin/ttscommit imbalance');
    expect(result?.title).toBe('TTS Level Mismatch');
  });

  it('still matches via errorCode prefix for a genuine case', () => {
    const response = d365foErrorHelpTool(
      req({ errorText: 'unbalanced tts detected during insert', errorCode: 'ttsbegin' })
    );
    expect(textOf(response)).toContain('TTS Level Mismatch');
  });
});

describe('d365foErrorHelp scoring — a short pattern only counts as a whole word', () => {
  // The xppc line of an eval run (query-view-tile): the build reply attached the
  // "UpdateConflict (OCC)" fix to it, because the pattern 'occ' occurs inside
  // "occurred" and one verbatim pattern is enough for a confident diagnosis.
  const unreadableElement =
    "Tile dynamics://Tile/ContosoRentTile: A metadata error occurred. File 'ContosoRentTile.xml' " +
    "cannot be deserialized as 'Microsoft.Dynamics.AX.Metadata.MetaModel.AxTile'. Ensure the xml is valid. " +
    "Expecting element 'AxTile' from namespace 'Microsoft.Dynamics.AX.Metadata.V1'.";

  it('does not read "occurred" as OCC, and names the unreadable file instead', () => {
    expect(lookupErrorFix(unreadableElement)?.title).toBe('Not Valid Metadata Element / Cannot Deserialize XML');
  });

  it('still matches OCC written as a word', () => {
    expect(lookupErrorFix('OCC conflict while updating the record')?.title).toContain('UpdateConflict');
  });
});

describe('d365foErrorHelp advice', () => {
  const adviceFor = (errorText: string) => textOf(d365foErrorHelpTool(req({ errorText })));

  it('does not ask for a byte order mark: shipped object files have none', () => {
    expect(adviceFor('File cannot be deserialized')).not.toMatch(/BOM/);
  });

  it('does not use the ?. operator or int2Enum(), which X++ does not have', () => {
    expect(adviceFor('System.NullReferenceException in a CLR call')).not.toMatch(/\)\?\./);
    expect(adviceFor('CSUV1 illegal assignment')).not.toMatch(/use int2Enum/);
  });

  it('says that next can be left out only for a replaceable method', () => {
    expect(adviceFor('SYS10028')).toContain('[Replaceable]');
  });
});
