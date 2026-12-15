/* THE END WORD on the transcript (endOf): the last word(s), in any language and script, punctuation and case aside. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endOf, endWordsOf } from '../ui/parley-ui.js';

const ends = (text, list) => endOf(text, list);

test('French, English, Spanish, German: the last word, accents, case and punctuation aside, taken off', () => {
    assert.deepEqual(ends('Rappelle-moi demain, envoie.', ['envoie']), { text: 'Rappelle-moi demain', ended: true });
    assert.deepEqual(ends('Rappelle-moi demain ENVOIE !', ['envoie']), { text: 'Rappelle-moi demain', ended: true });
    assert.deepEqual(ends('remind me tomorrow. Send!', ['send']), { text: 'remind me tomorrow.', ended: true });
    assert.deepEqual(ends('Hola, ¿qué tal? ¡Envía!', ['envía']), { text: 'Hola, ¿qué tal?', ended: true });
    assert.deepEqual(ends('hola envia', ['envía']), { text: 'hola', ended: true }, 'without its accent too');
    assert.deepEqual(ends('Bis morgen. Senden.', ['senden']), { text: 'Bis morgen.', ended: true });
    assert.deepEqual(ends('« Bonjour » envoie »', ['envoie']), { text: '« Bonjour »', ended: true });
});

test('a script without spaces: the word alone, or glued to the end', () => {
    assert.deepEqual(ends('明日会議 送信', ['送信']), { text: '明日会議', ended: true });
    assert.deepEqual(ends('明日会議を送信。', ['送信']), { text: '明日会議を', ended: true });
    assert.deepEqual(ends('送信してください', ['送信']), { text: '送信してください', ended: false }, 'not at the end: kept');
});

test('several words, the longest first; only at the very end; none: nothing ends', () => {
    assert.deepEqual(ends('Bonjour Mésange, envoie', ['envoie', 'Mésange envoie']), { text: 'Bonjour', ended: true });
    assert.deepEqual(ends('please send it', ['send it', 'send']), { text: 'please', ended: true });
    assert.deepEqual(ends('send it now', ['send']), { text: 'send it now', ended: false });
    assert.deepEqual(ends('ensend', ['send']), { text: 'ensend', ended: false }, 'a word, never a part of one (Latin)');
    assert.deepEqual(ends('envoie', []), { text: 'envoie', ended: false });
    assert.deepEqual(ends('envoie', ''), { text: 'envoie', ended: false });
    assert.deepEqual(ends('envoie.', ['envoie']), { text: '', ended: true });
});

test('a setting text becomes the words: commas of any script, spaces inside kept as several words', () => {
    assert.deepEqual(endWordsOf('envoie, send ,go'), [['envoie'], ['send'], ['go']]);
    assert.deepEqual(endWordsOf('send it，送信、 Envía'), [['send', 'it'], ['送信'], ['envia']]);
    assert.deepEqual(endWordsOf(' , '), []);
});
