/* NAMES AS SEEN BY WHOEVER LOOKS (16-12, the owner): where several people write in one chat (an administrator in a
   member's conversation), each message of the person's side carries who typed it (writer); each viewer sees the
   others' names above their words, never its own. One person alone: nothing changes. Boxes and the AI as before;
   the agent is never told by it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { view } from '../ui/parley-ui.js';
import { Parley, writerOf, texts } from '../host/parley-host.mjs';
import { bridge } from '../server/parley-mcp.mjs';

const at = (s) => new Date(Date.UTC(2026, 11, 16, 20, 0, s)).toISOString();
const ADMIN = { id: 'owner@example.com', name: 'Owner' }; const DAD = { id: 'dad@example.com', name: 'dad@example.com' };
const person = (id, s, text, writer) => ({ from: 'person', id, at: at(s), kind: 'say', text, ...(writer ? { writer } : {}) });
const agent = (id, s, text) => ({ from: 'agent', id, at: at(s), kind: 'say', text });
const names = (messages, options) => view({ messages }, { words: texts('en'), agentName: 'Claude', ...options }).items.filter((i) => i.from !== 'system').map((i) => [i.id, i.name]);

test('each viewer sees the other\'s name, never its own; the AI named once someone else speaks', () => {
    const thread = [person('p1', 1, 'Hello', DAD), agent('a1', 2, 'Hi'), person('p2', 3, 'I fixed it', ADMIN), person('p3', 4, 'and this', ADMIN), person('p4', 5, 'Thanks', DAD)];
    assert.deepEqual(names(thread, { viewer: 'owner@example.com' }), [['p1', 'dad@example.com'], ['a1', 'Claude'], ['p2', ''], ['p3', ''], ['p4', 'dad@example.com']]);
    assert.deepEqual(names(thread, { viewer: 'DAD@example.com' }), [['p1', ''], ['a1', 'Claude'], ['p2', 'Owner'], ['p3', ''], ['p4', '']], 'a run named once; the case of an address does not matter');
});

test('one person alone: nothing named, as before; not told who looks: named only where several wrote', () => {
    const alone = [person('p1', 1, 'Hello', ADMIN), agent('a1', 2, 'Hi'), person('p2', 3, 'More', ADMIN)];
    assert.deepEqual(names(alone, { viewer: 'owner@example.com' }), [['p1', ''], ['a1', ''], ['p2', '']]);
    assert.deepEqual(names(alone, {}), [['p1', ''], ['a1', ''], ['p2', '']]);
    assert.deepEqual(names([person('p1', 1, 'Hello')], { viewer: 'owner@example.com' }), [['p1', '']], 'an old message, no writer: as before');
    assert.deepEqual(names([person('p1', 1, 'A', DAD), person('p2', 2, 'B', ADMIN)], {}), [['p1', 'dad@example.com'], ['p2', 'Owner']]);
});

test('a voice box keeps its own name, whoever looks', () => {
    const thread = [{ ...person('p1', 1, 'Lights'), by: { id: 'b1', name: 'Kitchen', kind: 'box' } }, person('p2', 2, 'Hello', ADMIN)];
    const v = view({ messages: thread }, { words: texts('en'), viewer: 'owner@example.com' }).items;
    assert.equal(v[0].name, 'Kitchen');
    assert.equal(v[1].name, '');
});

test('the host keeps who typed it, hands it to the screen, and never tells the agent', async () => {
    assert.deepEqual(writerOf({ id: 'dad@example.com' }), { id: 'dad@example.com', name: 'dad@example.com' });
    assert.equal(writerOf({ name: 'no id' }), null);
    const dir = mkdtempSync(join(tmpdir(), 'parley-writer-'));
    try {
        const p = new Parley(dir);
        p.say('typed by dad', undefined, [], { writer: DAD });
        p.say('typed by the owner', undefined, [], { writer: ADMIN });
        const got = p.read().messages.filter((m) => m.from === 'person');
        assert.deepEqual(got.map((m) => m.writer), [DAD, ADMIN]);
        const text = String(await bridge(dir).read());
        assert.match(text, /typed by dad/);
        assert.doesNotMatch(text, /dad@example\.com|Owner/, 'the agent reads the words alone');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
