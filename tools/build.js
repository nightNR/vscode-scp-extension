// Bundles the VS Code client and the language server into dist/.
'use strict';
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');

esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: { extension: 'client/extension.js', server: 'server/src/server.js' },
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
    minify: true,
    legalComments: 'linked',
    logLevel: 'info',
}).catch(() => process.exit(1));
