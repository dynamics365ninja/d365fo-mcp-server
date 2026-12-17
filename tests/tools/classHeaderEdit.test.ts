/** H-049: extends, abstract and final of a class were a success that changed nothing. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { classHeaderProperty, editClassHeader } from '../../src/tools/write/classHeaderEdit';
import { directXmlSetClassHeader } from '../../src/tools/write/directXmlWriters';
import { claimedMarkerFor } from '../../src/tools/write/preserveMetadataElements';

const dir = mkdtempSync(join(tmpdir(), 'header-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (header: string) => `<?xml version="1.0"?>\r\n<AxClass>\r\n\t<Name>ContosoC</Name>\r\n\t<SourceCode>\r\n\t\t<Declaration><![CDATA[\r\n/// <summary>An abstract class ContosoC extends Nothing {</summary>\r\n[SysObsolete('class X', false)]\r\n${header}\r\n{\r\n}\r\n]]></Declaration>\r\n\t</SourceCode>\r\n</AxClass>\r\n`;
const edit = (header: string, name: string, value: string) => editClassHeader(file(header), classHeaderProperty('class', name)!, value);

describe('the header of a class', () => {
  it.each([
    ['class ContosoC', 'isAbstract', 'true', 'abstract class ContosoC'],
    ['public abstract class ContosoC extends Base', 'Abstract', 'No', 'public class ContosoC extends Base'],
    ['public class ContosoC', 'isFinal', 'Yes', 'public final class ContosoC'],
    ['public class ContosoC', 'Extends', 'RunBaseBatch', 'public class ContosoC extends RunBaseBatch'],
    ['class ContosoC extends Base implements IA,IB', 'extends', 'Other', 'class ContosoC extends Other implements IA, IB'],
    ['class ContosoC\r\n    extends Base\r\n    implements IA', 'extends', '', 'class ContosoC implements IA'],
    ['class ContosoC extends Base', 'implements', 'IA , IB', 'class ContosoC extends Base implements IA, IB'],
  ])('%s: %s=%s', (before, name, value, after) => {
    expect(edit(before, name, value)).toMatchObject({ ok: true, changed: true, xml: file(after) });
  });

  it.each([
    ['class ContosoC', 'isAbstract', 'false'], ['PUBLIC Final class ContosoC', 'isFinal', 'true'],
    ['class ContosoC\r\n  extends Base', 'extends', 'base'], ['class ContosoC implements IA,IB', 'implements', 'IA, IB'],
  ])('%s: %s=%s is so already', (header, name, value) => {
    expect(edit(header, name, value)).toMatchObject({ ok: true, changed: false, xml: file(header) });
  });

  it.each([
    ['class ContosoC', 'isAbstract', 'maybe', 'true or false'], ['class ContosoC', 'extends', 'A, B', 'the name of one class'],
    ['class ContosoC', 'extends', 'A { }', 'the name of one class'], ['class ContosoC', 'extends', 'contosoc', 'cannot name itself'],
    ["[ExtensionOf(classStr(D))]\r\nfinal class ContosoC", 'isFinal', 'No', 'must be final'],
    ["[ExtensionOf(classStr(D))]\r\nfinal class ContosoC", 'extends', 'E', 'cannot extend another class'],
    ['abstract class ContosoC', 'isFinal', 'Yes', 'both abstract and final'],
    ['interface ContosoC', 'extends', 'A', 'No class header'], ['class ContosoC /* old */ extends A', 'extends', 'B', 'holds a comment'],
  ])('%s: %s=%s is refused', (header, name, value, why) => {
    expect(edit(header, name, value)).toMatchObject({ ok: false, error: expect.stringContaining(why) });
  });

  it('is found under "Properties." and in a class extension, and after a line break before the CDATA', () => {
    expect(classHeaderProperty('class', 'Properties.Extends')).toBe('extends');
    expect(classHeaderProperty('class-extension', 'Final')).toBe('final');
    expect(classHeaderProperty('table', 'Extends')).toBeUndefined();
    const spaced = (header: string) => file(header).replace('<Declaration>', '<Declaration>\r\n\t\t');
    expect(editClassHeader(spaced('class ContosoC'), 'final', 'Yes')).toMatchObject({ ok: true, xml: spaced('final class ContosoC') });
  });

  it('is written to the file, and a property outside of it is not taken', async () => {
    const path = join(dir, 'c.xml');
    writeFileSync(path, file('class ContosoC'));
    expect(await directXmlSetClassHeader(path, 'class', 'Extends', 'RunBase')).toMatchObject({ success: true, message: expect.stringContaining('class ContosoC extends RunBase') });
    expect(readFileSync(path, 'utf8')).toBe(file('class ContosoC extends RunBase'));
    expect(await directXmlSetClassHeader(path, 'class', 'Extends', 'RunBase')).toMatchObject({ success: true, message: expect.stringContaining('ℹ️') });
    expect(await directXmlSetClassHeader(path, 'class', 'IsObsolete', 'Yes')).toBeNull();
    expect(await directXmlSetClassHeader(path, 'table', 'Extends', 'X')).toBeNull();
    expect(claimedMarkerFor('modify-property', { objectType: 'class', propertyPath: 'extends', propertyValue: 'RunBase' })).toBeNull();
  });
});
