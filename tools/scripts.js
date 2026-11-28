// Shared helpers for tools that walk script packs.
'use strict';
const fs = require('fs');
const path = require('path');

/** All .scp files under a directory; folders starting with "_" or "." are skipped. */
function listScripts(root) {
    const files = [];
    (function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!/^[_.]/.test(entry.name)) walk(full);
            } else if (/\.scp$/i.test(entry.name)) {
                files.push(full);
            }
        }
    })(root);
    return files.sort();
}

function readLines(file) {
    return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
}

module.exports = { listScripts, readLines };
