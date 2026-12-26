/* RETAG: the AI files a message of the person, written in « All », under an open topic. The text never changes: an
   append-only event of the agent's side says which label it carries now; the person's line stays as it was. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install, Parley } from '../host/parley-host.mjs';
import { run, HELP, GUIDE } from '../bin/parley.mjs';
import { VERBS, TOOLS } from '../server/parley-mcp.mjs';

const home = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-retag-')); t.after(() => rmSync(dir, { recursive: true, force: true })); install(join(dir, '.parley')); return dir; };
const go = (cwd, args) => run(args, { cwd, env: {} });
const file = (cwd, name) => join(cwd, '.parley', name);
const lines = (cwd, name) => readFileSync(file(cwd, name), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const person = (cwd, m) => appendFileSync(file(cwd, 'to-agent.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...m })}\n`);
const P1 = 'person-aaaa-1', P2 = 'person-bbbb-2';
const setup = (t) => {
    const cwd = home(t);
    go(cwd, ['topic', 'billing', '--mission', 'Invoices and payments']);
    go(cwd, ['topic', 'old', '--mission', 'Done']); go(cwd, ['topic', 'old', '--close']);
    person(cwd, { id: P1, text: 'The invoice of March is wrong' });
    person(cwd, { id: P2, text: 'Unrelated words', topic: 'alpha' });
    return cwd;
};
const entry = (cwd, id) => new Parley(join(cwd, '.parley')).read({ all: true }).messages.find((m) => m.id === id);

test('retag: an append-only event on the agent side; the person\'s line and text stay untouched', (t) => {
    const cwd = setup(t);
    const before = readFileSync(file(cwd, 'to-agent.jsonl'), 'utf8');
    const r = go(cwd, ['retag', P1, '--topic', 'billing']);
    assert.equal(r.code, 0, r.err);
    assert.equal(readFileSync(file(cwd, 'to-agent.jsonl'), 'utf8'), before);
    const ev = lines(cwd, 'from-agent.jsonl').at(-1);
    assert.equal(ev.kind, 'retag'); assert.equal(ev.retag, P1); assert.equal(ev.topic, 'billing'); assert.equal(ev.by, 'ai');
    assert.ok(ev.id && ev.at);
    const m = entry(cwd, P1);
    assert.equal(m.text, 'The invoice of March is wrong');
    assert.equal(m.topic, 'billing'); assert.equal(m.topicBy, 'ai');
    const all = new Parley(join(cwd, '.parley')).read({ all: true }).messages;
    assert.equal(all.filter((x) => x.kind === 'retag').length, 0, 'the event is no message');
});

test('retag refuses a message of the AI, an unknown id, an unknown or closed topic, a topic the person chose; nothing is written', (t) => {
    const cwd = setup(t);
    go(cwd, ['tell', '--topic', '-', 'my own words']);
    const mine = lines(cwd, 'from-agent.jsonl').find((m) => m.kind === 'say');
    const size = readFileSync(file(cwd, 'from-agent.jsonl'), 'utf8');
    for (const args of [['retag', mine.id, '--topic', 'billing'], ['retag', 'nope-nope-nope', '--topic', 'billing'], ['retag', P1, '--topic', 'ghost'], ['retag', P1, '--topic', 'old'], ['retag', P2, '--topic', 'billing']]) {
        const r = go(cwd, args);
        assert.equal(r.code, 1, args.join(' '));
        assert.ok(r.err.length > 10);
    }
    assert.match(go(cwd, ['retag', mine.id, '--topic', 'billing']).err, /yours|person/i);
    assert.match(go(cwd, ['retag', P1, '--topic', 'old']).err, /closed/i);
    assert.match(go(cwd, ['retag', P1, '--topic', 'ghost']).err, /declared|no such topic/i);
    assert.equal(readFileSync(file(cwd, 'from-agent.jsonl'), 'utf8'), size);
});

test('retag --none (or -) puts it back in « All »; the last event wins', (t) => {
    const cwd = setup(t);
    go(cwd, ['retag', P1, '--topic', 'billing']);
    assert.equal(go(cwd, ['retag', P1, '--none']).code, 0);
    const ev = lines(cwd, 'from-agent.jsonl').at(-1);
    assert.equal(ev.kind, 'retag'); assert.equal(ev.topic, null);
    assert.equal(entry(cwd, P1).topic, undefined);
    go(cwd, ['retag', P1, '--topic', 'billing']);
    assert.equal(entry(cwd, P1).topic, 'billing');
    assert.equal(go(cwd, ['retag', P1, '--topic', '-']).code, 0);
    assert.equal(entry(cwd, P1).topic, undefined);
});

test('read --topic counts a retagged message in its topic; the open-topics line stays; the text is the same', (t) => {
    const cwd = setup(t);
    assert.doesNotMatch(go(cwd, ['read', '--all', '--topic', 'billing']).out, /invoice of March/);
    go(cwd, ['retag', P1, '--topic', 'billing']);
    const r = go(cwd, ['read', '--all', '--topic', 'billing']).out;
    assert.match(r, /They wrote: The invoice of March is wrong/);
    assert.match(r, /Open topics: billing \(Invoices and payments\)/);
    assert.doesNotMatch(r, /Unrelated words/);
    assert.match(go(cwd, ['read', '--all']).out, /The invoice of March is wrong/);
    go(cwd, ['retag', P1, '--none']);
    assert.doesNotMatch(go(cwd, ['read', '--all', '--topic', 'billing']).out, /invoice of March/);
    assert.doesNotMatch(go(cwd, ['topics']).out, /of your messages/, 'a retag is not one of its messages');
});

test('the MCP tool retag (message, topic), the guide line, the help', () => {
    const tool = TOOLS.find((x) => x.name === 'retag');
    assert.ok(tool);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['message', 'topic']);
    assert.ok(VERBS.retag);
    assert.match(GUIDE, /If a message of the person clearly concerns an open topic, file it with retag; if you hesitate, leave it in All\./);
    assert.match(HELP, /parley retag/);
});

test('the host hands the re-filed message again on a read since a cursor, so a screen updates it', (t) => {
    const cwd = setup(t);
    const parley = new Parley(join(cwd, '.parley'));
    const first = parley.read({ since: 'x', last: 50 });
    go(cwd, ['retag', P1, '--topic', 'billing']);
    const next = parley.read({ since: first.cursor, last: 50 });
    assert.equal(next.since, true);
    assert.equal(next.messages.find((m) => m.id === P1)?.topic, 'billing');
});
