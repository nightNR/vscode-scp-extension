// Extracts every script keyword from a Source-X checkout into data/catalog.json.
//
//   node tools/generate-catalog.js [--source <dir>] [--ref <git ref>]
//   node tools/generate-catalog.js --check   fail if the engine knows a word the catalog does not
//
// --source defaults to $SOURCE_X, then ../Source-X. --ref reads that revision instead
// of the working tree.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUTPUT = path.join(ROOT, 'data', 'catalog.json');

// Arrays in the C++ sources that hold script keywords, by member name.
const KIND_BY_ARRAY = {
    sm_szLoadKeys: 'properties',
    sm_szVerbKeys: 'functions',
    sm_szCmd_Redirect: 'functions',
    sm_szRefKeys: 'references',
    sm_szTrigName: 'triggers',
};

function git(dir, ...args) {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** Returns { files, read } for src/ in the working tree or at a git revision. */
function openSource(dir, ref) {
    if (ref) {
        const files = git(dir, 'ls-tree', '-r', '--name-only', ref, 'src').split('\n').filter(Boolean);
        return { files, read: file => git(dir, 'show', `${ref}:${file}`) };
    }
    const files = [];
    (function walk(relative) {
        for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
            const child = `${relative}/${entry.name}`;
            if (entry.isDirectory()) walk(child);
            else files.push(child);
        }
    })('src');
    return { files: files.sort(), read: file => fs.readFileSync(path.join(dir, file), 'utf8') };
}

/** Removes C comments but keeps string literals, which may contain "//" or "/*". */
function stripComments(code) {
    return code.replace(/("(?:\\.|[^"\\\n])*")|\/\/.*$|\/\*[\s\S]*?\*\//gm, (match, literal) => literal ?? '');
}

const isWord = word => /^@?[A-Za-z_][\w.]*$/.test(word) && !/^@?AAAUNUSED$/i.test(word);

/** Case-insensitive union, sorted. A mixed-case spelling wins over an all-caps one. */
function union(words) {
    const map = new Map();
    for (const word of words) {
        const key = word.toUpperCase();
        const current = map.get(key);
        if (current === undefined || (current === current.toUpperCase() && word !== key)) map.set(key, word);
    }
    return [...map.keys()].sort().map(key => map.get(key));
}

function tableWords(code) {
    return [...stripComments(code).matchAll(/^\s*ADD\w*\(\s*(\w+)\s*(?:,\s*"([^"]*)")?/gm)]
        .map(m => m[2] ?? m[1])
        .filter(isWord);
}

function stringArrays(code) {
    const pattern = /lpctstr\s+(?:const(?:expr)?\s+)?(?:(\w+)::)?(sm_\w+)\s*\[[^\]]*\]\s*=\s*\{([\s\S]*?)\};/g;
    return [...stripComments(code).matchAll(pattern)].map(m => ({
        owner: m[1] ?? '',
        name: m[2],
        words: [...m[3].replace(/^\s*#.*$/gm, '').matchAll(/"([^"]*)"/g)].map(x => x[1]).filter(isWord),
    }));
}

function extract(dir, ref) {
    const source = openSource(dir, ref);
    const groups = new Map();
    const single = {};
    const add = (owner, kind, words) => {
        if (!words.length) return;
        const key = `${owner}/${kind}`;
        groups.set(key, [...(groups.get(key) ?? []), ...words]);
    };

    for (const file of source.files) {
        if (file.endsWith('.tbl')) {
            const name = path.basename(file, '.tbl');
            if (name === 'triggers') {
                add('Common', 'triggers', tableWords(source.read(file)));
                continue;
            }
            const match = /^(\w+?)_(props|functions)$/.exec(name);
            if (match) add(match[1], match[2] === 'props' ? 'properties' : 'functions', tableWords(source.read(file)));
        } else if (/\.(cpp|h)$/.test(file)) {
            for (const array of stringArrays(source.read(file))) {
                if (array.name === 'sm_szResourceBlocks') single.sections = array.words;
                else if (array.name === 'sm_szScriptKeys') single.controlKeywords = array.words;
                else if (array.name === 'sm_szTemplateTable') single.templateKeys = array.words;
                else if (array.name === 'sm_IntrinsicFunctions') single.intrinsics = array.words;
                else if (array.owner === 'CDialogDef' && array.name === 'sm_szLoadKeys') single.gumpControls = array.words;
                else if (KIND_BY_ARRAY[array.name]) add(array.owner, KIND_BY_ARRAY[array.name], array.words);
            }
        }
    }

    for (const required of ['sections', 'controlKeywords', 'templateKeys', 'intrinsics', 'gumpControls']) {
        if (!single[required]?.length) throw new Error(`could not extract "${required}"; did the engine sources change?`);
    }

    // CServerConfig accepts these section names by prefix, outside sm_szResourceBlocks.
    const prefixSections = ['AREADEF', 'DEFMESSAGE', 'GLOBALS', 'LIST', 'MULTIDEF', 'ROOMDEF'];
    const triggers = [];
    const classes = {};
    for (const [key, words] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const [owner, kind] = key.split('/');
        if (kind === 'triggers') {
            triggers.push(...words.map(w => w.replace(/^@/, '')));
            continue;
        }
        (classes[owner] ??= {})[kind] = union(words);
    }

    return {
        source: { commit: git(dir, 'rev-parse', '--short=8', ref ?? 'HEAD').trim() },
        sections: union([...single.sections, ...prefixSections]),
        controlKeywords: union(single.controlKeywords),
        intrinsics: union(single.intrinsics),
        gumpControls: union(single.gumpControls),
        templateKeys: union(single.templateKeys),
        triggers: union(triggers),
        classes,
    };
}

/** All words of a catalog as "category:WORD". */
function flatten(catalog) {
    const out = new Set();
    for (const [category, value] of Object.entries(catalog)) {
        if (Array.isArray(value)) value.forEach(w => out.add(`${category}:${w.toUpperCase()}`));
    }
    for (const [owner, kinds] of Object.entries(catalog.classes)) {
        for (const [kind, words] of Object.entries(kinds)) words.forEach(w => out.add(`${owner}.${kind}:${w.toUpperCase()}`));
    }
    return out;
}

function main(args) {
    const option = name => {
        const i = args.indexOf(name);
        return i < 0 ? undefined : args[i + 1];
    };
    const dir = path.resolve(option('--source') ?? process.env.SOURCE_X ?? path.join(ROOT, '..', 'Source-X'));
    if (!fs.existsSync(path.join(dir, 'src', 'tables'))) throw new Error(`not a Source-X checkout: ${dir} (use --source)`);
    const catalog = extract(dir, option('--ref'));

    if (args.includes('--check')) {
        const known = flatten(JSON.parse(fs.readFileSync(OUTPUT, 'utf8')));
        const missing = [...flatten(catalog)].filter(word => !known.has(word));
        if (missing.length) {
            console.error(`catalog is missing ${missing.length} words of ${catalog.source.commit}:\n  ${missing.join('\n  ')}`);
            process.exitCode = 1;
        } else {
            console.log(`catalog covers every keyword of ${catalog.source.commit}`);
        }
        return;
    }
    fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
    fs.writeFileSync(OUTPUT, JSON.stringify(catalog, null, 2) + '\n');
    console.log(`wrote ${path.relative(ROOT, OUTPUT)}: ${flatten(catalog).size} entries from ${catalog.source.commit}`);
}

try {
    main(process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
