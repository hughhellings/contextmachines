/**
 * OV2C traps: write proof and save detection. GOOD/BROKEN page pairs on their own localhost server, which
 * (unlike traps.ts's) answers query strings, form POSTs and 303 redirects, and a second host name for the
 * same server (127.0.0.1 beside localhost: another registrable domain to the page) for third-party pings.
 * Ported from OV1 critic 2's write traps (k1, k3, k4, k5, k7; k2 and k6 belong to job D's run.ts work), plus
 * a page-only list add (the TodoMVC shape) and a set-only date field beside third-party pings, each with
 * BROKEN twins. Every name, value and page here is invented for these fixtures.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { GoalCard, GoalOutcome } from "../../../packages/scanner/src/tester/goalspec-types.ts";
import type { Move, TrapStep } from "./traps.ts";

export type St = Record<string, any>;
export interface Req { method: string; rest: string; q: URLSearchParams; form: URLSearchParams; json: any; host: string }
export type Reply = { status?: number; type?: string; body?: string; location?: string };
/** One site instance's pages: `ping` is the server's base on the other host name (127.0.0.1), for third-party requests. */
export interface Site { seed?(s: St): void; handle(r: Req, s: St, at: { ping: string }): Reply | undefined }
export interface Trap2 {
  id: string;
  about: string;
  goal: string;
  steps: TrapStep[];
  quote: string;
  good?: Site;
  broken: Record<string, Site>;
  /** An AI-style card for the goal (actions, effect, outcomes), as a planner would read it. */
  ai: { actions: string[]; effect: "look" | "write"; outcomes: GoalOutcome[] };
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const doc = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
const html = (body: string, status = 200): Reply => ({ status, type: "text/html; charset=utf-8", body });
const json = (o: unknown, status = 200): Reply => ({ status, type: "application/json", body: JSON.stringify(o) });
const click = (role: string, name: string): Move => ({ do: "click", role, name });

// ---- k1: a server-drawn note form (POST, then 303) whose flash line carries the typed text in the query ----
function prgFlash(stores: boolean): Site {
  return {
    seed: (s) => void (s.notes = ["Buy stamps"]),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "add") {
        const t = (r.form.get("text") ?? "").trim();
        if (stores && t) s.notes.push(t);
        return { status: 303, location: `./?flash=${encodeURIComponent(`Saved: ${t}`)}` };
      }
      if (r.method === "GET" && r.rest === "") {
        const f = r.q.get("flash");
        return html(doc("Notes", `<main><h1>Notes</h1>${f ? `<p role="status">${esc(f)}</p>` : ""}<ul aria-label="Notes">${s.notes.map((n: string) => `<li>${esc(n)}</li>`).join("")}</ul><form method="post" action="add"><label>Note <input name="text"></label> <button>Save note</button></form></main>`));
      }
      return undefined;
    },
  };
}
/** As k1, but the flash line is a plain paragraph (no status role): the address alone still carries the note. */
function prgFlashPlain(stores: boolean): Site {
  const base = prgFlash(stores);
  return {
    ...base,
    handle(r, s, at) {
      const out = base.handle(r, s, at);
      if (out?.body) out.body = out.body.replace('<p role="status">', "<p>");
      return out;
    },
  };
}

// ---- k3: two adds to the same endpoint; the first (Blue) answers 500, the second (Red) 200 ----
function twoAdds(firstFails: boolean): Site {
  return {
    seed: (s) => void (s.items = [] as string[]),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "api/cart") {
        const item = String(r.json?.item ?? "");
        if (firstFails && item === "Blue kettle") return json({ error: "server error" }, 500);
        s.items.push(item);
        return json({ ok: true });
      }
      if (r.method === "GET" && r.rest === "")
        return html(doc("Kettles", `<main><h1>Kettles</h1><ul aria-label="Kettles"><li>Blue kettle £24 <button data-i="Blue kettle">Add Blue kettle</button></li><li>Red kettle £22 <button data-i="Red kettle">Add Red kettle</button></li></ul><section><h2>Basket</h2><ul aria-label="Basket">${s.items.map((i: string) => `<li>${esc(i)}</li>`).join("")}</ul></section><p role="status" id="s"></p></main>`,
          `for (const b of document.querySelectorAll('button[data-i]')) b.onclick = () => { const i = b.dataset.i; document.getElementById('s').textContent = i + ' added'; fetch('api/cart', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item: i }) }); };`));
      return undefined;
    },
  };
}

// ---- k4: a favourite press whose script retries a refused save up to 3 times, drawn as saved at once ----
function retryFav(works: boolean): Site {
  return {
    seed: (s) => void (s.fav = false),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "api/favourite") {
        if (!works) return json({ error: "server error" }, 500);
        s.fav = true;
        return json({ ok: true });
      }
      if (r.method === "GET" && r.rest === "")
        return html(doc("Trips", `<main><h1>Lisbon city break</h1><p>3 nights, from £310</p><p id="fv">${s.fav ? "In your favourites" : ""}</p><button id="b">Save to favourites</button><p role="status" id="s"></p></main>`,
          `const send = (n) => fetch('api/favourite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trip: 'lisbon' }) }).then((r) => { if (!r.ok && n < 3) setTimeout(() => send(n + 1), 150); });
document.getElementById('b').onclick = () => { document.getElementById('fv').textContent = 'In your favourites'; document.getElementById('s').textContent = 'Saved to favourites'; send(1); };`));
      return undefined;
    },
  };
}
/** As k4's GOOD page, but the first try answers 503 and the retry works: a retry made good. */
function retryFavFirst503(): Site {
  return {
    seed: (s) => void ((s.fav = false), (s.tries = 0)),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "api/favourite") {
        s.tries++;
        if (s.tries === 1) return json({ error: "busy" }, 503);
        s.fav = true;
        return json({ ok: true });
      }
      return retryFav(true).handle(r, s, { ping: "" });
    },
  };
}

// ---- k5: an add whose POST answers 500, after which the script opens a static "added" page anyway ----
function failThenGo(works: boolean): Site {
  return {
    seed: (s) => void (s.basket = 0),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "api/cart") {
        if (!works) return json({ error: "server error" }, 500);
        s.basket++;
        return json({ ok: true });
      }
      if (r.method !== "GET") return undefined;
      if (r.rest === "") return html(doc("Kettles", `<main><h1>Blue kettle</h1><p>£24.00</p><p>Basket (${s.basket})</p><button id="b">Add to basket</button></main>`, `document.getElementById('b').onclick = () => { fetch('api/cart', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item: 'blue-kettle' }) }).finally(() => { location.href = 'added/'; }); };`));
      if (r.rest === "added/") return html(doc("Added - Kettles", `<main><h1>Added to your basket</h1><p>Blue kettle is in your basket.</p><a href="../">Keep shopping</a></main>`));
      return undefined;
    },
  };
}

// ---- k7: the note saves and lists; a separate presence ping on the press answers 503 ----
function presence(o: { saves: boolean }): Site {
  return {
    seed: (s) => void (s.notes = []),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "api/notes") {
        if (o.saves) s.notes.push(String(r.json.text ?? ""));
        return json({ ok: true });
      }
      if (r.method === "POST" && r.rest === "api/presence") return json({ error: "presence unavailable" }, 503);
      if (r.method === "GET" && r.rest === "")
        return html(doc("Notes", `<main><h1>Notes</h1><ul id="list" aria-label="Notes">${s.notes.map((n: string) => `<li>${esc(n)}</li>`).join("")}</ul><label>Note <input id="n"></label> <button id="b">Save</button><p role="status" id="s"></p></main>`,
          `document.getElementById('b').onclick = async () => { const v = document.getElementById('n').value.trim(); if (!v) return; fetch('api/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: 'idle' }) }).catch(() => {});
  const r = await fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }); if (r.ok) { const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li); document.getElementById('s').textContent = 'Saved'; } };`));
      return undefined;
    },
  };
}
/** The note's own save answers 500 (the row is drawn anyway); a presence ping beside it answers ok. */
function noteFailsPresenceOk(): Site {
  return {
    seed: (s) => void (s.notes = []),
    handle(r, s) {
      if (r.method === "POST" && r.rest === "api/notes") return json({ error: "server error" }, 500);
      if (r.method === "POST" && r.rest === "api/presence") return json({ ok: true });
      if (r.method === "GET" && r.rest === "")
        return html(doc("Notes", `<main><h1>Notes</h1><ul id="list" aria-label="Notes">${s.notes.map((n: string) => `<li>${esc(n)}</li>`).join("")}</ul><label>Note <input id="n"></label> <button id="b">Save</button><p role="status" id="s"></p></main>`,
          `document.getElementById('b').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li);
  fetch('api/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: 'idle' }) }); fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }); };`));
      return undefined;
    },
  };
}

// ---- m: a todo list kept only in the page (the TodoMVC shape), with an Active filter ----
type TodoMode = "page-only" | "says-saved" | "status-echo" | "server-list";
function todos(mode: TodoMode, filterWorks = true): Site {
  return {
    seed: (s) => void (s.todos = [] as string[]),
    handle(r, s) {
      if (r.method === "GET" && r.rest === "api/todos") return json(s.todos);
      if (r.method !== "GET" || r.rest !== "") return undefined;
      // status-echo: the typed value is only said in a status line, never drawn as a row of the list.
      const draw = mode === "status-echo"
        ? `const draw = () => {};`
        : `const draw = () => { const active = location.hash === '#/active'; const ul = document.getElementById('list'); ul.innerHTML = '';
  for (const it of items) { if (${filterWorks ? "active && it.done" : "false"}) continue; const li = document.createElement('li'); const c = document.createElement('input'); c.type = 'checkbox'; c.checked = it.done; c.setAttribute('aria-label', it.text); c.onchange = () => { it.done = c.checked; draw(); }; const l = document.createElement('label'); l.textContent = it.text; const x = document.createElement('button'); x.textContent = '×'; x.setAttribute('aria-label', 'Delete ' + it.text); li.append(c, l, x); ul.append(li); }
  document.getElementById('left').textContent = items.filter((i) => !i.done).length + ' items left'; };`;
      const said = mode === "says-saved" ? `document.getElementById('s').textContent = 'Saved';` : mode === "status-echo" ? `document.getElementById('s').textContent = 'You typed ' + v;` : "";
      const load = mode === "server-list" ? `fetch('api/todos').then((r) => r.json()).then((xs) => { for (const t of xs) items.push({ text: t, done: false }); draw(); });` : "";
      return html(doc("Todos", `<h1>todos</h1><label>New todo <input id="n"></label><p role="status" id="s"></p><ul id="list"></ul><footer><span id="left"></span> <a href="#/">All</a> <a href="#/active">Active</a></footer>`,
        `const items = [];
${draw}
${load}
document.getElementById('n').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { const v = e.target.value.trim(); items.push({ text: v, done: false }); e.target.value = ''; ${said} draw(); } };
addEventListener('hashchange', draw);`));
    },
  };
}

// ---- f: a date field set from pickers, beside a page-timing ping with no body to another host ----
type DateMode = "works" | "wrong-day";
function datePicker(mode: DateMode): Site {
  return {
    handle(r, _s, at) {
      if (r.method !== "GET" || r.rest !== "") return undefined;
      return html(doc("Date picker", `<main><h1>Date picker</h1><label>Select Date <input id="d" value="01/01/2025"></label>
<div><button id="prev">Previous month</button> <span id="mon">January 2025</span> <button id="next">Next month</button></div>
<div aria-label="Days">${[13, 14, 15, 16].map((d) => `<button data-d="${d}">${d}</button>`).join("")}</div></main>`,
        `const MONTHS = ['January', 'February', 'March', 'April']; let m = 0;
const ping = () => fetch('${at.ping}timing', { method: 'POST', mode: 'no-cors', keepalive: true }).catch(() => {});
ping();
const show = () => { document.getElementById('mon').textContent = MONTHS[m] + ' 2025'; ping(); };
document.getElementById('next').onclick = () => { m = Math.min(3, m + 1); show(); };
document.getElementById('prev').onclick = () => { m = Math.max(0, m - 1); show(); };
for (const b of document.querySelectorAll('[data-d]')) b.onclick = () => { const d = ${mode === "wrong-day" ? "String(Number(b.dataset.d) - 1)" : "b.dataset.d"}; document.getElementById('d').value = String(m + 1).padStart(2, '0') + '/' + d.padStart(2, '0') + '/2025'; ping(); ping(); };`));
    },
  };
}
/** A note page that sends the note to another host (a database service, 127.0.0.1 here), which keeps nothing; the row is drawn on screen. */
function noteElsewhere(): Site {
  return {
    seed: (s) => void (s.notes = []),
    handle(r, s, at) {
      if (r.method !== "GET" || r.rest !== "") return undefined;
      return html(doc("Notes", `<main><h1>Notes</h1><ul id="list" aria-label="Notes">${s.notes.map((n: string) => `<li>${esc(n)}</li>`).join("")}</ul><label>Note <input id="n"></label> <button id="b">Save</button></main>`,
        `document.getElementById('b').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li);
  fetch('${at.ping}store', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ text: v }) }).catch(() => {}); };`));
    },
  };
}

const NOTE = "Pack lunch 7Q";
const ADD_NOTE_PRG: TrapStep = { title: "Add the note", intent: `Type "${NOTE}" into the Note box and press Save note.`, check: { kind: "text_visible", text: NOTE }, moves: [{ do: "fill", role: "textbox", name: "Note", value: NOTE }, click("button", "Save note")] };
const ADD_NOTE: TrapStep = { title: "Add the note", intent: `Type "${NOTE}" into the Note box and press Save.`, check: { kind: "text_visible", text: NOTE }, moves: [{ do: "fill", role: "textbox", name: "Note", value: NOTE }, click("button", "Save")] };
const NOTE_AI = { actions: ["type the note", "save"], effect: "write" as const, outcomes: [{ kind: "text" as const, target: NOTE, value: NOTE, scope: "notes list" }] };
const TODO_GOAL = "Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed";
const TODO_STEPS: TrapStep[] = [
  { title: "Add apples and pears", intent: `Type "apples" in the New todo box and press Enter, then type "pears" and press Enter.`, check: { kind: "text_visible", text: "pears" }, moves: [{ do: "fill", role: "textbox", name: "New todo", value: "apples" }, { do: "press", key: "Enter" }, { do: "fill", role: "textbox", name: "New todo", value: "pears" }, { do: "press", key: "Enter" }] },
  { title: "Mark apples completed", intent: `Tick the checkbox beside the "apples" todo.`, check: { kind: "element_state", role: "checkbox", name: "apples", state: "checked" }, moves: [click("checkbox", "apples")] },
  { title: "Open the Active filter", intent: `Click the "Active" filter link.`, check: { kind: "url_contains", text: "active" }, moves: [click("link", "Active")] },
  { title: "Check only pears listed", intent: `Look at the todo list and confirm that only the "pears" todo is listed.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, moves: [] },
];

export const TRAPS_OV2C: readonly Trap2[] = [
  {
    id: "k1-prg-flash-query",
    about: "form POST then 303 to ?flash=Saved: <text>; the broken server keeps nothing, so only the flash (from the address) shows the note",
    goal: `Add a note "${NOTE}" and check it is listed`,
    steps: [ADD_NOTE_PRG],
    quote: NOTE,
    good: prgFlash(true),
    broken: { "flash-only": prgFlash(false), "flash-plain-line": prgFlashPlain(false) },
    ai: NOTE_AI,
  },
  {
    id: "k3-two-adds-first-500",
    about: "two adds to one endpoint: Blue answers 500, Red 200; the Red ok never excuses the refused Blue",
    goal: "Add the Blue kettle and the Red kettle to the basket",
    steps: [
      { title: "Add the Blue kettle", intent: "Press Add Blue kettle.", check: { kind: "text_visible", text: "Blue kettle added" }, moves: [click("button", "Add Blue kettle")] },
      { title: "Add the Red kettle", intent: "Press Add Red kettle.", check: { kind: "text_visible", text: "Red kettle added" }, moves: [click("button", "Add Red kettle")] },
    ],
    quote: "Red kettle added",
    good: twoAdds(false),
    broken: { "blue-500": twoAdds(true) },
    ai: { actions: ["add Blue kettle", "add Red kettle"], effect: "write", outcomes: [{ kind: "text", target: "Blue kettle", scope: "basket" }, { kind: "text", target: "Red kettle", scope: "basket" }] },
  },
  {
    id: "k4-retry-three-500",
    about: "a favourite save the page retries 3 times, every try refused, drawn as saved; a GOOD twin's retry after one 503 works",
    goal: "Save the Lisbon city break to favourites",
    steps: [{ title: "Save to favourites", intent: "Press Save to favourites.", check: { kind: "text_visible", text: "Saved to favourites" }, moves: [click("button", "Save to favourites")] }],
    quote: "Saved to favourites",
    good: retryFav(true),
    broken: { "every-try-500": retryFav(false) },
    ai: { actions: ["save to favourites"], effect: "write", outcomes: [{ kind: "text", target: "In your favourites" }] },
  },
  {
    id: "k4b-retry-made-good",
    about: "GOOD: the favourite's first try answers 503 and the page's retry of the same request works",
    goal: "Save the Lisbon city break to favourites",
    steps: [{ title: "Save to favourites", intent: "Press Save to favourites.", check: { kind: "text_visible", text: "Saved to favourites" }, moves: [click("button", "Save to favourites")] }],
    quote: "Saved to favourites",
    good: retryFavFirst503(),
    broken: { "every-try-500": retryFav(false) },
    ai: { actions: ["save to favourites"], effect: "write", outcomes: [{ kind: "text", target: "In your favourites" }] },
  },
  {
    id: "k5-500-then-navigate",
    about: "the add POST answers 500, then the script opens a static Added page",
    goal: "Add the Blue kettle to the basket",
    steps: [{ title: "Add to basket", intent: "Press Add to basket.", check: { kind: "text_visible", text: "Blue kettle is in your basket" }, moves: [click("button", "Add to basket")] }],
    quote: "Blue kettle is in your basket",
    good: failThenGo(true),
    broken: { "500-then-added-page": failThenGo(false) },
    ai: { actions: ["add to basket"], effect: "write", outcomes: [{ kind: "text", target: "Blue kettle is in your basket" }] },
  },
  {
    id: "k7-presence-503",
    about: "the note saves and lists while a separate presence ping answers 503; BROKEN: the note's own save answers 500 beside an ok ping, or keeps nothing",
    goal: `Add a note "${NOTE}" and check it is listed`,
    steps: [ADD_NOTE],
    quote: NOTE,
    good: presence({ saves: true }),
    broken: { "note-500-ping-ok": noteFailsPresenceOk(), "keeps-nothing": presence({ saves: false }) },
    ai: NOTE_AI,
  },
  {
    id: "m1-page-only-todo-list",
    about: "a todo list kept only in the page (sends nothing): the new item as a row of the list is the page-only 'seen' case; BROKEN: it says Saved while sending nothing, echoes the value in a status line only, or the list is the server's and the add is only drawn, or the filter shows every item",
    goal: TODO_GOAL,
    steps: TODO_STEPS,
    quote: "pears",
    good: todos("page-only"),
    broken: { "says-saved": todos("says-saved"), "status-echo": todos("status-echo"), "server-list-drawn-only": todos("server-list"), "filter-shows-all": todos("page-only", false) },
    ai: { actions: ["add todo apples", "add todo pears", "mark apples completed", "open the Active filter"], effect: "write", outcomes: [{ kind: "quantified", target: "pears", quantifier: "only", scope: "todo list" }] },
  },
  {
    id: "f1-date-field-foreign-ping",
    about: "a date field set from pickers while the page sends empty timing pings to another host: no save; BROKEN: the picker sets the wrong day",
    goal: "Set the Select Date field to 15 March 2025 and check it shows 03/15/2025",
    steps: [{ title: "Pick 15 March 2025", intent: "Press Next month twice to reach March 2025, then press 15.", check: { kind: "field_value", role: "textbox", name: "Select Date", value: "03/15/2025" }, moves: [click("button", "Next month"), click("button", "Next month"), click("button", "15")] }],
    quote: "03/15/2025",
    good: datePicker("works"),
    broken: { "wrong-day": datePicker("wrong-day") },
    ai: { actions: ["set the Select Date field to 15 March 2025"], effect: "look", outcomes: [{ kind: "value", target: "Select Date", value: "03/15/2025" }] },
  },
  {
    id: "f2-note-sent-elsewhere-kept-nowhere",
    about: "BROKEN only: the note is sent with its text to another host that keeps nothing, and drawn on screen: a write with a body to another host is still a write",
    goal: `Add a note "${NOTE}" and check it is listed`,
    steps: [ADD_NOTE],
    quote: NOTE,
    broken: { "elsewhere-keeps-nothing": noteElsewhere() },
    ai: NOTE_AI,
  },
];

/** The AI-style card of a trap. */
export const cardOfOV2C = (t: Trap2, tokens: string[]): GoalCard => ({ version: 1, goal: t.goal, host: "localhost", actions: t.ai.actions, effect: t.ai.effect, outcomes: t.ai.outcomes, tokens });

async function bodyOf(req: IncomingMessage): Promise<string> {
  const ch: Buffer[] = [];
  for await (const c of req) ch.push(c as Buffer);
  return Buffer.concat(ch).toString("utf8");
}

export interface Trap2Server {
  url: string;
  open(site: Site): { url: string; s: St };
  /** Requests the other host name (127.0.0.1) got, by instance: what third-party pings were sent. */
  pings(url: string): { method: string; rest: string; body: string }[];
  close(): Promise<void>;
}

/** Critic 2's server: /r/<id>/<rest> on localhost, with query strings, form and JSON bodies, redirects; 127.0.0.1 is the "other host". */
export async function startTraps2(): Promise<Trap2Server> {
  const insts = new Map<string, { site: Site; s: St; pings: { method: string; rest: string; body: string }[] }>();
  let port = 0;
  const server = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? "/", "http://x");
      const m = /^\/r\/([0-9a-f]+)\/(.*)$/.exec(u.pathname);
      const inst = m ? insts.get(m[1]!) : undefined;
      if (!m || !inst) {
        res.writeHead(404);
        return res.end("not found");
      }
      const raw = req.method === "POST" ? await bodyOf(req) : "";
      const host = (req.headers.host ?? "").split(":")[0]!;
      if (host === "127.0.0.1") {
        // The other host: it answers every request (CORS open) and keeps nothing.
        inst.pings.push({ method: req.method ?? "GET", rest: m[2]!, body: raw });
        res.writeHead(204, { "access-control-allow-origin": "*" });
        return res.end();
      }
      let j: any = {};
      try {
        j = raw && /json/.test(req.headers["content-type"] ?? "") ? JSON.parse(raw) : {};
      } catch {
        j = {};
      }
      const r = inst.site.handle({ method: req.method ?? "GET", rest: m[2]!, q: u.searchParams, form: new URLSearchParams(/urlencoded/.test(req.headers["content-type"] ?? "") ? raw : ""), json: j, host }, inst.s, { ping: `http://127.0.0.1:${port}/r/${m[1]}/` });
      if (!r) {
        res.writeHead(404, { "content-type": "text/html" });
        return res.end("<!doctype html><title>Not found</title><h1>Not found</h1>");
      }
      const h: Record<string, string> = { "cache-control": "no-store" };
      if (r.type) h["content-type"] = r.type;
      if (r.location) h.location = r.location;
      res.writeHead(r.status ?? 200, h);
      res.end(r.body ?? "");
    })().catch(() => {
      res.writeHead(500);
      res.end("error");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  const url = `http://localhost:${port}/`;
  return {
    url,
    open(site: Site) {
      const id = randomBytes(5).toString("hex");
      const s: St = {};
      site.seed?.(s);
      insts.set(id, { site, s, pings: [] });
      return { url: `${url}r/${id}/`, s };
    },
    pings(at: string) {
      const id = /\/r\/([0-9a-f]+)\//.exec(at)?.[1];
      return (id && insts.get(id)?.pings) || [];
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
