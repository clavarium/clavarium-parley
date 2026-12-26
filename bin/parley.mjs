#!/usr/bin/env node
/* THE COMMAND: the verbs for any agent that can run a command. It writes
 * the same files as the MCP server, through the same code (server/).
 *
 *   parley read [--last N | --days D] [--before ID] [--tag NAME] | tags | topic | topics | tell | ask | asks | show | close | doing | status | pin | guide | --help
 *   parley VERB --help, parley help VERB: that verb's help, the same text as its MCP tool (server/parley-mcp.mjs, VERBS)
 *
 * Exit codes: 0 done; 1 refused (said on standard error); 2 no folder found;
 * 64 not understood. */
import { readFileSync, realpathSync, existsSync, openSync, closeSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { bridge, findFolder, VERSION, FOLDER, WRITING, SHORTER, GALLERY, ASKING, GROUPING, RICH, CHARTS, VERBS, EXAMPLES, DIGEST, spanOf } from '../server/parley-mcp.mjs';

/* How to work with the person, in a few lines: what an agent comes back to
   when it forgot. Its words are accepted as they are. */
export const GUIDE = `How to work with the person through Parley

1. When you read a new message, first say you have it:
   parley status working "reading your message"
   (Parley already shows "Received, thinking..." until you do.)

2. Keep your state up to date, every time it changes:
   parley doing "running the tests"   what you do now, or what still runs
   parley status done                 you stop, nothing still runs, they have nothing to do
   parley status waiting "your choice"
                                      you need their answer or action
   A job still running (it will call you back): stay working, say what runs; done only once it ends.
   Nothing for them to do: done if nothing runs, else working; never waiting.

3. Tell, don't wait to be asked:
   parley tell  -> progress and results
   parley tell --quiet -> only a routine check that found nothing for them
   parley ask   -> a decision (give the choices)
                   which items to do: --pick-many, they tick several
                   an open question: no choices
                   several decisions at once: --group, one card
                   (5 questions at most, never more)
   A question that waits for the person's decision always
   goes in a card (ask), never in a message (tell); several
   at once: one grouped card (--group).
   Never end a tell with a question.
   What is still open: parley asks (the oldest first; --stale 24h: only those that linger; --json).
   To nudge the person about an old card: close it (parley close ID "re-asked") and ask it again,
   shorter; or set a reminder with docket remind.

4. Anything that needs their action or decision
   goes in the short version (--short), first line.
   A formula, a family, zones on a picture: only when
   the topic calls for it (parley --help says how).
   Numbers: a \`\`\`chart block; results: \`\`\`cards.
   Times: always with their zone (2026-11-15T09:00Z or
   09:00 UTC); their screen shows them in their own time.

5. After a restart: parley read --last 100
   Older: parley read --before ID (it gives the ID)
   A message's id, as read shows it: what a card or a reply points to.

6. Forgot how? parley guide.
   Every command: parley --help

7. Several subjects in one conversation: tags (optional, off by default).
   A tag is a short label on a message: parley tell --tag NAME, again for each (5 at most; also ask, doing, show; --topic NAME is the same). A new name makes a new tag, nothing to declare. A name: letters (accents too), digits, . _ - ; 40 characters at most, no space; upper and lower case are the same tag. Read only one with parley read --tag NAME.
   Sorting is OPTIONAL: nothing is asked of you until it is on (parley tags says where it stands, and the tags in use). When several subjects mix, propose it with a parley ask card; if they agree: parley tags on (off again: parley tags off). Never turn it on alone.
   While it is on, every tell, ask, show and doing MUST say where it goes: --tag NAME (again for each), or --tag - for no tag; otherwise it is refused and nothing is sent. (status and read need none.)
   While it is on, parley read says under a message with tags: read the tags of the message you answer with parley read --tag NAME; bring nothing from another tag without saying so. Take care with first names and names that several tags share: that is where answers leaked between subjects.
   It says "not tagged" under a message without tags: tag it with parley retag ID --tag NAME (--remove NAME takes one off), or leave it (in doubt, leave it).
   You decide whether a sub-agent helps on a tag; if not, do it yourself. Isolation is only a convention (same rights).
   An older conversation: a topic reads as one tag (parley topic NAME --mission "one sentence"; parley topics lists them). A topic no longer useful: close it yourself only when it is clearly and obviously finished; otherwise propose it with a parley ask card. Either way tell the person in one line. Close: parley topic NAME --close.

What their screen shows (more: parley tell --help, parley ask --help, parley show --help):

${wrap(WRITING)}

${wrap(CHARTS)}

${wrap(RICH)}`;

/* The line that ends a read with something in it: not every empty poll. */
export const REMINDER = 'Forgot how to work with them? parley guide';
/* What the agent is told, once, when it stops while its chat still says it works. */
export const STOP_CHECK = 'Before you stop: their screen still says you are working. Say where you are: a job still runs in the background (it will call you back when it ends), stay working and say what runs (parley doing "..."); nothing still runs and they have nothing to do, parley status done "where you stopped"; you need their answer or action, and only then, parley status waiting "what you need from them" (a decision goes in a card first: parley ask, several at once --group; never a question at the end of a tell); then stop.';

/* A usage line, then what it does: on one line when it fits, else below it; what it does cut at 96 characters. */
const PAD = 37;
const line = (usage, what) => {
    const cut = wrap(what, 96 - PAD - 2).split('\n');
    const head = usage.length < PAD ? [`  ${usage.padEnd(PAD)}${cut.shift()}`] : [`  ${usage}`];
    return [...head, ...cut.map((c) => `  ${''.padEnd(PAD)}${c}`)].join('\n');
};
const linesOf = (v) => v.lines.map(([u, what]) => line(u, what)).join('\n');
const notesOf = (v, indent) => (v.notes ?? []).map((n) => wrap(n, 96 - indent).split('\n').map((c) => `${''.padEnd(indent)}${c}`).join('\n'));
const example = (lines) => lines.map((l) => `  ${l}`).join('\n');

export const HELP = `parley: talk with the person you work for. They read and answer on their own screen, not in this terminal.

${Object.values(VERBS).map(linesOf).join('\n')}
${line('--suggest "reply"', 'with tell or ask, only when you would answer in their place: the reply you suggest, greyed in their box, theirs with Tab or a touch')}

Each verb has its own help: parley VERB --help, or parley help VERB (it never acts). parley --version: which parley.
--to A,B: comma-separated, or --to again; --choice and --recommend: again for each. --name=value is the same as
--name value. An option parley does not know is refused. A text that starts with "-": put -- before it.

${wrap(WRITING)}

${wrap(RICH)}

${wrap(CHARTS)}
${example(EXAMPLES.picture)}

${wrap(SHORTER)}

${wrap(ASKING)}
${example(EXAMPLES.many)}
${wrap(GROUPING)}
${example(EXAMPLES.group)}

${wrap(GALLERY)}
${example(EXAMPLES.show)}

Their reactions to your messages come with "parley read": only "go ahead" authorizes what a message
proposes (a thumbs up does not); "stop" means stop now. A message marked dictated may hold
recognition mistakes: ask when a key word seems wrong rather than guess.
${example(EXAMPLES.tell)}

Say what you are doing with "parley doing" at each new step: their screen shows it while you
work, and keeps it one click away once your next message came.

Nothing waits. After "ask", go on with something else, or stop: when they write, you are told in
the terminal ("You have a new message"). Then run "parley read". Close the questions they
answered another way.

Write to them in their language. Put a file you show, or a picture you place in a message, in a
folder you share with them; one outside it cannot be opened from their screen.

Text can come from standard input, with "-":   parley tell - <<'EOF'
                                                ...
                                                EOF
The folder used is --dir FOLDER, else $PARLEY_DIR, else the nearest ${FOLDER} folder from here up.
parley ${VERSION}`;

/* One verb's help: its usage lines and notes, then the same text its MCP tool gives, a paragraph a part;
   then its examples. */
export const helpOf = (verb) => {
    const v = VERBS[verb];
    const notes = notesOf(v, 2);
    const examples = v.examples ? `\nFor example:\n${example(v.examples)}\n` : '';
    return `${linesOf(v)}\n${notes.length ? `${notes.join('\n')}\n` : ''}\n${[...v.parts, ...(v.more ?? [])].map((p) => wrap(p)).join('\n\n')}\n${examples}`;
};
const usage = (verb) => `Usage: ${VERBS[verb].lines.map(([u]) => u).join(', or ')}. More: parley ${verb} --help.`;

/* THE DIGEST, ONCE A SESSION: the first plain "parley" since the machine started says what the chat can
   show -- an agent on the command line saw it only if it opened the help. The mark is a file in the
   temporary folder, by the chat's folder and the boot (a restart says it again); never in the chat's
   folder, whose files are the protocol's. Only the one that makes the mark says it. */
export function firstOfSession(folder) {
    let boot = '';
    try { boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { /* none: by the folder alone */ }
    const mark = join(tmpdir(), `parley-said-${createHash('sha256').update(`${folder}\n${boot}`).digest('hex').slice(0, 16)}`);
    try { closeSync(openSync(mark, 'wx')); return true; } catch { return false; }
}

/* A paragraph of the help, cut at 96 characters (or `width`). */
function wrap(text, width = 96) {
    const out = [];
    let line = '';
    for (const word of text.split(' ')) { if (line && line.length + word.length + 1 > width) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word; }
    if (line) out.push(line);
    return out.join('\n');
}

/* The words of "show": first the files, each a path or path="title" (a path
   that is there, as written or before its first "="), then the note. */
export function showing(words, cwd = process.cwd()) {
    const files = [];
    let i = 0;
    for (; i < words.length; i += 1) {
        const w = String(words[i]);
        const cut = w.indexOf('=');
        if (w && existsSync(resolve(cwd, w))) files.push({ path: w, title: '' });
        else if (cut > 0 && existsSync(resolve(cwd, w.slice(0, cut)))) files.push({ path: w.slice(0, cut), title: w.slice(cut + 1) });
        else break;
    }
    /* None there: the first word is the path, and is refused as such. */
    if (files.length === 0 && words.length) { files.push({ path: String(words[0]), title: '' }); i = 1; }
    return { files, note: words.slice(i).join(' ') };
}

/* THE WORDS OF A COMMAND LINE: options by name (only those the verb takes; --name=value also), the rest in
   order. A 'value' option is given once, a 'list' one may come again, each kept; a 'flag' takes no value.
   Anything else that looks like an option is refused, with a did-you-mean and the verb's usage. The value of
   an option is taken as it is, even one that looks like an option (--choice --force). After --, all is words. */
const OPTION = /^--?[A-Za-z][A-Za-z0-9-]*(=|$)/;
const NEEDS = { '--short': 'a title', '--suggest': 'the reply you suggest', '--recommend': 'one of the choices', '--choice': 'an answer', '--to': 'the ids, comma-separated' };
const near = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const keep = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; } } return d[b.length]; };
export function words(verb, rest) {
    const known = VERBS[verb].options;
    const opts = {}, plain = [];
    for (let i = 0; i < rest.length; i += 1) {
        const w = rest[i];
        if (w === '--') { plain.push(...rest.slice(i + 1)); break; }
        if (!OPTION.test(w)) { plain.push(w); continue; }
        const eq = w.indexOf('=');
        const [name, inline] = eq > 0 ? [w.slice(0, eq), w.slice(eq + 1)] : [w, undefined];
        const kind = Object.hasOwn(known, name) ? known[name] : undefined;
        if (!kind) {
            const guess = Object.keys(known).find((k) => near(name, k) <= 2);
            const knows = Object.keys(known).length ? `it knows ${Object.keys(known).join(', ')}` : 'it takes no option';
            throw new Error(`parley ${verb} does not know ${name}${guess ? `; did you mean ${guess}?` : ` (${knows})`}`);
        }
        if (kind === 'flag') { if (inline !== undefined) throw new Error(`${name} takes no value`); opts[name] = true; continue; }
        const value = inline ?? rest[(i += 1)];
        if (value === undefined) throw new Error(`${name} needs ${NEEDS[name] ?? 'a value'}`);
        if (kind === 'list') { (opts[name] ??= []).push(value); continue; }
        if (Object.hasOwn(opts, name)) throw new Error(`${name} is given twice`);
        opts[name] = value;
    }
    return { opts, plain };
}
/* --to A,B or --to A --to B: the ids, one list. */
const idsOf = (given) => (given === undefined ? undefined : given.flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean));
const refused = (verb, message) => ({ code: 64, out: '', err: `${message}${/[.?]$/.test(message) ? '' : '.'} ${usage(verb)}\n` });

/* Runs one command line. Resolves with { code, out, err }: nothing is printed
   here, so that it can be tested without a terminal. `digest`: say what the chat can show after a plain
   "parley" (the command does, once a session: firstOfSession). */
export function run(argv, { env = process.env, cwd = process.cwd(), stdin = () => readFileSync(0, 'utf8'), digest = () => false } = {}) {
    const args = [...argv];
    const end = () => (args.indexOf('--') < 0 ? args.length : args.indexOf('--'));
    /* --dir FOLDER (or --dir=FOLDER), anywhere before --: for every verb. */
    let dir;
    for (let at = args.findIndex((a, i) => i < end() && (a === '--dir' || a.startsWith('--dir='))); at >= 0; at = args.findIndex((a, i) => i < end() && (a === '--dir' || a.startsWith('--dir=')))) {
        const inline = args[at].startsWith('--dir=');
        dir = inline ? args[at].slice(6) : args[at + 1];
        if (!dir) return { code: 64, out: '', err: '--dir needs a folder.\n' };
        args.splice(at, inline ? 1 : 2);
    }
    const [first, ...rest] = args;
    /* HELP NEVER ACTS: --help or -h anywhere before --, "parley help", "parley help VERB". */
    if (first === undefined) {
        const folder = findFolder({ dir, env, from: cwd });
        return { code: 0, out: `${HELP}\n${digest(folder ?? resolve(cwd)) ? `\n${DIGEST}\n` : ''}`, err: '' };
    }
    if (first === '--help' || first === '-h' || first === 'help') return { code: 0, out: first === 'help' && Object.hasOwn(VERBS, rest[0] ?? '') ? helpOf(rest[0]) : `${HELP}\n`, err: '' };
    if (first === '--version') return { code: 0, out: `${VERSION}\n`, err: '' };
    if (!Object.hasOwn(VERBS, first)) {
        const guess = Object.keys(VERBS).find((k) => near(first, k) <= 1);
        return { code: 64, out: '', err: `Unknown: ${first}.${guess ? ` Did you mean ${guess}?` : ''} Run "parley --help".\n` };
    }
    const verb = first;
    const before = rest.indexOf('--') < 0 ? rest : rest.slice(0, rest.indexOf('--'));
    if (before.includes('--help') || before.includes('-h')) return { code: 0, out: helpOf(verb), err: '' };
    if (verb === 'guide') {
        if (rest.length) return refused(verb, 'parley guide takes nothing');
        /* The open topics of this chat, when there is a chat and it has some; the guide needs no chat otherwise. */
        let topics = '';
        try { const folder = findFolder({ dir, env, from: cwd }); if (folder) topics = bridge(folder).guideTopics(); } catch { topics = ''; }
        return { code: 0, out: `${GUIDE}\n${topics ? `\n${topics}` : ''}`, err: '' };
    }
    /* For the hooks of the agent's tool, not for the agent: nothing printed, ever (a hook's output may
       reach the agent). No folder, or a folder that cannot be written: said by the exit code alone. */
    if (verb === 'pulse') {
        let opts;
        try { let plain; ({ opts, plain } = words(verb, rest)); if (plain.length) return { code: 64, out: '', err: '' }; } catch { return { code: 64, out: '', err: '' }; }
        const folder = findFolder({ dir, env, from: cwd });
        if (!folder) return { code: 2, out: '', err: '' };
        try {
            const verbs = bridge(folder);
            /* --stop-check (the Stop hook of Claude Code): its turn ends while its chat still says it works --
               asked once to say where it is, in that hook's own words; the second time it stops, it stops. */
            if (opts['--stop-check']) {
                let hook = {};
                try { hook = JSON.parse(stdin() || '{}') ?? {}; } catch { hook = {}; }
                const s = verbs.standing();
                if (hook.stop_hook_active !== true && s?.state === 'working') {
                    verbs.pulse(true);
                    return { code: 0, out: `${JSON.stringify({ decision: 'block', reason: `${STOP_CHECK}${s.note ? ` (it says: "${s.note}")` : ''}` })}\n`, err: '' };
                }
            }
            verbs.pulse(!opts['--end']);
            return { code: 0, out: '', err: '' };
        } catch { return { code: 1, out: '', err: '' }; }
    }
    /* Quiet (18-12): a tell alone -- said so, not "does not know". */
    if (verb !== 'tell' && before.some((w) => w === '--quiet' || w.startsWith('--quiet='))) return { code: 1, out: '', err: `Not done: --quiet is for tell alone (a routine check that found nothing for them). ${usage(verb)}\n` };
    let opts, plain;
    try { ({ opts, plain } = words(verb, rest)); } catch (error) { return refused(verb, error.message); }
    const to = idsOf(opts['--to']);
    if (to !== undefined && to.length === 0) return refused(verb, '--to needs the ids, comma-separated');
    const folder = findFolder({ dir, env, from: cwd });
    if (!folder) return { code: 2, out: '', err: `No ${FOLDER} folder here or above. Run it from your work folder, or give --dir FOLDER.\n` };
    const text = (value) => (value === '-' ? stdin().replace(/\n$/, '') : value);
    const verbs = bridge(folder);
    const room = opts['--room'], topic = opts['--topic'], tags = opts['--tag'], re = opts['--re'], short = opts['--short'], suggest = opts['--suggest'];
    try {
        let said;
        if (verb === 'read') {
            /* The end of the exchange: --last N, --days D, --all; what is before it: --before ID. */
            if (plain.length) return refused(verb, 'read takes nothing, or --last N, --days D, --before ID, --all');
            const how = {};
            if (opts['--all']) how.all = true;
            if (opts['--before'] !== undefined) how.before = opts['--before'];
            for (const a of ['--last', '--days']) {
                if (opts[a] === undefined) continue;
                if (!/^[1-9]\d{0,4}$/.test(opts[a])) return refused(verb, `${a} takes a number`);
                how[a.slice(2)] = Number(opts[a]);
            }
            if (how.last !== undefined && how.days !== undefined) return refused(verb, 'read takes --last or --days, not both');
            if (opts['--topic'] !== undefined) how.topic = opts['--topic'];
            if (opts['--tag'] !== undefined) how.tag = opts['--tag'];
            { const named = new Set([...(opts['--tag'] ?? []), ...(opts['--topic'] === undefined ? [] : [opts['--topic']])]); if (named.size > 1) return refused(verb, 'read one tag at a time: --tag NAME'); }
            said = verbs.readNow(how);
            if (!/^(No new message|Nothing was written yet)/.test(said)) said = `${said}\n${REMINDER}`;
            /* The open topics, last: a line only when some are declared. */
            const reminded = verbs.topicsLine();
            if (reminded) said = `${said}\n${reminded}`;
            const tagged = verbs.tagsLine();
            if (tagged) said = `${said}\n${tagged}`;
        }
        else if (verb === 'tell') said = verbs.tell(text(plain.join(' ')), { short, suggest, to, room, topic, tags, re, forward: opts['--forward'], quiet: opts['--quiet'] === true });
        else if (verb === 'ask') {
            const many = opts['--pick-many'] === true;
            const recommend = opts['--recommend'] ?? [];
            /* --group: the questions, as JSON on standard input. */
            if (opts['--group']) {
                if (plain.length !== 1 || plain[0] !== '-' || many || opts['--choice']) return refused(verb, 'Several questions at once: parley ask [--short "title"] --group - with their JSON on standard input');
                let given;
                try { given = JSON.parse(stdin()); } catch { return refused(verb, 'The questions are not JSON: {"question": "intro, optional", "questions": [{"id", "label", "question", "choices", "many"}]}'); }
                const asked = Array.isArray(given) ? { questions: given } : given && typeof given === 'object' ? given : {};
                /* One question with a selector: {"question", "input"}; several: {"questions": [...], "steps"?}. */
                said = asked.input !== undefined && asked.questions === undefined
                    ? verbs.ask(asked.question ?? '', undefined, { short: short ?? asked.short, input: asked.input, recommended: asked.recommended, suggest: suggest ?? asked.suggest, to, room, topic, tags, re })
                    : verbs.ask(asked.question ?? asked.intro ?? '', undefined, { short: short ?? asked.short, questions: asked.questions ?? null, steps: asked.steps === true, to, room, topic, tags, re });
                return { code: 0, out: `${said}\n`, err: '' };
            }
            /* The question first, then its answers: "-" (the question from standard input) is the
               question, never an answer -- a question asked the other way round showed its first
               answer as the question and the rest as buttons. Its answers: --choice "...", once each,
               anywhere; or, as before, the words after the question. */
            if (plain.slice(1).includes('-')) return refused(verb, 'The question comes first, then its answers: parley ask [--short "title"] "question" (or -) [--choice "answer" ...]');
            const question = plain[0] === undefined ? '' : text(plain[0]);
            if (!String(question).trim()) return refused(verb, 'A question needs its text: parley ask "question" [--choice "answer" ...]');
            said = verbs.ask(question, [...plain.slice(1), ...(opts['--choice'] ?? [])], { short, many, ...(recommend.length ? { recommended: many ? recommend : recommend[0] } : {}), suggest, to, room, topic, tags, re });
        }
        else if (verb === 'asks') {
            if (plain.length) return refused(verb, 'asks takes nothing, or --stale 24h, --json');
            const given = opts['--stale'];
            const stale = given === undefined ? undefined : spanOf(given);
            if (stale === null) return refused(verb, '--stale takes a span: 90m, 24h or 3d');
            said = verbs.asks({ stale, olderThan: given === undefined ? '' : given.trim(), json: opts['--json'] === true });
        }
        else if (verb === 'topic') {
            if (plain.length !== 1) return refused(verb, 'parley topic NAME [--mission "one sentence"]');
            said = verbs.topic(plain[0], opts['--mission'], { close: opts['--close'] === true, open: opts['--open'] === true });
        }
        else if (verb === 'topics') { if (plain.length) return refused(verb, 'topics takes nothing'); said = verbs.topics(); }
        else if (verb === 'close') said = verbs.close(plain[0], text(plain.slice(1).join(' ')));
        else if (verb === 'doing') said = verbs.doing(text(plain.join(' ')), { to, room, topic, tags });
        else if (verb === 'forget') said = verbs.forget(plain[0]);
        else if (verb === 'tags') {
            if (plain.length > 1) return refused(verb, 'parley tags [on | off]');
            if (plain.length === 1 && plain[0] !== 'on' && plain[0] !== 'off') return refused(verb, 'parley tags [on | off]');
            said = verbs.tags(plain[0]);
        }
        else if (verb === 'retag') {
            if (plain.length !== 1) return refused(verb, 'parley retag MESSAGE_ID --tag NAME [--tag NAME] [--remove NAME] | --none');
            const none = opts['--none'] === true;
            if (none && (opts['--tag'] !== undefined || opts['--remove'] !== undefined || (opts['--topic'] !== undefined && opts['--topic'] !== '-'))) return refused(verb, '--none empties it: not with --tag, --remove or --topic NAME');
            if (!none && opts['--tag'] === undefined && opts['--remove'] === undefined && opts['--topic'] === undefined) return refused(verb, 'give --tag NAME, --remove NAME, or --none to take them all off');
            said = verbs.retag(plain[0], opts['--topic'], { tags, remove: opts['--remove'], none });
        }
        else if (verb === 'pin') { if (plain.length !== 1) return refused(verb, 'parley pin ID [--off]: the id of one message, as read shows it'); said = verbs.pin(plain[0], { off: opts['--off'] === true }); }
        else if (verb === 'show') { const { files, note } = showing(plain, cwd); said = verbs.show(files.length === 1 && !files[0].title ? files[0].path : files, note, { from: cwd, room, to, re, topic, tags }); }
        else said = verbs.status(plain[0], plain.slice(1).join(' '));
        return { code: 0, out: `${said}\n`, err: '' };
    } catch (error) {
        return { code: 1, out: '', err: `Not done: ${error.message}. ${usage(verb)}\n` };
    }
}

const main = (() => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (main) {
    const { code, out, err } = run(process.argv.slice(2), { digest: firstOfSession });
    if (out) process.stdout.write(out);
    if (err) process.stderr.write(err);
    process.exitCode = code;
}
