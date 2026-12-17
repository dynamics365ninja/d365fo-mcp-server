/**
 * The DataSourceQuery refusal of add-data-source (formDataSourceQueryGate.ts) over
 * operations[]: checked before a create or the batch's first operation runs, so
 * neither an empty extension nor the entries ahead of the refused one stay written.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockModify, mockCreate, baseForms } = vi.hoisted(() => ({
  mockModify: vi.fn(),
  mockCreate: vi.fn(),
  baseForms: {} as Record<string, string>,
}));

vi.mock('../../src/tools/write/modifyD365File', async original => ({
  ...(await original<object>()), modifyD365FileTool: mockModify }));
vi.mock('../../src/tools/write/createD365File', () => ({ handleCreateD365File: mockCreate }));
vi.mock('../../src/tools/xml/generateD365Xml', () => ({ handleGenerateD365Xml: vi.fn() }));
vi.mock('../../src/utils/baseObjectXml', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/baseObjectXml')>();
  return { ...actual, findBaseFormXml: vi.fn(async (name: string) => baseForms[name] ?? null) };
});

import { d365foFileTool } from '../../src/tools/d365foFile';

const ctx = { symbolIndex: {} } as any;
const ok = (text: string) => ({ content: [{ type: 'text', text }] });
const text = (r: any) => r.content[0].text as string;

const call = (action: 'create' | 'modify', args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'd365fo_file', arguments: { action, ...args } },
});

const addDs = { operation: 'add-data-source', dataSourceName: 'InventTable', dataSourceTable: 'InventTable', joinSource: 'EcoResProduct', linkType: 'ExistJoin' };
const addControl = { operation: 'add-control', controlName: 'ContosoInfo', parentControl: 'Grid', controlType: 'String' };

beforeEach(() => {
  mockModify.mockReset();
  mockModify.mockImplementation(async () => ok('applied'));
  mockCreate.mockReset();
  mockCreate.mockImplementation(async () => ok('created'));
  for (const k of Object.keys(baseForms)) delete baseForms[k];
  baseForms.EcoResProductListPage = '<AxForm><Name>EcoResProductListPage</Name><DataSourceQuery>EcoResProductListPage</DataSourceQuery></AxForm>';
  baseForms.EcoResProductDetailsExtended = '<AxForm><Name>EcoResProductDetailsExtended</Name></AxForm>';
});

describe('add-data-source on a query-backed form, in operations[]', () => {
  it('create: refused before the extension is created', async () => {
    const r = await d365foFileTool(call('create', {
      objectType: 'form-extension', objectName: 'EcoResProductListPage.ContosoExt', operations: [addControl, addDs],
    }), ctx);

    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/^operations\[1\]: ⛔ add-data-source blocked/);
    expect(text(r)).toContain('The extension was not created and no operation was run');
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockModify).not.toHaveBeenCalled();
  });

  it('modify: refused before the entries ahead of it run', async () => {
    const r = await d365foFileTool(call('modify', {
      objectType: 'form-extension', objectName: 'EcoResProductListPage.ContosoExt', operations: [addControl, { params: addDs }],
    }), ctx);

    expect(r.isError).toBe(true);
    expect(text(r)).toContain('No operation of this call was run');
    expect(text(r)).toContain('Send the call again without this entry.');
    expect(mockModify).not.toHaveBeenCalled();
  });

  it('modify: an entry that targets a query-backed form overrides a shared one that does not', async () => {
    const r = await d365foFileTool(call('modify', {
      objectType: 'form-extension', objectName: 'EcoResProductDetailsExtended.ContosoExt',
      operations: [addControl, { ...addDs, objectName: 'EcoResProductListPage.ContosoExt' }],
    }), ctx);
    expect(r.isError).toBe(true);
    expect(mockModify).not.toHaveBeenCalled();
  });

  it('single modify: refused before the modify runs, so a missing extension is not auto-created', async () => {
    const r = await d365foFileTool(call('modify', {
      objectType: 'form-extension', objectName: 'EcoResProductListPage.ContosoExt', ...addDs,
    }), ctx);
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/^⛔ add-data-source blocked/);
    expect(mockModify).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('single modify: an unreadable base form is written, with the warning', async () => {
    const r = await d365foFileTool(call('modify', {
      objectType: 'form-extension', objectName: 'ContosoUnknownForm.ContosoExt', ...addDs,
    }), ctx);
    expect(r.isError).toBeFalsy();
    expect(mockModify).toHaveBeenCalledTimes(1);
    expect(text(r)).toContain('could not be read');
  });

  it('runs as before on a base form without DataSourceQuery', async () => {
    const r = await d365foFileTool(call('modify', {
      objectType: 'form-extension', objectName: 'EcoResProductDetailsExtended.ContosoExt', operations: [addControl, addDs],
    }), ctx);
    expect(r.isError).toBeFalsy();
    expect(mockModify).toHaveBeenCalledTimes(2);
  });

  it('leaves an unreadable base form to the single operation, which warns', async () => {
    await d365foFileTool(call('create', {
      objectType: 'form-extension', objectName: 'ContosoUnknownForm.ContosoExt', operations: [addDs],
    }), ctx);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('does not check other object types', async () => {
    await d365foFileTool(call('modify', {
      objectType: 'form', objectName: 'EcoResProductListPage', operations: [addDs],
    }), ctx);
    expect(mockModify).toHaveBeenCalledTimes(1);
  });
});
