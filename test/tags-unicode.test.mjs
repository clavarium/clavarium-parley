/* TAGS lot 1b (27-12): a tag name takes accents and usual Unicode; kept in NFC; compared without regard to case; never invisible. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install, Parley } from '../host/parley-host.mjs';
import { run } from '../bin/parley.mjs';

const home = (t) => { const dir = mkdtempSync(join(tmpdir(), 'parley-tagsu-')); t.after(() => rmSync(dir, { recursive: true, force: true })); install(join(dir, '.parley')); return dir; };
const go = (cwd, args) => run(args, { cwd, env: {} });
const out = (cwd) => readFileSync(join(cwd, '.parley', 'from-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const person = (cwd, m) => appendFileSync(join(cwd, '.parley', 'to-agent.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...m })}\n`);
const NFD = 'boîtier';   // i + combining circumflex
const NFC = 'boîtier';

test('an accented tag is accepted, and written in NFC', (t) => {
    const cwd = home(t);
    for (const name of ['boîtier', 'sécurité', 'Été_2026', NFD]) assert.equal(go(cwd, ['tell', '--tag', name, 'x']).code, 0, name);
    const tags = out(cwd).filter((m) => m.kind === 'say').map((m) => m.tags[0]);
    assert.deepEqual(tags, ['boîtier', 'sécurité', 'Été_2026', NFC]);
});

test('invisible, control and space characters are refused; 40 characters at most', (t) => {
    const cwd = home(t);
    for (const name of ['a​b', 'a\u0000b', 'a b', 'ㅤ', 'a b', 'é'.repeat(41), 'a/b']) {
        const r = go(cwd, ['tell', '--tag', name, 'x']);
        assert.equal(r.code, 1, JSON.stringify(name));
    }
    assert.equal(go(cwd, ['tell', '--tag', 'é'.repeat(40), 'x']).code, 0);
    assert.equal(out(cwd).length, 1);
});

test('read --tag finds a tag whatever the case or the normal form; retag adds, removes and does not double', (t) => {
    const cwd = home(t);
    go(cwd, ['tell', '--tag', 'Sécurité', 'alarm news']);
    go(cwd, ['tell', '--tag', 'autre', 'other news']);
    for (const ask of ['sécurité', 'SÉCURITÉ', 'Sécurité']) {
        const r = go(cwd, ['read', '--all', '--tag', ask]);
        assert.match(r.out, /alarm news/, ask); assert.doesNotMatch(r.out, /other news/, ask);
    }
    person(cwd, { id: 'person-1', text: 'my box' });
    assert.equal(go(cwd, ['retag', 'person-1', '--tag', 'boîtier', '--tag', 'BOÎTIER']).code, 0);
    assert.deepEqual(out(cwd).filter((m) => m.kind === 'retag').pop().tags, ['boîtier']);
    assert.match(go(cwd, ['read', '--all', '--tag', 'Boîtier']).out, /my box/);
    assert.equal(go(cwd, ['retag', 'person-1', '--remove', 'BOITIER']).code, 0); // other letter: nothing to remove, still tagged
    assert.equal(go(cwd, ['retag', 'person-1', '--remove', 'BOÎTIER']).code, 0);
    assert.deepEqual(out(cwd).filter((m) => m.kind === 'retag').pop().tags, []);
});

test('parley tags lists a tag once whatever its case', (t) => {
    const cwd = home(t);
    go(cwd, ['tags', 'on']); go(cwd, ['tell', '--tag', 'Sécurité', 'a']); go(cwd, ['tell', '--tag', 'sécurité', 'b']);
    const r = go(cwd, ['tags']);
    assert.equal((r.out.match(/curit/gi) ?? []).length, 1, r.out);
});

test('the host reads accented tags of a line, and keeps them when the person writes with one', (t) => {
    const cwd = home(t);
    person(cwd, { id: 'p1', text: 'hi', tags: ['boîtier', 'boîtier'.toUpperCase(), 'a​b'] });
    const m = new Parley(join(cwd, '.parley')).read({ all: true }).messages.find((x) => x.id === 'p1');
    assert.deepEqual(m.tags, ['boîtier']);
    const p = new Parley(join(cwd, '.parley'));
    p.say('yes', undefined, [], { topic: NFD });
    assert.equal(JSON.parse(readFileSync(join(cwd, '.parley', 'to-agent.jsonl'), 'utf8').trim().split('\n').pop()).topic, NFC);
    assert.throws(() => p.say('no', undefined, [], { topic: 'a​b' }), RangeError);
});
