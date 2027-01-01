# Working on this repository

These instructions are for contributing to this repository. Instructions for end users of the MCP
server in their X++ workspaces live in `.github/copilot-instructions.md` (which users copy to their
own workspace as `CLAUDE.md`, see docs/SETUP.md) and in the `xpp_system_instructions` prompt
(src/prompts/systemInstructions.ts). Edit those, not this file, to change agent behaviour in users'
workspaces.

## No real customer or project names

Tests, fixtures, examples, comments, docs, commit messages, branch names and PR titles and
descriptions must not contain names taken from real D365FO environments: models, packages, label
file IDs, object names, prefixes, paths or company names. This applies even when you used such an
environment to check how Visual Studio or D365FO really behaves (e.g. copying the exact bytes of a
file it wrote).

Treat every name you read on this machine as real unless it belongs to a Microsoft standard model.
That covers PackagesLocalDirectory, the user's solutions, `.rnrproj` and `.mcp.json` files, the
d365fo MCP index, label files and the AOS database. Microsoft standard objects (`CustTable`,
`SalesLine`, `SYS` labels, …) and demo data (`USMF`, `DEMF`) are fine.

Use the generic names the repo already uses: `ContosoExt` / `ContosoCore` for models and packages,
`ContosoExt` (or `MyModel`) for label file IDs, and a `Contoso` prefix for objects
(`ContosoRentEquipmentTable`).

Before finishing a change, run `git diff` and look at every name that isn't Microsoft's. If you
can't tell whether it is real, rename it to a `Contoso…` name or ask.

## CHANGELOG entry with every change

Every change that a user, or an agent using the server, can notice gets an entry in
[CHANGELOG.md](CHANGELOG.md) in the same commit or PR as the change itself — not later, and not left
for the release PR.

- **Needs an entry:** tool results, schemas and descriptions; the system prompt and knowledge
  files; configuration and env vars; the C# bridge; install and deploy scripts; dependency bumps;
  docs that users act on.
- **Exempt:** refactors with no observable effect, test-only, CI-only, eval-corpus-only and
  contributor-only changes (like this file). If unsure, write the entry.

Where and how:

- Put it under `## [Unreleased]`, in the matching subsection: `### Added`, `### Changed`,
  `### Fixed`, `### Removed`, `### Security` or `### Dependencies` (create it if missing). Never
  write under a released version heading, bump `package.json` or add version headings; the release
  PR does that.
- A change that renames, retires or unpublishes a tool or parameter is breaking for anyone's
  prompts: also add a bullet under `### Breaking` saying what callers must change (see *Versioning*
  in CHANGELOG.md).
- Follow the existing style: one bullet per change, starting with a **bold one-sentence summary**
  written from the user's point of view, then the cause, the old and new behaviour, and anything
  the user must do (re-index, change config), concretely. Add the issue number in parentheses when
  there is one. Hard-wrap lines at about 90 columns and indent continuation lines by two spaces.
- Write the entry before you report the change as done, and update it if the scope of the change
  shifts during review.

## Tests must pass on Linux

CI runs the tests on Linux, where a backslash is an ordinary character in a file name. Build a path
that the code under test reads or writes with `path.join('K:\\PackagesLocalDirectory', …)`, not as
one string with backslashes. Otherwise a test with an in-memory file system passes on Windows and
does not find its file in CI.

## Adding an object kind, or a stored value, to the symbol index

A full build and a re-index of one file must store the same rows, so both go through
`src/metadata/objectRows.ts`. Do not insert an object's rows anywhere else (forms are the one
exception: `writeFormSymbols` in `src/metadata/symbolIndex.ts`).

- **New object kind:** add its folder to `AOT_EXTRACTORS` (scripts/extract-metadata.ts) and to
  `EXTRACTED_DIRS` (src/metadata/symbolIndex.ts), and its type and reader to
  `src/tools/sdlc/updateSymbolIndex.ts`. A kind that needs only a name, a label and a signature
  is one line in `src/metadata/simpleObjectKinds.ts` instead.
- **New table:** give it a `model` column, fill it in `WRITERS` and list it in `DETAIL_TABLES`,
  so a re-index removes the old rows. A table with rows for every kind (`label_uses`) is
  cleared in `clearObjectRows` itself.
- **Every new kind, table or column:** add the value to an object in
  `tests/fixtures/aotObjectVersions.ts`, different in the `old` and the `new` version.

`tests/metadata/reindexMatchesBuild.test.ts` compares the two ways and fails when a folder, table
or column has no example. Add to its exception lists only what does not come from an object's file.

## Opening a file whose path comes from the symbol index

`file_path` can be relative to the packages folder
(`ContosoExt/ContosoExt/AxEnum/ContosoStatus.xml`): a full build stores custom models that
way, while a re-index of one file stores the full path. In a downloaded index it is the path
of the build agent. Never open it as it is. Resolve it with a function of
`src/utils/indexedFilePath.ts`, the one lookup for all of them, or read the object with
`readIndexedXml` (`src/utils/indexedXmlLookup.ts`). A file that cannot be read means
"unknown", not "nothing found"; `indexedPathIsMissing` tells when it was deleted. Test with
both shapes, as in `tests/tools/indexedPathsInConfiguredFolders.test.ts`.

## Changing a table of the symbol index that older servers read

Servers of different versions can open the same index file. When a change removes or renames a
table or column, or gives its values another meaning, servers without the change answer wrongly
and without an error.

- Add a line to `BREAKING_INDEX_CHANGES` (`src/metadata/breakingIndexChanges.ts`), so that they
  refuse the file, and a `### Breaking` bullet to the CHANGELOG. Not for a new table, column or
  object kind.
- Never remove or rename a line that is on `main`. On a merge conflict keep the lines of both
  sides, in any order.
- Until the change is on `main`, run it only on a copy of an index (`DB_PATH`). Servers from
  `main` refuse a file that it has opened, also for a rebuild: restore a backup, or stop all
  servers, delete the file and build it again.

`tests/metadata/breakingIndexChanges.test.ts` fails when a table or column disappears, and when
a new one is not in `tests/fixtures/indexTables.ts`. It does not notice another meaning.
