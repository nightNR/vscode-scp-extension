// The language server: LSP wiring around parser.js, index.js and features.js.
// Runs over node IPC (VS Code) or "--stdio" (IntelliJ and others).
'use strict';
const fs = require('fs');
const path = require('path');
const { fileURLToPath, pathToFileURL } = require('url');
const {
    createConnection, ProposedFeatures, TextDocuments, TextDocumentSyncKind,
    CompletionItemKind, SymbolKind, DiagnosticSeverity, MarkupKind,
    DidChangeWatchedFilesNotification, FileChangeType,
} = require('vscode-languageserver/node');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { parse, splitLines } = require('./parser');
const { ScriptIndex } = require('./index');
const features = require('./features');

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);
const index = new ScriptIndex();
/** uri -> {version, parsed, lines} of open documents */
const cache = new Map();

let roots = [];
let indexed = false;
let canWatch = false;
/** Which definition requests the client accepts links for */
const takesLinks = { definition: false, typeDefinition: false };

const isInside = (file, root) => {
    const relative = path.relative(root, file);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

function toPath(uri) {
    try {
        return uri.startsWith('file:') ? fileURLToPath(uri) : null;
    } catch {
        return null;
    }
}

// Editors spell the same file URI differently, so files are keyed by their path.
function keyOf(uri) {
    const file = toPath(uri);
    if (!file) return uri;
    return process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
}

/** Script packs are not always UTF-8. */
function decode(buffer) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le');
    const text = buffer.toString('utf8');
    return text.includes('�') ? buffer.toString('latin1') : text;
}

function openDocument(uri) {
    const key = keyOf(uri);
    return documents.all().find(d => keyOf(d.uri) === key);
}

function analyse(document) {
    let entry = cache.get(document.uri);
    if (entry?.version !== document.version) {
        const text = document.getText();
        entry = { version: document.version, parsed: parse(text), lines: splitLines(text) };
        cache.set(document.uri, entry);
        index.set(keyOf(document.uri), document.uri, entry.parsed);
    }
    return entry;
}

function readLines(uri) {
    const document = openDocument(uri);
    if (document) return analyse(document).lines;
    const file = toPath(uri);
    try {
        return file ? splitLines(decode(fs.readFileSync(file))) : null;
    } catch {
        return null;
    }
}

async function indexFile(file) {
    const uri = pathToFileURL(file).href;
    if (openDocument(uri)) return;
    try {
        const parsed = parse(decode(await fs.promises.readFile(file)));
        // The file may have been opened while it was being read.
        if (!openDocument(uri)) index.set(keyOf(uri), uri, parsed);
    } catch (error) {
        index.remove(keyOf(uri));
        if (error.code !== 'ENOENT') connection.console.warn(`cannot read ${file}: ${error.message}`);
    }
}

async function scan(directory) {
    let entries;
    try {
        entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch (error) {
        connection.console.warn(`cannot list ${directory}: ${error.message}`);
        return;
    }
    for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            if (!entry.name.startsWith('.') && entry.name !== 'node_modules') await scan(full);
        } else if (/\.scp$/i.test(entry.name)) {
            await indexFile(full);
        }
    }
}

const SEVERITY = {
    error: DiagnosticSeverity.Error,
    warning: DiagnosticSeverity.Warning,
    information: DiagnosticSeverity.Information,
    hint: DiagnosticSeverity.Hint,
};
const kindByName = enumeration => new Map(Object.entries(enumeration).map(([k, v]) => [k.toLowerCase(), v]));
const SYMBOL_KINDS = kindByName(SymbolKind);
const COMPLETION_KINDS = kindByName(CompletionItemKind);

function publishDiagnostics(document) {
    const { parsed } = analyse(document);
    const diagnostics = features.diagnostics(parsed, index, { triggers: indexed })
        .map(d => ({ ...d, severity: SEVERITY[d.severity], source: 'scp' }));
    connection.sendDiagnostics({ uri: document.uri, version: document.version, diagnostics });
}

const publishAll = () => documents.all().forEach(publishDiagnostics);

const timers = new Map();
function schedule(document) {
    clearTimeout(timers.get(document.uri));
    timers.set(document.uri, setTimeout(() => {
        timers.delete(document.uri);
        const current = documents.get(document.uri);
        if (current) publishDiagnostics(current);
    }, 250));
}

connection.onInitialize(params => {
    const folders = params.workspaceFolders?.map(f => f.uri) ?? (params.rootUri ? [params.rootUri] : []);
    roots = folders.map(toPath).filter(Boolean);
    canWatch = Boolean(params.capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration);
    for (const kind of Object.keys(takesLinks)) {
        takesLinks[kind] = Boolean(params.capabilities.textDocument?.[kind]?.linkSupport);
    }
    return {
        serverInfo: { name: 'SphereScript language server' },
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
            documentSymbolProvider: true,
            definitionProvider: true,
            typeDefinitionProvider: true,
            hoverProvider: true,
            completionProvider: { triggerCharacters: ['[', '@', '.', '<'] },
        },
    };
});

connection.onInitialized(async () => {
    if (canWatch) {
        connection.client.register(DidChangeWatchedFilesNotification.type, { watchers: [{ globPattern: '**/*.scp' }] });
    }
    const started = Date.now();
    for (const root of roots) await scan(root);
    indexed = true;
    connection.console.log(`indexed ${index.files.size} script files in ${Date.now() - started} ms`);
    publishAll();
});

connection.onDidChangeWatchedFiles(async ({ changes }) => {
    for (const change of changes) {
        const file = toPath(change.uri);
        if (!file || openDocument(change.uri)) continue;
        if (change.type === FileChangeType.Deleted) index.remove(keyOf(change.uri));
        else await indexFile(file);
    }
    publishAll();
});

documents.onDidChangeContent(({ document }) => schedule(document));

documents.onDidClose(async ({ document }) => {
    cache.delete(document.uri);
    clearTimeout(timers.get(document.uri));
    timers.delete(document.uri);
    connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
    // Go back to what is on disk, or forget a file that is not part of the workspace.
    const file = toPath(document.uri);
    if (file && roots.some(root => isInside(file, root))) await indexFile(file);
    else index.remove(keyOf(document.uri));
});

/** Runs a request against an open document. */
function withDocument(handler, fallback) {
    return params => {
        const document = documents.get(params.textDocument.uri);
        return document ? handler(analyse(document), params) : fallback;
    };
}

connection.onDocumentSymbol(withDocument(({ parsed, lines }) => {
    const convert = symbol => ({
        ...symbol,
        kind: SYMBOL_KINDS.get(symbol.kind),
        children: symbol.children.map(convert),
    });
    return features.documentSymbols(parsed, lines).map(convert);
}, []));

const definitionsAs = kind => withDocument(
    ({ lines }, { position }) => features.definitions(index, lines, position, { links: takesLinks[kind] }), []);

connection.onDefinition(definitionsAs('definition'));
// A name in a script has no type of its own. This is a second way to the definition for an IDE
// that does not deliver Go to Declaration to the server, as seen in CLion Nova.
connection.onTypeDefinition(definitionsAs('typeDefinition'));

connection.onHover(withDocument(({ parsed, lines }, { position }) => {
    const hover = features.hover(index, parsed, lines, position, readLines);
    return hover && { contents: { kind: MarkupKind.Markdown, value: hover.markdown }, range: hover.range };
}, null));

connection.onCompletion(withDocument(({ parsed, lines }, { position }) => {
    const { items, incomplete } = features.completion(index, parsed, lines, position);
    return {
        isIncomplete: incomplete,
        items: items.map(({ range, kind, ...item }) => ({
            ...item,
            kind: COMPLETION_KINDS.get(kind),
            textEdit: { range, newText: item.label },
        })),
    };
}, { isIncomplete: false, items: [] }));

documents.listen(connection);
connection.listen();
