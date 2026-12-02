// Personal data is painted over in a guide's photos and swapped for placeholders in its words. The
// trap page is full of made-up emails, phones, a name and avatars, in text, fields, a table, a shadow
// root, a frame and an open dialog. It is drawn twice with different made-up data of the same shape
// (in a fixed-width font, so nothing moves): the two masked photos must be the same to the pixel, so
// nothing personal reaches the image, with no OCR. Ordinary words, prices and dates stay unmasked.
//   node --test --test-concurrency=6 cli/app/engine/protect/personal-mask.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { findPersonal, isPhone, maskPersonal, personalScreenshot, scrubText } from "../../../../packages/scanner/src/tester/personal-mask.ts";

describe("scrubText (pure)", () => {
  const names = ["Jane Doe"];
  it("swaps emails, phones and the user's name for placeholders", () => {
    assert.equal(scrubText("Invite jane.doe@example.com as an admin", { names }), "Invite {email} as an admin");
    assert.equal(scrubText("Call +44 20 7946 0958 or (555) 123-4567", { names }), "Call {phone} or {phone}");
    assert.equal(scrubText("Ring 07700 900123, 555.123.4567 or 1-800-555-0199"), "Ring {phone}, {phone} or {phone}");
    assert.equal(scrubText("Click Jane Doe, then Hi, Jane", { names }), "Click {name}, then Hi, {name}");
    assert.equal(scrubText("JANE DOE's profile", { names }), "{name}'s profile");
    assert.equal(scrubText("Signed in as jdoe", { names: ["jdoe"] }), "Signed in as {name}");
  });
  it("an email holding the name is one email", () => {
    assert.equal(scrubText("jane.doe@example.com (Jane)", { names }), "{email} ({name})");
  });
  it("a retina file name is not an email", () => {
    assert.equal(scrubText("Upload logo@2x.png"), "Upload logo@2x.png");
    assert.equal(scrubText("Use icon@3x.JPEG or hero@2x.webp"), "Use icon@3x.JPEG or hero@2x.webp");
    assert.equal(scrubText("mail jane@example.com"), "mail {email}");
  });
  it("leaves ordinary words, prices, dates, times, versions and big numbers alone", () => {
    const plain = [
      "Add milk, eggs and bread to the list",
      "Pay $1,299.00 now, or €49,99 a month",
      "Total 1 000 000 and 123.456.789",
      "Due 2026-12-01 or 01.12.2026 at 10:30",
      "Version v1.2.3 on 192.168.1.1",
      "Order #1234567, qty 3, zip 94103-1234",
      "From 2019-2024, prices 12.99 - 14.99",
      "May the best team win; Janet and Doer are fine",
      "Pick 1 2 3 4 5 6 7 8",
      "Use {admin.email} and {admin.password}",
    ];
    for (const words of plain) assert.equal(scrubText(words, { names }), words, words);
  });
  it("placeholders stay as they are: scrubbing twice changes nothing", () => {
    const once = scrubText("Invite jane.doe@example.com, call +1 555 123 4567, Jane Doe", { names });
    assert.equal(scrubText(once, { names }), once);
  });
  it("the stronger mode also hides long numbers", () => {
    assert.equal(scrubText("Order #1234567", { more: true }), "Order #{number}");
    assert.equal(scrubText("Order #1234567"), "Order #1234567");
  });
  it("finds each piece once, in order", () => {
    const words = "a@b.co and +1 555 123 4567";
    assert.deepEqual(findPersonal(words).map((f) => [f.kind, words.slice(f.start, f.end)]), [["email", "a@b.co"], ["phone", "+1 555 123 4567"]]);
  });
  it("isPhone: phone shapes yes, other numbers no", () => {
    for (const p of ["+447946095812", "(555) 123-4567", "020 7946 0958", "07700 900123"]) assert.ok(isPhone(p), p);
    for (const n of ["1234567890", "2026-12-01", "1 000 000", "192.168.1.1", "2019-2024", "94103-1234"]) assert.ok(!isPhone(n), n);
  });
});

/** Made-up data of the same shape: each letter and digit moved along, case and punctuation kept. */
function shift(words: string, by: number): string {
  return words.replace(/[a-z]/g, (c) => String.fromCharCode(97 + ((c.charCodeAt(0) - 97 + by) % 26)))
    .replace(/[A-Z]/g, (c) => String.fromCharCode(65 + ((c.charCodeAt(0) - 65 + by) % 26)))
    .replace(/\d/g, (c) => String((Number(c) + by) % 10));
}

const A = {
  name: "Jane Doe",
  first: "Jane",
  email: "jane.doe@example.com",
  work: "j.doe@works.example.org",
  phones: ["+44 20 7946 0958", "(555) 123-4567", "07700 900123", "555.123.4567", "1-800-555-0199"],
  initials: "JD",
  color: "#d33",
};
type Data = typeof A;
const B: Data = { ...A, name: shift(A.name, 7), first: shift(A.first, 7), email: shift(A.email, 7), work: shift(A.work, 7), phones: A.phones.map((p) => shift(p, 7)), initials: shift(A.initials, 7), color: "#33d" };

const svg = (fill: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="${fill}"/></svg>`)}`;

/** Ordinary content: the same in both pages, never masked. */
const PLAIN = ["Pay $1,299.00 now", "Due 2026-12-01 at 10:30", "Total 1 000 000", "Order #1234567", "May the best team win", "Version v1.2.3"];

function trapPage(d: Data): string {
  const frame = `<body style='margin:0;font:16px monospace;background:#fff'><p>Billing: ${d.work}</p><p>Desk: ${d.phones[3]}</p></body>`;
  return `<!doctype html><html><head><style>
body { margin: 0; padding: 12px; font: 16px/1.4 monospace; background: #fff; color: #111 }
p { margin: 4px 0 } td { padding: 2px 8px; border: 1px solid #ccc }
.avatar, .user-avatar { width: 48px; height: 48px; display: inline-block; vertical-align: middle }
.user-avatar { background-image: url("${svg(d.color)}") }
.initials { background: #eee; text-align: center; line-height: 48px; border-radius: 50% }
input, select { font: 16px monospace; width: 300px }
dialog { position: fixed; inset: auto; top: 520px; left: 480px; margin: 0; padding: 8px; font: 16px monospace; border: 1px solid #999 }
iframe { width: 420px; height: 70px; border: 1px solid #ccc }
</style></head><body>
<header><img class=avatar src="${svg(d.color)}" alt="">
<span class=who>Signed in as ${d.name}</span> <span class="avatar initials">${d.initials}</span> <span class=user-avatar></span></header>
<p>Hi, ${d.first}! Your email is ${d.email}.</p>
<table><tr><td>${d.email}</td><td>${d.phones[0]}</td></tr><tr><td>${d.work}</td><td>${d.phones[1]}</td></tr></table>
<p>Mobile ${d.phones[2]}, freephone ${d.phones[4]}.</p>
<p><input id=mail value="${d.email}"> <select id=pick><option>${d.work}</option><option>someone else</option></select></p>
<p><img alt="${d.name}" src="${svg(d.color)}" width=40 height=40> <img id=product alt="Blue mug" src="${svg("#2a7")}" width=40 height=40></p>
${PLAIN.map((w) => `<p><span class=plain>${w}</span></p>`).join("\n")}
<div id=host></div>
<iframe srcdoc="${frame}"></iframe>
<dialog id=dlg>Support line ${d.phones[0]}</dialog>
<script>
document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<p>Owner: ${d.email}</p>";
document.getElementById("dlg").showModal();
</script>
</body></html>`;
}

let browser: Browser;
let context: BrowserContext;

before(async () => {
  browser = await launch();
  context = await browser.newContext({ viewport: { width: 900, height: 700 } });
  await context.route("**/*", (route) => route.abort());
});

after(async () => {
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
});

async function open(d: Data): Promise<Page> {
  const page = await context.newPage();
  await page.setContent(trapPage(d));
  await page.waitForFunction(() => document.querySelector("iframe")?.contentDocument?.body?.textContent?.includes("Billing"));
  return page;
}

/** Our mask boxes in the main page, as viewport boxes. */
const maskBoxes = (page: Page) => page.$$eval("[data-ctx-personal]", (els) => els.map((e) => e.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("masked photos of the trap page", () => {
  it("two pages with different personal data give the same masked photo, pixel for pixel", async () => {
    const pa = await open(A);
    const pb = await open(B);
    const unmaskedA = await pa.screenshot({ type: "png" });
    const unmaskedB = await pb.screenshot({ type: "png" });
    assert.ok(!unmaskedA.equals(unmaskedB), "without masking the photos differ (the check can fail)");
    const a = await personalScreenshot(pa, { names: [A.name] }, { type: "png" });
    const b = await personalScreenshot(pb, { names: [B.name] }, { type: "png" });
    assert.ok(a.ok && b.ok, "both photos taken");
    assert.ok(a.image.equals(b.image), "nothing personal reaches the photo");
    await pa.close();
    await pb.close();
  });

  it("our own boxes alone hide it all, above the open dialog too (no screenshot mask needed)", async () => {
    const pa = await open(A);
    const pb = await open(B);
    const ma = await maskPersonal(pa, { names: [A.name] });
    const mb = await maskPersonal(pb, { names: [B.name] });
    assert.ok(ma.ok && mb.ok);
    assert.equal(ma.count, mb.count);
    assert.ok((await pa.screenshot({ type: "png" })).equals(await pb.screenshot({ type: "png" })));
    await ma.undo();
    await mb.undo();
    await pa.close();
    await pb.close();
  });

  it("without the user's name the name leaks: the names option is what hides it", async () => {
    const pa = await open(A);
    const pb = await open(B);
    const a = await personalScreenshot(pa, {}, { type: "png" });
    const b = await personalScreenshot(pb, {}, { type: "png" });
    assert.ok(a.ok && b.ok);
    assert.ok(!a.image.equals(b.image));
    await pa.close();
    await pb.close();
  });

  it("every made-up value on the page sits under a mask box; ordinary words, prices and dates don't", async () => {
    const page = await open(A);
    const mask = await maskPersonal(page, { names: [A.name] });
    assert.ok(mask.ok);
    const boxes = await maskBoxes(page);
    assert.equal(boxes.length > 0, true);
    const values = [A.name, A.email, A.work, ...A.phones.slice(0, 3), A.phones[4]!];
    const spots = await page.evaluate((vals) => {
      const out: { value: string; box: DOMRectJSON }[] = [];
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode() as Text | null; n; n = tw.nextNode() as Text | null) {
        if (n.parentElement?.closest("script, style, select, [data-ctx-personal-layer]")) continue;
        for (const v of vals) {
          for (let at = n.data.indexOf(v); at >= 0; at = n.data.indexOf(v, at + 1)) {
            const r = document.createRange();
            r.setStart(n, at);
            r.setEnd(n, at + v.length);
            for (const rect of Array.from(r.getClientRects())) out.push({ value: v, box: rect.toJSON() });
          }
        }
      }
      return out;
      type DOMRectJSON = { x: number; y: number; width: number; height: number };
    }, values);
    assert.ok(spots.length >= values.length, "the values were found on the page");
    for (const s of spots) {
      const inside = boxes.some((b) => s.box.x >= b.x - 0.5 && s.box.y >= b.y - 0.5 && s.box.x + s.box.width <= b.x + b.width + 0.5 && s.box.y + s.box.height <= b.y + b.height + 0.5);
      assert.ok(inside, `${s.value} is under a mask box`);
    }
    for (const sel of [".avatar", ".user-avatar", `img[alt="${A.name}"]`, "#mail", "#pick"]) {
      const box = (await page.locator(sel).first().boundingBox())!;
      assert.ok(boxes.some((b) => overlaps(box, b)), `${sel} is masked`);
    }
    const plain = await page.$$eval(".plain", (els) => els.map((e) => e.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
    assert.equal(plain.length, PLAIN.length);
    for (const [i, p] of plain.entries()) assert.ok(!boxes.some((b) => overlaps(p, b)), `"${PLAIN[i]}" is not masked`);
    const product = (await page.locator("#product").boundingBox())!;
    assert.ok(!boxes.some((b) => overlaps(product, b)), "an ordinary product image is not masked");
    await mask.undo();
    await page.close();
  });

  it("the page's own nodes are never changed, and undo takes every box away", async () => {
    const page = await open(A);
    const html = () => page.evaluate(() => document.documentElement.outerHTML + (document.getElementById("host")!.shadowRoot!.innerHTML));
    const before = await html();
    const mask = await maskPersonal(page, { names: [A.name] });
    assert.ok(mask.ok && mask.count > 0);
    await mask.undo();
    assert.equal(await html(), before);
    assert.equal(await page.locator("[data-ctx-personal-layer]").count(), 0);
    assert.equal(await page.frames()[1]!.locator("[data-ctx-personal-layer]").count(), 0, "the frame's boxes too");
    await page.close();
  });

  it("the stronger mode also covers every image and long number", async () => {
    const page = await open(A);
    const mask = await maskPersonal(page, { names: [A.name], more: true });
    assert.ok(mask.ok);
    const boxes = await maskBoxes(page);
    const product = (await page.locator("#product").boundingBox())!;
    assert.ok(boxes.some((b) => overlaps(product, b)), "the product image is masked");
    const order = (await page.locator(".plain", { hasText: "Order" }).boundingBox())!;
    assert.ok(boxes.some((b) => overlaps(order, b)), "the order number is masked");
    await mask.undo();
    await page.close();
  });
});

/** Emails and phones split across text nodes: a <wbr>, a <span> each part, a phone's parts in spans; and plain words split the same way. */
function splitPage(d: { user: string; host: string; cc: string; rest: string }): string {
  return `<!doctype html><html><head><style>body { margin: 0; padding: 12px; font: 16px/1.4 monospace; background: #fff; color: #111 } p { margin: 6px 0 }</style></head><body>
<p id=wbr>Mail ${d.user}<wbr>@${d.host}</p>
<p id=span>Write to <span>${d.user}</span>@${d.host} today</p>
<p id=phone>Call <span>${d.cc}</span> <span>${d.rest}</span></p>
<p id=plain><span>Total</span> <span>1 000</span> <span>000</span>, due <b>2026-12-01</b></p>
</body></html>`;
}

describe("personal data split across text nodes", () => {
  const SA = { user: "jane", host: "acme.com", cc: "+44", rest: "7700 900123" };
  const SB = { user: shift(SA.user, 7), host: shift(SA.host, 7), cc: shift(SA.cc, 7), rest: shift(SA.rest, 7) };
  const openSplit = async (d: typeof SA) => {
    const page = await context.newPage();
    await page.setContent(splitPage(d));
    return page;
  };
  it("is read joined in its block, and the block is covered: two pages with different data give the same photo", async () => {
    const pa = await openSplit(SA);
    const pb = await openSplit(SB);
    assert.ok(!(await pa.screenshot({ type: "png" })).equals(await pb.screenshot({ type: "png" })), "without masking the photos differ");
    const a = await personalScreenshot(pa, {}, { type: "png" });
    const b = await personalScreenshot(pb, {}, { type: "png" });
    assert.ok(a.ok && b.ok, "both photos taken");
    assert.ok(a.image.equals(b.image), "nothing split reaches the photo");
    await pa.close();
    await pb.close();
  });
  it("each such block sits under a box, plain words split the same way don't, and covers() counts them", async () => {
    const page = await openSplit(SA);
    const mask = await maskPersonal(page, {});
    assert.ok(mask.ok);
    const boxes = await maskBoxes(page);
    for (const sel of ["#wbr", "#span", "#phone"]) {
      const box = (await page.locator(sel).boundingBox())!;
      assert.ok(boxes.some((b) => overlaps(box, b)), `${sel} is masked`);
    }
    const plain = (await page.locator("#plain").boundingBox())!;
    assert.ok(!boxes.some((b) => overlaps(plain, b)), "plain words are not masked");
    assert.equal(await mask.covers(), true);
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", "<p>New: <span>late</span>@comer.example</p>"));
    assert.equal(await mask.covers(), false, "a split email shown since isn't covered");
    await mask.undo();
    await page.close();
  });
});

describe("fails closed", () => {
  it("covers() is true for a still page and false once new personal data shows", async () => {
    const page = await open(A);
    const mask = await maskPersonal(page, { names: [A.name] });
    assert.ok(mask.ok);
    assert.equal(await mask.covers(), true);
    await page.evaluate(() => document.body.insertAdjacentHTML("afterbegin", "<p>New: late.comer@example.net</p>"));
    assert.equal(await mask.covers(), false);
    await mask.undo();
    await page.close();
  });

  it("covers() is false when the page took the boxes away", async () => {
    const page = await open(A);
    const mask = await maskPersonal(page, { names: [A.name] });
    assert.ok(mask.ok);
    await page.evaluate(() => document.querySelector("[data-ctx-personal-layer]")!.remove());
    assert.equal(await mask.covers(), false);
    await mask.undo();
    await page.close();
  });

  it("a page that can't be read gives no mask and no photo", async () => {
    const page = await open(A);
    await page.close();
    const mask = await maskPersonal(page, {});
    assert.equal(mask.ok, false);
    const shot = await personalScreenshot(page, {});
    assert.equal(shot.ok, false);
  });
});
