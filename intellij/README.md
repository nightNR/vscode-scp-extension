# SphereScript plugin for IntelliJ-based IDEs

A thin plugin around the two parts shared with the VS Code extension:

- the TextMate grammar (`syntaxes/scp.tmLanguage.json`) for highlighting;
- the language server (`server/src`) for everything else, started with `node`.

On its own side it does two things:

- limits spell checking in scripts to comments, because the IDE would otherwise check the whole
  file and report engine keywords as typos;
- makes *Go to Declaration* (Ctrl+B and Ctrl+Click) work in scripts in CLion Nova.

Nova needs two workarounds for that:

- It hands the action to its own C++ backend, which does not know scripts. A separate module
  (`src/rdclient`) keeps the action in the IDE for `.scp` files. An IDE without that API does not
  load the module.
- It runs the shortcut and the click through an action of its own, in which the LSP client of the
  IDE does not answer. The plugin then asks the language server itself
  (`ScpGotoDeclarationHandler`).

Both rely on internal APIs of the IDE, so a new IDE version can break them.

*Go to Type Declaration* (Ctrl+Shift+B) leads to the same place, because a name in a script has no
type of its own.

## Requirements

| | |
|---|---|
| IDE | build 261 (2026.1) or newer |
| Language features | an IDE that ships the platform LSP API; without it only highlighting is active |
| Node.js | 18 or newer on `PATH`, used to run the language server |

Which language features appear (completion, go to declaration, problems, documentation,
structure) depends on what the LSP client of the IDE version supports.

## Build

Needs Node.js 22.2 or newer, `npm ci` in the repository root and a locally installed CLion or
Rider. Its bundled compiler and libraries are used, so there is no Gradle and nothing is
downloaded.

```powershell
node intellij/build.js
```

The IDE is looked up under `%LOCALAPPDATA%\Programs`. To choose one:

```powershell
node intellij/build.js --ide "C:\Path\To\IDE"
```

`INTELLIJ_IDE` does the same as `--ide`. The result is
`intellij/dist/scp-intellij-<version>.zip`.

Compiling with a 2026.3 IDE prints deprecation warnings: it renamed the LSP classes.
The older names are used on purpose, because 2026.1 has only those.

## Install

Settings → Plugins → gear icon → *Install Plugin from Disk…* → pick the zip → restart.

## State of testing

- Compiles against CLion 2026.3 (263) and Rider 2026.1 (261).
- CLion 2026.3 loads the plugin, opens `.scp` files as TextMate files and starts the language
  server, which indexes the project. The server itself is covered by `npm test`.
- No plugin bundled with CLion 2026.3 or Rider 2026.1 declares the `scp` extension for itself.
- Tried by hand in CLion 2026.3: Ctrl+B within a file and into another one, Ctrl+Click, the
  underline under the word while Ctrl is held, Ctrl+Shift+B, *Navigate → Declaration or Usages*
  from the menu, and Ctrl+B in a C++ file of the same project.
- What *Go to Declaration* does on the definition itself has not been checked. The server does
  not list references.
- *Go to Declaration* has not been tried in Rider. Rider registers an override of its own with
  the same priority as the one in `src/rdclient`, so it may win there.
- IDE colour schemes know fewer TextMate scopes than VS Code themes. In the default dark
  scheme, section headers, references such as `SRC` and property names stay in the plain text
  colour.
- Colours, spell checking and the single editor features have no automated check inside an IDE,
  and the plugin has not been run in Rider or on macOS.
