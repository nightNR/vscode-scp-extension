# SphereScript (for SphereServer-X) Visual Studio Code Extension

Get it on the <a href="https://marketplace.visualstudio.com/items?itemName=sphereserver-uo.scp-spherex">Marketplace!</a>

Official extension for SphereScript (`.scp`), the scripting language of SphereServer-X.

## Features

- **Highlighting** that follows how the engine reads a script: only `//` comments, one
  statement per line, free text in books, dialog texts and similar sections.
- **Outline** of sections and their triggers.
- **Go to definition** for items, characters, functions, dialogs, defnames and other named
  resources, across all `.scp` files of the workspace.
- **Completion** of section names, triggers, keywords and the names defined in your scripts.
- **Hover** for engine keywords and triggers, and a preview of your own definitions.
- **Checks**:

  | Finding | Shown as |
  |---|---|
  | block that is never closed, closer or `ELSE` without a block | warning |
  | block closed with another block's keyword (the engine accepts it) | hint |
  | trigger that is neither an engine trigger nor used by any script | information |

Open the folder with your script pack so that definitions from all its files are found.

## How it knows the language

The keyword catalog and the grammar are generated from the
[Source-X](https://github.com/Sphereserver/Source-X) sources, so they list what the engine
actually knows.

## Other editors

- IntelliJ-based IDEs: see [intellij/README.md](https://github.com/Sphereserver/vscode-scp-extension/blob/main/intellij/README.md).
- Any LSP client can run the language server: `node dist/server.js --stdio` after
  `npm run build`.

## Contributing

See [CONTRIBUTING.md](https://github.com/Sphereserver/vscode-scp-extension/blob/main/CONTRIBUTING.md)
and the GitHub issues.
