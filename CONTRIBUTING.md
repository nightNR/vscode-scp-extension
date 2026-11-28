# Modify and contribute to this extension

## What is in the folder

| Path | Content |
|---|---|
| `tools/generate-catalog.js` | reads the Source-X sources and writes `data/catalog.json` |
| `tools/build-grammar.js` | writes `syntaxes/scp.tmLanguage.json` from the catalog |
| `server/src/` | language server; only `server.js` knows about LSP |
| `client/extension.js` | VS Code client |
| `language-configuration.json` | comments and brackets |
| `intellij/` | plugin for IntelliJ-based IDEs, see its [README](intellij/README.md) |
| `test/` | grammar assertions and unit tests |

`data/catalog.json` and `syntaxes/scp.tmLanguage.json` are generated and committed.
Never edit them by hand.

## Get started

Node.js 22 is what CI uses.

```powershell
npm ci
```

```powershell
npm run build
```

```powershell
npm test
```

To try the extension, open a window that loads it from this folder:

```powershell
code --extensionDevelopmentPath="$PWD"
```

Build again and run *Developer: Reload Window* there after a change.

## Change the grammar

1. Edit `tools/build-grammar.js`.
2. `npm run grammar`
3. Add or adjust assertions in `test/grammar/`, then `npm test`. A line of an assertion may
   hold only one ` - `; list several excluded scopes after it, separated by spaces.
4. Compare the quality on a real script pack. No number may get worse than in
   `test/corpus-baseline.json`, which was recorded on the
   [Scripts-X](https://github.com/Sphereserver/Scripts-X) revision that CI checks out:

   ```powershell
   npm run measure -- --check ..\Scripts-X
   ```

`node tools/inspect.js <file.scp>` prints the scopes of every token and helps to see why a
line is coloured as it is.

Some documentation:

- <https://code.visualstudio.com/api/language-extensions/syntax-highlight-guide>
- <https://macromates.com/manual/en/language_grammars>
- <https://github.com/kkos/oniguruma/blob/master/doc/RE> (the regular expression flavour)

## Update the keyword catalog

Needs a Source-X checkout next to this repository, or `SOURCE_X` / `--source` pointing to one.

```powershell
npm run catalog
```

```powershell
npm run grammar
```

A scheduled CI job reports when the catalog no longer matches Source-X.

## Diagnostics

A check must not report anything wrong on Scripts-X. List what the server would report:

```powershell
npm run diagnose -- --list ..\Scripts-X
```

## Build the packages

```powershell
npm run package
```

```powershell
node intellij/build.js
```

## Release

Push a tag `vX.Y.Z` that matches the version in `package.json`. The
[release workflow](.github/workflows/release.yml) builds both packages and attaches them to a new
GitHub release. It also builds them, without a release, on pull requests that change the plugin,
`package.json` or the workflow, and when started by hand from the Actions tab.

Publishing to the Marketplace is not automated:
<https://code.visualstudio.com/api/working-with-extensions/publishing-extension>
