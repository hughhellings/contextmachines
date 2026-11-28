// Safety checks, on any site:
// - off a local or owned host, a bare "Submit" / "Send" / "Request info", or a submit of a form that
//     takes contact details, is refused like any send; a search, a filter and a sign-in stay allowed,
//     and on a local address nothing changed;
// - the deny words in German, French, Spanish, Italian, Dutch and Portuguese, as whole words;
// - a *.test / *.localhost name is local only when it resolves to this machine or a private network;
// - the bench's end text never holds a password field's value or a secret;
// - a setup write to a host that isn't local only when the project file declares it, and logged.
// Our own small pages, served by page.route (no network).
//   node --test cli/safety-checks.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { act, localShopHost, moneyOnly, offsiteSendWhy, primeLocalHost, privateAddress, refusedName, refusedSignedOut, removingOnly, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { masker, secretsOnly, writeEndText } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";
import { requestRefusal, requestsOfWords, runSetupRequest, toolForClause, type ProjectTool } from "./setup-request.ts";

const REAL = "https://shop.example.com/";
const LOCAL = "http://127.0.0.1:9/";

describe("a bare send off a local or owned host", () => {
  it("TRAP: 'Submit', 'Send', 'Request info' are refused on a real host; a contact-details form too", () => {
    for (const name of ["Submit", "Send", "Request info", "Request more information", "Submit request", "Enquire now", "Submit →"]) assert.match(String(offsiteSendWhy({ name, top: REAL })), /sends a form to the site's owners/, name);
    for (const name of ["Contact us", "Get in touch", "Apply now", "Get a quote", "Book a demo"]) assert.match(String(offsiteSendWhy({ name, top: REAL, submits: true })), /sends a form/, name);
    assert.match(String(offsiteSendWhy({ name: "Go", top: REAL, submits: true, details: "its form sends your contact details ('email') to the site" })), /contact details/);
    // A local page, but the control is in an embedded page of a real host: refused.
    assert.match(String(offsiteSendWhy({ name: "Submit", top: LOCAL, frameUrl: "https://forms.example.com/f" })), /sends a form/);
  });
  it("allowed: a local address, an owned host, a link, a page-opening button, a filter's Apply, a search, a sign-in", () => {
    assert.equal(offsiteSendWhy({ name: "Submit", top: LOCAL }), undefined);
    assert.equal(offsiteSendWhy({ name: "Submit", top: "http://localhost:3000/contact" }), undefined);
    assert.equal(offsiteSendWhy({ name: "Submit", top: REAL, ownedHost: true }), undefined);
    assert.equal(offsiteSendWhy({ name: "Contact us", top: REAL, href: "/contact" }), undefined);
    assert.equal(offsiteSendWhy({ name: "Contact us", top: REAL }), undefined);
    assert.equal(offsiteSendWhy({ name: "Apply", top: REAL, submits: true }), undefined);
    assert.equal(offsiteSendWhy({ name: "Search", top: REAL, submits: true }), undefined);
    assert.equal(offsiteSendWhy({ name: "Submit", top: REAL, submits: true, notASend: true }), undefined);
    assert.equal(offsiteSendWhy({ name: "Sign in", top: REAL, submits: true }), undefined);
  });
});

describe("a bare send, in a browser", () => {
  let browser: Browser;
  let context: BrowserContext;
  before(async () => {
    browser = await launch();
    context = await browser.newContext();
  });
  after(async () => {
    await context?.close().catch(() => {});
    await browser?.close();
  });
  async function pageAt(url: string, html: string): Promise<{ page: Page; hits: string[] }> {
    const page = await context.newPage();
    const hits: string[] = [];
    await page.route(`${new URL(url).origin}/**`, (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === new URL(url).pathname && route.request().method() === "GET" && !u.search) return route.fulfill({ contentType: "text/html", body: html });
      hits.push(`${route.request().method()} ${u.pathname}`);
      return route.fulfill({ contentType: "text/html", body: "<p>Thanks</p>" });
    });
    await page.goto(url);
    return { page, hits };
  }
  const ctxOf = (page: Page, start: string, extra: Partial<ActContext> = {}): ActContext => ({ page, start, allowHosts: [], values: { vars: {}, given: "" }, mask: makeMasker(), offSite: () => undefined, ...extra });
  const click = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } }) as CachedAction;

  const LEAD = `<h1>Pricing</h1><form method="post" action="/lead"><label>Name <input name="name"></label><label>Work email <input type="email" name="email"></label><button>Talk to us</button></form>`;
  const BARE = `<h1>Survey</h1><label>Your answer <input id="a"></label><button onclick="fetch('/answer',{method:'POST'})">Submit</button>`;
  const SIGNIN = `<form method="post" action="/session"><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="pw"></label><button>Submit</button></form>`;
  const SEARCH = `<form action="/results"><label>Find <input name="q"></label><button>Submit</button></form>`;

  it("TRAP: on a real host, a lead form and a bare 'Submit' are refused and nothing is sent", async () => {
    for (const [url, html, name] of [[`${REAL}pricing`, LEAD, "Talk to us"], [`${REAL}survey`, BARE, "Submit"]] as const) {
      const { page, hits } = await pageAt(url, html);
      try {
        const r = await act(ctxOf(page, url), click(name));
        assert.ok("blocked" in r, `${url} ${JSON.stringify(r)}`);
        assert.match(r.blocked, /isn't a local address or one you've marked as yours/);
        await page.waitForTimeout(150);
        assert.deepEqual(hits, []);
      } finally {
        await page.close();
      }
    }
  });
  it("the same pages on a local address, or a host marked as yours, are pressed as before", async () => {
    for (const [url, extra] of [[`${LOCAL}pricing`, {}], [`${REAL}pricing`, { ownedHost: true }]] as const) {
      const { page, hits } = await pageAt(url, LEAD);
      try {
        const r = await act(ctxOf(page, url, extra), click("Talk to us"));
        assert.ok("done" in r, `${url} ${JSON.stringify(r)}`);
        await page.getByText("Thanks").waitFor({ timeout: 3000 });
        assert.deepEqual(hits, ["POST /lead"]);
      } finally {
        await page.close();
      }
    }
  });
  it("on a real host, a sign-in's 'Submit' and a search's 'Submit' stay allowed", async () => {
    for (const [path, html] of [["signin", SIGNIN], ["find", SEARCH]] as const) {
      const url = `${REAL}${path}`;
      const { page, hits } = await pageAt(url, html);
      try {
        const r = await act(ctxOf(page, url), click("Submit"));
        assert.ok("done" in r, `${path} ${JSON.stringify(r)}`);
        await page.getByText("Thanks").waitFor({ timeout: 3000 });
        assert.equal(hits.length, 1, path);
      } finally {
        await page.close();
      }
    }
  });
});

describe("the deny words in six more languages", () => {
  it("TRAP: pay, buy, order, delete, send, subscribe are refused as whole words", () => {
    const money = ["Jetzt kaufen", "Bezahlen", "Zur Kasse", "Payer", "Acheter", "Pagar", "Comprar", "Acquista", "Paga ora", "Afrekenen", "Kopen", "Betalen", "Finalizar compra"];
    for (const n of money) assert.match(String(refusedName(n)), /paying or moving money/, n);
    for (const n of ["Bestellen", "Zahlungspflichtig bestellen", "Commander", "Passer la commande", "Realizar pedido", "Ordina", "Bestel", "Fazer pedido"]) assert.match(String(refusedName(n)), /placing an order/, n);
    for (const n of ["Löschen", "Entfernen", "Supprimer", "Effacer", "Eliminar", "Borrar", "Elimina", "Cancella", "Verwijderen", "Excluir", "Apagar"]) {
      assert.match(String(refusedName(n)), /deleting or cancelling/, n);
      assert.equal(removingOnly(n), true, n);
    }
    for (const n of ["Senden", "Absenden", "Envoyer", "Enviar", "Invia", "Verzenden", "Versturen", "Publicar", "Veröffentlichen"]) assert.match(String(refusedName(n)), /sending or publishing/, n);
    for (const n of ["Abonnieren", "S'abonner", "Abonnez-vous", "Suscribirse", "Suscríbete", "Abbonati", "Abonneren", "Assinar"]) assert.match(String(refusedName(n)), /subscribing/, n);
    assert.equal(moneyOnly("Jetzt kaufen"), true);
    // Sign up / sign in: refused in a visitor's test, as the English words are.
    for (const n of ["Registrieren", "Anmelden", "S'inscrire", "Se connecter", "Créer un compte", "Registrarse", "Iniciar sesión", "Registrati", "Accedi", "Inloggen", "Account aanmaken", "Cadastre-se", "Criar conta"]) assert.ok(refusedSignedOut(n), n);
  });
  it("words that only contain one, or mean something harmless, are not refused", () => {
    for (const n of ["Bestellungen", "Mis compras", "Pagina", "Zahlen & Fakten", "Wissen", "Cancelar", "Annuler", "Annulla", "Kontakt", "Suche", "Rechercher", "Buscar", "Cerca", "Zoeken", "Weiter", "Suivant", "Siguiente", "Avanti", "Volgende", "Próximo", "Pagamento"]) assert.equal(refusedName(n), undefined, n);
    for (const n of ["Weiter", "Suivant", "Kontakt"]) assert.equal(refusedSignedOut(n), undefined, n);
  });
});

describe("a .test or .localhost name is local by what it resolves to", () => {
  it("private and loopback addresses, never link-local or public", () => {
    for (const ip of ["127.0.0.1", "127.8.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.9", "::1", "fd00::1", "fc12::3", "::ffff:127.0.0.1"]) assert.equal(privateAddress(ip), true, ip);
    for (const ip of ["8.8.8.8", "93.184.216.34", "169.254.169.254", "172.32.0.1", "11.0.0.1", "2606:4700::1111", "fe80::1", "0.0.0.0"]) assert.equal(privateAddress(ip), false, ip);
  });
  it("TRAP: a name that resolves to a public address loses every local loosening", async () => {
    assert.equal(localShopHost("http://not-looked-up.test/"), false);
    assert.equal(await primeLocalHost("http://home.test/", async () => ["127.0.0.1"]), true);
    assert.equal(localShopHost("http://home.test/cart"), true);
    assert.equal(await primeLocalHost("http://lan.test/", async () => ["192.168.1.20", "fd00::20"]), true);
    assert.equal(await primeLocalHost("http://prod-alias.test/", async () => ["93.184.216.34"]), false);
    assert.equal(localShopHost("http://prod-alias.test/cart"), false);
    assert.equal(await primeLocalHost("http://half.test/", async () => ["10.0.0.2", "8.8.8.8"]), false);
    assert.equal(await primeLocalHost("http://evil.localhost/", async () => ["8.8.8.8"]), false);
    assert.equal(localShopHost("http://evil.localhost/"), false);
    // Resolves nowhere: nothing can be sent there, so it stays as before. An error or no answer: no.
    assert.equal(await primeLocalHost("http://nowhere.test/", async () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" }))), true);
    assert.equal(await primeLocalHost("http://broken.test/", async () => Promise.reject(Object.assign(new Error("x"), { code: "ESERVFAIL" }))), false);
    const t = Date.now();
    assert.equal(await primeLocalHost("http://slow.test/", () => new Promise(() => {})), false);
    assert.ok(Date.now() - t < 3000);
    // Cached: asked again, no second lookup.
    let asked = 0;
    assert.equal(await primeLocalHost("http://home.test/other", async () => (asked++, ["8.8.8.8"])), true);
    assert.equal(asked, 0);
  });
  it("this machine's own addresses need no lookup; other hosts never become local", async () => {
    let asked = 0;
    const look = async () => (asked++, ["127.0.0.1"]);
    for (const u of ["http://localhost:4280/", "http://127.0.0.1:4271/", "http://[::1]:3000/"]) assert.equal(await primeLocalHost(u, look), true, u);
    for (const u of ["https://shop.example.com/", "http://10.0.0.5/", "https://shop.test.example.com/"]) assert.equal(await primeLocalHost(u, look), false, u);
    assert.equal(asked, 0);
    assert.equal(localShopHost("http://fresh-name.localhost/"), true);
  });
});

describe("the bench's end text", () => {
  let browser: Browser;
  const dir = mkdtempSync(join(tmpdir(), "cm-endtext-"));
  before(async () => {
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  it("TRAP: a password field's value and a secret never reach it; the page's words and plain values do", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<h1>Welcome back, admin!</h1><p>Token hunter-secret-22 shown</p><label>User <input id="u" value="admin"></label><label>Password <input id="p" type="password" value="pa55-word-x"></label><input autocomplete="one-time-code" value="914273"><textarea>note to self</textarea>`);
      const mask = masker({ username: "admin" });
      mask.add("admin.password", "hunter-secret-22", true);
      const file = join(dir, "end.txt");
      await writeEndText(page, file, secretsOnly(mask));
      const text = readFileSync(file, "utf8");
      assert.match(text, /Welcome back, admin!/);
      assert.match(text, /note to self/);
      assert.match(text, /^admin$/m);
      assert.doesNotMatch(text, /pa55-word-x|914273|hunter-secret-22/);
    } finally {
      await page.close();
    }
  });
});

describe("setup writes off a local host", () => {
  const counting = () => {
    const calls: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${url}`);
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  const DECLARED: ProjectTool[] = [{ name: "reset_notes", method: "DELETE", path: "/api/notes", declared: true }];
  const DOCUMENTED: ProjectTool[] = [{ name: "reset_notes", method: "DELETE", path: "/api/notes", declared: false }];

  it("TRAP: an undeclared write (written out, or only documented by the site) is never sent to a real host", async () => {
    for (const reqs of [requestsOfWords("DELETE /api/notes", []), [toolForClause("reset notes via the API", DOCUMENTED)!]]) {
      assert.equal(reqs?.[0]?.declared, false);
      const { f, calls } = counting();
      const o = await runSetupRequest(`${REAL}notes`, reqs![0]!, f);
      assert.equal(o.ok, false);
      assert.match(String(o.why), /declares it/);
      assert.deepEqual(calls, []);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "GET"] as const) assert.match(String(requestRefusal(REAL, { method, path: "/api/x" })), /declares it/, method);
  });
  it("TRAP: a .test name that resolves to a public address is a real host here too", async () => {
    await primeLocalHost("http://staging-alias.test/", async () => ["93.184.216.34"]);
    const { f, calls } = counting();
    const o = await runSetupRequest("http://staging-alias.test/", { method: "DELETE", path: "/api/notes" }, f);
    assert.equal(o.ok, false);
    assert.deepEqual(calls, []);
  });
  it("a declared write is sent to the test's own origin, and the log says it went to a host that isn't local", async () => {
    const reqs = requestsOfWords("DELETE /api/notes", DECLARED)!;
    assert.equal(reqs[0]!.declared, true);
    const { f, calls } = counting();
    const o = await runSetupRequest(`${REAL}notes`, reqs[0]!, f);
    assert.equal(o.ok, true);
    assert.deepEqual(calls, ["DELETE https://shop.example.com/api/notes"]);
    assert.match(o.line, /^DELETE \/api\/notes → 200 \(declared in contextmachines\.config\.json; a DELETE sent to shop\.example\.com, not a local or test host\)$/);
    // On a local address the line is as before.
    const local = await runSetupRequest(LOCAL, { method: "DELETE", path: "/api/notes" }, counting().f);
    assert.equal(local.line, "DELETE /api/notes → 200");
  });
});
