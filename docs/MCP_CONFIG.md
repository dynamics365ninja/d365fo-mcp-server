<sub>[README](../README.md) › [Docs](README.md) › `.mcp.json` reference</sub>

# 🔌 `.mcp.json` reference

`.mcp.json` tells the MCP client how to reach the server and tells the server where your D365FO
project lives. Without it the server still works, but file creation may target the wrong model.

> [!TIP]
> Step-by-step setup: [QUICK_START.md](QUICK_START.md) · scenarios: [SETUP.md](SETUP.md) · every
> setting in the config file: [CONFIGURATION.md](CONFIGURATION.md)

---

## Minimal configuration

```json
{
  "servers": {
    "d365fo-mcp-tools": {
      "command": "node",
      "args": ["K:\\d365fo-mcp-server\\dist\\index.js"],
      "env": {
        "D365FO_WORKSPACE_PATH": "K:\\AosService\\PackagesLocalDirectory\\YourPackage\\YourModel"
      }
    }
  }
}
```

One path, three derived values — plus automatic `.rnrproj` discovery:

| Derived | Example |
|---|---|
| `packagePath` | `K:\AosService\PackagesLocalDirectory` |
| `packageName` | `YourPackage` |
| `modelName` | `YourModel` |

---

## Transports

| | stdio (recommended locally) | HTTP (Azure / `npx d365fo-mcp start`) |
|---|---|---|
| Config key | `command` + `args` + `env` | `url` |
| Started by | the MCP client (VS / Claude), no port | you / Azure |
| Process / memory | one process **per client** — each loads its own copy of the symbol index (~1.5 GB) | one shared process — index loaded **once** for all connected clients |
| Workspace context | full (`env` block) | headers only — limited |
| Auth | n/a | optional `headers: { "X-Api-Key": "..." }` |

> [!IMPORTANT]
> **stdio:** `DB_PATH` / `LABELS_DB_PATH` must be **absolute** — the working directory is controlled
> by the client, not the repo.

> [!NOTE]
> **HTTP:** `D365FO_WORKSPACE_PATH` cannot be passed (no subprocess). For reliable model targeting
> combine HTTP search with a stdio write-only companion ([hybrid](#hybrid-mode-summary)).

> [!TIP]
> **Several clients on one code base** (e.g. VS Code + the CLI at once)? Prefer one local HTTP
> instance ([Scenario C](SETUP.md#scenario-c--local-http)). stdio spawns a separate subprocess per
> client, so each one loads its own ~1.5 GB index; a single HTTP instance loads it once and serves
> them all.

---

## D365FO context variables

Set in the `env` block. The legacy `"context": {...}` block is **deprecated** — VS treats every key
under `servers` as a server definition.

| Variable | Required | Purpose |
|---|---|---|
| `D365FO_WORKSPACE_PATH` | recommended | `...\PackagesLocalDirectory\<Package>\<Model>` — packagePath/packageName/modelName derived automatically |
| `D365FO_SOLUTIONS_PATH` | recommended | folder with your `.rnrproj` files — scanned at startup for model auto-detection and project switching |
| `D365FO_PROJECT_PATH` | optional | pin an exact `.rnrproj` (multiple projects in one solution) |
| `D365FO_SOLUTION_PATH` | optional | `.sln` folder, used when `projectPath` is not set |
| `D365FO_PACKAGE_PATH` | optional | explicit PackagesLocalDirectory — only when `workspacePath` is not set |
| `D365FO_DEFAULT_TAG` | optional | A `<Tags>` value (any label: a ticket key, a project or feature name; e.g. `ABC-123`, `INVENTORY` or `INVENTORY, ABC-1`) written on every object `d365fo_file` creates and on every element an add-* operation adds (field, relation, index, field group, enum value, method) when the call passes no `tags` of its own. Never overrides a tag already present; a call opts out with `tags=""`. Unset = no tag unless the call passes one. Set it in the instance's `.env` for the work in hand and change it when that changes (read at start-up: restart the server) |
| `D365FO_PROJECT_MEMBERSHIP` | optional | `active` (default) or `owner`. A write to an object that another project of the model already references adds a second reference to the active project; with `owner`, an object referenced by exactly one project stays there and the reply says so. New objects and objects in several projects are unaffected |
| `D365FO_MODEL_NAME` | optional | explicit model override (always wins) |
| `D365FO_DEV_ENVIRONMENT_TYPE` | optional | `auto` (default) / `traditional` / `ude` |
| `D365FO_CUSTOM_PACKAGES_PATH` | UDE / repo layouts | custom **write root**. UDE: X++ root (`ModelStoreFolder`), auto-detected. Traditional: the package root holding your custom models when they live **outside** `PackagesLocalDirectory` (e.g. a Git checkout junctioned into PLD) — see [Symlink / junction layouts](#symlink--junction-layouts) |
| `D365FO_MICROSOFT_PACKAGES_PATH` | UDE only | Microsoft X++ root (`FrameworkDirectory`) — read-only, never a write target |
| `D365FO_BRIDGE_LOG_FILE` | optional | tee **all** C# bridge diagnostics to a file (debugging `d365fo_file` writes) |

## Server variables

| Variable | Default | Purpose |
|---|---|---|
| `MCP_SERVER_MODE` | `full` | `full` (23 tools) / `read-only` (Azure) / `write-only` (hybrid companion) |
| `MCP_TOOL_PROFILE` | `full` | `full` (all 23) / `core` (18-tool create-and-build loop) — shrinks the catalogue when the workspace already runs other MCP servers. `axdb_sql`, `trace_d365fo` and `tfvc` are published in either only once configured |
| `MCP_EXTRA_TOOLS` | — | comma-separated tool names added back on top of `core` (e.g. `security_info,run_systest_class`) |
| `DB_PATH` / `LABELS_DB_PATH` | repo `data/` | absolute paths to the SQLite databases — **required in stdio mode** |
| `GROUNDING_ENFORCE` | off | fail-closed grounding gate for write tools — opt in |
| `GROUNDING_SECRET` | — | shared secret → HMAC-signed portable grounding tokens; required for enforcement in hybrid / scaled-out deployments |
| `FORM_PATTERN_ENFORCE` | on | block form writes on violations the compiler rejects (FP001–FP005, FP007, FP011) |
| `DEBUG_LOGGING` | off | verbose JSON-RPC trace (`[VS→MCP]` / `[MCP→VS]`) on stderr |
| `LOG_FILE` | — | tee all stderr (incl. trace) to a file, append mode, session banner per start |
| `MCP_TOOL_TIMEOUT_MS` | 120000 | catch-all per-request timeout |
| `MCP_TOOL_TIMEOUT_FAST_MS` | 30000 | fast read tools (`search`, `get_*_info`, labels) — raise on slow storage |
| `MCP_TOOL_TIMEOUT_HEAVY_MS` | 600000 | heavy tools (`build_d365fo_project`, sync, BP, tests, reindex) |
| `D365FO_FS_SCAN_TIMEOUT_MS` | 3000 | budget for the filesystem extension-scanner fallback |
| `D365FO_DISABLE_FS_FALLBACK` | off | `true` = trust the index, skip disk scans (recommended in production) |
| `ENV_FILE` | repo `.env` | load an alternative `.env` — the basis of [multi-instance setups](SETUP.md#scenario-f--multiple-instances) |
| `MCP_FORCE_HTTP` | off | prevent stdio detection even when stdin is piped (rare) |

Watch logs live:

```powershell
Get-Content "C:\Temp\d365fo-mcp.log" -Encoding UTF8 -Wait
Get-Content "C:\Temp\d365fo-bridge.log" -Encoding UTF8 -Wait -Tail 50
```

---

## Path resolution order

```mermaid
flowchart LR
    subgraph wt["Write target · traditional"]
        direction LR
        a1["tool argument<br/><code>packagePath</code>"] --> a2["<code>D365FO_PACKAGE_PATH</code>"] --> a3["derived from<br/><code>D365FO_WORKSPACE_PATH</code>"] --> a4["drive scan<br/><code>X:\AosService\PackagesLocalDirectory</code>"]
    end
    subgraph mn["Model name"]
        direction LR
        m1["<code>D365FO_MODEL_NAME</code>"] --> m2["last segment of<br/><code>D365FO_WORKSPACE_PATH</code>"] --> m3["auto-detected<br/>from <code>.rnrproj</code>"]
    end
```

The first source that yields a value wins.

**Write target (traditional):** tool argument `packagePath` → `D365FO_PACKAGE_PATH` → derived from
`D365FO_WORKSPACE_PATH` → drive scan for `<drive>:\AosService\PackagesLocalDirectory`

The drive scan walks C: to Z: and keeps every volume that has an `AosService\PackagesLocalDirectory`,
preferring one that looks populated over an empty stub. That is what makes the server work
unconfigured on any VM image — K: on cloud-hosted environments, C: on the downloadable VHD, J: on
newer images — without a hardcoded drive letter anywhere. The scan is bounded: C:, K:, J: and I:
are probed first and always, the other letters only inside a 2 s budget, because one stat on a
disconnected mapped network drive stalls for the SMB timeout and the scan runs on the first tool
call of a session. `D365FO_SCAN_DRIVES` (e.g. `C,K`) pins the probed letters on a machine where that
happens. `d365fo-mcp doctor` prints what it found, what it skipped, and which probe was slow.

**Write target (UDE):** explicit env paths → XPP config auto-detection
(`%LOCALAPPDATA%\Microsoft\Dynamics365\XPPConfig\`, selected by `XPP_CONFIG_NAME` or newest) →
`D365FO_PACKAGE_PATH` fallback (the legacy `PACKAGES_PATH` spelling still works)

**Model name:** `D365FO_MODEL_NAME` → last segment of `D365FO_WORKSPACE_PATH` (AOT paths only) →
auto-detected from `.rnrproj` (MCP roots / `D365FO_SOLUTIONS_PATH` scan)

A package may contain multiple models — the two-level `workspacePath` encodes both, so writes land
in the right folder without descriptor scanning. Every resolved value and its source is visible in
`get_workspace_info`.

---

## Hybrid mode summary

Two servers, one merged tool list — Copilot/Claude routes calls automatically:

| Instance | Host | Mode | Exposes |
|---|---|---|---|
| `d365fo-azure` | App Service | `read-only` | everything except the eight local build/verify tools |
| `d365fo-local` | Windows VM (stdio) | `write-only` | the eight local tools + `get_object_info`, `labels`, `d365fo_file`, `find_references` |

The write-only companion skips database download entirely — it starts in under a second and needs
no Blob.

Both instances publish `find_references`. The companion's answers come from the developer's
cross-reference database through the C# bridge (on a traditional VM set
`D365FO_XREF_DB_NAME=DYNAMICSXREFDB` in its `env` block; UDE reads it from the XPP config), current
as of the last Visual Studio build with cross-references. The App Service's answers come from its
index, by name. To use only one, hide the other in the client: in the VS Code / Visual Studio tool
picker uncheck it under that server, in Claude Code add `mcp__<server>__find_references` to
`permissions.deny`.

Extension name formats
([CUSTOM_EXTENSIONS.md § Extension name formats](CUSTOM_EXTENSIONS.md#extension-name-formats)) name
extensions on **both** instances: the companion writes them (`d365fo_file`), the App Service names
them in `generate_object` and checks them in `validate_object_naming` / `prepare`. Give both the
same `EXTENSION_*_NAME_FORMAT*` values. The name never depends on the index (the companion has
none), so the same environment gives the same name on both. For several customers on one machine,
add one companion entry per customer (`d365fo-local-<customer>`), each with its own values.

Startup logs confirm the filtering:

```
🔧 Server mode: write-only (from env: write-only)
[MCP Server] Tool list filtered for write-only mode
```

When deploying via the Bicep template or the DevOps pipeline, `MCP_SERVER_MODE=read-only` is set
automatically on the App Service, so the `LOCAL_TOOLS` set (build, DB sync, BP checks, tests, SQL,
trace, reindex, workspace inspection, verify) is not advertised there.

> [!CAUTION]
> **Server modes are not a security boundary.**
>
> - `ALWAYS_TOOLS` — `get_object_info`, `labels`, `d365fo_file`, `find_references` — are advertised
>   in **every** mode. `labels` and `d365fo_file` carry write actions; on Azure those fail because
>   there is no `K:\`, not because the mode blocks them.
> - `read-only` limits *which tools* are reachable, not *who* may reach them. The full read surface
>   returns `source_snippet` fields containing your X++. Authentication is what protects it — see
>   [`API_KEY`](SETUP_AZURE.md#step-2--configure-app-settings), which is required in production.

---

## Several metadata repositories, one writable

When your model builds on other teams' models that live in their own repositories (a foundation
repo, a regional repo and your local repo), list the other repositories as read-only roots:

```json
{
  "environment": {
    "customPackagesPath": "K:\\repos\\local\\Metadata",
    "additionalMetadataPaths": [
      "K:\\repos\\regional\\Metadata",
      "K:\\repos\\foundation\\Metadata"
    ]
  }
}
```

In an `env` block: `D365FO_ADDITIONAL_METADATA_PATHS`, separated by `;`. Each folder is one that
contains package folders. On UDE leave `customPackagesPath` out when the XPP config's
`ModelStoreFolder` is your writable root.

- **Indexed like your own models.** `extract-metadata` and `build-database` read every root, and
  models there count as custom. Run `d365fo-mcp index` after changing the list.
- **Never written.** Create, modify, delete, rename, labels and undo refuse a file or a model in
  these folders, also through a junction. `packagePath` and `D365FO_ALLOW_CROSS_MODEL_WRITE` do not
  change that. Extend the object in your own model instead.
- **Order counts.** Your writable root comes first, then the list, then Microsoft's packages. A
  package in two roots is read from the first. `d365fo-mcp doctor` names such packages and any
  folder that is missing or overlaps another.
- **Read by the C# bridge too.** It looks in the same order, and refuses to create or change an
  object in a model of these folders. Rebuild the bridge once after updating (`d365fo-mcp setup`).
  An older one ignores the list, and objects there are then answered from the index.
- **Referenced by builds.** `build_d365fo_project` passes these folders to `xppc`. The compiler reads
  a referenced package from its `bin` folder, not from its source, so the packages you reference must
  be compiled: build them in their own workspace, or list a folder that holds them compiled. A failed
  build names the packages that are source only. Building a model of these folders is refused.

---

## Symlink / junction layouts

> [!TIP]
> To only read and reference other teams' repositories, no junctions are needed: see
> [Several metadata repositories, one writable](#several-metadata-repositories-one-writable).

A common D365FO setup keeps custom metadata in a **Git working tree** and exposes it to the AOS by
**junctioning** the package into `PackagesLocalDirectory`:

```
K:\AosService\PackagesLocalDirectory\MyPackage   ──junction──▶   K:\repos\MyMetadataRepo\metadata\MyPackage
```

With this layout `create` works without extra config — it builds the target from
`D365FO_PACKAGE_PATH` and writes straight through the junction. But `modify` (add field/index, edit a
table) resolves the object via the C# bridge, and the write-path guard runs `realpath`, which
**follows the junction to the real location**:

```
❌ Refusing to write outside configured D365FO package roots.
   resolved path: K:/repos/MyMetadataRepo/metadata/MyPackage/...   ← realpath followed the junction
   allowed roots:
     - K:/AosService/PackagesLocalDirectory                        ← junction target is not under here
```

This is **not** a path-separator issue, and the guard is working as intended — the junction
*target* simply isn't a configured root.

**Fix — add the junction target (the repo metadata root) as a write root:**

```json
"env": {
  "D365FO_PACKAGE_PATH": "K:\\AosService\\PackagesLocalDirectory",
  "D365FO_CUSTOM_PACKAGES_PATH": "K:\\repos\\MyMetadataRepo\\metadata"
}
```

> [!IMPORTANT]
> Then **restart the server** — re-spawn the node process; editing `.mcp.json` alone does not reload
> `env`. Verify it took effect: on the next failure the `allowed roots` list must now include the
> repo path.

In traditional mode `D365FO_CUSTOM_PACKAGES_PATH` takes precedence over `D365FO_PACKAGE_PATH` as the
write root, so `create` and `modify` both target the repo — and because the junction points there,
they operate on the **same physical files** (no split-brain, no orphaned copies in PLD).

Notes:

- Confirm a path is a junction: `fsutil reparsepoint query "K:\AosService\PackagesLocalDirectory\MyPackage"`
  or `dir /AL K:\AosService\PackagesLocalDirectory` (shows `<JUNCTION>` / `<SYMLINKD>`).
- One-off without restarting: pass `packagePath="K:/repos/MyMetadataRepo/metadata"` directly on the
  `d365fo_file` call — the error message also prints the exact value to use.
- `add-index` runs through the C# bridge, which has its own startup roots; if it still can't resolve
  after the above, fall back to `overwrite=true` or an explicit `filePath`.

---

## Common mistakes

| Mistake | Fix |
|---|---|
| Files land in a Microsoft model | set the two-level `D365FO_WORKSPACE_PATH` to **your** model |
| Single backslashes in JSON | escape them: `K:\\AosService\\...` |
| `DB_PATH` relative in stdio mode | must be absolute |
| Legacy `"context"` block | move values to `env` variables |
| Expecting workspace context over HTTP | use the hybrid stdio companion |
| `modify` fails with "outside package roots" but `create` works | metadata is junctioned into PLD — add the junction target as `D365FO_CUSTOM_PACKAGES_PATH` and restart ([details](#symlink--junction-layouts)) |

## Automatic workspace detection

When you open a D365FO solution in Visual Studio over **stdio**, the server detects your model
automatically — no manual config:

```mermaid
sequenceDiagram
    participant VS as Visual Studio / VS Code
    participant SRV as d365fo-mcp (stdio)
    VS->>SRV: initialize (handshake)
    SRV->>VS: roots/list
    VS-->>SRV: open folder URI
    SRV->>SRV: nearest .rnrproj (≤ 6 levels) → read its Model element
    Note over SRV: every write now targets that model
```

1. After the handshake the client sends a `roots/list` response with the open folder URI.
2. The server finds the nearest `.rnrproj` (≤ 6 levels deep) and reads its `<Model>` element.
3. All writes target that model. Fallback chain: `VSCODE_WORKSPACE_FOLDER_PATHS` → `process.cwd()`.

Set `D365FO_SOLUTIONS_PATH` to the folder holding your `.rnrproj` files so the server lists every
project and can switch between them without a restart — say *"switch to ContosoEDS project"*
(Copilot calls `get_workspace_info` with `projectName`), or pass an exact `projectPath`. Over
**HTTP** there is no subprocess, so pass the two-level `D365FO_WORKSPACE_PATH`
(`…\PackagesLocalDirectory\<Package>\<Model>`) instead. Every resolved value and its source is
shown by `get_workspace_info`.

---

## See also

[SETUP.md](SETUP.md) · [CONFIGURATION.md](CONFIGURATION.md) · [ARCHITECTURE.md](ARCHITECTURE.md) ·
[SETUP_AZURE.md](SETUP_AZURE.md)
