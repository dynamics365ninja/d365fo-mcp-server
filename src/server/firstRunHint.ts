/**
 * First-run hint — tells the agent, and through it the user, that this server
 * has never been set up.
 *
 * An MCP client can start the server before anyone ran `setup` (an install
 * from the GitHub MCP Registry does exactly that). The server still starts: it
 * auto-detects a UDE, answers some calls through the C# bridge, and returns
 * empty results for the rest. The only sign that something is missing is on
 * stderr, which a user in the client never sees — so it looks like the server
 * simply does not work.
 *
 * The hint goes where the agent reads it: the `instructions` of the initialize
 * result, the first tool result of the session, and every get_workspace_info
 * result. Tools are not refused; whatever the bridge can answer stays useful.
 *
 * "Never set up" is deliberately narrow, so a configured server never shows
 * it: stdio transport (an HTTP deployment is configured through its App
 * Settings, with no file at all), no configuration file read, no DB_PATH,
 * METADATA_PATH or blob storage in the environment (someone wiring the server
 * by hand through a `.mcp.json` env block sets those), AND no real index on
 * disk (see INDEX_MIN_BYTES).
 *
 * A configuration that is there but cannot be read is the opposite case and gets its own hint,
 * whatever else is set: "run setup" would send the user away from the file to repair, and silence
 * would let the agent trust a server that runs without its models, paths and write policy.
 */

export interface FirstRunState {
  /** The server talks stdio, i.e. a client spawned it. */
  stdio: boolean;
  /** loadEnv() read a d365fo-mcp.json or a .env. */
  configFileFound: boolean;
  /** Configuration files loadEnv() could not read, or not completely. */
  unreadable: readonly { file: string; error: string }[];
  /** DB_PATH, METADATA_PATH or blob storage set in the real environment. */
  configuredByEnvironment: boolean;
  /** ENV_FILE, when it names a file that is not there. */
  missingEnvFile?: string;
  /** Size of the symbol database file, 0 when there is none. */
  databaseBytes: number;
  /** Running from a git checkout rather than the npm package. */
  fromCheckout: boolean;
}

export const FIRST_RUN_MARKER = 'D365FO MCP server is not set up yet';

/**
 * Below this, the database is the empty schema the server creates on its own
 * first start (about 0.4 MB, in the package's data/ folder) — so "a database
 * file exists" says nothing about setup having run, and the hint must survive
 * the second start. Any real index is hundreds of MB.
 */
export const INDEX_MIN_BYTES = 5 * 1024 * 1024;

/** JSON.parse quotes the text around the error; from a secrets.json that is part of a key. */
function withoutFileContent(error: string): string {
  return error.replace(/,\s*(\.\.\.)?".*$/s, ' (not valid JSON)');
}

export function firstRunHint(state: FirstRunState): string | null {
  if (state.unreadable.length > 0) {
    return [
      "⛔ The server's configuration cannot be read completely, so settings may be missing here (models,",
      'paths, write policy, connections):',
      ...state.unreadable.map(u => `    ${u.file}: ${withoutFileContent(u.error)}`),
      'Tell the user to fix this and restart the MCP server. Until then, confirm the target model with the',
      'user before you write, and do not read empty results as "the object does not exist".',
    ].join('\n');
  }
  if (!state.stdio || state.configFileFound || state.configuredByEnvironment) return null;
  if (state.databaseBytes >= INDEX_MIN_BYTES) return null;
  const command = state.fromCheckout ? 'npm run setup' : 'npx d365fo-mcp setup';
  const where = state.fromCheckout ? ' in the folder this server was cloned to' : '';
  if (state.missingEnvFile) {
    return [
      `⚙️ ${FIRST_RUN_MARKER}: ENV_FILE names ${state.missingEnvFile}, and there is no such file. Tell the user`,
      'to correct ENV_FILE in the MCP client\'s configuration and restart the MCP server, or, when the server was',
      `never set up, to run \`${command}\`${where}. Until then, do not read empty results as "the object does not exist".`,
    ].join('\n');
  }
  return [
    `⚙️ ${FIRST_RUN_MARKER}: it found no configuration and no metadata index, so search and`,
    'object lookups return little or nothing. Tell the user to run this once in a terminal on',
    `this machine${where}, answer its questions, and then restart the MCP server:`,
    '',
    `    ${command}`,
    '',
    'It needs Node.js 24 or later. Until then, do not read empty results as "the object does',
    'not exist".',
  ].join('\n');
}

/** Put `note` in front of the first text item of a tool result. */
export function prependNote(result: any, note: string): any {
  if (!result?.content?.length) return result;
  const content = result.content.map((item: any, i: number) =>
    i === 0 && item.type === 'text' && typeof item.text === 'string'
      ? { ...item, text: `${note}\n\n${item.text}` }
      : item,
  );
  return { ...result, content };
}

/**
 * Decides which tool results carry the hint: the first one of the session,
 * then get_workspace_info every time (that is where an agent goes to find out
 * why results look wrong).
 */
export function createFirstRunNotice(hint: string | null | undefined): (toolName: string, result: any) => any {
  if (!hint) return (_toolName, result) => result;
  let shown = false;
  return (toolName, result) => {
    if (shown && toolName !== 'get_workspace_info') return result;
    const withHint = prependNote(result, hint);
    // A result with no text to carry it does not count as shown.
    if (withHint !== result) shown = true;
    return withHint;
  };
}

/**
 * Wrap a tools/call handler so every result passes through the notice — the
 * early returns included: the first call of an unconfigured server is as
 * likely to be refused or deduplicated as answered.
 */
export function withFirstRunNotice<Req extends { params: { name: string } }, Extra>(
  hint: string | null | undefined,
  handler: (request: Req, extra: Extra) => Promise<any>,
): (request: Req, extra: Extra) => Promise<any> {
  const notice = createFirstRunNotice(hint);
  return async (request, extra) => notice(request.params.name, await handler(request, extra));
}
