/**
 * `labels` write-plumbing parameter specs — fetched on demand instead of being
 * inlined in the wire schema.
 *
 * Same trade as issue #825 made for d365fo_file and generate_object: `labels`
 * was the single largest tool in the ListTools payload (6,197 of 53,450 chars,
 * against a 6,200 per-tool cap), and most of that was create/rename plumbing —
 * packageName, packagePath, projectPath, solutionPath, addToProject,
 * createLabelFileIfMissing, sortLabels, languages, searchPaths, updateIndex,
 * allowExtensionLabelFile, defaultComment, description. Every one of them is
 * auto-resolved in the normal path, so the overwhelmingly common call never
 * names any of them — yet all thirteen were re-sent on every single request.
 *
 * They remain fully accepted: the handler merges `{...args, ...args.params}`,
 * so both the flat and the nested spelling work. Reachable as
 * get_knowledge(kind="op-spec", topic="labels").
 *
 * tests/tools/labelsOpSpecs.test.ts guards that the schema and this file do not
 * drift apart — a parameter must be in exactly one of them.
 */

/** Parameter name → its contract. Everything here is accepted but unpublished:
 *  the thirteen above left the wire schema, and createIfMissing was added here
 *  rather than to it (the payload had 124 chars of headroom). */
export const LABELS_OVERRIDE_PARAMS: Record<string, string> = {
  packageName:
    '[create|rename|delete] Package name for the model. Auto-resolved if omitted.',
  packagePath:
    '[create|rename|delete] Root packages path. Auto-detected from environment config if omitted.',
  projectPath:
    '[create] Path to the .rnrproj project file. Auto-detected from .mcp.json if omitted.',
  solutionPath:
    '[create] Path to the .sln solution directory. Fallback to find .rnrproj if projectPath is not set.',
  addToProject:
    '[create] Add label file XML descriptors to the VS project (default: true).',
  createIfMissing:
    '[create] Upsert-lite: create the label when absent, and when it already exists reuse it ' +
    '(existing text untouched) and report "@labelFileId:labelId" as a success instead of an ' +
    '"already exists" warning. Default false — PASS IT. A search before a create is never ' +
    'necessary with it: this one call IS the search-then-create pair. Combine with labels[] to ' +
    'do a whole object\'s labels in one call. It never overwrites — use action="update" for that.',
  createLabelFileIfMissing:
    '[create] Create the AxLabelFile structure if missing (default: true). A wrong-path guard still ' +
    'fails loudly when the model directory is not found, so no phantom file is produced. ' +
    'Set false to fail fast instead.',
  sortLabels:
    '[create] Sort labels alphabetically in .label.txt (default true, from LABEL_SORT_ORDER env; ' +
    'false = append at end).',
  languages:
    '[create] string[] — restrict which language .label.txt files are written (e.g. ["en-US"]). ' +
    'Omitted = every language the label file already has; a supplied translation adds a language ' +
    'only when LABEL_LANGUAGES lists it (exact code, fi is not fi-FI), else it is reported as "Not ' +
    'written"; a label file with no language yet starts with every LABEL_LANGUAGES language. Pass ' +
    'it only to add a language to a label file on purpose.',
  defaultComment:
    '[create] Developer comment for languages without an explicit comment. On update, an existing ' +
    'comment is replaced only by a comment, defaultComment or description the call states.',
  description:
    '[create] Label description (comment line in .label.txt). Defaults to the VS project name from ' +
    '.rnrproj when omitted, then falls back to labelFileId. Per-translation comment and ' +
    'defaultComment take priority.',
  force:
    '[delete] Delete the label even though X++ / XML still references it (default false: the delete is ' +
    'refused and the references are listed). The references then no longer resolve.',
  searchPaths:
    '[rename|delete] string[] — additional absolute directory paths to scan for X++ / XML references.',
  updateIndex:
    '[create|rename] Update the MCP label index after writing (default: true).',
  allowExtensionLabelFile:
    '[create|rename|delete] Allow writing to a label file EXTENSION ("_Extension" marker). Default false — ' +
    "new labels belong in the model's ORIGINAL label file.",
  idPrefix:
    '[list] Only labels whose id starts with this text (case-insensitive).',
  comment:
    '[list] Only labels whose developer comment (the " ;text" line under the label, any language) contains ' +
    'this text, case-insensitive substring — e.g. a ticket tag "TICKET-101". (search matches comments too, ' +
    'through the index.)',
  missingLanguage:
    '[list] Only labels with no non-empty translation in this language, e.g. "fi" (exact code, case-insensitive). ' +
    'Judged from the .label.txt files on disk, so a language left out of LABEL_LANGUAGES is not "missing". ' +
    'Labels whose translation merely equals en-US are NOT detected.',
  audit:
    '[list] true = audit the label files of `model` (all of them, or labelFileId) instead of listing: ' +
    'missing translations per language, texts equal to en-US in another language, empty en-US texts, ' +
    'one en-US text under several ids, labels no custom-model file refers to, and references to ids ' +
    'the label file does not define. Read-only. maxResults = ids shown per finding (default 10).',
  references:
    '[list, audit=true] false = skip the two reference checks (they read every file of the custom models).',
  export:
    '[list] "xliff" | "csv": export the label file (model + labelFileId) instead of listing it. XLIFF 1.2 holds ' +
    'one source (sourceLanguage, default en-US) and one targetLanguage; CSV holds labelId, comment and one column ' +
    'per language (languages[] picks them). idPrefix / missingLanguage narrow the labels. Written to outputPath ' +
    '(absolute) or returned inline when short.',
  targetLanguage:
    '[list export=xliff | update importFile] Target language of the XLIFF (import: overrides the file\'s target-language).',
  sourceLanguage:
    '[list export=xliff] Source language, default en-US.',
  outputPath:
    '[list export] Absolute path of the file to write. Without it the export is returned inline (refused when long). Not on a read-only server.',
  importFile:
    '[update] Absolute path of a .xlf/.xliff or .csv file (format=csv for another extension) to import into the label ' +
    'file (model + labelFileId). Only labels the file already has change; an empty text never clears one; a language ' +
    'without a .label.txt is skipped. Written through the normal update, one call per language. dryRun=true lists ' +
    'the changes and writes nothing. CSV: a labelId column, an optional comment column, one column per language.',
  format:
    '[update importFile] "csv" when the file has no .csv extension; anything else is read as XLIFF.',
  externalize:
    '[create] Move the hard-coded strings of ONE object into labels: the absolute path of its AOT XML file, or ' +
    'its name with objectType. Finds label properties holding raw text (Label, HelpText, Caption, Text, ' +
    'Description, DeveloperDocumentation, ToolTip) and double-quoted texts passed to info/warning/error/' +
    'checkFailed. DRY RUN unless dryRun=false: lists per text the label it would reuse (same text in the model) ' +
    'or create, and writes nothing. dryRun=false creates the labels in labelFileId (default: the model\'s own ' +
    'label file) and writes the references into the file. Only models this workspace develops.',
  objectType:
    '[create externalize] Object type when externalize is a name, e.g. "table", "form", "class".',
  offset:
    '[list] Labels to skip (default 0). The answer names the next offset; repeat the same filters with it.',
  exact:
    '[search] true = exact lookup: the labels whose TEXT equals the given text after normalising both ' +
    'sides (Unicode NFC, trimmed, inner whitespace runs as one space, case-insensitive incl. umlauts). ' +
    'No word match, substring, stemming or ranking. Searches every label file and model in that ' +
    'language; model / labelFileId narrow it. Text from query (string or string[], in `language`, ' +
    'default en-US) and/or texts[]. Answer, one block per text: `"<text>" (<language>) — N exact match(es):`, ' +
    'with more than one match a distribution line `N exact matches: <model> (custom): <file> n; ' +
    '<model>: <file> n, <file> n` (custom models first, then by count; at most 8 model/label-file groups, ' +
    'then "and N more groups"), then `@File:Id  [model]  <language>: "<text>"` per listed match followed by ' +
    'that label\'s other indexed languages, one line each, then `… and N more exact match(es)`. Listed ' +
    'order is fixed: custom models (CUSTOM_MODELS, EXTENSION_PREFIX, D365FO_MODEL_NAME) first, then label ' +
    'file id, then label id, case-insensitive; the cut (maxMatches) comes after sorting, so a custom copy ' +
    'is never the one left out. With no custom model configured every model counts as standard. ' +
    'No match: `no exact match for "<text>" (<language>)`, with "language X is not indexed" when it has ' +
    'no rows, and a warning when the candidate set was cut off. Not counted toward the search-call budget ' +
    'and never answered with a STOP notice: it is deterministic, so one call per label and language is fine.',
  maxMatches:
    '[search, exact=true] Integer 1..50, default 20: exact matches listed per text (each with its ' +
    'translations). The count, the distribution line and "… and N more" always cover all of them. ' +
    'Out of range is an error.',
  texts:
    '[search, exact=true] [{language, text}, …], max 12 per call together with query — e.g. ' +
    '[{language:"en-US", text:"Posting"}, {language:"de", text:"Buchungen"}]. Each entry is looked up ' +
    'on its own; a missing language means `language` (default en-US).',
};

/** The contract rendered for get_knowledge(kind="op-spec", topic="labels"). */
export function renderLabelsOpSpec(): string {
  return [
    'labels — list filters (action=list), write plumbing (create / rename / delete / delete-file) and exact search (action=search, exact=true)',
    '',
    'Exact lookup — "which label\'s text is exactly X?", one call per label is fine:',
    '  labels(action="search", exact=true, query="Posting")',
    '  labels(action="search", params={exact:true, texts:[{language:"en-US", text:"Posting"},',
    '                                                     {language:"de", text:"Buchungen"}]})',
    '  labels(action="search", exact=true, query="Buchungen", language="de", maxMatches=5)',
    '',
    'FIRST, the shape that removes the round trips (measured over 1,515 real MCP',
    'calls: 268 `labels` calls against 171 writes, and `labels`→`labels` the most',
    'frequent consecutive pair in the corpus, 177 times — nearly all of it',
    'search-then-info-then-create, once per label):',
    '  • createIfMissing=true — do NOT search first. It creates when absent and',
    '    reuses when present, so the create IS the search.',
    '  • labels=[{labelId, translations}, …] — every label of an object in ONE',
    '    call, shared labelFileId/model at the top level.',
    '  • labels[] works the same under action="update": every entry overwrites',
    '    its label\'s text, a failed entry does not stop the rest, and the reply',
    '    header counts updated / unchanged / failed.',
    '  • query=["…","…","…"] on search — several phrasings in ONE call.',
    '  • best of all, no `labels` call at all: d365fo_file create/modify resolve a',
    '    raw-text label / fieldLabel to an existing or new @Ref by themselves and',
    '    report which one they used (autoCorrect=false opts out).',
    '',
    'List — labels(action="list", model, labelFileId [, language, maxResults, verbose, params={idPrefix, comment, missingLanguage, offset}]):',
    '  the labels of ONE label file, read from its .label.txt files on disk (every language, not only the indexed ones),',
    '  in file order: one line per label, `@File:Id — "text"  ;comment` (text and comment in `language`, default en-US),',
    '  verbose=true = every language per label. Filters combine (AND). Paged: maxResults default 50, max 500, and the',
    '  page is also cut at ~10,000 characters; the footer then reports how many more matched, the total and the exact',
    '  next call (params={offset:N}). Example — labels of one ticket still missing Finnish:',
    '    labels(action="list", model="ContosoExt", labelFileId="ContosoExt", params={comment:"TICKET-101", missingLanguage:"fi"})',
    '',
    'Audit — labels(action="list", model, params={audit:true} [, labelFileId, maxResults, references]):',
    '  every label file of the model (or the one named), read from disk: missing translations per language,',
    '  texts equal to en-US in another language, empty and repeated en-US texts, labels no custom-model file',
    '  refers to, and references to ids the file does not define. Read-only. Example:',
    '    labels(action="list", model="ContosoExt", params={audit:true})',
    '',
    'Delete — labels(action="delete", labelId="MyLabel" | "@MyFile:MyLabel", labelFileId, model):',
    '  removes the label line and its " ;comment" line(s) from the .label.txt of EVERY language of the',
    '  label file (encoding, line endings and order kept) and from the index. X++ and AOT XML of the',
    '  model (+ searchPaths) are scanned for "@File:Id" first; any reference refuses the delete and is',
    '  listed, unless force=true. dryRun=true shows what would be removed and writes nothing. A label',
    '  file EXTENSION is refused unless allowExtensionLabelFile=true.',
    '',
    'Delete a whole label file — labels(action="delete-file", labelFileId, model):',
    '  removes every <labelFileId>_<lang>.xml descriptor, every .label.txt and their entries in each',
    '  project of the model (projectPath adds one more). Refused while any .label.txt still holds a',
    '  label: action="delete" those first (it checks references), or force=true to discard them',
    '  unchecked. dryRun=true lists the files. Standard Microsoft models are refused.',
    'removeFromProject=false / updateIndex=false skip the project and index steps.',
    '',
    'These are accepted flat or nested in `params`; all are optional and',
    'auto-resolved when omitted, which is why they are not in the wire schema.',
    'The published schema already carries everything a normal call needs:',
    'action, labelId, labelFileId, model, translations[], labels[], query,',
    'language, maxResults, verbose, oldLabelId, newLabelId, dryRun.',
    '',
    ...Object.entries(LABELS_OVERRIDE_PARAMS).map(([k, v]) => `  ${k}: ${v}`),
  ].join('\n');
}
