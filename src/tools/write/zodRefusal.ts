/** What is wrong with the arguments, in words: the message of a ZodError is a JSON dump. */
export function argumentProblem(err: unknown): string {
  const issues = (err as { issues?: { path: PropertyKey[]; message: string }[] } | null)?.issues;
  return Array.isArray(issues)
    ? issues.map(i => `${i.path.map(String).join('.') || 'arguments'}: ${i.message}`).join('; ')
    : err instanceof Error ? err.message : String(err);
}
