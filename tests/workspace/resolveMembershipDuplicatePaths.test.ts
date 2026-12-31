/**
 * resolveMembership reads each project once, however its path is spelled.
 *
 * The active project (from .mcp.json) and the model's project list can name the same
 * .rnrproj with another case or separator. It was then read twice and listed as an
 * owner twice, and delete removed the entry from the first and reported a failed
 * removal for the second.
 */

import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';

const PROJECT_XML = [
  '<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
  '  <ItemGroup>',
  '    <Content Include="AxClass\\ContosoHelper">',
  '      <SubType>Content</SubType>',
  '    </Content>',
  '  </ItemGroup>',
  '</Project>',
].join('\n');

// Every spelling of the one project file reads the same text, as on Windows.
vi.mock('fs/promises', () => ({
  stat: vi.fn(async () => ({ size: PROJECT_XML.length, mtimeMs: 0, ctimeMs: 0 })),
  readFile: vi.fn(async (p: string) => {
    if (path.win32.normalize(p.replace(/\//g, '\\')).toLowerCase() === 'k:\\vsprojects\\contosocore\\contosocore.rnrproj') return PROJECT_XML;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
}));

import { resolveMembership, projectPathKey } from '../../src/workspace/projectMembership';

describe('resolveMembership with one project under two spellings', () => {
  const active = 'K:\\VSProjects\\ContosoCore\\ContosoCore.rnrproj';

  it('lists the project once when the model list spells it with another case and separator', async () => {
    const m = await resolveMembership('AxClass', 'ContosoHelper', active, [
      'k:/vsprojects/contosocore/ContosoCore.rnrproj',
    ]);
    expect(m.status).toBe('active');
    expect(m.owners).toEqual([active]);
  });

  it('lists a duplicated sibling once when there is no active project', async () => {
    const m = await resolveMembership('AxClass', 'ContosoHelper', undefined, [
      'K:\\VSProjects\\ContosoCore\\ContosoCore.rnrproj',
      'K:\\VSProjects\\ContosoCore\\.\\CONTOSOCORE.rnrproj',
    ]);
    expect(m.status).toBe('other');
    expect(m.owners).toHaveLength(1);
  });

  it('folds case and separators in the key', () => {
    expect(projectPathKey('K:/A/B.rnrproj')).toBe(projectPathKey('k:\\a\\b.RNRPROJ'));
  });
});
