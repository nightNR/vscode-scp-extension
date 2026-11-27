// Highlighting quality metrics on real script packs.
//
//   node tools/measure.js <dir>...            print metrics
//   node tools/measure.js --save <dir>...     write them to test/corpus-baseline.json
//   node tools/measure.js --check <dir>...    fail if any metric is worse than the baseline
//   add --verbose to list examples of every defect
'use strict';
const fs = require('fs');
const path = require('path');
const textmate = require('vscode-textmate');
const { loadGrammar } = require('./tokenizer');
const { listScripts, readLines } = require('./scripts');

const BASELINE = path.join(__dirname, '..', 'test', 'corpus-baseline.json');
const HEADER = /^\s*\[\s*(\w+)[^\]]*\]/;
const COMMENT_AT_END = /(?<!:)\/\/.*$/;
// Keys whose value is plain text shown to players.
const TEXT_KEY = /^\s*(?:SRC\.|SERV\.)?(SYSMESSAGE\w*|MESSAGE\w*|SAY\w*|NAME|DESCRIPTION|CATEGORY|SUBSECTION|EMOTE)\b\s*=?\s*(.*)$/i;
const KEYWORD_SCOPE = /^(keyword\.control|entity\.name\.(function|class)|support\.(variable|function|class)|variable|storage)/;

async function measure(grammar, root, examples) {
    const metrics = {
        files: 0, lines: 0,
        leakedLines: 0,
        textLines: 0, textLinesWithKeywordColor: 0,
        triggers: 0, triggersHighlighted: 0,
        sections: 0, sectionsHighlighted: 0,
        blockKeywords: 0, blockKeywordsHighlighted: 0,
    };
    const note = (kind, text) => {
        (examples[kind] ??= []).length < 15 && examples[kind].push(text);
    };

    for (const file of listScripts(root)) {
        metrics.files++;
        let state = textmate.INITIAL;
        let section = '';
        readLines(file).forEach((line, index) => {
            metrics.lines++;
            const where = `${path.relative(root, file)}:${index + 1}  ${line.trim().slice(0, 90)}`;
            const result = grammar.tokenizeLine(line, state, 500);
            state = result.ruleStack;
            const scopesAt = column => result.tokens.find(t => t.startIndex <= column && t.endIndex > column)?.scopes ?? [];
            const code = line.replace(COMMENT_AT_END, '');
            const header = HEADER.exec(line);
            if (header) section = header[1].toUpperCase();
            const ignored = section === 'COMMENT';

            // A code line that starts inside a comment or a string means state leaked from above.
            const column = line.search(/\S/);
            if (!ignored && column >= 0 && code.trim() && !line.slice(column).startsWith('"')) {
                if (scopesAt(column).some(s => /^(comment\.block|string\.quoted)/.test(s))) {
                    metrics.leakedLines++;
                    note('leak', where);
                }
            }
            if (header) {
                metrics.sections++;
                if (result.tokens.some(t => t.scopes.some(s => s.includes('section.definition')))) metrics.sectionsHighlighted++;
                else note('section', where);
                return;
            }
            if (ignored) return;

            const trigger = /^\s*on\s*=\s*@(\w+)/i.exec(code);
            if (trigger) {
                metrics.triggers++;
                if (scopesAt(code.indexOf('@') + 1).some(s => /trigger|preprocessor/.test(s))) metrics.triggersHighlighted++;
                else note('trigger', where);
            }
            const block = /^\s*(if|elif|else|elseif|endif|for\w*|while|end\w*|begin|dorand|doswitch)\b(?!\s*=)/i.exec(code);
            if (block && !/^(BOOK|TIP|SCROLL|NAMES|WEBPAGE|OBSCENE)$/.test(section) && !/\bTEXT\s*\]/i.test(section)) {
                if (/^(if|elif|else|elseif|endif|endfor|endwhile|enddo|while|dorand|doswitch)$/i.test(block[1])) {
                    metrics.blockKeywords++;
                    if (scopesAt(code.search(/\S/)).some(s => s.startsWith('keyword.control'))) metrics.blockKeywordsHighlighted++;
                    else note('block', where);
                }
            }
            const text = TEXT_KEY.exec(code);
            if (text && text[2] && !text[2].includes('<')) {
                metrics.textLines++;
                const from = code.length - text[2].length;
                const coloured = result.tokens.some(t => t.startIndex >= from && t.startIndex < code.length
                    && KEYWORD_SCOPE.test(t.scopes[t.scopes.length - 1]));
                if (coloured) {
                    metrics.textLinesWithKeywordColor++;
                    note('text', where);
                }
            }
        });
    }
    return metrics;
}

/** Metrics that got worse. Defect counts must not grow; highlight rates must not drop. */
function regressions(before, after) {
    const worse = [];
    for (const key of ['leakedLines', 'textLinesWithKeywordColor']) {
        if (after[key] > before[key]) worse.push(`${key}: ${before[key]} -> ${after[key]}`);
    }
    for (const total of ['triggers', 'sections', 'blockKeywords']) {
        const missedBefore = before[total] - before[`${total}Highlighted`];
        const missedAfter = after[total] - after[`${total}Highlighted`];
        if (missedAfter > missedBefore) worse.push(`${total} not highlighted: ${missedBefore} -> ${missedAfter}`);
    }
    return worse;
}

async function main(args) {
    const flags = new Set(args.filter(a => a.startsWith('--')));
    const roots = args.filter(a => !a.startsWith('--'));
    if (!roots.length) throw new Error('usage: node tools/measure.js [--save|--check] [--verbose] <scripts dir>...');
    const grammar = await loadGrammar(process.env.SCP_GRAMMAR || undefined);
    const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
    let failed = false;
    for (const root of roots) {
        const name = path.basename(path.resolve(root));
        const examples = {};
        const metrics = await measure(grammar, root, examples);
        console.log(`== ${name}`);
        console.table(metrics);
        if (flags.has('--verbose')) console.log(examples);
        if (flags.has('--save')) baseline[name] = metrics;
        if (flags.has('--check')) {
            if (!baseline[name]) {
                console.error(`no baseline for ${name}`);
                failed = true;
                continue;
            }
            for (const line of regressions(baseline[name], metrics)) {
                console.error(`REGRESSION ${name}: ${line}`);
                failed = true;
            }
        }
    }
    if (flags.has('--save')) fs.writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + '\n');
    if (failed) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
