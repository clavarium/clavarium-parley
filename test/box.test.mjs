import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakePage } from './fake-dom.mjs';
import { mount, KEYS, AUTO_SEND_MS, waitFor, levelBars, LEVEL_BARS, LEVEL_DOT } from '../ui/parley-ui.js';
import { texts } from '../host/parley-host.mjs';

const CSS = readFileSync(fileURLToPath(new URL('../ui/parley-ui.css', import.meta.url)), 'utf8');
/* A class whose own rule takes it out of the flow: shown or not, it takes no room. */
const floating = (name) => new RegExp(`(^|\\n)\\.${name} \\{[^}]*position: absolute`).test(CSS);
const settle = () => new Promise((r) => setImmediate(r));

/* What takes room on the page: every element shown, in order, but what is
   inside a button (its own size is its business) and what floats over the page. */
function room(root) {
    const out = [];
    const walk = (node, path) => {
        for (const [i, c] of node.children.entries()) {
            if (c.hidden) continue;
            const name = c.className.split(' ')[0] || c.tagName.toLowerCase();
            if (name && floating(name)) continue;
            out.push(`${path}/${i}:${name}`);
            if (c.tagName !== 'BUTTON') walk(c, `${path}/${i}`);
        }
    };
    walk(root, '');
    return out;
}

function chat(t, options = {}) {
    const leave = fakePage();
    const root = document.createElement('div');
    document.body.append(root);
    const sent = [];
    const kept = []; const waits = [];
    let on;
    let closed = 0;
    let refuse = false;
    const voice = { listen: async (handlers) => { if (refuse) throw new Error('denied'); on = handlers; return () => { closed += 1; }; } };
    const handle = mount(root, { load: async () => ({ messages: [] }), send: async (text) => { sent.push(text); }, words: texts('en'), every: 0, touch: false,
        voice, onAutoSend: (v) => kept.push(v), onAutoSendMs: (ms) => waits.push(ms), ...options });
    t.after(() => { handle.destroy(); leave(); });
    const $ = (s) => root.querySelector(s);
    return { root, handle, sent, kept, waits, $, on: () => on, closed: () => closed, refuse: (v) => { refuse = v; } };
}

test('dictating grows nothing: what the microphone does is said inside the box, and nothing below it takes room', async (t) => {
    /* The microphone kept on after a send here (its own choice): see the test after for the default. */
    const { root, $, on, closed, refuse } = chat(t, { stopOnSend: false });
    const words = texts('en');
    await settle();
    const idle = room(root);
    const form = $('.parley-form');
    const composer = $('.parley-composer');
    assert.equal(root.children.at(-1), composer, 'the box and what goes with it, last, set apart from the thread');
    assert.equal(composer.children.at(-1).className, 'parley-problem', 'under the box, only the line that says a message was not sent');
    assert.deepEqual(composer.children.slice(composer.children.indexOf(form) + 1).filter((c) => !c.hidden), [], 'nothing shown under the box');
    for (const name of ['parley-voice', 'parley-voice-said', 'parley-prefs-menu', 'parley-mic-auto']) assert.ok(floating(name), `${name} floats: it takes no room`);
    assert.equal(root.querySelectorAll('.parley-auto').length, 1);
    assert.ok(!form.contains($('.parley-auto')), 'no "send when I stop" by the box');
    assert.equal($('.parley-box').placeholder, words.placeholder);
    const mic = $('.parley-mic');
    mic.click(); await settle();
    assert.equal(mic.getAttribute('aria-pressed'), 'true');
    assert.equal(mic.title, 'Stop dictation', 'a sign on the button; its words in its title');
    assert.equal(mic.textContent, '', 'no word on the button: the round stop sign says it');
    const voice = $('.parley-voice');
    assert.ok($('.parley-field').contains(voice), 'said on the box\'s frame');
    assert.equal(voice.getAttribute('aria-hidden'), 'true');
    assert.equal($('.parley-voice-said').getAttribute('role'), 'status', 'and told to whoever does not see it');
    assert.equal($('.parley-box').placeholder, words['voice-placeholder'], 'the empty box says to speak');
    assert.deepEqual(room(root), idle, 'listening: nothing took room');
    for (const state of ['calibrating', 'listening', 'hearing', 'transcribing']) {
        on().state(state);
        assert.equal(voice.hidden, false);
        assert.equal(voice.dataset.state, state);
        assert.equal($('.parley-field').dataset.voice, state);
        assert.equal(voice.textContent, words[`voice-${state}`]);
        assert.equal($('.parley-voice-said').textContent, words[`voice-${state}`]);
        assert.equal(mic.dataset.state, state);
        assert.deepEqual(room(root), idle, `${state}: nothing took room`);
    }
    /* Send while a phrase is being written: said in the same place. */
    on().state('hearing');
    $('.parley-send').click();
    assert.equal(voice.textContent, words['voice-wait']);
    assert.deepEqual(room(root), idle);
    on().phrase('hello there'); await settle();
    on().error('The microphone went away.');
    assert.equal(voice.dataset.state, 'error');
    assert.equal(voice.textContent, 'The microphone went away.');
    assert.equal($('.parley-voice-said').textContent, 'The microphone went away.');
    assert.deepEqual(room(root), idle, 'an error: nothing took room');
    mic.click();
    assert.equal(closed(), 1);
    assert.equal(mic.getAttribute('aria-pressed'), 'false');
    assert.equal(voice.hidden, true);
    assert.equal($('.parley-voice-said').textContent, '');
    assert.equal($('.parley-box').placeholder, words.placeholder);
    assert.deepEqual(room(root), idle, 'stopped: as before');
    /* The microphone refused: said in the box, for a while, and nothing moves. */
    refuse(true);
    mic.click(); await settle();
    assert.equal(mic.getAttribute('aria-pressed'), 'false');
    assert.equal(voice.hidden, false);
    assert.equal(voice.dataset.state, 'error');
    assert.equal(voice.textContent, words['voice-off']);
    assert.equal($('.parley-voice-said').textContent, words['voice-off']);
    assert.deepEqual(room(root), idle, 'refused: nothing took room');
});

test('"send when I stop" is a choice of the device, beside the view; the microphone wears a dot while it is on', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { root, handle, sent, kept, waits, $, on } = chat(t);
    const words = texts('en');
    await settle();
    const prefs = $('.parley-prefs');
    assert.ok($('.parley-top').contains(prefs), 'in the header, beside the view');
    assert.equal(prefs.hidden, false);
    const open = $('.parley-prefs-open');
    const menu = $('.parley-prefs-menu');
    const auto = $('.parley-auto');
    assert.equal(open.getAttribute('aria-label'), words.settings);
    assert.equal(menu.hidden, true); assert.equal(open.getAttribute('aria-expanded'), 'false');
    const mic = $('.parley-mic');
    assert.equal(mic.dataset.auto, 'false'); assert.equal(mic.title, words.mic);
    open.click();
    assert.equal(menu.hidden, false); assert.equal(open.getAttribute('aria-expanded'), 'true');
    assert.equal(auto.querySelector('.parley-switch-label').textContent, words['auto-send']);
    assert.equal(auto.querySelector('.parley-switch-off').textContent, words['auto-send-off'], 'what off means, said under it');
    assert.equal(auto.getAttribute('aria-checked'), 'false');
    const before = room(root);
    auto.click();
    assert.equal(auto.getAttribute('aria-checked'), 'true');
    assert.deepEqual(kept, [true], 'told to the application, which keeps it');
    assert.equal(mic.dataset.auto, 'true', 'a dot on the microphone');
    assert.equal(mic.title, `${words.mic} - ${words['auto-on']}`); assert.equal(mic.getAttribute('aria-label'), mic.title);
    assert.deepEqual(room(root), before, 'the menu floats');
    /* Escape, or a press elsewhere, closes the menu. */
    prefs.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, preventDefault() {} });
    assert.equal(menu.hidden, true);
    open.click(); $('.parley-thread').dispatchEvent({ type: 'pointerdown', bubbles: true, preventDefault() {} });
    assert.equal(menu.hidden, true);
    /* On: what is said is sent once the person stopped, unless they speak again. */
    mic.click(); await settle();
    assert.equal(mic.title, `${words['mic-stop']} - ${words['auto-on']}`);
    on().phrase('first part');
    t.mock.timers.tick(AUTO_SEND_MS - 100);
    on().speech();
    t.mock.timers.tick(500);
    assert.deepEqual(sent, [], 'speaking again holds it');
    on().phrase('and the rest.');
    t.mock.timers.tick(AUTO_SEND_MS);
    await settle();
    assert.deepEqual(sent, ['first part and the rest.']);
    /* A longer silence, chosen under the switch: pressed, and told to the application, which keeps it. */
    open.click();
    const five = root.querySelector('.parley-auto-wait').children[1].children.find((b) => b.dataset?.ms === '5000');
    five.click(); assert.equal(five.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(waits, [5000]);
    $('.parley-thread').dispatchEvent({ type: 'pointerdown', bubbles: true, preventDefault() {} });
    /* Off, from the menu, while it listens: nothing goes by itself. */
    open.click(); auto.click();
    assert.deepEqual(kept, [true, false]);
    assert.equal(mic.dataset.auto, 'false');
    on().phrase('kept in the box');
    t.mock.timers.tick(AUTO_SEND_MS * 3);
    await settle();
    assert.deepEqual(sent, ['first part and the rest.']);
    assert.equal($('.parley-box').value, 'kept in the box');
    /* Without a voice, no such choice: the menu keeps the view and the search. */
    handle.voice = null;
    assert.equal($('.parley-dictation').hidden, true); assert.equal(mic.hidden, true);
    assert.equal(prefs.hidden, false);
});

test('"send when I stop" starts as the application kept it', (t) => {
    const { $ } = chat(t, { autoSend: true });
    assert.equal($('.parley-auto').getAttribute('aria-checked'), 'true');
    assert.equal($('.parley-mic').dataset.auto, 'true');
    for (const key of ['auto-send', 'auto-on', 'settings', 'voice-placeholder']) assert.ok(KEYS.includes(key));
});

test('without a voice, neither a microphone nor its choice', (t) => {
    const other = chat(t, { voice: undefined });
    assert.equal(other.$('.parley-dictation').hidden, true);
    assert.equal(other.$('.parley-prefs').hidden, false, 'the one button of settings stays: the view, the search');
    assert.ok(other.$('.parley-prefs-menu').contains(other.$('.parley-views')), 'the view is chosen in it');
    assert.equal(other.$('.parley-mic').hidden, true);
});

/* A tap in a word on a phone: its keyboard takes the word up again (composition, then input). */
const correcting = (box) => {
    const events = [];
    const fire = (type, more = {}) => { const e = { type, bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...more }; box.dispatchEvent(e); events.push(type); };
    globalThis.document.dispatchEvent({ type: 'selectionchange', bubbles: false, preventDefault() {}, stopPropagation() {} });
    fire('compositionstart'); fire('compositionupdate', { data: 'quick' });
    box.value = 'The quikc brown fox'; fire('input', { isComposing: true });
    box.value = 'The quick brown fox'; fire('input', { isComposing: true });
    fire('compositionend', { data: 'quick' }); fire('input');
    return events;
};
const watchHeights = (box) => {
    const set = [];
    const style = box.style;
    box.style = new Proxy(style, { set(o, k, v) { if (k === 'height') set.push(v); o[k] = v; return true; } });
    return set;
};

test('typing and a word taken up again by the keyboard never collapse the box to measure it: a hidden copy is measured, the box set only when its height changes', async (t) => {
    const { root, $ } = chat(t);
    await settle();
    const idle = room(root);
    const box = $('.parley-box');
    const heights = watchHeights(box);
    box.value = 'The quikc brown fox'; box.dispatchEvent({ type: 'input', bubbles: true, preventDefault() {}, stopPropagation() {} });
    correcting(box);
    assert.ok(!heights.includes(''), `never emptied: ${JSON.stringify(heights)}`);
    assert.equal(heights.length, 1, 'set once: the height did not change');
    assert.equal($('.parley-box-mirror').value, 'The quick brown fox', 'measured on its copy');
    assert.equal($('.parley-box-mirror').getAttribute('aria-hidden'), 'true');
    assert.equal(root.querySelectorAll('.parley-box').length, 1, 'one box to write in');
    assert.deepEqual(room(root), idle, 'the copy takes no room');
    assert.match(CSS, /\.parley-box-mirror \{[^}]*visibility: hidden[^}]*height: 0/);
});

test('where the browser sizes a field by its content, the box is sized by the style sheet alone', async (t) => {
    globalThis.CSS = { supports: (property, value) => property === 'field-sizing' && value === 'content' };
    t.after(() => { delete globalThis.CSS; });
    const { $ } = chat(t);
    await settle();
    const box = $('.parley-box');
    const heights = watchHeights(box);
    box.value = 'One\nTwo\nThree'; box.dispatchEvent({ type: 'input', bubbles: true, preventDefault() {}, stopPropagation() {} });
    correcting(box);
    assert.deepEqual(heights, [], 'no height written');
    assert.equal($('.parley-box-mirror'), null, 'no copy needed');
    assert.match(CSS, /\.parley-box \{[^}]*field-sizing: content/);
});

test('a voice box says why it listened, beside its words: kept short, shown to the agent', async () => {
    const { byOf } = await import('../host/parley-host.mjs');
    assert.deepEqual(byOf({ id: 'b1', name: 'Salon', why: 'mot d\'éveil (93 %) ; a coupé sa propre phrase' }), { id: 'b1', name: 'Salon', why: 'mot d\'éveil (93 %) ; a coupé sa propre phrase' });
    assert.deepEqual(byOf({ id: 'b1', name: 'Salon', why: '' }), { id: 'b1', name: 'Salon' });
});

test('the wait before an automatic send: longer after a phrase plainly not over, in any language; a little shorter after a question', () => {
    const fr = texts('fr'); const en = texts('en');
    assert.equal(waitFor('Je pense que.', 3000, fr), 5000, 'a joining word of its language last, a stray full stop after it');
    assert.equal(waitFor('I think that.', 3000, en), 5000);
    assert.equal(waitFor('et puis', 3000, fr), 5000, 'no final mark');
    assert.equal(waitFor('Il fait beau, mais', 3000), 5000, 'no final mark: any language, no list needed');
    assert.equal(waitFor('今日は晴れ、', 3000), 5000, 'another script: a comma last');
    assert.equal(waitFor('今日は晴れです。', 3000), 3000);
    assert.equal(waitFor('Il fait beau.', 3000, fr), 3000);
    assert.equal(waitFor('Tu viens ?', 3000, fr), 2500);
    assert.equal(waitFor('¿Vienes?', 2000), 2000, 'never under 2 s');
});

test('the sound, drawn: a level becomes five bars, newest in the middle, lower at the sides, a dot when quiet', () => {
    assert.equal(LEVEL_BARS, 5);
    assert.deepEqual(levelBars(0), [LEVEL_DOT, LEVEL_DOT, LEVEL_DOT, LEVEL_DOT, LEVEL_DOT], 'silence: flat dots');
    assert.deepEqual(levelBars(1), [0.68, 0.84, 1, 0.84, 0.68], 'full: the middle reaches the top');
    assert.deepEqual(levelBars([1, 0, 0]), [LEVEL_DOT, LEVEL_DOT, 1, LEVEL_DOT, LEVEL_DOT], 'a new sound starts in the middle');
    assert.deepEqual(levelBars([0, 0, 1]), [0.68, LEVEL_DOT, LEVEL_DOT, LEVEL_DOT, 0.68], 'and moves outwards');
    for (const odd of [NaN, -3, undefined, 'x', []]) assert.deepEqual(levelBars(odd), levelBars(0), `${String(odd)}: quiet`);
    assert.deepEqual(levelBars(7), levelBars(1), 'never past the top');
});

test('the bars follow the level the application gives, are decorative, and stop with the microphone', async (t) => {
    const { $, on } = chat(t);
    const frame = () => new Promise((r) => setTimeout(r, 5));
    await settle();
    const voice = $('.parley-voice');
    const bars = [...$('.parley-voice-level').children];
    assert.equal(bars.length, LEVEL_BARS);
    assert.ok(voice.contains($('.parley-voice-level')) && voice.getAttribute('aria-hidden') === 'true', 'inside the label, hidden from screen readers');
    $('.parley-mic').click(); await settle();
    on().state('listening');
    assert.equal(voice.dataset.level, undefined, 'no level told yet: the dot, as before');
    on().level(0); await frame();
    assert.equal(voice.dataset.level, 'on');
    assert.deepEqual(bars.map((b) => b.style.transform), Array(5).fill(`scaleY(${LEVEL_DOT})`), 'quiet: dots');
    on().level(1); await frame();
    assert.equal(bars[2].style.transform, 'scaleY(1)', 'loud: the middle bar is full');
    on().level(0); await frame();
    assert.equal(bars[2].style.transform, `scaleY(${levelBars(0.8)[2]})`, 'and falls slowly');
    assert.equal(bars[1].style.transform, `scaleY(${levelBars(1)[1]})`, 'while the bars beside take the sound before');
    assert.equal($('.parley-voice-said').textContent, texts('en')['voice-listening'], 'the state is still told in words');
    $('.parley-mic').click(); await frame();
    assert.equal(voice.dataset.level, undefined);
    assert.deepEqual(bars.map((b) => b.style.transform), Array(5).fill(''), 'stopped: drawn no more');
    on().level(1); await frame();
    assert.equal(voice.dataset.level, undefined, 'a level after the end changes nothing');
});

test("19-11, the owner: the person's Send turns the microphone off (the default), a phrase being written goes first; an automatic send keeps it on; a choice of the device", async (t) => {
    const told = [];
    const { $, on, closed, sent } = chat(t, { onStopOnSend: (v) => told.push(v) });
    await settle();
    const mic = $('.parley-mic');
    mic.click(); await settle();
    on().phrase('first thing'); await settle();
    $('.parley-send').click(); await settle();
    assert.equal(closed(), 1, 'sent: the microphone off');
    assert.equal(mic.getAttribute('aria-pressed'), 'false');
    assert.ok(sent.includes('first thing'));
    mic.click(); await settle();
    on().state('hearing');
    $('.parley-send').click();
    on().phrase('said while sending'); await settle();
    assert.equal(closed(), 2, 'the phrase being written went first, then the microphone off');
    assert.ok(sent.includes('said while sending'));
    const stop = $('.parley-stop-on-send');
    assert.equal(stop.getAttribute('aria-checked'), 'true');
    stop.click();
    assert.deepEqual(told, [false], 'its choice told to the application');
    mic.click(); await settle();
    on().phrase('kept on'); await settle();
    $('.parley-send').click(); await settle();
    assert.equal(closed(), 2, 'off: the microphone stays on');
    assert.equal(mic.getAttribute('aria-pressed'), 'true');
});

test('no onWake: no wake word switch', async (t) => {
    const { $ } = chat(t);
    await settle();
    assert.equal($('.parley-wake'), null);
});

test('a wake word switch in the dictation menu: drawn only with onWake, its choice told, given back by the handle', async (t) => {
    const words = texts('en');
    const told = [];
    const { $, handle } = chat(t, { wake: true, onWake: (on) => told.push(on) });
    await settle();
    const wake = $('.parley-wake');
    assert.ok($('.parley-dictation').contains(wake), 'under Dictation, with the others');
    assert.equal(wake.querySelector('.parley-switch-label').textContent, words.wake);
    assert.equal(wake.querySelector('.parley-switch-sub').textContent, words['wake-sub']);
    assert.equal(wake.getAttribute('aria-checked'), 'true', 'as given');
    wake.click();
    assert.deepEqual(told, [false]); assert.equal(wake.getAttribute('aria-checked'), 'false'); assert.equal(handle.wake, false);
    handle.wake = true;
    assert.equal(wake.getAttribute('aria-checked'), 'true', 'changed elsewhere: drawn again');
    assert.deepEqual(told, [false], 'and nobody told');
    handle.voice = null;
    assert.equal($('.parley-dictation').hidden, true, 'no dictation: not shown');
    assert.equal(texts('fr').wake, 'Détection du mot-clé');
});

const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('a dictation that ends on its own: its end word sends at once, without the word, and stops the microphone', async (t) => {
    const { $, handle, sent, on, closed } = chat(t, { wake: true, onWake: () => {}, wakeEnd: ['envoie'] });
    await settle();
    assert.equal($('.parley-wake-end').textContent, texts('en')['wake-end'].replace('{words}', 'envoie'), 'named under the switch');
    handle.wakeEnd = ['envoie', 'go']; assert.match($('.parley-wake-end').textContent, /envoie, go/);
    handle.wakeEnd = []; assert.equal($('.parley-wake-end').hidden, true, 'none: no line');
    assert.equal(await handle.dictate({ endWords: ['envoie'], silenceMs: 60_000 }), true);
    on().phrase('rappelle-moi demain');
    await settle();
    assert.deepEqual(sent, [], 'no end word yet');
    on().phrase('Envoie.');
    await settle();
    assert.deepEqual(sent, ['rappelle-moi demain']);
    assert.equal(closed(), 1, 'sent: the microphone off');
    assert.equal($('.parley-mic').getAttribute('aria-pressed'), 'false');
});

test('a dictation that ends on its own: a long quiet sends anyway; "send when I stop" on, the shorter wait', async (t) => {
    const { $, handle, sent, on, closed } = chat(t);
    await settle();
    await handle.dictate({ endWords: ['envoie'], silenceMs: 40 });
    on().phrase('hello there');
    await later(20); assert.deepEqual(sent, []);
    await later(60);
    assert.deepEqual(sent, ['hello there']); assert.equal(closed(), 1);
    /* Nothing said at all: it stops, nothing sent. */
    await handle.dictate({ endWords: ['envoie'], silenceMs: 40 });
    await later(80);
    assert.equal(closed(), 2); assert.deepEqual(sent, ['hello there']);
    /* Auto-send on (3 s and more): the 40 ms quiet still wins. */
    $('.parley-auto').click();
    await handle.dictate({ endWords: [], silenceMs: 40 });
    on().phrase('quick one');
    await later(100);
    assert.deepEqual(sent, ['hello there', 'quick one']);
});

/* WOKEN, AS THE VOICE BOX (16-12): a TV woke a page and what it said was sent. Now the application's check decides,
   the box starts empty, nobody speaking it waits startMs, and it never lasts longer than maxMs. */
test('woken: the check says yes, it is sent; no, what was said stays in the box, not sent, and a line says so', async (t) => {
    const { $, handle, sent, on, closed } = chat(t);
    await settle();
    await handle.dictate({ endWords: ['envoie'], silenceMs: 60_000, check: async () => true });
    on().phrase('rappelle-moi demain envoie');
    await later(10);
    assert.deepEqual(sent, ['rappelle-moi demain']); assert.equal(closed(), 1);
    /* Refused: the string given is the line. */
    await handle.dictate({ endWords: ['envoie'], silenceMs: 60_000, check: async () => 'Not sent: the wake word was not heard' });
    on().phrase('le vol aggravé a été ouvert envoie');
    await later(10);
    assert.deepEqual(sent, ['rappelle-moi demain'], 'nothing more sent');
    assert.equal(closed(), 2, 'the microphone off all the same');
    assert.equal($('.parley-box').value, 'le vol aggravé a été ouvert', 'kept in the box, to send by hand or not');
    assert.equal($('.parley-voice').hidden, false); assert.equal($('.parley-voice').dataset.state, 'error');
    assert.equal($('.parley-voice-said').textContent, 'Not sent: the wake word was not heard');
    /* Typing in the box takes the line away. */
    $('.parley-box').dispatchEvent({ type: 'input', bubbles: true, isTrusted: true, preventDefault() {}, stopPropagation() {} });
    assert.equal($('.parley-voice').hidden, true);
    /* A check that fails is no yes: kept, with the screen's own line. */
    $('.parley-box').value = '';
    await handle.dictate({ endWords: [], silenceMs: 20, check: async () => { throw new Error('offline'); } });
    on().phrase('anything');
    await later(80);
    assert.deepEqual(sent, ['rappelle-moi demain']);
    assert.equal($('.parley-voice-said').textContent, texts('en')['voice-not-sent']);
    assert.equal(texts('fr')['voice-not-sent'], 'Pas envoyé : gardé dans la zone de saisie');
});

test('woken: nothing said, it waits startMs (not silenceMs), stops, and says nothing', async (t) => {
    const { $, handle, sent, closed } = chat(t);
    await settle();
    let asked = 0;
    await handle.dictate({ endWords: [], silenceMs: 20, startMs: 150, check: async () => { asked++; return 'no'; } });
    await later(60);
    assert.equal(closed(), 0, 'still waiting for a first word');
    await later(150);
    assert.equal(closed(), 1); assert.deepEqual(sent, []);
    assert.equal(asked, 0, 'nothing to check'); assert.equal($('.parley-voice').hidden, true, 'and no line');
});

test('woken: never longer than maxMs -- then it ends as on a quiet, through its check', async (t) => {
    const { handle, sent, on, closed } = chat(t);
    await settle();
    await handle.dictate({ endWords: [], silenceMs: 60_000, maxMs: 120, check: async () => true });
    for (let i = 0; i < 4; i++) { on().state('hearing'); on().phrase(`flash ${i}`); await later(20); }
    on().state('hearing');
    assert.equal(closed(), 0);
    await later(150);
    assert.equal(closed(), 1); assert.deepEqual(sent, ['flash 0 flash 1 flash 2 flash 3']);
});

test('woken: a draft in the box is set aside, never sent with it, and given back', async (t) => {
    const { $, handle, sent, on } = chat(t);
    await settle();
    const box = $('.parley-box');
    box.value = 'my half-written draft';
    await handle.dictate({ endWords: ['envoie'], silenceMs: 60_000, check: async () => true });
    assert.equal(box.value, '', 'the dictation starts from an empty box');
    on().phrase('quelle heure est-il envoie');
    await later(10);
    assert.deepEqual(sent, ['quelle heure est-il']);
    assert.equal(box.value, 'my half-written draft', 'given back');
    /* Refused: the draft first, what was said under it, nothing sent. */
    await handle.dictate({ endWords: ['envoie'], silenceMs: 60_000, check: async () => 'no' });
    on().phrase('la météo de demain envoie');
    await later(10);
    assert.deepEqual(sent, ['quelle heure est-il']);
    assert.equal(box.value, 'my half-written draft\nla météo de demain');
    /* Stopped by hand: the draft back, nothing sent. */
    box.value = 'draft two';
    await handle.dictate({ endWords: [], silenceMs: 60_000, check: async () => true });
    on().phrase('half a sentence');
    $('.parley-mic').click(); await settle();
    assert.deepEqual(sent, ['quelle heure est-il']);
    assert.equal(box.value, 'draft two\nhalf a sentence');
});

test('started by hand: no end word, no long quiet -- as before', async (t) => {
    const { $, sent, on, closed } = chat(t, { wake: true, onWake: () => {} });
    await settle();
    $('.parley-mic').click(); await settle();
    on().phrase('hello envoie');
    await later(60);
    assert.deepEqual(sent, []); assert.equal(closed(), 0);
    assert.equal($('.parley-box').value, 'hello envoie');
});
