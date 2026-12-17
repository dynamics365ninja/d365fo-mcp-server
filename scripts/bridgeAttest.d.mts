/** Types of the two functions the tests use; the script itself is plain JS, run by node. */
export function collectSources(dir: string): string[];
export function hashSources(dir?: string, root?: string): { hash: string; fileCount: number };
