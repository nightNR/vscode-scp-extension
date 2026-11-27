// Prints how each line of a script (a file, or stdin) is tokenized.
//
//   node tools/inspect.js <file.scp>
'use strict';
const fs = require('fs');
const { loadGrammar, tokenize } = require('./tokenizer');

(async () => {
    const text = fs.readFileSync(process.argv[2] ?? 0, 'utf8').replace(/^﻿/, '');
    for (const line of tokenize(await loadGrammar(), text.split(/\r?\n/))) {
        console.log(`> ${line.text}`);
        const parts = line.tokens
            .filter(t => t.text.trim())
            .map(t => `[${t.text}] ${t.scopes.slice(1).map(s => s.replace(/\.scp$/, '')).join(' ') || '-'}`);
        if (parts.length) console.log(`    ${parts.join('\n    ')}`);
    }
})();
