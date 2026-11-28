// Reads a script the way the engine does: sections, then one statement per line.
// No LSP dependency. Lines and columns are zero-based (UTF-16 offsets).
'use strict';
const catalog = require('../../data/catalog.json');

const SECTION_TYPES = new Set(catalog.sections.map(s => s.toUpperCase()));
// CServerConfig matches these by prefix; every other section name has to be exact.
const PREFIX_SECTIONS = ['DEFMESSAGE', 'AREADEF', 'ROOMDEF', 'MULTIDEF', 'GLOBALS', 'LIST'];
const TEXT_SECTIONS = new Set(['BOOK', 'NAMES', 'OBSCENE', 'SCROLL', 'TIP', 'WEBPAGE']);
// Sections whose body lines are "name value" definitions.
const DEFINITION_SECTIONS = new Set(['DEFNAME', 'DEFMESSAGE', 'RESDEFNAME', 'GLOBALS', 'TYPEDEFS']);
// Sections whose header names nothing that a script could refer to.
const UNNAMED_SECTIONS = new Set(['COMMENT', 'EOF', 'RESOURCES', ...DEFINITION_SECTIONS]);

const HEADER = /^(\s*\[\s*)([^\]\s]*)(\s*)([^\]]*?)\s*(?:\]|$)/;
// Dialog buttons are usually written "ONBUTTON=n".
const TRIGGER_LINE = /^(\s*(?:(?:ON|ONTRIGGER)\s*=|ONBUTTON(?=[\s=])\s*=?)\s*)(.*?)\s*$/i;
const CONTROL = new RegExp(
    `^(\\s*)(${catalog.controlKeywords.map(k => k.toUpperCase()).sort((a, b) => b.length - a.length).join('|')})(?=$|[\\s=,(<])`,
    'i');
const DEFNAME_KEY = /^(\s*DEFNAME2?(?:\s*=\s*|\s+))([^\s=,]+)/i;
const DEFINITION_LINE = /^(\s*)([^\s=,{}"]+)(?:\s*=\s*|\s+|$)(.*)$/;
const TRIGGER_USE = [/@(\w+)/g, /\b(?:FULL)?TRIGGER\b[\s=(]+@?(\w+)/gi];

/** Column where the comment starts, or -1. "//" after ":" belongs to a URL. */
function commentStart(line) {
    let i = line.indexOf('//');
    while (i > 0 && line[i - 1] === ':') i = line.indexOf('//', i + 2);
    return i;
}

function stripComment(line) {
    const i = commentStart(line);
    return i < 0 ? line : line.slice(0, i);
}

const splitLines = text => text.replace(/^﻿/, '').split(/\r\n|\r|\n/);

function sectionType(word) {
    const upper = word.toUpperCase();
    return PREFIX_SECTIONS.find(prefix => upper.startsWith(prefix)) ?? upper;
}

/** How the body of a section is read. */
function sectionKind(type, args) {
    if (type === 'COMMENT') return 'comment';
    if (TEXT_SECTIONS.has(type)) return 'text';
    if (DEFINITION_SECTIONS.has(type)) return 'definitions';
    if (type === 'FUNCTION') return 'function';
    if (type === 'DIALOG') {
        if (/\sTEXT$/i.test(args)) return 'text';
        return /\sBUTTON$/i.test(args) ? 'triggers' : 'dialog';
    }
    return 'triggers';
}

/**
 * @returns {{
 *   sections: object[],
 *   definitions: {name: string, kind: string, line: number, start: number, end: number}[],
 *   blocks: {key: string, line: number, start: number, end: number, region: number}[],
 *   triggerUses: Set<string>
 * }}
 */
function parse(text) {
    const lines = splitLines(text);
    const sections = [];
    const definitions = [];
    const blocks = [];
    const triggerUses = new Set();
    let section = null;
    let trigger = null;
    let region = 0; // changes wherever the engine stops reading a block of code
    let lastContent = 0;

    const close = () => {
        if (trigger) trigger.endLine = Math.max(trigger.line, lastContent);
        if (section) section.endLine = Math.max(section.line, lastContent);
        trigger = null;
    };
    const define = (name, kind, line, start) => {
        const definition = { name, kind, line, start, end: start + name.length };
        definitions.push(definition);
        return definition;
    };

    lines.forEach((raw, line) => {
        const header = HEADER.exec(raw);
        if (header) {
            close();
            const [, open, word, gap, args] = header;
            const type = sectionType(word);
            const typeStart = open.length;
            const argsStart = typeStart + word.length + gap.length;
            section = {
                type, word, args,
                kind: sectionKind(type, args),
                known: SECTION_TYPES.has(type) || type === 'EOF',
                line, endLine: line,
                typeStart, typeEnd: typeStart + word.length,
                argsStart, argsEnd: argsStart + args.length,
                name: null, defname: null,
                triggers: [], definitions: [],
            };
            sections.push(section);
            region++;
            lastContent = line;
            const name = /^[^\s,]+/.exec(args)?.[0];
            // "[DIALOG x TEXT]" and "[DIALOG x BUTTON]" belong to "[DIALOG x]".
            const part = type === 'DIALOG' && /\s(?:TEXT|BUTTON)$/i.test(args);
            if (name) {
                section.name = name;
                if (section.known && !part && !UNNAMED_SECTIONS.has(type) && !/^\d/.test(name)) {
                    define(name, type, line, argsStart);
                }
            }
            return;
        }
        if (section?.kind === 'comment') return;
        if (raw.trim()) lastContent = line;
        if (section?.kind === 'text') return;

        const code = stripComment(raw);
        if (!code.trim()) return;

        const on = TRIGGER_LINE.exec(code);
        if (on && section) {
            if (trigger) trigger.endLine = line - 1;
            const label = on[2];
            trigger = {
                label,
                name: /^@(\w+)/.exec(label)?.[1] ?? null,
                line, endLine: line,
                start: on[1].length, end: on[1].length + label.length,
            };
            section.triggers.push(trigger);
            region++;
            return;
        }
        for (const pattern of TRIGGER_USE) {
            for (const use of code.matchAll(pattern)) triggerUses.add(use[1].toUpperCase());
        }
        if (section?.kind === 'definitions') {
            const match = DEFINITION_LINE.exec(code);
            if (match) {
                const kind = section.type === 'TYPEDEFS' ? 'TYPEDEF' : section.type === 'DEFMESSAGE' ? 'DEFMESSAGE' : 'DEFNAME';
                section.definitions.push(define(match[2], kind, line, match[1].length));
            }
            return;
        }
        const isCode = !section || section.kind === 'function' || section.kind === 'dialog' || trigger !== null;
        if (!isCode) {
            const match = DEFNAME_KEY.exec(code);
            if (match) {
                section.defname ??= match[2];
                define(match[2], section.type, line, match[1].length).header = section.line;
            }
            return;
        }
        // A file without any section header is a fragment; its lines are treated as code.
        const control = CONTROL.exec(code);
        if (control) {
            blocks.push({
                key: control[2].toUpperCase(),
                line, start: control[1].length, end: control[0].length,
                region,
            });
        }
    });
    close();
    return { sections, definitions, blocks, triggerUses };
}

/** The section that contains a line, or null. */
function sectionAt(parsed, line) {
    let found = null;
    for (const section of parsed.sections) {
        if (section.line > line) break;
        found = section;
    }
    return found;
}

module.exports = { parse, sectionAt, stripComment, commentStart, splitLines };
