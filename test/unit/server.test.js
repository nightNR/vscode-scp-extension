// Talks to the real server over stdio, as the IntelliJ plugin does.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

// SCP_SERVER points the test at a bundled server instead of the sources.
const SERVER = process.env.SCP_SERVER ?? path.join(__dirname, '..', '..', 'server', 'src', 'server.js');

function startServer() {
    const process_ = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    let buffer = Buffer.alloc(0);
    let nextId = 0;
    const pending = new Map();
    const waiting = [];
    const send = message => {
        const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
        process_.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
        process_.stdin.write(body);
    };
    const receive = message => {
        if (message.method && message.id !== undefined) send({ id: message.id, result: null });
        else if (message.id !== undefined) pending.get(message.id)(message);
        else {
            const i = waiting.findIndex(w => w.matches(message));
            if (i >= 0) waiting.splice(i, 1)[0].resolve(message.params);
        }
    };
    process_.stdout.on('data', chunk => {
        buffer = Buffer.concat([buffer, chunk]);
        for (;;) {
            const header = buffer.indexOf('\r\n\r\n');
            if (header < 0) return;
            const length = Number(/Content-Length: (\d+)/.exec(buffer.subarray(0, header))[1]);
            if (buffer.length < header + 4 + length) return;
            const body = buffer.subarray(header + 4, header + 4 + length);
            buffer = buffer.subarray(header + 4 + length);
            receive(JSON.parse(body.toString('utf8')));
        }
    });
    return {
        notify: (method, params) => send({ method, params }),
        request: (method, params) => new Promise((resolve, reject) => {
            const id = ++nextId;
            pending.set(id, message => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
            send({ id, method, params });
        }),
        /** Resolves with the next notification that matches. */
        next: (method, filter = () => true) => new Promise(resolve => {
            waiting.push({ matches: m => m.method === method && filter(m.params), resolve });
        }),
        exited: once(process_, 'exit'),
        stop: () => process_.kill(),
    };
}

test('serves a workspace over stdio', { timeout: 30000 }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-'));
    const server = startServer();
    t.after(() => {
        server.stop();
        fs.rmSync(root, { recursive: true, force: true });
    });
    // Latin-1 bytes: the file is not valid UTF-8.
    fs.writeFileSync(path.join(root, 'items.scp'), Buffer.from('// Gro\xdf\n[ITEMDEF i_gem]\nNAME=gem\n', 'latin1'));
    const text = '[FUNCTION f_use]\n   NEWITEM i_gem\n   IF 1\n';
    const uri = pathToFileURL(path.join(root, 'use.scp')).href;
    fs.writeFileSync(path.join(root, 'use.scp'), text);

    const init = await server.request('initialize', {
        processId: process.pid,
        rootUri: pathToFileURL(root).href,
        workspaceFolders: [{ uri: pathToFileURL(root).href, name: 'w' }],
        capabilities: { textDocument: { definition: { linkSupport: true }, typeDefinition: { linkSupport: true } } },
    });
    assert.ok(init.capabilities.definitionProvider);

    const logged = server.next('window/logMessage', p => /indexed 2 script files/.test(p.message));
    server.notify('initialized', {});
    await logged;

    const published = server.next('textDocument/publishDiagnostics', p => p.uri === uri && p.diagnostics.length);
    server.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'scp', version: 1, text } });
    assert.deepStrictEqual((await published).diagnostics.map(d => [d.code, d.severity, d.range.start.line]), [['unclosed-block', 2, 2]]);

    const textDocument = { uri };
    const symbols = await server.request('textDocument/documentSymbol', { textDocument });
    assert.deepStrictEqual(symbols.map(s => s.name), ['FUNCTION f_use']);

    const position = { line: 1, character: 13 };
    const locations = await server.request('textDocument/definition', { textDocument, position });
    assert.strictEqual(locations.length, 1);
    assert.match(locations[0].targetUri, /items\.scp$/);
    assert.deepStrictEqual(locations[0].targetSelectionRange.start, { line: 1, character: 9 });

    // The type of a name in a script is its definition. CLion keeps this request in the IDE.
    assert.ok(init.capabilities.typeDefinitionProvider);
    assert.deepStrictEqual(await server.request('textDocument/typeDefinition', { textDocument, position }), locations);
    assert.deepStrictEqual(locations[0].originSelectionRange,
        { start: { line: 1, character: 11 }, end: { line: 1, character: 16 } });

    const hover = await server.request('textDocument/hover', { textDocument, position });
    assert.match(hover.contents.value, /ITEMDEF[\s\S]*Groß[\s\S]*NAME=gem/);

    const completion = await server.request('textDocument/completion', { textDocument, position });
    assert.deepStrictEqual(completion.items.map(i => i.textEdit.newText), ['i_gem']);

    const cleared = server.next('textDocument/publishDiagnostics', p => p.uri === uri && p.version === 2);
    server.notify('textDocument/didChange', {
        textDocument: { uri, version: 2 },
        contentChanges: [{ range: { start: { line: 3, character: 0 }, end: { line: 3, character: 0 } }, text: '   ENDIF\n' }],
    });
    assert.deepStrictEqual((await cleared).diagnostics, []);

    // A new file on disk becomes known through the file watcher notification.
    const added = path.join(root, 'more.scp');
    fs.writeFileSync(added, '[ITEMDEF i_ruby]\n');
    const refreshed = server.next('textDocument/publishDiagnostics', p => p.uri === uri);
    server.notify('workspace/didChangeWatchedFiles', { changes: [{ uri: pathToFileURL(added).href, type: 1 }] });
    await refreshed;
    server.notify('textDocument/didChange', {
        textDocument: { uri, version: 3 },
        contentChanges: [{ text: '[FUNCTION f_use]\n   NEWITEM i_ruby\n' }],
    });
    const ruby = await server.request('textDocument/definition', { textDocument, position });
    assert.match(ruby[0].targetUri, /more\.scp$/);

    await server.request('shutdown', null);
    server.notify('exit');
    assert.deepStrictEqual(await server.exited, [0, null]);
});
