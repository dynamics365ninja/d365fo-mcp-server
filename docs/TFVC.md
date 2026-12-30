# TFVC source control (`tfvc`)

Optional tool for a D365FO development VM whose metadata is under **Team Foundation Version
Control** in a **local workspace** (PackagesLocalDirectory and the Visual Studio projects mapped
to an Azure DevOps collection). It is published only once `tfvc.enabled` is true.

| Action | What it does |
|---|---|
| `contract` | Parameters and rules (the agent fetches it first). |
| `status` | Pending and detected changes inside the scope (see below), from `tf vc status /format:xml`. |
| `add` / `delete` | Pend new files / deletes. `delete` needs `confirmed: true`. |
| `undo` | Discard the pending change of each file (an edit goes back to the server version). Needs `confirmed: true`. |
| `diff` | Unified diff of pending edits; with `version` (`C1234`, or `C1200~C1234`) against an older version or between two. |
| `history` | Changesets of one file, newest first: user, date, comment, the other items and the linked work items (`top`, default 20). |
| `view` | The content of one file at a version: `C1234`, `T` (latest) or `D2026-11-12`. |
| `checkin` | Check in with a comment, then link (and optionally resolve) work items. `dryRun` defaults to `true`. |
| `workitem` | Read work items: type, title, state and the state a check-in would resolve them to. |
| `tfignore` | Suggest a `.tfignore` for PackagesLocalDirectory: Microsoft-only packages and the build output of custom ones. Packages without a descriptor (binary ISV packages, often tracked) are left commented out for review. Never written by the tool. |

## Scope

PackagesLocalDirectory is normally mapped as a whole, Microsoft packages included, and often has
no `.tfignore`: a recursive add or check-in at its root would pend hundreds of Microsoft files.
Every path that `add`, `delete`, `undo` and `checkin` accept must be inside:

- the active model's folder (`<package>\<model>`) and its descriptor file,
- the folder of the active `.rnrproj`,
- the folders in `tfvc.extraPaths` (`D365FO_TFVC_EXTRA_PATHS`).

`diff`, `history` and `view` only read, so they accept any mapped file.

A Microsoft model, a packages root or a drive root is never in scope, and neither is a project or
extra folder that holds one of them or lies inside a Microsoft model or package. Paths are absolute
files: no folders, no `*`/`?` wildcards, no `;` version specs, and `diff`, `history` and `view`
take no network (`\\server\share`) paths. A check-in without `paths` takes every
**pending** change in scope — detected adds must be pended with `add` first.

## Work items

TF.exe 17.x `checkin` has no `/associate` or `/resolve`; Visual Studio updates the work items
itself after the check-in. The tool does the same over the REST API:

1. Before the check-in it reads the work items (`System.Id/Title/State/WorkItemType/TeamProject`).
   A missing id stops the check-in.
2. For `resolve` it reads the work item type and takes the transition out of the current state
   whose actions contain `Microsoft.VSTS.Actions.Checkin` — the state Visual Studio would set.
   When the type has none, resolve is refused (Visual Studio disables it too) unless a
   `resolveState` is passed, per item or for the call, or set in `tfvc.resolveState`.
3. After the check-in it PATCHes each work item: an `ArtifactLink` to
   `vstfs:///VersionControl/Changeset/<id>` named *Fixed in Changeset*, plus `System.State` for
   resolve. A failed update is reported per work item; the changeset stays checked in.

## Configuration

`d365fo-mcp config tfvc` asks whether to enable the tool, then for the Azure DevOps token with
hidden input (saved in `config/secrets.json`), then the rest. Leave the token empty and the tool
stays local; set it and check-in, work items, history and older versions reach Azure DevOps.
Create the token for one organization: tokens scoped to "All accessible organizations" stop
working on January 27, 2027.

| Setting | Env var | |
|---|---|---|
| `tfvc.enabled` | `D365FO_TFVC_ENABLED` | Publish the tool. |
| `tfvc.tfPath` | `D365FO_TF_PATH` | Path of TF.exe. Empty: the server tries the TF.exe of each installed Visual Studio, newest first, and uses the first that recognizes your TFVC workspace. |
| `tfvc.collectionUrl` | `D365FO_TFVC_COLLECTION` | Empty: read from `tf vc workfold`. |
| `tfvc.extraPaths` | `D365FO_TFVC_EXTRA_PATHS` | More folders in scope (comma-separated). |
| `tfvc.resolveState` | `D365FO_TFVC_RESOLVE_STATE` | Optional override of the derived resolve state. |
| `tfvc.timeoutSeconds` | `D365FO_TFVC_TIMEOUT` | One TF.exe command, default 300 s. |
| `tfvc.pat` (secret) | `AZURE_DEVOPS_PAT` | Personal access token: Code (read & write), Work Items (read & write). |

`status`, `add`, `delete`, `undo` and the `diff` of pending edits are local-workspace commands and
run without the PAT. When TF.exe needs the server for one of them and has no cached sign-in, the
tool answers `TFVC_AUTH`: connect to the collection once in Visual Studio on the VM.
A file outside every working folder mapping is answered with `TFVC_UNMAPPED`.
`TFVC_WORKSPACE_UNKNOWN`, or "Unable to determine the source control server.", usually means that the
TF.exe used does not know the workspace: set `tfvc.tfPath` to the TF.exe of the Visual Studio you use.
`checkin`, the work item calls, `history`, `view` and `diff` with a version need the server: without cached credentials on the VM, set the PAT. It is passed
to TF.exe as `/login` only for the commands that reach the server, sent to the REST API only as a Basic authorization
header, and masked in every output. Never paste it into the chat. TF.exe is given the token on its
command line, so while such a command runs, administrators of the VM and other processes of the same
user can read it there: use a token of one organization, with only these two scopes and a short
lifetime.

**Whose workspace.** A check-in runs in the VM's workspace, so the PAT's user must be allowed to
use it. When the workspace belongs to someone else, TF.exe refuses with TF204017 and the tool
answers `TFVC_WORKSPACE_PERMISSION` with the options: a PAT of the workspace owner; the owner (or
a collection administrator) running `tf vc workspace /edit "<workspace>;<owner>" /permission:Public`
— `Public` lets others check in, while `PublicLimited` lets them use the workspace (get, pend, lock)
but not check in (in Visual Studio: Source Control Explorer → Workspaces → Edit → Advanced →
Permissions); or a workspace of your own, remapped (the same local folders cannot be in two
workspaces). `history`,
`view` and `diff` with a version are not affected: they read through the server path (`$/…`),
which needs no permission on the workspace.

With the tool enabled, `d365fo_file(action="undo")` also reverts a file outside git that has a
pending TFVC change (`tf vc undo`) when the file is inside the scope (outside it the undo is
refused), and `get_workspace_info(changes=true)` lists the TFVC changes in
scope with the diff of the pending edits.
