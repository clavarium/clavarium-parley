/* #87, 02-12: when a newer message of the agent arrives, the one it pushes up stays
 * whole while it is on screen; it folds only once it has been seen and has then left
 * the screen (the owner: it folded while he was still reading it). No network: the
 * fake page drives the draws via handle.refresh(); where things are on screen is
 * given by hand (the fake page has no layout). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakePage } from './fake-dom.mjs';
import { mount } from '../ui/parley-ui.js';
import { texts } from '../host/parley-host.mjs';

const settle = () => new Promise((r) => setTimeout(r, 5));
const at = (m) => new Date(Date.UTC(2030, 0, 1, 9, m)).toISOString();
const long = { from: 'agent', id: 'm', at: at(0), kind: 'say', short: 'First message, in short.', text: 'First message, long enough to matter.\n\nA second paragraph of it.' };

/* Where each thing is: the thread a 500 px frame; a message wherever `place` says (none: not laid out). */
function layout(root, place) {
    const thread = root.querySelector('.parley-thread');
    const proto = Object.getPrototypeOf(thread);
    const was = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function () {
        if (this === thread) return { top: 0, bottom: 500, height: 500, left: 0, right: 800, width: 800 };
        const p = this.classList?.contains('parley-said') ? place[this.dataset.id] : null;
        return p ? { top: p[0], bottom: p[1], height: p[1] - p[0], left: 0, right: 800, width: 800 } : { top: 0, bottom: 0, height: 0, left: 0, right: 0, width: 0 };
    };
    return { thread, undo: () => { proto.getBoundingClientRect = was; } };
}
const bubble = (root) => root.querySelector('.parley-said[data-id="m"]');
const whole = (root) => bubble(root)?.querySelector('.parley-md') != null;
/* The reader's own hand on the thread (a wheel), then the scroll it makes. */
const scrolled = async (thread, hand = true) => { if (hand) thread.dispatchEvent({ type: 'wheel', target: thread, preventDefault() {}, stopPropagation() {} }); thread.dispatchEvent({ type: 'scroll', target: thread, preventDefault() {}, stopPropagation() {} }); await settle(); await settle(); };

async function opened(t) {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const messages = [{ ...long }];
    const handle = mount(root, { load: async () => ({ messages: [...messages] }), send: async () => {}, words: texts('en'), every: 0, touch: false, markdown: true });
    t.after(() => { try { handle.destroy(); } catch { /* page already gone */ } leave(); });
    await settle(); await settle();
    return { root, handle, messages };
}

test('a message the newest pushes up stays whole while on screen, and folds once it has left it', async (t) => {
    const { root, handle, messages } = await opened(t);
    const place = { m: [100, 400] };
    const { thread, undo } = layout(root, place); t.after(undo);
    assert.ok(whole(root), 'the newest: whole');
    messages.push({ from: 'agent', id: 'n', at: at(1), kind: 'say', text: 'A newer message.' });
    await handle.refresh(); await settle();
    assert.equal(root.querySelector('.parley-fold'), null, 'no countdown bar any more');
    assert.ok(whole(root), 'pushed up but still on screen: whole');
    /* Read on: still on screen, for as long as it takes. */
    await new Promise((r) => setTimeout(r, 60));
    await scrolled(thread);
    assert.ok(whole(root), 'still on screen: still whole, however long');
    /* Scrolled past it: off the screen, above -- now it folds. */
    place.m = [-400, -100];
    await scrolled(thread);
    assert.ok(!whole(root), 'off the screen once seen: folded');
    assert.ok(bubble(root)?.querySelector('.parley-short'), 'its short version shown');
});

test('a message pushed off the screen before it was ever on it stays whole', async (t) => {
    const { root, handle, messages } = await opened(t);
    const place = { m: [-900, -600] };
    const { thread, undo } = layout(root, place); t.after(undo);
    messages.push({ from: 'agent', id: 'n', at: at(1), kind: 'say', text: 'A newer message.' });
    await handle.refresh(); await settle();
    await scrolled(thread);
    assert.ok(whole(root), 'never seen: not folded');
    /* Scrolled up to it, then past it again: folded. */
    place.m = [50, 350]; await scrolled(thread);
    assert.ok(whole(root), 'on screen: whole');
    place.m = [-400, -100]; await scrolled(thread);
    assert.ok(!whole(root), 'seen, then left: folded');
});

test('pushed off the screen by the thread itself (following the newest), not by the reader: it stays whole', async (t) => {
    const { root, handle, messages } = await opened(t);
    const place = { m: [100, 400] };
    const { thread, undo } = layout(root, place); t.after(undo);
    messages.push({ from: 'agent', id: 'n', at: at(1), kind: 'say', text: 'A newer message.' });
    await handle.refresh(); await settle();
    place.m = [-400, -100];
    await scrolled(thread, false);
    assert.ok(whole(root), 'the thread moved by itself: whole, to be read when the reader goes back up');
    await scrolled(thread);
    assert.ok(!whole(root), 'then the reader scrolls: folded');
});

test('without any layout (nothing measured) nothing folds unseen', async (t) => {
    const { root, handle, messages } = await opened(t);
    messages.push({ from: 'agent', id: 'n', at: at(1), kind: 'say', text: 'A newer message.' });
    await handle.refresh(); await settle(); await settle();
    assert.ok(whole(root), 'not measured: whole');
});

test('a message that would look the same folded never waits (no short version, not long)', async (t) => {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const messages = [{ from: 'agent', id: 'm', at: at(0), kind: 'say', text: 'A few words.\n\nAnd a second line.' }];
    const handle = mount(root, { load: async () => ({ messages: [...messages] }), send: async () => {}, words: texts('en'), every: 0, touch: false, markdown: true });
    t.after(() => { try { handle.destroy(); } catch { /* page already gone */ } leave(); });
    await settle(); await settle();
    messages.push({ from: 'agent', id: 'n', at: at(1), kind: 'say', text: 'A newer message.' });
    await handle.refresh(); await settle();
    assert.equal(root.querySelector('.parley-fold'), null, 'no "folds soon" bar');
});

test('a message followed by a question, both of its latest turn, comes whole: never folded under its question (08-12)', async (t) => {
    const { root, handle, messages } = await opened(t);
    layout(root, {});
    messages.push({ from: 'agent', id: 'q', at: at(1), kind: 'ask', text: 'Which one?', choices: ['A', 'B'] });
    handle.refresh(); await settle(); await settle();
    assert.ok(whole(root), 'the message before its question, whole');
    /* once the person answered, a later turn may fold it again (the rule of the newest stays) */
    messages.push({ from: 'person', id: 'p', at: at(2), kind: 'say', text: 'A' });
    messages.push({ from: 'agent', id: 'n', at: at(3), kind: 'say', text: 'Done.' });
    handle.refresh(); await settle(); await settle();
    assert.ok(root.querySelector('.parley-said[data-id="n"]'), 'the new turn drawn');
});
