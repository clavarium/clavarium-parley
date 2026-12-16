/* A TAP THAT MOVED A LITTLE (16-12, the owner: « le doigt bouge un peu pendant le tap, le micro ne démarre pas »):
   the kit's tapTolerant, installed once by the chat on its root -- a finger down then up 10 to 15 px away, with no
   click from the browser, still presses the mic, send, attach; once, whether the browser's click comes or not. A
   mouse, a scroll (cancelled), a field, something dragged: never. And every chat installs it, the bar's buttons
   take no scroll start. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakePage, fakeEvent } from './fake-dom.mjs';
import { mount } from '../ui/parley-ui.js';
import { texts } from '../host/parley-host.mjs';

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const pointer = (type, x, y, more = {}) => fakeEvent(type, { pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: x, clientY: y, ...more });
/* Down on it, up a little further: no click from the browser (it dropped it). */
const slide = (target, dx, dy, more) => { target.dispatchEvent(pointer('pointerdown', 100, 100, more)); target.dispatchEvent(pointer('pointerup', 100 + dx, 100 + dy, more)); };

function chat(t) {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const listened = []; const sent = []; const picked = [];
    const voice = { listen: async () => { listened.push(1); return () => {}; } };
    const handle = mount(root, { load: async () => ({ messages: [] }), send: async (text) => { sent.push(text); }, words: texts('en'), every: 0, touch: true, voice,
        attach: { upload: async () => ({}) } });
    t.after(() => { handle.destroy(); leave(); });
    const $ = (s) => root.querySelector(s);
    /* The file picker opened: a click on its hidden <input type=file> (set as a property: found by it). */
    root.addEventListener('click', (e) => { if (e.target?.tagName === 'INPUT' && e.target.type === 'file') picked.push(1); });
    return { root, $, listened, sent, picked, handle };
}

test('the mic, send and attach: a finger that slid 10 to 15 px still presses each, once', async (t) => {
    const c = chat(t);
    await settle(20);
    slide(c.$('.parley-mic'), 12, 8);
    await settle();
    assert.equal(c.listened.length, 1, 'the mic started');
    slide(c.$('.parley-attach'), -10, 11);
    await settle();
    assert.equal(c.picked.length, 1, 'the file picker opened');
    const box = c.$('.parley-box'); box.value = 'hello'; box.dispatchEvent(fakeEvent('input', { isTrusted: true }));
    slide(c.$('.parley-send'), 15, 0);
    await settle();
    assert.deepEqual(c.sent, ['hello'], 'sent');
});

test('on its icon (an <svg>, no click of its own): the button is clicked', async (t) => {
    const c = chat(t);
    const attach = c.$('.parley-attach');
    const icon = document.createElement('svg'); icon.click = undefined; attach.append(icon);
    slide(icon, 20, 0);
    await settle();
    assert.equal(c.picked.length, 1);
});

test('never twice: the browser\'s own click came -- nothing more', async (t) => {
    const c = chat(t);
    const attach = c.$('.parley-attach');
    slide(attach, 3, 2); attach.click();
    await settle();
    assert.equal(c.picked.length, 1);
});

test('never: a mouse, too far, a scroll cancelled, a field, something dragged, a long press', async (t) => {
    const c = chat(t);
    const attach = c.$('.parley-attach');
    slide(attach, 10, 0, { pointerType: 'mouse' });
    slide(attach, 40, 0);
    attach.dispatchEvent(pointer('pointerdown', 100, 100)); attach.dispatchEvent(pointer('pointercancel', 100, 130)); attach.dispatchEvent(pointer('pointerup', 100, 101));
    attach.setAttribute('data-tap', 'off'); slide(attach, 5, 5); attach.removeAttribute('data-tap');
    await settle();
    assert.equal(c.picked.length, 0);
    const realNow = Date.now; let now = realNow();
    Date.now = () => now;
    try { attach.dispatchEvent(pointer('pointerdown', 100, 100)); now += 1500; attach.dispatchEvent(pointer('pointerup', 101, 100)); } finally { Date.now = realNow; }
    await settle();
    assert.equal(c.picked.length, 0, 'a long press');
});

test('installed on the page too (an application around the chat): still once', async (t) => {
    const c = chat(t);
    const off = globalThis.parleyKit.tapTolerant(document);
    t.after(off);
    slide(c.$('.parley-attach'), 12, 0);
    await settle();
    assert.equal(c.picked.length, 1);
});

test('installed by every chat; the bar\'s buttons take no scroll start; taken off with it', async (t) => {
    const c = chat(t);
    assert.ok(c.root.parleyTaps, 'installed on its root');
    c.handle.destroy();
    assert.equal(c.root.parleyTaps, undefined, 'taken off');
    const css = readFileSync(new URL('../ui/parley-ui.css', import.meta.url), 'utf8');
    assert.match(css, /\.parley \.parley-composer button \{ touch-action: none; \}/);
    assert.match(css, /\.parley :where\(button, \[role="button"\]\) \{ touch-action: manipulation; \}/);
});
