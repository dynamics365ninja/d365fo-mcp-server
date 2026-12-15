/**
 * Reading a file the way the modify operations compare caller-supplied X++
 * against it. Moved unchanged from modifyD365File.ts, which still uses it.
 */

import * as fs from 'fs/promises';

/** File content, CRLF- and BOM-normalised, for matching caller-supplied X++ against. */
export async function readForMatching(filePath: string): Promise<string | null> {
  try {
    return (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}
