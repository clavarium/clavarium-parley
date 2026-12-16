/* READ ALOUD (16-12): a speaker on each message of the agent, where the application can speak (voice.speak); the
   "Read answers aloud" switch, the application's (one setting, two places); a dictated message sent with `aloud`
   only when it is on; the answers after it read in turn; and the agent told so (host, MCP). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakePage } from './fake-dom.mjs';
import { mount, KEYS } from '../ui/parley-ui.js';
import { texts, Parley } from '../host/parley-host.mjs';
import { ALOUD, DICTATED } from '../server/parley-mcp.mjs';

const settle = () => new Promise((r) => setTimeout(r, 5));
const at = (s) => new Date(Date.UTC(2026, 11, 16, 9, 0, s)).toISOString();

/* A chat whose thread the test sets, a voice that "reads" until told to stop or ended by the test. */
function chat(t, options = {}) {
    const leave = fakePage();
    const root = document.createElement('div');
    document.body.append(root);
    let messages = options.messages ?? [];
    const sent = []; const readings = []; const told = [];
    let on;
    const voice = {
        listen: async (handlers) => { on = handlers; return () => {}; },
        speak: (text) => { let end; const r = { text, stopped: false, done: new Promise((d) => { end = d; }) }; r.end = () => end(); readings.push(r); return { stop: () => { r.stopped = true; end(); }, done: r.done }; },
    };
    const handle = mount(root, { load: async () => ({ messages }), send: async (text, answers, files, extra) => { sent.push({ text, ...(extra ?? {}) }); }, words: texts('en'), every: 0, touch: false,
        voice, onReadAloud: (v) => told.push(v), ...options, messages: undefined });
    t.after(() => { handle.destroy(); leave(); });
    const $ = (s) => root.querySelector(s); const $$ = (s) => [...root.querySelectorAll(s)];
    return { root, handle, $, $$, sent, readings, told, on: () => on, set: (m) => { messages = m; } };
}
const agent = (id, s, text, kind = 'say') => ({ from: 'agent', id, at: at(s), kind, text });

test('the words: every key in both languages', () => {
    for (const k of ['speak', 'speak-stop', 'read-aloud', 'read-aloud-sub']) {
        assert.ok(KEYS.includes(k), k);
        for (const lang of ['en', 'fr']) assert.ok(texts(lang)[k], `${lang} ${k}`);
    }
    assert.equal(texts('fr')['read-aloud'], 'Lire les réponses à voix haute');
});

test('a speaker on each message of the agent: it reads it, a second press stops it; another one takes over', async (t) => {
    const { $$, readings } = chat(t, { messages: [agent('a', 0, 'Bonjour. Voici le plan.'), { from: 'person', id: 'p', at: at(1), kind: 'say', text: 'Merci' }, agent('b', 2, 'Deuxième réponse.'), agent('c', 3, '', 'say')] });
    await settle();
    const speakers = $$('.parley-speak');
    assert.equal(speakers.length, 2, 'the agent\'s messages with words: not the person\'s, not an empty one');
    assert.equal(speakers[0].title, 'Read aloud'); assert.equal(speakers[0].getAttribute('aria-pressed'), 'false');
    speakers[0].click();
    assert.deepEqual(readings.map((r) => r.text), ['Bonjour. Voici le plan.']);
    assert.equal(speakers[0].dataset.speaking, 'true'); assert.equal(speakers[0].title, 'Stop reading');
    speakers[1].click();
    assert.equal(readings[0].stopped, true, 'one reading at a time');
    assert.equal(speakers[0].dataset.speaking, 'false'); assert.equal(speakers[1].dataset.speaking, 'true');
    speakers[1].click();
    assert.equal(readings[1].stopped, true);
    await settle();
    assert.equal(speakers[1].dataset.speaking, 'false');
    /* Read to its end: the button is a speaker again. */
    speakers[0].click(); readings[2].end(); await settle();
    assert.equal(speakers[0].dataset.speaking, 'false');
});

test('no voice.speak: no speaker, no switch', async (t) => {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const handle = mount(root, { load: async () => ({ messages: [agent('a', 0, 'Hello.')] }), send: async () => {}, words: texts('en'), every: 0, touch: false, voice: { listen: async () => () => {} }, onReadAloud: () => {} });
    t.after(() => { handle.destroy(); leave(); });
    await settle();
    assert.equal(root.querySelector('.parley-speak'), null);
    assert.equal(root.querySelector('.parley-read-aloud').hidden, true);
});

test('the switch: in the dictation menu, its choice told, given back by the handle', async (t) => {
    const { $, handle, told } = chat(t, { readAloud: false });
    await settle();
    const sw = $('.parley-read-aloud');
    assert.ok($('.parley-dictation').contains(sw));
    assert.equal(sw.querySelector('.parley-switch-label').textContent, 'Read answers aloud');
    assert.equal(sw.getAttribute('aria-checked'), 'false');
    sw.click();
    assert.deepEqual(told, [true]); assert.equal(handle.readAloud, true); assert.equal(sw.getAttribute('aria-checked'), 'true');
    handle.readAloud = false;
    assert.equal(sw.getAttribute('aria-checked'), 'false', 'changed elsewhere: drawn again');
    assert.deepEqual(told, [true], 'and nobody told');
});

test('aloud: only a dictated message, only with the switch on -- and the answers after it are read, in turn', async (t) => {
    const c = chat(t, { readAloud: true, messages: [agent('old', 0, 'An old answer.')] });
    await settle();
    /* Typed: no aloud. */
    c.$('.parley-box').value = 'typed'; c.$('.parley-box').dispatchEvent({ type: 'input', bubbles: true, isTrusted: true, preventDefault() {}, stopPropagation() {} }); c.$('.parley-send').click(); await settle();
    assert.equal(c.sent.at(-1).aloud, undefined);
    /* Dictated, switch on: aloud. */
    await c.handle.dictate({ endWords: ['envoie'], silenceMs: 60_000 });
    c.on().phrase('quel temps demain envoie'); await settle();
    assert.deepEqual(c.sent.at(-1), { text: 'quel temps demain', via: 'voice', aloud: true });
    assert.equal(c.readings.length, 0, 'nothing read yet: the old answer is not an answer to it');
    c.set([agent('old', 0, 'An old answer.'), agent('n1', 5, 'Demain, il pleut.'), agent('n2', 6, 'Prenez un parapluie.', 'ask')]);
    await c.handle.refresh(); await settle();
    assert.deepEqual(c.readings.map((r) => r.text), ['Demain, il pleut.'], 'the first at once');
    c.readings[0].end(); await settle();
    assert.deepEqual(c.readings.map((r) => r.text), ['Demain, il pleut.', 'Prenez un parapluie.'], 'the next in turn');
    /* Switch off: dictated, no aloud, nothing read. */
    c.$('.parley-read-aloud').click();
    await c.handle.dictate({ endWords: ['envoie'], silenceMs: 60_000 });
    c.on().phrase('et après-demain envoie'); await settle();
    assert.deepEqual(c.sent.at(-1), { text: 'et après-demain', via: 'voice' });
    c.set([agent('n3', 9, 'Beau temps.')]); await c.handle.refresh(); await settle();
    assert.equal(c.readings.length, 2);
});

test('the host keeps aloud on a dictated message only, and the agent is told to answer for the ear', () => {
    const dir = mkdtempSync(join(tmpdir(), 'parley-aloud-'));
    try {
        const p = new Parley(dir);
        p.say('lu à voix haute', undefined, [], { via: 'voice', aloud: true });
        p.say('tapé', undefined, [], { aloud: true });
        p.say('dicté seulement', undefined, [], { via: 'voice' });
        const lines = readFileSync(join(dir, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.deepEqual(lines.map((m) => [m.text, m.via ?? null, m.aloud ?? null]), [['lu à voix haute', 'voice', true], ['tapé', null, null], ['dicté seulement', 'voice', null]]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    assert.match(ALOUD, /read aloud: short sentences/);
    assert.match(readFileSync(new URL('../server/parley-mcp.mjs', import.meta.url), 'utf8'), /m\.aloud === true \? `\$\{DICTATED\}; \$\{ALOUD\}` : DICTATED/);
    assert.ok(DICTATED);
});
