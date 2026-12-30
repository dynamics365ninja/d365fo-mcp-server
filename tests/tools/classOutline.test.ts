/**
 * get_object_info(include="xml") on a large class: the outline first, the file on request.
 */
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getObjectInfoTool } from '../../src/server/toolSchemas/getObjectInfo';
import { CLASS_OUTLINE_OVER } from '../../src/tools/readers/classOutline';
import { renderObjectXml } from '../../src/tools/readers/objectXml';

const method = (name: string, body: string, head = `public void ${name}()`) => [
  '\t\t\t<Method>',
  `\t\t\t\t<Name>${name}</Name>`,
  '\t\t\t\t<Source><![CDATA[',
  '    /// <summary>',
  `    /// Does ${name}.`,
  '    /// </summary>',
  `    ${head}`,
  '    {',
  `        ${body}`,
  '    }',
  '',
  ']]></Source>',
  '\t\t\t</Method>',
];
const LONG = `info('${'x'.repeat(4_000)}');`;
const classXml = (methods: string[][], declaration = 'public class ContosoRentPosting\n{\n    int counter;\n}') =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
    '\t<Name>ContosoRentPosting</Name>',
    '\t<SourceCode>',
    `\t\t<Declaration><![CDATA[\n${declaration}\n]]></Declaration>`,
    '\t\t<Methods>',
    ...methods.flat(),
    '\t\t</Methods>',
    '\t</SourceCode>',
    '</AxClass>',
  ].join('\n');
const LARGE = classXml([
  method('run', LONG),
  method('post', LONG),
  method('validate', LONG, 'protected boolean validate(\n        int _a,\n        int _b)'),
]);

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'class-outline-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const read = async (xml: string, options = {}, type = 'class') => {
  const file = path.join(dir, 'ContosoRentPosting.xml');
  await fs.writeFile(file, xml);
  return (await renderObjectXml(file, type, 'ContosoRentPosting', options)).text;
};

describe('include="xml" on a large class', () => {
  it('gives the declaration and one line per method, not the bodies', async () => {
    const text = await read(LARGE);
    expect(text).toContain('outline, not the whole file');
    expect(text).toContain('ContosoRentPosting.xml');
    expect(text).toContain('int counter;');
    expect(text).toContain('Methods of this class (3');
    expect(text).toContain('`protected boolean validate( int _a, int _b)`');
    expect(text).not.toContain('xxxx');
    expect(text).not.toContain('<summary>');
    expect(text.length).toBeLessThan(2_000);
  });

  it('gives line ranges that return exactly that method', async () => {
    const text = await read(LARGE);
    const [, from, to] = /void post\(\)` · lines (\d+)-(\d+)/.exec(text) ?? [];
    const part = await read(LARGE, { startLine: Number(from), endLine: Number(to) });
    const xml = part.split('```xml\n')[1].split('\n```')[0];
    expect(xml).toBe(method('post', LONG).join('\n'));
  });

  it('gives the same line ranges for a file with CRLF line ends', async () => {
    const ranges = (t: string) => t.match(/lines \d+-\d+/g);
    expect(ranges(await read(LARGE.replace(/\n/g, '\r\n')))).toEqual(ranges(await read(LARGE)));
  });

  it.each([{ full: true }, { startLine: 1 }, { endLine: 5_000 }, { maxChars: 40_000 }])(
    'returns the file for %j',
    async options => {
      const text = await read(LARGE, options);
      expect(text).toContain('raw XML');
      expect(text).toContain('xxxx');
    },
  );

  // An agent that read about `full` in the tool description passed it on the first read.
  it('leaves `full` out of the tool description, so that the outline comes first', () => {
    expect(JSON.stringify(getObjectInfoTool)).toContain('outline first');
    expect(JSON.stringify(getObjectInfoTool)).not.toMatch(/full:\s*true|"full\\*"/);
  });

  it('names the ways to the rest', async () => {
    const text = await read(LARGE);
    expect(text).toContain('"include":"source"');
    expect(text).toContain('"full":true');
    expect(text).toContain('"startLine"');
  });

  it('is not misled by XML in the source', async () => {
    const tricky = method('build', "xml = '<Method><Name>fake</Name></Method>';");
    const text = await read(
      classXml(
        [method('run', LONG), tricky, method('post', LONG), method('stop', LONG)],
        '// <Method><Name>old</Name></Method>\npublic class ContosoRentPosting\n{\n}',
      ),
    );
    expect(text).toContain('Methods of this class (4');
    expect(text).not.toContain('fake');
  });

  it('lists only names and lines when there are hundreds of methods', async () => {
    const many = (n: number) =>
      classXml(Array.from({ length: n }, (_, i) => method(`calculateRentAmount${i}`, '// x')));
    const text = await read(many(400));
    expect(text).toMatch(/calculateRentAmount399 \d+-\d+/);
    expect(text).not.toContain('public void calculateRentAmount');
    const huge = await read(many(3_000));
    expect(huge.length).toBeLessThan(40_300);
    expect(huge).toContain('"prefix"');
  });

  it('cuts a very long declaration and says where the rest is', async () => {
    const text = await read(
      classXml(
        [method('run', LONG), method('post', LONG), method('stop', LONG)],
        `public class ContosoRentPosting\n{\n${'    int a;\n'.repeat(600)}}`,
      ),
    );
    expect(text).toMatch(/cut: read lines \d+-\d+/);
    expect(text.length).toBeLessThan(5_000);
  });
});

describe('include="xml" returned whole as before', () => {
  it('for a class up to the limit', async () => {
    const small = classXml([method('run', '// a'), method('post', '// b'), method('stop', '// c')]);
    expect(small.length).toBeLessThan(CLASS_OUTLINE_OVER);
    expect(await read(small)).toContain('raw XML');
  });

  it('for a large class with one or two methods', async () => {
    expect(await read(classXml([method('run', LONG.repeat(2)), method('post', LONG)]))).toContain('raw XML');
  });

  it('for any other object type', async () => {
    expect(await read(LARGE.replace(/AxClass/g, 'AxTable'), {}, 'table')).toContain('raw XML');
  });
});
