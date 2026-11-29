/* 29-11: the same line of the application said again is one line « ×N »; a time is written once a minute. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { view } from '../ui/parley-ui.js';

test('a line of the application said three times in a row is one line, ×3; a time under a divider that says it is not written again', () => {
    const at = '2026-11-28T20:10:00.000Z';
    const line = (id, s) => ({ id, from: 'system', kind: 'system', level: 'news', tone: 'warn', text: 'Not handled, told 3 times: Morning review', at: s ?? at });
    const m = view({ messages: [{ id: 'a', from: 'agent', text: 'hello', at: '2026-11-28T18:00:00.000Z' }, line('1'), line('2', '2026-11-28T20:10:20.000Z'), line('3', '2026-11-28T20:10:40.000Z')] }, { now: Date.parse('2026-11-28T21:00:00Z'), locale: 'en-GB' });
    const sys = m.rows.filter((r) => r.type === 'message' && r.from === 'system');
    assert.equal(sys.length, 1);
    assert.equal(sys[0].repeat, 3);
    const gap = m.rows.find((r) => r.type === 'gap');
    assert.ok(gap, 'a divider with the time');
    assert.equal(sys[0].time, '', 'not written again under it');
});
