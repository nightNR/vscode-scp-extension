// Runs the language server's checks over whole script packs.
//
//   node tools/diagnose.js <dir>...            counts and timing
//   node tools/diagnose.js --list <dir>...     also print every finding
//   node tools/diagnose.js --max-warnings 0 <dir>   fail when there are more
'use strict';
const path = require('path');
const { parse, splitLines } = require('../server/src/parser');
const { ScriptIndex } = require('../server/src/index');
const { diagnostics } = require('../server/src/features');
const { listScripts, readLines } = require('./scripts');

function main(args) {
    const option = args.indexOf('--max-warnings');
    const limit = option < 0 ? null : Number(args[option + 1]);
    const roots = args.filter((a, i) => !a.startsWith('--') && (option < 0 || i !== option + 1));
    if (!roots.length) throw new Error('usage: node tools/diagnose.js [--list] [--max-warnings n] <scripts dir>...');

    for (const root of roots) {
        const started = Date.now();
        const index = new ScriptIndex();
        const parsedFiles = listScripts(root).map(file => {
            const parsed = parse(readLines(file).join('\n'));
            index.set(file, file, parsed);
            return { file, parsed };
        });
        const indexed = Date.now() - started;
        const counts = {};
        let warnings = 0;
        for (const { file, parsed } of parsedFiles) {
            for (const finding of diagnostics(parsed, index)) {
                const key = `${finding.severity} ${finding.code}`;
                counts[key] = (counts[key] ?? 0) + 1;
                if (finding.severity === 'warning' || finding.severity === 'error') warnings++;
                if (args.includes('--list')) {
                    const line = finding.range.start.line;
                    console.log(`${key}  ${path.relative(root, file)}:${line + 1}  ${finding.message}`);
                }
            }
        }
        console.log(`== ${path.basename(path.resolve(root))}: ${parsedFiles.length} files, ${index.names.size} names, indexed in ${indexed} ms`);
        console.log(counts);
        if (limit !== null && warnings > limit) {
            console.error(`${warnings} warnings, allowed ${limit}`);
            process.exitCode = 1;
        }
    }
}

main(process.argv.slice(2));
