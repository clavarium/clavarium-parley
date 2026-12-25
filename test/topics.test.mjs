/* TOPICS (sub-conversations, simple version): a short label on the messages, read back by topic, a mission in one sentence. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install, Parley } from '../host/parley-host.mjs';
import { run, HELP, GUIDE } from '../bin/parley.mjs';
import { VERBS } from '../server/parley-mcp.mjs';

const home = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-topics-')); t.after(() => rmSync(dir, { recursive: true, force: true })); install(join(dir, '.parley')); return dir; };
const go = (cwd, args, stdin) => run(args, { cwd, env: {}, ...(stdin === undefined ? {} : { stdin: () => stdin }) });
const out = (cwd) => readFileSync(join(cwd, '.parley', 'from-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const person = (cwd, m) => appendFileSync(join(cwd, '.parley', 'to-agent.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...m })}\n`);

test('--topic puts the label on tell, ask, doing and show; without it nothing is added', (t) => {
    const cwd = home(t);
    writeFileSync(join(cwd, 'a.txt'), 'x');
    for (const args of [['tell', '--topic', 'test-version', 'hello'], ['ask', '--topic', 'test-version', 'Which?', 'A', 'B'], ['doing', '--topic', 'test-version', 'running'], ['show', '--topic', 'test-version', 'a.txt']]) {
        const r = go(cwd, args);
        assert.equal(r.code, 0, `${args[0]}: ${r.err}`);
    }
    assert.equal(go(cwd, ['ask', '--topic=test-version', '--group', '-'], JSON.stringify({ questions: [{ id: 'q', question: 'Q1?', choices: ['a', 'b'] }, { id: 'r', question: 'Q2?' }] })).code, 0);
    assert.equal(go(cwd, ['tell', 'plain']).code, 0);
    const posted = out(cwd).filter((m) => ['say', 'ask', 'doing', 'show'].includes(m.kind));
    assert.deepEqual(posted.map((m) => m.topic), ['test-version', 'test-version', 'test-version', 'test-version', 'test-version', undefined]);
});

test('a topic name must be short and plain: a bad one is refused and nothing is sent', (t) => {
    const cwd = home(t);
    const r = go(cwd, ['tell', '--topic', 'not ok/..', 'x']);
    assert.equal(r.code, 1);
    assert.match(r.err, /topic/);
    assert.equal(readFileSync(join(cwd, '.parley', 'from-agent.jsonl'), 'utf8').trim(), '');
});

test('the host carries the label on the thread entry, ready for a screen to show it', (t) => {
    const cwd = home(t);
    go(cwd, ['tell', '--topic', 'billing', 'a']);
    go(cwd, ['tell', 'b']);
    const msgs = new Parley(join(cwd, '.parley')).read().messages.filter((m) => m.from === 'agent');
    assert.deepEqual(msgs.map((m) => m.topic), ['billing', undefined]);
});

test('read --topic: only that topic, theirs too when they answer one of its cards; read alone is unchanged', (t) => {
    const cwd = home(t);
    go(cwd, ['tell', '--topic', 'alpha', 'alpha news']);
    go(cwd, ['tell', '--topic', 'beta', 'beta news']);
    go(cwd, ['tell', 'no topic news']);
    go(cwd, ['ask', '--topic', 'beta', 'Beta question?', 'yes', 'no']);
    const betaAsk = out(cwd).find((m) => m.kind === 'ask');
    person(cwd, { id: 'p1', text: 'about alpha', topic: 'alpha' });
    person(cwd, { id: 'p2', text: 'untagged words' });
    person(cwd, { id: 'p3', answers: betaAsk.id, question: 'Beta question?', text: 'yes', choices: ['yes'] });
    const all = go(cwd, ['read', '--all']).out;
    for (const w of ['alpha news', 'beta news', 'no topic news', 'about alpha', 'untagged words', 'Beta question?']) assert.match(all, new RegExp(w), w);
    const beta = go(cwd, ['read', '--all', '--topic', 'beta']).out;
    assert.match(beta, /beta news/);
    assert.match(beta, /Beta question\?/);
    assert.doesNotMatch(beta, /alpha news|no topic news|about alpha|untagged words/);
    const alpha = go(cwd, ['read', '--last', '10', '--topic=alpha']).out;
    assert.match(alpha, /alpha news/);
    assert.match(alpha, /about alpha/);
    assert.doesNotMatch(alpha, /beta news|untagged/);
});

test('read --topic has its own place: it never marks the others unread, and the plain read still gets everything', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'p1', text: 'for alpha', topic: 'alpha' });
    person(cwd, { id: 'p2', text: 'for beta', topic: 'beta' });
    const a = go(cwd, ['read', '--topic', 'alpha']).out;
    assert.match(a, /for alpha/);
    assert.doesNotMatch(a, /for beta/);
    assert.match(go(cwd, ['read', '--topic', 'alpha']).out, /^No new message/);
    const rest = go(cwd, ['read']).out;
    assert.match(rest, /for alpha/);
    assert.match(rest, /for beta/);
    person(cwd, { id: 'p3', text: 'again beta', topic: 'beta' });
    const b = go(cwd, ['read', '--topic', 'beta']).out;
    assert.match(b, /for beta/);
    assert.match(b, /again beta/);
    assert.doesNotMatch(b, /for alpha/);
});

test('parley topic NAME --mission "..." keeps one sentence in topics.json; parley topics lists them with what was used', (t) => {
    const cwd = home(t);
    const r = go(cwd, ['topic', 'test-version', '--mission', 'Check that 0.17.130 installs on the VM']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, '.parley', 'topics.json'), 'utf8')), [{ name: 'test-version', mission: 'Check that 0.17.130 installs on the VM' }]);
    go(cwd, ['tell', '--topic', 'other', 'x']);
    const list = go(cwd, ['topics']).out;
    assert.match(list, /test-version: Check that 0\.17\.130 installs on the VM/);
    assert.match(list, /other/);
    assert.match(go(cwd, ['topic', 'test-version']).out, /Check that 0\.17\.130/);
    go(cwd, ['topic', 'test-version', '--mission', 'New mission']);
    assert.equal(JSON.parse(readFileSync(join(cwd, '.parley', 'topics.json'), 'utf8')).length, 1);
    assert.match(go(cwd, ['topic', 'test-version']).out, /New mission/);
    assert.equal(go(cwd, ['topic', 'x y', '--mission', 'm']).code, 1);
    assert.equal(go(cwd, ['topic', 'ok', '--mission', 'a'.repeat(400)]).code, 1);
});

test('the help and the guide tell the AI how to use topics, in three lines; topic and topics are command-only', () => {
    assert.match(GUIDE, /--topic/);
    assert.match(GUIDE, /one topic = one label/i);
    assert.match(GUIDE, /only a convention/i);
    assert.match(HELP, /parley topics/);
    assert.equal(VERBS.topic.tool, false);
    assert.equal(VERBS.topics.tool, false);
    assert.ok(VERBS.read.options['--topic'] && VERBS.tell.options['--topic'] && VERBS.ask.options['--topic'] && VERBS.doing.options['--topic'] && VERBS.show.options['--topic']);
});
