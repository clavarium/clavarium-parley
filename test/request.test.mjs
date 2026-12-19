/* A REQUEST, AS A CARD (0.17.68): an act of the application's that waits for the person, said as
 * what will happen. Folded, unfolded in place, everything in a sheet; irreversible (amber edge,
 * the newest unfolded, a hold with Undo); several at once one block; decided, one line. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakePage } from './fake-dom.mjs';
import { mount, view, requestOf, requestCard, requestBlock, lineText, KEYS, REQUEST_BATCH_MS, REQUEST_QUOTE_MAX } from '../ui/parley-ui.js';
import { texts } from '../host/parley-host.mjs';

const settle = () => new Promise((r) => setTimeout(r, 5));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (m, s = 0) => new Date(Date.UTC(2030, 0, 1, 9, m, s)).toISOString();
const en = texts('en');
const mail = (id, more = {}) => ({
    kind: 'mail', title: `Send “Quote ${id}” to sales@example.com`, sub: 'Work mailbox · 8 lines · 1 attachment',
    facts: [['To', [{ text: 'sales@example.com', ext: true }]], ['Cc', ['books@example.org']], ['Joined', 'plan.pdf (240 KB)']],
    quote: 'Hello,\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nthe last line', why: 'you asked for it',
    yes: { id: `allow:${id}`, label: 'Send' }, no: { id: `deny:${id}`, label: 'Refuse' }, ...more,
});
const line = (id, m, request) => ({ from: 'system', id, at: at(m), text: `mail.send ${id}`, level: 'needs-you', tone: 'warn', topic: 'Demande', actions: [], request });

test('requestOf keeps what is known, bounded; a request without a title is none', () => {
    assert.equal(requestOf(null), null);
    assert.equal(requestOf({ kind: 'mail' }), null);
    const r = requestOf({ ...mail('a'), kind: 'nonsense', facts: [['To', [{ text: 'x@example.com', ext: true }, 7]], ['', ''], 'odd'], hold: 99, yes: { id: 'allow:a', label: '' }, state: { decision: 'maybe' } });
    assert.equal(r.kind, 'other');
    assert.deepEqual(r.facts, [{ label: 'To', chips: [{ text: 'x@example.com', ext: true }] }]);
    assert.equal(r.hold, 10, 'the hold is at most ten seconds');
    assert.equal(r.yes, null, 'a button without words is none');
    assert.equal(r.state.decision, 'ended');
    assert.deepEqual(requestOf(r), r, 'what it gives, it takes back the same');
});

test('view: a request rides its line; those within a minute are one block; the newest irreversible comes unfolded', () => {
    const messages = [
        line('l1', 0, mail('a')),
        line('l2', 5, mail('b', { irreversible: true })),
        line('l3', 30, mail('c', { irreversible: true })),
        { ...line('l4', 30, mail('d')), at: new Date(Date.parse(at(30)) + REQUEST_BATCH_MS - 1000).toISOString() },
        { from: 'system', id: 'l5', at: at(40), text: 'A plain line', level: 'needs-you', actions: [] },
    ];
    const v = view({ messages }, { words: en });
    const rows = v.rows.filter((r) => r.type !== 'day' && r.type !== 'gap');
    assert.equal(rows[0].request.title, 'Send “Quote a” to sales@example.com');
    assert.equal(rows[0].open, false, 'a reversible one stays folded');
    assert.equal(rows[1].open, false, 'an older irreversible one, alone, folded: only the newest unfolds');
    assert.equal(rows[2].type, 'requests', 'two within a minute: one block');
    assert.deepEqual(rows[2].lines.map((l) => l.id), ['l3', 'l4']);
    assert.equal(rows[3].request, null, 'a line without a request is a line');
    const alone = view({ messages: [line('l1', 0, mail('a', { irreversible: true })), line('l2', 9, mail('b'))] }, { words: en }).rows.filter((r) => r.request);
    assert.equal(alone[0].open, true, 'the newest irreversible one still waiting is unfolded');
    const decided = view({ messages: [line('l1', 0, mail('a', { irreversible: true, state: { decision: 'yes' } }))] }, { words: en }).rows.find((r) => r.request);
    assert.equal(decided.open, false, 'decided: nothing to unfold');
    const mixed = view({ messages: [line('l1', 0, mail('a', { state: { decision: 'no' } })), line('l2', 0, mail('b'))] }, { words: en }).rows.filter((r) => r.type !== 'day');
    assert.deepEqual(mixed.map((r) => r.type), ['message', 'message'], 'a decided one is not in a block: its own line');
});

test('the card in the thread: folded, unfolded by its head, everything in a sheet; its buttons reach the application', async (t) => {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const acted = [];
    const handle = mount(root, { load: async () => ({ messages: [line('l1', 0, mail('a'))] }), send: async () => {}, words: en, every: 0, touch: false, act: (id) => acted.push(id) });
    t.after(() => { try { handle.destroy(); } catch { /* gone */ } leave(); });
    await settle(); await settle();
    const card = root.querySelector('.parley-request');
    assert.ok(card, 'a card, not a grey line');
    assert.equal(root.querySelector('.parley-system'), null);
    assert.equal(card.querySelector('.parley-request-title').textContent, 'Send “Quote a” to sales@example.com?', 'said as a question (16-12)');
    assert.equal(card.querySelector('.parley-request-sub').textContent, 'Work mailbox · 8 lines · 1 attachment');
    const head = card.querySelector('.parley-request-head');
    assert.equal(head.getAttribute('aria-expanded'), 'false');
    assert.equal(card.querySelector('.parley-request-body'), null, 'folded: no body');
    assert.equal(card.querySelector('.parley-request-yes').textContent, 'Yes, send', 'the button says the act, as a yes');
    head.click();
    assert.equal(card.querySelector('.parley-request-head').getAttribute('aria-expanded'), 'true');
    const body = card.querySelector('.parley-request-body');
    assert.ok(body.textContent.includes('sales@example.com · outside'), 'someone outside is said so');
    const quote = card.querySelector('.parley-request-quote');
    assert.equal(quote.dataset.clip, 'true');
    assert.ok(!quote.textContent.includes('the last line'), 'unfolded: its first lines only');
    assert.ok(body.textContent.includes('Why: you asked for it'));
    /* See all: a sheet over the page, its whole text, the same buttons. */
    card.querySelector('.parley-request-all').click();
    const sheet = root.querySelector('.parley-request-sheet');
    assert.ok(sheet, 'See all opens a sheet');
    assert.equal(sheet.getAttribute('role'), 'dialog');
    assert.ok(sheet.querySelector('.parley-request-quote').textContent.includes('the last line'), 'the sheet has all of it');
    sheet.querySelector('.parley-request-close').click();
    assert.equal(root.querySelector('.parley-request-sheet'), null, 'Close closes it');
    /* Refuse: the application is told at once, the buttons go off while it answers. */
    card.querySelector('.parley-request-no').click();
    assert.deepEqual(acted, ['deny:a']);
    assert.equal(root.querySelector('.parley-request-yes').disabled, true);
});

test('irreversible: amber edge, unfolded, its act held a moment with Undo; undone, nothing goes; else it goes', async (t) => {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const acted = [];
    const handle = mount(root, { load: async () => ({ messages: [line('l1', 0, mail('h', { irreversible: true, risk: ['Goes outside your domain'], hold: 0.05 }))] }), send: async () => {}, words: en, every: 0, touch: false, act: (id) => acted.push(id) });
    t.after(() => { try { handle.destroy(); } catch { /* gone */ } leave(); });
    await settle(); await settle();
    const card = root.querySelector('.parley-request');
    assert.equal(card.dataset.irreversible, 'true');
    assert.equal(card.dataset.open, 'true', 'the newest irreversible one arrives unfolded');
    assert.ok(card.querySelector('.parley-request-risk').textContent.includes('Goes outside your domain'));
    card.querySelector('.parley-request-yes').click();
    assert.ok(card.querySelector('.parley-request-hold'), 'held: its time running, and Undo');
    assert.equal(card.querySelector('.parley-request-hold-text').textContent, 'Send in a moment');
    card.querySelector('.parley-request-undo').click();
    assert.equal(card.querySelector('.parley-request-hold'), null, 'undone');
    await wait(80);
    assert.deepEqual(acted, [], 'nothing went');
    card.querySelector('.parley-request-yes').click();
    await wait(80);
    assert.deepEqual(acted, ['allow:h'], 'once its time ran out, it went');
});

test('other ways to accept wait behind "⋯", and are held as the act is', async () => {
    const leave = fakePage();
    try {
        const acted = [];
        const card = requestCard(mail('o', { others: [{ id: 'always:o', label: 'Always allow sales@example.com' }], hold: 0.03 }), { words: en, act: (id) => acted.push(id) });
        document.body.append(card);
        assert.equal(card.querySelector('.parley-request-others').hidden, true, 'not in sight at first');
        card.querySelector('.parley-request-dots').click();
        assert.equal(card.querySelector('.parley-request-others').hidden, false);
        card.querySelector('.parley-request-other').click();
        assert.equal(card.querySelector('.parley-request-hold-text').textContent, 'Always allow sales@example.com in a moment');
        await wait(60);
        assert.deepEqual(acted, ['always:o']);
    } finally { leave(); }
});

test('several at once: one block, a line each; Accept covers only the reversible ones; Refuse all refuses all', async () => {
    const leave = fakePage();
    try {
        const acted = [];
        const ctx = { act: (id) => acted.push(id), words: en, key: 'blk' };
        const list = [mail('p'), { ...mail('q'), kind: 'contacts', title: 'Add Ann Example' }, mail('r', { irreversible: true, kind: 'files', title: 'Delete drafts/old' })];
        const block = requestBlock(list, ctx); document.body.append(block);
        assert.equal(block.querySelector('.parley-requests-head').textContent, '3 permissions asked');
        assert.equal(block.querySelectorAll('.parley-requests-line').length, 3);
        assert.equal(block.querySelectorAll('.parley-requests-tag').length, 1, 'the irreversible one says so');
        const yes = block.querySelector('.parley-request-yes');
        assert.equal(yes.textContent, 'Allow the other 2');
        yes.click();
        assert.deepEqual(acted, ['allow:p', 'allow:q'], 'the irreversible one is decided alone');
        /* "See" unfolds one in the block. */
        block.querySelectorAll('.parley-requests-see')[0].click();
        assert.equal(block.querySelector('.parley-request').dataset.open, 'true');
        const other = requestBlock([mail('s'), mail('u')], { ...ctx, key: 'blk2' }); document.body.append(other);
        assert.equal(other.querySelector('.parley-request-yes').textContent, 'Allow all', 'none irreversible: all of them');
        other.querySelector('.parley-request-no').click();
        assert.deepEqual(acted.slice(2), ['deny:s', 'deny:u']);
    } finally { leave(); }
});

test('decided: one line, its mark and its time; no buttons. The same card stands alone, outside the thread', () => {
    const leave = fakePage();
    try {
        const yes = requestCard(mail('d', { state: { decision: 'yes', at: at(1) } }), { words: en, act: () => {} });
        assert.equal(yes.dataset.state, 'yes');
        assert.equal(yes.querySelector('.parley-request-mark').textContent, '✓');
        assert.equal(yes.querySelector('.parley-request-done-text').textContent, 'Allowed · Send “Quote d” to sales@example.com');
        assert.ok(yes.querySelector('.parley-request-time'));
        assert.equal(yes.querySelector('button'), null);
        const no = requestCard(mail('e', { state: { decision: 'no' } }), { words: en });
        assert.equal(no.querySelector('.parley-request-done-text').textContent, 'Refused · Send “Quote e” to sales@example.com');
        /* Without act: shown, nothing to press but See all. */
        const look = requestCard(mail('f'), { words: en });
        assert.equal(look.querySelector('.parley-request-yes'), null);
        assert.ok(look.querySelector('.parley-request-all'));
    } finally { leave(); }
});

test('its words are in both dictionaries', () => {
    const fr = texts('fr');
    for (const key of KEYS.filter((k) => k.startsWith('request-') || k.startsWith('req-'))) { assert.ok(Object.hasOwn(en, key), key); assert.ok(Object.hasOwn(fr, key), key); }
    assert.equal(texts('fr')['request-see-all'], 'Tout voir');
});

/* 0.17.70: the application gives words and values, each screen says them in its own language. */
const keyed = (id) => ({
    kind: 'calendar', title: { k: 'req-cal-move', v: { name: { k: 'req-quoted', v: { text: 'Project' } }, when: { at: '2030-11-12T15:00', end: '2030-11-12T16:00' } } },
    sub: ['Work calendar', { k: 'req-was', v: { when: { at: '2030-11-08T10:00', end: '2030-11-08T11:00' } } }, { k: 'req-guests-told', v: { count: 3 } }],
    risk: [{ k: 'req-risk-outside' }],
    facts: [[{ k: 'req-fact-to' }, [{ text: 'sales@example.com', ext: true }]], [{ k: 'req-fact-joined' }, { list: [{ k: 'req-file-size', v: { name: 'plan.pdf', size: { k: 'req-size-mb', v: { n: 1.5 } } } }, 'notes.txt'] }]],
    before: [{ at: '2030-11-08T10:00', end: '2030-11-08T11:00' }, 'Room 2'], after: [{ at: '2030-11-12T15:00', end: '2030-11-12T16:00' }, 'Room 2'],
    yes: { id: `allow:${id}`, label: { k: 'req-yes-move' } }, no: { id: `deny:${id}`, label: { k: 'req-no' } },
    others: [{ id: `always:${id}`, label: { k: 'req-always', v: { what: 'drafts/' } } }],
});

test('a card from keys: said in English, and in French with French days and numbers', () => {
    const leave = fakePage();
    try {
        const r = requestOf(keyed('k1'), { words: en, locale: 'en-GB' });
        assert.equal(r.title, 'Move “Project” to Tue 12 Nov · 15:00–16:00');
        assert.equal(r.sub, 'Work calendar · was Fri 8 Nov · 10:00–11:00 · 3 guests told');
        assert.deepEqual(r.risk, ['Goes outside your domain']);
        assert.deepEqual(r.facts, [{ label: 'To', chips: [{ text: 'sales@example.com', ext: true }] }, { label: 'Joined', text: 'plan.pdf (1.5 MB), notes.txt' }]);
        assert.deepEqual([r.yes.label, r.no.label, r.others[0].label], ['Move', 'No', 'Always allow drafts/']);
        assert.deepEqual(requestOf(r), r, 'once said, it is plain text: taken back the same');
        const fr = texts('fr');
        const card = requestCard(keyed('k2'), { words: fr, act: () => {}, open: true });
        assert.equal(card.querySelector('.parley-request-title').textContent, 'Déplacer « Project » au mar. 12 nov. · 15:00–16:00 ?');
        assert.equal(card.querySelector('.parley-request-sub').textContent, 'Work calendar · avant : ven. 8 nov. · 10:00–11:00 · 3 invités prévenus');
        assert.equal(card.querySelector('.parley-request-risk').textContent, 'Part hors de votre domaine');
        assert.equal(card.querySelector('.parley-request-yes').textContent, 'Oui, déplacer');
        assert.equal(card.querySelector('.parley-request-no').textContent, 'Non');
        assert.equal(card.querySelector('.parley-request-all').textContent, 'Tout voir');
        const dts = [...card.querySelector('.parley-request-facts').children].filter((d) => d.tagName === 'DT').map((d) => d.textContent);
        assert.deepEqual(dts, ['À', 'Pièces jointes']);
        assert.ok(card.querySelector('.parley-request-facts').textContent.includes('plan.pdf (1,5 Mo), notes.txt'), 'a French number, a French unit');
        assert.ok(card.querySelector('.parley-request-was').textContent.includes('ven. 8 nov. · 10:00–11:00'));
        /* One count: its own word. */
        assert.equal(requestOf({ title: { k: 'req-guests-told-one', v: { count: 1 } } }, { words: fr }).title, '1 invité prévenu');
    } finally { leave(); }
});

test('a plain-text card, as older lines hold it, is drawn as it is in any language', () => {
    const leave = fakePage();
    try {
        const fr = texts('fr');
        const card = requestCard(mail('p'), { words: fr, act: () => {} });
        assert.equal(card.querySelector('.parley-request-title').textContent, 'Send “Quote p” to sales@example.com ?');
        assert.equal(card.querySelector('.parley-request-sub').textContent, 'Work mailbox · 8 lines · 1 attachment');
        assert.equal(card.querySelector('.parley-request-yes').textContent, 'Oui, envoyer', 'an older card’s English verb, in the screen’s words');
        assert.equal(card.querySelector('.parley-request-all').textContent, 'Tout voir', 'the screen’s own words in its language');
        assert.deepEqual(requestOf(mail('p'), { words: fr }), requestOf(mail('p')), 'plain text: words change nothing');
    } finally { leave(); }
});

test('days and times in the locale: French, English, a day without a time, a date that is not one', () => {
    const fr = texts('fr');
    const say = (when, words = fr, locale) => requestOf({ title: { k: 'req-leaves', v: { when } } }, { words, locale }).title;
    assert.equal(say({ at: '2030-01-10T09:05', end: '2030-01-10T10:30' }), 'jeu. 10 janv. · 09:05–10:30 (attend dans Brouillons)');
    assert.equal(say({ at: '2030-01-10' }), 'jeu. 10 janv. (attend dans Brouillons)');
    assert.equal(say({ at: '2030-01-10T23:30:00Z' }, fr, 'fr-FR'), 'jeu. 10 janv. · 23:30 (attend dans Brouillons)', 'the time as given: no zone moves it to another day');
    assert.equal(say({ at: '2030-01-10T15:00' }, en, 'en-GB'), 'Thu 10 Jan · 15:00 (waits in Drafts)');
    assert.equal(say({ at: 'Tomorrow' }, en), 'Tomorrow (waits in Drafts)');
    /* Through the thread: view says them with its words and locale. */
    const v = view({ messages: [line('l1', 0, keyed('k3'))] }, { words: fr, locale: 'fr-FR' });
    assert.equal(v.rows.find((r) => r.request).request.title, 'Déplacer « Project » au mar. 12 nov. · 15:00–16:00');
});

/* 0.17.71: the application's own lines (a request accepted, done, failed; later news) from words too. */
const said = (id, m, text, more = {}) => ({ from: 'system', id, at: at(m), text, level: 'needs-you', tone: 'warn', actions: [], ...more });
const failed = { k: 'line-failed', v: { verb: 'mail.send', reason: 'the server refused it' }, t: 'Failed: mail.send — the server refused it' };
const bounced = { k: 'line-notice', v: { head: { k: 'notice-mail-bounced', t: 'Mail came back' }, target: 'Work mail', text: 'No such mailbox.' }, t: 'Mail came back (Work mail): No such mailbox.' };

test('a line from keys: said in English and in French, its topic too', async () => {
    const lines = [said('a', 0, failed, { topic: { k: 'line-topic-request', t: 'Request' } }), said('b', 1, bounced, { topic: { k: 'line-topic-notice', t: 'Later news' } })];
    const fr = texts('fr');
    const rows = (words, locale) => view({ messages: lines }, { words, locale, detailed: true }).rows.filter((r) => r.from === 'system');
    assert.deepEqual(rows(en).map((r) => [r.text, r.topic]), [['Failed: mail.send — the server refused it', 'Request'], ['Mail came back (Work mail): No such mailbox.', 'Later news']]);
    assert.deepEqual(rows(fr, 'fr-FR').map((r) => [r.text, r.topic]), [['Échec : mail.send — the server refused it', 'Demande'], ['Mail revenu (Work mail) : No such mailbox.', 'Nouvelles']]);
    assert.equal(lineText({ k: 'line-accepted', v: { verb: 'calendar.move' } }, { words: fr }), 'Accepté : calendar.move — en cours');
    assert.equal(lineText({ k: 'line-done', v: { verb: 'mail.send' } }, { words: en }), 'Done: mail.send');
    const leave = fakePage();
    try {
        const root = document.createElement('div'); document.body.append(root);
        const handle = mount(root, { load: async () => ({ messages: lines }), send: async () => {}, words: fr, every: 0, touch: false, detailed: true });
        await settle();
        const shown = [...root.querySelectorAll('.parley-system-text')].map((n) => n.textContent);
        assert.ok(shown.includes('Échec : mail.send — the server refused it'), shown.join(' | '));
        assert.ok(shown.includes('Mail revenu (Work mail) : No such mailbox.'), shown.join(' | '));
        handle.destroy?.();
    } finally { leave(); }
});

test('a plain line is shown as it is; a word this screen does not know, its English fallback', () => {
    const fr = texts('fr');
    const v = view({ messages: [said('p', 0, 'Done: mail.send', { topic: 'Demande' })] }, { words: fr, detailed: true });
    const row = v.rows.find((r) => r.from === 'system');
    assert.equal(row.text, 'Done: mail.send');
    assert.equal(row.topic, 'Demande');
    assert.equal(lineText('Plain text', { words: fr }), 'Plain text');
    assert.equal(lineText({ k: 'line-from-the-future', v: { verb: 'x' }, t: 'Something new: x' }, { words: fr }), 'Something new: x');
    assert.equal(lineText({ k: 'line-done', v: { verb: 'x' }, t: 'Done: x' }), 'Done: x', 'no words at all: the English fallback');
    assert.equal(lineText({ k: 'notice-mail-delayed' }, { words: fr }), 'Mail retardé');
});

test('the words of the lines are in both dictionaries', () => {
    const fr = texts('fr');
    for (const key of KEYS.filter((k) => k.startsWith('line-') || k.startsWith('notice-'))) {
        assert.ok(Object.hasOwn(en, key), key); assert.ok(Object.hasOwn(fr, key), key);
        if (!/^line-notice/.test(key)) assert.notEqual(fr[key], en[key], `${key} is said in French`);
    }
});

test('a long mail on a request is kept whole, up to its bound (06-11: cut at 600, its end could not be read)', () => {
    const text = `${'Une ligne assez longue pour un vrai mail.\n'.repeat(150)}La fin.`;
    assert.ok(requestOf({ id: 'q', title: 'Send', quote: text }).quote.endsWith('La fin.'));
    assert.equal(requestOf({ id: 'q', title: 'Send', quote: 'z'.repeat(REQUEST_QUOTE_MAX + 50) }).quote.length, REQUEST_QUOTE_MAX);
});

/* #455: AN AUTONOMY FOR A WHILE -- its lines to untick, a shorter time, never in Accept all; running, a bar
   above the thread with its time left, its count and Stop. */
const lease = (id, more = {}) => ({
    kind: 'lease', title: { k: 'req-lease', v: { minutes: 45 } }, sub: [{ k: 'req-lease-actions', v: { count: 120, cap: 180 } }], why: 'Sort the invoices',
    lease: { lines: ['Mail pro · move, flag · Invoices', 'GitHub · create_issue'], minutes: [15, 30, 45] }, irreversible: true,
    yes: { id: `allow:${id}`, label: { k: 'req-yes-accept' } }, no: { id: `deny:${id}`, label: { k: 'req-no' } }, ...more,
});

test('an autonomy: its lines ticked at first, some unticked, a shorter time; Accept gives what was kept', () => {
    const leave = fakePage();
    try {
        const acted = [];
        const card = requestCard(lease('L1'), { words: texts('fr'), act: (id, choice) => acted.push([id, choice]) });
        document.body.append(card);
        assert.equal(card.dataset.kind, 'lease');
        assert.equal(card.querySelector('.parley-request-title').textContent, '45 min d\'autonomie ?');
        assert.equal(card.querySelector('.parley-request-sub').textContent, 'environ 120 actions, 180 au plus');
        const ticks = () => [...card.querySelectorAll('.parley-request-lease-line')].map((l) => l.querySelector('input'));
        assert.deepEqual(ticks().map((x) => x.checked), [true, true]);
        const times = () => [...card.querySelectorAll('.parley-request-lease-min')];
        assert.deepEqual(times().map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['15 min', 'false'], ['30 min', 'false'], ['45 min', 'true']]);
        ticks()[1].checked = false; ticks()[1].dispatchEvent({ type: 'change' });
        times()[1].click();
        assert.equal(times()[1].getAttribute('aria-pressed'), 'true');
        ticks()[0].checked = false; ticks()[0].dispatchEvent({ type: 'change' });
        assert.equal(card.querySelector('.parley-request-yes').disabled, true, 'nothing kept: nothing to accept');
        ticks()[0].checked = true; ticks()[0].dispatchEvent({ type: 'change' });
        card.querySelector('.parley-request-yes').click();
        assert.deepEqual(acted, [['allow:L1', { lines: [0], minutes: 30 }]]);
        const plain = requestCard(mail('m'), { words: en, act: (id, choice) => acted.push([id, choice]) });
        plain.querySelector('.parley-request-yes').click();
        assert.deepEqual(acted.at(-1), ['allow:m', undefined], 'any other card: as before');
    } finally { leave(); }
});

test('an autonomy is never in Accept all', () => {
    const leave = fakePage();
    try {
        const block = requestBlock([lease('L2', { irreversible: false }), mail('n')], { words: en, act: () => {} });
        assert.equal(block.querySelector('.parley-request-yes').textContent, 'Allow the other one', 'even said reversible, it is decided alone');
    } finally { leave(); }
});

test('an autonomy running: a bar above the thread, its time left and count; Stop reaches the application; gone when it ends', async (t) => {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const acted = [];
    let data = { messages: [], lease: { until: new Date(Date.now() + 32 * 60_000 - 1000).toISOString(), count: 47, stop: 'lease-stop:L3' } };
    const handle = mount(root, { load: async () => data, send: async () => {}, words: texts('fr'), every: 0, touch: false, act: (id) => acted.push(id) });
    t.after(() => { try { handle.destroy(); } catch { /* gone */ } leave(); });
    await settle(); await settle();
    const bar = root.querySelector('.parley-lease');
    assert.equal(bar.hidden, false);
    assert.equal(bar.querySelector('.parley-lease-text').textContent, 'Autonomie · encore 32 min · 47 actions');
    assert.equal(bar.querySelector('.parley-lease-stop').title, 'Une action déjà partie se termine');
    bar.querySelector('.parley-lease-stop').click();
    assert.deepEqual(acted, ['lease-stop:L3']);
    data = { messages: [], lease: null };
    await handle.refresh(); await settle();
    assert.equal(root.querySelector('.parley-lease').hidden, true);
});

/* CLEAR FOR ALL (16-12, the owner): who asks, as a question, « Yes, send » / « No », what No does. */
test('a request card says who asks, in a band of its own; the agent writing the same words gets no band', async (t) => {
    const leave = fakePage();
    const root = document.createElement('div'); document.body.append(root);
    const fr = texts('fr');
    const messages = [
        { from: 'agent', id: 'a1', at: at(0), kind: 'say', text: "L'IA demande votre autorisation : envoyer le devis ?" },
        line('l1', 1, { ...mail('a'), conv: 'Devis' }),
    ];
    const handle = mount(root, { load: async () => ({ messages }), send: async () => {}, words: fr, every: 0, touch: false, markdown: true, act: () => {} });
    t.after(() => { try { handle.destroy(); } catch { /* gone */ } leave(); });
    await settle(); await settle();
    const bands = root.querySelectorAll('.parley-request-band');
    assert.equal(bands.length, 1, 'one band: on the card only');
    assert.equal(bands[0].textContent, "L'IA demande votre autorisation", 'in its own chat: not named, even when the card names it');
    assert.ok(bands[0].closest('.parley-request'), 'the band is on the card');
    assert.equal(root.querySelector('.parley-said[data-id="a1"]').querySelector('.parley-request-band'), null, 'the agent’s words: no band');
    const card = root.querySelector('.parley-request');
    assert.equal(card.getAttribute('role'), 'group');
    assert.equal(card.getAttribute('aria-label'), 'Autorisation demandée : Send “Quote a” to sales@example.com');
    assert.equal(card.querySelector('.parley-request-no-note').textContent, "Non : rien n'est fait.");
});

test('buttons and words of a card in French and in English; named outside its chat, generic when the name is missing', () => {
    const leave = fakePage();
    try {
        const keyed = (id) => ({ kind: 'mail', title: { k: 'req-mail-send', v: { subject: '« Devis »' } }, yes: { id: `allow:${id}`, label: { k: 'req-yes-send' } }, no: { id: `deny:${id}`, label: { k: 'req-no' } } });
        const fr = requestCard(keyed('f'), { words: texts('fr'), act: () => {} });
        assert.equal(fr.querySelector('.parley-request-band').textContent, "L'IA demande votre autorisation");
        assert.equal(fr.querySelector('.parley-request-title').textContent, 'Envoyer « Devis » ?');
        assert.equal(fr.querySelector('.parley-request-yes').textContent, 'Oui, envoyer');
        assert.equal(fr.querySelector('.parley-request-no').textContent, 'Non');
        assert.equal(fr.querySelector('.parley-request-no-note').textContent, "Non : rien n'est fait.");
        const en2 = requestCard(keyed('e'), { words: en, act: () => {} });
        assert.equal(en2.querySelector('.parley-request-band').textContent, 'The AI asks for your permission');
        assert.equal(en2.querySelector('.parley-request-title').textContent, 'Send « Devis »?');
        assert.equal(en2.querySelector('.parley-request-yes').textContent, 'Yes, send');
        assert.equal(en2.querySelector('.parley-request-no').textContent, 'No');
        assert.equal(en2.querySelector('.parley-request-no-note').textContent, 'No: nothing is done.');
        /* Outside its chat (the list of requests, a room): its conversation named, from the card or from the page. */
        const named = requestCard({ ...keyed('n'), conv: 'Devis Paul' }, { words: texts('fr'), act: () => {} });
        assert.equal(named.querySelector('.parley-request-band').textContent, "L'IA de « Devis Paul » demande votre autorisation");
        const byPage = requestCard(keyed('p'), { words: en, act: () => {}, conv: 'Quotes' });
        assert.equal(byPage.querySelector('.parley-request-band').textContent, 'The AI of “Quotes” asks for your permission');
        /* The application's server proposes it itself (#642): said so, never « The AI asks ». */
        const server = requestCard({ ...keyed('s'), from: 'server' }, { words: texts('fr'), act: () => {} });
        assert.equal(server.querySelector('.parley-request-band').textContent, 'Le serveur propose');
        const serverNamed = requestCard({ ...keyed('t'), from: 'server', conv: 'Devis Paul' }, { words: en, act: () => {} });
        assert.equal(serverNamed.querySelector('.parley-request-band').textContent, 'The server proposes, for “Devis Paul”');
        assert.equal(requestOf({ ...keyed('u'), from: 'someone' }).from, '', 'only the server, nothing else written there');
        /* Already a question: no second « ? »; decided: no band, no note. */
        const asked = requestCard({ ...mail('q'), title: 'Send it?' }, { words: en, act: () => {} });
        assert.equal(asked.querySelector('.parley-request-title').textContent, 'Send it?');
        const done = requestCard(mail('d', { state: { decision: 'yes' } }), { words: en, act: () => {} });
        assert.equal(done.querySelector('.parley-request-band'), null);
        assert.equal(done.querySelector('.parley-request-no-note'), null);
        /* No buttons (nobody to tell): no note about No either. */
        assert.equal(requestCard(mail('r'), { words: en }).querySelector('.parley-request-no-note'), null);
    } finally { leave(); }
});

test('an older card’s plain label: a known English verb in the screen’s words, any other word left out (no « Oui, send »)', () => {
    const leave = fakePage();
    try {
        const fr = texts('fr');
        const yes = (label, words) => requestCard({ ...mail(label), yes: { id: `allow:${label}`, label } }, { words, act: () => {} }).querySelector('.parley-request-yes').textContent;
        assert.equal(yes('Send', fr), 'Oui, envoyer');
        assert.equal(yes('Move', fr), 'Oui, déplacer');
        assert.equal(yes('delete', fr), 'Oui, supprimer');
        assert.equal(yes('Run', fr), 'Oui, lancer');
        assert.equal(yes('Frobnicate', fr), 'Oui', 'unknown: Yes alone');
        assert.equal(yes('Frobnicate', en), 'Yes');
        assert.equal(yes('Send', en), 'Yes, send');
        assert.equal(yes('Envoyer', fr), 'Oui, envoyer', 'already in the screen’s words');
        assert.equal(yes('Oui, envoyer', fr), 'Oui, envoyer', 'a yes already: kept');
        assert.equal(yes('Forward', fr), 'Oui, transférer');
    } finally { leave(); }
});

test('a block of requests in the approved words, its plurals right, in French and in English', () => {
    const leave = fakePage();
    try {
        const fr = texts('fr');
        const two = [mail('b1'), mail('b2', { irreversible: true, kind: 'files', title: 'Delete drafts/old' })];
        const three = [mail('c1'), mail('c2'), mail('c3', { irreversible: true, kind: 'files', title: 'Delete drafts/old' })];
        const all = [mail('d1'), mail('d2')];
        const block = (list, words, key) => { const b = requestBlock(list, { act: () => {}, words, key }); document.body.append(b); return b; };
        const yesOf = (b) => b.querySelector('.parley-request-yes').textContent;
        const noOf = (b) => b.querySelector('.parley-request-no').textContent;
        assert.equal(yesOf(block(two, fr, 'f1')), "Autoriser l'autre");
        assert.equal(yesOf(block(three, fr, 'f2')), 'Autoriser les 2 autres');
        const frAll = block(all, fr, 'f3');
        assert.equal(yesOf(frAll), 'Tout autoriser');
        assert.equal(noOf(frAll), 'Tout refuser');
        assert.equal(frAll.querySelector('.parley-requests-head').textContent, '2 autorisations demandées');
        assert.equal(yesOf(block(two, en, 'e1')), 'Allow the other one');
        assert.equal(yesOf(block(three, en, 'e2')), 'Allow the other 2');
        const enAll = block(all, en, 'e3');
        assert.equal(yesOf(enAll), 'Allow all');
        assert.equal(noOf(enAll), 'Refuse all');
        assert.ok(!/Accept/.test(frAll.textContent + enAll.textContent), 'no « Accept » left');
    } finally { leave(); }
});
