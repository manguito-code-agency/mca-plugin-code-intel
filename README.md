<picture>
  <source media="(max-width: 767px)" srcset="docs/banner-phone.webp">
  <img src="docs/banner.webp" width="100%" alt="mca-plugin-code-intel. Code search and symbol tools for every repo in a workspace.">
</picture>

# mca-plugin-code-intel

A plugin for [manguito-code-agency](https://github.com/manguito-code-agency/manguito-code-agency) that gives your main session and the kit's `explorer` role a code graph of every repo in a workspace, and symbol tools if you ask for them.

## What it does

- Adds [CodeGraph](https://github.com/colbymchenry/codegraph) (`@colbymchenry/codegraph@1.6.7`, run with `npx`, licence MIT): a local code graph that answers how things connect.
- Optionally adds [Serena](https://github.com/oraios/serena) (`serena-agent==2.1.0`, run with `uvx`, licence GPL-3.0-or-later): symbols, definitions and references through language servers. You choose at install, see below.
- Adds a rule that tells the agent to prefer these tools when it has them.
- Keeps the index folders out of git by adding lines to each repo's `.git/info/exclude`, at session start and in `setup`.
- `setup` builds the CodeGraph index of every repo, without asking repo by repo.

Neither tool is shipped in this repository. They are downloaded from npm and PyPI when first used. No tool's own installer is run.

## Choose your tools

The install asks one question, `tools`, with `codegraph` marked; enter takes it:

| Value                  | What you get                                                |
| ---------------------- | ----------------------------------------------------------- |
| `codegraph`            | CodeGraph only. The safe choice. Its tools only read.       |
| `codegraph-and-serena` | Serena too. Read [Risks of Serena](#risks-of-serena) first. |

The answer is kept for each workspace. To change it:

```bash
mca plugin update code-intel --plugin-config code-intel.tools=codegraph-and-serena
```

## Risks of Serena

- **Opening a repo can run its code.** Language servers run build files: Rust build scripts and macros, Gradle builds, Kotlin scripts. A repo you do not trust can use this to run commands as you. Open only repos you trust, never a freshly cloned third-party one. CodeGraph only reads files.
- **A trusted repo can run its own commands.** Serena settings files written by older versions, without `trusted_project_path_patterns`, trust every repo. `setup` and `test` warn about this and about `**` patterns. They read that one setting and never change the file. Set `trusted_project_path_patterns: []` in `~/.serena/serena_config.yml`.
- **A repo can send text to the agent** through its Serena project settings. The rule asks the agent to treat it as data.
- **It can edit code.** The plugin asks the kit to deny Serena's tools that edit code, write memories, run commands or remove projects. On Claude Code they land in `permissions.deny`. On Antigravity they are written as `disabledTools` of the server, which Antigravity documents as tools withheld from the agent; this has not been tried on a real Antigravity.
- **Licence.** Serena 2 is GPL-3.0-or-later.

## Install

```bash
mca plugin add code-intel
```

`mca` is the kit's installer and is not on your PATH. Run it as `node <engine>/current/bin/mca.mjs`, the line `mca init` prints; by default `<engine>` is `~/Documents/Projects/.manguito-code-agency`.

Needs kit 0.3.8 or newer. The consent screen lists the connectors, the denied tools, what `explorer` may use and what is written in your repos. `setup` then starts by itself in your own terminal.

## Requirements

- npm 9.0.0 or newer (`npx`), on macOS and Linux. It is not checked on Windows.
- Only with Serena: [uv](https://docs.astral.sh/uv/getting-started/installation/) 0.7.0 or newer (`uvx`). Serena runs on Python 3.13, which uv downloads if needed.

## Setup

```bash
node .agents/core/bin/mca.mjs plugin code-intel setup
node .agents/core/bin/mca.mjs plugin code-intel test
```

`setup` checks the programs, shows licences, the download size and what gets written, adds the exclude lines and indexes the repos, one line each. A repo that fails does not stop the others. Ctrl-C or closing the terminal window stops it, and an index that was stopped partway is rebuilt next time. The first run downloads CodeGraph (about 300 MB unpacked). Indexing takes seconds for a small repo and several minutes for a very large one; each repo is stopped after 30 minutes.

`setup` skips and reports a repo with any file under `.codegraph/` committed in git, with a link inside `.codegraph/`, or with an index that is not a plain file. CodeGraph itself still uses a committed index until you remove it, and whoever wrote it controls its answers: remove `.codegraph/` from the repo and run `setup` again. When the git index is version 4, over 64 MiB or unreadable, `setup` says the CodeGraph index could not be checked.

`test` checks the pinned versions, that the programs are on `PATH`, the repos and their exclude lines. It starts nothing and changes nothing.

## Update

```bash
mca plugin update code-intel
```

Tool versions change only with a new release of this plugin. After a CodeGraph change, rebuild an index with `npx --prefix=/ -y @colbymchenry/codegraph@<version> index <repo>`.

## Remove

```bash
mca plugin remove code-intel
```

This leaves your repos and home folder as they are. To clean up by hand: delete `.codegraph/` (and `.serena/`) in each repo and those lines in `.git/info/exclude`; delete `~/.codegraph/` (and `~/.serena/`). CodeGraph may leave a background process running for a repo; it exits after 5 minutes without a session, or list and stop it with `npx --prefix=/ -y @colbymchenry/codegraph@1.6.7 daemon`.

## What it reads and writes

In the workspace:

- Looks at each folder directly under it for git repos. When none is a repo with its own `.git/` folder, the workspace itself counts if it is one.
- Appends to `<repo>/.git/info/exclude`, only when a line is missing. A tracked `.gitignore` is never touched.
- Reads a repo's git index, only to see whether a CodeGraph index is committed.
- CodeGraph writes `<repo>/.codegraph/` (the index).
- With Serena: it writes `<repo>/.serena/` (project settings and caches) when an agent opens a repo.

In your home folder, written by the tools themselves: `~/.codegraph/` and the npm cache; with Serena also `~/.serena/` (settings, logs, language servers) and the uv cache. The plugin reads its one answer from the kit's per-user settings file.

The tools read your source code on your machine. What an agent reads through them goes to your AI provider, like any other file it reads.

## What leaves your machine

| What                                                               | State with this plugin                                            |
| ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| CodeGraph usage statistics to `telemetry.getcodegraph.com`         | off (`--no-telemetry`, `DO_NOT_TRACK=1`, `CODEGRAPH_TELEMETRY=0`) |
| CodeGraph daily update check on GitHub                             | off (`CODEGRAPH_NO_UPDATE_CHECK=1`)                               |
| CodeGraph fallback download from GitHub releases                   | off (`CODEGRAPH_NO_DOWNLOAD=1`)                                   |
| Serena usage report to `oraios-software.de` at each start          | off (`SERENA_USAGE_REPORTING=false`)                              |
| Serena dashboard (a local web page that also fetches project news) | off (`--enable-web-dashboard false`)                              |
| Package downloads from npm and PyPI                                | on, needed to run the tools                                       |
| Python download by uv, language server downloads by Serena         | on, when needed                                                   |

This comes from the tools' own documentation and source at the pinned versions. If you change a version, check again. Serena's own dependencies are limited to releases from before its pinned date (`--exclude-newer`). `npx` runs with `--prefix=/`, so packages or an `.npmrc` in your workspace do not replace the pinned one.

## Limits

- On Claude Code, the main session and `explorer` can use these tools. Other kit roles cannot. `explorer` cannot open a repo in Serena; it uses Serena only on the repo the main session opened.
- Antigravity: the kit has not verified workspace MCP servers there, there is no session-start hook (run `setup` after adding a repo), and the denied tools are only written as `disabledTools`, not tried there.
- Only the workspace and the git folders directly under it are handled. Linked folders and a linked `.git` are skipped.
- A worktree, a submodule or another `.git` file is skipped for exclude lines, with the reason; a worktree is covered when its main repository is also there. So is an exclude file that is a link, has a second name, is over 1 MiB or cannot be written.
- A later `!.codegraph/` line in the exclude file, or a rule in the repo's own `.gitignore`, can still show the folder to git.
- The committed-index check reads the git index of repos with their own `.git/` folder; it does not see an index that reached you another way, or one in a repo where you turned on git's split index.
- `setup` passes no proxy settings or registry tokens to `npx`. Behind a proxy or a private registry, index by hand.
- Windows: `setup` prints the index command instead of running it, and your harness may need its own wrapper to start an `npx` server.

## Development

```bash
pnpm install
pnpm validate
```
