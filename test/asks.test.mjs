import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install, Parley } from '../host/parley-host.mjs';
import { run, HELP, GUIDE } from '../bin/parley.mjs';
import { VERBS, TOOLS } from '../server/parley-mcp.mjs';

const home = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-asks-')); t.after(() => rmSync(dir, { recursive: true, force: true })); install(join(dir, '.parley')); return dir; };
const go = (cwd, args) => run(args, { cwd, env: {} });
/* A question of the agent written by hand, as long ago as we want. */
const old = (cwd, id, hoursAgo, extra = {}) => appendFileSync(join(cwd, '.parley', 'from-agent.jsonl'), `${JSON.stringify({ id, at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), kind: 'ask', text: `Question ${id}?`, choices: [], ...extra })}\n`);

test('parley asks: nothing open is said in one clear line', (t) => {
    const cwd = home(t);
    const r = go(cwd, ['asks']);
    assert.equal(r.code, 0);
    assert.equal(r.out, 'No open question.\n');
    assert.equal(go(cwd, ['asks', '--json']).out, '[]\n');
});

test('parley asks: several cards, the oldest first, with age, choices and the title', (t) => {
    const cwd = home(t);
    old(cwd, 'aaaaaaaa-new', 0.05, { short: 'Recent one', choices: ['a', 'b'] });
    old(cwd, 'bbbbbbbb-old', 50, { choices: ['yes', 'no', 'later'] });
    old(cwd, 'cccccccc-mid', 3, { short: 'Which database for the archive?', questions: [{ id: 'q1' }, { id: 'q2' }] });
    const r = go(cwd, ['asks']);
    assert.equal(r.code, 0);
    const lines = r.out.trimEnd().split('\n');
    assert.equal(lines[0], '3 open questions, oldest first:');
    assert.match(lines[1], /^ {2}\[bbbbbbbb\] 2 d ago, 3 choices, waiting: Question bbbbbbbb-old\?$/);
    assert.match(lines[2], /^ {2}\[cccccccc\] 3 h ago, 2 questions, waiting: Which database for the archive\?$/);
    assert.match(lines[3], /^ {2}\[aaaaaaaa\] \d+ min ago, 2 choices, waiting: Recent one$/);
    assert.equal(lines.length, 4);
});

test('parley asks: a question without choices says it is open, one a minute old says just now', (t) => {
    const cwd = home(t);
    old(cwd, 'dddddddd-x', 0);
    assert.match(go(cwd, ['asks']).out, /^1 open question, oldest first:\n {2}\[dddddddd\] just now, no choices, waiting: /);
});

test('parley asks: an answered or closed question is not listed', (t) => {
    const cwd = home(t);
    const host = new Parley(join(cwd, '.parley'));
    assert.equal(go(cwd, ['ask', 'One?', 'x', 'y']).code, 0);
    assert.equal(go(cwd, ['ask', 'Two?', 'x', 'y']).code, 0);
    assert.equal(go(cwd, ['ask', 'Three?', 'x', 'y']).code, 0);
    const asked = host.read().messages.filter((m) => m.kind === 'ask');
    host.say('x', asked[0].id);
    assert.equal(go(cwd, ['close', asked[1].id.slice(0, 8), 'done elsewhere']).code, 0);
    const list = JSON.parse(go(cwd, ['asks', '--json']).out);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, asked[2].id);
    assert.match(go(cwd, ['asks']).out, /^1 open question, oldest first:\n.*Three\?\n$/);
});

test('parley asks --stale: only the cards older than the limit', (t) => {
    const cwd = home(t);
    old(cwd, 'eeeeeeee-fresh', 2);
    old(cwd, 'ffffffff-stale', 30);
    const r = go(cwd, ['asks', '--stale', '24h']);
    assert.equal(r.code, 0);
    assert.match(r.out, /^1 open question older than 24h, oldest first:\n {2}\[ffffffff\] 30 h ago/);
    assert.doesNotMatch(r.out, /eeeeeeee/);
    assert.equal(go(cwd, ['asks', '--stale=3d']).out, 'No open question older than 3d (2 open).\n');
    assert.equal(go(cwd, ['asks', '--stale', '90m', '--json']).out.match(/"id"/g).length, 2);
    assert.equal(go(cwd, ['asks', '--stale', '2d', '--json']).out, '[]\n');
});

test('parley asks --json: id in full, time, age, title, count, state', (t) => {
    const cwd = home(t);
    old(cwd, 'abcdef12-long-id', 5, { short: 'Title', choices: ['a', 'b'] });
    const [x] = JSON.parse(go(cwd, ['asks', '--json']).out);
    assert.equal(x.id, 'abcdef12-long-id');
    assert.equal(x.title, 'Title');
    assert.equal(x.choices, 2);
    assert.equal(x.state, 'waiting');
    assert.equal(x.ageMinutes, 300);
    assert.match(x.at, /^\d{4}-\d\d-\d\dT/);
});

test('parley asks: a bad --stale or a stray word is refused', (t) => {
    const cwd = home(t);
    assert.equal(go(cwd, ['asks', '--stale', 'soon']).code, 64);
    assert.equal(go(cwd, ['asks', '--stale']).code, 64);
    assert.equal(go(cwd, ['asks', 'now']).code, 64);
});

test('asks is in the MCP tools, the help and the guide, with the same words', () => {
    assert.ok(TOOLS.some((x) => x.name === 'asks'));
    assert.ok(VERBS.asks.lines[0][0].startsWith('parley asks'));
    assert.match(HELP, /parley asks/);
    assert.match(GUIDE, /parley asks/);
    assert.match(GUIDE, /parley close ID "re-asked"/);
    assert.match(GUIDE, /docket remind/);
});

test('the MCP tool asks gives the same output as the command', async (t) => {
    const cwd = home(t);
    old(cwd, 'abcdef12-x', 30, { choices: ['a'] });
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, [new URL('../server/parley-mcp.mjs', import.meta.url).pathname, '--dir', join(cwd, '.parley')], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, PARLEY_NO_RELAY: '1' } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'asks', arguments: { stale: '24h' } } });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'asks', arguments: { stale: 'soon' } } });
    child.stdin.end();
    await new Promise((done) => child.on('close', done));
    const replies = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(replies[1].result.content[0].text, go(cwd, ['asks', '--stale', '24h']).out.trimEnd());
    assert.equal(replies[2].result.isError, true);
});
