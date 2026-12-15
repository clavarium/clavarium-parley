/* THE KIT (15-12): the small pieces a screen shares, one implementation each, for Parley and for the
 * application around it (Clavarium serves this file as it is, beside the icons).
 *
 *   Switch     yes / no: role=switch, aria-checked; green when yes (the charter: « vert quand oui »)
 *   StatusDot  how a thing is, in one point: ONE colour = ONE meaning, everywhere, both themes (the charter, § 9)
 *
 * A plain script, no import, no export: a page loads it with <script src>, Parley with `import './parley-kit.js'`;
 * both find it at globalThis.parleyKit (loaded twice: the first one kept). Its look: parley-ui.css (.parley-switch,
 * .parley-state-dot, and the state palette --state-* every page shares). */
(() => {
    if (globalThis.parleyKit) return;
    const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== '') e.textContent = String(text); return e; };

    /* YES / NO. `on`; `label`: its name (said, or written beside it with `inline`); `sub`: a line under the name, always;
       `offSub`: a line under the name while it is off (what off means); `disabled`; `onChange(on)` on a press.
       `element`: a <button> already in the page, made the switch in place (its id, its <label for> kept).
       The switch it gives back: `.set(on)` draws it (nobody told), `.checked` reads or sets it as a tick box's
       would, and a press also sends a `change` event, as a tick box does. Space and Enter press it (a button). */
    function Switch({ on = false, label = '', sub = '', offSub = '', inline = false, disabled = false, onChange = () => {}, element = null, cls = '' } = {}) {
        const b = element ?? node('button');
        b.type = 'button';
        const has = new Set(String(b.className ?? '').split(/\s+/).filter(Boolean));
        for (const c of ['parley-switch', ...String(cls).split(/\s+/)]) if (c) has.add(c);
        b.className = [...has].join(' ');
        b.setAttribute('role', 'switch');
        const track = node('span', 'parley-switch-track'); track.setAttribute('aria-hidden', 'true');
        const parts = [track];
        let offLine = null;
        if (inline || sub || offSub) {
            const words = node('span', 'parley-switch-words');
            words.append(node('span', 'parley-switch-label', label));
            if (sub) words.append(node('span', 'parley-switch-sub', sub));
            if (offSub) { offLine = node('span', 'parley-switch-sub parley-switch-off', offSub); words.append(offLine); }
            parts.push(words);
        } else if (label) b.setAttribute('aria-label', label);
        b.replaceChildren(...parts);
        b.set = (v) => {
            const yes = Boolean(v);
            b.setAttribute('aria-checked', String(yes));
            if (offLine) offLine.hidden = yes;
        };
        Object.defineProperty(b, 'checked', { configurable: true, get: () => b.getAttribute('aria-checked') === 'true', set: (v) => b.set(v) });
        b.set(on);
        if (disabled) b.disabled = true;
        b.addEventListener('click', () => {
            if (b.disabled) return;
            const next = b.getAttribute('aria-checked') !== 'true';
            b.set(next);
            try { onChange(next); } finally {
                /* As a tick box tells its page; a page without real events (a test) is told by onChange alone. */
                try { if (typeof Event === 'function' && typeof b.dispatchEvent === 'function') b.dispatchEvent(new Event('change', { bubbles: true })); } catch { /* not a browser */ }
            }
        });
        return b;
    }

    /* HOW A THING IS, one point. Its states, the worst first (a folded group takes the colour of its worst), each
       one colour of the palette (parley-ui.css, --state-*), the same in a list, a card, a header, a box:
         problem  red          it failed, it is broken                      --state-problem
         wait     blue         it waits for YOU (asks, a question, a gate)   --state-waits
         work     brass, beats the AI works                                  --state-working
         busy     grey, beats  the machine prepares: connecting, building,   --state-busy
                               restarting, moving, running checks
         warn     orange       attention: offline, a limit near              --state-attention
         ok       green        ready, done, live                            --state-ok
         sleep    grey ring    off: asleep, stopped, ended                   --state-off
       Other words are taken as their meaning (waiting, working, connecting, asleep, failed...); unknown: ok.
       `label`: what it means, said (title and aria-label: colour never speaks alone). `cls`: the page's own class. */
    const STATES = ['problem', 'wait', 'work', 'busy', 'warn', 'ok', 'sleep'];
    const ALIASES = { ready: 'ok', online: 'ok', idle: 'ok', done: 'ok', live: 'ok', fixed: 'ok', waits: 'wait', waiting: 'wait', asks: 'wait',
        working: 'work', connecting: 'busy', building: 'busy', restarting: 'busy', moving: 'busy', running: 'busy', starting: 'busy',
        attention: 'warn', offline: 'warn', asleep: 'sleep', off: 'sleep', stopped: 'sleep', ended: 'sleep', failed: 'problem', bad: 'problem', error: 'problem' };
    const stateOf = (s) => { const k = String(s ?? '').toLowerCase(); return STATES.includes(k) ? k : ALIASES[k] ?? 'ok'; };
    function StatusDot({ state = 'ok', label = '', cls = '' } = {}) {
        const d = node('span', ['parley-state-dot', ...String(cls).split(/\s+/)].filter(Boolean).join(' '));
        d.set = (s, said = label) => {
            d.dataset.state = stateOf(s);
            for (const a of ['title', 'role', 'aria-label', 'aria-hidden']) d.removeAttribute(a);
            if (said) { d.setAttribute('title', said); d.setAttribute('role', 'img'); d.setAttribute('aria-label', said); } else d.setAttribute('aria-hidden', 'true');
            return d;
        };
        return d.set(state, label);
    }

    globalThis.parleyKit = { Switch, StatusDot, STATES, stateOf };
})();
