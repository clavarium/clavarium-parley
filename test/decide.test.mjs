/* A DECISION IS A CARD (17-12, the owner, for every AI): wherever an AI learns how to talk to the person -- the
 * guide, tell's and ask's help and MCP descriptions, the stop hook -- a question waiting for their decision goes in
 * a card (ask), several in one grouped card; a tell that reads as one is posted, and its answer says so. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, GUIDE, STOP_CHECK, helpOf } from '../bin/parley.mjs';
import { TOOLS, VERBS, DECIDING, NO_QUESTION_TELL, asksInTell } from '../server/parley-mcp.mjs';

const flat = (s) => s.replace(/\s+/g, ' ');
const folder = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-decide-')); t.after(() => rmSync(dir, { recursive: true, force: true })); mkdirSync(join(dir, '.parley')); return dir; };

test('the rule is said wherever an AI learns how to talk to the person', () => {
    assert.equal(DECIDING, "A question that waits for the person's decision always goes in a card (ask), never in a message (tell); several at once: one grouped card (--group).");
    assert.ok(flat(GUIDE).includes(DECIDING), 'parley guide');
    assert.ok(flat(GUIDE).includes(NO_QUESTION_TELL), 'parley guide: no question at the end of a tell');
    const tool = (name) => TOOLS.find((x) => x.name === name).description;
    for (const name of ['tell', 'ask']) {
        assert.ok(tool(name).includes(DECIDING), `${name}: its MCP description`);
        assert.ok(flat(helpOf(name)).includes(DECIDING), `${name}: its --help`);
        assert.ok(VERBS[name].text.includes(DECIDING));
    }
    assert.ok(tool('tell').includes(NO_QUESTION_TELL), 'tell: never end it with a question');
    assert.match(STOP_CHECK, /a decision goes in a card first: parley ask, several at once --group/);
});

test('what reads as a question for their decision, and what does not', () => {
    for (const t of ['Should I push it?', 'On y va ?\n', 'Which one do you prefer?**', 'Shall I go on? ', 'Lequel ?»']) assert.equal(asksInTell(t), true, t);
    assert.equal(asksInTell('Two ways:\n1. Keep it\n2. Drop it\nWhich one suits you? Tell me.'), true, 'numbered choices and a question');
    for (const t of ['Done: pushed.', 'Steps:\n1. Built\n2. Tested\nAll green.', 'Why? Because the disk was full. Fixed now.', '']) assert.equal(asksInTell(t), false, t);
});

test('a tell that ends on a question is posted, and its answer says to use ask; a plain one is not told so', (t) => {
    const dir = folder(t);
    const cmd = (...args) => run(args, { cwd: dir, env: {}, stdin: () => '' });
    const asked = cmd('tell', 'The build is ready. Should I publish it?');
    assert.equal(asked.code, 0);
    assert.match(asked.out, /^Posted\./);
    assert.match(asked.out, /ask it in a card next time \(ask; several at once: --group\)/);
    const listed = cmd('tell', 'Two ways:\n1. Keep it\n2. Drop it\nWhich do you want?\n\nI wait.');
    assert.match(listed.out, /ask it in a card/);
    const plain = cmd('tell', 'The build is ready and published.');
    assert.equal(plain.code, 0);
    assert.doesNotMatch(plain.out, /ask it in a card/);
});
