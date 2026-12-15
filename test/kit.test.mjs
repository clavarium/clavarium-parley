/* THE KIT (ui/parley-kit.js): one implementation of each small piece, for Parley and for the page around it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakePage, fakeEvent } from './fake-dom.mjs';
import '../ui/parley-kit.js';

const { Switch, StatusDot, STATES, stateOf, InlineConfirm, Segmented } = globalThis.parleyKit;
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

test('a state point: one of seven states, other words taken as their meaning, said when it has a label', (t) => {
    t.after(fakePage());
    assert.deepEqual(STATES, ['problem', 'wait', 'work', 'busy', 'warn', 'ok', 'sleep'], 'the worst first');
    const d = StatusDot({ state: 'waiting', label: 'Waits for you', cls: 'state-dot' });
    assert.equal(d.tagName, 'SPAN');
    assert.ok(d.classList.contains('parley-state-dot') && d.classList.contains('state-dot'), 'the kit\'s class and the page\'s');
    assert.equal(d.dataset.state, 'wait');
    assert.equal(d.getAttribute('aria-label'), 'Waits for you'); assert.equal(d.getAttribute('role'), 'img'); assert.equal(d.getAttribute('title'), 'Waits for you');
    d.set('connecting');
    assert.equal(d.dataset.state, 'busy', 'connecting is the machine preparing, never "waits for you"');
    assert.equal(d.getAttribute('aria-label'), 'Waits for you', 'its label kept unless given another');
    d.set('asleep', '');
    assert.equal(d.dataset.state, 'sleep'); assert.equal(d.getAttribute('aria-hidden'), 'true'); assert.equal(d.hasAttribute('aria-label'), false);
    assert.equal(StatusDot().dataset.state, 'ok');
    const words = { working: 'work', live: 'ok', done: 'ok', failed: 'problem', stopped: 'sleep', ended: 'sleep', building: 'busy', offline: 'warn', nonsense: 'ok', WAIT: 'wait' };
    for (const [w, m] of Object.entries(words)) assert.equal(stateOf(w), m, w);
});

test('one palette: every state has its colour in both themes, each point >= 3:1 on its page, no state colour written by hand', () => {
    const css = file('parley-ui.css');
    const block = (sel) => { const i = css.indexOf(sel); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); };
    const hex = (b, n) => (b.match(new RegExp(`--state-${n}:\\s*(#[0-9a-f]{6})`)) ?? [])[1];
    const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const light = block(':root, .parley[data-theme="light"] {'); const dark = block(':root[data-theme="dark"], .parley[data-theme="dark"] {');
    for (const n of ['ok', 'waits', 'working', 'busy', 'attention', 'problem', 'off']) {
        assert.ok(hex(light, n) && hex(dark, n), n);
        assert.ok(ratio(hex(light, n), '#ffffff') >= 3, `${n} light on white`);
        assert.ok(ratio(hex(dark, n), '#0f1115') >= 3, `${n} dark`);
    }
    assert.notEqual(hex(light, 'waits'), hex(light, 'working'), 'waits and works: two colours');
    assert.notEqual(hex(light, 'busy'), hex(light, 'waits'), 'connecting is not waiting');
    for (const s of ['problem', 'wait', 'work', 'busy', 'warn', 'sleep']) assert.match(css, new RegExp(`\\.parley-state-dot\\[data-state="${s}"\\] \\{[^}]*var\\(--state-`), s);
    for (const sel of ['.parley-status[data-state="working"]::before', '.parley-status[data-state="waiting"]::before', '.parley-status[data-state="done"]::before', '.parley-dots i {'])
        assert.match(block(sel), /var\(--state-/, sel);
    assert.match(file('parley-ui.js'), /StatusDot\(\{ state: row\.fixed/, 'a problem of the machine has the kit\'s point');
});

test('asked in place: the question, Cancel, then the action; Cancel focused; Cancel and Escape put the button back, nothing done', async (t) => {
    t.after(fakePage());
    const told = [];
    const holder = document.createElement('div'); document.body.append(holder);
    const b = document.createElement('button'); b.textContent = 'Delete…'; holder.append(b);
    const ask = InlineConfirm(b, { question: 'Its cards are lost for good.', yes: 'Delete', onYes: () => told.push('yes'), onCancel: () => told.push('cancel') });
    assert.equal(ask.element.getAttribute('role'), 'alertdialog');
    assert.ok(ask.element.classList.contains('parley-confirm'));
    assert.equal(holder.childNodes[0], ask.element, 'in the button\'s place');
    const [q, acts] = ask.element.childNodes;
    assert.equal(q.textContent, 'Its cards are lost for good.');
    assert.deepEqual(acts.childNodes.map((x) => x.textContent), ['Cancel', 'Delete'], 'the way out first, the action last');
    assert.ok(ask.yes.classList.contains('danger'), 'dangerous: red');
    assert.equal(document.activeElement, ask.cancel, 'Cancel has the focus');
    ask.cancel.click();
    assert.equal(holder.childNodes[0], b, 'the button back'); assert.equal(document.activeElement, b);
    assert.deepEqual(told, ['cancel']);
    const again = InlineConfirm(b, { yes: 'Delete', onCancel: () => told.push('escape') });
    const esc = fakeEvent('keydown', { key: 'Escape' });
    again.element.dispatchEvent(esc);
    assert.equal(holder.childNodes[0], b); assert.deepEqual(told, ['cancel', 'escape']);
});

test('asked in place: the action waits for its work, both buttons held meanwhile; not dangerous, primary; in a holder of the page, its ids kept', async (t) => {
    t.after(fakePage());
    let finish; const told = [];
    const b = document.createElement('button'); document.body.append(b);
    const ask = InlineConfirm(b, { yes: 'Restart', danger: false, onYes: () => new Promise((r) => { finish = r; }) });
    assert.ok(ask.yes.classList.contains('primary') && !ask.yes.classList.contains('danger'));
    ask.yes.click();
    assert.equal(ask.yes.disabled, true); assert.equal(ask.cancel.disabled, true);
    finish(); await new Promise((r) => setTimeout(r, 0));
    assert.equal(ask.yes.disabled, false);
    /* A holder of the page: filled, shown, its id kept; Cancel hides it and the focus goes back to what opened it. */
    const box = document.createElement('div'); box.id = 'm-confirm'; box.hidden = true; document.body.append(box);
    const opener = document.createElement('button'); document.body.append(opener);
    const k = InlineConfirm(null, { element: box, opener, question: 'Stop it?', yes: 'Stop', cancel: 'Annuler', ids: { question: 'm-confirm-text', yes: 'm-confirm-yes', cancel: 'm-confirm-no' }, onYes: () => told.push('stop') });
    assert.equal(box.hidden, false); assert.equal(box.id, 'm-confirm');
    assert.equal(box.getAttribute('aria-labelledby'), 'm-confirm-text');
    assert.equal(k.yes.id, 'm-confirm-yes'); assert.equal(k.cancel.id, 'm-confirm-no'); assert.equal(k.cancel.textContent, 'Annuler');
    assert.equal(document.activeElement, k.cancel);
    k.cancel.click();
    assert.equal(box.hidden, true); assert.equal(document.activeElement, opener);
    /* Opened again in the same holder: one answer per press, the old one's cancel not called again. */
    let cancels = 0;
    const k2 = InlineConfirm(null, { element: box, opener, yes: 'Stop', onCancel: () => { cancels += 1; } });
    box.dispatchEvent(fakeEvent('keydown', { key: 'Escape' }));
    assert.equal(cancels, 1); assert.equal(box.hidden, true);
    k2.yes.click(); await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(told, []);
});

test('one confirmation: its look in the style sheet (the way out, then a red outline for danger, room for a finger)', () => {
    const css = file('parley-ui.css');
    assert.match(css, /\.parley-confirm \.parley-confirm-yes\.danger \{[^}]*var\(--state-problem\)/);
    assert.match(css, /@media \(pointer: coarse\) \{ \.parley-confirm button \{ min-height: 44px; \} \}/);
});

test('one of a few, made here: a group, each button its value, the chosen one pressed; a press tells it; set() draws it and tells nobody', (t) => {
    t.after(fakePage());
    const told = [];
    const g = Segmented({ options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System', id: 'th-sys' }], value: 'dark', label: 'Theme', onChange: (v) => told.push(v) });
    assert.equal(g.getAttribute('role'), 'group'); assert.equal(g.getAttribute('aria-label'), 'Theme');
    assert.ok(g.classList.contains('parley-seg'));
    const bs = g.childNodes;
    assert.deepEqual(bs.map((b) => b.dataset.value), ['light', 'dark', 'system']);
    assert.deepEqual(bs.map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
    assert.equal(bs[2].id, 'th-sys'); assert.equal(g.value, 'dark');
    bs[0].click();
    assert.deepEqual(told, ['light']); assert.equal(bs[0].getAttribute('aria-pressed'), 'true'); assert.equal(g.value, 'light');
    g.set('system');
    assert.deepEqual(bs.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true']);
    assert.deepEqual(told, ['light'], 'drawn from outside: nobody told');
    const n = []; const m = Segmented({ options: [{ value: 0, label: 'Off' }, { value: 15, label: '15 min' }], value: 15, onChange: (v) => n.push(v) });
    m.childNodes[0].click();
    assert.deepEqual(n, [0], 'its own value back, a number'); assert.equal(m.value, 0);
});

test('one of a few, taken over: the page\'s group, its ids and buttons kept, its own data key; press: false waits for the page; radio on demand', (t) => {
    t.after(fakePage());
    const g = document.createElement('div'); g.id = 'hide-on';
    for (const [on, text] of [['false', 'Shown'], ['true', 'Hidden']]) { const b = document.createElement('button'); b.dataset.on = on; b.textContent = text; g.append(b); }
    const word = document.createElement('span'); g.prepend(word);
    const told = [];
    const seg = Segmented({ element: g, key: 'on', value: false, press: false, onChange: (v) => told.push(v) });
    assert.equal(seg, g); assert.equal(g.id, 'hide-on');
    const [, shown, hidden] = g.childNodes;
    assert.equal(shown.getAttribute('aria-pressed'), 'true');
    hidden.click();
    assert.deepEqual(told, ['true']);
    assert.equal(hidden.getAttribute('aria-pressed'), 'false', 'press: false -- the page presses it once the server agreed');
    seg.set(true); assert.equal(hidden.getAttribute('aria-pressed'), 'true');
    /* Added later by the page: found at the next set. */
    const late = document.createElement('button'); late.dataset.on = 'maybe'; g.append(late);
    seg.set('maybe'); assert.equal(late.getAttribute('aria-pressed'), 'true');
    const r = Segmented({ options: [{ value: 'set' }, { value: 'raw' }], key: 'm', value: 'set', radio: true });
    assert.equal(r.getAttribute('role'), 'radiogroup');
    assert.deepEqual(r.childNodes.map((b) => [b.dataset.m, b.getAttribute('role'), b.getAttribute('aria-checked')]), [['set', 'radio', 'true'], ['raw', 'radio', 'false']]);
});

test('one of a few, by the keyboard: the arrows move between them (round), Home and End; an arrow chooses nothing', (t) => {
    t.after(fakePage());
    const told = [];
    const g = Segmented({ options: [{ value: 'a' }, { value: 'b' }, { value: 'c' }], value: 'a', onChange: (v) => told.push(v) });
    document.body.append(g);
    const [a, b, c] = g.childNodes;
    const key = (target, k) => { const e = fakeEvent('keydown', { key: k, target }); g.dispatchEvent(e); return e; };
    a.focus();
    assert.equal(key(a, 'ArrowRight').defaultPrevented, true); assert.equal(document.activeElement, b);
    key(b, 'ArrowDown'); assert.equal(document.activeElement, c);
    key(c, 'ArrowRight'); assert.equal(document.activeElement, a, 'round');
    key(a, 'ArrowLeft'); assert.equal(document.activeElement, c);
    key(c, 'Home'); assert.equal(document.activeElement, a);
    key(a, 'End'); assert.equal(document.activeElement, c);
    assert.equal(key(c, 'x').defaultPrevented, false);
    assert.deepEqual(told, [], 'moving is not choosing');
    b.disabled = true; key(a, 'ArrowRight'); assert.equal(document.activeElement, c, 'a disabled one is passed');
});

test('one of a few: its look (joined, the chosen one in the accent; quiet, a pill), its focus seen, room for a finger; the chat menu uses it', () => {
    const css = file('parley-ui.css');
    assert.match(css, /\.parley-seg:not\(\.parley-seg-quiet\) > button:is\(\[aria-pressed="true"\], \[aria-checked="true"\]\) \{[^}]*var\(--parley-seg-on/);
    assert.match(css, /\.parley-seg > button:focus-visible \{[^}]*outline: 2px solid/);
    assert.match(css, /@media \(pointer: coarse\) \{ \.parley-seg > button \{ min-height: 44px; \} \}/);
    const ui = file('parley-ui.js');
    assert.match(ui, /const switcher = Segmented\(/); assert.match(ui, /const waitChoice = Segmented\(/);
    assert.doesNotMatch(ui, /for \(const b of toggles\) b\.setAttribute\('aria-pressed'/);
});
