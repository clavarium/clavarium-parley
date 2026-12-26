/* TAGS (lot 1, 26-12): several labels on a message, made on the fly; sorting is OPTIONAL (off by default) and read from tags.json.
   Off: nothing changes. On: where a message goes is compulsory (--tag NAME, again for each, or --tag -). `topic` reads as tags:[topic]. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install, Parley } from '../host/parley-host.mjs';
import { run, HELP, GUIDE } from '../bin/parley.mjs';
import { VERBS, TOOLS, bridge } from '../server/parley-mcp.mjs';

const home = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-tags-')); t.after(() => rmSync(dir, { recursive: true, force: true })); install(join(dir, '.parley')); return dir; };
const go = (cwd, args, stdin) => run(args, { cwd, env: {}, ...(stdin === undefined ? {} : { stdin: () => stdin }) });
const out = (cwd) => readFileSync(join(cwd, '.parley', 'from-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const person = (cwd, m) => appendFileSync(join(cwd, '.parley', 'to-agent.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...m })}\n`);
const raw = (cwd) => readFileSync(join(cwd, '.parley', 'from-agent.jsonl'), 'utf8');
const posted = (cwd) => out(cwd).filter((m) => ['say', 'ask', 'doing', 'show'].includes(m.kind));

test('--tag is repeatable on tell, ask, doing and show; the message carries tags (and topic: the first, for a screen that only knows topics)', (t) => {
    const cwd = home(t);
    writeFileSync(join(cwd, 'a.txt'), 'x');
    for (const args of [['tell', '--tag', 'box', '--tag', 'home', 'hello'], ['ask', '--tag', 'box', '--tag', 'home', 'Which?', 'A', 'B'], ['doing', '--tag', 'box', '--tag', 'home', 'running'], ['show', '--tag', 'box', '--tag', 'home', 'a.txt']]) {
        const r = go(cwd, args);
        assert.equal(r.code, 0, `${args[0]}: ${r.err}`);
    }
    assert.equal(go(cwd, ['ask', '--tag', 'box', '--tag', 'home', '--group', '-'], JSON.stringify({ questions: [{ id: 'q', question: 'Q1?', choices: ['a', 'b'] }, { id: 'r', question: 'Q2?' }] })).code, 0);
    assert.equal(go(cwd, ['tell', 'plain']).code, 0);
    const list = posted(cwd);
    assert.deepEqual(list.map((m) => m.tags), [['box', 'home'], ['box', 'home'], ['box', 'home'], ['box', 'home'], ['box', 'home'], undefined]);
    assert.deepEqual(list.map((m) => m.topic), ['box', 'box', 'box', 'box', 'box', undefined]);
});

test('--topic NAME is an alias of --tag NAME; both together make one list; a name twice counts once', (t) => {
    const cwd = home(t);
    assert.equal(go(cwd, ['tell', '--topic', 'alpha', 'one']).code, 0);
    assert.equal(go(cwd, ['tell', '--topic', 'alpha', '--tag', 'beta', '--tag', 'alpha', 'two']).code, 0);
    assert.deepEqual(posted(cwd).map((m) => m.tags), [['alpha'], ['alpha', 'beta']]);
});

test('a tag is made on the fly: no declaration; one to five per message; a bad name or a sixth is refused and nothing is sent', (t) => {
    const cwd = home(t);
    assert.equal(go(cwd, ['tell', '--tag', 'brand-new', 'x']).code, 0);
    assert.equal(existsSync(join(cwd, '.parley', 'topics.json')), false, 'nothing declared');
    const before = raw(cwd);
    for (const args of [['tell', '--tag', 'not ok/..', 'x'], ['tell', ...['a', 'b', 'c', 'd', 'e', 'f'].flatMap((n) => ['--tag', n]), 'x']]) {
        const r = go(cwd, args);
        assert.equal(r.code, 1, args.join(' '));
        assert.match(r.err, /tag/);
    }
    assert.equal(go(cwd, ['tell', ...['a', 'b', 'c', 'd', 'e'].flatMap((n) => ['--tag', n]), 'five']).code, 0);
    assert.equal(raw(cwd).startsWith(before), true);
    assert.equal(out(cwd).length, 2);
});

test('an old line with topic reads as tags:[topic]; a line with tags is read by each of them; the journals are never rewritten', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'p1', text: 'old shape', topic: 'alpha' });
    person(cwd, { id: 'p2', text: 'two tags', tags: ['alpha', 'beta'] });
    person(cwd, { id: 'p3', text: 'no tag' });
    const journal = readFileSync(join(cwd, '.parley', 'to-agent.jsonl'), 'utf8');
    const read = (...a) => go(cwd, ['read', '--all', ...a]).out;
    for (const flag of ['--tag', '--topic']) {
        const alpha = read(flag, 'alpha');
        assert.match(alpha, /old shape/, flag); assert.match(alpha, /two tags/, flag); assert.doesNotMatch(alpha, /no tag/, flag);
        const beta = read(flag, 'beta');
        assert.match(beta, /two tags/); assert.doesNotMatch(beta, /old shape|no tag/);
    }
    assert.equal(readFileSync(join(cwd, '.parley', 'to-agent.jsonl'), 'utf8'), journal);
    go(cwd, ['tell', '--tag', 'alpha', '--tag', 'beta', 'both news']);
    go(cwd, ['tell', '--topic', 'gamma', 'gamma news']);
    assert.match(read('--tag', 'beta'), /both news/);
    assert.doesNotMatch(read('--tag', 'beta'), /gamma news/);
    assert.match(read('--tag', 'gamma'), /gamma news/);
});

test('read --tag: one at a time; its own place; the plain read still gets everything', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'p1', text: 'for alpha', tags: ['alpha'] });
    person(cwd, { id: 'p2', text: 'for beta', tags: ['beta'] });
    assert.equal(go(cwd, ['read', '--tag', 'alpha', '--tag', 'beta']).code, 64);
    assert.equal(go(cwd, ['read', '--tag', 'alpha', '--topic', 'beta']).code, 64);
    assert.match(go(cwd, ['read', '--tag', 'alpha']).out, /for alpha/);
    assert.match(go(cwd, ['read', '--tag', 'alpha']).out, /^No new message/);
    const rest = go(cwd, ['read']).out;
    assert.match(rest, /for alpha/); assert.match(rest, /for beta/);
});

test('a card asked under tags: their answer is read with each of its tags', (t) => {
    const cwd = home(t);
    go(cwd, ['ask', '--tag', 'box', '--tag', 'home', 'Which colour?', 'red', 'blue']);
    const card = out(cwd).find((m) => m.kind === 'ask');
    person(cwd, { id: 'p1', answers: card.id, question: 'Which colour?', text: 'red', choices: ['red'] });
    for (const tag of ['box', 'home']) assert.match(go(cwd, ['read', '--all', '--tag', tag]).out, /Which colour\?/, tag);
    assert.doesNotMatch(go(cwd, ['read', '--all', '--tag', 'other']).out, /Which colour/);
});

test('retag: --tag adds (several), --remove takes one off, --none empties, --topic sets exactly that one; no declaration needed; the event is append-only', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'person-aaaa-1', text: 'The invoice of March is wrong' });
    person(cwd, { id: 'person-bbbb-2', text: 'chose its own', tags: ['mine'] });
    const before = readFileSync(join(cwd, '.parley', 'to-agent.jsonl'), 'utf8');
    const last = () => out(cwd).filter((m) => m.kind === 'retag').at(-1);
    const entry = () => new Parley(join(cwd, '.parley')).read({ all: true }).messages.find((m) => m.id === 'person-aaaa-1');
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', '--tag', 'billing', '--tag', 'march']).code, 0);
    assert.deepEqual(last().tags, ['billing', 'march']); assert.equal(last().topic, 'billing'); assert.equal(last().by, 'ai');
    assert.deepEqual(entry().tags, ['billing', 'march']); assert.equal(entry().topic, 'billing');
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', '--tag', 'tax']).code, 0);
    assert.deepEqual(last().tags, ['billing', 'march', 'tax']);
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', '--remove', 'march']).code, 0);
    assert.deepEqual(last().tags, ['billing', 'tax']);
    assert.match(go(cwd, ['retag', 'person-aaaa-1', '--remove', 'march']).out, /already/i);
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', '--topic', 'solo']).code, 0);
    assert.deepEqual(last().tags, ['solo']);
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', '--none']).code, 0);
    assert.deepEqual(last().tags, []); assert.equal(last().topic, null);
    assert.equal(entry().tags, undefined); assert.equal(entry().topic, undefined);
    assert.equal(go(cwd, ['retag', 'person-bbbb-2', '--tag', 'x']).code, 1, 'they tagged it themselves: leave it');
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', ...['a', 'b', 'c', 'd', 'e', 'f'].flatMap((n) => ['--tag', n])]).code, 1);
    assert.equal(readFileSync(join(cwd, '.parley', 'to-agent.jsonl'), 'utf8'), before);
    assert.equal(go(cwd, ['retag', 'person-aaaa-1']).code, 64, 'nothing to do: say what');
});

test('an old retag event (topic) reads as tags:[topic]; read --tag counts a retagged message', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'person-aaaa-1', text: 'filed long ago' });
    appendFileSync(join(cwd, '.parley', 'from-agent.jsonl'), `${JSON.stringify({ id: 'ev1', at: new Date().toISOString(), kind: 'retag', text: '', retag: 'person-aaaa-1', topic: 'billing', by: 'ai' })}\n`);
    assert.match(go(cwd, ['read', '--all', '--tag', 'billing']).out, /filed long ago/);
    assert.equal(go(cwd, ['retag', 'person-aaaa-1', '--tag', 'tax']).code, 0);
    assert.deepEqual(out(cwd).filter((m) => m.kind === 'retag').at(-1).tags, ['billing', 'tax']);
    const m = new Parley(join(cwd, '.parley')).read({ all: true }).messages.find((x) => x.id === 'person-aaaa-1');
    assert.deepEqual(m.tags, ['billing', 'tax']);
});

test('the host carries tags on the thread entry of the AI and of the person', (t) => {
    const cwd = home(t);
    go(cwd, ['tell', '--tag', 'a', '--tag', 'b', 'x']);
    go(cwd, ['tell', 'y']);
    person(cwd, { id: 'p1', text: 'theirs', tags: ['c', 'd'] });
    const msgs = new Parley(join(cwd, '.parley')).read().messages;
    assert.deepEqual(msgs.filter((m) => m.from === 'agent').map((m) => m.tags), [['a', 'b'], undefined]);
    assert.deepEqual(msgs.find((m) => m.id === 'p1').tags, ['c', 'd']);
});

/* ---- sorting is optional ---- */
const STATE = (cwd) => join(cwd, '.parley', 'tags.json');

test('OFF by default: nothing changes -- no obligation, no "not tagged" line, no instruction line, even with tags in use and old open topics', (t) => {
    const cwd = home(t);
    writeFileSync(join(cwd, 'a.txt'), 'x');
    go(cwd, ['topic', 'billing', '--mission', 'invoices']);
    for (const args of [['tell', 'hello'], ['ask', 'Which?', 'A', 'B'], ['doing', 'running'], ['show', join(cwd, 'a.txt')]]) assert.equal(go(cwd, args).code, 0, args[0]);
    person(cwd, { id: 'aaaaaaaa11111111', text: 'left alone' });
    person(cwd, { id: 'bbbbbbbb22222222', text: 'tagged', tags: ['billing', 'x'] });
    person(cwd, { id: 'cccccccc33333333', text: 'old shape', topic: 'billing' });
    const r = go(cwd, ['read']).out;
    assert.doesNotMatch(r, /not tagged|not filed|answer with this topic only|read the tags|Tags in use/);
    assert.equal(existsSync(STATE(cwd)), false, 'reading writes no setting');
    assert.match(go(cwd, ['tags']).out, /off/i);
});

test('parley tags on | off writes tags.json ({"on": true|false}), read back by a fresh bridge; parley tags alone says the state and the tags in use', (t) => {
    const cwd = home(t);
    assert.equal(go(cwd, ['tags', 'on']).code, 0);
    assert.equal(JSON.parse(readFileSync(STATE(cwd), 'utf8')).on, true);
    assert.match(go(cwd, ['tags']).out, /on/i);
    go(cwd, ['tell', '--tag', 'box', '--tag', 'home', 'a']);
    go(cwd, ['tell', '--tag', 'box', 'b']);
    person(cwd, { id: 'p1', text: 'theirs', tags: ['voice'] });
    const said = go(cwd, ['tags']).out;
    assert.match(said, /box \(2/); assert.match(said, /home \(1/); assert.match(said, /voice \(1/);
    assert.equal(go(cwd, ['tags', 'off']).code, 0);
    assert.equal(JSON.parse(readFileSync(STATE(cwd), 'utf8')).on, false);
    assert.equal(go(cwd, ['tags', 'maybe']).code, 64);
    assert.equal(go(cwd, ['tags', 'on', 'off']).code, 64);
    /* The server writes the same file: read back as is. */
    writeFileSync(STATE(cwd), '{"on":true}');
    assert.equal(go(cwd, ['tell', 'nope']).code, 1);
    writeFileSync(STATE(cwd), 'garbage');
    assert.equal(go(cwd, ['tell', 'fine']).code, 0, 'a broken file is off');
});

test('ON: tell, ask, show and doing must say where they go (--tag NAME, again for each, or --tag -); nothing is sent otherwise', (t) => {
    const cwd = home(t);
    writeFileSync(join(cwd, 'a.txt'), 'x');
    go(cwd, ['tell', '--tag', 'box', '--tag', 'home', 'seed']);
    go(cwd, ['tags', 'on']);
    const before = raw(cwd);
    for (const args of [['tell', 'hello'], ['ask', 'Which?', 'A', 'B'], ['doing', 'running'], ['show', join(cwd, 'a.txt')]]) {
        const r = go(cwd, args);
        assert.equal(r.code, 1, `${args[0]} should be refused`);
        assert.match(r.err, /box, home/, args[0]);
        assert.match(r.err, /--tag NAME/, args[0]); assert.match(r.err, /--tag -/, args[0]);
    }
    assert.equal(raw(cwd), before, 'nothing was posted');
    for (const [verb, ...rest] of [['tell', 'hello'], ['ask', 'Which?', 'A', 'B'], ['doing', 'running'], ['show', join(cwd, 'a.txt')]]) {
        assert.equal(go(cwd, [verb, '--tag', 'box', '--tag', 'new', ...rest]).code, 0, `${verb} --tag`);
        assert.equal(go(cwd, [verb, '--topic', 'box', ...rest]).code, 0, `${verb} --topic`);
        assert.equal(go(cwd, [verb, '--tag', '-', ...rest]).code, 0, `${verb} --tag -`);
    }
    const list = posted(cwd).slice(1);
    assert.deepEqual(list.map((m) => m.tags), [['box', 'new'], ['box'], undefined, ['box', 'new'], ['box'], undefined, ['box', 'new'], ['box'], undefined, ['box', 'new'], ['box'], undefined]);
    assert.equal(go(cwd, ['tell', '--tag', '-', '--tag', 'x', 'mixed']).code, 1, '"-" means no tag: not with a name');
    /* status and read need none; a room message is exempt; with no tag yet, still asked */
    assert.equal(go(cwd, ['status', 'working']).code, 0);
    assert.equal(go(cwd, ['read']).code, 0);
    assert.doesNotMatch(go(cwd, ['tell', '--room', 'nope', 'x']).err, /--tag NAME/);
    go(cwd, ['tags', 'off']);
    assert.equal(go(cwd, ['tell', 'free again']).code, 0);
});

test('ON, no tag in use yet: the obligation still holds (say --tag NAME or --tag -)', (t) => {
    const cwd = home(t);
    go(cwd, ['tags', 'on']);
    const r = go(cwd, ['tell', 'hello']);
    assert.equal(r.code, 1);
    assert.match(r.err, /--tag NAME/);
    assert.equal(out(cwd).length, 0);
});

test('ON: read says a message of theirs without tag is not tagged (retag or leave it), once tagged it is not mentioned; a tagged one carries the instruction to read its tags', (t) => {
    const cwd = home(t);
    go(cwd, ['tell', '--tag', 'billing', '--tag', 'travel', 'seed']);
    go(cwd, ['tags', 'on']);
    person(cwd, { id: 'aaaaaaaa11111111', text: 'second' });
    person(cwd, { id: 'bbbbbbbb22222222', text: 'third', tags: ['travel', 'billing'] });
    person(cwd, { id: 'cccccccc33333333', text: 'fourth', topic: 'travel' });
    person(cwd, { id: 'dddddddd44444444', text: 'fifth' });
    assert.equal(go(cwd, ['retag', 'dddddddd', '--tag', 'billing']).code, 0);
    const r = go(cwd, ['read']).out;
    assert.match(r, /second[\s\S]*not tagged: tags in use: billing, travel; tag it with parley retag aaaaaaaa --tag NAME, or leave it/);
    assert.equal((r.match(/not tagged/g) || []).length, 1, 'only the untagged one');
    assert.match(r, /third\n {2}\(tags travel, billing: read the tags of the message you answer with parley read --tag NAME; bring nothing from another tag without saying so\)/);
    assert.match(r, /fourth\n {2}\(tags travel: /);
    assert.match(r, /fifth\n {2}\(tags billing: /);
    assert.equal((r.match(/read the tags of the message you answer/g) || []).length, 3);
    assert.doesNotMatch(r, /answer with this topic only/);
    go(cwd, ['tags', 'off']);
    person(cwd, { id: 'eeeeeeee55555555', text: 'sixth' });
    assert.doesNotMatch(go(cwd, ['read']).out, /not tagged|read the tags/);
});

test('ON: a card they answer keeps the tags it was asked in (instruction line, no "not tagged")', (t) => {
    const cwd = home(t);
    go(cwd, ['tags', 'on']);
    go(cwd, ['ask', '--tag', 'box', '--tag', 'home', 'Which colour?', 'red', 'blue']);
    const card = out(cwd).find((m) => m.kind === 'ask');
    person(cwd, { id: 'p1xxxxxxxx', answers: card.id, question: 'Which colour?', text: 'red', choices: ['red'] });
    const r = go(cwd, ['read']).out;
    assert.match(r, /\(tags box, home: read the tags/);
    assert.doesNotMatch(r, /not tagged/);
});

test('the guide and the help: tags, optional, off by default; --tag in tell, ask, show, doing, read, retag; the MCP tools take tags', () => {
    assert.match(GUIDE, /parley tags on/);
    assert.match(GUIDE, /optional|off by default/i);
    assert.match(GUIDE, /--tag NAME/);
    assert.match(GUIDE, /read the tags of the message you answer/);
    assert.match(GUIDE, /propose it with a parley ask card/i);
    assert.doesNotMatch(GUIDE, /While a topic is open, every tell/);
    assert.match(HELP, /parley tags/);
    assert.equal(VERBS.tags.tool, false);
    for (const v of ['tell', 'ask', 'show', 'doing', 'read', 'retag']) assert.equal(VERBS[v].options['--tag'], 'list', v);
    assert.equal(VERBS.retag.options['--remove'], 'list');
    for (const name of ['tell', 'ask', 'show', 'doing', 'read', 'retag']) assert.ok(TOOLS.find((x) => x.name === name).inputSchema.properties.tags, `${name}: tags`);
    assert.ok(TOOLS.find((x) => x.name === 'retag').inputSchema.properties.remove);
});

test('the MCP verbs take tags (an array) as the command does, and the obligation applies when on', (t) => {
    const cwd = home(t);
    const verbs = bridge(join(cwd, '.parley'));
    verbs.tell('one', { tags: ['a', 'b'] });
    verbs.tell('two', { topic: 'a' });
    assert.deepEqual(posted(cwd).map((m) => m.tags), [['a', 'b'], ['a']]);
    go(cwd, ['tags', 'on']);
    assert.throws(() => verbs.tell('three', {}), /--tag NAME|tags/);
    verbs.tell('four', { tags: ['-'] });
    assert.equal(posted(cwd).length, 3);
});
