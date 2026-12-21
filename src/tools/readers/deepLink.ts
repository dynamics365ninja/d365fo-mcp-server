/**
 * get_workspace_info(deepLink=...) — the URL that opens a menu item, or runs a class, on the
 * development environment.
 *
 * Built only: nothing is requested from the environment and no browser is opened. The agent
 * hands the URL to the developer (or to a browser tool) after a deploy, instead of spelling
 * `?mi=...` out by hand and getting the menu item type prefix wrong.
 *
 * URL forms (Microsoft Learn, "Create shareable, secure URLs" and the SysClassRunner example):
 *   display menu item  <root>/?cmp=<company>&mi=<Name>
 *   action menu item   <root>/?cmp=<company>&mi=action:<Name>
 *   output menu item   <root>/?cmp=<company>&mi=output:<Name>
 *   class runner       <root>/?cmp=<company>&mi=SysClassRunner&cls=<Class>
 *
 * The environment root comes from the UDE's XPP config (CloudInstanceURL, the URL Visual
 * Studio opens) or, on a classic VM, from the local AOS's web.config.
 */

export type DeepLinkKind = 'display' | 'action' | 'output' | 'class';

export interface DeepLinkTarget {
  kind?: DeepLinkKind;
  name: string;
  company?: string;
}

const KIND_PREFIXES: Record<string, DeepLinkKind> = {
  display: 'display', action: 'action', output: 'output', class: 'class', cls: 'class',
};

const AOT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const COMPANY = /^[A-Za-z0-9_]{1,8}$/;

/**
 * `"Name"`, `"action:Name"`, `"class:Name"`, each optionally `"@<company>"` at the end.
 * Returns an error sentence instead of throwing.
 */
export function parseDeepLinkTarget(raw: unknown): DeepLinkTarget | { error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { error: 'deepLink needs a menu item name, "action:<Name>", "output:<Name>" or "class:<Name>".' };
  }
  let text = raw.trim();
  let company: string | undefined;
  const at = text.lastIndexOf('@');
  if (at >= 0) {
    company = text.slice(at + 1).trim();
    text = text.slice(0, at).trim();
    if (!COMPANY.test(company)) return { error: `"${company}" is not a company id (dataAreaId), e.g. "USMF".` };
  }
  let kind: DeepLinkKind | undefined;
  const colon = text.indexOf(':');
  if (colon >= 0) {
    const prefix = text.slice(0, colon).trim().toLowerCase();
    kind = KIND_PREFIXES[prefix];
    if (!kind) {
      return { error: `"${prefix}:" is not a deep link kind. Use display:, action:, output: or class:.` };
    }
    text = text.slice(colon + 1).trim();
  }
  if (!AOT_NAME.test(text)) return { error: `"${text}" is not an AOT name.` };
  return { kind, name: text, company: company?.toUpperCase() };
}

/** The environment root as `https://host/`, or null when it is not an http(s) URL. */
export function normalizeEnvironmentRoot(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

/** The URL for a resolved target. `kind` must be known by now. */
export function buildDeepLink(root: string, target: Required<Pick<DeepLinkTarget, 'kind' | 'name'>> & { company?: string }): string {
  const params = new URLSearchParams();
  if (target.company) params.set('cmp', target.company);
  if (target.kind === 'class') {
    params.set('mi', 'SysClassRunner');
    params.set('cls', target.name);
  } else {
    params.set('mi', target.kind === 'display' ? target.name : `${target.kind}:${target.name}`);
  }
  // URLSearchParams writes ':' as %3A; the client accepts both, the readable form is the documented one.
  return `${root}?${params.toString().replace(/%3A/gi, ':')}`;
}

/** Index symbol type of each menu item kind. */
export const MENU_ITEM_SYMBOL_TYPES: Array<[DeepLinkKind, string]> = [
  ['display', 'menu-item-display'],
  ['action', 'menu-item-action'],
  ['output', 'menu-item-output'],
];

export interface DeepLinkDeps {
  /** The environment root and where it came from, or null. */
  environmentRoot: () => Promise<{ url: string; source: string } | null>;
  /** Index lookup: is there a symbol of this name and type? Undefined when there is no index. */
  hasSymbol?: (name: string, type: string) => boolean;
  /** Default company when the target names none (the XPP config's DefaultCompany). */
  defaultCompany?: string;
}

/** The answer text of get_workspace_info(deepLink=...). */
export async function deepLinkAnswer(raw: unknown, deps: DeepLinkDeps): Promise<{ text: string; isError?: boolean }> {
  const parsed = parseDeepLinkTarget(raw);
  if ('error' in parsed) return { text: `❌ ${parsed.error}`, isError: true };

  let kind = parsed.kind;
  let resolvedBy = kind ? 'as given' : '';
  if (!kind && deps.hasSymbol) {
    const found: DeepLinkKind[] = [];
    for (const [k, type] of MENU_ITEM_SYMBOL_TYPES) {
      try { if (deps.hasSymbol(parsed.name, type)) found.push(k); } catch { /* no index */ }
    }
    if (found.length === 0) {
      try { if (deps.hasSymbol(parsed.name, 'class')) found.push('class'); } catch { /* no index */ }
    }
    if (found.length > 1) {
      return {
        text: `❌ "${parsed.name}" is a ${found.join(' and a ')} menu item. Name the kind: ` +
          found.map(k => `"${k}:${parsed.name}"`).join(' or ') + '.',
        isError: true,
      };
    }
    if (found.length === 1) {
      kind = found[0];
      resolvedBy = kind === 'class' ? 'no menu item of that name, a class is indexed' : `${kind} menu item in the index`;
    }
  }
  if (!kind) {
    kind = 'display';
    resolvedBy = 'not in the index, assumed a display menu item: prefix action:, output: or class: if it is not';
  }

  const root = await deps.environmentRoot().catch(() => null);
  if (!root) {
    return {
      text: '❌ No environment URL is known, so no deep link can be built. On a UDE it is CloudInstanceURL in the ' +
        'XPP config (%LOCALAPPDATA%\\Microsoft\\Dynamics365\\XPPConfig), on a VM Infrastructure.HostUrl in ' +
        'AosService\\WebRoot\\web.config. Neither was found.',
      isError: true,
    };
  }

  const company = parsed.company ?? (deps.defaultCompany?.trim() ? deps.defaultCompany.trim().toUpperCase() : undefined);
  const url = buildDeepLink(root.url, { kind, name: parsed.name, company });
  return {
    text: [
      `Deep link: ${url}`,
      '',
      `- Target: ${kind === 'class' ? `class ${parsed.name} through SysClassRunner (needs a static main)` : `${kind} menu item ${parsed.name}`} (${resolvedBy}).`,
      `- Environment: ${root.url} (from ${root.source}).`,
      `- Company: ${company ?? 'the user\'s default company (append "@<company>" to choose one)'}.`,
      '- Built only: the environment was not called. It opens what the last deploy put there.',
    ].join('\n'),
  };
}
