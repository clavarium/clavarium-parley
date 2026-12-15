/* THE KIT (ui/parley-kit.js): one implementation of each small piece, for Parley and for the page around it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakePage } from './fake-dom.mjs';
import '../ui/parley-kit.js';

const { Switch } = globalThis.parleyKit;
const file = (name) => readFileSync(fileURLToPath(new URL(`../ui/${name}`, import.meta.url)), 'utf8');

test('a switch: role=switch and aria-checked, its name said, a press tells the new state; set() draws it and tells nobody', (t) => {
    t.after(fakePage());
    const told = [];
    const s = Switch({ label: 'Hidden from the list', onChange: (on) => told.push(on) });
    assert.equal(s.tagName, 'BUTTON'); assert.equal(s.type, 'button');
    assert.equal(s.getAttribute('role'), 'switch');
    assert.equal(s.getAttribute('aria-checked'), 'false');
    assert.equal(s.getAttribute('aria-label'), 'Hidden from the list', 'no words drawn: its name is said');
    assert.ok(s.querySelector('.parley-switch-track'), 'one track, its knob drawn by the style sheet');
    assert.equal(s.checked, false);
    s.click();
    assert.equal(s.getAttribute('aria-checked'), 'true'); assert.equal(s.checked, true);
    assert.deepEqual(told, [true]);
    s.set(false); s.checked = true;
    assert.equal(s.getAttribute('aria-checked'), 'true');
    assert.deepEqual(told, [true], 'drawn again from outside: nobody told');
    s.click();
    assert.deepEqual(told, [true, false]);
});

test('a switch with its words: the name, a line under it, and what off means shown only while off', (t) => {
    t.after(fakePage());
    const s = Switch({ label: 'Send when I stop', sub: 'This device only', offSub: 'Off: it waits for Send.', on: true });
    assert.equal(s.getAttribute('aria-label'), null, 'its words are its name');
    assert.equal(s.querySelector('.parley-switch-label').textContent, 'Send when I stop');
    assert.equal(s.querySelectorAll('.parley-switch-sub').length, 2);
    const off = s.querySelector('.parley-switch-off');
    assert.equal(off.textContent, 'Off: it waits for Send.');
    assert.equal(off.hidden, true, 'on: what off means is not said');
    s.click();
    assert.equal(off.hidden, false);
});

test('a switch that cannot be pressed stays as it is; one made from a button of the page keeps its id and classes', (t) => {
    t.after(fakePage());
    const told = [];
    const s = Switch({ disabled: true, onChange: (on) => told.push(on) });
    s.click();
    assert.equal(s.getAttribute('aria-checked'), 'false'); assert.deepEqual(told, []);
    const page = document.createElement('button'); page.id = 'wake-on'; page.className = 'mine';
    const made = Switch({ element: page, on: true, cls: 'other' });
    assert.equal(made, page); assert.equal(made.id, 'wake-on');
    assert.deepEqual(made.className.split(' ').sort(), ['mine', 'other', 'parley-switch']);
    assert.equal(made.getAttribute('aria-checked'), 'true');
});

test('one look: green when yes, a visible focus, room for a finger; loaded twice, the first one kept', () => {
    const css = file('parley-ui.css');
    assert.match(css, /--parley-sw-on: var\(--parley-switch-on, var\(--parley-ok/);
    assert.match(css, /\.parley-switch\[aria-checked="true"\] > \.parley-switch-track::after \{[^}]*left: 18px; background: var\(--parley-sw-on\)/);
    assert.match(css, /button\.parley-switch:focus-visible \{ outline: 2px solid/);
    assert.match(css, /@media \(pointer: coarse\) \{ button\.parley-switch \{ min-height: 44px; \} \}/);
    const kit = globalThis.parleyKit;
    new Function(file('parley-kit.js'))();
    assert.equal(globalThis.parleyKit, kit);
    assert.doesNotMatch(file('parley-kit.js'), /^\s*(import|export)\b/m, 'a plain script: a page loads it with <script src>');
});

test('every yes / no of the chat menu is the kit\'s switch: no second switch drawn by hand', () => {
    const ui = file('parley-ui.js');
    for (const cls of ['parley-auto', 'parley-stop-on-send', 'parley-wake']) assert.ok(new RegExp(`= Switch\\(\\{[^\\n]*cls: '${cls}'`).test(ui), cls);
    assert.ok(!/aria-pressed="true"\]::after \{[^}]*translateX/.test(file('parley-ui.css')), 'no knob of its own');
});
