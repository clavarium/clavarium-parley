# The protocol

Parley is three small things that agree on one folder.

## The folder

| File | Written by | What it holds |
|---|---|---|
| `from-agent.jsonl` | the agent's side | what the agent posted, one JSON object per line |
| `to-agent.jsonl` | the application's side | what was written to the agent, one JSON object per line |
| `read.json` | the agent's side | how many lines of `to-agent.jsonl` the agent has read (`lines`), and when it read (`reads`: `[{lines, at}]`, the last 200) |
| `pulse.json` | the agent's side | whether the agent is in the middle of a turn (`busy`), and since its last sign (`at`): written by its own tool, never by the agent |
| `server.mjs` | the application, once | the MCP server, for an agent given it that way (`install()`) |
| `settings.json` | the application | Parley's own settings: `split` (see "The archive") |
| `archive/` | the application's side only | the older lines of both files, in volumes (see "The archive") |

The two `.jsonl` files only grow. Nothing is edited, nothing is deleted. Their
older lines move, whole and in order, into the archive (see "The archive"). There is no
address, no port and no key: whoever can read and write the folder is a side.
The agent can still rewrite them: an application that must not trust that keeps
its own copy (see "The application's own copy").

The command finds the folder as git finds a repository: `--dir`, else
`$PARLEY_DIR`, else the nearest `.parley` from where the agent stands.

## What an agent can do: seven verbs

| Command | MCP tool | It posts | It returns |
|---|---|---|---|
| `parley tell [--short TITLE] TEXT` | `tell(text, short?)` | `{kind:"say", text, short?}` | at once |
| `parley ask [--short TITLE] [--pick-many] QUESTION [CHOICE ...]` | `ask(question, choices?, many?, short?)` | `{kind:"ask", text, choices, many?, short?}` (`many: true` only when given, with two choices or more) | at once: it never waits for the answer |
| `parley ask [--short TITLE] --group -`, the questions as JSON on standard input | `ask({short?, question?, questions: [{id?, label?, question, choices?, many?}]})` | `{kind:"ask", text, choices: [], questions, intro?, short?}` | at once: 2 to 5 questions, one card, one Send |
| `parley close ID ANSWER` | `close(id, answer)` | `{kind:"close", answers, text}` | at once; ID is the question's, or its first 8 characters or more |
| `parley retag MESSAGE_ID --tag NAME [--tag NAME] [--remove NAME]` (or `--none`; `--topic NAME` sets exactly that one) | `retag(message, topic?, tags?, remove?)` | `{kind:"retag", text: "", retag, tags: [...], topic, by:"ai"}` | the AI tags a message of the person (event on the agent side; `tags` is the whole set it carries now, `[]` = back in All; `topic` the first, or null, for an older reader; an older event with only `topic` reads as `tags: [topic]`; last event wins; the person's line and words never change) |
| `parley pin ID [--off]` | `pin(id, off?)` | `{kind:"pin", text: "", pin, quote, toAt, removed?}` | at once; ID is any message's, either side, or its first 8 characters or more; refused if there is none; 5 stand at most, the oldest leaving |
| `parley show PATH [NOTE]` | `show(path, note?)` | `{kind:"show", path, text}`, the path made whole | at once; refused if there is no such file |
| `parley show A="title" B="title" [NOTE]` | `show({files: [{path, title}], note?})` (or `paths`) | `{kind:"show", path, text, files: [{path, title?}]}`, twelve at most, `path` the first | at once: one gallery, each with its title |
| `parley status STATE [NOTE]` | `status(state, note?)` | `{kind:"status", state, text}` | at once |
| `parley doing TEXT` | `doing(text)` | `{kind:"doing", text}`, one line of 200 characters at most | at once |
| `parley read` | `read()` | nothing | what was written since the last read, answers and attached files included, then the questions still open with their ids |
| `parley read --last N` (or `--days D`) | `read({last})` (or `{days}`) | nothing | the END of the exchange, both sides, oldest first: the newest N entries (1,000 at most), or those of the last D days (20 at least), after the messages pinned ("Pinned (N):"); 100,000 characters at most; it ends with how to read what came before: to pick up the thread after a restart |
| `parley read --before ID [--last N]` | `read({before, last?})` | nothing | the part before that entry (its id, or its first 8 characters or more), the same way: page after page, as far back as needed |
| `parley read --all` | `read({all: true})` | nothing | the newest 200 entries, the same way (kept for an agent told so before) |
| `parley guide` | none | nothing | how to work with the person, in a few lines: for an agent that forgot |

The command ends a read that found something (not an empty poll) with one
line, `Forgot how to work with them? parley guide`.

`parley VERB --help` (or `parley help VERB`) prints that verb's help -- its usage, then the same text as
its MCP tool, then examples -- and does nothing else. An option the command does not know is refused
(exit 64, with a did-you-mean and the verb's usage); `--name=value` is the same as `--name value`; a text
that starts with `-` comes after `--`; `--to` takes ids comma-separated or the option again. `parley guide`
ends with what their screen shows (Markdown, pictures, charts, times with their zone). The first plain
`parley` since the machine started ends with three lines on what the chat can show.

Which form of question, when: one choice for a decision (`choices`); several
to tick when the person picks which items to do, such as which batches to
launch (`choices` and `many`, `--pick-many`); no choices for an open question.
Under choices, "Other answer…" lets the person answer in their own words.
Several decisions it needs at once: one grouped question (5 at most, never
more).

**Questions asked together.** `questions`: 2 to 5, each `{id, label?,
question, choices, many?}` -- `id` letters, digits, `-` or `_` (30 at most;
`q1`, `q2`... when not given), unique; `label` a word or two for its tab (40);
`many` as for one question, with two choices or more. `question`, when given
with them, is their introduction (`intro`). `text` says them all, numbered,
with their choices: what an older screen shows and an older reader reads; its
own `choices` stay empty, so that no button answers one of them for all. The
screen shows one card: a tab and a step each ("Question 2/3"; one choice moves
on, boxes to tick, or a field for their own words; "Other answer…" under
choices), a summary where each answer can be modified, and one "Send the 3
answers", which waits for every one. What was started is kept while the thread
is drawn again.

`TEXT` is Markdown, 16,000 characters at most; `short` is its short version, a title of one or two lines (200 characters), which a screen shows first: whatever asks the person for an action or a decision, or says the agent is blocked, belongs in it. A question is closed (`close`) when the person answered it another way (a message typed later): the screen says the answer the agent understood, and the person may still answer with the question's buttons. `STATE` is `working`, `waiting` or `done`. `doing` says what the agent is
doing now, at each new step; it means it works: a `doing` after `done` or
`waiting` makes its status `working` again. Every line posted also carries
`id` (unique) and `at` (the time, ISO 8601). A text may come from standard
input with `-`. Exit codes of the command: 0 done, 1 refused, 2 no folder,
64 not understood.

## Tags, and sorting that is optional (26-12)

A message of either side may carry `tags: ["A","B"]`: one to five short names
(`^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]{0,39}$` with the `u` flag: letters of any language, accents too, digits, `.` `_` `-`; no space, no control or invisible character; kept in NFC form; two names that differ only by case are one tag), made on the fly, nothing to declare. The
command: `--tag NAME`, again for each, on `tell`, `ask`, `show`, `doing`; the
posted line also carries `topic`, the first tag, for a screen that only knows
topics. `--topic NAME` is the same as `--tag NAME`. An older line with only
`topic` reads as `tags: [topic]`; no journal is ever rewritten. `parley read
--tag NAME` gives the messages with that tag (theirs on it, or answering one of
its cards), one tag at a time, with its own place. `parley tags` lists the tags
in use with their counts.

Sorting is **optional and off by default**. Its one setting is a file in the
chat's folder, written by `parley tags on` / `parley tags off` or by the server
(a missing or broken file is off), read at each use:

    tags.json    {"on": true, "at": "2026-12-26T09:00:00.000Z"}

Off: nothing is asked of the agent, and `read` adds no "not tagged" and no
"read the tags" line. On: `tell`, `ask`, `show` and `doing` must say where they
go, `--tag NAME` (again for each) or `--tag -` for no tag, else nothing is sent;
`status`, `read` and a message in a room need none; `read` says "not tagged"
under a message of theirs without tags (tag it with `retag`, or leave it), and
"read the tags of the message you answer" under one with tags; `read` ends with
the tags in use. Nothing is open or closed for a tag, and none has a mission
(topics already declared in `topics.json` stay as they are and read as tags).


## A pulse, from the agent's tool

An agent may work for a long time without a word. Its tool knows that it
works -- each action it takes, the end of its turn -- and can say so, with no
line in the thread and nothing for the agent to remember:

    parley pulse          it acts (written at most every 10 seconds)
    parley pulse --end    its turn ended: it stopped, or waits

Both rewrite `pulse.json`, `{busy, at}`; neither posts a line, nor is
announced, nor is an MCP tool: they are meant for the hooks of a tool (with
Claude Code, `PreToolUse` and `UserPromptSubmit` run `parley pulse`, `Stop` and
`Notification` run `parley pulse --end`). No folder: exit code 2, and nothing is said.

**Before it stops** (Claude Code's `Stop` hook runs `parley pulse --end
--stop-check`, the hook's input on standard input): while its chat still says it
works (its newest step a `doing` or a `working` status, with no question asked
after it), the command answers in that hook's words, `{"decision": "block",
"reason": "Before you stop: ... say where you are: parley status done ... or
waiting ..."}`, and its pulse stays busy: the agent says where it is, then
stops. Once only: when the hook says it is the second time (`stop_hook_active`),
it stops, and its pulse ends.

**What it reads and tells say it too:** `parley read` that found a message ends
with how to say it starts on it (`parley doing`) and finishes (`parley status
done`), unless its chat says it works already; `tell` and `read`, when its chat
has said it works for 10 minutes with nothing new, say so, with how to update it.

`read()` gives it as `pulse` (`{busy, at}`, or null). The screen reads it as a
sign of life only: while it is busy and its last sign is less than 20 minutes
old, the end of the thread says "Working…" where it would say nothing,
"Received, thinking…" or "No answer yet", and what it does now does not go
still. Older: as if there were none. Ended after what it said it does: that
line stops at once, "stopped at 14:32", whatever it forgot to say.

## What is written to an agent

`{id, at, text}`, and when it answers a question: `answers` (the id of that
question) and `question` (its words, so that the agent is reminded of them).
When it answers a question by text typed in reply, the same. When it answers
a question that let several choices be ticked: `picked`, the choices ticked
(an array, in the question's order, one at least), and `text` says them too,
one per line; `parley read` says `they ticked "A", "B"`.

When it answers questions asked together: `replies`, one per question, in
the order asked, `{id, label?, picked}` (choices it has: one, or several where
it says `many`) or `{id, label?, text}` (their own words); every question
answered. `text` says them, one line each (`1. When: Tomorrow`), and
`question` is the introduction (or the short version, or "3 questions").
`parley read` gives each by its id:

    [3f2a91c0] Answer to your question "Before I go on:":
      1. [when] When: "Tomorrow"
      2. [which] Batches: they ticked "A", "C"
      3. [note] Note, in their own words: No deploy on Friday.

The host refuses an id, a choice or a second choice the questions do not
have, two answers to one, both a choice and words, and a question left
unanswered. An answer typed in the box answers them all, as plain text.

Old and new sides keep working together: `many` and `picked` are added
fields, never a change of one there before (`questions`, `intro` and
`replies` too: an older screen shows the text, every question in it, and
answers it with what is typed; an older agent reads the text of the answer). An older screen ignores `many`
and shows single choices: one tap answers with one choice, a plain answer.
An older agent's side ignores `picked` and reads the text, the choices one
per line. A screen sends `picked` only for a question that says `many`; the
host refuses it otherwise, and refuses a choice the question does not have. When it replies
to another message of the agent: `re` (its id) and `quote` (its words). When
the person dictated part of it: `via: "voice"`, and `parley read` says it may
hold recognition mistakes.

When the person said it by tapping something the agent drew -- a person of a
```family, a zone of a ```picture -- `about`: `{label, ref?, picture?, box?}`,
the label as written, the ref as written (the application's, opaque), the
picture's path and the zone (`[x, y, w, h]`, fractions of the picture from its
top left). "Talk about it" sends "Let's talk about Anna." with it; an answer to
a question about one `?` zone (a choice, or what is typed in reply) carries
that zone. `parley read` adds `(about "Anna" [app:people/12], the zone 0.2 0.3
0.18 0.36 of /work/wedding.jpg)`. An older agent reads the text alone.

A PIN of the person, on any message of the exchange (the agent's or its
own), is a line of its own too: `{id, at, text: "", pin, quote, toAt}`
(`pin`: the message; `removed: true` when unpinned). The agent pins with a
line of its own: `{id, at, kind: "pin", text: "", pin, quote, toAt}` (the
same `removed`). Neither is a message of the thread. Replayed in the order
they were put, 5 stand at most (a new one makes the oldest leave; one put
again while it stands keeps its place; a message not there any more is
skipped). `parley read --last` and `--days` give them first, as
"Pinned (N):".

A REACTION of the person to a message of the agent is a line of its own:
`{id, at, text: "", reaction, to, quote, toAt}` (`to`: the message, `quote`
and `toAt`: its words and its time, so that the agent knows which one;
`removed: true` when taken back). `parley read` gives its meaning: the
default set is `agree` (noted; it authorizes NOTHING), `go` (do what that
message proposes; several proposals: ask which), `disagree` (ask what is
wrong), `unclear` (explain more simply, without acting), `stop` (stop now,
do nothing more), `redo` (another way), `later` (nothing for now), `love`
(noted). An application may offer another set: an unknown one is given by
its name. When the person attached files: `files`, `[{path, name, size, note?}]`, ten at most,
`path` as the agent sees it; the text may then be empty. `note`: what the
person wrote about that file alone (500 characters, one line); a picture
they drew on before sending comes as they drew it, and its name says so
(`photo-annotated.png`). Where the files are
put is the application's business: it puts them where the agent can open
them, and gives Parley their paths. `parley read` gives each path.

## Nothing waits

A verb never blocks until a person answers. The agent posts and goes on, or
stops. When something was written to it, the application is told
(`person-wrote`, with how many messages the agent has not read) and gets ONE
LINE to the agent, by a way of its own, when it judges right:

    You have a new message: run "parley read".

What was written is never on that line. After the agent lost its memory (its
machine restarted, a new session), the application may type, once:

    Your chat with the person is kept: run "parley read --last 100" before going on; it says how to read further back. Forgot how to work with them? parley guide

(`reread({last})` or `reread({days})` gives the same line for another end.) The
thread is never cut, summarised nor compacted: the agent reads its end, and goes
back as far as it needs. The agent runs `parley read` and finds it. An answer may therefore come two minutes or two days later.

## Parley announces, the application decides

| Event | When | Carries |
|---|---|---|
| `person-wrote` | `say()` wrote a message | `message`, `unread` |
| `agent-said` | the agent ran `tell` | `message` |
| `agent-asked` | the agent ran `ask` | `message` (with `choices`) |
| `agent-showed` | the agent ran `show` | `message` (with `path`, and `open`: the application's way to open it, or `null`) |
| `agent-status` | the agent ran `status` | `message` (with `state`) |
| `agent-doing` | the agent ran `doing` | `message` (its `text`: one line) |
| `agent-closed` | the agent ran `close` | `message` (`answers`: the question; `text`: the answer it understood) |
| `agent-pinned` | the agent ran `pin` | `message` (`pin`: the message; `removed: true` when unpinned) |
| `person-pinned` | `pin()` wrote a pin | `message` (the line), `on` (false: unpinned), `unread` |
| `person-reacted` | `react()` wrote a reaction | `message` (the line), `reaction` (null: taken back), `wakes` (`false`, `true` or `'now'`: the set's hint), `unread` |
| `history-changed` | with a keep folder: a line kept changed or went in the bridge folder, or one was slipped in | `altered`: what was noted, as in `read()` |

Events of the agent are announced by `listen()`, each line once, once it is
whole, from the moment it was started: what was posted before is in
`read()`.

| Action | Gives |
|---|---|
| `say(text, answers?, files?, {via?, picked?})` | what `read()` gives, after writing; `answers` may be any message of the agent (a question is answered, another replied to); `picked`: the choices ticked of a question with `many`; `replies`: the answers to questions asked together (the text may then be empty: it is made of them); `about`: what they tapped to say it (a person of a family, a zone of a picture) |
| `react(to, reaction)` | a reaction of the set (`REACTIONS`) on a message of the agent, or `null` to take it back; what `read()` gives |
| `pin(to, on = true)` | pins any message of the exchange, either side's (`false`: unpins it); what `read()` gives |
| `read().pins` | the messages pinned, oldest pin first, 5 at most: `[{id, at, by, from, text, toAt}]` (`at`: when pinned; `by`: `'person'` or `'agent'`, who pinned it; `from`: whose message; `text`: its words on one line, 200 at most; `toAt`: its time); in every part of the thread |
| `read()` | `messages` (each of the person's says `seen`, and `seenAt` when known, `via` when dictated; each of the agent's may carry `short`, `reaction` (`{id, at, seen}`, the one standing), `files` for a gallery (`[{path, title, open}]`), and `refs`: the paths it cites that `reach` opens; a question it closed, `closed: {text, at}`), `waiting` (questions neither answered nor closed), `status`, `steps` (every `status` and `doing`, in order: `{id, kind, state, note, at}`), `files` (every file shown, and every one cited that can be opened, `cited: true`), `unread`, `pulse` |
| `invite(lang, {install?, shared?})` | the invitation, a text |
| `read().altered` | with a keep folder only: what changed in the bridge folder after it was kept, oldest first (see below) |
| `unread()` | how many of the person's messages the agent has not read |
| `read(options)` | A PART OF THE THREAD, the same fields (see below) |
| `search(text, {limit?})` | the whole thread searched: `{matches: [{id, at, from, kind, text}], count}`, newest first, 100 at most, `text` the words around what was found |

## A part of the thread

A thread only grows: after days, a screen that is given all of it at each look
carries more than it shows. The files stay whole -- nothing is cut, summarised
or compacted -- and only what is handed over changes. `read()` without options
gives the newest 200 messages, as it always did. With options:

| Options | Gives |
|---|---|
| `{last: N}` | the newest N messages (200 by default, 2,000 at most) |
| `{days: D}` | those of the last D days, 20 at least, 2,000 at most |
| `{before: ID, last}` or `{before: ID, days}` | the same, older than the message ID: the page before |
| `{before: ID, from: ID2}` | from the message ID2 (and 3 before it) up to ID: what a search found, at its place |
| `{all: true}` | every message: for the application's own checks (is this file one of the thread?), not for a screen |
| `{since: CURSOR, last \| days}` | `since: true`: only what changed since the cursor -- new messages, those whose state moved (read by the agent, reacted to, closed), new steps; `files` only when the agent posted; `status`, `waiting`, `unread`, `pulse` (and `altered`) always. A cursor that does not fit (a bridge file rewritten shorter, without a keep folder): the window again |

Each answer but `since` gives `window: {before, more, total, from, until}`
(`before`: the id that asks for the page before it, null at the start; `more`:
how many messages are older; `from`: the time of its oldest; `until`: the time
of the message it stops before) and `cursor`, for the next `since`. What a
window counts is the thread's, never the window's: the questions still open,
`waiting`, the status, the files, the unread. A question still open comes with
the newest window, however old it is (first, being the oldest). Messages
answered or reacted to are found in the whole thread, not in a window.

The screen asks for its window (`window` of `mount`: `{messages: N}` or
`{days: D}`, 200 messages by default), then, at each look, only what changed
since its cursor; "Earlier messages" at the top of the thread brings the page
before, where the reader stays; "Media and files" offers the older ones the same
way; the search (`search` of `mount`: the host's `search()`, through the
application) looks in the whole thread, and opens a message found further back
at its place, the part up to it brought. An application whose `load` ignores the
options, and gives no cursor, is read whole at each look, as before.

`reach(path)`, given by the application, says how the person opens a file
the agent showed, or one the person attached: a reference of its own, or
`null` when it is not in a folder the person can open. The screen then says
so.

## Lines of the application

What happens around the agent -- its machine short of memory, restarted --
belongs in the thread, where it happened. The application keeps such lines
itself (never in the folder: the agent writes there) and adds them to the
messages it gives the screen:

    {from: "system", id, at, text, level: "needs-you"|"news"|"trace", tone?: "warn"|"bad",
     topic?, brief?, actions: [{id, label}], links?: [{text, id}], re?: {ref, label, note?, lead?}}

The application gives each line a neutral level, and nothing else is decided
here: `needs-you` is shown in both views; `news` in both, as a compact line in
the simple one, where lines of one `topic` that follow each other are one line
(`{topic} ({count}): {briefs}`); `trace` in the detailed view only. (`warn` and
`bad` are read as needs-you, `info` as news.) The screen shows each as a grey
line across, with its time and its buttons (four at most); a button calls the
application's `act(id, line)`. `links` are words of its own text that are
buttons too (a commit it names): each, where it first stands in the text,
calls `act(id, line)`; the rest stays text. `re` (0.17.72): what the line is
about -- the mail that came back -- a chip after its text, as a request's
(below), opened through the application's `schemes`. A line of
the application takes no step and does not hide that the person's last
message is not read yet.

In the reader's language (0.17.71): a line's `text`, `topic` and `brief` may
be `{k, v, t?}` as a request's texts are (below): a word of the screen's
dictionary (`line-…`, `notice-…` in ui/texts) and its values, said by each
screen in its own language; `t`, plain English, is said where the screen
does not know the word (an application newer than it). A string stays as it
is: an older line, another application. A value that is data (a verb, a
name, a reason, another program's sentence) stays as it was given.

    text:  {k: "line-failed", v: {verb: "mail.send", reason: "no such mailbox"}, t: "Failed: mail.send — no such mailbox"}
    text:  {k: "line-notice", v: {head: {k: "notice-mail-bounced", t: "Mail came back"}, target: "Work mail", text: "…"}, t: "Mail came back (Work mail): …"}
    topic: {k: "line-topic-request", t: "Request"}

### A request, as a card

A line may carry `request`: an act of the application's that waits for the
person (a mail to send, an appointment to move, a file to delete), said as
what will happen rather than as a technical line. Plain data, never markup:

    request: {kind: "mail"|"calendar"|"contacts"|"files"|"terminal"|"browser"|"screen"|"device"|"git"|"lease"|"other",
              title, sub?, risk?: [text], facts?: [[label, text | [{text, ext?}]]],
              before?: [text], after?: [text], quote?, code?, why?, detail?,
              irreversible?, yes?: {id, label}, no?: {id, label}, more?: {id, label}, others?: [{id, label}],
              hold?: seconds, state?: {decision: "yes"|"no"|"ended", at?, text?, re?},
              re?: {ref, label, note?, lead?}, lease?: {lines: [text], minutes: [n]}}

- Folded: its icon, `title` (one sentence: the act and its object), `sub`
  (one or two key facts), each `risk` in an amber band, then See all,
  `no` and `yes` (whose label says the act: "Send", "Move"). The whole head
  unfolds it in place: `facts` (chips marked `ext` are said "outside"),
  `before` → `after`, `code`, the first six lines of `quote`, `why`.
- See all: everything (the whole `quote`, `detail`) in a sheet over the
  page, with the same buttons; closed by Back, Escape or Close. With `more`,
  See all is that button of the application's instead (`act(more.id)`).
  `others` (two at most): other ways to accept ("Always allow ..."), behind
  a "⋯" button, never in sight at first; held as `yes` is.
- `irreversible`: an amber edge; the newest one still waiting comes
  unfolded. `hold`: seconds (10 at most) the accept waits, with Undo, before
  `act(yes.id)` is called; without it, at once. Refuse goes at once.
- `re` (0.17.72): what the act answers or acts on -- the mail a reply
  answers -- one line under the title: `lead` ("in reply to" by default:
  the word `request-re`; `request-re-forward`, `request-re-mail` for the
  others), then a chip ✉ `label` · `note` (on one line: where room is
  short, the note is cut first, then the label). A tap opens `ref` through the application: a scheme it
  declared (`schemes`, below), else `openRef(ref, label)` given to
  `requestCard`; neither, the chip is dashed and opens nothing. The tap
  does not unfold the card. Shown folded, unfolded and in See all.
- `lease` (#455): an autonomy for a while. Its `lines`, each a box
  ticked at first, and its `minutes`, one pressed (the last, at first):
  Accept calls `act(yes.id, {lines: [indexes kept], minutes})` (the line's
  `act(id, line)` in `mount`: `line.choice`); none kept, Accept is off.
  Never in Accept all. Running, the application gives `data.lease`
  ({until, count, stop?}): a bar above the thread, its time left, its
  count, and Stop (`act(stop)`).
- `state`: decided; the card folds to one line ("✓ Accepted · title",
  "× Refused · title", or `state.text`), with the time of `at`.
  `state.re` (as `re`): what the act made -- the mail sent -- a chip on
  that line ("✉ Open the mail"), opened as `re`.
- Requests still waiting, within a minute of each other, are one block, a line each ("See"
  unfolds one there): Refuse all, and Accept all -- or "Accept the N
  others" when some are irreversible: those are decided one by one.

- In the reader's language (0.17.70): any text of it (`title`, `sub` or each
  part of `sub` given as a list, joined " · ", a `risk`, a fact's label or
  text, `before`/`after`, a button's `label`, `state.text`) may be `{k, v}`:
  a word of the screen's dictionary (`req-…` in ui/texts) and its values,
  said by each screen in its own language. A value is text as it is (data:
  a subject, an address, a path), a number (written the locale's way),
  `{k, v}` again, `{at, end?}` (ISO day and time, written the locale's way:
  "Thu 12 Nov · 15:00–16:00", the time as given), `{list}` (joined ", "),
  or a list of those. For one or several, the application picks the word
  (`req-lines-one`, `req-lines`). Plain text is shown as it is: an older
  line, another application. A word the screen does not know: its `t`
  (plain English) when given (0.17.71).

      title: {k: "req-mail-send-to", v: {subject: {k: "req-quoted", v: {text: "Quote"}}, to: "sales@example.com"}}
      facts: [[{k: "req-fact-to"}, [{text: "sales@example.com", ext: true}]]]
      yes:   {id: "allow:42", label: {k: "req-yes-send"}}

A line's `actions` and `text` stay its fallback for an older screen. The same
card is exported for the application's own pages: `requestCard(request,
{act, words, locale, open, steps, host, schemes, openRef})`, and `requestBlock(list, ...)`.

## The archive

A thread of months stays light without losing a line: the host splits it into
volumes; the current files keep only what came after. Nothing is cut, summarised
or deleted, and every part of the thread is read as if never split.

- **The setting**, in `settings.json` (`setSplit()` and `split()` on the host):
  `{split: {messages: N}}` (a split once both files hold N lines together, steps
  included; 10 at least), `{split: {days: D}}` (no volume spans more than D days;
  `1` is a day, `0.5` half of one), or `{split: false}` (never). By default
  `{messages: 5000}`: a thread below it is never touched.
- **Only the host splits**, at its own reads (a lock, `archive/lock`, keeps two
  hosts from doing it at once). The agent's side never does: it only appends,
  and only reads what was split.
- **The volumes**: `archive/<first>--<last>.from-agent.jsonl` and
  `.to-agent.jsonl`, named by the first and last times their lines say, to the
  second, in UTC (`2026-11-07T09-12-03Z--2026-11-14T08-00-00Z`): sorted by name,
  they are in order. A volume holds a run of lines of each side, both sides cut
  at the same moment of the thread, each in the order of its file. Beside each,
  `<name>.carry.json`: what it leaves standing for what comes after (below).
- **The index**, `archive/index.json`, written whole (a file renamed over it):
  `{volumes: [{name, from: {lines}, to: {lines}, messages, entries, first,
  last, src}]}`, oldest first, and `moving` while a split is not counted yet. A part
  of the thread is found by it alone: how many lines and messages each volume
  holds, and their times.
- **A split, while the agent writes**: (1) the index says `moving`, with the
  inode of each current file; (2) each file is renamed to
  `archive/moving.<side>` and an empty one put in its place. The agent opens,
  appends and closes at each line: a line written meanwhile lands whole in the
  file renamed or in the new one, never in neither, never in both. Until it is
  counted, a reader reads both: the current file first, then the index, then the
  file renamed -- skipped when it is the one just read as current. The agent's
  side tells them apart by their first line (a hash of it: a line says its own id
  and time), never by inode: it may read the folder through a mount (sshfs) that
  does not keep them. Each volume also notes the first line of the file it came
  from (`src`): a reader that read that file as current reads again.
  (3) Two seconds later (`settle`), when no write begun before the rename can
  still be under way, the host cuts the file renamed into volumes, writes them
  and what they carry, lists them in the index, and only then removes it: what
  it held is in the volumes, line for line. Stopped half way, it is done again
  whole, to the same names.
- **Places do not move**: a line's place counts the lines archived before it.
  `read.json` (`lines`), a cursor `fromN.toN.read`, `unread()`, a message's
  `place`: all count the whole thread (archived + current), so a split never
  makes them go back, and a cursor taken before it still fits after.
- **Reading**: the host reads the current files and the newest volumes, down to
  a window; a part further back (`before`, `from`, `days`, `last`, `all`, an id
  answered or reacted to or pinned) reads down to the volume it needs, found by
  the index; `search` reads them all. Counts (`window.more`, `total`) are the
  whole thread's, from the index.
- **What a volume carries**: a thread read from a volume on must still know what
  those before it left standing -- the questions still open (and the reaction on
  each), the pins standing and the messages they are on, the last state and
  step, the newest files shown or cited, and the paths already shown or cited.
  Those lines are copied, with their places, into `<name>.carry.json`; the host
  takes them in without showing them, and the agent's `parley read` finds the
  open questions and the pins there without reading the volumes. A pin put now
  on a message of an old volume (scrolled back to) is found where it is.
- **With a keep folder**, what is kept is split at once, the same way, into
  `keep/archive/` (nobody else writes there); it is what the thread is read
  from, as always. A line of the agent's that reached the bridge's file renamed
  after it was last compared is kept then, as a new line. Nothing is noted as
  changed by a split.

## The application's own copy

The bridge folder is the agent's: it can rewrite or delete any line of both
files, the person's included, and nothing in the folder shows it. An
application that must not trust that gives the host a folder of its own, out
of the agent's reach: `new Parley(dir, { keep })`, one per bridge folder.

- Each whole line of `from-agent.jsonl` is copied there, as written, the
  first time it is read (`keep/from-agent.jsonl`); each line of
  `to-agent.jsonl` as the host writes it (`keep/to-agent.jsonl`): those are
  the person's, and a line there that the host never wrote is none of theirs.
  The first time, with no copy yet, the bridge is taken as it is: a thread
  begun before it was kept.
- What is kept is what `read()` gives, what `unread()` counts, what
  `listen()` announces (each line once, by its place in the copy). Nothing
  kept is ever rewritten: a correction is a new line.
- At each read the copy is compared with the bridge file: each line kept is
  looked for again, in order. A line kept that is not found is `changed` (a line of
  its id stands there instead) or `gone`; a line found among them that is not
  kept is `added` (slipped in, or a forged line of the person). After the last
  line found again, what is new is the agent's next lines, taken as usual --
  but a line repeating the id of one kept, which is a change.
- Each is noted once, in `keep/altered.jsonl`, and announced
  (`history-changed`). `read().altered`: `[{side: "agent"|"person", kind:
  "changed"|"gone"|"added", line, id, was, at}]` -- `line` its place in the
  copy (from 1; null when added), `was` the time the line says (where it
  happened), `at` when it was noticed.
- The screen puts one line in the thread after the last message at or before
  `was`, in the person's words (`history-changed`: "History changed here:
  original shown"); several side by side are one line.

Without `keep`, nothing of this: the bridge folder is all there is.
`pulse.json`, `read.json` and the files the person attached are not copied.

## What the screen makes of the states

`waiting` and `done` are no steps. Each is said once, at the end of the
thread: waiting until the person writes; done ("Done: ..."), quietly, while it
is the last thing that happened -- a message of either side or a step after
it, and it is gone. The detailed view says the state at the top only when the
end does not.

## What the screen makes of the steps

The steps that came between two messages belong to the second one: folded
into it in the simple view, unfolded above it in the detailed one. Those
after the last message are the agent's turn: while the newest of them is a `doing`
(or a `working` status), it is shown as the one line of what it does now, and
it goes when the next message comes. Nothing came for 15 minutes: the line
stays, still, and says since when. The agent read the person's newest message and posted
nothing since, not even a step: the screen says "Received, thinking..." (at
once, or after a delay the application sets), and "No answer yet" after five
minutes. It says the message was received, never what the agent does; its
first status or message replaces it. A busy pulse says more: "Working…"
(see above). See the table in the README for what each
view shows.

## The box

Under the exchange, the box the person writes in. The application may fill
four slots, and nothing of them is shown without it: `voice` (a dictation
of its own, its words go into the box), `replies` (ready answers above the
box), `enter` (what Enter does) and `attach` (files the person attaches: a
button beside the box picks them, they are shown above it, and on Send each
is given to `upload(file)`, which puts it where the agent can open it and
resolves with `{path, name, size}`; then the message goes, with them). The choices of the question the agent
asks now come first above the box when its message has scrolled away; choices
to tick are not (one tap there would send one alone), they are ticked in the
question, then sent with its own Send. The
page never puts the cursor in the box on a touch screen: only a finger does.
See the README for each slot.

## Words

| Read by | Language | Where |
|---|---|---|
| the agent: help, MCP descriptions, invitation, wake line | English only; the invitation names the person's language | `bin/`, `server/`, `host/` |
| the person: the screen, alerts | a dictionary per language, `en` when a word is missing; an application's own dictionary replaces any word | `ui/texts/<lang>.json`, `texts(lang, own)` |

## What the agent writes, on the screen

With `markdown: true`, the library reads the agent's Markdown into plain data
(headings, lists, tasks, emphasis, `==highlight==`, tables, quotes, the alerts
of GitHub `> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`, badges `[ok] [todo]
[blocked] [warn]`, code blocks) and builds the page from that data element by
element. A link is followed only when it is http or https (a new tab,
`rel="noopener noreferrer"`), when it is a path the application opens, or
one of the application's own kinds (a chip, `schemes` below). A
picture is shown only from a path the application opens (`picture(file)`):
never from anywhere else. A ```mermaid block is drawn by the application's
`diagram(code)` and shown as a picture, never inserted as markup; a failure
shows its code. A code block is coloured from the token tree of the
application's `highlight(code, lang)`, spans made here. A long message is
folded in the simple view (after its short version, or after about twelve
lines), its `> [!IMPORTANT]` boxes kept in sight; a question never, nor
the newest message of the agent (nothing seems left below it). The text in
brackets of a picture is its title, under it. Files shown at once are one
gallery, each its title under it (no title: the name of the file without its
extension and dashes); the name of the file on hover and in the detailed view.

Five kinds of block are drawn by the library itself, and the agent is told to
use them only when the topic calls for it:

- **Formulas**: `$...$` and `\(...\)` in a line, `$$...$$` and `\[...\]` on
  lines of their own; never in code; a `$` that opens before a space or closes
  after one, or before a digit, is text ("5 $", "$5 and $6"). Drawn by KaTeX,
  Parley's own copy (`ui/vendor/katex/`, its version and licence beside it),
  loaded on the first formula only; `math: { url, css }` names another copy,
  `math: false` keeps formulas as written. KaTeX draws with no trust (no
  link, class, style or picture of the agent's) and bounded sizes; what it drew
  is copied into the page through a list of what a formula may hold (its spans,
  MathML, the SVG of stretched brackets; class, style without an address, the
  attributes that place things). One it cannot read is shown as its source.
- **A family**, ```family: one line per person or couple (`A + B`), children
  indented two spaces under their parents, `(dates)`, `, note` (a couple's:
  their marriage, its year under their rings), `[Name](ref)` for what the
  application opens; `# A | B | C` names the generations; `A ~ B : word`, six at
  most, a link of another kind, dashed with its word. Drawn as SVG made node by
  node, in the screen's colours. A block that cannot be read is shown as code.
- **Zones on a picture**, ```picture: a picture as Markdown writes it, then a
  zone a line: a label (plain, `[label](ref)`, or `?`), `x y w h` as fractions
  of the picture from its top left, and a line about it; twenty at most. The
  picture is shown only from a path the application opens, as any picture.
- **A chart**, ```chart: a few lines `key: value` (`type: bar|line|pie|donut|stacked`,
  `title`, `unit`, `x`, `y`), then `data:` and one `Label: 12` a line; several
  series: a small table, its first row the labels along x (`| Mon | Tue`),
  then one row a series, its name first (`Visits | 12 | 15`). Numbers as
  people write them (`5.7`, `5,7`, `1 234`, `12 %`, the unit after them);
  60 points, 6 series at most; a pie's slices past seven are one "Other". Drawn
  as SVG node by node at the width it is given, in the screen's colours: the
  series take `--parley-s1`...`--parley-s6` in that order (`--parley-s0`:
  "Other"), every word the text's colours. A value on hover, a tap or the
  arrow keys; a legend from two series; its numbers as a table on a button;
  read by a screen reader as a summary. A Mermaid `pie` or `xychart-beta` is
  read the same way and drawn so; anything else of Mermaid goes to `diagram`.
- **Result cards**, ```cards: one card a line, `Title | value | state |
  note`, the state one of `ok todo blocked warn` (the badges' colours) and
  the note optional; an optional first line `# Heading`; twelve at most. A
  grid of small cards, the value large.

A block of any of these that cannot be read is shown as code, as written.

A tap on a person or a zone opens a small card: its label, its line, a button
for its ref when the application names one (`refs: { label(ref), open(ref) }`:
the word on the button, or null for none; what opening it does), and "Talk
about it". A `?` zone asks "What is it?" and Reply. A ref is the
application's: Parley shows it nowhere and reads nothing in it.

### Links of the application's own kinds (0.17.72)

An application may name kinds of link of its own, each opened by itself:

    mount(root, { ..., schemes: { mail: { icon: 'mail', open: (ref, label) => openMail(ref) } } })

A Markdown link of a declared scheme in what the agent wrote --
`[Re: Leak · Plumber](mail:work/CAF12%40mail.example.com)` -- is drawn as a
chip: the icon (a name of `parley-icons.js`; another, a link sign), the
link's text on one line, and a last ` · part` (a sender, a date) apart: where
room is short, an ellipsis cuts the part first, then the text. A tap calls `open(ref, label)`: `ref` the link whole as written
(its scheme in lower case), `label` its text. Parley reads nothing in the
ref. A scheme's name is a URL scheme's (a letter, then letters, digits,
`+ . -`, 31 at most); a ref has no space or control and is 2000 characters
at most. A link of a scheme not declared stays its text, as any that is
neither http(s) nor a path. The schemes a browser acts on by itself
(`javascript`, `vbscript`, `data`, `file`, `blob`, `about`, `http`, `https`,
`ws`, `ftp`, `view-source`, `intent` and the like) are never one of the
application's, whatever it declares. The same chips say what a request or a
line is about (`re`, above); `schemesOf` and `schemeRef` are exported for the
application's own pages.

## Reactions, the media, the viewer

A message of the agent takes a reaction: a button on hover (always in sight
on a touch screen, where a long press selects the text), or a right click,
opens the set, each icon with its word under it and its meaning
on hover, and Reply. The icons are Lucide's (`ui/parley-icons.js`, copied with
its version and licence, nothing loaded). "Media and files", in the menu of
settings, shows every picture of the thread as a grid (the newest first) and
the other files as a list; a picture goes large among all of them; "See in
the thread" finds where it came. A picture large grows out of its thumbnail,
zooms up to eight times, goes to the previous or next (arrows, a swipe, a
strip of small pictures), and closes with a tap on it (not zoomed) or beside
it, a swipe down, or Escape. What arrives while the thread is open comes in
softly and is marked a moment; movement only for whoever did not ask for
less.

## What each side must not trust

- What the agent posts is text chosen by a program. The application's side
  bounds it and removes what a screen obeys rather than shows; the library
  puts it on the page as text, never as markup. The words of a dictionary,
  too: they are shown as text, whatever they say.
- The agent can write in its own folder: it can forge a message to itself.
  That harms nobody but itself. Nothing here gives it a right it had not.
- It all depends on the agent's good will: it uses these verbs because it
  was asked to. What it asks in its terminal is not seen here.

## A mirror

The other side need not be a person. Two folders, each one's `from-agent`
copied into the other's `to-agent`, and two agents talk, whatever each one
is. Not built yet.
