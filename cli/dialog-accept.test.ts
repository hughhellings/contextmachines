// A native confirm() the step explicitly asks to accept ("accept the confirm dialog by pressing OK") is
// said yes to on any host, but only after every safety rule: a box that deletes, pays, sends, subscribes,
// signs up or loses work is still declined, and a confirm nobody asked to accept stays declined.
// A prompt is answered only with text the step itself gives.
//   node --test cli/dialog-accept.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { declinesDialog, refusedName, refusedPlace } from "../packages/scanner/src/tester/act.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { acceptsDialog, answerDialog, statedPromptText } from "../packages/scanner/src/tester/widgets.ts";

const denied = (w: string) => refusedName(w) ?? refusedPlace(w);
const answer = (type: string, message: string, step: string, goal = step) => answerDialog(type, message, { step, goal, denied });

describe("acceptsDialog: the words explicitly ask for a native box to be accepted", () => {
  it("yes", () => {
    for (const w of [
      'Click the "Click for JS Confirm" button and accept the confirm dialog by pressing OK.',
      "Open the settings and accept the browser confirm box",
      "Press OK on the confirm",
      "When the confirm box appears, choose OK",
      "Click the button for a JS Confirm, accept it, and check the result",
      "OK the JavaScript alert",
      "Answer the prompt with \"Hello-42\" and accept the prompt",
    ]) assert.equal(acceptsDialog(w), true, w);
  });
  it("no: a negated ask, a cookie or terms pop-up, a check of the box's words, or no ask at all", () => {
    for (const w of [
      "Don't accept the confirm dialog",
      "Accept the cookie pop-up and search for shoes",
      "Accept the terms and continue",
      "Confirm the alert says Hello",
      "Click the button for a JS Confirm and check the result",
      "Accept the invitation",
      "Confirm your email address",
      // checks of the box, not asks to answer it
      "Confirm the dialog closes",
      "Confirm the alert disappears after clicking",
      "Confirm the confirmation dialog closes after save",
      "Confirm the dialog goes away",
      "Confirm the dialog vanishes",
      "Confirm the dialog is dismissed",
      "Confirm the dialog doesn't appear twice",
      "Confirm the alert no longer shows",
      "Click the JS Confirm button but never press OK on the confirm",
    ]) assert.equal(acceptsDialog(w), false, w);
  });
});

describe("answerDialog: an explicit ask to accept comes after every safety rule", () => {
  const step = "Click the button and accept the confirm dialog by pressing OK";
  it("yes: a plain confirm the step asks to accept", () => {
    assert.equal(answer("confirm", "I am a JS Confirm", step).accept, true);
  });
  it("trap: the goal's ask never counts, only the step's own words", () => {
    assert.equal(answer("confirm", "I am a JS Confirm", "Click the button", "Click the button, then accept the confirm box").accept, false);
    assert.equal(answer("confirm", "Are you sure?", "Open the page", "Accept the confirm dialog").accept, false);
  });
  it("trap: a box that deletes, pays, sends, subscribes, signs up or loses work is still declined", () => {
    for (const m of [
      "Delete your account?",
      "Delete this item permanently?",
      "Pay $20.00 now?",
      "Buy this item now?",
      "Send this message to all 400 contacts?",
      "Subscribe to our newsletter?",
      "Sign up for a free trial?",
      "Leave this page? Unsaved changes will be lost.",
      "Discard your draft?",
      "Save and notify all team members?",
      // bookings and orders
      "Confirm booking?",
      "Confirm your reservation for 2 guests?",
      "Reserve this table?",
      "Place this order?",
      "Confirm order?",
      "Proceed to checkout?",
      // access, moderation, social
      "Grant admin access to Bob?",
      "Make Alice an admin?",
      "Change Bob's role to Owner?",
      "Give this app permission to read your files?",
      "Approve this request?",
      "Ban user?",
      "Kick member?",
      "Block this user?",
      "Unfollow this user?",
      "Follow this account?",
      "Remove this member from the team?",
      "Transfer ownership to Carol?",
      "Publish this post?",
    ]) assert.equal(answer("confirm", m, step).accept, false, m);
  });
  it("trap: a confirm nobody asked to accept stays declined on a real host", () => {
    assert.equal(answer("confirm", "I am a JS Confirm", "Click the button for a JS Confirm").accept, false);
    assert.equal(answer("confirm", "I am a JS Confirm", "Don't accept the confirm dialog").accept, false);
    assert.equal(answer("confirm", "", step).accept, false, "a box that says nothing");
  });
  it("trap: a check of the box never accepts it", () => {
    for (const st of ["Click the button and confirm the dialog closes", "Click the button and confirm the dialog doesn't appear twice", "Confirm the alert disappears after clicking"])
      assert.equal(answer("confirm", "I am a JS Confirm", st).accept, false, st);
  });
  it("a conditional ask accepts only a box that says it", () => {
    assert.equal(answer("confirm", "Hello there, continue?", "Click the button and accept the dialog only if it says hello").accept, true);
    assert.equal(answer("confirm", "I am a JS Confirm", "Click the button and accept the dialog only if it says hello").accept, false);
    assert.equal(answer("confirm", "Ready to go", 'Accept the confirm when the message reads "Ready"').accept, true);
    assert.equal(answer("confirm", "Not yet", 'Accept the confirm when the message reads "Ready"').accept, false);
  });
  it("a cancel ask still wins (run.ts checks declinesDialog first)", () => {
    assert.equal(declinesDialog("confirm", "Click the button and cancel the confirm box"), true);
    assert.equal(acceptsDialog("Click the button and cancel the confirm box"), false);
  });
  it("a prompt: only filled with the step's own text, and only when the step asks", () => {
    const filled = answer("prompt", "I am a JS prompt", 'Click the JS Prompt button, type "Hello-42" and accept the prompt');
    assert.equal(filled.accept, true);
    assert.equal(filled.text, "Hello-42");
    assert.equal(answer("prompt", "I am a JS prompt", "Click the JS Prompt button and accept the prompt").accept, false, "no text given");
    assert.equal(answer("prompt", "I am a JS prompt", 'Click the JS Prompt button and type "Hello-42"').accept, false, "no ask to accept");
    assert.equal(answer("prompt", "I am a JS prompt", "Click the JS Prompt button and accept the prompt", 'Type "Hello-42" and accept the prompt').accept, false, "the goal's text is not the step's");
    assert.equal(answer("prompt", "I am a JS prompt", "Click the JS Prompt button, type hello and accept the prompt").text, "hello", "type X");
    assert.equal(answer("prompt", "I am a JS prompt", "Use code ABC-123 and accept the prompt").accept, false, "trap: a code-like token is no stated value");
    assert.equal(answer("prompt", "I am a JS prompt", 'Type "a" then type "b" and accept the prompt').accept, false, "two values: none");
    assert.equal(answer("prompt", "Enter your card number to pay $20", 'Type "4242" and accept the prompt').accept, false, "money");
  });
  it("an alert and 'leave this page?' stay as before", () => {
    assert.equal(answer("beforeunload", "", "accept the dialog").accept, false);
  });
});

const PAGE = `<!doctype html><title>Boxes</title><h1>Boxes</h1>
<button id="c" onclick="document.getElementById('r').textContent = confirm('I am a JS Confirm') ? 'You clicked: Ok' : 'You clicked: Cancel'">Click for JS Confirm</button>
<button id="d" onclick="document.getElementById('r').textContent = confirm('Delete your account?') ? 'Deleted' : 'Kept'">Delete</button>
<button id="p" onclick="document.getElementById('r').textContent = 'You entered: ' + prompt('I am a JS prompt')">Click for JS Prompt</button>
<p id="r"></p>`;

describe("statedPromptText: only a value the step states outright", () => {
  it("quoted after a typing verb, or a plain word after type", () => {
    assert.equal(statedPromptText('Enter "Hello-42" in the prompt'), "Hello-42");
    assert.equal(statedPromptText("Answer it with 'yes please'"), "yes please");
    assert.equal(statedPromptText("Type hello and accept"), "hello");
  });
  it("trap: no fallback to code-like tokens or a quoted button label", () => {
    assert.equal(statedPromptText("Use code ABC-123 and accept the prompt"), undefined);
    assert.equal(statedPromptText('Click the "Click for JS Prompt" button and accept the prompt'), undefined);
    assert.equal(statedPromptText("Type the name and accept"), undefined);
    assert.equal(statedPromptText("Type in the box and accept"), undefined);
  });
});

describe("on a page: the box is answered as the step asks", () => {
  let server: Server;
  let browser: Browser;
  let base = "";
  before(async () => {
    server = createServer((_q, r) => r.writeHead(200, { "content-type": "text/html" }).end(PAGE));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    await new Promise<void>((done) => server.close(() => done()));
  });
  const press = async (id: string, step: string) => {
    const page = await browser.newPage();
    try {
      page.on("dialog", (d) => {
        const a = answer(d.type(), d.message(), step);
        void (a.accept ? d.accept(a.text) : d.dismiss()).catch(() => {});
      });
      await page.goto(base);
      await page.click(`#${id}`);
      return (await page.textContent("#r"))?.trim();
    } finally {
      await page.close();
    }
  };
  it("accepts the confirm the step asks to accept", async () => {
    assert.equal(await press("c", "Click for JS Confirm and accept the confirm dialog by pressing OK"), "You clicked: Ok");
  });
  it("dismisses it when the step doesn't ask", async () => {
    assert.equal(await press("c", "Click for JS Confirm"), "You clicked: Cancel");
  });
  it("trap: still declines a delete box the step asks to accept", async () => {
    assert.equal(await press("d", "Press Delete and accept the confirm"), "Kept");
  });
  it("fills a prompt with the step's own text", async () => {
    assert.equal(await press("p", 'Click for JS Prompt, type "Hello-42" and accept the prompt'), "You entered: Hello-42");
  });
});
