'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parse, commentStart } = require('../../server/src/parser');

const names = parsed => parsed.definitions.map(d => `${d.kind} ${d.name}`);

test('"//" after ":" is not a comment', () => {
    assert.strictEqual(commentStart('WEBLINK http://x.net // y'), 21);
    assert.strictEqual(commentStart('WEBLINK http://x.net'), -1);
    assert.strictEqual(commentStart('// y'), 0);
});

test('sections, triggers and definitions', () => {
    const parsed = parse([
        '[ITEMDEF 0e75]',
        'DEFNAME=i_backpack_x',
        'ON=@Create',
        '   NAME=x',
        'ON=@DClick // note',
        '[FUNCTION f_hello]',
        '   SAY hi',
        '[DEFNAME colours]',
        'colour_a { 1 2 }',
        '[DEFMESSAGE msgs]',
        'msg_hello "Hello"',
        '[DIALOG d_x]',
        '[DIALOG d_x TEXT]',
        'text',
        '[AREADEF a_town]',
        '[EOF]',
    ].join('\r\n'));
    assert.deepStrictEqual(names(parsed), [
        'ITEMDEF i_backpack_x', 'FUNCTION f_hello', 'DEFNAME colour_a', 'DEFMESSAGE msg_hello',
        'DIALOG d_x', 'AREADEF a_town',
    ]);
    const item = parsed.sections[0];
    assert.strictEqual(item.defname, 'i_backpack_x');
    assert.deepStrictEqual(item.triggers.map(t => [t.name, t.line, t.endLine]), [['Create', 2, 3], ['DClick', 4, 4]]);
});

test('comment and text sections define nothing and hold no code', () => {
    const parsed = parse('[COMMENT x]\nIF 1\nDEFNAME=nope\n[BOOK b_x 1]\nif you can\n');
    assert.deepStrictEqual(names(parsed), ['BOOK b_x']);
    assert.deepStrictEqual(parsed.blocks, []);
});

test('only code lines are block statements', () => {
    const parsed = parse([
        '[ITEMDEF i_x]',
        'FOR=1',
        'ON=@Create',
        '   if (1)',
        '   endif',
        '[DIALOG d_x]',
        '0,0',
        'IF 1',
        'ENDIF',
        '[DIALOG d_x BUTTON]',
        'ONBUTTON=1',
        '   DORAND 2',
        '   ENDDO',
    ].join('\n'));
    assert.deepStrictEqual(parsed.blocks.map(b => b.key), ['IF', 'ENDIF', 'IF', 'ENDIF', 'DORAND', 'ENDDO']);
});

test('names that fire triggers are collected', () => {
    const parsed = parse('[FUNCTION f]\nTRIGGER @MyTrig\nSRC.TRIGGER=Other\n');
    assert.deepStrictEqual([...parsed.triggerUses].sort(), ['MYTRIG', 'OTHER']);
});
