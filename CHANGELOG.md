# Changelog

## 2.0.0

### Added

- Language server: outline, go to definition (also as go to type definition), completion, hover,
  block balance checks and unknown trigger notes.
- Plugin for IntelliJ-based IDEs (`intellij/`), using the same grammar and server, with
  *Go to Declaration* working in CLion Nova.
- Keyword catalog generated from the Source-X sources.

### Changed

- The grammar is generated from the catalog and was restructured around the parsing rules of
  the engine.
- Requires Visual Studio Code 1.91 or newer.

### Fixed

- `/* */` is no longer treated as a comment, and `//` after `:` stays part of a URL.
- Apostrophes and unpaired quotes no longer colour the following lines.
- Text in books, dialog texts, names and message lines is no longer coloured as code.
- Triggers and section headers that were missed are recognized, including `ONBUTTON=`.
