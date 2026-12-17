/* VOICE CONVERSATION (17-12): a long press on the microphone or the switch of the dictation menu; listen, send with
   `converse`, read the answer, listen again; the end (End, the switch, quiet, noise, the page hidden, the server's
   words); a tap while it reads cuts it, and the next message says where (cut: { after }); the agent told (host, MCP). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakePage, fakeEvent } from './fake-dom.mjs';
import { mount, KEYS, LONG_PRESS_MS, CONVERSE_SILENCE_MS, CONVERSE_START_MS, CONVERSE_LONGEST_MS, CONVERSE_AGAIN_MS } from '../ui/parley-ui.js';
import { texts, Parley } from '../host/parley-host.mjs';
import { CONVERSE, cutNote } from '../server/parley-mcp.mjs';

/* Promises settle; the clock (mocked) does not move. */
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const at = (s) => new Date(Date.UTC(2026, 11, 17, 9, 0, s)).toISOString();
const agent = (id, s, text, kind = 'say') => ({ from: 'agent', id, at: at(s), kind, text });

function chat(t, options = {}) {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse(at(0)) });
    const leave = fakePage();
    const root = document.createElement('div');
    document.body.append(root);
    let messages = options.messages ?? [];
    let answer;
    const sent = []; const readings = []; let on; let opened = 0; let closed = 0;
    const voice = {
        listen: async (handlers) => { on = handlers; opened++; return () => { closed++; }; },
        speak: (text) => { let end; const r = { text, stopped: false, done: new Promise((d) => { end = d; }) }; r.end = () => end(); readings.push(r);
            return { stop: () => { r.stopped = true; end(); }, done: r.done, heard: () => 'Deuxième phrase.' }; },
    };
    const handle = mount(root, { load: async () => ({ messages }), send: async (text, answers, files, extra) => { sent.push({ text, ...(extra ?? {}) }); return answer; },
        words: texts('en'), every: 0, touch: false, voice, onReadAloud: () => {}, ...options, messages: undefined });
    t.after(() => { handle.destroy(); leave(); });
    const $ = (s) => root.querySelector(s);
    const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
    return { root, handle, $, sent, readings, tick, on: () => on, opened: () => opened, closed: () => closed,
        set: (m) => { messages = m; }, answer: (a) => { answer = a; } };
}
/* A long press, as a finger does it: down, held, up, then the click the browser sends. */
async function press(c, ms = LONG_PRESS_MS) {
    const mic = c.$('.parley-mic');
    mic.dispatchEvent(fakeEvent('pointerdown', { button: 0 }));
    await c.tick(ms);
    mic.dispatchEvent(fakeEvent('pointerup', { button: 0 }));
    mic.click();
    await settle();
}

test('the words: every key in both languages, the menu line as approved', () => {
    for (const k of ['converse', 'converse-sub', 'converse-on', 'converse-end', 'converse-turn', 'converse-noise', 'converse-mic']) {
        assert.ok(KEYS.includes(k), k);
        for (const lang of ['en', 'fr']) assert.ok(texts(lang)[k], `${lang} ${k}`);
    }
    assert.equal(texts('fr').converse, 'Conversation à voix haute');
    assert.equal(texts('fr')['converse-on'], 'En conversation');
    assert.equal(texts('fr')['converse-end'], 'Terminer');
});

test('the switch is in the dictation menu, where the page can listen and speak; none without speak', async (t) => {
    const c = chat(t);
    await settle();
    const sw = c.$('.parley-converse-switch');
    assert.ok(c.$('.parley-dictation').contains(sw));
    assert.equal(sw.hidden, false);
    assert.equal(sw.querySelector('.parley-switch-label').textContent, 'Voice conversation');
    c.handle.voice = { listen: async () => () => {} };
    assert.equal(sw.hidden, true, 'no voice.speak: no conversation');
});

test('a long press turns it on (one line, the microphone in its colour, listening); a short one dictates as before', async (t) => {
    const c = chat(t);
    await settle();
    const mic = c.$('.parley-mic');
    /* Short: a plain dictation, no conversation. */
    mic.dispatchEvent(fakeEvent('pointerdown', { button: 0 })); await c.tick(100); mic.dispatchEvent(fakeEvent('pointerup', { button: 0 })); mic.click(); await settle();
    assert.equal(c.handle.listening, true); assert.equal(c.handle.conversing, false); assert.equal(c.$('.parley-converse').hidden, true);
    mic.click(); await settle();
    assert.equal(c.handle.listening, false);
    /* Long: the conversation, and the click after it does not stop it. */
    await press(c);
    assert.equal(c.handle.conversing, true);
    assert.equal(c.handle.listening, true, 'it listens at once');
    assert.equal(c.$('.parley-converse').hidden, false);
    assert.equal(c.$('.parley-converse-on').textContent, 'In conversation');
    assert.equal(mic.dataset.converse, 'on');
    assert.equal(c.$('.parley-converse-switch').getAttribute('aria-checked'), 'true');
    /* End: off, the microphone closed. */
    c.$('.parley-converse-end').click(); await settle();
    assert.equal(c.handle.conversing, false); assert.equal(c.handle.listening, false); assert.equal(c.$('.parley-converse').hidden, true);
});

test('the loop: a turn ends after 2 s of quiet, goes with converse, the answer is read, then it listens again', async (t) => {
    const c = chat(t, { messages: [agent('old', 0, 'An old answer.')] });
    await settle();
    c.$('.parley-converse-switch').click(); await settle();
    assert.equal(c.handle.listening, true);
    c.on().phrase('quel temps demain'); await settle();
    await c.tick(CONVERSE_SILENCE_MS - 10);
    assert.equal(c.sent.length, 0, 'not before the quiet');
    await c.tick(20);
    assert.deepEqual(c.sent.at(-1), { text: 'quel temps demain', via: 'voice', aloud: true, converse: true });
    assert.equal(c.handle.listening, false, 'sent: the microphone closes while the agent answers');
    assert.equal(c.handle.conversing, true);
    c.set([agent('old', 0, 'An old answer.'), agent('n1', 5, 'Demain, il pleut.')]);
    await c.handle.refresh(); await settle();
    assert.deepEqual(c.readings.map((r) => r.text), ['Demain, il pleut.']);
    c.readings[0].end(); await settle();
    assert.equal(c.handle.listening, false, 'not at once: another message may follow');
    await c.tick(CONVERSE_AGAIN_MS);
    assert.equal(c.handle.listening, true, 'its turn again');
    /* "your turn": sent at once, the word taken off. */
    c.on().phrase('et après-demain your turn'); await settle();
    assert.equal(c.sent.at(-1).text, 'et après-demain');
});

test('nobody speaks 8 s after an answer: the conversation ends, nothing sent', async (t) => {
    const c = chat(t);
    await settle();
    await press(c);
    await c.tick(CONVERSE_START_MS);
    assert.equal(c.sent.length, 0);
    assert.equal(c.handle.conversing, false);
    assert.equal(c.handle.listening, false);
});

test('a turn that never stops is the room (a TV): nothing sent, the conversation ends, said in a line', async (t) => {
    const c = chat(t);
    await settle();
    await press(c);
    c.on().state('hearing'); await settle();
    await c.tick(CONVERSE_LONGEST_MS);
    assert.equal(c.sent.length, 0);
    assert.equal(c.handle.conversing, false);
    assert.equal(c.$('.parley-voice-text').textContent, 'Conversation ended: too much noise');
});

test('a tap while it reads CUTS it: the voice stops, it listens, the next message says after what', async (t) => {
    const c = chat(t);
    await settle();
    await press(c);
    c.on().phrase('raconte-moi la journée'); await c.tick(CONVERSE_SILENCE_MS);
    c.set([agent('n1', 5, 'Première phrase. Deuxième phrase. Troisième phrase.')]);
    await c.handle.refresh(); await settle();
    assert.equal(c.readings.length, 1);
    c.$('.parley-mic').click(); await settle();
    assert.equal(c.readings[0].stopped, true, 'the voice stops at once');
    assert.equal(c.handle.listening, true, 'and it listens');
    c.on().phrase('attends, et demain ?'); await c.tick(CONVERSE_SILENCE_MS);
    assert.deepEqual(c.sent.at(-1), { text: 'attends, et demain ?', via: 'voice', aloud: true, converse: true, cut: { after: 'Deuxième phrase.' } });
    /* Said once: the message after it is a plain turn. */
    c.set([agent('n1', 5, 'Première phrase.'), agent('n2', 9, 'Demain, beau temps.')]);
    await c.handle.refresh(); await settle();
    c.readings.at(-1).end(); await settle(); await c.tick(CONVERSE_AGAIN_MS);
    c.on().phrase('merci'); await c.tick(CONVERSE_SILENCE_MS);
    assert.equal(c.sent.at(-1).cut, undefined);
});

test('the server ends it (its end words) -- the answer still read -- or starts it (« on discute »)', async (t) => {
    const c = chat(t);
    await settle();
    await press(c);
    c.answer({ converse: 'ended' });
    c.on().phrase('merci c\'est tout'); await c.tick(CONVERSE_SILENCE_MS);
    assert.equal(c.handle.conversing, false);
    c.set([agent('bye', 5, 'Avec plaisir.')]); await c.handle.refresh(); await settle();
    assert.deepEqual(c.readings.map((r) => r.text), ['Avec plaisir.'], 'its last answer is read');
    c.readings[0].end(); await settle();
    /* Started by the server's words, with "read answers aloud" on: the answer read, then it listens. */
    c.handle.readAloud = true;
    c.answer({ converse: 'on' });
    await c.handle.dictate({ endWords: ['envoie'], silenceMs: 60_000 });
    c.on().phrase('on discute envoie'); await settle();
    assert.equal(c.handle.conversing, true);
    assert.equal(c.handle.listening, false, 'not before the answer');
    c.set([agent('bye', 5, 'Avec plaisir.'), agent('hi', 9, 'On discute. De quoi ?')]); await c.handle.refresh(); await settle();
    assert.deepEqual(c.readings.map((r) => r.text), ['Avec plaisir.', 'On discute. De quoi ?']);
    c.readings.at(-1).end(); await settle(); await c.tick(CONVERSE_AGAIN_MS);
    assert.equal(c.handle.listening, true);
});

test('the page hidden ends it; a reading never runs with the microphone open', async (t) => {
    const c = chat(t);
    await settle();
    await press(c);
    /* An answer comes while it listens and nothing was said: it stops listening, reads, then listens again. */
    c.set([agent('n1', 5, 'Un rappel.')]); await c.handle.refresh(); await settle();
    assert.equal(c.handle.listening, false);
    assert.equal(c.readings.length, 1);
    c.readings[0].end(); await settle(); await c.tick(CONVERSE_AGAIN_MS);
    assert.equal(c.handle.listening, true);
    document.hidden = true; document.dispatchEvent(fakeEvent('visibilitychange')); await settle();
    assert.equal(c.handle.conversing, false);
    assert.equal(c.handle.listening, false);
});

test('the host keeps converse and cut on a dictated message only; the agent is told both', () => {
    const dir = mkdtempSync(join(tmpdir(), 'parley-converse-'));
    try {
        const p = new Parley(dir);
        p.say('en conversation', undefined, [], { via: 'voice', aloud: true, converse: true, cut: { after: 'Deuxième   phrase.' } });
        p.say('tapé', undefined, [], { aloud: true, converse: true, cut: { after: 'x' } });
        p.say('une boîte', undefined, [], { via: 'voice', cut: { after: '' } });
        const lines = readFileSync(join(dir, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.deepEqual(lines.map((m) => [m.text, m.converse ?? null, m.cut ?? null]), [['en conversation', true, { after: 'Deuxième phrase.' }], ['tapé', null, null], ['une boîte', null, { after: '' }]]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    assert.match(CONVERSE, /4 to 6 short sentences/);
    assert.match(cutNote({ cut: { after: 'Deuxième phrase.' } }), /cut your previous answer short after "Deuxième phrase\."/);
    assert.match(cutNote({ cut: { after: '' } }), /Je reprends la suite/);
    assert.equal(cutNote({}), '');
});
