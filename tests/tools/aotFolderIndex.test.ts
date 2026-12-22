/**
 * aotFolderIndex: the AOT element folder of a file is its own parent (three levels up
 * for a label text file), never the first Ax* segment anywhere in the path.
 */
import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { aotFolderIndex } from '../../src/tools/sdlc/updateSymbolIndex';
import { listModelFiles } from '../../src/tools/sdlc/modelReindex';

const split = (p: string) => p.split('\\');

describe('aotFolderIndex', () => {
  it('is the parent folder of an object file', () => {
    const parts = split('C:\\Users\\axel\\ContosoPkg\\ContosoExt\\AxClass\\ContosoHelper.xml');
    expect(parts[aotFolderIndex(parts)]).toBe('AxClass');
  });

  it('ignores a file name that starts with Ax', () => {
    const parts = split('K:\\Pkg\\ContosoExt\\AxClass\\AxdContosoDocument.xml');
    expect(parts[aotFolderIndex(parts)]).toBe('AxClass');
  });

  it('is AxLabelFile for a label text file', () => {
    const parts = split('D:\\AxDev\\ContosoPkg\\ContosoExt\\AxLabelFile\\LabelResources\\en-US\\ContosoExt.en-US.label.txt');
    expect(parts[aotFolderIndex(parts)]).toBe('AxLabelFile');
    expect(parts[aotFolderIndex(parts) - 1]).toBe('ContosoExt');
  });

  it('is -1 when the parent is no AOT folder, whatever is above it', () => {
    expect(aotFolderIndex(split('D:\\AxDev\\ContosoPkg\\Descriptor\\ContosoExt.xml'))).toBe(-1);
    expect(aotFolderIndex(split('K:\\Pkg\\ContosoExt\\AxResource\\ResourceContent\\ContosoData.xml'))).toBe(-1);
  });
});

describe('listModelFiles', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aot-folder-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('lists XML directly in an AOT folder, not XML nested below one', () => {
    const model = path.join(root, 'ContosoExt');
    const write = (rel: string) => {
      const file = path.join(model, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '<x/>');
      return file;
    };
    const direct = write(path.join('AxResource', 'ContosoData.xml'));
    write(path.join('AxResource', 'ResourceContent', 'ContosoData.xml'));
    const label = write(path.join('AxLabelFile', 'LabelResources', 'en-US', 'ContosoExt.en-US.label.txt'));

    expect(listModelFiles(model).sort()).toEqual([direct, label].sort());
  });
});
