/**
 * add-method sends the method source to the bridge in the line endings of the file.
 *
 * The bridge stores the source verbatim (IMetaClassProvider.Update), and the
 * re-indenter joins with LF, so a method added to a CRLF class landed with LF-only
 * lines. The next bridge write of the file re-saved earlier methods as CRLF, so in a
 * call that added several methods only the last one kept them — measured against the
 * real bridge: 2 remove-method + 5 add-method on a CRLF class left exactly the last
 * method's 24 lines LF-only; the same call with the source in CRLF left none.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addMethodWithXmlFallback } from '../../src/tools/write/methodXmlFallback';
import type { BridgeClient } from '../../src/bridge/bridgeClient';

const SOURCE = [
  '    /// <summary>',
  '    /// Finds the first open line.',
  '    /// </summary>',
  '    public static void findFirst()',
  '    {',
  '        while select firstonly salesLine',
  '            where salesLine.SalesStatus == SalesStatus::Backorder',
  '        {',
  '        }',
  '    }',
  '',
].join('\n');

const CLASS_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>ContosoDocHelper</Name>',
  '\t<SourceCode>',
  '\t\t<Declaration><![CDATA[',
  'final class ContosoDocHelper',
  '{',
  '}',
  ']]></Declaration>',
  '\t\t<Methods />',
  '\t</SourceCode>',
  '</AxClass>',
].join('\n');

function fakeBridge() {
  const addMethod = vi.fn(async () => ({ success: true, api: 'IMetaClassProvider.Update' }));
  return { bridge: { isReady: true, metadataAvailable: true, addMethod } as unknown as BridgeClient, addMethod };
}

const dirs: string[] = [];
function classFile(eol: '\r\n' | '\n'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'add-method-eol-'));
  dirs.push(dir);
  const file = path.join(dir, 'ContosoDocHelper.xml');
  fs.writeFileSync(file, CLASS_XML.replace(/\n/g, eol));
  return file;
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const sentSource = (addMethod: ReturnType<typeof fakeBridge>['addMethod']): string =>
  (addMethod.mock.calls[0] as unknown[])[3] as string;

describe('add-method line endings', () => {
  it('says that it replaced a method that was there', async () => {
    const { bridge } = fakeBridge();
    const file = classFile('\n');
    const first = await addMethodWithXmlFallback(bridge, 'class', 'ContosoDocHelper', file, 'findFirst', SOURCE);
    expect(first?.message).not.toContain('Replaced');
    fs.writeFileSync(file, '<AxClass><SourceCode><Methods><Method>\n<Name>FindFirst</Name>\n</Method></Methods></SourceCode></AxClass>');
    const second = await addMethodWithXmlFallback(bridge, 'class', 'ContosoDocHelper', file, 'findFirst', SOURCE);
    expect(second?.message).toContain("Replaced the existing method 'findFirst'.");
  });

  it('sends CRLF source for a CRLF file', async () => {
    const { bridge, addMethod } = fakeBridge();
    const result = await addMethodWithXmlFallback(bridge, 'class', 'ContosoDocHelper', classFile('\r\n'), 'findFirst', SOURCE);

    expect(result?.success).toBe(true);
    const sent = sentSource(addMethod);
    expect(sent).toContain('\r\n');
    expect(sent.replace(/\r\n/g, '')).not.toContain('\n');
    expect(sent).not.toContain('\r\r');
  });

  it('keeps LF source for an LF file', async () => {
    const { bridge, addMethod } = fakeBridge();
    await addMethodWithXmlFallback(bridge, 'class', 'ContosoDocHelper', classFile('\n'), 'findFirst', SOURCE);

    expect(sentSource(addMethod)).not.toContain('\r');
  });

  it('converts a CRLF payload once, not twice, for a CRLF file', async () => {
    const { bridge, addMethod } = fakeBridge();
    await addMethodWithXmlFallback(bridge, 'class', 'ContosoDocHelper', classFile('\r\n'), 'findFirst', SOURCE.replace(/\n/g, '\r\n'));

    const sent = sentSource(addMethod);
    expect(sent).not.toContain('\r\r');
    expect(sent.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('still sends the source when the file cannot be read', async () => {
    const { bridge, addMethod } = fakeBridge();
    await addMethodWithXmlFallback(bridge, 'class', 'ContosoDocHelper', path.join(os.tmpdir(), 'no-such-dir-eol', 'X.xml'), 'findFirst', SOURCE);

    expect(addMethod).toHaveBeenCalledTimes(1);
    expect(sentSource(addMethod)).toContain('findFirst');
  });
});
