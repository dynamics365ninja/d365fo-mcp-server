/**
 * Configuration of the optional TFVC tool, shared by publication, the tool itself and the
 * TFVC-aware undo / workspace-changes paths.
 */

export interface TfvcConfig {
  tfPath?: string;
  collectionUrl?: string;
  extraPaths: string[];
  resolveState?: string;
  timeoutMs: number;
  /** Never logged, never returned. */
  pat?: string;
}

const yes = (value?: string) => /^(true|1|yes|on)$/i.test(value?.trim() ?? '');
const text = (value?: string) => (value?.trim() ? value.trim() : undefined);

export function isTfvcEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return yes(env.D365FO_TFVC_ENABLED);
}

export function resolveTfvcConfig(env: NodeJS.ProcessEnv = process.env): TfvcConfig {
  const seconds = Number(env.D365FO_TFVC_TIMEOUT ?? 300);
  if (!Number.isInteger(seconds) || seconds < 10 || seconds > 1800) throw new Error('D365FO_TFVC_TIMEOUT must be between 10 and 1800');
  return {
    tfPath: text(env.D365FO_TF_PATH),
    collectionUrl: text(env.D365FO_TFVC_COLLECTION)?.replace(/\/+$/, ''),
    extraPaths: (env.D365FO_TFVC_EXTRA_PATHS ?? '').split(/[,;]/).map(s => s.trim()).filter(Boolean),
    resolveState: text(env.D365FO_TFVC_RESOLVE_STATE),
    timeoutMs: seconds * 1000,
    pat: text(env.AZURE_DEVOPS_PAT),
  };
}
