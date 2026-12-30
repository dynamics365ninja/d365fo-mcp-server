/**
 * The 1-based line of an offset, for rules that report many findings in one source.
 *
 * Counting the newlines before each offset reads the file again for every finding, so
 * the line starts of the last sources are kept. Two of them: a rule usually switches
 * between the source and its masked copy.
 */
const REMEMBERED = 2;
const remembered: { code: string; starts: number[] }[] = [];

function lineStarts(code: string): number[] {
  const known = remembered.find(r => r.code === code);
  if (known) return known.starts;

  const starts = [0];
  for (let i = code.indexOf('\n'); i !== -1; i = code.indexOf('\n', i + 1)) starts.push(i + 1);
  remembered.unshift({ code, starts });
  remembered.length = Math.min(remembered.length, REMEMBERED);
  return starts;
}

export function lineNumber(code: string, index: number): number {
  const starts = lineStarts(code);
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= index) low = mid + 1;
    else high = mid;
  }
  return Math.max(1, low);
}
