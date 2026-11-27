// VS Code client: starts the SphereScript language server.
'use strict';
const path = require('path');
const { LanguageClient, TransportKind } = require('vscode-languageclient/node');

let client;

function activate(context) {
    const module = context.asAbsolutePath(path.join('dist', 'server.js'));
    client = new LanguageClient('scp', 'SphereScript', {
        run: { module, transport: TransportKind.ipc },
        debug: { module, transport: TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6009'] } },
    }, {
        documentSelector: [{ language: 'scp' }],
    });
    context.subscriptions.push({ dispose: () => deactivate() });
    return client.start();
}

function deactivate() {
    const running = client;
    client = undefined;
    return running?.stop();
}

module.exports = { activate, deactivate };
