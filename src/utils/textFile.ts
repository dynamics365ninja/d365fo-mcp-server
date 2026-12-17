/**
 * Read a text file somebody else saved.
 *
 * Windows PowerShell 5.1 does not write plain UTF-8: `-Encoding utf8` puts a byte
 * order mark in front, `>` and Out-File write UTF-16. JSON.parse refuses the first,
 * and the second read as UTF-8 is noise. Use these for files a person or another
 * program saves (configuration, .env, an editor's .mcp.json), not for our own.
 */
import { isUtf8 } from 'node:buffer';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

function isUtf16(head: Uint8Array): boolean {
  return head[0] === 0xff && head[1] === 0xfe;
}

/** The text of a UTF-8 or UTF-16 (little endian) file, without its byte order mark. */
export function decodeText(bytes: Buffer): string {
  return bytes.toString(isUtf16(bytes) ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
}

const ANSI = 'it is saved in the ANSI code page (PowerShell 5.1 Set-Content does that), so its non-ASCII characters are lost here: save the file as UTF-8';

/**
 * Why the characters of a file cannot all be read, or null (also when there is no such file). Which
 * code page it was is not to be told from the bytes, so it is not guessed; writing the text back
 * would put U+FFFD in place of every such character.
 */
export function notUtf8Problem(file: string): string | null {
  try {
    const bytes = readFileSync(file);
    return isUtf16(bytes) || isUtf8(bytes) ? null : ANSI;
  } catch {
    return null;
  }
}

export function readTextSync(file: string): string {
  return decodeText(readFileSync(file));
}

export async function readText(file: string): Promise<string> {
  return decodeText(await readFile(file));
}

/** For a library that opens the file itself: the encoding option to pass, none for UTF-8 or a file that is not there. */
export function encodingOption(file: string): { encoding?: 'utf16le' } {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const head = new Uint8Array(2);
    readSync(fd, head, 0, 2, 0);
    return isUtf16(head) ? { encoding: 'utf16le' } : {};
  } catch {
    return {};
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Why a .env is only half readable, or null (also when there is no such file).
 *
 * PowerShell 5.1's `>>` appends UTF-16 to a UTF-8 file, cmd's `>>` appends plain text to a UTF-16
 * one. Either way a parser skips those lines without an error, and writing the file back destroys
 * them. UTF-16 leaves NUL bytes in the first; in the second, `NAME=` as consecutive bytes is
 * possible only for plain text.
 */
export function envFileProblem(file: string): string | null {
  const mixed = mixedEncodingProblem(file);
  if (mixed) return mixed;
  // A lost character in a comment changes no setting. The bytes decide: a U+FFFD an earlier version
  // wrote is valid UTF-8, and saving the file again would not remove it.
  return notUtf8Problem(file) && readTextSync(file).split('\n').some(line => line.includes('\uFFFD') && !/^\s*#/.test(line))
    ? ANSI : null;
}

/** The part of envFileProblem() that loses whole lines, so that the file must not be taken for the settings. */
export function mixedEncodingProblem(file: string): string | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch {
    return null;
  }
  const mixed = isUtf16(bytes) ? /\w{3,}=/.test(bytes.toString('latin1')) : bytes.includes(0);
  return mixed
    ? 'it mixes UTF-8 and UTF-16 lines (Windows PowerShell appends UTF-16 with ">>"), so some cannot be read: save the file as UTF-8'
    : null;
}
