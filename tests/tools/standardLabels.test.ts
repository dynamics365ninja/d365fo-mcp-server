/**
 * The standard labels the generators and knowledge examples write into code.
 *
 * A label id says nothing about its text: a generated report answered an empty mandatory
 * parameter with "Comparison", and three ids were not in the platform at all (H-065). Every id
 * is listed here with the text of the en-US SYS label file (10.0.39, read 2026-12-16). A new one
 * fails until its text has been looked up: labels(action="info", labelId="@SYS…").
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, it, expect } from 'vitest';

const TEXT: Record<string, string> = {
  SYS1: 'Time transactions', SYS2186: 'Setup', SYS2952: 'General', SYS6188: 'List', SYS7399: 'Name',
  SYS9039: 'Overview', SYS12345: 'Ledger chart of accounts', SYS14656: 'To date', SYS15451: 'Lines',
  SYS15560: 'Summary', SYS23346: 'Terms of payment', SYS23823: 'Line details', SYS24050: 'From date',
  SYS72248: 'Links', SYS84593: 'Confirmation date', SYS101051: 'Header', SYS103674: 'Document ID',
  SYS110217: 'The field %1 must be filled in.', SYS114628: 'Sales order',
  SYS120590: 'From date cannot be greater than To date.', SYS303332: 'Record not found',
};

const SRC = path.resolve(__dirname, '..', '..', 'src');
const files = [
  'tools/knowledge/xppKnowledge.ts', 'utils/formPatternTemplates.ts', 'utils/formCloner.ts',
  ...fs.readdirSync(path.join(SRC, 'tools/smart')).map(f => `tools/smart/${f}`),
  ...fs.readdirSync(path.join(SRC, 'prompts')).map(f => `prompts/${f}`),
].filter(f => f.endsWith('.ts'));
const uses = files.flatMap(file => fs.readFileSync(path.join(SRC, file), 'utf8').split('\n')
  .flatMap(line => [...line.matchAll(/@(SYS\d+)/g)].map(m => ({ file, line: line.trim(), id: m[1] }))));

describe('standard labels in generated code', () => {
  it('are ids whose text was looked up', () => {
    expect(uses.length).toBeGreaterThan(20);
    expect(uses.filter(u => !TEXT[u.id]).map(u => `${u.file}: ${u.line}`)).toEqual([]);
  });

  it('get a value exactly when the text has a place for it', () => {
    const wrong = uses.filter(u => {
      const filled = u.line.includes(`strFmt("@${u.id}"`);
      return (filled || /error\(|checkFailed\(/.test(u.line)) && filled !== (TEXT[u.id] ?? '').includes('%1');
    });
    expect(wrong.map(u => `${u.file}: ${u.line}`)).toEqual([]);
  });
});
