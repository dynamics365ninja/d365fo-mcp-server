/**
 * Structural assertions over the AOT XML a task produced.
 *
 * Deliberately not a full-document comparison: a task states only what its
 * instruction asked for, so a generator change that adds or reorders unrelated
 * elements costs nothing. What it catches is the defect a build cannot: a tool
 * that answers success after silently dropping something it was asked to write.
 *
 * It reads the file, not what Microsoft's deserializer kept — a misordered
 * element is present here and ignored by the platform. Element order is covered
 * by the writer unit tests.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parseStringPromise } from '../utils/xml.js';
import { isOmittedDefault, rootElementOf } from '../tools/write/serializerOmittedDefaults.js';
import type { EvalTask, ObjectExpectation } from './tasks.js';

type XmlNode = unknown;

interface Segment {
  name: string;
  predicate?: { child: string; value: RegExp };
}

interface ParsedPath {
  segments: Segment[];
  value?: RegExp;
}

/** `*` matches any run of characters; everything else is literal; case-insensitive. */
function glob(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'is');
}

/** Split on `/` and find the trailing `=value`, ignoring anything inside `[...]`. */
export function parsePath(expression: string): ParsedPath {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let value: string | undefined;

  for (let i = 0; i < expression.length; i++) {
    const ch = expression[i];
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (depth === 0 && ch === '/') {
      parts.push(current);
      current = '';
    } else if (depth === 0 && ch === '=') {
      value = expression.slice(i + 1);
      break;
    } else {
      current += ch;
    }
  }
  parts.push(current);

  const segments = parts.map(part => {
    const match = /^([^[\]]+)(?:\[([^=\]]+)=([^\]]*)\])?$/.exec(part);
    if (!match) throw new Error(`Bad assertion path "${expression}" at "${part}"`);
    const [, name, child, expected] = match;
    return { name, predicate: child ? { child, value: glob(expected) } : undefined };
  });
  return { segments, value: value === undefined ? undefined : glob(value) };
}

function isElement(node: XmlNode): node is Record<string, unknown> {
  return typeof node === 'object' && node !== null && !Array.isArray(node);
}

function textOf(node: XmlNode): string {
  if (typeof node === 'string') return node.trim();
  if (isElement(node) && typeof node._ === 'string') return node._.trim();
  return '';
}

function childrenNamed(node: XmlNode, name: string): XmlNode[] {
  if (!isElement(node)) return [];
  const wanted = name.toLowerCase();
  return Object.entries(node)
    .filter(([key]) => key !== '$' && key !== '_' && key.toLowerCase() === wanted)
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]));
}

function selfAndDescendants(node: XmlNode): XmlNode[] {
  if (!isElement(node)) return [node];
  const below = Object.entries(node)
    .filter(([key]) => key !== '$' && key !== '_')
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .flatMap(selfAndDescendants);
  return [node, ...below];
}

/** A predicate's `child` is a child element, or an attribute when it starts with `@`. */
function satisfies(node: XmlNode, predicate: NonNullable<Segment['predicate']>): boolean {
  if (predicate.child.startsWith('@')) {
    if (!isElement(node) || !isElement(node.$)) return false;
    const attribute = node.$[predicate.child.slice(1)];
    return typeof attribute === 'string' && predicate.value.test(attribute);
  }
  return childrenNamed(node, predicate.child).some(c => predicate.value.test(textOf(c)));
}

/** Does the path, read from the root element's content, select at least one node? */
export function pathMatches(root: XmlNode, expression: string): boolean {
  const { segments, value } = parsePath(expression);
  let nodes: XmlNode[] = [root];
  for (const segment of segments) {
    if (segment.name === '**') {
      nodes = nodes.flatMap(selfAndDescendants);
      continue;
    }
    nodes = nodes.flatMap(n => childrenNamed(n, segment.name));
    if (segment.predicate) {
      const predicate = segment.predicate;
      nodes = nodes.filter(n => satisfies(n, predicate));
    }
  }
  return value === undefined ? nodes.length > 0 : nodes.some(n => value.test(textOf(n)));
}

/**
 * Is the object's own property `expression` (`EntityCategory=Master`) carried by an absent
 * element? The platform's serializer leaves a property out when it holds its default, so the
 * file then says the value by not naming it. An element that is there is judged by its text.
 */
function isAbsentDefault(root: XmlNode, rootElement: string | null, expression: string): boolean {
  const own = /^(\w+)=([^*]+)$/.exec(expression);
  return own !== null && childrenNamed(root, own[1]).length === 0 && isOmittedDefault(rootElement, own[1], own[2]);
}

/** All X++ under `SourceCode`, with whole-line comments removed so they satisfy nothing. */
export function sourceOf(root: XmlNode): string {
  return childrenNamed(root, 'SourceCode')
    .flatMap(selfAndDescendants)
    .map(textOf)
    .filter(Boolean)
    .join('\n')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

export async function parseAotXml(xml: string): Promise<XmlNode> {
  const document = (await parseStringPromise(xml.replace(/^﻿/, ''))) as Record<string, unknown>;
  return Object.values(document)[0];
}

/** Files under `<modelDir>/<folder>` whose name matches the glob of `<folder>/<glob>`. */
export function findObjects(modelDir: string, ref: string): string[] {
  const [folder, name] = ref.split('/');
  const dir = path.join(modelDir, folder);
  if (!fs.existsSync(dir)) return [];
  const wanted = glob(name);
  return fs
    .readdirSync(dir)
    .filter(f => /\.xml$/i.test(f) && wanted.test(f.replace(/\.xml$/i, '')))
    .map(f => path.join(dir, f));
}

/** AOT objects left in the sandbox. Label files are model plumbing, not task residue. */
export function sandboxResidue(modelDir: string): string[] {
  return fs
    .readdirSync(modelDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^Ax[A-Za-z]+$/.test(d.name) && d.name !== 'AxLabelFile')
    .flatMap(d => findObjects(modelDir, `${d.name}/*`).map(f => `${d.name}/${path.basename(f)}`));
}

/**
 * Ids of the labels in the sandbox's label files. They do not make it dirty, because the files
 * belong to the model, but a later task finds them and may reuse them.
 */
export function leftoverLabels(modelDir: string): string[] {
  const root = path.join(modelDir, 'AxLabelFile', 'LabelResources');
  if (!fs.existsSync(root)) return [];
  const ids = fs.readdirSync(root).flatMap(language => {
    const dir = path.join(root, language);
    return fs.statSync(dir).isDirectory()
      ? fs.readdirSync(dir).filter(f => /\.label\.txt$/i.test(f)).flatMap(f =>
          fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
            .filter(line => /^[A-Za-z_@]\w*=/.test(line)).map(line => line.slice(0, line.indexOf('='))))
      : [];
  });
  return [...new Set(ids)];
}

/**
 * X++ that builds generated for data entities that are not in the sandbox: deleted ones, and those
 * of other models that a class extended. No build removes it.
 */
export function leftoverGeneratedSources(modelDir: string): string[] {
  const dir = path.join(path.dirname(modelDir), 'bin', 'GeneratedXppSource');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => {
    const entity = /^DataEntityView_(\w+)\+__Persister__\.xpp$/.exec(f)?.[1];
    return entity !== undefined && !fs.existsSync(path.join(modelDir, 'AxDataEntityView', `${entity}.xml`));
  });
}

async function checkObject(modelDir: string, expectation: ObjectExpectation): Promise<string[]> {
  const { object } = expectation;
  const files = findObjects(modelDir, object);
  if (files.length === 0) return [`${object}: not found`];
  if (files.length > 1) {
    return [`${object}: ambiguous, matches ${files.map(f => path.basename(f)).join(', ')}`];
  }

  const xml = fs.readFileSync(files[0], 'utf8');
  const root = await parseAotXml(xml);
  const rootElement = rootElementOf(xml);
  const holds = (p: string) => pathMatches(root, p) || isAbsentDefault(root, rootElement, p);
  const source = sourceOf(root);
  const matches = (pattern: string) => new RegExp(pattern, 'i').test(source);
  return [
    ...(expectation.has ?? []).filter(p => !holds(p)).map(p => `${object}: missing ${p}`),
    ...(expectation.lacks ?? []).filter(holds).map(p => `${object}: must not have ${p}`),
    ...(expectation.code ?? []).filter(p => !matches(p)).map(p => `${object}: source does not match /${p}/`),
    ...(expectation.codeLacks ?? []).filter(matches).map(p => `${object}: source must not match /${p}/`),
  ];
}

/** Every assertion of the task that does not hold against the model folder. */
export async function checkAssertions(task: EvalTask, modelDir: string): Promise<string[]> {
  const failures: string[] = [];
  for (const expectation of task.expect) {
    failures.push(...(await checkObject(modelDir, expectation)));
  }
  for (const ref of task.absent ?? []) {
    for (const file of findObjects(modelDir, ref)) {
      failures.push(`${ref}: must not exist, found ${path.basename(file)}`);
    }
  }
  return failures;
}
