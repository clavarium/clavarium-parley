import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Parley } from '../host/parley-host.mjs';
import { run, HELP, GUIDE, helpOf, words } from '../bin/parley.mjs';
import { serve, TOOLS, VERBS, DIGEST, WRITING, RICH, CHARTS, GALLERY, SHORTER, ASKING } from '../server/parley-mcp.mjs';

/* THE COMMAND-LINE CONVENTION, the same as docket's, binder's and tether's: an unknown option refused with a
   did-you-mean and the verb's usage; --help never acts; one text per verb for the help and the MCP tool;
   lists as commas or the option again; --name=value and --; the old forms all kept. */

const folder = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-conv-')); t.after(() => rmSync(dir, { recursive: true, force: true })); mkdirSync(join(dir, '.parley')); return dir; };
const posted = (dir) => (existsSync(join(dir, '.parley', 'from-agent.jsonl')) ? readFileSync(join(dir, '.parley', 'from-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const flat = (s) => s.replace(/\s+/g, ' ');

test('an option it does not know is refused, with a did-you-mean and the verb\'s usage, exit 64; nothing posted', (t) => {
    const dir = folder(t);
    const cmd = (...args) => run(args, { cwd: dir, env: {}, stdin: () => '' });
    let r = cmd('tell', '--shrot', 'Title', 'text');
    assert.equal(r.code, 64);
    assert.match(r.err, /^parley tell does not know --shrot; did you mean --short\? Usage: parley tell \[--short "title"\]/);
    assert.match(r.err, /More: parley tell --help\.\n$/);
    assert.match(cmd('ask', '--pickmany', 'Q?', 'A', 'B').err, /did you mean --pick-many\?/);
    assert.match(cmd('close', 'abc', '--now', 'x').err, /parley close does not know --now \(it takes no option\)\. Usage: parley close ID "answer"\./);
    assert.match(cmd('pin', 'abc', '--off=yes').err, /--off takes no value/);
    assert.match(cmd('tell', '--short', 'a', '--short', 'b', 'text').err, /--short is given twice/);
    assert.match(cmd('tel', 'hi').err, /^Unknown: tel\. Did you mean tell\? Run "parley --help"\.\n$/);
    assert.equal(cmd('tel', 'hi').code, 64);
    assert.equal(cmd('read', 'more').code, 64);
    assert.equal(cmd('guide', 'more').code, 64);
    assert.deepEqual(posted(dir), []);
});

test('--help never acts: after any verb, anywhere before --, -h too, and "parley help VERB"', (t) => {
    const dir = folder(t);
    const cmd = (...args) => run(args, { cwd: dir, env: {}, stdin: () => '' });
    for (const verb of Object.keys(VERBS)) {
        assert.deepEqual(cmd(verb, '--help'), { code: 0, out: helpOf(verb), err: '' }, verb);
        assert.equal(cmd(verb, 'words', '-h').out, helpOf(verb), verb);
        assert.equal(cmd('help', verb).out, helpOf(verb), verb);
        assert.ok(helpOf(verb).length < HELP.length, `${verb}: its own help, not the whole one`);
    }
    assert.equal(cmd('ask', '--short', 'T', 'Q?', '--choice', 'A', '--pick-many', '--help').out, helpOf('ask'));
    assert.equal(cmd('tell', '--bogus', '--help').code, 0, 'help first, even with a wrong option');
    for (const asked of [['--help'], ['-h'], ['help'], ['help', 'nothing']]) assert.equal(cmd(...asked).out, `${HELP}\n`);
    assert.deepEqual(posted(dir), [], 'nothing was posted');
    /* After --, all is text: a text may say --help, or start with "-". */
    assert.equal(cmd('tell', '--', '--help is what I ran').code, 0);
    assert.equal(cmd('tell', '--short', 'Cold', '--', '-5 degrees').code, 0);
    assert.equal(cmd('ask', '--', '-h or --help?', '-h', '--help').code, 0);
    assert.deepEqual(posted(dir).map((m) => [m.text, m.choices ?? null]), [['--help is what I ran', null], ['-5 degrees', null], ['-h or --help?', ['-h', '--help']]]);
    /* The hooks' verb, too: its help on --help; anything else it does not take, the exit code alone. */
    assert.equal(cmd('pulse', '--help').out, helpOf('pulse'));
    assert.deepEqual(cmd('pulse', '--bogus'), { code: 64, out: '', err: '' });
});

test('one text per verb: the MCP description is its text, in its help; every option the command takes is in its help, its tool, and the parser', () => {
    /* The command's option -> the MCP tool's property. */
    const MCP = { '--pick-many': 'many', '--choice': 'choices', '--recommend': 'recommended', '--group': 'questions', '--off': 'off', '--all': 'all', '--none': 'topic', '--tag': 'tags' };
    const prop = (o) => MCP[o] ?? o.slice(2).replace(/-(.)/g, (_, c) => c.toUpperCase());
    for (const tool of TOOLS) {
        assert.ok(VERBS[tool.name], tool.name);
        assert.equal(tool.description, VERBS[tool.name].text, tool.name);
        assert.ok(flat(helpOf(tool.name)).includes(tool.description), `${tool.name}: its help carries its MCP text`);
        for (const option of Object.keys(VERBS[tool.name].options)) assert.ok(tool.inputSchema.properties[prop(option)], `${option} of ${tool.name}: no ${prop(option)} in its MCP tool`);
    }
    assert.deepEqual(Object.keys(VERBS).filter((v) => VERBS[v].tool !== false).sort(), TOOLS.map((t) => t.name).sort(), 'a tool for each verb, a verb for each tool');
    for (const [verb, v] of Object.entries(VERBS)) {
        for (const [usage, what] of v.lines) { assert.ok(HELP.includes(usage), `${usage} in parley --help`); assert.ok(flat(HELP).includes(flat(what)), `${verb}: ${what.slice(0, 30)}`); }
        for (const [option, kind] of Object.entries(v.options)) {
            assert.ok(helpOf(verb).includes(option), `${option} missing from parley ${verb} --help`);
            assert.doesNotThrow(() => words(verb, kind === 'flag' ? [option] : [option, 'v']), `${verb} ${option}`);
            if (kind !== 'flag') assert.doesNotThrow(() => words(verb, [`${option}=v`]), `${verb} ${option}=v`);
        }
        assert.throws(() => words(verb, ['--surely-not', 'v']), /does not know --surely-not/);
    }
    for (const option of ['--dir', '--help', '--version', '--suggest', 'parley VERB --help', 'parley help VERB']) assert.ok(HELP.includes(option), option);
    assert.ok(/^[\x20-\x7e\n]+$/.test(HELP), 'plain ASCII');
    for (const verb of Object.keys(VERBS)) assert.ok(/^[\x20-\x7e\n]+$/.test(helpOf(verb)), `${verb}: plain ASCII`);
});

test('what the chat can show reaches the command line: tell, ask and show help, and the guide, from the same texts', () => {
    for (const verb of ['tell', 'ask']) for (const text of [WRITING, RICH, CHARTS]) assert.ok(flat(helpOf(verb)).includes(text), `${verb}: ${text.slice(0, 30)}`);
    assert.ok(flat(helpOf('tell')).includes(SHORTER));
    assert.ok(flat(helpOf('ask')).includes(ASKING));
    for (const text of [WRITING, GALLERY]) assert.ok(flat(helpOf('show')).includes(text), `show: ${text.slice(0, 30)}`);
    for (const text of [WRITING, CHARTS, RICH]) assert.ok(flat(GUIDE).includes(text), `guide: ${text.slice(0, 30)}`);
    for (const word of ['Markdown', '/work/', '```chart', '```cards', 'with its zone', '```picture']) assert.ok(GUIDE.includes(word), word);
    assert.ok(/^[\x20-\x7e\n]+$/.test(GUIDE), 'the guide stays plain ASCII');
    assert.match(helpOf('ask'), /parley ask --pick-many "Which batches/);
    assert.match(helpOf('show'), /parley show before\.png="Home page, before"/);
});

test('every form of the old help, the README, the guide and Clavarium\'s texts is still read', (t) => {
    const dir = folder(t);
    writeFileSync(join(dir, 'a.png'), 'png'); writeFileSync(join(dir, 'b.png'), 'png'); writeFileSync(join(dir, 'report.md'), '# r');
    const cmd = (args, stdin = '') => run(args, { cwd: dir, env: {}, stdin: () => stdin });
    const ok = (args, stdin) => { const r = cmd(args, stdin); assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`); return r; };
    const understood = (args, stdin) => { const r = cmd(args, stdin); assert.notEqual(r.code, 64, `${args.join(' ')}: ${r.err}`); return r; };
    ok(['status', 'working', 'reading your message']);
    ok(['doing', 'running the tests']);
    ok(['status', 'waiting', 'your choice']);
    ok(['status', 'done']);
    ok(['status', 'done', 'where you stopped']);
    ok(['tell', 'progress']);
    ok(['tell', '--short', 'title', 'text']);
    ok(['tell', 'the', 'words', 'joined']);
    ok(['tell', '-'], 'from standard input\n');
    ok(['tell', '--short', 'Disk full: 3 things to do on your side', '-'], '...the long text, in Markdown...\n');
    ok(['tell', '--suggest', 'Yes, go', 'Shall I?']);
    ok(['ask', 'Open question?']);
    ok(['ask', 'Which one?', 'left', 'right']);
    ok(['ask', '--pick-many', 'Which batches do I launch?', '--choice', 'Docket', '--choice', 'Dictation']);
    ok(['ask', '--short', 'Title', '-', 'A', 'B'], 'The question');
    ok(['ask', '-', 'My brother', 'A cousin'], 'Who is this, on the right?');
    ok(['ask', 'When?', '--choice', 'Monday', '--choice', 'Thursday', '--recommend', 'Thursday']);
    ok(['ask', '--short', 'Three decisions', '--group', '-'], JSON.stringify({ questions: [{ id: 'when', label: 'When', question: 'Deploy now?', choices: ['Now', 'Tomorrow'] }, { id: 'note', label: 'Note', question: 'Anything?' }] }));
    ok(['ask', '--group', '-'], JSON.stringify({ question: 'Memory?', input: { kind: 'number', min: 2, max: 16, value: 4 } }));
    ok(['show', 'report.md']);
    ok(['show', 'report.md', 'the note']);
    ok(['show', 'a.png=title', 'b.png=title']);
    ok(['show', 'a.png=Home page, before', 'b.png=Home page, after', 'The new header']);
    ok(['read']);
    ok(['read', '--last', '100']);
    ok(['read', '--days', '3']);
    ok(['read', '--all']);
    ok(['read', '--dir', join(dir, '.parley')]);
    ok(['guide']);
    ok([]);
    ok(['--version']);
    const first = posted(dir).find((m) => m.text === 'progress').id;
    ok(['read', '--before', first.slice(0, 8)]);
    ok(['read', '--before', first.slice(0, 8), '--last', '20']);
    ok(['pin', first.slice(0, 8)]);
    ok(['pin', first.slice(0, 8), '--off']);
    const question = posted(dir).find((m) => m.text === 'Open question?').id;
    ok(['close', question.slice(0, 8), 'the answer I understood']);
    understood(['forget', 'SECRET_0123456789']);
    understood(['tell', '--to', 'box-1,box-2', 'aloud']);
    understood(['tell', '--room', 'r1', '--re', 'm1', 'in a room']);
    understood(['show', '--room', 'r1', '--to', 'x', '--re', 'm1', 'report.md']);
    understood(['doing', '--to', 'box-1', 'looking at your calendar']);
    /* The hooks' forms, as Clavarium writes them: --dir after the verb, nothing printed. */
    assert.deepEqual(cmd(['pulse']), { code: 0, out: '', err: '' });
    assert.deepEqual(cmd(['pulse', '--end', '--dir', join(dir, '.parley')]), { code: 0, out: '', err: '' });
    assert.equal(cmd(['pulse', '--end', '--stop-check', '--dir', join(dir, '.parley')], '{}').code, 0);
});

test('lists as commas or the option again; --name=value; --dir=FOLDER', (t) => {
    const dir = folder(t);
    new Parley(join(dir, '.parley')).setSpeakers([{ id: 'box-1', name: 'Kitchen' }, { id: 'box-2', name: 'Garden' }]);
    const cmd = (...args) => run(args, { cwd: dir, env: {}, stdin: () => '' });
    assert.equal(cmd('tell', '--to', 'box-1,box-2', 'One.').code, 0);
    assert.equal(cmd('tell', '--to', 'box-1', '--to', 'box-2', 'Two.').code, 0);
    assert.equal(cmd('tell', '--to=box-1', '--short=A title', 'Three.').code, 0);
    assert.equal(cmd('doing', '--to', 'box-1', '--to', 'box-2', 'Four.').code, 0);
    const lines = posted(dir);
    const said = (text) => lines.find((m) => m.text === text);
    assert.deepEqual(said('One.').to, said('Two.').to);
    assert.equal(said('One.').to.length, 2);
    assert.equal(said('Three.').short, 'A title');
    assert.match(cmd('tell', '--to', 'box-1,box-7', 'x').err, /no one here has the id box-7/);
    assert.match(cmd('tell', '--to', '', 'x').err, /--to needs the ids/);
    const elsewhere = mkdtempSync(join(tmpdir(), 'parley-conv-out-')); t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
    assert.equal(run(['tell', `--dir=${join(dir, '.parley')}`, 'From afar.'], { cwd: elsewhere, env: {} }).code, 0);
    assert.equal(posted(dir).at(-1).text, 'From afar.');
});

test('--quiet: a tell of a routine check that found nothing, kept quiet on the message; refused elsewhere, aloud or in a room (18-12)', async (t) => {
    const dir = folder(t);
    new Parley(join(dir, '.parley')).setSpeakers([{ id: 'box-1', name: 'Kitchen' }]);
    const cmd = (...args) => run(args, { cwd: dir, env: {}, stdin: () => '' });
    assert.equal(cmd('tell', '--quiet', 'Checked the mail: nothing new.').code, 0);
    assert.equal(cmd('tell', 'Loud.').code, 0);
    assert.deepEqual(posted(dir).map((m) => m.quiet ?? false), [true, false]);
    const kept = new Parley(join(dir, '.parley')).read({ last: 10 }).messages.filter((m) => m.from === 'agent');
    assert.deepEqual(kept.map((m) => m.quiet ?? false), [true, false], 'the host keeps it');
    for (const args of [['ask', '--quiet', 'Q?', 'A', 'B'], ['status', 'done', '--quiet'], ['show', '--quiet', 'a.png'], ['tell', '--quiet', '--to', 'box-1', 'x'], ['tell', '--quiet', '--room', 'r1', 'x']]) {
        const r = cmd(...args);
        assert.equal(r.code, 1, args.join(' '));
        assert.match(r.err, /^Not done: .*quiet/, args.join(' '));
    }
    assert.equal(posted(dir).length, 2, 'nothing more posted');
    assert.ok(GUIDE.includes('--quiet') && helpOf('tell').includes('--quiet'));
    const input = new PassThrough(); const output = new PassThrough();
    serve(join(dir, '.parley'), { input, output });
    const replies = [];
    output.on('data', (d) => replies.push(...String(d).trim().split('\n').map((l) => JSON.parse(l))));
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tell', arguments: { text: 'Nothing new.', quiet: true } } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'status', arguments: { state: 'done', quiet: true } } })}\n`);
    for (let i = 0; i < 50 && replies.length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(posted(dir).at(-1).quiet, true);
    assert.equal(replies.find((r) => r.id === 2).result.isError, true);
});

test('MCP: the command\'s names are taken too (pickMany, recommend)', async (t) => {
    const dir = folder(t);
    const input = new PassThrough(); const output = new PassThrough();
    serve(join(dir, '.parley'), { input, output });
    const replies = [];
    output.on('data', (d) => replies.push(...String(d).trim().split('\n')));
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'Which?', choices: ['A', 'B', 'C'], pickMany: true, recommend: ['B'] } } })}\n`);
    for (let i = 0; i < 50 && !replies.length; i += 1) await new Promise((r) => setTimeout(r, 10));
    const m = posted(dir).at(-1);
    assert.equal(m.many, true);
    assert.deepEqual(m.recommended, ['B']);
});

test('the digest: three lines after a plain "parley", only when the session has not seen it', (t) => {
    const dir = folder(t);
    assert.equal(DIGEST.split('\n').length, 3);
    assert.ok(/^[\x20-\x7e\n]+$/.test(DIGEST), 'plain ASCII');
    for (const word of ['Markdown', '/work', '```chart', '```cards', 'zone', 'parley tell --help']) assert.ok(DIGEST.includes(word), word);
    let first = true;
    const digest = () => { const was = first; first = false; return was; };
    assert.equal(run([], { cwd: dir, env: {}, digest }).out, `${HELP}\n\n${DIGEST}\n`);
    assert.equal(run([], { cwd: dir, env: {}, digest }).out, `${HELP}\n`);
    assert.equal(run(['--help'], { cwd: dir, env: {}, digest: () => true }).out, `${HELP}\n`, 'only after a plain parley');
    assert.equal(run(['read'], { cwd: dir, env: {}, digest: () => true }).out.includes('About parley'), false);
});
