/**
 * The note a d365fo_file write appends ("these will fail the build") on a part of a method.
 * The rules for fields, brackets and return values read complete code: a statement put
 * straight into a class body looks like a field, and an `else if` like a method. A
 * replace-code is therefore judged by the methods it changed, before and after the edit.
 */

import { describe, it, expect } from 'vitest';
import { validateWrittenXpp } from '../../src/tools/write/inlineXppValidation';

const objectXml = (header: string, methods: string[] = [], fields = '') => `<?xml version="1.0" encoding="utf-8"?>
<AxClass>
  <SourceCode>
    <Declaration><![CDATA[
${header}
{
${fields}}
]]></Declaration>
    <Methods>
${methods
  .map(
    source => `      <Method>
        <Source><![CDATA[
${source}

]]></Source>
      </Method>`,
  )
  .join('\n')}
    </Methods>
  </SourceCode>
</AxClass>`;

const TABLE_EXTENSION = '[ExtensionOf(tableStr(CustTable))]\nfinal class CustTableContoso_Extension';
const CLASS = 'public class ContosoCreditCheck';
const INTERFACE = 'public interface ContosoICreditCheck';

const LIMIT_METHOD = `    public boolean contosoCheck(AmountMST _amount)
    {
        boolean ok = true;
        this.CreditMax = 0;
        if (_amount > 10)
        {
            ok = this.contosoLog(this.AccountNum,
                true);
        }
        else if (_amount < 0)
        {
            ok = false;
        }
        return ok;
    }`;

/** The note for a replace-code of LIMIT_METHOD in an object with this header. */
function noteForEdit(header: string, oldCode: string, newCode: string, method = LIMIT_METHOD): string {
  expect(method.split(oldCode)).toHaveLength(2);
  const before = objectXml(header, [method]);
  return validateWrittenXpp(
    newCode,
    before.replace(oldCode, () => newCode),
    oldCode,
    undefined,
    before,
  );
}

describe('replace-code of a part of a method', () => {
  it.each([
    ['a statement', 'this.CreditMax = 0;', 'this.CreditMax = 5;'],
    ['the end of a call', '                true);', '                false);'],
    ['the start of a call', 'ok = this.contosoLog(this.AccountNum,', 'ok = this.contosoLog(this.CustGroup,'],
    [
      'an else-if branch',
      'else if (_amount < 0)\n        {\n            ok = false;\n        }',
      'else if (_amount < 1)\n        {\n            ok = false;\n        }',
    ],
  ])('accepts %s', (_what, oldCode, newCode) => {
    expect(noteForEdit(TABLE_EXTENSION, oldCode, newCode)).toBe('');
    expect(noteForEdit(CLASS, oldCode, newCode)).toBe('');
  });

  it('reports a bracket the edit leaves open, on its line in the file', () => {
    const note = noteForEdit(CLASS, '                true);', '                true;');
    expect(note).toContain('LEX001');
    expect(note).toContain('will fail the build');
    // The line of "contosoLog(", outside the code that was sent.
    const line =
      objectXml(CLASS, [LIMIT_METHOD])
        .split('\n')
        .findIndex(l => l.includes('contosoLog(')) + 1;
    expect(note).toContain(`(line ${line} of the file)`);
  });

  it('reports a return the edit removes', () => {
    expect(noteForEdit(CLASS, 'return ok;', 'ok = true;')).toContain('RET001');
  });

  it('reports a field added to a table extension', () => {
    const before = objectXml(TABLE_EXTENSION, [LIMIT_METHOD], '    // fields\n');
    const after = before.replace('// fields', 'int contosoCount;');
    expect(validateWrittenXpp('int contosoCount;', after, '// fields', undefined, before)).toContain('EXT002');
  });

  it('does not report an error that was there before the edit', () => {
    const broken = LIMIT_METHOD.replace('        return ok;\n', '');
    expect(noteForEdit(CLASS, 'this.CreditMax = 0;', 'this.CreditMax = 5;', broken)).toBe('');
  });

  it('does not report an old error of a method that has the same source as another one', () => {
    const broken = LIMIT_METHOD.replace('        return ok;\n', '');
    const before = objectXml(CLASS, [broken, broken]);
    const at = before.lastIndexOf('this.CreditMax = 0;');
    const newCode = 'this.CreditMax = 5;';
    const after = before.slice(0, at) + newCode + before.slice(at + newCode.length);
    expect(validateWrittenXpp(newCode, after, 'this.CreditMax = 0;', undefined, before)).toBe('');
  });

  it('does not report an old warning whose text names lines the edit moved', () => {
    const nested = LIMIT_METHOD.replace(
      '        return ok;',
      `        while select custTable
        {
            while select custTrans
                where custTrans.AccountNum == custTable.AccountNum
            {
                ok = true;
            }
        }
        return ok;`,
    );
    expect(validateWrittenXpp(nested)).toContain('SEL004');
    expect(noteForEdit(CLASS, 'this.CreditMax = 0;', 'this.CreditMax = 0;\n        ok = true;', nested)).toBe('');
  });

  it('names the lines of the file in a new nested-loop warning', () => {
    const loops = `while select custTable
        {
            while select custTrans
                where custTrans.AccountNum == custTable.AccountNum
            {
                ok = true;
            }
        }`;
    const other = '    /// <summary>\n\n    public void contosoOther()\n    {\n\n    }';
    const before = objectXml(CLASS, [other, LIMIT_METHOD]);
    const after = before.replace('this.CreditMax = 0;', loops);
    const note = validateWrittenXpp(loops, after, 'this.CreditMax = 0;', undefined, before);
    const lineOf = (text: string) => after.split('\n').findIndex(l => l.includes(text)) + 1;
    expect(note).toContain(
      `while select at line ${lineOf('select custTrans')} inside the while select at line ${lineOf('select custTable')}`,
    );
  });

  it('reports a second error of a kind that was there once', () => {
    const wrong = LIMIT_METHOD.replace(
      'this.CreditMax = 0;',
      'this.checkFailed("@SYS1");\n        this.CreditMax = 0;',
    );
    const note = noteForEdit(TABLE_EXTENSION, 'this.CreditMax = 0;', 'this.checkFailed("@SYS1");', wrong);
    expect(note).toContain('COC005');
    expect(note).toContain('1 error(s)');
  });

  it('accepts the same parts when the file before the edit is not known', () => {
    const after = objectXml(TABLE_EXTENSION);
    expect(validateWrittenXpp('this.CreditMax = 5;', after, 'this.CreditMax = 0;')).toBe('');
    expect(validateWrittenXpp('this.CustGroup, true);', after, 'this.AccountNum, true);')).toBe('');
    expect(
      validateWrittenXpp(
        'else if (ok)\n{\n    ok = false;\n}',
        objectXml(CLASS),
        'else if (!ok)\n{\n    ok = false;\n}',
      ),
    ).toBe('');
  });
});

describe('a whole method', () => {
  it('accepts an interface method with a return type', () => {
    expect(validateWrittenXpp('public boolean isValid(int _a)\n{\n}', objectXml(INTERFACE))).toBe('');
    expect(validateWrittenXpp('public boolean isValid(int _a)\n{\n}', objectXml(`[ContosoInfo] ${INTERFACE}`))).toBe(
      '',
    );
  });

  it('still checks what an interface method cannot be, on the line that was sent', () => {
    const note = validateWrittenXpp('/// Checks.\nprivate boolean isValid()\n{\n}', objectXml(INTERFACE));
    expect(note).toContain('MOD002');
    expect(note).toContain('line 2 of the code you sent');
  });

  it('still reports a class method without a return', () => {
    expect(validateWrittenXpp('public boolean isValid()\n{\n    int i = 1;\n}', objectXml(CLASS))).toContain('RET001');
  });
});
