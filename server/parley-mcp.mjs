#!/usr/bin/env node
/* A BRIDGE BETWEEN A COMMAND-LINE AGENT AND AN APPLICATION WITH A SCREEN OF
 * ITS OWN. One file, no dependency, meant to be lifted out as it is.
 *
 * A command-line agent lives in a terminal: whoever does not read a terminal
 * cannot talk with it. This file gives the agent seven verbs -- TELL the
 * person it works for something, ASK something, SHOW a file, READ what was
 * written back, CLOSE a question answered another way, say its STATUS, say
 * what it is DOING now -- in two ways that
 * write the same files:
 *
 *   a command    `parley tell "..."` (bin/parley.mjs imports this file):
 *                any agent that can run a command can use it;
 *   MCP          `node parley-mcp.mjs [--dir FOLDER]`: for an agent that
 *                was given it as an MCP server, over standard input and
 *                output (JSON-RPC 2.0, one message per line).
 *
 * NOTHING HERE WAITS. A verb never blocks until a person answers: the agent
 * posts, and goes on or stops. When the person has written, the application
 * tells the agent, in one line of its own choosing, that a message arrived;
 * the agent then reads. So an answer may come two minutes or two days later.
 *
 * HOW IT REACHES THE APPLICATION: through two files in one folder, which the
 * application reads and writes from its side. No address, no port, no key.
 *   from-agent.jsonl  what the agent posted, one JSON object per line
 *   to-agent.jsonl    what was written to the agent, one JSON object per line
 *   read.json         how far the agent has read
 *   pulse.json        whether it is in a turn: written by its tool's hooks
 *   archive/          the older lines of both files, split by the host (never here: this side
 *                     only appends); read when a part of the thread reaches into it
 */
import { appendFileSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, lstatSync, realpathSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { createInterface } from 'node:readline';

export const VERSION = '0.17.129-next.7';
/* A message may be long: the screen folds it, and shows its short version first. */
export const TEXT_MAX = 16000;
/* Its short version: a title of one or two lines. */
export const SHORT_MAX = 200;
/* Kept whole up to this (see SHORT_KEPT in the host): the screen cuts it, never the agent's words. */
export const SHORT_KEPT = 1000;
/* A suggested answer (#198): what the agent would reply in their place, a few lines at most. */
export const SUGGEST_MAX = 1000;
/* A short version is a title of one or two lines; longer than this, the screen is likely to cut it,
   so the agent is told so (it would not see the cut otherwise). */
export const SHORT_LINE = 90;
/* What it is doing now is one short line: a screen shows it while it works. */
export const DOING_MAX = 200;
/* Its chat says it works and nothing new came for this long: reminded, under what a verb returns. */
export const STALE_SAID_MS = 10 * 60_000;
/* While working, this many messages (tell/ask/show) with no `doing` between them: reminded to post one.
   A count, not a timeout: the reminder is about keeping them posted step by step, and repeats each time. */
export const NUDGE_EVERY = 3;
export const CHOICES_MAX = 8;
/* Questions asked together, as one card: so many at most, each with an id the answer names. */
export const GROUP_MAX = 5;
export const LABEL_MAX = 40;
const GROUP_ID = /^[A-Za-z0-9_-]{1,30}$/;
/* Files shown at once, as one gallery; the title of each. */
export const SHOW_MAX = 12;
export const TITLE_MAX = 120;
export const STATES = ['working', 'waiting', 'done'];
export const FOLDER = '.parley';
/* A pulse that says the same is written again only after this long: a tool may pulse at every action. */
export const PULSE_EVERY_MS = 10_000;

/* A secret the host lifted out of a message (secret-scan.mjs): the agent reads WHERE to use it and how long
   it has left -- never the value. The marker carries the moment it clears, so the countdown is the parloir's,
   the same one the person sees as stars. */
const SECRET_REF_G = /⟨secret:(SECRET_[0-9A-F]{10})(?:@(\d+))?⟩/g;
const secretsForAgent = (text, now = Date.now()) => String(text ?? '').replace(SECRET_REF_G, (_m, name, at) => {
    const mins = at ? Math.round((Number(at) - now) / 60_000) : null;
    const when = mins === null ? 'it clears after a few minutes' : mins <= 0 ? 'it clears any moment now' : `it clears in about ${mins} min`;
    return `[a secret, at /run/secrets/${name} -- use it there, never print it; ${when}]`;
});
const plain = (value, max = TEXT_MAX) => secretsForAgent(String(value ?? '')).slice(0, max);
/* The agent's OWN text to send: refused whole when it is longer than the tool keeps, rather
   than cut in the middle of a sentence and sent in pieces. The agent is told the length and
   the limit so it shortens (or splits) and sends again; nothing is sent meanwhile. */
const whole = (value, max, what) => {
    const v = secretsForAgent(String(value ?? ''));
    if (v.length > max) throw new Error(`your ${what} is ${v.length} characters; this tool sends at most ${max}. Nothing was sent -- shorten it (or split it in two) and send again.`);
    return v;
};
/* THE END OF THE EXCHANGE (`read --last N`, `--days D`, `--all`): so many entries by default
   (`--all`: ALL_ENTRIES), LAST_MAX at most, and so many characters; `--days` gives LEAST at
   least. What is older is read with `--before ID`, page after page: never cut nor summarised. */
export const ALL_ENTRIES = 200;
export const ALL_CHARS = 100_000;
export const LAST_MAX = 1000;
export const DAYS_MAX = 366;
export const LEAST = 20;
/* Each line of a file that only grows, as an object, or null where it is not one: counted, and skipped. */
const parseLines = (text) => text.split('\n').filter(Boolean).map((l) => { try { const j = JSON.parse(l); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } });
const lines = (file) => { try { return parseLines(readFileSync(file, 'utf8')); } catch { return []; } };
/* A file's lines, and what tells that file from another: a hash of its first line, which says its own
   id and time -- never its inode, which a mounted folder (sshfs) does not keep. null when empty. */
export const headOf = (line) => (line ? createHash('sha256').update(line).digest('hex').slice(0, 16) : null);
const linesOf = (file) => { try { const text = readFileSync(file, 'utf8'); return { head: headOf(/^\n*([^\n]+)/.exec(text)?.[1]), list: parseLines(text) }; } catch { return { head: null, list: [] }; } };
const jsonAt = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
/* The files the person attached to a message, one line each: where they are, for the agent to open. */
const attached = (m) => (Array.isArray(m.files) ? m.files.slice(0, 10).map((f) => `\n  Attached file: ${plain(f?.path, 1000)}${Number.isInteger(f?.size) ? ` (${size(f.size)})` : ''}${f?.note ? `\n    Their note on this file: ${plain(f.note, 500).replace(/\s+/g, ' ')}` : ''}`).join('') : '');
/* The short version of a message, when given: one or two lines. */
/* A message the person dictated: said so, for the words a recognizer got wrong. */
export const DICTATED = 'dictated: may hold recognition mistakes; ask when a key word seems wrong';
/* 16-12: dictated on a device that reads the answer aloud -- as a voice box's answer: for the ear. */
export const ALOUD = 'your answer will be read aloud: short sentences, real pauses, its structure said first; no table, no code';
/* 17-12: in a voice conversation (the page's), as a voice box's: a few sentences, then the turn given back. */
export const CONVERSE = 'a voice conversation: 4 to 6 short sentences, then hand the turn back with a question';
/* 17-12: they cut the previous answer short while it was read (a page, a voice box). */
export const cutNote = (m) => (m.cut && typeof m.cut === 'object'
    ? `; they cut your previous answer short${m.cut.after ? ` after "${plain(m.cut.after, 300)}"` : ''}: answer what they say now, do not start that answer again, then offer to go on, in their language ("Je reprends la suite ?")`
    : '');
const dictatedNote = (m) => `${m.aloud === true ? `${DICTATED}; ${ALOUD}${m.converse === true ? `; ${CONVERSE}` : ''}` : DICTATED}${cutNote(m)}`;
/* What each reaction of the default set asks of the agent. The person picks
   one on a message of the agent; the application may offer another set: an
   unknown one is given by its name. */
export const REACTION_MEANINGS = Object.freeze({
    agree: 'Agree (thumbs up): noted. It is NOT an authorization: do nothing because of it.',
    go: 'Go ahead: do what that message proposes. If it proposes several things, ask which one first.',
    disagree: 'Disagree: ask them what is wrong rather than guessing.',
    unclear: 'Not clear: explain that message more simply, without acting.',
    stop: 'STOP: stop what you are doing now, and do nothing more until they write.',
    redo: 'Do it another way: try a different approach to what that message did or proposes.',
    later: 'Later: do nothing about it for now.',
    love: 'Love it: noted, nothing to do.',
});
/* The choices they ticked, when a question let them tick several: the text says them too, for an older reader. */
const ticked = (m) => (Array.isArray(m.picked) ? m.picked.filter((c) => typeof c === 'string' && c.trim()).slice(0, CHOICES_MAX).map((c) => plain(c, 200).replace(/\s+/g, ' ').trim()) : null);
/* The answers to questions asked together: one line each, by its id and label. */
const repliesText = (m) => `\n${m.replies.slice(0, GROUP_MAX).filter((r) => r && typeof r === 'object').map((r, i) => {
    const t = ticked(r);
    const head = `  ${i + 1}. [${plain(r.id, 30)}]${r.label ? ` ${plain(r.label, LABEL_MAX)}` : ''}`;
    return t && t.length ? `${head}: ${t.length > 1 ? 'they ticked ' : ''}${t.map((c) => `"${c}"`).join(', ')}` : `${head}, in their own words: ${plain(r.text, 2000)}`;
}).join('\n')}`;
const answerText = (m) => { if (Array.isArray(m.replies)) return repliesText(m); const t = ticked(m); return t ? `they ticked ${t.length === 0 ? 'none' : t.map((c) => `"${c}"`).join(', ')}${plain(m.text).trim() && plain(m.text).trim() !== t.join('\n') ? `; they added: ${plain(m.text)}` : ''}` : plain(m.text); };
/* What they tapped to say it: a person of a family, a zone of a picture. */
const aboutText = (m) => {
    const a = m.about;
    if (!a || typeof a !== 'object' || !plain(a.label, 120).trim()) return '';
    const box = Array.isArray(a.box) && a.box.length === 4 && a.box.every((n) => typeof n === 'number') ? a.box.join(' ') : '';
    return ` (about "${plain(a.label, 120).replace(/\s+/g, ' ')}"${a.ref ? ` [${plain(a.ref, 300).replace(/\s+/g, '')}]` : ''}${box && a.picture ? `, the zone ${box} of ${plain(a.picture, 1000)}` : ''})`;
};
const reacted = (m) => {
    const name = plain(m.reaction, 30).replace(/[^a-z0-9-]/g, '');
    const target = `your message${m.toAt ? ` of ${plain(m.toAt, 40).slice(0, 16).replace('T', ' ')}` : ''}${m.quote ? ` "${plain(m.quote, 200).replace(/\s+/g, ' ')}"` : ''}`;
    if (m.removed === true) return `They took back their reaction "${name}" to ${target}.`;
    return `Reaction to ${target}: ${REACTION_MEANINGS[name] ?? `"${name}"`}`;
};
/* PINNED MESSAGES: so many stand at most (PINS_MAX in the host), the oldest leaving for a new one. */
export const PINS_MAX = 5;
/* An excerpt of a message, on one line: what a pin shows of it. */
const excerpt = (text) => plain(text, 2000).replace(/\s+/g, ' ').trim().slice(0, 200);
const brief = (short) => { const line = plain(short, SHORT_KEPT * 2).replace(/\s+/g, ' ').trim().slice(0, SHORT_KEPT); return line ? { short: line } : {}; };
/* The agent does not see the screen cut its short version: told when it is too long for a title of a line or two. */
const tooLong = (short) => (plain(short ?? '', SHORT_KEPT * 2).replace(/\s+/g, ' ').trim().length > SHORT_LINE
    ? ` Your short version is long (a title of one or two lines): the screen may cut it -- shorten it.` : '');
/* So many characters of a question's id are shown, and enough to close it. */
export const ID_SHOWN = 8;
/* How long a title of `asks` is, and how an age is said. */
const TITLE_SHOWN = 80;
const ageSaid = (m) => (m === null ? 'age unknown' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`);
/* "90m", "24h", "3d" -> milliseconds, or null. */
export const spanOf = (text) => { const m = /^([1-9]\d{0,5})([mhd])$/.exec(String(text ?? '').trim()); return m ? Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]] : null; };
/* A message's id as read shows it: what a card in a binder, or a reply, can point to. */
const shownId = (id) => (typeof id === 'string' ? id.slice(0, ID_SHOWN) : '');
/* How many reads are remembered, with their time: the screen says when each message was read. */
export const READS_KEPT = 200;
const isFolder = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };

/* WHICH FOLDER: the one given, else $PARLEY_DIR, else the nearest ".parley"
   from `from` up, as git finds its repository. Undefined when none is found. */
export function findFolder({ dir, env = process.env, from = process.cwd() } = {}) {
    if (dir) return resolve(from, dir);
    if (env.PARLEY_DIR) return resolve(from, env.PARLEY_DIR);
    for (let at = resolve(from); ; at = dirname(at)) {
        if (isFolder(join(at, FOLDER))) return join(at, FOLDER);
        if (dirname(at) === at) return undefined;
    }
}

/* The seven verbs on one folder. `how` is what the agent is told to do when a
   message arrives: run a command, or call a tool. */
export function bridge(dir, { how = 'run `parley read`', back = (id) => `parley read --before ${id}` } = {}) {
    const OUT = join(dir, 'from-agent.jsonl');
    const IN = join(dir, 'to-agent.jsonl');
    const READ = join(dir, 'read.json');
    const PULSE = join(dir, 'pulse.json');
    /* THE ARCHIVE (docs/protocol.md, "The archive"): the host moves the older lines of both files
       there, in volumes listed by archive/index.json. A line's place counts them: read.json says how
       many of ALL the person's lines were read. `side(name)`: the lines after the archive (`light`:
       a split not counted yet, then the current file), how many the archive holds before them
       (`base`), and what its newest volume carried (`carry`: the questions still open, the pins and
       their messages, the last steps). The current file is read first, the index after: a split
       made in between is seen, and its file renamed away is not read twice: the same first line is
       the same file. Read again when the index moved meanwhile. */
    const ARCHIVED = join(dir, 'archive');
    const indexText = () => { try { return readFileSync(join(ARCHIVED, 'index.json'), 'utf8'); } catch { return ''; } };
    const side = (name) => {
        const key = name === 'from-agent.jsonl' ? 'from' : 'to';
        for (let k = 0; ; k += 1) {
            const cur = linesOf(join(dir, name));
            const text = indexText();
            let index = null;
            try { index = JSON.parse(text); } catch { /* no archive */ }
            const volumes = Array.isArray(index?.volumes) ? index.volumes.filter((v) => v && /^[0-9TZ.-]{20,60}$/.test(String(v.name)) && Number.isInteger(v[key]?.lines)) : [];
            const moving = index?.moving && typeof index.moving === 'object' ? linesOf(join(ARCHIVED, `moving.${name}`)) : null;
            /* A current file one of the volumes came from (the same first line), read before it was renamed: read again. */
            const again = indexText() !== text || (cur.head !== null && volumes.some((v) => v.src?.[key] === cur.head));
            if (again && k < 3) continue;
            const light = [...(moving && !(cur.head !== null && moving.head === cur.head) ? moving.list : []), ...cur.list];
            const base = volumes.reduce((n, v) => n + v[key].lines, 0);
            const carry = volumes.length ? jsonAt(join(ARCHIVED, `${volumes.at(-1).name}.carry.json`)) : null;
            return { light, base, total: base + light.length, volumes, carry };
        }
    };
    /* Every line of one side, the archive's first: for what needs the whole thread. */
    const allOf = (name) => { const s = side(name); return [...s.volumes.flatMap((v) => lines(join(ARCHIVED, `${v.name}.${name}`))), ...s.light]; };
    const OUT_NAME = 'from-agent.jsonl', IN_NAME = 'to-agent.jsonl';
    /* The lines of a side after the archive, with those its newest volume carried before them. */
    const recent = (name) => { const s = side(name); const k = name === OUT_NAME ? 'from' : 'to'; return { ...s, lines: [...(Array.isArray(s.carry?.[k]) ? s.carry[k].map((x) => x?.m) : []), ...s.light].filter(Boolean) }; };
    /* Requests to forget a short-lived secret, for the parloir (host) to act on: not part of the thread. */
    const FORGET = join(dir, 'forget.jsonl');
    /* Those who speak here beside the person (voice boxes, #215), as the application set them. */
    const speakers = () => { try { const v = JSON.parse(readFileSync(join(dir, 'speakers.json'), 'utf8')); return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string').slice(0, 20) : []; } catch { return []; } };
    /* The rooms it is a member of (#215), as the application set them: where it may answer, and who is there. */
    const rooms = () => { try { const v = JSON.parse(readFileSync(join(dir, 'rooms.json'), 'utf8')); return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string').slice(0, 20) : []; } catch { return []; } };
    const roomOf = (room) => {
        if (room === undefined || room === null || room === '') return undefined;
        const id = String(room).trim(); const all = rooms();
        const found = all.find((r) => r.id === id);
        if (!found) throw new Error(`you are in no room with the id ${id}; your rooms: ${all.map((r) => `${r.name} (${r.id})`).join(', ') || 'none'}. Nothing was sent.`);
        return found;
    };
    /* In a room: where it goes, and the room's message it answers (its id there, or its first 8 characters). */
    const inRoom = (where, re, forward) => (where ? { room: where.id, ...(typeof re === 'string' && re.trim() ? { re: re.trim().slice(0, 80) } : {}), ...(typeof forward === 'string' && forward.trim() ? { forward: forward.trim().slice(0, 80) } : {}) } : {});
    /* A TAG (lot 1, 26-12): a short plain label on a message; one to five on each, made on the fly (nothing to declare). It replaces
       the topic: an old line with topic reads as tags:[topic], never rewritten; --topic NAME is --tag NAME. A mission, per topic,
       stays in topics.json for those who set one. topic is also written (the first tag) for a screen that only knows topics. */
    const TOPICS = join(dir, 'topics.json');
    const SORTING = join(dir, 'tags.json');
    const TAGS_MAX = 5;
    /* A tag name (27-12): letters of any language (accents too), digits, . _ - ; 40 characters at most, no space; stored in NFC (composed)
       form, so « é » is one spelling; compared without regard to case (tagKey). Never a control or invisible character. */
    const TAG_NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]{0,39}$/u;
    const TAG_HIDDEN = /[\u034F\u115F\u1160\u17B4\u17B5\u3164\uFFA0\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;
    const tagClean = (x) => { const name = String(x ?? '').normalize('NFC'); return TAG_NAME.test(name) && !TAG_HIDDEN.test(name) ? name : undefined; };
    const tagKey = (x) => String(x).normalize('NFC').toLowerCase();
    const tagUnique = (list) => { const seen = new Set(); return list.filter((x) => { const k = tagKey(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
    const topicOf = (topic) => {
        if (topic === undefined || topic === null || topic === '') return undefined;
        const name = tagClean(String(topic).trim());
        if (!name) throw new Error('a tag is a short name: letters (accents too), digits, . _ - (40 characters at most, no spaces)');
        return name;
    };
    /* The names given (tags, a list or one; topic, the old name of --tag), checked, without doubles; dash: "-" (no tag, said out loud). */
    const namesOf = (tags, topic) => {
        const given = [...(topic === undefined || topic === null ? [] : [topic]), ...(Array.isArray(tags) ? tags : tags === undefined || tags === null ? [] : [tags])].map((x) => String(x).trim()).filter((x) => x !== '');
        const dash = given.includes('-');
        const names = tagUnique(given.filter((x) => x !== '-').map((x) => topicOf(x)));
        if (dash && names.length) throw new Error('"-" means no tag: not with a tag name');
        if (names.length > TAGS_MAX) throw new Error(`${TAGS_MAX} tags at most on a message (${names.length} given)`);
        return { names, dash };
    };
    const inTopic = (list) => (Array.isArray(list) && list.length ? { tags: list, topic: list[0] } : {});
    /* The tags of a line, either side: tags, else the old topic read as one; and of a retag event. */
    const tagsOf = (m) => (Array.isArray(m?.tags) ? tagUnique(m.tags.filter((x) => typeof x === 'string').map(tagClean).filter(Boolean)).slice(0, TAGS_MAX) : typeof m?.topic === 'string' && m.topic ? [tagClean(m.topic) ?? m.topic.normalize('NFC')] : []);
    const hasTag = (list, label) => list.some((x) => tagKey(x) === tagKey(label));
    /* SORTING IS OPTIONAL, off by default: tags.json {"on": true} in the chat's folder, written by parley tags on|off (or by the server),
       read at each use. A missing or broken file is off. */
    const sorting = () => { try { return JSON.parse(readFileSync(SORTING, 'utf8'))?.on === true; } catch { return false; } };
    /* WHERE A MESSAGE GOES, compulsory only while sorting is on: tell, ask, show and doing carry a tag (or several), or say "-" (no tag)
       out loud; otherwise nothing is sent. Off: nothing changes. Exempt: a message in a room (tags belong to the own thread), status
       (a state, no message) and read. A card the person answers keeps the tags it was asked in (they answer inside it). */
    const placed = (topic, room, tags) => {
        const { names, dash } = namesOf(tags, topic);
        if (names.length || dash || (room !== undefined && room !== null && room !== '') || !sorting()) return names;
        const used = tagNames().slice(0, 8);
        throw new Error(`Not sent: sorting is on. Choose where it goes: --tag NAME (again for each, ${TAGS_MAX} at most), or --tag - for no tag (MCP: tags ["NAME"] or ["-"])${used.length ? `; in use: ${used.join(', ')}` : ''}. Nothing was sent.`);
    };
    /* The tags each person's message was filed under by retag events of ours: the last one wins ([]: back in All). */
    const retagged = () => { const map = new Map(); for (const m of allOf(OUT_NAME)) if (m && m.kind === 'retag' && typeof m.retag === 'string') map.set(m.retag, tagsOf(m)); return map; };
    const declared = () => { try { const v = JSON.parse(readFileSync(TOPICS, 'utf8')); return Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string' && typeof x.mission === 'string') : []; } catch { return []; } };
    /* The tags in use, with how many messages carry each: both sides, as filed by retags, and the open topics declared. */
    const tagCounts = () => {
        const count = new Map(), spelt = new Map();
        const add = (name, n) => { const k = tagKey(name); if (!spelt.has(k)) spelt.set(k, name.normalize('NFC')); const shown = spelt.get(k); count.set(shown, (count.get(shown) ?? 0) + n); };
        const filed = retagged();
        for (const m of recent(OUT_NAME).lines) if (m && m.kind !== 'retag') for (const x of tagsOf(m)) add(x, 1);
        for (const m of recent(IN_NAME).lines) if (m) for (const x of (tagsOf(m).length ? tagsOf(m) : filed.get(m.id) ?? [])) add(x, 1);
        for (const x of declared()) if (!x.closed) add(x.name, 0);
        return count;
    };
    /* Said at the end of a read, only while sorting is on and some tag is in use. */
    const tagsLine = () => { const used = sorting() ? tagNames().slice(0, 12) : []; return used.length ? `Tags in use: ${used.join(', ')} -- read one with read --tag NAME` : ''; };
    const tagNames = () => [...tagCounts()].sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1)).map((p) => p[0]);
    /* The open topics, in one line of 200 characters at most (nothing when none is declared): said at the end of each read. */
    const topicsLine = () => {
        const open = declared().filter((x) => !x.closed);
        if (open.length === 0) return '';
        const tail = ' -- read one with read --topic NAME', head = 'Open topics: ';
        const item = (x) => `${x.name}${x.mission ? ` (${x.mission.length > 45 ? `${x.mission.slice(0, 44)}…` : x.mission})` : ''}`;
        const shown = [];
        for (const x of open.slice(0, 5)) { if ((head + [...shown, item(x)].join(', ') + (open.length > shown.length + 1 ? ', … +99' : '') + tail).length > 200) break; shown.push(item(x)); }
        const more = open.length - shown.length;
        return `${head}${shown.join(', ')}${more ? `, … +${more}` : ''}${tail}`;
    };
    const toOf = (to, room) => {
        if (to === undefined || to === null || (Array.isArray(to) && to.length === 0)) return undefined;
        /* A list written as JSON text ('["id"]', as some callers send it) is a list too (03-11). */
        let list = to;
        if (typeof list === 'string' && list.trim().startsWith('[')) { try { list = JSON.parse(list); } catch { /* left as text */ } }
        const ids = (Array.isArray(list) ? list : String(list).split(',')).map((x) => String(x).trim()).filter(Boolean);
        const known = new Map((room ? (Array.isArray(room.members) ? room.members : []) : speakers()).filter((x) => x && typeof x.id === 'string').map((x) => [x.id, x.name]));
        const unknown = ids.filter((id) => !known.has(id));
        if (unknown.length) throw new Error(`no one here has the id ${unknown.join(', ')}; those who do: ${[...known].map(([id, name]) => `${name} (${id})`).join(', ') || 'nobody'}. Nothing was sent.`);
        return ids;
    };
    /* THE PINS STANDING, counted as the host counts them: both sides' pins replayed in the order they
       were put; one put again while it stands keeps its place; a message not there any more is skipped.
       `known`: every message a pin may name, by its id. */
    const pinState = (whole = false) => {
        const r = whole ? null : recent(IN_NAME), q = whole ? null : recent(OUT_NAME);
        const written = whole ? allOf(IN_NAME).filter(Boolean) : r.lines;
        const posted = whole ? allOf(OUT_NAME).filter(Boolean) : q.lines;
        const known = new Map([
            ...posted.filter((m) => ['say', 'ask', 'show'].includes(m.kind) && typeof m.id === 'string').map((m) => [m.id, { from: 'agent', at: String(m.at ?? ''), text: excerpt(m.text || m.path) }]),
            ...written.filter((m) => typeof m.id === 'string' && typeof m.reaction !== 'string' && typeof m.pin !== 'string').map((m) => [m.id, { from: 'person', at: String(m.at ?? ''), text: excerpt(m.text) }]),
        ]);
        const puts = [
            ...written.filter((m) => typeof m.pin === 'string' && typeof m.reaction !== 'string').map((m) => ({ by: 'person', to: m.pin, at: String(m.at ?? ''), removed: m.removed === true })),
            ...posted.filter((m) => m.kind === 'pin' && typeof m.pin === 'string').map((m) => ({ by: 'agent', to: m.pin, at: String(m.at ?? ''), removed: m.removed === true })),
        ].sort((a, b) => a.at.localeCompare(b.at));
        /* A pin of a message not among these may be on one further back: the whole thread then. */
        if (!whole && q.volumes.length && puts.some((p) => !p.removed && !known.has(p.to))) return pinState(true);
        let pins = [];
        for (const p of puts) {
            if (p.removed) { pins = pins.filter((x) => x.id !== p.to); continue; }
            const m = known.get(p.to);
            if (!m || pins.some((x) => x.id === p.to)) continue;
            pins.push({ id: p.to, at: p.at, by: p.by, from: m.from, text: m.text, toAt: m.at });
            if (pins.length > PINS_MAX) pins.shift();
        }
        return { known, pins };
    };
    /* A pin of theirs, as the agent reads it: on which message, its words and its time. */
    const pinnedText = (m) => {
        const own = (list) => list.some((x) => x && x.id === m.pin);
        const q = recent(OUT_NAME);
        const mine = own(q.lines) || (q.volumes.length > 0 && !recent(IN_NAME).lines.some((x) => x.id === m.pin) && own(allOf(OUT_NAME)));
        const target = `${mine ? 'your' : 'their'} message${m.toAt ? ` of ${plain(m.toAt, 40).slice(0, 16).replace('T', ' ')}` : ''}${m.quote ? ` "${excerpt(m.quote)}"` : ''}`;
        return m.removed === true ? `They unpinned ${target}.` : `They pinned ${target}: it stays at the top of their chat, keep it in mind.`;
    };
    /* The questions of the agent neither answered nor closed -- those the archive left open, and those after it. */
    const openAsks = () => {
        const answered = new Set(side(IN_NAME).light.map((m) => m?.answers).filter(Boolean));
        const mySide = side(OUT_NAME);
        const posted = mySide.light.filter(Boolean);
        const closed = new Set(posted.filter((m) => m.kind === 'close').map((m) => m.answers));
        const leftOpen = Array.isArray(mySide.carry?.from) ? mySide.carry.from.filter((x) => x?.open === true && x.m).map((x) => x.m) : [];
        return [...leftOpen, ...posted].filter((m) => m.kind === 'ask' && typeof m.id === 'string' && !answered.has(m.id) && !closed.has(m.id));
    };
    const post = (entry) => {
        mkdirSync(dir, { recursive: true });
        const id = randomUUID();
        appendFileSync(OUT, `${JSON.stringify({ id, at: new Date().toISOString(), ...entry })}\n`);
        return id;
    };
    /* WHERE IT SAID IT IS: the newest of its states and of what it said it does -- a question it asked
       after it is waiting. { state, note, at } or null when it never said. */
    const standing = () => {
        const mine = recent(OUT_NAME).lines;
        const last = mine.filter((m) => m.kind === 'status' || m.kind === 'doing').at(-1);
        if (!last) return null;
        const state = last.kind === 'doing' ? 'working' : STATES.includes(last.state) ? last.state : 'working';
        const asked = mine.some((m) => m.kind === 'ask' && String(m.at ?? '') >= String(last.at ?? ''));
        return { state: asked && state === 'working' ? 'waiting' : state, note: plain(last.text, DOING_MAX), at: String(last.at ?? '') };
    };
    /* Its chat still says it works, and has for a while: said under what a verb returns, so that it updates it. */
    const stale = () => {
        const s = standing();
        if (s?.state !== 'working' || Date.now() - Date.parse(s.at) < STALE_SAID_MS) return '';
        return `\nTheir screen still says you are working${s.note ? ` on "${s.note}"` : ''}, since ${Math.round((Date.now() - Date.parse(s.at)) / 60_000)} min: say what you do now or what still runs (parley doing "..."), or that you stopped with nothing still running and nothing for them to do (parley status done), or, only if you need their answer or action, parley status waiting.`;
    };
    /* KEEP THEM POSTED: while working, a short reminder when several messages have gone by with no
       `doing` between them -- decided from the use of the tools, not a timeout. It repeats every
       NUDGE_EVERY such messages, and stops as soon as a `doing` is posted. */
    const doingNudge = () => {
        const s = standing();
        if (s?.state !== 'working') return '';
        const mine = recent(OUT_NAME).lines;
        const lastDoing = [...mine].reverse().find((m) => m.kind === 'doing');
        const since = mine.filter((m) => ['say', 'ask', 'show'].includes(m.kind) && String(m.at ?? '') > String(lastDoing?.at ?? ''));
        if (since.length < NUDGE_EVERY || since.length % NUDGE_EVERY !== 0) return '';
        const mins = lastDoing ? `, ${Math.round((Date.now() - Date.parse(lastDoing.at)) / 60_000)} min ago` : ' this turn';
        return `\nReminder: keep them posted -- post a short \`parley doing "..."\` as you move to each step (none in your last ${since.length} messages${mins}).`;
    };
    /* One reminder at most under a verb: the stale-state one when it applies, else the keep-posted one. */
    const nudge = () => stale() || doingNudge();
    /* A SELECTOR FOR AN ANSWER (#195): a slider, a range, a scale, stars, a number, a ranking,
       a split that keeps its total, a small table, a date or a time, a few lines of text, yes/no.
       Checked and kept whole: a bound out of place, an empty list, a table too big is refused. */
    const num = (v, what, i) => { if (v === undefined) return undefined; const n = Number(v); if (!Number.isFinite(n)) throw new Error(`question ${i + 1}: ${what} is a number`); return n; };
    const words2 = (list, what, i, lo, hi, max = 60) => {
        if (!Array.isArray(list) || list.length < lo || list.length > hi) throw new Error(`question ${i + 1}: ${what} is a list of ${lo} to ${hi}`);
        return list.map((x, k) => whole(x, max, `${what} ${k + 1} of question ${i + 1}`).replace(/\s+/g, ' ').trim()).map((x, k) => { if (!x) throw new Error(`question ${i + 1}: ${what} ${k + 1} is empty`); return x; });
    };
    const inputOf = (raw, i) => {
        if (raw === undefined || raw === null) return undefined;
        if (typeof raw !== 'object') throw new Error(`question ${i + 1}: input is an object with a kind`);
        const kind = String(raw.kind ?? '');
        const unit = raw.unit === undefined ? undefined : whole(raw.unit, 12, `unit of question ${i + 1}`).trim();
        const ends = raw.labels === undefined ? undefined : words2(raw.labels, 'labels', i, 2, 2, 40);
        const bounds = (dmin, dmax) => {
            const min = num(raw.min, 'min', i) ?? dmin; const max = num(raw.max, 'max', i) ?? dmax; const step = num(raw.step, 'step', i) ?? 1;
            if (!(max > min)) throw new Error(`question ${i + 1}: max is above min`);
            if (!(step > 0) || step > max - min) throw new Error(`question ${i + 1}: step is between 0 and max - min`);
            return { min, max, step };
        };
        const keep = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
        /* What the agent recommends (#198): where the selector starts, said "recommended" on the screen. */
        const rec = raw.recommended;
        if (rec !== undefined && ['split', 'table', 'text'].includes(kind)) throw new Error(`question ${i + 1}: recommended is for choices, yes/no, slider, range, scale, stars, number and rank`);
        const recIn = (b) => { if (rec === undefined) return undefined; const n = num(rec, 'recommended', i); if (n < b.min || n > b.max) throw new Error(`question ${i + 1}: recommended is between min and max`); return n; };
        switch (kind) {
            case 'yesno': {
                if (rec !== undefined && rec !== 'yes' && rec !== 'no') throw new Error(`question ${i + 1}: recommended is "yes" or "no"`);
                return keep({ kind, recommended: rec });
            }
            case 'slider': case 'number': {
                const b = bounds(0, 100); const value = num(raw.value, 'value', i); const r = recIn(b);
                return keep({ kind, ...b, unit, labels: ends, value: r ?? (value === undefined ? undefined : Math.min(b.max, Math.max(b.min, value))), recommended: r });
            }
            case 'range': {
                const b = bounds(0, 100);
                const v = Array.isArray(raw.value) && raw.value.length === 2 ? raw.value.map((x) => num(x, 'value', i)).sort((x, y) => x - y) : undefined;
                let r;
                if (rec !== undefined) {
                    if (!Array.isArray(rec) || rec.length !== 2) throw new Error(`question ${i + 1}: recommended is [low, high]`);
                    r = rec.map((x) => num(x, 'recommended', i)).sort((x, y) => x - y);
                    if (r[0] < b.min || r[1] > b.max) throw new Error(`question ${i + 1}: recommended is between min and max`);
                }
                return keep({ kind, ...b, unit, labels: ends, value: r ?? v, recommended: r });
            }
            case 'scale': {
                const min = num(raw.min, 'min', i) ?? 0; const max = num(raw.max, 'max', i) ?? 10;
                if (!Number.isInteger(min) || !Number.isInteger(max) || max <= min || max - min > 10) throw new Error(`question ${i + 1}: a scale is whole numbers, 11 steps at most`);
                const r = recIn({ min, max });
                if (r !== undefined && !Number.isInteger(r)) throw new Error(`question ${i + 1}: recommended is a whole number`);
                return keep({ kind, min, max, labels: ends, recommended: r });
            }
            case 'stars': {
                const max = num(raw.max, 'max', i) ?? 5; if (!Number.isInteger(max) || max < 3 || max > 10) throw new Error(`question ${i + 1}: stars are 3 to 10`);
                const r = recIn({ min: 1, max });
                if (r !== undefined && !Number.isInteger(r)) throw new Error(`question ${i + 1}: recommended is a whole number`);
                return keep({ kind, max, recommended: r });
            }
            case 'rank': {
                const items = words2(raw.items, 'items', i, 2, 10);
                if (rec === undefined) return { kind, items };
                /* Recommended: an order of the same items -- the one it starts in. */
                const order = Array.isArray(rec) ? rec.map((x) => String(x ?? '').replace(/\s+/g, ' ').trim()) : [];
                if (order.length !== items.length || [...order].sort().join('\n') !== [...items].sort().join('\n')) throw new Error(`question ${i + 1}: recommended is the same items, in the order recommended`);
                return { kind, items: order, recommended: true };
            }
            case 'split': {
                const total = num(raw.total, 'total', i) ?? 100;
                if (!(total > 0)) throw new Error(`question ${i + 1}: total is above 0`);
                return keep({ kind, items: words2(raw.items, 'items', i, 2, 6), total, unit: unit ?? '%' });
            }
            case 'table': {
                const columns = words2(raw.columns, 'columns', i, 1, 6, 30); const rows = words2(raw.rows, 'rows', i, 1, 8, 60);
                const values = Array.isArray(raw.values) ? raw.values.slice(0, rows.length).map((r) => (Array.isArray(r) ? r.slice(0, columns.length).map((x) => whole(String(x ?? ''), 60, 'a cell')) : [])) : [];
                return { kind, columns, rows, values };
            }
            case 'date': case 'time': case 'datetime': if (rec !== undefined) throw new Error(`question ${i + 1}: recommended is for choices, yes/no, slider, range, scale, stars, number and rank`); return keep({ kind, value: raw.value === undefined ? undefined : whole(String(raw.value), 30, `value of question ${i + 1}`) });
            case 'text': { const lines2 = num(raw.lines, 'lines', i) ?? 3; return { kind, lines: Math.max(1, Math.min(8, Math.round(lines2))) }; }
            default: throw new Error(`question ${i + 1}: input kind is one of yesno, slider, range, scale, stars, number, rank, split, table, date, time, datetime, text`);
        }
    };
    const inputSaid = (x) => {
        if (!x) return '';
        const u = x.unit ? ` ${x.unit}` : '';
        switch (x.kind) {
            case 'slider': case 'number': return ` (${x.kind === 'slider' ? 'slider' : 'number'} ${x.min}–${x.max}${u})`;
            case 'range': return ` (range ${x.min}–${x.max}${u})`;
            case 'scale': return ` (scale ${x.min}–${x.max})`;
            case 'stars': return ` (stars, ${x.max})`;
            case 'rank': return ` (rank: ${x.items.join(' / ')})`;
            case 'split': return ` (split ${x.total}${u}: ${x.items.join(' / ')})`;
            case 'table': return ` (table: ${x.rows.length} × ${x.columns.length})`;
            default: return ` (${x.kind})`;
        }
    };
    /* WHAT THE AGENT RECOMMENDS (#198), only when it does: among the choices, one (or, several to
       tick, a few) -- marked on the screen, never picked for the person. */
    const recommendedOf = (raw, choices, many, what) => {
        if (raw === undefined || raw === null) return undefined;
        const list = (Array.isArray(raw) ? raw : [raw]).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
        if (!choices.length) throw new Error(`${what}: recommended needs its choices`);
        if (!list.length || list.some((x) => !choices.includes(x))) throw new Error(`${what}: recommended is one of its choices, written the same`);
        if (!many && list.length > 1) throw new Error(`${what}: one choice recommended (several only where several may be ticked)`);
        return [...new Set(list)];
    };
    /* THE ANSWER IT WOULD GIVE IN THEIR PLACE (#198): shown in their box, greyed, theirs with one key or one touch. */
    const suggestOf = (raw) => {
        if (raw === undefined || raw === null) return undefined;
        const text = whole(raw, SUGGEST_MAX, 'suggested answer').trim();
        return text || undefined;
    };
    /* SEVERAL QUESTIONS AT ONCE, one card: each one choice, several to tick, or free.
       The text says them all, for a screen or a reader that knows nothing of `questions`. */
    const group = (intro, questions, short, { steps = false, topic } = {}) => {
        /* One question alone comes here too when it has a selector. */
        if (!Array.isArray(questions) || (questions.length < 2 && !questions.some((q) => q?.input))) throw new Error('questions asked together are two at least');
        if (questions.length > GROUP_MAX) throw new Error(`${GROUP_MAX} questions at most at once`);
        const seen = new Set();
        const list = questions.map((q, i) => {
            if (!q || typeof q !== 'object') throw new Error(`question ${i + 1} is not an object`);
            const id = q.id === undefined ? `q${i + 1}` : plain(q.id, 60).trim();
            if (!GROUP_ID.test(id)) throw new Error(`question ${i + 1}: its id is letters, digits, - or _ (30 at most)`);
            if (seen.has(id)) throw new Error(`two questions have the id ${id}`);
            seen.add(id);
            const text = whole(q.question, 1000, `question ${i + 1}`).trim();
            if (!text) throw new Error(`question ${i + 1} is empty`);
            if (Array.isArray(q.choices) && q.choices.length > CHOICES_MAX) throw new Error(`question ${i + 1}: ${q.choices.length} choices; ${CHOICES_MAX} at most. Nothing was sent.`);
            const choices = Array.isArray(q.choices) ? q.choices.map((c, k) => whole(c, 200, `choice ${k + 1} of question ${i + 1}`).replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
            if (q.many === true && choices.length < 2) throw new Error(`question ${i + 1}: several choices to tick need two choices at least`);
            const label = whole(q.label ?? '', LABEL_MAX, `label of question ${i + 1}`).replace(/\s+/g, ' ').trim();
            const input = inputOf(q.input, i);
            if (input && choices.length) throw new Error(`question ${i + 1}: choices or an input, not both`);
            const recommended = recommendedOf(q.recommended, choices, q.many === true, `question ${i + 1}`);
            if (recommended && input) throw new Error(`question ${i + 1}: with a selector, recommended goes in its input`);
            return { id, ...(label ? { label } : {}), question: text, choices, ...(q.many === true ? { many: true } : {}), ...(recommended ? { recommended } : {}), ...(input ? { input } : {}) };
        });
        const lead = whole(intro ?? '', 2000, 'introduction').trim();
        if (short !== undefined) whole(short, SHORT_KEPT, 'short version');
        const text = `${lead ? `${lead}\n\n` : ''}${list.map((q, i) => `${i + 1}. ${q.question.replace(/\s+/g, ' ')}${q.choices.length ? ` (${q.many ? 'several: ' : ''}${q.choices.join(' / ')})` : inputSaid(q.input)}`).join('\n')}`;
        post({ kind: 'ask', text, choices: [], questions: list, ...(lead ? { intro: lead } : {}), ...(steps ? { steps: true } : {}), ...brief(short), ...inTopic(topic) });
        return `Posted, ${list.length === 1 ? 'the question with its selector' : `${list.length} questions as one card`}. Do not wait here: you will be told in the terminal when they answer; then ${how}.${tooLong(short)}${nudge()}`;
    };
    return {
        standing,
        tell(text, { short, suggest, to, room, re, forward, quiet, topic, tags } = {}) {
            const label = placed(topic, room, tags);
            /* Quiet (18-12): a routine check that found nothing; in their own thread only, never aloud nor in a room. */
            if (quiet === true && (room !== undefined && room !== null && room !== '')) throw new Error('quiet is for your own thread, not a room');
            if (quiet === true && (Array.isArray(to) ? to.length : String(to ?? '').trim())) throw new Error('quiet is for your own thread, not voice boxes (to)');
            /* Handing a room's message on, as it is (#280): its id (forward) and to whom (to: AIs of the room); no text needed. */
            const handing = typeof forward === 'string' && forward.trim() !== '';
            if (handing && (room === undefined || room === null || room === '')) throw new Error('forward is for a room: give room too');
            if (handing && !(Array.isArray(to) ? to.length : String(to ?? '').trim())) throw new Error('forward needs to: the ids of the AIs of the room to hand it to');
            const body = handing && (text === undefined || text === null) ? '' : whole(text, TEXT_MAX, 'message');
            if (!body.trim() && !handing) throw new Error('the text is empty');
            if (short !== undefined) whole(short, SHORT_KEPT, 'short version');
            const offer = suggestOf(suggest);
            const where = roomOf(room);
            const ids = toOf(to, where);
            post({ kind: 'say', text: body, ...brief(short), ...(offer ? { suggest: offer } : {}), ...(ids ? { to: ids } : {}), ...inRoom(where, re, forward), ...inTopic(label), ...(quiet === true ? { quiet: true } : {}) });
            return `Posted${where ? ` in the room ${where.name}` : ''}. ${ids ? 'It is said aloud where you sent it, and shown on their screen.' : 'They will read it on their screen.'}${asksInTell(body) ? ASK_HINT : ''}${tooLong(short)}${nudge()}`;
        },
        /* `many`: several of its choices may be ticked, sent together; a screen
           that does not know it shows them as single choices, which still answer. */
        ask(question, choices, { short, many = false, questions, input, steps = false, recommended, suggest, to, room, re, topic, tags } = {}) {
            const label = placed(topic, room, tags);
            if (questions !== undefined) { if (recommended !== undefined) throw new Error('asked together, each question says its own recommended'); return group(question, questions, short, { steps, topic: label }); }
            /* One question with a selector: a card of one (what it recommends goes in its input). */
            if (input !== undefined) return group('', [{ id: 'answer', question, input: recommended === undefined || (input && typeof input === 'object' && input.recommended !== undefined) ? input : { ...input, recommended } }], short, { topic: label });
            const body = whole(question, TEXT_MAX, 'question');
            if (!body.trim()) throw new Error('the question is empty');
            if (short !== undefined) whole(short, SHORT_KEPT, 'short version');
            if (Array.isArray(choices) && choices.length > CHOICES_MAX) throw new Error(`${choices.length} choices; ${CHOICES_MAX} at most. Nothing was sent.`);
            const picked = Array.isArray(choices) ? choices.map((c, k) => whole(c, 200, `choice ${k + 1}`).trim()).filter(Boolean) : [];
            if (many === true && picked.length < 2) throw new Error('several choices to tick need two choices at least');
            const marked = recommendedOf(recommended, picked, many === true, 'the question');
            const offer = suggestOf(suggest);
            /* Asked on a voice box (03-11): said aloud there, and the box listens after for the answer. */
            const where = roomOf(room);
            const ids = toOf(to, where);
            post({ kind: 'ask', text: body, choices: picked, ...(many === true ? { many: true } : {}), ...(marked ? { recommended: marked } : {}), ...(offer ? { suggest: offer } : {}), ...(ids ? { to: ids } : {}), ...brief(short), ...inRoom(where, re), ...inTopic(label) });
            return `Posted. Do not wait here: you will be told in the terminal when they answer; then ${how}.${tooLong(short)}${nudge()}`;
        },
        /* THE QUESTIONS STILL OPEN, the oldest first: sent, neither answered nor closed. `stale`: only those older
           than so many milliseconds. Nothing is written. */
        asks({ stale, json = false, now = Date.now(), olderThan = '' } = {}) {
            const open = openAsks().map((m) => {
                const at = Date.parse(m.at);
                const choices = Array.isArray(m.choices) ? m.choices.length : 0;
                const questions = Array.isArray(m.questions) ? m.questions.length : 0;
                const title = (typeof m.short === 'string' && m.short.trim() ? m.short : plain(m.text, 2000)).replace(/\s+/g, ' ').trim().slice(0, TITLE_SHOWN);
                return { id: m.id, at: Number.isFinite(at) ? new Date(at).toISOString() : '', ageMinutes: Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / 60_000)) : null, title, choices, ...(questions ? { questions } : {}), state: 'waiting' };
            }).filter((a) => stale === undefined || (a.ageMinutes !== null && a.ageMinutes * 60_000 >= stale)).sort((a, b) => a.at.localeCompare(b.at));
            if (json) return JSON.stringify(open);
            if (open.length === 0) return stale === undefined ? 'No open question.' : `No open question older than ${olderThan} (${openAsks().length} open).`;
            const count = (a) => (a.questions ? `${a.questions} questions` : a.choices ? `${a.choices} choices` : 'no choices');
            return `${open.length} open question${open.length === 1 ? '' : 's'}${stale === undefined ? '' : ` older than ${olderThan}`}, oldest first:\n${open.map((a) => `  [${shownId(a.id)}] ${ageSaid(a.ageMinutes)}, ${count(a)}, ${a.state}: ${a.title}`).join('\n')}`;
        },
        /* A question they answered another way (a message typed later): closed
           by the agent, with the answer it understood. The screen says so; the
           person may still answer it with its buttons. `id`: the question's, or
           the first characters of it that `read` shows. */
        close(id, answer) {
            const given = plain(id, 100).trim().replace(/^\[|\]$/g, '');
            if (given.length < ID_SHOWN) throw new Error(`give the id of the question, as "read" shows it (${ID_SHOWN} characters at least)`);
            const said = whole(answer, 500, 'answer').replace(/\s+/g, ' ').trim();
            if (!said) throw new Error('say the answer you understood');
            const ask = (m) => m && m.kind === 'ask' && typeof m.id === 'string' && m.id.startsWith(given);
            const q = recent(OUT_NAME);
            let found = q.lines.filter(ask);
            if (found.length === 0 && q.volumes.length) found = allOf(OUT_NAME).filter(ask);
            if (found.length === 0) throw new Error(`no question has the id ${given}`);
            if (found.length > 1) throw new Error(`several questions start with ${given}: give more of it`);
            post({ kind: 'close', answers: found[0].id, text: said });
            return `Closed. Their screen shows the answer you understood; they may still correct it.${nudge()}`;
        },
        /* A relative path is the agent's own, from where it stands: it is
           posted whole, so that the application knows which file it is. */
        /* `target`: one path, or several files shown together as one gallery,
           each a path or { path, title }: a title says what it is ("Home page,
           before"), the name of the file is only the fallback. */
        show(target, note, { from = process.cwd(), room, to, re, topic, tags } = {}) {
            const label = placed(topic, room, tags);
            const list = (Array.isArray(target) ? target : [target]).map((f) => (f && typeof f === 'object' ? { path: plain(f.path, 1000), title: whole(f.title ?? '', TITLE_MAX, 'title').replace(/\s+/g, ' ').trim() } : { path: plain(f, 1000), title: '' }));
            if (list.length === 0 || list.some((f) => !f.path.trim())) throw new Error('the path is empty');
            if (list.length > SHOW_MAX) throw new Error(`${SHOW_MAX} files at most at once`);
            const files = list.map((f) => { const whole = resolve(from, f.path); if (!existsSync(whole)) throw new Error(`no such file: ${whole}`); return { path: whole, ...(f.title ? { title: f.title } : {}) }; });
            const several = Array.isArray(target) || files[0].title;
            /* In a room it is in (07-11): shown there, opened through its own conversation. */
            const where = roomOf(room); const ids = toOf(to, where);
            post({ kind: 'show', path: files[0].path, text: whole(note ?? '', 500, 'note'), ...(several ? { files } : {}), ...(ids ? { to: ids } : {}), ...inRoom(where, re), ...inTopic(label) });
            if (where) return `Posted in the room ${where.name}: its members open it through your conversation.`;
            return `${files.length > 1 ? `Posted, as one gallery of ${files.length}. They can open them from their screen if they are in a folder they share with you.` : 'Posted. They can open it from their screen if it is in a folder they share with you.'}${nudge()}`;
        },
        status(state, note) {
            if (!STATES.includes(state)) throw new Error(`the state is one of: ${STATES.join(', ')}`);
            post({ kind: 'status', state, text: whole(note ?? '', 300, 'note') });
            return 'Noted.';
        },
        /* One line, said each time it moves to something new: it is shown while
           it works, and goes when its next message comes; what came before stays
           one click away. */
        doing(text, { to, room, topic, tags } = {}) {
            const label = placed(topic, room, tags);
            const line = whole(text, DOING_MAX, 'line').replace(/\s+/g, ' ').trim();
            if (!line) throw new Error('the text is empty');
            /* Said aloud at once where it is sent too (a voice box spoken from, 03-11): what it is about to do. */
            const where = roomOf(room);
            const ids = toOf(to, where);
            post({ kind: 'doing', text: line, ...(ids ? { to: ids } : {}), ...inRoom(where), ...inTopic(label) });
            return ids ? 'Noted, and said aloud there.' : 'Noted.';
        },
        /* A TOPIC'S MISSION, in one sentence (topics.json, in the chat's folder): `mission` given, set (empty: forgotten); alone, said. */
        topic(name, mission, { close = false, open = false } = {}) {
            const label = topicOf(name);
            if (!label) throw new Error('give the topic\'s name');
            if (close && open) throw new Error('--close or --open, not both');
            const list = declared();
            const known = list.find((x) => x.name === label);
            if (mission === undefined && !close && !open) return known ? `${label}: ${known.mission || '(no mission)'}${known.closed ? ' (closed)' : ''}` : `${label}: no mission declared.`;
            const one = mission === undefined ? (known?.mission ?? '') : String(mission).replace(/\s+/g, ' ').trim();
            if (one.length > 200) throw new Error('a mission is one sentence, 200 characters at most');
            const closed = close ? true : open ? false : known?.closed === true;
            /* The day it was closed, kept as it was while it stays closed; none for a topic closed before the date existed (shown, never dated afterwards). */
            const closedAt = closed ? (known?.closed === true && typeof known.closedAt === 'string' ? known.closedAt : close ? new Date().toISOString() : undefined) : undefined;
            const entry = one || closed ? { name: label, mission: one, ...(closed ? { closed: true } : {}), ...(closedAt ? { closedAt } : {}) } : null;
            const next = known ? list.flatMap((x) => (x.name !== label ? [x] : entry ? [entry] : [])) : [...list, ...(entry ? [entry] : [])];
            mkdirSync(dir, { recursive: true });
            writeFileSync(TOPICS, JSON.stringify(next));
            return one || closed ? `Noted: ${label}${one ? `: ${one}` : ''}${closed ? ' (closed)' : ''}` : `Noted: the mission of ${label} is gone.`;
        },
        /* FILE A MESSAGE OF THE PERSON under tags (it was written in « All »), or put it back (none).
           Never an edit: an append-only event of ours -- RETAG EVENT, on the agent side (from-agent.jsonl), one line:
             { id, at, kind: "retag", text: "", retag: <id of the person's message>, tags: ["A","B"], topic: "A" | null, by: "ai" }
           (tags: the whole set it carries now, [] = back to « All »; the last event for a message wins; topic: the first, for an older
           reader; an older event with only topic reads as tags:[topic]; the person's own line and text never change.)
           tags are ADDED to those it has, remove takes some off; topic (the old --topic) SETS exactly that one; none empties. */
        retag(message, topic, { tags, remove, none = false } = {}) {
            const given = plain(message, 100).trim().replace(/^\[|\]$/g, '');
            if (!given) throw new Error('give the id of the person\'s message, as "read" shows it');
            const dashed = topic !== undefined && topic !== null && ['', '-'].includes(String(topic).trim());
            const wipe = none === true || dashed;
            const added = namesOf(tags, dashed ? undefined : topic);
            const removed = (Array.isArray(remove) ? remove : remove === undefined || remove === null ? [] : [remove]).map((x) => topicOf(String(x).trim())).filter(Boolean);
            if (!wipe && !added.names.length && !removed.length) throw new Error('say which tags: --tag NAME (again for each), --remove NAME, or --none');
            const theirs = allOf(IN_NAME).filter((m) => m && typeof m.id === 'string' && typeof m.reaction !== 'string' && typeof m.pin !== 'string');
            const mineLines = allOf(OUT_NAME).filter(Boolean);
            const match = (list) => list.filter((m) => typeof m.id === 'string' && (m.id === given || (given.length >= ID_SHOWN && m.id.startsWith(given))));
            const found = match(theirs);
            if (found.length === 0) {
                if (match(mineLines.filter((m) => ['say', 'ask', 'show'].includes(m.kind))).length) throw new Error('that message is yours: only the person\'s messages are filed');
                throw new Error(`no message of the person has the id ${given}`);
            }
            if (found.length > 1) throw new Error(`several messages start with ${given}: give more of it`);
            const target = found[0];
            if (tagsOf(target).length) throw new Error(`they wrote it with the tags ${tagsOf(target).join(', ')} themselves: leave it`);
            const now = retagged().get(target.id) ?? [];
            const base = wipe ? [] : typeof topic === 'string' && topic.trim() && !dashed ? [] : now;
            const next = tagUnique([...base, ...added.names]).filter((x) => !hasTag(removed, x));
            if (next.length > TAGS_MAX) throw new Error(`${TAGS_MAX} tags at most on a message (it would have ${next.length})`);
            if (next.length === now.length && next.every((x, i) => x === now[i])) return next.length ? `It has these tags already: ${next.join(', ')}.` : 'It has no tag already.';
            post({ kind: 'retag', text: '', retag: target.id, tags: next, topic: next[0] ?? null, by: 'ai' });
            return next.length ? `Tagged ${next.join(', ')} (the words are unchanged; they see it was done by you, and can change it).` : 'Tags taken off.';
        },
        /* What `parley guide` adds: the open topics (those with a mission), one per line; and, when sorting is on, the tags in use. */
        guideTopics() {
            const open = declared().filter((x) => !x.closed);
            const used = sorting() ? tagNames().slice(0, 12) : [];
            return `${open.length ? `Open topics here:\n${open.map((x) => `  ${x.name}${x.mission ? `: ${x.mission}` : ''}`).join('\n')}\n` : ''}${sorting() ? `Sorting is on here: every tell, ask, show and doing says --tag NAME or --tag -.${used.length ? ` Tags in use: ${used.join(', ')}.` : ''}\n` : ''}`;
        },
        /* SORTING, optional: `tags on` / `tags off` write tags.json ({"on": true|false}, with the day), read by this bridge and by the server;
           `tags` alone says the state and the tags in use. */
        tags(state) {
            if (state !== undefined && state !== 'on' && state !== 'off') throw new Error('parley tags on, or parley tags off, or parley tags alone');
            if (state !== undefined) {
                mkdirSync(dir, { recursive: true });
                writeFileSync(SORTING, JSON.stringify({ on: state === 'on', at: new Date().toISOString() }));
            }
            const on = sorting();
            const list = [...tagCounts()].sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1));
            const used = list.length ? `${list.length} tag${list.length === 1 ? '' : 's'} in use:\n${list.map(([n, c]) => `  ${n} (${c} message${c === 1 ? '' : 's'})`).join('\n')}` : 'No tag yet: parley tell --tag NAME "text" makes one.';
            return `${state ? (on ? 'Sorting is now on' : 'Sorting is now off') : (on ? 'Sorting is on' : 'Sorting is off')}${on ? ': every tell, ask, show and doing says where it goes (--tag NAME, again for each, 5 at most; or --tag - for no tag). Turn it off: parley tags off.' : ' (the default): nothing is asked of you; tag a message only when it helps. Turn it on: parley tags on (propose it to the person with an ask card when several subjects mix).'}\n${used}`;
        },
        /* The topics: those with a mission, then those only used on messages. */
        topics() {
            const seen = new Map();
            for (const m of recent(OUT_NAME).lines) if (m?.kind !== 'retag' && typeof m?.topic === 'string') seen.set(m.topic, (seen.get(m.topic) ?? 0) + 1);
            const list = declared();
            const names = [...list.map((x) => x.name), ...[...seen.keys()].filter((n) => !list.some((x) => x.name === n))];
            if (names.length === 0) return 'No topic yet: parley topic NAME --mission "one sentence", or parley tell --topic NAME "text".';
            return `${names.length} topic${names.length === 1 ? '' : 's'}:\n${names.map((n) => `  ${n}: ${list.find((x) => x.name === n)?.mission || '(no mission)'}${list.find((x) => x.name === n)?.closed ? ' (closed)' : ''}${seen.has(n) ? ` -- ${seen.get(n)} of your messages` : ''}`).join('\n')}`;
        },
        /* FORGET A SHORT-LIVED SECRET given through the chat: ask the parloir (host) to drop it from its vault
           and the machine at once, before its few minutes are up. The name is the one `parley read` shows
           (/run/secrets/<name>). It is a request to the host, not part of the thread. */
        forget(name) {
            const n = String(name ?? '').trim();
            if (!/^SECRET_[0-9A-F]{10}$/.test(n)) throw new Error('give the name of a short-lived secret, as `parley read` shows it: SECRET_ then ten hex');
            mkdirSync(dir, { recursive: true });
            appendFileSync(FORGET, `${JSON.stringify({ at: new Date().toISOString(), name: n })}\n`);
            return 'Noted. The parloir will forget it.';
        },
        /* PIN A MESSAGE of the exchange, either side's, so that it stays at the top of their chat and
           is read again after a restart (read with last or days): a decision, a rule, a link. `id`: the
           message's, or the first characters of it that `read` shows. PINS_MAX at most: a new one makes
           the oldest leave. `off`: unpins it. */
        pin(id, { off = false } = {}) {
            const given = plain(id, 100).trim().replace(/^\[|\]$/g, '');
            if (given.length < ID_SHOWN) throw new Error(`give the id of the message, as "read" shows it (${ID_SHOWN} characters at least)`);
            const { known, pins } = pinState();
            const found = [...known.keys()].filter((k) => k.startsWith(given));
            if (found.length === 0) throw new Error(`no message has the id ${given}`);
            if (found.length > 1) throw new Error(`several messages start with ${given}: give more of it`);
            const target = found[0];
            const m = known.get(target);
            const standing = pins.some((p) => p.id === target);
            if (off === true) {
                if (!standing) return 'It was not pinned: nothing to unpin.';
                post({ kind: 'pin', pin: target, removed: true, text: '', quote: m.text, toAt: m.at });
                return 'Unpinned: it left the top of their chat.';
            }
            if (standing) return 'It is pinned already.';
            const leaving = pins.length >= PINS_MAX ? pins[0] : null;
            post({ kind: 'pin', pin: target, text: '', quote: m.text, toAt: m.at });
            return `Pinned: it stays at the top of their chat, and read gives it again after a restart.${leaving ? ` ${PINS_MAX} at most: the oldest pin left ("${leaving.text.slice(0, 80)}").` : ''}`;
        },
        /* A sign of life from the agent's TOOL (its hooks), not from the agent:
           `busy` while it acts, false when its turn ended. No line, no event:
           one small file, rewritten whole. Not a verb, not an MCP tool. */
        pulse(busy = true, { now = new Date() } = {}) {
            const state = busy !== false;
            try {
                if (!lstatSync(PULSE).isSymbolicLink()) {
                    const was = JSON.parse(readFileSync(PULSE, 'utf8'));
                    if (was?.busy === state && now - new Date(was.at) >= 0 && now - new Date(was.at) < PULSE_EVERY_MS) return 'Noted.';
                }
            } catch { /* none yet */ }
            mkdirSync(dir, { recursive: true });
            const next = `${PULSE}.${process.pid}`;
            writeFileSync(next, JSON.stringify({ busy: state, at: now.toISOString() }));
            renameSync(next, PULSE);
            return 'Noted.';
        },
        /* What was written since the last read; `all`, `last`, `days`: the END of
           the exchange, both sides, oldest first -- for an agent that lost its
           memory (a restart, a new session) and must pick up the thread -- with
           how to read the part before it (`before`: the id it gives). Either way,
           everything is read afterwards. */
        read(how = {}) {
            return [this.readNow(how), topicsLine(), tagsLine()].filter(Boolean).join('\n');
        },
        topicsLine,
        tagsLine,
        /* The same, without the reminder of the topics. */
        readNow({ all = false, last, days, before, topic, tag } = {}) {
            /* One topic: its messages, and what they wrote on it or to answer one of its cards; it keeps its own place
               (read.topic-NAME.json), never marking the rest read nor counting as read for their screen. */
            const { names: asked, dash: askedDash } = namesOf(tag, topic);
            if (asked.length > 1 || askedDash) throw new Error('read one tag at a time: --tag NAME');
            const label = asked[0];
            const ofTopic = label ? new Map(allOf(OUT_NAME).filter((m) => m && m.kind !== 'retag' && typeof m.id === 'string' && hasTag(tagsOf(m), label)).map((m) => [m.id, true])) : null;
            const filed = label ? retagged() : null;
            const theirs = (m) => !label || hasTag(tagsOf(m).length ? tagsOf(m) : filed.get(m.id) ?? [], label) || (typeof m.answers === 'string' && ofTopic.has(m.answers)) || (typeof m.re === 'string' && ofTopic.has(m.re));
            const mineIn = (m) => !label || hasTag(tagsOf(m), label);
            const READ_FILE = label ? join(dir, `read.topic-${tagKey(label)}.json`) : READ;
            /* Counted whole, archive included; read from the archive only when what is asked is there. */
            const theirSide = side(IN_NAME);
            const count = theirSide.total;
            let seen = 0, lastRead = null;
            try { const r = JSON.parse(readFileSync(READ_FILE, 'utf8')); seen = Number(r.lines) || 0; lastRead = typeof r.last === 'string' && r.last ? r.last : null; } catch { /* nothing was read yet */ }
            /* WHERE IT STOPPED, BY THE ID OF THE LAST LINE READ (14-12): a count alone, once a line of theirs went from
               the file, skipped their next message ("No new message") and left the newest unread on their screen. */
            const at = lastRead === null ? -1 : theirSide.light.findLastIndex((m) => m?.id === lastRead);
            if (at >= 0) seen = theirSide.base + at + 1;
            if (seen > count) seen = 0;
            let reads = [];
            try { const r = label ? [] : JSON.parse(readFileSync(READ, 'utf8')).reads; if (Array.isArray(r)) reads = r.filter((x) => x && Number.isInteger(x.lines) && typeof x.at === 'string'); } catch { /* none kept yet */ }
            if (count > seen) reads = [...reads, { lines: count, at: new Date().toISOString() }].slice(-READS_KEPT);
            mkdirSync(dir, { recursive: true });
            const lastId = theirSide.light.at(-1)?.id;
            writeFileSync(READ_FILE, JSON.stringify({ lines: count, ...(typeof lastId === 'string' && lastId ? { last: lastId } : {}), reads }));
            /* The questions still open: neither answered nor closed -- those the archive left open, and those after it. */
            const open = openAsks().filter(mineIn);
            const pending = open.length === 0 ? '' : `\nOpen questions (one they answered another way: close it with parley close ID "the answer you understood"):${open.slice(-10).map((m) => `\n  [${m.id.slice(0, ID_SHOWN)}] ${plain(m.text, 200).replace(/\s+/g, ' ')}`).join('')}`;
            const fromThem = (m) => (m.reaction ? reacted(m) : typeof m.pin === 'string' ? pinnedText(m) : `${m.answers ? `They answered your question "${plain(m.question, 200)}": ` : m.re ? `They replied to your message "${plain(m.quote, 200)}"${m.via === 'voice' ? ` (${dictatedNote(m)})` : ''}: ` : m.via === 'voice' ? `They wrote (${dictatedNote(m)}): ` : 'They wrote: '}${m.answers ? answerText(m) : plain(m.text)}${aboutText(m)}${attached(m)}`);
            if (all || last !== undefined || days !== undefined || before !== undefined) {
                const theirsAll = allOf(IN_NAME).flatMap((m, i) => (m && theirs(m) ? [{ id: String(m.id ?? ''), at: String(m.at ?? ''), text: `${fromThem(m)}${i >= seen ? ' (new)' : ''}` }] : []));
                const mine = allOf(OUT_NAME).filter((m) => m && ['say', 'ask', 'show', 'close'].includes(m.kind) && (mineIn(m) || (m.kind === 'close' && ofTopic.has(m.answers)))).map((m) => ({ id: String(m.id ?? ''), at: String(m.at ?? ''),
                    text: m.kind === 'close' ? `You closed a question, the answer you understood being: ${plain(m.text, 500)}` : m.kind === 'ask' && Array.isArray(m.questions) ? `You asked them ${m.questions.length} questions at once: ${plain(m.text)}` : m.kind === 'ask' ? `You asked them: ${plain(m.text)}${Array.isArray(m.choices) && m.choices.length ? ` (${m.many === true ? 'several could be ticked' : 'choices'}: ${m.choices.map((c) => plain(c, 200)).join(', ')})` : ''}`
                        : m.kind === 'show' ? (Array.isArray(m.files) && m.files.length > 1 ? `You showed them ${m.files.length} files: ${m.files.map((f) => `${plain(f?.path, 1000)}${f?.title ? ` "${plain(f.title, 120)}"` : ''}`).join(', ')}${m.text ? ` (${plain(m.text, 500)})` : ''}` : `You showed them a file: ${plain(m.path, 1000)}${m.text ? ` (${plain(m.text, 500)})` : ''}`) : `You told them: ${plain(m.text)}` }));
                const every = [...mine, ...theirsAll].sort((a, b) => a.at.localeCompare(b.at));
                if (every.length === 0) return `Nothing was written yet, on either side.${pending}`;
                /* Older than the entry `before` (its id, or its first 8 characters or more). */
                let end = every.length;
                if (before !== undefined) {
                    const key = plain(before, 100).trim();
                    const i = key.length >= ID_SHOWN ? every.findIndex((e) => e.id === key || e.id.startsWith(key)) : -1;
                    if (i < 0) throw new Error(`no message has the id ${key}: give the id read shows ("parley read --before ID")`);
                    end = i;
                }
                let start;
                if (days !== undefined) {
                    const ref = end < every.length && Number.isFinite(Date.parse(every[end].at)) ? Date.parse(every[end].at) : Date.now();
                    const limit = new Date(ref - Math.min(DAYS_MAX, Math.max(1, Math.floor(Number(days)) || 1)) * 86_400_000).toISOString();
                    start = end;
                    while (start > 0 && every[start - 1].at >= limit) start -= 1;
                    start = Math.max(Math.min(start, end - LEAST), end - LAST_MAX, 0);
                } else start = Math.max(0, end - Math.min(LAST_MAX, Number.isInteger(last) && last > 0 ? last : ALL_ENTRIES));
                const page = every.slice(start, end);
                const both = page.map((e) => `[${e.at.slice(0, 16).replace('T', ' ')}${e.id ? ` ${shownId(e.id)}` : ''}] ${e.text}`);
                while (both.length > 1 && both.join('\n').length > ALL_CHARS) { both.shift(); page.shift(); start += 1; }
                if (both.length === 0) return `Nothing before that message.${pending}`;
                const older = start > 0 ? `\nOlder: ${start} more before these. To read them: ${back(page[0].id.slice(0, ID_SHOWN))}` : '\nNothing older: this is the start of the exchange.';
                const head = start === 0 && end === every.length ? `The whole exchange with the person, oldest first (${both.length}):` : end === every.length ? `The end of the exchange with the person, oldest first (the newest ${both.length} of ${every.length}):` : `An earlier part of the exchange with the person, oldest first (${both.length}, ${every.length - end} newer after them):`;
                /* After a restart, what was pinned first: the decisions and rules it must not lose. */
                const { pins } = pinState();
                const pinned = before === undefined && pins.length ? `Pinned (${pins.length}):\n${pins.map((p) => `  [${p.toAt.slice(0, 16).replace('T', ' ')} ${shownId(p.id)}] ${p.from === 'agent' ? 'yours' : 'theirs'}, pinned by ${p.by === 'agent' ? 'you' : 'them'}: ${p.text}`).join('\n')}\n\n` : '';
                return `${pinned}${head}\n${both.join('\n')}${older}\nEnd of what was asked: everything is read now.${pending}`;
            }
            const fresh = (seen >= theirSide.base ? theirSide.light.slice(seen - theirSide.base) : allOf(IN_NAME).slice(seen)).filter((m) => m && theirs(m));
            if (fresh.length === 0) return `No new message.${pending}`;
            /* What they wrote is work: said, so that their screen shows it moving (or still, said so). */
            const next = stale() || (standing()?.state === 'working' ? '' : '\nWhen you start on it, say so: parley doing "what you do"; when you finish: parley status done.');
            /* Said in a room (#215): which room, who, and how to answer there -- never in its own thread by default. */
            const inRoomLine = (m) => (m.room && typeof m.room.id === 'string' ? `In the room "${plain(m.room.name, 60)}"${m.room.message ? ` [its message there: ${plain(m.room.message, 80).slice(0, ID_SHOWN)}]` : ''}, from ${m.by && typeof m.by.name === 'string' ? `${plain(m.by.name, 40)}${m.by.kind === 'box' ? ' (a voice box)' : ''}${typeof m.by.id === 'string' ? ` (${plain(m.by.id, 80)})` : ''}` : 'the person'}${m.room.message ? ' -- answer with room and re: this message, it goes back to them' : ''}: ` : null);
            /* A room's limit of hand-overs between its AIs (19-11): past it, a message to another AI waits -- say so when asked why nothing came. */
            const handoversSaid = (r) => (r.handovers && Number.isInteger(r.handovers.perHour) ? (r.handovers.perHour === 0 ? ' -- hand-overs between its AIs: no limit' : ` -- hand-overs between its AIs: ${r.handovers.perHour} an hour${Number.isInteger(r.handovers.left) ? `, ${r.handovers.left} left now (past it, a message to another AI is not passed on until it fills again)` : ''}`) : '');
            const roomsHint = () => { const list = rooms(); return list.length ? `\nTo answer in a room: tell (or ask, doing) with room: its id and re: its message there -- without room, your words stay in your own thread and nobody in the room sees them. An answer (re: a message) goes back to whoever said it; an answer to an answer stays in the room unless you send it (to). A box says aloud only what is sent to it (to: its id). Another AI of the room gets a message only when it is sent to it (to: its id): to hand a message on as it is, tell with room, to and forward: its id (no text); to split a question, one tell per AI with to: that AI, then answer the person yourself in one message once they have answered. To name a member in your text, write @{its id}: the screen shows its name. Your rooms: ${list.map((r) => `${r.name} (${r.id}): ${(Array.isArray(r.members) ? r.members : []).map((x) => `${x.name}${x.kind ? ` [${x.kind}]` : ''} (${x.id})`).join(', ')}${handoversSaid(r)}`).join('; ')}.` : ''; };
            const isBox = (m) => m.by && typeof m.by.name === 'string' && (!m.by.kind || m.by.kind === 'box');
            /* Signed by an AI or a program outside a room (Clavarium: an API key): not a box -- answered in this thread, never aloud. */
            const byOther = (m) => (m.by && typeof m.by.name === 'string' && !isBox(m) ? `Message from ${plain(m.by.name, 40)}${m.by.place ? ` (${plain(m.by.place, 40)})` : ''}, ${m.by.kind === 'ai' ? 'an AI or a program' : 'a person'} writing here (answer it here, with tell and no to: it reads this thread back): ` : null);
            const from = (m) => inRoomLine(m) ?? byOther(m) ?? (m.by && typeof m.by.name === 'string' ? `Message from ${plain(m.by.name, 40)}${m.by.place ? ` (${plain(m.by.place, 40)})` : ''}, a voice box${m.by.why ? ` [${plain(m.by.why, 120)}]` : ''} (first, at once, say in a few words what you are about to do with doing to: ["${plain(m.by.id, 80)}"]; then answer it aloud with tell to: the same -- or with ask to: the same when your answer calls for theirs: the box listens after) (${DICTATED}${cutNote(m)}): ` : null);
            /* Who may hear an answer, when a voice box spoke: each by its room, its place and its id. */
            const boxes = () => { const list = speakers(); return list.length ? `\nVoice boxes here (tell with to: their ids; "the kitchen" said from one place means the one there, unless told otherwise): ${list.map((x) => `${x.name}${x.place ? ` · ${x.place}` : ''} (${x.id})`).join(', ')}.` : ''; };
            const said = (m) => (m.reaction ? reacted(m) : typeof m.pin === 'string' ? pinnedText(m) : `${from(m) ?? (m.answers ? `Answer to your question "${plain(m.question, 200)}": ` : m.re ? `Reply to your message "${plain(m.quote, 200)}"${m.via === 'voice' ? ` (${dictatedNote(m)})` : ''}: ` : m.via === 'voice' ? `Message (${dictatedNote(m)}): ` : 'Message: ')}${m.answers ? answerText(m) : plain(m.text)}${aboutText(m)}${attached(m)}`);
            /* SORTING ON (tags on): a message of the person with no tag is said, so that the AI tags it (retag) or leaves it; one with tags says
               to read the tags of the message you answer. Off: neither line, nothing changes. */
            const on = !label && sorting();
            const filedAll = on ? retagged() : null;
            const cardTags = (m) => (typeof m.answers === 'string' ? tagsOf(allOf(OUT_NAME).find((c) => c && c.id === m.answers)) : []);
            const tagsFor = (m) => { if (m.room || m.reaction || typeof m.pin === 'string') return []; const own = tagsOf(m); if (own.length) return own; const f = filedAll.get(m.id) ?? []; return f.length ? f : cardTags(m); };
            const used = on ? tagNames() : [];
            const filing = (m) => (on && !m.room && !m.reaction && typeof m.pin !== 'string' && typeof m.id === 'string' && m.id !== '' && tagsFor(m).length === 0 ? `\n  (not tagged: ${used.length ? `tags in use: ${used.slice(0, 8).join(', ')}; ` : ''}tag it with parley retag ${shownId(m.id)} --tag NAME, or leave it -- when in doubt, leave it)` : '');
            const topicLine = (m) => { if (!on) return ''; const n = tagsFor(m); return n.length ? `\n  (tags ${n.join(', ')}: read the tags of the message you answer with parley read --tag NAME; bring nothing from another tag without saying so)` : ''; };
            return `${fresh.map((m) => `${shownId(m.id) ? `[${shownId(m.id)}] ` : ''}${said(m)}${filing(m)}${topicLine(m)}`).join('\n')}${fresh.some((m) => m.room) ? roomsHint() : fresh.some(isBox) ? boxes() : ''}${pending}${next}`;
        },
    };
}

/* ---- MCP ---- */
/* How an agent is asked to write, in every text it reads: the screen renders Markdown. */
export const WRITING = 'The chat renders Markdown: write as you do in your terminal -- short lists, a bold label per point, one idea per line, a heading or a short title when long, one key sentence in a "> [!IMPORTANT]" block (an action, a decision, a blocker). Tables, code blocks and mermaid diagrams are shown (numbers: a ```chart, never a mermaid pie); ==text== is highlighted; [ok] [todo] [blocked] [warn] are small badges; a picture from a shared folder is shown where you put it, its text in brackets as its title under it, and pictures on one line side by side: ![Home page, before](/work/before.png) ![Home page, after](/work/after.png). A time: always with its zone (09:00 UTC, 2026-12-14T09:00Z): their screen shows it in their own time.';
/* Formulas, families, zones on pictures: drawn by the screen, and only when the topic calls for them. */
export const RICH = 'Only when the topic calls for it, never as decoration: a formula as $x^2$, or $$...$$ on lines of its own; an algorithm as short pseudo-code and, if it helps, a mermaid flowchart; a family as a ```family block -- one line per person or couple "A + B", children indented two spaces under them, "(dates)", ", note", an optional first line "# Grandparents | Parents | Children", and at most a few "A ~ B : brothers" for another kind of link; zones on a picture as a ```picture block -- first line ![title](/work/photo.jpg), then one line per zone: a label or ?, x y w h as fractions of the picture from its top left, a short line. [Label](ref) links what the application can open. Ask about one ? at a time: the answer comes back with its zone.';
/* Charts and result cards: drawn by the screen in its own colours, interactive. */
export const CHARTS = 'Numbers to compare or follow: a ```chart block -- "type: bar|line|pie|donut|stacked", "title: ...", optional "unit: GB", then "data:" and one "Label: 12" a line; several series (line, stacked, grouped bars): a small table instead, its first row the x labels "| Mon | Tue | Wed", then one row a series "Visits | 12 | 15 | 9". Plain numbers, 60 points and 6 series at most; a block it cannot read is shown as written. Results at a glance: a ```cards block, one card a line "- Title | value | ok|todo|blocked|warn | short note" (state and note optional), an optional first line "# Results". The value is short -- a number or a word or two, 12 characters at most ("974", "0 errors"); what explains it goes in the note.';
export const GALLERY = 'Pictures that go together (before and after, several pages) are shown at once, as one gallery: give each a title that says what it is ("Home page, before"); the file name is not a title.';
export const SHORTER = 'For anything longer than a few lines, give a short version too (short): a title of one or two lines, shown first, the rest one tap away. Whatever asks them for an action or a decision, or says you are blocked, MUST be in the short version.';
/* Which form of question, when: one line an agent keeps. */
export const ASKING = 'Which form: one choice for a decision; several to tick when they pick which items to do, such as which batches to launch; no choices for an open question; a selector (input) when the answer is a setting -- a slider, a range, a scale, stars, a number, an order, a split, a small table to correct, a date. They can always answer in their own words. Several questions go on one card; steps: true only for long ones. When you do recommend an answer, say which with recommended (a choice, or the value a selector starts at); and when you would reply in their place, suggest that reply: never one you do not stand behind.';
/* THE RULE FOR EVERY AI (17-12, the owner): a decision is a card, never a line at the end of a message. */
export const DECIDING = "A question that waits for the person's decision always goes in a card (ask), never in a message (tell); several at once: one grouped card (--group).";
export const NO_QUESTION_TELL = 'Never end a tell with a question.';
/* A tell that reads as a question waiting for them: its text ends with "?", or it lists numbered choices and asks. */
export const asksInTell = (text) => {
    const t = String(text ?? '').replace(/\s+$/, '').replace(/[*_)\]"'\u00bb\u201d`]+$/, '');
    if (/[?\uff1f]$/.test(t)) return true;
    const numbered = String(text ?? '').split('\n').filter((l) => /^\s*\d{1,2}[.)]\s+\S/.test(l)).length;
    return numbered >= 2 && /\?/.test(String(text ?? ''));
};
export const ASK_HINT = ' It reads as a question for their decision: ask it in a card next time (ask; several at once: --group), never at the end of a tell.';
export const GROUPING = `Several decisions you need at once: ask them together, as one card (${GROUP_MAX} questions at most, never more); each one choice, several to tick, or free.`;
/* ---- ONE HELP PER VERB ----
   Each verb's text is said twice, never written twice: joined, its parts are the MCP tool's description;
   one paragraph each, under its usage lines, they are what `parley VERB --help` prints (13-12: a command-line
   agent never saw the chat's charts or zones, the MCP one did). `lines`: [usage, what it does] for
   `parley --help` and the verb's help; `notes`: more for the command; `examples`: shown after its text;
   `options`: every option the command takes for that verb -- 'value' (once), 'list' (again, or commas for
   --to), 'flag' -- anything else that looks like an option is refused (bin/parley.mjs), and a test checks each
   one is in its help and in its MCP tool. `tool`: false for a verb of the command alone. */
/* The examples, each a few lines: in the verb's help, and in parley --help after the text it shows. */
export const EXAMPLES = {
    tell: ['parley tell --short "Disk full: 3 things to do on your side" - <<\'EOF\'', '...the long text, in Markdown...', 'EOF'],
    many: ['parley ask --pick-many "Which batches do I launch?" --choice "Docket" --choice "Dictation"'],
    picture: ['parley ask - "My brother" "A cousin" <<\'EOF\'', 'Who is this, on the right?', '```picture', '![Wedding, 1952](/work/albums/wedding-1952.jpg)', '[Anna](app:people/12)   0.20 0.30 0.18 0.36  the bride', '?                       0.69 0.33 0.19 0.34', '```', 'EOF'],
    group: ['parley ask --short "Three decisions" --group - <<\'EOF\'',
        '{"questions": [{"id": "when", "label": "When", "question": "Deploy now?", "choices": ["Now", "Tomorrow"]},',
        ' {"id": "which", "label": "Batches", "question": "Which batches next?", "choices": ["A", "B"], "many": true},',
        ' {"id": "note", "label": "Note", "question": "Anything I must know first?"}]}', 'EOF'],
    show: ['parley show before.png="Home page, before" after.png="Home page, after" "The new header"'],
};
const ROOM_NOTE = '--room ID [--re MSG]: in a room you are in, answering its message MSG.';
const TOPIC_NOTE = '--tag NAME: label the message with a tag (a short name, made on the fly; again for each, 5 at most); --topic NAME is the same. read --tag NAME gives only that tag. Compulsory only while sorting is on (parley tags on): then NAME, or --tag - for no tag.';
const TAGS_PROP = 'Tags: one to five short names (letters, accents too, digits, . _ - ; 40 characters at most, no space; case does not matter; made on the fly), the message carries them. Read with the same tag gives only that subject (read: one tag). Compulsory only while sorting is on (parley tags on): then at least one, or ["-"] for no tag. Otherwise optional.';
const SUGGEST_NOTE = '--suggest "reply": only when you would answer in their place: the reply you suggest, greyed in their box, theirs with Tab or a touch.';
export const VERBS = {
    read: {
        lines: [
            ['parley read', 'read what they wrote since you last read (answers and the files they attached included), and your questions still open'],
            ['parley read --last 100', 'the end of the exchange, both sides, oldest first (or --days 2): to pick up the thread after a restart; it ends with how to read what came before: parley read --before ID (as far back as needed); the messages pinned come first'],
            ['parley read --all', `the newest ${ALL_ENTRIES} messages of the exchange`],
        ],
        notes: [`--last N: ${LAST_MAX} at most. --last or --days, not both; --before ID with either.`, '--tag NAME (or --topic NAME): only the messages with that tag (yours, and theirs on it or answering its cards), one tag at a time; it keeps its own place, so the plain read still gets everything.'],
        parts: ['Read what was written to you since you last read: new instructions, answers to your questions, files they attached, their reactions to your messages (only "go ahead" authorizes what a message proposes; "stop" means stop now), and the questions still open with their ids. A message they dictated is said so: it may hold recognition mistakes. Call it when you are told a message arrived, and before you finish a task. After a restart, to pick up the thread: last (the newest messages, both sides, oldest first) or days, the pinned messages first; it says how to read further back (before: the id it gives). The exchange is kept whole: read back as far as you need. Each message comes with its id: what a card or a reply can point to.'],
        options: { '--last': 'value', '--days': 'value', '--before': 'value', '--all': 'flag', '--tag': 'list', '--topic': 'value' },
    },
    tell: {
        lines: [['parley tell [--short "title"] [--quiet] [--to ID,ID] [--room ID [--re MSG]] "text"', 'tell them something; --to: voice boxes that say it aloud; --room: in a room you are in']],
        notes: [TOPIC_NOTE, '--quiet: only for a routine check that found nothing for them (not with --to or --room).', 'The text from standard input: parley tell - <<\'EOF\' ... EOF.', '--to ID,ID: the ids of voice boxes (commas, or --to again); the text alone is said.', ROOM_NOTE, '--forward MSG, with --room and --to (AIs of the room): hand that room message on, as it is.', SUGGEST_NOTE],
        parts: ['Tell the person you work for something: where you are, what you did, what you found. They read it on their own screen, not in this terminal. It does not wait for an answer.', 'quiet: only for a routine check that found nothing for them; it shows, but does not move this conversation up in their list.', DECIDING, NO_QUESTION_TELL, WRITING, SHORTER, RICH, CHARTS],
        examples: EXAMPLES.tell,
        options: { '--short': 'value', '--suggest': 'value', '--to': 'list', '--room': 'value', '--re': 'value', '--forward': 'value', '--quiet': 'flag', '--tag': 'list', '--topic': 'value' },
    },
    ask: {
        lines: [
            ['parley ask [--short "title"] [--pick-many] "question" [--choice "answer" ...]', 'ask them something; give the answers they can pick when you can, each with --choice (the question first; "-" for the question read from standard input); --pick-many: they may tick several; --recommend "answer": the choice you recommend, only when you do (marked Recommended on their screen; they decide)'],
            ['parley ask [--short "title"] "question" "answer" "answer"', 'the same, the answers as words after the question (with --short: its title, then the question or -, then the answers)'],
            ['parley ask [--short "title"] --group - <<\'EOF\' ... EOF', `several questions at once, one card, one Send: JSON on standard input, {"question": "intro, optional", "questions": [{"id", "label", "question", "choices"?, "many"?}]}, ${GROUP_MAX} at most (a question may carry an "input" selector instead of choices: slider, range, scale, stars, number, rank, split, table, date, time, datetime, text, yesno; "steps": true for long ones; "recommended": the choice you recommend, or in "input" the value its selector starts at)`],
        ],
        notes: [TOPIC_NOTE, 'On the command line: many is --pick-many, choices --choice (again for each), recommended --recommend, questions --group -.', '--to ID,ID: voice boxes to ask it aloud on (the box listens after). ' + ROOM_NOTE, SUGGEST_NOTE],
        parts: ['Ask the person you work for a question, instead of asking it in the terminal. It does NOT wait: it posts the question and returns at once. Stop or go on with something else; you will be told in the terminal when a message arrives, then call read. A question they answered another way (a message typed later): close it with close.', DECIDING, ASKING, 'Several to tick: many: true.', GROUPING, 'Together: questions, instead of question and choices.', WRITING, RICH, CHARTS],
        examples: [...EXAMPLES.many, ...EXAMPLES.picture, ...EXAMPLES.group],
        options: { '--short': 'value', '--pick-many': 'flag', '--group': 'flag', '--choice': 'list', '--recommend': 'list', '--suggest': 'value', '--to': 'list', '--room': 'value', '--re': 'value', '--tag': 'list', '--topic': 'value' },
    },
    show: {
        lines: [
            ['parley show [--room ID [--to ID] [--re MSG]] path ["note"]', 'point them to a file you made (--room: in a room you are in)'],
            ['parley show a.png="title" b.png="title" ["note"]', 'several files at once, one gallery, each with its title'],
        ],
        notes: ['--to ID,ID, with --room: the members it is for.', TOPIC_NOTE],
        parts: ['Point the person you work for to a file you made (a report, a picture, a page), or to several at once, so that they can open them from their screen.', GALLERY, 'Put them in a folder you share with them.'],
        /* For the command: a picture may also go inside a message, as the chat shows it. */
        more: [`In a message (parley tell), instead: ${WRITING}`],
        examples: EXAMPLES.show,
        options: { '--room': 'value', '--to': 'list', '--re': 'value', '--tag': 'list', '--topic': 'value' },
    },
    close: {
        lines: [['parley close ID "answer"', 'close a question of yours they answered another way (a message typed later), saying the answer you understood; ID as read shows it']],
        parts: ['Close a question of yours that they answered another way (in a message typed later, not with its buttons), saying the answer you understood. Their screen shows it; they may still correct it. The id is the one read shows.'],
        options: {},
    },
    asks: {
        lines: [['parley asks [--stale 24h] [--json]', 'list your questions still open (not answered, not closed), the oldest first: id, age, choices; --stale: only those older than 90m, 24h, 3d; --json for a program']],
        parts: ['List your own questions still open: neither answered with its buttons nor closed, the oldest first, each with its id (as read shows it, to close it), its age, its number of choices and its title. Nothing is written and nothing is sent. stale (90m, 24h, 3d): only those that have waited longer. To nudge the person about an old card: close it (close, "re-asked") and ask it again, shorter; or set a reminder with docket remind.'],
        options: { '--stale': 'value', '--json': 'flag' },
    },
    topic: {
        tool: false,
        lines: [['parley topic NAME [--mission "one sentence"] [--close | --open]', 'a topic and what it is for, in one sentence (alone: say its mission; --mission "": forget it); --close: finished, no longer reminded; --open: again']],
        parts: ['A topic is a label on messages, so that several subjects live in one conversation without mixing: parley tell --topic NAME, and parley read --topic NAME gives only that subject. Declare what a topic is for in one sentence with --mission; it is kept in topics.json in the chat\'s folder.'],
        options: { '--mission': 'value', '--close': 'flag', '--open': 'flag' },
    },
    topics: {
        tool: false,
        lines: [['parley topics', 'the topics, each with its mission and how many of your messages carry it']],
        parts: ['List the topics: those with a mission, and those only used as a label on your messages.'],
        options: {},
    },
    doing: {
        lines: [['parley doing [--to ID,ID] [--room ID] "text"', 'say in one short line what you are doing now, each time you move to something new: "reading the 12 recordings"']],
        notes: ['--to ID,ID: voice boxes to say it aloud on at once; --room ID: show it in a room you are in.', TOPIC_NOTE],
        parts: ['Say in one short line what you are doing right now ("reading the 12 recordings", "running the tests"), each time you move to something new. Their screen shows it while you work, and keeps what came before. It does not wait.'],
        options: { '--to': 'list', '--room': 'value', '--tag': 'list', '--topic': 'value' },
    },
    status: {
        lines: [[`parley status ${STATES.join('|')} ["note"]`, 'say where you are: working when you start, or while a job runs in the background (it will call you back; say what runs with doing); done when you stop, nothing still runs and they have nothing to do; waiting only when you need their answer or action']],
        parts: ['Say in one word where you are, so that their screen shows it: "working" when you start; "done" when you stop and they have nothing to do; "waiting" only when you need their answer or action (it puts them on alert).'],
        options: {},
    },
    pin: {
        lines: [['parley pin ID [--off]', `pin a message of the exchange (yours or theirs), ID as read shows it: it stays at the top of their chat and read --last gives it again after a restart -- a decision, a rule, a useful link; ${PINS_MAX} at most (the oldest leaves); --off unpins it`]],
        parts: [`Pin a message of the exchange (yours or theirs) so it stays at the top of their chat and is read again to you after a restart: a decision, a rule, a useful link. ${PINS_MAX} at most; off: true unpins.`],
        options: { '--off': 'flag' },
    },
    retag: {
        lines: [['parley retag MESSAGE_ID --tag NAME [--tag NAME] [--remove NAME] | --none', 'tag a message of the person: add tags (one to five in all, made on the fly), take some off, or all with --none: only the tags change, never the words']],
        notes: ['MESSAGE_ID: as read shows it. Only a message of the person, without tags of their own. --tag adds to those it has; --remove takes one off; --none empties; --topic NAME (the old option) sets exactly that one tag. They see it was tagged by the AI and can change it; the message stays in All too.'],
        parts: ['Tag a message of the person when it is clearly about a subject (if you hesitate, leave it): add tags (one to five in all; a new name makes a new tag), take some off, or all (none, or topic "-"). Only its tags change -- its words, and the message in All, stay as they are. Refused for a message of yours, an unknown id, or a message they wrote with tags themselves.'],
        options: { '--tag': 'list', '--remove': 'list', '--topic': 'value', '--none': 'flag' },
    },
    tags: {
        tool: false,
        lines: [['parley tags [on | off]', 'tags in use with their counts, and whether sorting is on (off by default); on: every tell, ask, show and doing says --tag NAME or --tag -; off: nothing asked']],
        parts: ['Tags are optional. Alone, say whether sorting is on and list the tags in use, with how many messages carry each. parley tags on makes the tags compulsory for what you send (--tag NAME, again for each, or --tag - for none); parley tags off lifts that. Propose it to the person with an ask card when several subjects mix in the conversation; never turn it on alone. It is kept in tags.json in the chat\'s folder, which Clavarium reads too.'],
        options: {},
    },
    forget: {
        lines: [['parley forget NAME', 'forget a short-lived secret they pasted in the chat, once you are done with it (at /run/secrets/NAME): the parloir drops it at once']],
        parts: ['Forget a short-lived secret the person pasted in the chat, once you are done with it: the parloir drops it from its store and the machine at once, before its few minutes are up. The name is the one read shows, at /run/secrets/<name>. It clears itself anyway if you do not.'],
        options: {},
    },
    guide: {
        tool: false,
        lines: [['parley guide', 'how to work with them, in a few lines: when you forgot']],
        parts: ['How to work with the person you work for, in a few lines, and what their screen shows: what an agent comes back to when it forgot. It needs no chat.'],
        options: {},
    },
    pulse: {
        tool: false,
        lines: [['parley pulse [--end [--stop-check]]', 'for the hooks of your tool, not for you: it acts, or its turn ended; prints nothing (--stop-check: Claude Code\'s Stop hook)']],
        parts: ['For the hooks of an agent\'s tool: at each action, parley pulse; when its turn ends, parley pulse --end (with --stop-check in Claude Code\'s Stop hook, the hook\'s input on standard input). It prints nothing: the exit code alone says what went wrong.'],
        options: { '--end': 'flag', '--stop-check': 'flag' },
    },
};
for (const v of Object.values(VERBS)) v.text = v.parts.join(' ');
/* What the chat can show, in three lines: said once a session by the command (bin/parley.mjs). */
export const DIGEST = `About parley: their screen shows Markdown (lists, tables, "> [!IMPORTANT]"), pictures of /work in a message,
\`\`\`chart and \`\`\`cards blocks, mermaid, formulas; a time always with its zone (09:00 UTC): they see it in their own time.
Each verb has its own help: parley tell --help, parley ask --help, parley show --help; how to work with them: parley guide. (Said once.)`;
export const TOOLS = [
    { name: 'tell', description: VERBS.tell.text,
        inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' }, description: TAGS_PROP }, topic: { type: 'string', description: 'The old name of tags (one tag): the same.' }, text: { type: 'string', description: 'What to tell them, in Markdown.' }, room: { type: 'string', description: 'Optional: the id of a room you are in, to answer there (a message from a room gives it); without it, your words stay in your own thread.' }, re: { type: 'string', description: 'Optional, with room: the id of the room message you answer (given as "its message there").' }, forward: { type: 'string', description: 'Optional, with room and to (AIs of the room): hand that room message on, as it is, to them (its id); text may then be left empty.' }, to: { type: 'array', items: { type: 'string' }, description: 'Optional: the ids of voice boxes that say it aloud (a message from one gives its id). The text alone is said: never put their names in it to address them.' }, short: { type: 'string', description: 'Optional, for a long text: its title, one or two lines.' }, quiet: { type: 'boolean', description: 'Optional: true only for a routine check that found nothing for them.' }, suggest: { type: 'string', description: 'Optional, only when you would answer in their place: the reply you suggest, in their words and language (one to three lines). It is shown greyed in their box; one key (Tab) or one touch makes it theirs, to send or change.' } }, required: ['text'] } },
    { name: 'ask', description: VERBS.ask.text,
        inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' }, description: TAGS_PROP }, topic: { type: 'string', description: 'The old name of tags (one tag): the same.' }, room: { type: 'string', description: 'Optional: the id of a room you are in, to answer there (a message from a room gives it); without it, your words stay in your own thread.' }, re: { type: 'string', description: 'Optional, with room: the id of the room message you answer (given as "its message there").' }, to: { type: 'array', items: { type: 'string' }, description: 'Optional: voice boxes (their ids) to ask it aloud on; the box listens after for the answer.' }, question: { type: 'string' }, choices: { type: 'array', items: { type: 'string' }, description: 'Optional: the answers they can pick from.' }, many: { type: 'boolean', description: 'Optional, with two choices or more: they may tick several, sent together; read lists those ticked.' },
            questions: { type: 'array', maxItems: GROUP_MAX, description: `Optional: 2 to ${GROUP_MAX} questions asked together, as one card, answered with one Send; read gives each answer by its id. question is then an optional introduction.`,
                items: { type: 'object', properties: { id: { type: 'string', description: 'Short, letters, digits, - or _: the answer names it.' }, label: { type: 'string', description: 'A word or two for its tab, in their language.' }, question: { type: 'string' }, choices: { type: 'array', items: { type: 'string' } }, many: { type: 'boolean' }, recommended: { description: 'Optional, only when you do recommend one: the choice you recommend, written exactly as in choices (with many: a list). It is marked Recommended on their screen, and ticked first on a card; they decide.' }, input: { type: 'object', description: 'Optional, instead of choices: a selector for the answer. recommended (only when you recommend one): the value it starts at, marked Recommended -- a number; [a, b] for a range; yes or no; for rank, the items in the order you recommend. kind: yesno | slider | number (min, max, step, unit, value, labels: [low end, high end]) | range (same, value: [a, b]) | scale (min, max: whole numbers, 11 steps at most, labels) | stars (max 3-10) | rank (items) | split (items, total: 100 by default, unit) | table (columns, rows, values: rows of cells) | date | time | datetime (value) | text (lines). The answer comes back as plain text.', properties: { kind: { type: 'string' } } } }, required: ['question'] } }, steps: { type: 'boolean', description: 'Optional, with long questions: one at a time, as steps with tabs, instead of all on one card.' }, input: { type: 'object', description: 'Optional, instead of choices: a selector for the answer. kind: yesno | slider | number (min, max, step, unit, value, labels: [low end, high end]) | range (same, value: [a, b]) | scale (min, max: whole numbers, 11 steps at most, labels) | stars (max 3-10) | rank (items) | split (items, total: 100 by default, unit) | table (columns, rows, values: rows of cells) | date | time | datetime (value) | text (lines). The answer comes back as plain text.', properties: { kind: { type: 'string' } } }, short: { type: 'string', description: 'Optional, for a long question: its title, one or two lines.' }, recommended: { description: 'Optional, only when you do recommend one: the choice you recommend, written exactly as in choices (or, with input, the value its selector starts at) (with many: a list). It is marked Recommended on their screen, and ticked first on a card; they decide.' }, suggest: { type: 'string', description: 'Optional, only when you would answer in their place: the reply you suggest, in their words and language (one to three lines). It is shown greyed in their box; one key (Tab) or one touch makes it theirs, to send or change.' } } } },
    { name: 'show', description: VERBS.show.text,
        inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' }, description: TAGS_PROP }, topic: { type: 'string', description: 'The old name of tags (one tag): the same.' }, path: { type: 'string', description: 'The path of one file.' }, files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, title: { type: 'string', description: 'What it is, in their language: "Home page, before".' } }, required: ['path'] }, description: `Several files shown together (${SHOW_MAX} at most), each with its title.` }, paths: { type: 'array', items: { type: 'string' }, description: 'Several files, without titles (prefer files, with titles).' }, note: { type: 'string', description: 'One line on what it is, common to all.' }, room: { type: 'string', description: 'Optional: the id of a room you are in, to show it there (its members open it through your conversation).' }, to: { type: 'array', items: { type: 'string' }, description: 'Optional, with room: the members it is for.' }, re: { type: 'string', description: 'Optional, with room: the id of the room message you answer.' } } } },
    { name: 'read', description: VERBS.read.text,
        inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' }, description: TAGS_PROP }, topic: { type: 'string', description: 'The old name of tag (one tag): the same.' }, last: { type: 'integer', description: `Optional: the newest so many messages of the exchange, both sides (${LAST_MAX} at most).` }, days: { type: 'integer', description: 'Optional: the messages of the last so many days.' }, before: { type: 'string', description: 'Optional, with last or days: the part before this message (the id read gave).' }, all: { type: 'boolean', description: `Optional: the newest ${ALL_ENTRIES} messages of the exchange.` } } } },
    { name: 'close', description: VERBS.close.text,
        inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The id of the question, as read shows it.' }, answer: { type: 'string', description: 'The answer you understood, in one line.' } }, required: ['id', 'answer'] } },
    { name: 'asks', description: VERBS.asks.text,
        inputSchema: { type: 'object', properties: { stale: { type: 'string', description: 'Optional: only the questions older than this (90m, 24h, 3d).' }, json: { type: 'boolean', description: 'Optional: a JSON list instead of lines.' } } } },
    { name: 'doing', description: VERBS.doing.text,
        inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' }, description: TAGS_PROP }, topic: { type: 'string', description: 'The old name of tags (one tag): the same.' }, text: { type: 'string', description: 'One short line, in their language.' }, room: { type: 'string', description: 'Optional: the id of a room you are in, to show it there.' }, to: { type: 'array', items: { type: 'string' }, description: 'Optional: voice boxes (their ids) to say it aloud on at once -- when they spoke to you through one: first, in a few words, what you are about to do ("Je regarde ton agenda").' } }, required: ['text'] } },
    { name: 'status', description: VERBS.status.text,
        inputSchema: { type: 'object', properties: { state: { type: 'string', enum: STATES }, note: { type: 'string', description: 'Optional: one short line.' } }, required: ['state'] } },
    { name: 'retag', description: VERBS.retag.text,
        inputSchema: { type: 'object', properties: { message: { type: 'string', description: 'The id of the person\'s message, as read shows it.' }, tags: { type: 'array', items: { type: 'string' }, description: 'The tags to add to it (one to five in all; made on the fly).' }, remove: { type: 'array', items: { type: 'string' }, description: 'Tags to take off it.' }, topic: { type: 'string', description: 'The old name: sets exactly this one tag; empty or "-" takes them all off.' } }, required: ['message'] } },
    { name: 'forget', description: VERBS.forget.text,
        inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'The secret\'s name, as read shows it (SECRET_ then ten hex).' } }, required: ['name'] } },
    { name: 'pin', description: VERBS.pin.text,
        inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The id of the message, as read shows it.' }, off: { type: 'boolean', description: 'Optional: true unpins it.' } }, required: ['id'] } },
];

export function serve(dir, { input = process.stdin, output = process.stdout } = {}) {
    const verbs = bridge(dir, { how: 'call read', back: (id) => `call read with before: "${id}"` });
    /* The command's names are taken too (pickMany for many, recommend for recommended): rule 6 of the convention. */
    const call = (name, args = {}) => {
        if (args.quiet !== undefined && name !== 'tell') throw new Error('quiet is for tell alone');
        if (name === 'tell') return verbs.tell(args.text, { topic: args.topic, tags: args.tags, short: args.short, suggest: args.suggest, to: args.to, room: args.room, re: args.re, forward: args.forward, quiet: args.quiet === true });
        if (name === 'ask') return verbs.ask(args.question, args.choices, { topic: args.topic, tags: args.tags, to: args.to, room: args.room, re: args.re, short: args.short, many: args.many === true || args.pickMany === true, steps: args.steps === true, recommended: args.recommended ?? args.recommend, suggest: args.suggest, ...(args.input !== undefined ? { input: args.input } : {}), ...(args.questions !== undefined ? { questions: args.questions } : {}) });
        if (name === 'close') return verbs.close(args.id, args.answer);
        if (name === 'asks') {
            const span = args.stale === undefined ? undefined : spanOf(args.stale);
            if (span === null) throw new Error('stale is a span: 90m, 24h or 3d');
            return verbs.asks({ stale: span, olderThan: args.stale === undefined ? '' : String(args.stale).trim(), json: args.json === true });
        }
        if (name === 'show') return verbs.show(Array.isArray(args.files) ? args.files : Array.isArray(args.paths) ? args.paths : args.path, args.note, { room: args.room, to: args.to, re: args.re, topic: args.topic, tags: args.tags });
        if (name === 'read') return verbs.read({ topic: args.topic, tag: args.tags, all: args.all === true, ...(Number.isInteger(args.last) ? { last: args.last } : {}), ...(Number.isInteger(args.days) ? { days: args.days } : {}), ...(typeof args.before === 'string' ? { before: args.before } : {}) });
        if (name === 'status') return verbs.status(args.state, args.note);
        if (name === 'doing') return verbs.doing(args.text, { to: args.to, room: args.room, topic: args.topic, tags: args.tags });
        if (name === 'retag') return verbs.retag(args.message, args.topic, { tags: args.tags, remove: args.remove });
        if (name === 'forget') return verbs.forget(args.name);
        if (name === 'pin') return verbs.pin(args.id, { off: args.off === true });
        throw new Error(`unknown tool: ${name}`);
    };
    const send = (message) => output.write(`${JSON.stringify(message)}\n`);
    createInterface({ input }).on('line', (line) => {
        let m;
        try { m = JSON.parse(line); } catch { return; }
        if (!m || typeof m !== 'object' || m.id === undefined) return;         /* a notification: nothing to answer */
        const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result });
        if (m.method === 'initialize') return ok({ protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'parley', version: VERSION } });
        if (m.method === 'ping') return ok({});
        if (m.method === 'tools/list') return ok({ tools: TOOLS });
        if (m.method === 'tools/call') {
            try { return ok({ content: [{ type: 'text', text: call(m.params?.name, m.params?.arguments ?? {}) }] }); }
            catch (error) { return ok({ content: [{ type: 'text', text: `Not done: ${error.message}` }], isError: true }); }
        }
        send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    });
}

/* Run as a program: the MCP server. Its folder is --dir, else $PARLEY_DIR,
   else the folder it was put in by an application (install(), next to the
   two files), else the nearest .parley from where it was started. */
const HERE = fileURLToPath(import.meta.url);
const main = (() => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(HERE); } catch { return false; } })();
if (main) {
    const at = process.argv.indexOf('--dir');
    const given = at > 0 ? process.argv[at + 1] : undefined;
    const beside = existsSync(join(dirname(HERE), 'from-agent.jsonl')) ? dirname(HERE) : undefined;
    /* Run under a relay (02-11): a new version installed is taken up between two requests, the session
       never restarted. --child: the server itself, as the relay starts it. */
    if (process.argv.includes('--child') || process.env.PARLEY_NO_RELAY === '1' || process.env.MCP_RELAYED === '1') serve(findFolder({ dir: given ?? (process.env.PARLEY_DIR ? undefined : beside) }) ?? beside ?? dirname(HERE));
    else {
        /* The server to run: the package installed on this machine (a copy put beside a .parley by an
           application stays as it was copied -- 02-11: one still at 0.17.11 when 0.17.38 was installed),
           else this very file. */
        const own = join(dirname(HERE), '..', 'package.json');
        const global = join(dirname(process.execPath), '..', 'lib', 'node_modules', 'clavarium-parley');
        const pkg = existsSync(join(global, 'package.json')) ? join(global, 'package.json') : existsSync(own) ? own : null;
        const target = pkg === join(global, 'package.json') ? join(global, 'server', 'parley-mcp.mjs') : HERE;
        const dirArgs = given ? [] : ['--dir', findFolder({ dir: process.env.PARLEY_DIR ? undefined : beside }) ?? beside ?? dirname(HERE)];
        if (!pkg) serve(findFolder({ dir: given ?? (process.env.PARLEY_DIR ? undefined : beside) }) ?? beside ?? dirname(HERE));
        else void import(pathToFileURL(join(dirname(target), 'relay.mjs')).href).then(({ relay }) => relay({ args: [target, ...process.argv.slice(2), ...dirArgs, '--child'], packageJson: pkg }))
            .catch(() => serve(findFolder({ dir: given ?? (process.env.PARLEY_DIR ? undefined : beside) }) ?? beside ?? dirname(HERE)));
    }
}
