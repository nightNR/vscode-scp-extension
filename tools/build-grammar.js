// Builds syntaxes/scp.tmLanguage.json from data/catalog.json.
//
//   node tools/build-grammar.js           write the grammar
//   node tools/build-grammar.js --check   fail if the committed grammar is out of date
//
// The grammar follows how the engine reads a script: sections, then one statement per
// line, "KEY value". Words are coloured by where they stand, so plain text in a value
// is never mistaken for a keyword.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUTPUT = path.join(ROOT, 'syntaxes', 'scp.tmLanguage.json');
const catalog = require(path.join(ROOT, 'data', 'catalog.json'));

const upper = words => words.map(w => w.toUpperCase());
const unique = words => [...new Set(upper(words))].sort();
const escape = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Longest first, so that a word never loses to its own prefix.
const alternation = words => unique(words).sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(escape).join('|');

const membersOf = kind => Object.values(catalog.classes).flatMap(k => k[kind] ?? []);

// Words that name another object: "SRC.NAME", "ACT.UID", "<REF1.TYPE>".
const REFERENCES = unique([
    ...membersOf('references'),
    'ACT', 'ARGO', 'CHARDEF', 'CONT', 'DB', 'FILE', 'FINDCONT', 'FINDID', 'FINDTYPE', 'FINDUID', 'I', 'ITEMDEF',
    'LASTNEW', 'LDB', 'LINK', 'MDB', 'MULTI', 'NEW', 'OBJ', 'OWNER', 'PARTY', 'REGION', 'SECTOR', 'SERV',
    'SPELL', 'SKILL', 'SRC', 'TARG', 'TOPOBJ', 'TYPEDEF', 'UID',
]);
// Prefixes that introduce a variable name.
const STORAGE = 'D?LOCAL|D?TAG0?|D?CTAG0?|D?VAR0?|D?DEF0?|D?LIST|D?RESDEF0?|DEFMSG|FLOAT|D?ARGN[1-3]?|ARGS|ARGV|ARGO|ARGTXT|ARGCHKID|ARGCHK';
// Keys whose value is text shown to a player or written to a log.
const TEXT_KEYS = 'SYSMESSAGE\\w*|SAY\\w*|MESSAGE\\w*|SMSG\\w*|EMOTE|BARK|NAME|ONAME|DESCRIPTION|CATEGORY|SUBSECTION|TITLE|LOG|ECHO|B|PROMPTCONSOLEU?|WEBLINK';
// Prefixes of constants that script packs define for engine flags.
const CONSTANTS = 'statf|spellflag|memory|attr|can|mt|layer|dir|brain|skf';

// Sections whose body is free text.
const TEXT_SECTIONS = ['BOOK', 'NAMES', 'OBSCENE', 'SCROLL', 'TIP', 'WEBPAGE'];
// Sections whose body is "name value" definitions.
const DEFINITION_SECTIONS = ['DEFNAME', 'DEFMESSAGE', 'RESDEFNAME', 'GLOBALS', 'TYPEDEFS'];

const FUNCTIONS = unique([...membersOf('functions'), ...(catalog.classes.CScriptObj.functions ?? [])]);
const PROPERTIES = unique(membersOf('properties')).filter(w => !FUNCTIONS.includes(w));
const SECTIONS = unique([...catalog.sections, 'EOF']);

const EXPRESSION_KEYS = catalog.controlKeywords.filter(k => /^(IF|ELIF|ELSEIF|WHILE|RETURN|DORAND|DOSWITCH|FOR.*)$/i.test(k));
const PLAIN_KEYS = catalog.controlKeywords.filter(k => !EXPRESSION_KEYS.includes(k));
const CONDITIONAL = /^(IF|ELIF|ELSE|ELSEIF|ENDIF)$/i;

const WORD_START = '(?<![A-Za-z0-9_])';
const WORD_END = '(?![A-Za-z0-9_])';
const words = list => `${WORD_START}(?:${list})${WORD_END}`;
const KEY_END = '(?=\\s|=|$|\\+=|-=|\\*=|/=|\\|=|&=|%=|\\^=|\\.=|\\+\\+|--)';
const NEXT_SECTION = '(?=^\\s*\\[)';

const include = (...names) => names.map(n => ({ include: `#${n}` }));
const capture = name => ({ name });

/** A section whose body has its own rules. */
function section(namePattern, bodyScope, bodyPatterns, argumentPattern = '[^\\]]*') {
    const rule = {
        begin: `(?i)^\\s*(\\[)\\s*(${namePattern})${WORD_END}(${argumentPattern})(\\])`,
        beginCaptures: {
            1: capture('punctuation.definition.section.begin.scp'),
            2: capture('support.class.section.definition.scp'),
            3: capture('entity.name.section.scp'),
            4: capture('punctuation.definition.section.end.scp'),
        },
        end: NEXT_SECTION,
        patterns: bodyPatterns,
    };
    if (bodyScope) rule.contentName = bodyScope;
    return rule;
}

/** A line whose value is plain text; "anchor" says where such a statement may start. */
function textStatement(anchor) {
    return {
        begin: `(?i)${anchor}\\s*((?:(?:${alternation(REFERENCES)}|REF\\d+)\\.)*)((?:${TEXT_KEYS}))(?![A-Za-z0-9_.])`,
        beginCaptures: {
            1: { patterns: include('member', 'punctuation') },
            2: { patterns: include('member') },
        },
        end: '$',
        contentName: 'meta.text.scp',
        patterns: [
            { match: '\\G\\s*(=)', captures: { 1: capture('keyword.operator.assignment.scp') } },
            ...include('comment', 'substitution'),
        ],
    };
}

const repository = {
    comment: {
        match: '(?<!:)//.*$',
        name: 'comment.line.double-slash.scp',
    },
    // In free text only a whole line can safely be treated as a comment.
    'comment-whole-line': {
        match: '^\\s*(//.*)$',
        captures: { 1: capture('comment.line.double-slash.scp') },
    },
    sections: {
        patterns: [
            section('COMMENT', 'comment.block.documentation.scp', []),
            section('DIALOG', 'meta.section.text.scp', include('comment-whole-line', 'substitution'), '[^\\]]*\\sTEXT\\s*'),
            section('DIALOG', 'meta.section.dialog.scp', include('trigger-line', 'on-line', 'gump-control', 'line'), '(?![^\\]]*\\s(?:TEXT|BUTTON)\\s*\\])[^\\]]*'),
            // A menu starts with its title, which is plain text, up to the first ON line.
            section('MENU|SKILLMENU', undefined, [
                {
                    begin: '\\G',
                    end: '(?i)(?=^\\s*(?:ON\\s*=|\\[))',
                    contentName: 'meta.text.scp',
                    patterns: include('comment', 'substitution'),
                },
                ...include('trigger-line', 'on-line', 'line'),
            ]),
            section(alternation(TEXT_SECTIONS),'meta.section.text.scp', include('comment-whole-line', 'substitution')),
            section(alternation(DEFINITION_SECTIONS), 'meta.section.definitions.scp', include('comment', 'definition-line')),
            { include: '#section-header' },
        ],
    },
    'section-header': {
        match: `(?i)^\\s*(\\[)\\s*(?:(${alternation(SECTIONS)})${WORD_END}|(\\w+))([^\\]]*)(\\])`,
        captures: {
            1: capture('punctuation.definition.section.begin.scp'),
            2: capture('support.class.section.definition.scp'),
            3: capture('entity.name.section.unknown.scp'),
            4: capture('entity.name.section.scp'),
            5: capture('punctuation.definition.section.end.scp'),
        },
    },
    'definition-line': {
        begin: '^\\s*(?!\\[|//)([^\\s=]+)',
        beginCaptures: { 1: capture('variable.other.constant.scp') },
        end: '$',
        patterns: include('comment', 'string', 'substitution', 'number', 'punctuation'),
    },
    'trigger-line': {
        begin: `(?i)^\\s*(ON|ONTRIGGER)\\s*(=)\\s*(?:(@(?:${alternation(catalog.triggers)}))${WORD_END}|(@\\w+))`,
        beginCaptures: {
            1: capture('keyword.control.trigger.scp'),
            2: capture('keyword.operator.assignment.scp'),
            3: capture('entity.name.function.trigger.scp'),
            4: capture('entity.name.function.trigger.custom.scp'),
        },
        end: '$',
        patterns: include('comment', 'substitution'),
    },
    // Speech patterns, button numbers and menu entries.
    'on-line': {
        begin: '(?i)^\\s*(ON|ONTRIGGER|ONBUTTON)\\s*(=)',
        beginCaptures: {
            1: capture('keyword.control.trigger.scp'),
            2: capture('keyword.operator.assignment.scp'),
        },
        end: '$',
        contentName: 'meta.pattern.scp',
        patterns: include('comment', 'substitution', 'number', 'punctuation'),
    },
    'gump-control': {
        begin: `(?i)^\\s*(${alternation(catalog.gumpControls)})${KEY_END}`,
        beginCaptures: { 1: capture('support.function.gump.scp') },
        end: '$',
        patterns: include('value'),
    },
    'plain-keyword-line': {
        begin: `(?i)^\\s*(?:(${alternation(PLAIN_KEYS.filter(k => CONDITIONAL.test(k)))})|(${alternation(PLAIN_KEYS.filter(k => !CONDITIONAL.test(k)))}))${KEY_END}(?!\\s*=)`,
        beginCaptures: {
            1: capture('keyword.control.conditional.scp'),
            2: capture('keyword.control.flow.scp'),
        },
        end: '$',
        patterns: include('comment', 'substitution'),
    },
    'expression-line': {
        begin: `(?i)^\\s*(?:(${alternation(EXPRESSION_KEYS.filter(k => CONDITIONAL.test(k)))})|(${alternation(EXPRESSION_KEYS.filter(k => !CONDITIONAL.test(k)))}))${WORD_END}(?!\\s*=)`,
        beginCaptures: {
            1: capture('keyword.control.conditional.scp'),
            2: capture('keyword.control.flow.scp'),
        },
        end: '$',
        patterns: include('expression'),
    },
    // TRY, TRYSRV <command>; TRYSRC <uid> <command>; TRYP <plevel> <command>.
    'try-line': {
        begin: '(?i)^\\s*(?:(TRYSRC|TRYP)\\s+(<[^>]*>|[^\\s<]+)|(TRYSRV|TRY))\\s+',
        beginCaptures: {
            1: capture('keyword.control.parser.scp'),
            2: { patterns: include('substitution', 'number') },
            3: capture('keyword.control.parser.scp'),
        },
        end: '$',
        patterns: [
            { include: '#try-text' },
            {
                begin: '\\G(?=[A-Za-z_<])',
                end: '$',
                patterns: [
                    { begin: '\\G', end: KEY_END, patterns: include('key') },
                    { include: '#assigned-value' },
                ],
            },
        ],
    },
    'try-text': textStatement('\\G'),
    'text-line': textStatement('^'),
    'command-line': {
        begin: '^\\s*(?=[A-Za-z_<.])',
        end: '$',
        patterns: [
            { begin: '\\G', end: KEY_END, patterns: include('key') },
            { include: '#assigned-value' },
        ],
    },
    'assigned-value': {
        patterns: [
            { match: '\\+\\+|--|[-+*/|&%^.]?=', name: 'keyword.operator.assignment.scp' },
            { include: '#value' },
        ],
    },
    // Coordinates, weighted lists and other lines that start with a value.
    'data-line': {
        begin: '^\\s*(?=[0-9{])',
        end: '$',
        patterns: include('value'),
    },
    line: {
        patterns: include('plain-keyword-line', 'expression-line', 'try-line', 'text-line', 'command-line', 'data-line', 'comment'),
    },
    // A dotted chain such as "SRC.TAG.counter" or "REF1.EVENTS".
    key: {
        patterns: [
            { include: '#substitution' },
            { include: '#storage' },
            { include: '#member' },
            { match: '\\.', name: 'punctuation.accessor.scp' },
            { match: '[A-Za-z_]\\w*', name: 'entity.name.function.call.scp' },
        ],
    },
    storage: {
        match: `(?i)${WORD_START}(${STORAGE})(?:(\\.)([\\w.]+))?${WORD_END}`,
        captures: {
            1: capture('storage.type.scp'),
            2: capture('punctuation.accessor.scp'),
            3: capture('variable.other.scp'),
        },
    },
    // Many reference words are also properties, so most count only in front of a dot.
    reference: {
        match: `(?i)${WORD_START}(?:(?:SRC|SERV|ARGO|ACT|REF\\d+)${WORD_END}|(?:${alternation(REFERENCES)})(?=\\.))`,
        name: 'entity.name.class.scp',
    },
    member: {
        patterns: [
            { include: '#reference' },
            { match: `(?i)${words(alternation(FUNCTIONS))}`, name: 'entity.name.function.scp' },
            { match: `(?i)${words(alternation(PROPERTIES))}`, name: 'support.variable.property.scp' },
        ],
    },
    // "<...>" is replaced by a value before the line runs. A "<" followed by anything else,
    // or "<<" followed by a space, is an operator.
    substitution: {
        begin: '<(?!<\\s)(?=[A-Za-z0-9_<?])',
        beginCaptures: { 0: capture('punctuation.section.substitution.begin.scp') },
        end: '(>)|$',
        endCaptures: { 1: capture('punctuation.section.substitution.end.scp') },
        applyEndPatternLast: 1,
        name: 'meta.substitution.scp',
        patterns: [
            // The first word names what is substituted.
            {
                begin: '\\G\\??',
                end: '(?=[\\s>(,?&|!=+*/%^~-])',
                patterns: include('substitution', 'storage', 'reference', 'intrinsic', 'member', 'punctuation'),
            },
            // Spaced comparisons do not close the substitution; a bare ">" always does.
            { match: '(?<=\\s)(?:>=|>>|>)(?=\\s)', name: 'keyword.operator.scp' },
            ...include('substitution', 'string', 'number', 'constant', 'intrinsic-call', 'reference'),
            { match: '==|!=|<=|&&|\\|\\||<<|[-+*/%&|^~!=?@]', name: 'keyword.operator.scp' },
        ],
    },
    expression: {
        patterns: [
            ...include('comment', 'substitution', 'string', 'number', 'constant', 'intrinsic-call'),
            { include: '#operator' },
        ],
    },
    value: {
        patterns: include('comment', 'substitution', 'string', 'number', 'constant', 'punctuation'),
    },
    // Strings never continue onto the next line.
    string: {
        begin: '"',
        end: '"|$',
        name: 'string.quoted.double.scp',
        patterns: include('substitution'),
    },
    intrinsic: {
        match: `(?i)${words(alternation([...catalog.intrinsics, ...catalog.classes.CScriptObj.functions]))}`,
        name: 'support.function.intrinsic.scp',
    },
    'intrinsic-call': {
        match: `(?i)${WORD_START}(?:${alternation(catalog.intrinsics)})(?=\\s*\\()`,
        name: 'support.function.intrinsic.scp',
    },
    constant: {
        match: `(?i)${WORD_START}(?:${CONSTANTS})_\\w+`,
        name: 'constant.language.scp',
    },
    // A leading zero makes a number hexadecimal.
    number: {
        match: '(?<![\\w.])(?:0[0-9a-fA-F]*|[1-9]\\d*)(?:\\.\\d+)?(?![A-Za-z0-9_])',
        name: 'constant.numeric.scp',
    },
    operator: {
        match: '==|!=|<=|>=|&&|\\|\\||<<|>>|[-+*/%&|^~!<>=?@]',
        name: 'keyword.operator.scp',
    },
    punctuation: {
        match: '[{},.|]',
        name: 'punctuation.separator.scp',
    },
};

const grammar = {
    $schema: 'https://raw.githubusercontent.com/martinring/tmlanguage/master/tmlanguage.json',
    name: 'scp',
    comment: 'Generated by tools/build-grammar.js. Do not edit by hand.',
    fileTypes: ['scp'],
    scopeName: 'source.scp',
    patterns: include('sections', 'trigger-line', 'on-line', 'line'),
    repository,
};

const text = JSON.stringify(grammar, null, 2) + '\n';
if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== text) {
        console.error('syntaxes/scp.tmLanguage.json is out of date: run "npm run grammar"');
        process.exitCode = 1;
    }
} else {
    fs.writeFileSync(OUTPUT, text);
    console.log(`wrote ${path.relative(ROOT, OUTPUT)}`);
}
