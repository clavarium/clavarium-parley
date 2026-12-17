/* Folding in the chat (16-12, the owner): 1. what is new is whole -- the agent's last 5 messages of its
 * latest turn, question or not, and what came since the person last looked; 2. an old long message folds
 * only when the person comes back to the chat (a new mount), never while they read; 3. what the person
 * opened or folded stays so, by message, on this device (localStorage), even after a reload.
 * No network: the fake page drives the draws via handle.refresh(); a Map stands for the storage. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakePage } from './fake-dom.mjs';
import { mount, FOLD_KEEP } from '../ui/parley-ui.js';
import { texts } from '../host/parley-host.mjs';

const settle = () => new Promise((r) => setTimeout(r, 5));
const at = (m) => new Date(Date.UTC(2030, 0, 1, 9, m)).toISOString();
const long = (id, m) => ({ from: 'agent', id, at: at(m), kind: 'say', short: `Message ${id}, in short.`, text: `Message ${id}, long enough to matter.\n\nA second paragraph of it.` });
const person = (id, m) => ({ from: 'person', id, at: at(m), kind: 'say', text: `Person ${id}.` });

/* The device's storage: one Map, kept across mounts as a browser keeps it across reloads. */
function storage(t, kept = new Map()) {
    const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: {
        getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); },
    } });
    t.after(() => { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete globalThis.localStorage; });
    return kept;
}

/* The chat opened on these messages (a mount: the person comes to it); `close()` leaves it, as switching away does. */
async function opened(t, messages, { draft = 'c1' } = {}) {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const handle = mount(root, { load: async () => ({ messages: [...messages] }), send: async () => {}, words: texts('en'), every: 0, touch: false, markdown: true, draft });
    let gone = false;
    const close = () => { if (gone) return; gone = true; try { handle.destroy(); } catch { /* page already gone */ } leave(); };
    t.after(close);
    await settle(); await settle();
    return { root, handle, close };
}
const bubble = (root, id) => root.querySelector(`.parley-said[data-id="${id}"]`);
const whole = (root, id) => bubble(root, id)?.querySelector('.parley-md') != null;
const unfold = (root, id) => bubble(root, id).querySelector('.parley-unfold');

test('the latest turn, with no question, keeps its last 5 messages whole; the one before folds', async (t) => {
    storage(t);
    const messages = [person('p', 0), ...[1, 2, 3, 4, 5, 6, 7].map((n) => long(`a${n}`, n))];
    const { root } = await opened(t, messages);
    for (const id of ['a3', 'a4', 'a5', 'a6', 'a7']) assert.ok(whole(root, id), `${id}: of the last 5, whole`);
    for (const id of ['a1', 'a2']) assert.ok(!whole(root, id), `${id}: older in the turn, folded`);
    assert.ok(bubble(root, 'a1').querySelector('.parley-short'), 'its short version shown');
});

test('a burst of 3 messages arrives all whole, and what was whole stays whole while reading', async (t) => {
    storage(t);
    const messages = [person('p', 0), long('a0', 1)];
    const { root, handle } = await opened(t, messages);
    assert.ok(whole(root, 'a0'), 'the newest: whole');
    messages.push(person('p2', 2), long('b1', 3), long('b2', 4), long('b3', 5));
    await handle.refresh(); await settle();
    for (const id of ['b1', 'b2', 'b3']) assert.ok(whole(root, id), `${id}: of the burst, whole`);
    assert.ok(whole(root, 'a0'), 'pushed out of the turn while read: still whole');
    assert.equal(root.querySelector('.parley-fold-fill'), null, 'no countdown');
});

test('an old long message folds when the person comes back, not while they read', async (t) => {
    const kept = storage(t);
    const messages = [person('p', 0), long('a0', 1)];
    const first = await opened(t, messages);
    messages.push(person('p2', 2), ...[1, 2, 3, 4, 5, 6].map((n) => ({ from: 'agent', id: `n${n}`, at: at(2 + n), kind: 'say', text: `Short ${n}.` })));
    await first.handle.refresh(); await settle();
    assert.ok(whole(first.root, 'a0'), 'during reading: whole');
    first.close();
    storage(t, kept);
    const again = await opened(t, messages);
    assert.ok(!whole(again.root, 'a0'), 'back in the chat: folded');
});

test('what came since the person last looked is whole on return, even beyond the last 5', async (t) => {
    const kept = storage(t);
    const messages = [person('p', 0), long('a0', 1)];
    const first = await opened(t, messages);
    first.close();
    messages.push(person('p2', 2), long('u1', 3), ...[1, 2, 3, 4, 5].map((n) => ({ from: 'agent', id: `n${n}`, at: at(3 + n), kind: 'say', text: `Short ${n}.` })));
    storage(t, kept);
    const again = await opened(t, messages);
    assert.ok(whole(again.root, 'u1'), 'not read yet, out of the last 5: whole');
    assert.ok(!whole(again.root, 'a0'), 'read before: folded');
});

test('a message the person opened stays open after a redraw and after a reload', async (t) => {
    const kept = storage(t);
    const messages = [person('p', 0), ...[1, 2, 3, 4, 5, 6, 7].map((n) => long(`a${n}`, n))];
    const first = await opened(t, messages);
    assert.ok(!whole(first.root, 'a1'), 'folded at first');
    unfold(first.root, 'a1').click(); await settle();
    assert.ok(whole(first.root, 'a1'), 'opened');
    messages.push(long('a8', 8));
    await first.handle.refresh(); await settle();
    assert.ok(whole(first.root, 'a1'), 'redrawn: still open');
    first.close();
    storage(t, kept);
    const again = await opened(t, messages);
    assert.ok(whole(again.root, 'a1'), 'reloaded: still open');
    assert.equal(unfold(again.root, 'a1').getAttribute('aria-expanded'), 'true');
});

test('a message the person folded stays folded, even in the latest turn, after a reload', async (t) => {
    const kept = storage(t);
    const messages = [person('p', 0), ...[1, 2, 3].map((n) => long(`a${n}`, n))];
    const first = await opened(t, messages);
    assert.ok(whole(first.root, 'a2'), 'in the latest turn: whole');
    unfold(first.root, 'a2').click(); await settle();
    assert.ok(!whole(first.root, 'a2'), 'folded by the person');
    await first.handle.refresh(); await settle();
    assert.ok(!whole(first.root, 'a2'), 'redrawn: still folded');
    first.close();
    storage(t, kept);
    const again = await opened(t, messages);
    assert.ok(!whole(again.root, 'a2'), 'reloaded: still folded');
    assert.ok(whole(again.root, 'a3'), 'the newest: whole, no button');
    assert.equal(unfold(again.root, 'a3'), null);
});

test('the choices kept are bounded, the newest kept; an unreadable storage is no harm', async (t) => {
    const kept = storage(t);
    kept.set('parley-fold:c1', JSON.stringify({ o: Array.from({ length: FOLD_KEEP + 100 }, (_, i) => [`old${i}`, 1]) }));
    const messages = [person('p', 0), ...[1, 2, 3, 4, 5, 6, 7].map((n) => long(`a${n}`, n))];
    const { root } = await opened(t, messages);
    unfold(root, 'a1').click(); await settle();
    const list = JSON.parse(kept.get('parley-fold:c1')).o;
    assert.equal(list.length, FOLD_KEEP);
    assert.deepEqual(list.at(-1), ['a1', 1]);
    kept.set('parley-fold:c2', '{not json');
    const other = await opened(t, messages, { draft: 'c2' });
    assert.ok(!whole(other.root, 'a1'), 'drawn by the rules');
});

test('a question is never folded, and a turn ending on a question is whole (08-12)', async (t) => {
    storage(t);
    const messages = [person('p', 0), ...[1, 2, 3, 4, 5, 6].map((n) => long(`a${n}`, n)), { from: 'agent', id: 'q', at: at(9), kind: 'ask', text: 'Which one?', choices: ['A', 'B'] }];
    const { root } = await opened(t, messages);
    for (const id of ['a1', 'a2', 'a6']) assert.ok(whole(root, id), `${id}: leads to the question, whole`);
    assert.equal(unfold(root, 'q'), null, 'the question: no fold button');
});
