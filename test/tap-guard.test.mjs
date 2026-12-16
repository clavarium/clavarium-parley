/* THE GUARD OF A TAP THAT MOVED A LITTLE (16-12, the owner: « vérifier tout le côté tactile »): every button of the
   chat clicks through the kit's tapTolerant, installed once on its root -- so a bare 'click' is covered by itself.
   What could escape it fails here: a chat mounted without it, or something that acts at the press itself
   (pointerdown, touchstart, touchend) without saying why (tap-ok: ...) or being marked off (tap-exempt). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const UI = new URL('../ui/', import.meta.url);
const read = (name) => readFileSync(new URL(name, UI), 'utf8');
export function unmarkedPresses(source) {
    const lines = source.split('\n'); const out = [];
    lines.forEach((line, i) => {
        if (!/addEventListener\('(pointerdown|touchstart|touchend)'/.test(line)) return;
        const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
        if (!/tap-ok:|tap-exempt|dataset\.tap = 'off'/.test(near)) out.push(`${i + 1}: ${line.trim().slice(0, 120)}`);
    });
    return out;
}

test('the chat installs it on its root, and takes it off with itself', () => {
    const ui = read('parley-ui.js');
    assert.match(ui, /const untaps = globalThis\.parleyKit\?\.tapTolerant\?\.\(root\)/);
    assert.match(ui, /destroy\(\) \{ untaps\(\);/);
    assert.match(read('parley-kit.js'), /globalThis\.parleyKit = \{[^}]*tapTolerant/);
});

test('nothing acts at a press without saying why, in any file of the UI', () => {
    for (const name of readdirSync(UI).filter((n) => n.endsWith('.js'))) assert.deepEqual(unmarkedPresses(read(name)), [], name);
});

test('the guard itself: a new press handler unmarked is caught; one marked is not', () => {
    assert.equal(unmarkedPresses("b.addEventListener('pointerdown', go);").length, 1);
    assert.equal(unmarkedPresses("/* tap-ok: a press outside closes it */\nb.addEventListener('pointerdown', go);").length, 0);
    assert.equal(unmarkedPresses("b.dataset.tap = 'off';\nb.addEventListener('touchstart', go);").length, 0);
});
