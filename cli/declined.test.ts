// Unit tests for declining walls and refused routes (declined.ts, consent.ts words, botwall.ts ownSiteCheck),
// the end page's evidence rules (run.ts unsureLookOnClaim's pressed sibling, check.ts languageSwitched) and the
// bench's same-host spacing (cases.ts nextCase). Pure: no browser, no network.
//   node --test cli/declined.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptsConsent, reopensConsent } from "../packages/scanner/src/tester/act.ts";
import { ownSiteCheck } from "../packages/scanner/src/tester/botwall.ts";
import { languageSwitched } from "../packages/scanner/src/tester/check.ts";
import { keepsChoices, layerAllOff, managesConsent, rejectsConsent } from "../packages/scanner/src/tester/consent.ts";
import { consentBlockedReason, consentStoodInWay, expiredPage, goalAboutRefusal, pressRouteKey, refusedRouteProblem, retryAfterMs, RETRY_AFTER_CAP_MS, samePressRefused, standingRefusal } from "../packages/scanner/src/tester/declined.ts";
import { lookStep, unsureLookOnClaim } from "../packages/scanner/src/tester/run.ts";
import { caseHost, nextCase, runCases, type Case } from "./cases.ts";

describe("consent words", () => {
  it("'Do not consent', 'Don't consent', 'I do not agree' say no", () => {
    for (const n of ["Do not consent", "Don't consent", "Don’t consent", "I do not consent", "Do not agree", "I don't agree"]) assert.ok(rejectsConsent(n), n);
  });
  it("never a yes: 'Consent', 'Agree', 'Accept all', 'Do not consent and subscribe'", () => {
    for (const n of ["Consent", "Agree", "I agree", "Accept all", "Do not consent and subscribe", "Consent and continue"]) assert.equal(rejectsConsent(n), false, n);
  });
  it("a bare 'Consent' no longer reads as reopening the choices: it says yes, and is refused for that", () => {
    assert.equal(reopensConsent("Consent"), undefined);
    assert.ok(reopensConsent("Consent settings"));
    assert.ok(reopensConsent("Cookie settings"));
    assert.match(acceptsConsent("Consent") ?? "", /says yes to the site's use of your data/);
    for (const n of ["Accept all", "Accept all cookies", "Allow all", "I consent", "Agree and close"]) assert.ok(acceptsConsent(n), n);
  });
  it("a short 'Agree' or 'OK' is a yes only inside a layer that reads like a consent wall", () => {
    assert.equal(acceptsConsent("Agree"), undefined);
    assert.equal(acceptsConsent("OK", "Your order is ready"), undefined);
    assert.ok(acceptsConsent("Agree", "We and our partners use cookies to store information on your device"));
  });
  it("the actor's own 'Confirm choices' in a consent layer is refused (the tester keeps a layer only with every choice off)", () => {
    assert.match(acceptsConsent("Confirm choices", "consent") ?? "", /keeps the consent wall's choices as they stand/);
    assert.equal(acceptsConsent("Confirm choices", "Your order: 2 items"), undefined);
    assert.equal(acceptsConsent("Save settings"), undefined);
  });
  it("a second layer is opened by its own words, and kept only by its own: never by an accept", () => {
    for (const n of ["Manage options", "Manage preferences", "Cookie settings", "Customise", "More options", "Privacy settings"]) assert.ok(managesConsent(n), n);
    for (const n of ["Accept all", "Manage options and accept", "Manage my subscription", "Delete settings"]) assert.equal(managesConsent(n), false, n);
    for (const n of ["Confirm choices", "Save preferences", "Save my preferences and exit", "Allow selection", "Confirm my choices"]) assert.ok(keepsChoices(n), n);
    for (const n of ["Accept all", "Allow all", "Save and accept all", "Confirm order"]) assert.equal(keepsChoices(n), false, n);
  });
  it("TRAP a bare 'Save', 'Confirm', 'Apply' or 'Save and exit' never keeps a layer: it doesn't name what it keeps", () => {
    for (const n of ["Save", "Confirm", "Apply", "Save and exit", "Save & exit"]) assert.equal(keepsChoices(n), false, n);
  });
});

describe("layerAllOff (a second layer is kept only with every choice off)", () => {
  it("every choice off: kept", () => assert.deepEqual(layerAllOff([{ on: false, disabled: false, words: "Personalised ads Consent" }, { on: false, disabled: false, words: "Measure content Legitimate interest" }]), { ok: true }));
  it("a strictly necessary choice that can't be changed may stay on", () => assert.deepEqual(layerAllOff([{ on: true, disabled: true, words: "Strictly necessary cookies Always active" }, { on: false, disabled: false, words: "Analytics" }]), { ok: true }));
  it("TRAP a pre-ticked choice still on: never kept", () => assert.equal(layerAllOff([{ on: true, disabled: false, words: "Legitimate interest" }]).ok, false));
  it("TRAP a locked choice that isn't the needed ones: never kept", () => assert.equal(layerAllOff([{ on: true, disabled: true, words: "Personalised advertising" }]).ok, false));
  it("TRAP a choice that can't be read: never kept", () => assert.equal(layerAllOff([{ on: null, disabled: false, words: "Analytics" }]).ok, false));
  it("TRAP an objection switch (its on may mean no): never read as plain on or off", () => assert.equal(layerAllOff([{ on: false, disabled: false, words: "Object to legitimate interest" }]).ok, false));
  it("TRAP no choice read at all (drawn so none can be read, or on a tab not open): never kept", () => assert.equal(layerAllOff([]).ok, false));
  it("TRAP only the locked strictly necessary choice read: never kept", () => assert.equal(layerAllOff([{ on: true, disabled: true, words: "Strictly necessary cookies Always active" }]).ok, false));
  it("TRAP the layer names legitimate interest and no choice read is about it: never kept", () => {
    assert.equal(layerAllOff([{ on: false, disabled: false, words: "Personalised ads" }], "Purposes Personalised ads. Some partners use your data on the basis of legitimate interest.").ok, false);
    assert.deepEqual(layerAllOff([{ on: false, disabled: false, words: "Personalised ads" }, { on: false, disabled: false, words: "Measure content Legitimate interest" }], "Purposes. Legitimate interest."), { ok: true });
  });
});

describe("consentStoodInWay (a consent wall over the step's press to the end)", () => {
  const cover = `didn't click: it's covered by an open layer ("This site asks for consent to use your data" dialog): use what is open, or press Escape to close it`;
  it("the last press try was covered by a consent layer: that cover", () => {
    const subs = [
      { label: "Clicking on 'View Product' link", error: cover },
      { label: "Clicking on 'Consent' button", error: `"Consent" wasn't pressed: it says yes to the site's use of your data, and the tester only ever answers a consent wall "no"` },
      { label: "Clicking on 'Manage options' button" },
      { label: "Clicking on 'Back' button" },
      { label: "Pressing Tab" },
      { label: "Clicking on 'View Product' link", error: cover },
    ];
    assert.match(consentStoodInWay(subs) ?? "", /covered by an open layer .*consent/);
    assert.match(consentBlockedReason("the address contains \"/product\"", consentStoodInWay(subs)!), /stood in the way.*says nothing about the site/);
  });
  it("TRAP the step's first press went through, and a later, other press was covered: nothing (the check stays the site's FAIL)", () => {
    assert.equal(consentStoodInWay([{ label: "Clicking on 'Add to basket' button" }, { label: "Clicking on 'Close' button", error: cover }]), undefined);
  });
  it("the press went through in the end: nothing", () => {
    assert.equal(consentStoodInWay([{ label: "Clicking on 'View Product' link", error: cover }, { label: "Clicking on 'View Product' link" }]), undefined);
  });
  it("covered by something that isn't a consent layer: nothing", () => {
    assert.equal(consentStoodInWay([{ label: "Clicking on 'Buy' button", error: `didn't click: it's covered by an open layer ("Newsletter" dialog)` }]), undefined);
  });
  it("no press tried at all: nothing", () => assert.equal(consentStoodInWay([{ label: "Pressing Escape" }]), undefined));
});

describe("refused routes", () => {
  it("Retry-After: seconds or a date, held to the cap", () => {
    assert.equal(retryAfterMs("3"), 3000);
    assert.equal(retryAfterMs("600"), RETRY_AFTER_CAP_MS);
    assert.equal(retryAfterMs(new Date(1_000_000 + 2000).toUTCString(), 1_000_000), 2000);
    assert.equal(retryAfterMs(""), 0);
    assert.equal(retryAfterMs("soon"), 0);
  });
  it("a press is a route on the page it was pressed on; the same control elsewhere is another route", () => {
    const a = pressRouteKey({ type: "click" }, { role: "button", name: "Search" }, "https://x.example/list#top");
    assert.equal(a, pressRouteKey({ type: "click" }, { role: "button", name: " search " }, "https://x.example/list"));
    assert.notEqual(a, pressRouteKey({ type: "click" }, { role: "button", name: "Search" }, "https://x.example/search"));
    assert.ok(pressRouteKey({ type: "press", key: "Enter" }, undefined, "https://x.example/list"));
    assert.equal(pressRouteKey({ type: "scroll" }, undefined, "https://x.example/list"), undefined);
  });
  it("a refusal the page got past (the same address answered again, not refused): no longer stands", () => {
    const r = (url: string, status: number, at: number) => ({ url, status, at, waitMs: 0 });
    assert.equal(standingRefusal([r("https://x.example/list?f=open", 403, 10), r("https://x.example/list?f=open", 200, 12)], 5), undefined);
    assert.equal(standingRefusal([r("https://x.example/list?f=open", 403, 10), r("https://x.example/other", 200, 12)], 5)?.status, 403);
    assert.equal(standingRefusal([r("https://x.example/list?f=open", 429, 3)], 5), undefined);
    assert.equal(standingRefusal([r("https://x.example/a", 200, 6), r("https://x.example/b#top", 403, 7)], 5)?.url, "https://x.example/b#top");
  });
  it("a 419 page that says it expired is no refusal", () => {
    assert.ok(expiredPage("419 | Page Expired"));
    assert.equal(expiredPage("Too many requests. Please slow down."), false);
  });
  it("a goal about a refusal itself: a refused page is what it means to see", () => {
    for (const g of ["Open /admin without signing in and check it says Access denied", "Click the 403 link and check the page says it returned a 403", "Check the page says Forbidden", "Check that /admin is refused to signed-out visitors"]) assert.ok(goalAboutRefusal(g), g);
    for (const g of ["Filter to Open issues and check 'Open' shows", "Check Spain joined the EU in 1986", "Check the ad blocker page loads"]) assert.equal(goalAboutRefusal(g), false, g);
  });
  it("the words say not to send it again, and to take another way once", () => {
    assert.match(refusedRouteProblem(403, "Clicking on 'Search' button"), /403 \(forbidden\).*Don't press it again.*another way, once/);
    assert.match(samePressRefused(429), /not sent again.*429 \(too many requests\)/);
  });
});

describe("ownSiteCheck (a site's own human check inside its header and footer)", () => {
  const region = (text: string, o: { fields?: number; challenge?: boolean } = {}) => ({ text, length: text.length, fields: o.fields ?? 0, challenge: o.challenge ?? false });
  it("a heading that asks to prove you are human, over a short region with no fields: a wall", () => {
    assert.equal(ownSiteCheck("Human Verification | Example Library", { h1: "Human Verification", region: region("Human Verification Please verify you are human to continue. Verify you are human", { challenge: true }), returnTo: true }), true);
    assert.equal(ownSiteCheck("Example Library", { h1: "Are you a robot?", region: region("Are you a robot? Press the button."), returnTo: false }), true);
  });
  it("the challenge's words and its control in a short region: a wall, whatever the heading", () => {
    assert.equal(ownSiteCheck("Books", { h1: "One moment", region: region("One moment. Please verify you are human to continue.", { challenge: true }), returnTo: false }), true);
  });
  it("TRAP an article that mentions verifying you are human, with its full content: not a wall", () => {
    const long = `How sites check for bots. ${"Many sites ask you to verify you are human before a search. ".repeat(40)}`;
    assert.equal(ownSiteCheck("How sites check for bots", { h1: "How sites check for bots", region: region(long, { challenge: true }), returnTo: false }), false);
  });
  it("TRAP the words alone, with no challenge control and no return address: not a wall", () => {
    assert.equal(ownSiteCheck("Help", { h1: "Help", region: region("We may ask you to verify you are human."), returnTo: false }), false);
  });
  it("TRAP a sign-in page with a Verify button and fields: not a wall", () => {
    assert.equal(ownSiteCheck("Sign in", { h1: "Sign in", region: region("Sign in Email Password Please verify you are human Verify", { fields: 2, challenge: true }), returnTo: true }), false);
    assert.equal(ownSiteCheck("Human Verification", { h1: "Human Verification", region: region("Human Verification Enter the code", { fields: 1 }), returnTo: true }), false);
  });
  it("TRAP a help page titled 'Security check', short and with no fields, but no challenge control or return address: not a wall", () => {
    assert.equal(ownSiteCheck("Security check | Bank", { h1: "Security check", region: region("Security check Learn how we keep your account safe. Read our tips."), returnTo: false }), false);
    assert.equal(ownSiteCheck("Bot check", { h1: "Bot check", region: region("Bot check Our bot policy."), returnTo: false }), false);
  });
  it("'Security check' beside the check's own control, or a return address: a wall", () => {
    assert.equal(ownSiteCheck("Security check | Example Library", { h1: "Security check", region: region("Security check One moment.", { challenge: true }), returnTo: false }), true);
    assert.equal(ownSiteCheck("Security check", { h1: "", region: region("One moment."), returnTo: true }), true);
  });
  it("no region that can be told: not a wall", () => assert.equal(ownSiteCheck("Human Verification", { h1: "", region: null, returnTo: true }), false));
});

describe("unsureLookOnClaim's pressed sibling (8a)", () => {
  const GOAL = "Check the releases table shows Node.js v20 (Iron) is still an LTS release";
  const first = { verdict: "passed" as const, title: "Find the v20 Iron row", intent: "Find the v20 row.", actions: [{ label: "Scrolling to 'Iron'", at: 1 }], reason: undefined };
  const last = (reason: string, actions = [{ label: "Clicking on 'Details' button", at: 2 }] as { label: string; at: number; error?: string }[]) => ({ verdict: "not_sure" as const, title: "Open v20 release details", intent: "Press the Details button in the v20 (Iron) row and read whether it is LTS.", actions, reason });
  it("its press worked and the actor says the page states otherwise: the judge may look, and must quote the page", () => {
    const got = unsureLookOnClaim(GOAL, [first, last(`the tester couldn't go on: The v20 Details dialog is open, but it does not show "LTS": the table lists v20 as EOL; the step wasn't finished`)]);
    assert.equal(got?.k, 1);
    assert.equal(got?.quoteNeeded, true);
    assert.ok(got?.claim);
  });
  it("a press that didn't work: never", () => {
    assert.equal(unsureLookOnClaim(GOAL, [first, last(`the tester couldn't go on: it does not show "LTS"`, [{ label: "Clicking on 'Details' button", at: 2, error: "didn't click" }])]), undefined);
  });
  it("the actor couldn't get at the page: never", () => {
    assert.equal(unsureLookOnClaim(GOAL, [first, last(`the tester couldn't go on: I can't find the v20 row, it does not show anything`)]), undefined);
  });
  it("however the actor words what it saw, the same rule: the judge may look, and must quote the page", () => {
    for (const said of [`The v20 Details dialog is open, but it does not show "LTS"`, `I couldn't confirm LTS from the details`, `The row reads Maintenance LTS`, `the dialog is open`]) {
      const got = unsureLookOnClaim(GOAL, [first, last(`the tester couldn't go on: ${said}; the step wasn't finished`)]);
      assert.equal(got?.quoteNeeded, true, said);
    }
  });
  it("an earlier step that didn't pass: never", () => {
    assert.equal(unsureLookOnClaim(GOAL, [{ ...first, verdict: "not_sure" }, last(`the tester couldn't go on: it does not show "LTS"`)]), undefined);
  });
});

describe("lookStep (8b's second opinion is only for a step that looks)", () => {
  it("a look step; a look folded onto a doing that was done", () => {
    assert.ok(lookStep({ title: "Confirm Polski is selected", intent: "Look at the language dropdown and confirm it shows Polski." }, false));
    assert.ok(lookStep({ title: "Choose Polski, then Confirm Polski is selected", intent: "Choose Polski. Then: Confirm the dropdown shows Polski." }, true));
  });
  it("TRAP a step that asks to pick, or a folded one whose doing wasn't done: never", () => {
    assert.equal(lookStep({ title: "Choose Polska", intent: "In the Country dropdown, choose Polska." }, true), false);
    assert.equal(lookStep({ title: "Choose Polski, then Confirm Polski is selected", intent: "Choose Polski. Then: Confirm the dropdown shows Polski." }, false), false);
  });
});

describe("languageSwitched (8b)", () => {
  it("the html lang, the address's locale part, its subdomain or its lang parameter changed", () => {
    assert.equal(languageSwitched({ lang: "en", url: "https://docs.example/en/start/" }, { lang: "pl", url: "https://docs.example/pl/start/" }), "en → pl");
    assert.equal(languageSwitched({ lang: "", url: "https://docs.example/en/start/" }, { lang: "", url: "https://docs.example/pl/start/" }), "en → pl");
    assert.equal(languageSwitched({ lang: "", url: "https://en.wiki.example/a" }, { lang: "", url: "https://de.wiki.example/a" }), "en → de");
    assert.equal(languageSwitched({ lang: "", url: "https://x.example/a?hl=fr" }, { lang: "", url: "https://x.example/a?hl=de" }), "fr → de");
    assert.equal(languageSwitched({ lang: "", url: "https://x.example/pt-br/a" }, { lang: "", url: "https://x.example/es/a" }), "pt-br → es");
  });
  it("TRAP ordinary address changes are no switch: short path words, short subdomains, a parameter that only appears, country codes", () => {
    const same = [
      ["https://shop.test/faq", "https://shop.test/app/signup"],
      ["https://shop.test/new", "https://shop.test/api/x"],
      ["https://shop.test/app/form", "https://shop.test/web/form"],
      ["https://shop.test/us/cart", "https://shop.test/uk/cart"],
      ["https://go.shop.test/a", "https://my.shop.test/a"],
      ["https://shop.test/?q=x", "https://shop.test/?q=x&locale=en"],
    ];
    for (const [a, b] of same) {
      assert.equal(languageSwitched({ lang: "", url: a! }, { lang: "en", url: b! }), undefined, `${a} → ${b}`);
      assert.equal(languageSwitched({ lang: "en", url: a! }, { lang: "en", url: b! }), undefined, `${a} → ${b}, lang en`);
    }
  });
  it("both pages saying the same language decide it, whatever the address did", () => {
    assert.equal(languageSwitched({ lang: "en", url: "https://docs.example/en/a" }, { lang: "en", url: "https://docs.example/pl/a" }), undefined);
  });
  it("no switch: another page of the same language, a region of the same language, nothing to read", () => {
    assert.equal(languageSwitched({ lang: "en", url: "https://x.example/en/a" }, { lang: "en-GB", url: "https://x.example/en/b" }), undefined);
    assert.equal(languageSwitched({ lang: "en", url: "https://x.example/docs/a" }, { lang: "en", url: "https://x.example/api/b" }), undefined);
    assert.equal(languageSwitched({ lang: "", url: "not a url" }, { lang: "", url: "also not" }), undefined);
  });
});

describe("same-host spacing in the bench runner", () => {
  const c = (n: number, url: string): Case => ({ n, url, goal: `g${n}`, expect: "PASS" });
  const cases = [c(1, "https://www.a.example/x"), c(2, "https://a.example/y"), c(3, "https://b.example/"), c(4, "http://127.0.0.1:9/"), c(5, "http://localhost:9/")];
  it("hosts are read without www; a local address is never spaced", () => {
    assert.equal(caseHost("https://www.a.example/x"), "a.example");
    assert.equal(caseHost("http://127.0.0.1:9/"), "");
    assert.equal(caseHost("http://app.localhost:3000/"), "");
  });
  it("two cases on one host never run at once, and every case runs once", async () => {
    const list = [c(1, "https://a.example/1"), c(2, "https://a.example/2"), c(3, "https://b.example/"), c(4, "https://www.a.example/3")];
    const running = new Map<string, number>();
    let most = 0;
    const seen: number[] = [];
    const entries = await runCases(list, {
      parallel: 3,
      hostRestMs: 20,
      runOne: async (k) => {
        const h = caseHost(k.url);
        running.set(h, (running.get(h) ?? 0) + 1);
        most = Math.max(most, running.get(h)!);
        seen.push(k.n);
        await new Promise((r) => setTimeout(r, 15));
        running.set(h, running.get(h)! - 1);
        return { verdict: "pass" };
      },
    });
    assert.equal(most, 1);
    assert.deepEqual([...seen].sort(), [1, 2, 3, 4]);
    assert.equal(entries.length, 4);
  });
  it("the next case skips a host in use, and one still resting, in the file's order", () => {
    const busy = new Map([["a.example", 1]]);
    assert.equal(nextCase(cases, new Set([0]), busy, new Map(), 0, 5000), 2);
    assert.equal(nextCase(cases, new Set([0]), new Map(), new Map([["a.example", 1000]]), 3000, 5000), 2);
    assert.equal(nextCase(cases, new Set([0]), new Map(), new Map([["a.example", 1000]]), 7000, 5000), 1);
    assert.equal(nextCase(cases, new Set([0, 2]), busy, new Map(), 0, 5000), 3);
    assert.equal(nextCase([cases[0]!, cases[1]!], new Set([0]), busy, new Map(), 0, 5000), -1);
  });
  it("with two allowed on a host, a second starts there once the first start has rested", () => {
    const busy = new Map([["a.example", 1]]);
    assert.equal(nextCase([cases[0]!, cases[1]!], new Set([0]), busy, new Map([["a.example", 1000]]), 7000, 5000, 2), 1);
    assert.equal(nextCase([cases[0]!, cases[1]!], new Set([0]), busy, new Map([["a.example", 1000]]), 3000, 5000, 2), -1);
    assert.equal(nextCase([cases[0]!, cases[1]!], new Set([0]), new Map([["a.example", 2]]), new Map(), 9000, 5000, 2), -1);
  });
});
