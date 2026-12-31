/**
 * The error help against what the compiler really says. The fixture holds one message per
 * defect, printed by xppc 7.0.8358.21 (npm run oracle:recall -- --fixture <file>).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPILER_MESSAGES, findCompilerMessage } from '../../src/knowledge/compilerMessages';
import { d365foErrorHelpTool, lookupErrorFix } from '../../src/tools/knowledge/d365foErrorHelp';
import { KNOWLEDGE_BASE } from '../../src/tools/knowledge/xppKnowledge';

interface Recorded { id: string; message: string; rules: string[] }
const recorded: Recorded[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'compilerMessages.json'), 'utf8'),
);
const messageOf = (id: string) => recorded.find(r => r.id === id)!.message;

describe('compiler messages', () => {
  it('explains every message the compiler printed for the probes', () => {
    expect(recorded.length).toBeGreaterThan(240);
    expect(recorded.filter(r => !lookupErrorFix(r.message)).map(r => r.id)).toEqual([]);
  });

  it('leaves no placeholder in a fix that comes from a real message', () => {
    const open = recorded.filter(r => /\{\d+\}/.test(lookupErrorFix(r.message)!.fix[0]));
    expect(open.map(r => r.id)).toEqual([]);
  });

  it('uses only placeholders the message has', () => {
    const numbers = (text: string) => [...text.matchAll(/\{(\d+)\}/g)].map(m => m[1]);
    const wrong = COMPILER_MESSAGES.filter(e => numbers(e.fix).some(n => !numbers(e.text).includes(n)));
    expect(wrong.map(e => e.key)).toEqual([]);
  });

  it('has each key once and names knowledge topics that exist', () => {
    const keys = COMPILER_MESSAGES.map(e => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    const ids = new Set(KNOWLEDGE_BASE.map(k => k.id));
    expect(COMPILER_MESSAGES.filter(e => e.topic && !ids.has(e.topic)).map(e => e.topic)).toEqual([]);
  });

  it('fills the names of the message into the fix, also when a name and its parameters touch', () => {
    expect(findCompilerMessage(messageOf('NoOverrideParameterCount'))!.fix).toContain('ConProbeHelpBase.virt(int _a)');
    expect(findCompilerMessage(messageOf('ParameterMismatch'))!.fix).toContain('must be of type int: convert the str');
  });

  it('prefers the longer message when a short one stands inside it', () => {
    expect(findCompilerMessage("A default part must be the last case item in the switch statement. ';' expected.")!.entry.key)
      .toBe('SwitchDefaultMustBeLast');
  });

  // Each got the advice of another defect, because the words overlapped.
  it.each([
    ['SelectHintInconsistencyOptimisticPessimistic', /one lock hint/],
    ['ChainOfCommandNextCallMustExist', /call next/],
    ['InvalidThrownExceptionValue', /throw error/],
  ])('gives %s its own advice', (id, advice) => {
    expect(lookupErrorFix(messageOf(id))!.fix[0]).toMatch(advice);
  });

  it('answers get_knowledge(kind="error") with the entry and its topic', () => {
    const text = d365foErrorHelpTool({
      method: 'tools/call',
      params: { name: 'get_knowledge', arguments: { errorText: messageOf('DataEventHandlerParameterMismatch') } },
    }).content[0].text;
    expect(text).toContain('Common _sender, DataEventArgs _e');
    expect(text).toContain('topic="event-handlers"');
    expect(text).toContain('EVT004');
  });

  it('is quick on a long line that almost matches', () => {
    const text = `Method '${'a.b '.repeat(900)}' does not override '`;
    const start = performance.now();
    findCompilerMessage(text);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
