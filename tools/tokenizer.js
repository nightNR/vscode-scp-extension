// Loads a TextMate grammar with the same engine VS Code uses.
'use strict';
const fs = require('fs');
const path = require('path');
const textmate = require('vscode-textmate');
const oniguruma = require('vscode-oniguruma');

const DEFAULT_GRAMMAR = path.join(__dirname, '..', 'syntaxes', 'scp.tmLanguage.json');
let onigLib;

function loadOniguruma() {
    onigLib ??= (async () => {
        const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
        await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
        return {
            createOnigScanner: patterns => new oniguruma.OnigScanner(patterns),
            createOnigString: text => new oniguruma.OnigString(text),
        };
    })();
    return onigLib;
}

async function loadGrammar(grammarPath = DEFAULT_GRAMMAR) {
    const registry = new textmate.Registry({
        onigLib: loadOniguruma(),
        loadGrammar: async () => textmate.parseRawGrammar(fs.readFileSync(grammarPath, 'utf8'), grammarPath),
    });
    return registry.loadGrammar('source.scp');
}

/** Tokenizes consecutive lines; returns [{ text, tokens: [{ text, start, end, scopes }] }]. */
function tokenize(grammar, lines) {
    let state = textmate.INITIAL;
    return lines.map(text => {
        const result = grammar.tokenizeLine(text, state);
        state = result.ruleStack;
        return {
            text,
            tokens: result.tokens.map(t => ({
                text: text.slice(t.startIndex, t.endIndex),
                start: t.startIndex,
                end: t.endIndex,
                scopes: t.scopes,
            })),
        };
    });
}

module.exports = { loadGrammar, tokenize, DEFAULT_GRAMMAR };
