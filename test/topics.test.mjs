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
    assert.match(r.err, /tag/);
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
    assert.match(GUIDE, /--topic NAME is the same/);
    assert.match(GUIDE, /--tag NAME/);
    assert.match(GUIDE, /only a convention/i);
    assert.match(HELP, /parley topics/);
    assert.equal(VERBS.topic.tool, false);
    assert.equal(VERBS.topics.tool, false);
    assert.ok(VERBS.read.options['--topic'] && VERBS.tell.options['--topic'] && VERBS.ask.options['--topic'] && VERBS.doing.options['--topic'] && VERBS.show.options['--topic']);
});

const LINE = /^Open topics: .* -- read one with read --topic NAME$/m;

test('the reminder line: read (with or without --topic, even with nothing new) ends with the open topics and their missions; none declared, no line', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'p1', text: 'hello' });
    const before = go(cwd, ['read']).out;
    assert.doesNotMatch(before, /Open topics/);
    assert.doesNotMatch(go(cwd, ['read']).out, /Open topics/);
    go(cwd, ['tell', '--topic', 'used-only', 'x']);
    assert.doesNotMatch(go(cwd, ['read', '--all']).out, /Open topics/, 'a label alone is not a declared topic');
    go(cwd, ['topic', 'test-version', '--mission', 'Check the new version on the VM']);
    go(cwd, ['topic', 'blog', '--mission', 'Draft the post']);
    for (const args of [['read'], ['read', '--all'], ['read', '--topic', 'blog'], ['read', '--last', '5']]) {
        const r = go(cwd, args).out;
        assert.match(r, LINE, args.join(' '));
        assert.equal(r.trimEnd().split('\n').at(-1), 'Open topics: test-version (Check the new version on the VM), blog (Draft the post) -- read one with read --topic NAME', args.join(' '));
    }
});

test('the reminder line is one line of 200 characters at most, cut cleanly after five topics, and a closed topic is not in it', (t) => {
    const cwd = home(t);
    for (let i = 1; i <= 8; i += 1) go(cwd, ['topic', `t${i}`, '--mission', `A mission number ${i} that is rather long, long, long, long`]);
    const last = go(cwd, ['read', '--all']).out.trimEnd().split('\n').at(-1);
    assert.ok(last.length <= 200, `${last.length}`);
    assert.match(last, /\+\d+ -- read one with read --topic NAME$/);
    assert.match(last, /… \+\d+/);
    assert.doesNotMatch(last, /t6 /);
    assert.equal(go(cwd, ['topic', 't1', '--close']).code, 0);
    assert.doesNotMatch(go(cwd, ['read', '--all']).out, /\bt1 \(/);
    assert.match(go(cwd, ['topics']).out, /t1: .*\(closed\)/);
    assert.match(go(cwd, ['topic', 't1']).out, /closed/);
    assert.equal(go(cwd, ['topic', 't1', '--open']).code, 0);
    assert.match(go(cwd, ['read', '--all']).out, /\bt1 \(/);
    assert.equal(go(cwd, ['topic', 't1', '--open', '--close']).code, 1);
});

test('parley guide lists the open topics with their missions, only when there are some', (t) => {
    const cwd = home(t);
    assert.equal(go(cwd, ['guide']).out, `${GUIDE}\n`);
    go(cwd, ['topic', 'blog', '--mission', 'Draft the post']);
    go(cwd, ['topic', 'old', '--mission', 'Done long ago']);
    go(cwd, ['topic', 'old', '--close']);
    const g = go(cwd, ['guide']).out;
    assert.ok(g.startsWith(GUIDE));
    assert.match(g, /Open topics here:\n {2}blog: Draft the post\n$/);
    assert.doesNotMatch(g, /Done long ago/);
});

test('the MCP read gives the same reminder line', (t) => {
    const cwd = home(t);
    go(cwd, ['topic', 'blog', '--mission', 'Draft the post']);
    return import('../server/parley-mcp.mjs').then(({ bridge }) => {
        assert.match(bridge(join(cwd, '.parley')).read({}), LINE);
    });
});

test('the person writes in a topic: the line carries it, the thread shows it, the agent reads it with that topic only', (t) => {
    const cwd = home(t);
    const p = new Parley(join(cwd, '.parley'));
    p.say('in the topic', undefined, [], { topic: 'billing' });
    p.say('free, no topic');
    const lines = readFileSync(join(cwd, '.parley', 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.topic), ['billing', undefined]);
    assert.deepEqual(p.read().messages.filter((m) => m.from === 'person').map((m) => m.topic), ['billing', undefined]);
    assert.throws(() => p.say('x', undefined, [], { topic: 'not ok/..' }), RangeError);
    const r = go(cwd, ['read', '--all', '--topic', 'billing']);
    assert.match(r.out, /in the topic/);
    assert.doesNotMatch(r.out, /free, no topic/);
});

test('the screen tags a message with its topic, only when the application asks (topicTags): the « All » view of a conversation', async (t) => {
    const { fakePage } = await import('./fake-dom.mjs');
    const { mount } = await import('../ui/parley-ui.js');
    const { texts } = await import('../host/parley-host.mjs');
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const at = (s) => new Date(Date.UTC(2026, 11, 24, 10, 0, s)).toISOString();
    const messages = [
        { from: 'person', id: 'p1', at: at(0), kind: 'say', text: 'Run it again', choices: [], topic: 'release' },
        { from: 'agent', id: 'a1', at: at(1), kind: 'say', text: 'Started', choices: [], topic: 'release' },
        { from: 'agent', id: 'a2', at: at(2), kind: 'say', text: 'Free word', choices: [] },
    ];
    const settle = () => new Promise((r) => setTimeout(r, 5));
    const tags = async (extra) => {
        const handle = mount(root, { load: async () => ({ messages }), send: async () => {}, words: texts('en'), every: 0, touch: false, ...extra });
        await settle(); await settle();
        const found = root.querySelectorAll('.parley-topic-tag').map((x) => x.textContent);
        handle.destroy();
        return found;
    };
    t.after(() => leave());
    assert.deepEqual(await tags({}), [], 'not asked: nothing added');
    assert.deepEqual(await tags({ topicTags: true }), ['release', 'release'], 'asked: both sides, never on a free message');
});

test('parley guide: the AI closes a topic alone only when clearly finished, otherwise proposes it with a card, and says so', (t) => {
    const g = go(home(t), ['guide']).out;
    assert.match(g, /close it yourself only when it is clearly and obviously finished; otherwise propose it with a parley ask card/i);
    assert.match(g, /parley topic NAME --close/);
    assert.match(g, /tell the person in one line/i);
});

test('closing a topic dates it (closedAt, ISO); opening it again clears the date; a closed topic without a date stays readable', (t) => {
    const cwd = home(t);
    const file = join(cwd, '.parley', 'topics.json');
    const list = () => JSON.parse(readFileSync(file, 'utf8'));
    go(cwd, ['topic', 'blog', '--mission', 'Draft the post']);
    assert.equal(list()[0].closedAt, undefined);
    const before = Date.now();
    assert.equal(go(cwd, ['topic', 'blog', '--close']).code, 0);
    const at = list()[0].closedAt;
    assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
    assert.ok(Date.parse(at) >= before - 1000 && Date.parse(at) <= Date.now() + 1000);
    /* A mission changed on a closed topic keeps the date; closing it twice does not move it. */
    go(cwd, ['topic', 'blog', '--mission', 'Post drafted']);
    go(cwd, ['topic', 'blog', '--close']);
    assert.equal(list()[0].closedAt, at);
    assert.equal(go(cwd, ['topic', 'blog', '--open']).code, 0);
    assert.deepEqual(list()[0], { name: 'blog', mission: 'Post drafted' });
    /* Closed before the date existed: still closed, still read, nothing invented. */
    writeFileSync(file, JSON.stringify([{ name: 'old', mission: 'Done', closed: true }]));
    assert.match(go(cwd, ['topics']).out, /old: Done \(closed\)/);
    go(cwd, ['topic', 'old', '--mission', 'Done long ago']);
    assert.deepEqual(list()[0], { name: 'old', mission: 'Done long ago', closed: true });
});

/* An open topic makes the choice compulsory (27-12): where the message goes, or no topic, said out loud. */
const stdout = (cwd) => readFileSync(join(cwd, '.parley', 'from-agent.jsonl'), 'utf8').trim();
const MESSAGES = (cwd) => [['tell', 'hello'], ['ask', 'Which?', 'A', 'B'], ['doing', 'running'], ['show', join(cwd, 'a.txt')]];

test('with sorting on, tell, ask, show and doing without a tag are refused and nothing is sent (the open topics are tags in use)', (t) => {
    const cwd = home(t);
    writeFileSync(join(cwd, 'a.txt'), 'x');
    go(cwd, ['topic', 'billing', '--mission', 'invoices']);
    go(cwd, ['topic', 'travel', '--mission', 'the trip']);
    go(cwd, ['tags', 'on']);
    const before = stdout(cwd);
    for (const [verb, ...rest] of MESSAGES(cwd)) {
        const r = go(cwd, [verb, ...rest]);
        assert.equal(r.code, 1, `${verb} should be refused`);
        assert.match(r.err, /billing, travel/, verb);
        assert.match(r.err, /--tag NAME/, verb);
        assert.match(r.err, /--tag -/, verb);
    }
    assert.equal(stdout(cwd), before, 'nothing was posted');
});

test('with sorting on, --topic NAME passes, and so does --topic - (no topic, said out loud)', (t) => {
    const cwd = home(t);
    writeFileSync(join(cwd, 'a.txt'), 'x');
    go(cwd, ['topic', 'billing', '--mission', 'invoices']);
    go(cwd, ['tags', 'on']);
    for (const [verb, ...rest] of MESSAGES(cwd)) {
        assert.equal(go(cwd, [verb, '--topic', 'billing', ...rest]).code, 0, `${verb} --topic billing`);
        assert.equal(go(cwd, [verb, '--topic', '-', ...rest]).code, 0, `${verb} --topic -`);
    }
    const posted = out(cwd).filter((m) => ['say', 'ask', 'doing', 'show'].includes(m.kind));
    assert.deepEqual(posted.map((m) => m.topic), ['billing', undefined, 'billing', undefined, 'billing', undefined, 'billing', undefined]);
});

test('status and read need no topic even when sorting is on', (t) => {
    const cwd = home(t);
    go(cwd, ['topic', 'billing', '--mission', 'invoices']);
    go(cwd, ['tags', 'on']);
    const r = go(cwd, ['status', 'working']);
    assert.equal(r.code, 0, r.err);
    assert.equal(go(cwd, ['read']).code, 0);
    assert.equal(go(cwd, ['read', '--topic', 'billing']).code, 0);
});

test('with sorting off nothing changes: no topic declared, all closed, or still open (off is the default)', (t) => {
    const cwd = home(t);
    assert.equal(go(cwd, ['tell', 'one']).code, 0);
    go(cwd, ['topic', 'old', '--mission', 'done']);
    go(cwd, ['topic', 'old', '--close']);
    go(cwd, ['topic', 'open-one', '--mission', 'still open']);
    for (const [verb, ...rest] of [['tell', 'two'], ['doing', 'x'], ['ask', 'Q?', 'A', 'B']]) assert.equal(go(cwd, [verb, ...rest]).code, 0, verb);
});

test('a room message needs no topic (topics are of the own thread)', (t) => {
    const cwd = home(t);
    go(cwd, ['topic', 'billing', '--mission', 'invoices']);
    go(cwd, ['tags', 'on']);
    const r = go(cwd, ['tell', '--room', 'nope', 'x']);
    assert.doesNotMatch(r.err, /Open topics|topics are open/);
});

test('with sorting on, read says a message left in All is not tagged (topics declared are tags in use); off: no mention', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'aaaaaaaa11111111', text: 'first' });
    assert.doesNotMatch(go(cwd, ['read']).out, /not tagged|not filed/, 'off: no mention');
    go(cwd, ['topic', 'billing', '--mission', 'invoices']);
    go(cwd, ['topic', 'travel', '--mission', 'the trip']);
    person(cwd, { id: 'bbbbbbbb22222222', text: 'second' });
    person(cwd, { id: 'cccccccc33333333', text: 'third', topic: 'travel' });
    assert.doesNotMatch(go(cwd, ['read']).out, /not tagged|not filed/, 'open topics but sorting off: no mention');
    go(cwd, ['tags', 'on']);
    person(cwd, { id: 'dddddddd44444444', text: 'fourth' });
    const r = go(cwd, ['read']).out;
    assert.match(r, /fourth[\s\S]*not tagged: tags in use: travel, billing; tag it with parley retag dddddddd --tag NAME, or leave it/);
    assert.equal((r.match(/not tagged/g) || []).length, 1, 'only the message with no tag');
});

test('a message already tagged by a retag is not mentioned (sorting on)', (t) => {
    const cwd = home(t);
    go(cwd, ['tags', 'on']);
    person(cwd, { id: 'eeeeeeee55555555', text: 'fifth' });
    assert.equal(go(cwd, ['retag', 'eeeeeeee', '--topic', 'billing']).code, 0);
    assert.doesNotMatch(go(cwd, ['read']).out, /not tagged/);
});

test('sorting on: read says, under a message with tags, to read the tags of the message answered; nothing when off or without tags', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'ffffffff66666666', text: 'plain' });
    assert.doesNotMatch(go(cwd, ['read']).out, /read the tags/, 'no tag: no line');
    go(cwd, ['tags', 'on']);
    person(cwd, { id: 'gggggggg77777777', text: 'filed at once', topic: 'travel' });
    person(cwd, { id: 'hhhhhhhh88888888', text: 'left in all' });
    person(cwd, { id: 'iiiiiiii99999999', text: 'filed later' });
    assert.equal(go(cwd, ['retag', 'iiiiiiii', '--topic', 'billing']).code, 0);
    const r = go(cwd, ['read']);
    assert.match(r.out, /filed at once\n  \(tags travel: read the tags of the message you answer with parley read --tag NAME; bring nothing from another tag without saying so\)/);
    assert.match(r.out, /filed later\n  \(tags billing: /);
    assert.equal((r.out.match(/read the tags of the message you answer/g) || []).length, 2, 'none under the message left in All');
});
