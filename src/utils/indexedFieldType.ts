/**
 * What the index stores as the signature of a table field: its EDT or enum, or the bare base
 * type ("Int64") when the field has neither.
 */

import { isKernelEdt } from '../knowledge/kernelEdts.js';
import { type AxFieldBaseType, normalizeFieldBaseType } from './axFieldTypes.js';
import { type DbLike, hasSymbol } from './symbolLookup.js';

/** The base type a field signature states, or undefined when it names an EDT or enum. */
export function indexedFieldBaseType(db: DbLike, signature: string): AxFieldBaseType | undefined {
  const base = normalizeFieldBaseType(signature);
  if (!base) return undefined;
  return hasSymbol(db, signature, 'edt') || hasSymbol(db, signature, 'enum') || isKernelEdt(signature)
    ? undefined
    : base;
}
