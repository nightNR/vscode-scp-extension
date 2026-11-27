// Editor features over parsed scripts. No LSP dependency: kinds and severities are
// plain strings, positions are zero-based.
'use strict';
const catalog = require('../../data/catalog.json');
const { sectionAt, commentStart } = require('./parser');

const upperSet = words => new Set(words.map(w => w.toUpperCase()));

const ENGINE_TRIGGERS = upperSet(catalog.triggers);
const SECTION_WORDS = upperSet(catalog.sections);
const CONTROL_WORDS = upperSet(catalog.controlKeywords);
const INTRINSICS = upperSet(catalog.intrinsics);
const GUMP_CONTROLS = upperSet(catalog.gumpControls);

/** upper-case word -> {name, properties: Set<class>, functions: Set<class>, references: Set<class>} */
const MEMBERS = new Map();
for (const [owner, kinds] of Object.entries(catalog.classes)) {
    for (const kind of ['properties', 'functions', 'references']) {
        for (const name of kinds[kind] ?? []) {
            const upper = name.toUpperCase();
            let member = MEMBERS.get(upper);
            if (!member) MEMBERS.set(upper, member = { name, properties: new Set(), functions: new Set(), references: new Set() });
            member[kind].add(owner);
        }
    }
}

const COMPLETION_LIMIT = 1000;

const DEFINITION_KINDS = {
    FUNCTION: 'function', ITEMDEF: 'class', CHARDEF: 'class', MULTIDEF: 'class', TEMPLATE: 'class',
    EVENTS: 'interface', TYPEDEF: 'interface', DIALOG: 'object', MENU: 'object', SKILLMENU: 'object',
    DEFNAME: 'constant', DEFMESSAGE: 'string', AREADEF: 'module', ROOMDEF: 'module',
};
const symbolKind = type => DEFINITION_KINDS[type] ?? 'namespace';

const range = (line, start, endLine, end) => ({ start: { line, character: start }, end: { line: endLine, character: end } });

/** Outline: sections, with their triggers or definitions as children. */
function documentSymbols(parsed, lines) {
    const length = line => lines[line]?.length ?? 0;
    return parsed.sections.filter(s => s.type !== 'EOF' && s.word).map(section => {
        const name = section.args ? `${section.word} ${section.args}` : section.word;
        const children = [
            ...section.triggers.map(trigger => ({
                name: trigger.label || 'ON',
                detail: '',
                kind: 'event',
                range: range(trigger.line, 0, trigger.endLine, length(trigger.endLine)),
                selectionRange: range(trigger.line, trigger.start, trigger.line, trigger.end),
                children: [],
            })),
            ...section.definitions.map(d => ({
                name: d.name,
                detail: '',
                kind: symbolKind(d.kind),
                range: range(d.line, 0, d.line, length(d.line)),
                selectionRange: range(d.line, d.start, d.line, d.end),
                children: [],
            })),
        ];
        const selection = section.args
            ? range(section.line, section.argsStart, section.line, section.argsEnd)
            : range(section.line, section.typeStart, section.line, section.typeEnd);
        return {
            name,
            detail: section.defname ?? '',
            kind: symbolKind(section.type),
            range: range(section.line, 0, section.endLine, length(section.endLine)),
            selectionRange: selection,
            children,
        };
    });
}

/** The name under the cursor, and the whole dotted word around it. */
function wordAt(text, character) {
    const isPart = c => c !== undefined && /[A-Za-z0-9_]/.test(c);
    let start = character;
    let end = character;
    while (isPart(text[start - 1])) start--;
    while (isPart(text[end])) end++;
    if (start === end) return null;
    let from = start;
    let to = end;
    while (isPart(text[from - 1]) || (text[from - 1] === '.' && isPart(text[from - 2]))) from--;
    while (isPart(text[to]) || (text[to] === '.' && isPart(text[to + 1]))) to++;
    return { word: text.slice(start, end), start, end, dotted: text.slice(from, to), dottedStart: from, dottedEnd: to };
}

function lookup(index, word) {
    if (/^\d+$/.test(word.word)) return [];
    const found = index.find(word.word);
    return found.length || word.dotted === word.word ? found : index.find(word.dotted);
}

/**
 * @param options.links answer with LocationLink instead of Location. A link also says which
 * text was followed; without it IntelliJ assumes an empty range at the cursor.
 */
function definitions(index, lines, position, options = {}) {
    const word = wordAt(lines[position.line] ?? '', position.character);
    if (!word) return [];
    const found = lookup(index, word);
    const dotted = found.some(d => d.name.toUpperCase() === word.dotted.toUpperCase());
    const origin = range(position.line, dotted ? word.dottedStart : word.start,
        position.line, dotted ? word.dottedEnd : word.end);
    return found.map(d => {
        const name = range(d.line, d.start, d.line, d.end);
        return options.links
            ? { originSelectionRange: origin, targetUri: d.uri, targetRange: name, targetSelectionRange: name }
            : { uri: d.uri, range: name };
    });
}

function describeMember(member) {
    const out = [];
    const list = (set, label) => set.size && out.push(`${label} of ${[...set].sort().join(', ')}`);
    list(member.properties, 'Property');
    list(member.functions, 'Function');
    list(member.references, 'Reference');
    return out;
}

/** The definition's own lines, with the comment block above it. */
function preview(lines, line) {
    let first = line;
    while (first > 0 && /^\s*\/\//.test(lines[first - 1])) first--;
    let last = line;
    if (/^\s*\[/.test(lines[line])) {
        while (last - line < 8 && last + 1 < lines.length && !/^\s*\[/.test(lines[last + 1])) last++;
        while (last > line && !lines[last].trim()) last--;
    }
    return lines.slice(Math.max(first, line - 8), last + 1).join('\n');
}

/** @param readLines returns the lines of a file by uri, or null. */
function hover(index, parsed, lines, position, readLines) {
    const text = lines[position.line] ?? '';
    const word = wordAt(text, position.character);
    if (!word) return null;
    const comment = commentStart(text);
    if (comment >= 0 && word.start >= comment) return null;

    const upper = word.word.toUpperCase();
    const section = sectionAt(parsed, position.line);
    const parts = [];
    const isHeader = section?.line === position.line;
    const trigger = section?.triggers.find(t => t.line === position.line);

    if (isHeader && word.start === section.typeStart) {
        if (SECTION_WORDS.has(section.type)) parts.push(`**${section.type}** section`);
    } else if (trigger?.name && text[word.start - 1] === '@') {
        parts.push(ENGINE_TRIGGERS.has(upper) ? `**@${word.word}** engine trigger` : `**@${word.word}** custom trigger`);
    } else if (section?.kind !== 'text' && section?.kind !== 'comment') {
        const lineStart = !text.slice(0, word.start).trim();
        if (lineStart && CONTROL_WORDS.has(upper)) parts.push(`**${upper}** control keyword`);
        else if (lineStart && section?.kind === 'dialog' && GUMP_CONTROLS.has(upper)) parts.push(`**${upper}** dialog control`);
        else {
            if (INTRINSICS.has(upper)) parts.push(`**${upper}** intrinsic function`);
            const member = MEMBERS.get(upper);
            if (member) parts.push(`**${member.name}**\n\n${describeMember(member).join('  \n')}`);
        }
    }

    const found = lookup(index, word);
    for (const definition of found.slice(0, 3)) {
        const source = readLines(definition.uri);
        const file = decodeURIComponent(definition.uri.slice(definition.uri.lastIndexOf('/') + 1));
        let part = `**${definition.kind}** \`${definition.name}\` in ${file}:${definition.line + 1}`;
        // A DEFNAME inside a section is shown together with the section's header.
        if (source) part += `\n\n\`\`\`scp\n${preview(source, definition.header ?? definition.line)}\n\`\`\``;
        parts.push(part);
    }
    if (found.length > 3) parts.push(`… and ${found.length - 3} more definitions`);

    if (!parts.length) return null;
    return { markdown: parts.join('\n\n---\n\n'), range: range(position.line, word.start, position.line, word.end) };
}

/** @returns {{items: object[], incomplete: boolean}} */
function completion(index, parsed, lines, position) {
    const text = lines[position.line] ?? '';
    const before = text.slice(0, position.character);
    const empty = { items: [], incomplete: false };
    const comment = commentStart(before);
    if (comment >= 0) return empty;

    const items = [];
    const seen = new Set();
    let incomplete = false;
    const typed = /\w*$/.exec(before)[0];
    const needle = typed.toUpperCase();
    let replace = range(position.line, position.character - typed.length, position.line, position.character);
    // Matches that start with the typed text sort before those that only contain it.
    const add = (label, kind, detail, group) => {
        const upper = label.toUpperCase();
        if (seen.has(upper) || !upper.includes(needle)) return;
        if (items.length >= COMPLETION_LIMIT) {
            incomplete = true;
            return;
        }
        seen.add(upper);
        items.push({ label, kind, detail, sortText: `${upper.startsWith(needle) ? 0 : 1}${group}${upper}`, range: replace });
    };
    const done = () => ({ items, incomplete });

    if (/^\s*\[\s*\w*$/.test(before)) {
        catalog.sections.forEach(s => add(s, 'class', 'section', 0));
        return done();
    }
    const section = sectionAt(parsed, position.line);
    if (section?.kind === 'comment') return empty;

    const on = /^\s*(?:ON|ONTRIGGER)\s*=\s*(@?\w*)$/i.exec(before);
    if (on) {
        replace = range(position.line, position.character - on[1].length, position.line, position.character);
        for (const name of catalog.triggers) add(`@${name}`, 'event', 'engine trigger', 0);
        for (const name of index.triggerUses.keys()) {
            if (!ENGINE_TRIGGERS.has(name)) add(`@${name}`, 'event', 'custom trigger', 1);
        }
        return done();
    }

    const start = before.length - typed.length;
    const inSubstitution = /<[^<>]*$/.test(before) || (before.split('<').length > before.split('>').length);
    if (section?.kind === 'text' && !inSubstitution) return empty;

    const afterDot = before[start - 1] === '.';
    const lineStart = !before.slice(0, start).trim();
    if (lineStart && section?.kind === 'definitions') return empty;

    const addMembers = group => {
        for (const member of MEMBERS.values()) {
            const kind = member.functions.size ? 'method' : member.properties.size ? 'property' : 'reference';
            add(member.name, kind, describeMember(member)[0], group);
        }
    };
    const addDefinitions = (group, filter) => {
        for (const definition of index.search(needle)) {
            if (filter(definition)) add(definition.name, symbolKind(definition.kind), definition.kind, group);
            if (incomplete) break;
        }
    };

    if (lineStart && !inSubstitution) {
        if (section?.kind === 'dialog') catalog.gumpControls.forEach(c => add(c, 'function', 'dialog control', 0));
        catalog.controlKeywords.forEach(k => add(k, 'keyword', 'control keyword', 1));
        addMembers(2);
        addDefinitions(3, d => d.kind === 'FUNCTION');
    } else if (afterDot) {
        addMembers(0);
        addDefinitions(1, d => d.kind === 'FUNCTION' || d.kind === 'DEFMESSAGE');
    } else {
        if (inSubstitution) {
            catalog.intrinsics.forEach(i => add(i, 'function', 'intrinsic function', 0));
            addMembers(1);
        }
        addDefinitions(2, () => true);
    }
    return done();
}

const CLOSERS = new Set(['END', 'ENDIF', 'ENDDO', 'ENDFOR', 'ENDRAND', 'ENDSWITCH', 'ENDWHILE']);
const BRANCHES = new Set(['ELSE', 'ELIF', 'ELSEIF']);

/** The closer an opener is conventionally paired with; the engine accepts any of them. */
function expectedClosers(opener) {
    if (opener === 'IF') return ['ENDIF'];
    if (opener === 'WHILE') return ['ENDWHILE'];
    if (opener.startsWith('FOR')) return ['ENDFOR'];
    if (opener === 'DORAND') return ['ENDRAND', 'ENDDO'];
    if (opener === 'DOSWITCH') return ['ENDSWITCH', 'ENDDO'];
    return ['END'];
}
const isOpener = key => key === 'IF' || key === 'WHILE' || key === 'BEGIN' || key === 'DORAND' || key === 'DOSWITCH' || key.startsWith('FOR');

function blockDiagnostics(blocks) {
    const out = [];
    const report = (block, severity, code, message) =>
        out.push({ range: range(block.line, block.start, block.line, block.end), severity, code, message });
    let stack = [];
    let region = null;
    const flush = () => {
        for (const open of stack) {
            report(open, 'warning', 'unclosed-block',
                `${open.key} is never closed before the end of this trigger or function.`);
        }
        stack = [];
    };
    for (const block of blocks) {
        if (block.region !== region) {
            flush();
            region = block.region;
        }
        const top = stack[stack.length - 1];
        if (isOpener(block.key)) {
            stack.push(block);
        } else if (CLOSERS.has(block.key)) {
            if (!top) {
                report(block, 'warning', 'stray-closer',
                    `${block.key} closes nothing; the engine stops running the code here.`);
                continue;
            }
            stack.pop();
            if (block.key !== 'END' && !expectedClosers(top.key).includes(block.key)) {
                report(block, 'hint', 'mismatched-closer',
                    `${block.key} closes the ${top.key} opened on line ${top.line + 1}.`);
            }
        } else if (BRANCHES.has(block.key) && top?.key !== 'IF') {
            report(block, 'warning', 'stray-branch', `${block.key} is not directly inside an IF block.`);
        }
    }
    flush();
    return out;
}

/** @param options.triggers false while the workspace is still being indexed. */
function diagnostics(parsed, index, options = {}) {
    const out = blockDiagnostics(parsed.blocks);
    if (options.triggers !== false) {
        for (const section of parsed.sections) {
            for (const trigger of section.triggers) {
                if (!trigger.name) continue;
                const upper = trigger.name.toUpperCase();
                if (ENGINE_TRIGGERS.has(upper) || parsed.triggerUses.has(upper) || index.isTriggerUsed(upper)) continue;
                out.push({
                    range: range(trigger.line, trigger.start, trigger.line, trigger.start + trigger.name.length + 1),
                    severity: 'information',
                    code: 'unknown-trigger',
                    message: `@${trigger.name} is not an engine trigger, and no script fires it.`,
                });
            }
        }
    }
    return out.sort((a, b) => a.range.start.line - b.range.start.line);
}

module.exports = { documentSymbols, definitions, hover, completion, diagnostics, wordAt };
