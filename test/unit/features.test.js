'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parse, splitLines } = require('../../server/src/parser');
const { ScriptIndex } = require('../../server/src/index');
const features = require('../../server/src/features');

/** An index over {uri: text}. "|" marks the cursor in the text passed to at(). */
function workspace(files) {
    const index = new ScriptIndex();
    for (const [uri, text] of Object.entries(files)) index.set(uri, uri, parse(text));
    return index;
}

function at(text) {
    const offset = text.indexOf('|');
    const before = text.slice(0, offset).split('\n');
    const clean = text.replace('|', '');
    return {
        parsed: parse(clean),
        lines: splitLines(clean),
        position: { line: before.length - 1, character: before[before.length - 1].length },
    };
}

const PACK = {
    'file:///items.scp': '// A test item.\n[ITEMDEF i_gem]\nNAME=gem\n',
    'file:///functions.scp': '[FUNCTION f_greet]\n   SAY hi\n[DEFNAME d]\ngem_colour 0480\n',
};

const findings = (text, index = new ScriptIndex()) =>
    features.diagnostics(parse(text), index).map(d => `${d.range.start.line} ${d.severity} ${d.code}`);

test('balanced blocks give no diagnostics', () => {
    assert.deepStrictEqual(findings([
        '[FUNCTION f]', 'IF 1', 'ELIF 2', 'ELSE', 'ENDIF', 'FORCHARS 5', 'END', 'WHILE 1', 'ENDWHILE',
        'DORAND 2', 'ENDDO', 'DOSWITCH 1', 'ENDSWITCH', 'BEGIN', 'END',
    ].join('\n')), []);
});

test('unclosed, stray and mismatched blocks', () => {
    assert.deepStrictEqual(findings('[ITEMDEF i]\nON=@Create\nIF 1\nON=@DClick\nENDIF\n'), [
        '2 warning unclosed-block', '4 warning stray-closer',
    ]);
    assert.deepStrictEqual(findings('[FUNCTION f]\nIF 1\nENDFOR\nELSE\n'), [
        '2 hint mismatched-closer', '3 warning stray-branch',
    ]);
    assert.deepStrictEqual(findings('[FUNCTION f]\nIF 1\n[FUNCTION g]\n'), ['1 warning unclosed-block']);
});

test('unknown triggers are reported unless a script fires them', () => {
    const text = '[ITEMDEF i]\nON=@Create\nON=@Nobody\nON=@Mine\n';
    assert.deepStrictEqual(findings(text), ['2 information unknown-trigger', '3 information unknown-trigger']);
    const index = workspace({ 'file:///a.scp': '[FUNCTION f]\nTRIGGER @mine\n' });
    assert.deepStrictEqual(findings(text, index), ['2 information unknown-trigger']);
    assert.deepStrictEqual(features.diagnostics(parse(text), index, { triggers: false }), []);
});

test('definition ignores case and follows dotted names', () => {
    const index = workspace(PACK);
    const go = text => {
        const { lines, position } = at(text);
        return features.definitions(index, lines, position).map(l => `${l.uri} ${l.range.start.line}:${l.range.start.character}`);
    };
    assert.deepStrictEqual(go('NEWITEM I_G|EM'), ['file:///items.scp 1:9']);
    assert.deepStrictEqual(go('SRC.f_gr|eet 1'), ['file:///functions.scp 0:10']);
    assert.deepStrictEqual(go('COLOR=gem_colour|'), ['file:///functions.scp 3:0']);
    assert.deepStrictEqual(go('COLOR=04|80'), []);
});

test('definition links mark the word they start from', () => {
    const index = workspace({ ...PACK, 'file:///messages.scp': '[DEFMESSAGE m]\nmsg.hello hi\n' });
    const link = text => {
        const { lines, position } = at(text);
        return features.definitions(index, lines, position, { links: true });
    };
    const span = (line, start, end) => ({ start: { line, character: start }, end: { line, character: end } });
    assert.deepStrictEqual(link('   NEWITEM i_g|em'), [{
        originSelectionRange: span(0, 11, 16),
        targetUri: 'file:///items.scp',
        targetRange: span(1, 9, 14),
        targetSelectionRange: span(1, 9, 14),
    }]);
    // The origin is the segment under the cursor, unless only the whole dotted name is defined.
    assert.deepStrictEqual(link('SRC.f_gr|eet 1')[0].originSelectionRange, span(0, 4, 11));
    assert.deepStrictEqual(link('SAY msg.hel|lo')[0].originSelectionRange, span(0, 4, 13));
    // On the declaration itself both ranges are equal, which is how IntelliJ recognises it.
    const [self] = link('// A test item.\n[ITEMDEF i_g|em]');
    assert.deepStrictEqual(self.originSelectionRange, self.targetSelectionRange);
    assert.deepStrictEqual(link('NEWITEM i_unk|nown'), []);
});

test('the index forgets a replaced file', () => {
    const index = workspace(PACK);
    index.set('file:///items.scp', 'file:///items.scp', parse('[ITEMDEF i_other]\n'));
    assert.deepStrictEqual(index.find('i_gem'), []);
    assert.strictEqual(index.find('I_OTHER').length, 1);
    index.remove('file:///items.scp');
    assert.deepStrictEqual(index.find('i_other'), []);
});

test('completion depends on where the cursor is', () => {
    const index = workspace({ ...PACK, 'file:///t.scp': '[FUNCTION f]\nTRIGGER @MyTrig\n' });
    const labels = text => {
        const { parsed, lines, position } = at(text);
        return features.completion(index, parsed, lines, position).items.map(i => i.label.toUpperCase());
    };
    assert.ok(labels('[ITEM|').includes('ITEMDEF'));
    const triggers = labels('[ITEMDEF i]\nON=@D|');
    assert.ok(triggers.includes('@DCLICK') && !triggers.includes('IF'));
    assert.ok(labels('[ITEMDEF i]\nON=@My|').includes('@MYTRIG'));
    assert.ok(labels('[FUNCTION f]\n   EN|').includes('ENDIF'));
    assert.ok(labels('[FUNCTION f]\n   SRC.SYSMESS|').includes('SYSMESSAGE'));
    assert.ok(labels('[FUNCTION f]\n   NEWITEM i_g|').includes('I_GEM'));
    assert.ok(labels('[FUNCTION f]\n   SAY <EV|').includes('EVAL'));
    assert.ok(labels('[DIALOG d]\n0,0\nresiz|').includes('RESIZEPIC'));
    assert.deepStrictEqual(labels('[FUNCTION f]\n // EN|'), []);
    assert.deepStrictEqual(labels('[BOOK b 1]\nYou ca|'), []);
});

test('completion replaces the typed text, including "@"', () => {
    const { parsed, lines, position } = at('[ITEMDEF i]\nON=@Cr|');
    const [item] = features.completion(new ScriptIndex(), parsed, lines, position).items;
    assert.deepStrictEqual(item.range, { start: { line: 1, character: 3 }, end: { line: 1, character: 6 } });
});

test('hover describes engine words and user definitions', () => {
    const index = workspace(PACK);
    const read = uri => splitLines(PACK[uri]);
    const text = source => {
        const { parsed, lines, position } = at(source);
        return features.hover(index, parsed, lines, position, read)?.markdown ?? '';
    };
    assert.match(text('[FUNCTION f]\n   I|F 1'), /control keyword/);
    assert.match(text('[ITEMDEF i]\nON=@Cre|ate'), /engine trigger/);
    assert.match(text('[FUNCTION f]\n   SYSMESS|AGE x'), /Function of/);
    assert.match(text('[FUNCTION f]\n   NEWITEM i_g|em'), /ITEMDEF.*items\.scp:2[\s\S]*A test item[\s\S]*NAME=gem/);
    assert.strictEqual(text('[FUNCTION f]\n   // i_g|em'), '');
    const named = { 'file:///n.scp': '[ITEMDEF 0e75]\nDEFNAME=i_named\nNAME=named\n' };
    const { parsed, lines, position } = at('[FUNCTION f]\n   NEWITEM i_na|med');
    const hover = features.hover(workspace(named), parsed, lines, position, uri => splitLines(named[uri]));
    assert.match(hover.markdown, /\[ITEMDEF 0e75\]\nDEFNAME=i_named\nNAME=named/);
});

test('outline lists sections with their triggers', () => {
    const source = '[ITEMDEF 01]\nDEFNAME=i_x\nON=@Create\n   NAME=x\n[DEFNAME d]\na 1\n';
    const symbols = features.documentSymbols(parse(source), splitLines(source));
    assert.deepStrictEqual(symbols.map(s => [s.name, s.detail, s.children.map(c => c.name)]), [
        ['ITEMDEF 01', 'i_x', ['@Create']],
        ['DEFNAME d', '', ['a']],
    ]);
    assert.deepStrictEqual(symbols[0].range.end, { line: 3, character: 9 });
});
