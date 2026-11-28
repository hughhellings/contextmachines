// Secure fields are painted over before a picture leaves the browser. The test decodes each image
// (PNG here in Node with zlib; JPEG, as record.ts saves step photos, by the browser's own canvas) and
// checks that the password, card, one-time-code and secret-filled fields' boxes are the mask colour,
// while a plain field beside them is not.
//   node --test cli/app/engine/protect/mask.test.ts
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { MASK_COLOR, maskedScreenshot, maskOptions, SecretFields } from "../../../../packages/scanner/src/tester/maskshot.ts";

const PAGE = `<!doctype html><html><head><style>
body { margin: 0; background: #fff; font: 16px sans-serif }
input { position: absolute; left: 40px; width: 300px; height: 40px; border: 1px solid #ccc; background: #fff; color: #000; font-size: 22px }
</style></head><body>
<input id=pw type=password style="top:40px">
<input id=card autocomplete="cc-number" style="top:120px">
<input id=otp autocomplete="one-time-code" style="top:200px">
<input id=nick name=nickname style="top:280px">
<input id=city name=city style="top:360px">
</body></html>`;

let browser: Browser;
let context: BrowserContext;
let page: Page;
const fields = new SecretFields();

before(async () => {
  browser = await launch();
  context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  await context.route("**/*", (route) => route.abort());
  page = await context.newPage();
  await page.setContent(PAGE);
  await page.fill("#pw", "hunter2hunter2");
  await page.fill("#card", "4242424242424242");
  await page.fill("#otp", "123456");
  // A plain field the run filled from a secret ({admin.nickname}): act.ts would add it.
  const nick = page.locator("#nick");
  await nick.fill("SecretNick");
  fields.add(nick);
  await page.fill("#city", "Bristol");
});

after(async () => {
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
});

/** A minimal PNG decoder: 8-bit RGB or RGBA, not interlaced (what Chromium writes). */
function decodePng(buf: Buffer): { width: number; height: number; px(x: number, y: number): [number, number, number] } {
  assert.equal(buf.subarray(1, 4).toString("latin1"), "PNG");
  let off = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString("latin1");
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8, "8-bit");
      channels = data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0;
      assert.ok(channels, "RGB or RGBA");
      assert.equal(data[12], 0, "not interlaced");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[y * stride + i - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + i]! : 0;
      const c = y > 0 && i >= channels ? out[(y - 1) * stride + i - channels]! : 0;
      let v = line[i]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + i] = v & 0xff;
    }
  }
  return { width, height, px: (x, y) => [out[y * stride + x * channels]!, out[y * stride + x * channels + 1]!, out[y * stride + x * channels + 2]!] };
}

const MASK = [parseInt(MASK_COLOR.slice(1, 3), 16), parseInt(MASK_COLOR.slice(3, 5), 16), parseInt(MASK_COLOR.slice(5, 7), 16)] as const;
const near = (p: readonly number[], q: readonly number[], tol: number) => p.every((v, i) => Math.abs(v - q[i]!) <= tol);

/** Share of the box's pixels (a grid of samples, inset from the edge) that are the mask colour. */
function maskedShare(px: (x: number, y: number) => readonly number[], box: { x: number; y: number; width: number; height: number }, tol: number): number {
  let hit = 0;
  let all = 0;
  for (let y = Math.ceil(box.y + 3); y < box.y + box.height - 3; y += 2) {
    for (let x = Math.ceil(box.x + 3); x < box.x + box.width - 3; x += 3) {
      all++;
      if (near(px(x, y), MASK, tol)) hit++;
    }
  }
  return hit / all;
}

const boxOf = async (sel: string) => (await page.locator(sel).boundingBox())!;

describe("masked pictures", () => {
  it("PNG: password, card, one-time code and the secret-filled field are the mask colour; the plain field is not", async () => {
    const png = decodePng(await maskedScreenshot(page, { type: "png" }, fields));
    assert.equal(png.width, 640);
    for (const sel of ["#pw", "#card", "#otp", "#nick"]) assert.equal(maskedShare(png.px, await boxOf(sel), 0), 1, `${sel} is fully masked`);
    assert.ok(maskedShare(png.px, await boxOf("#city"), 0) < 0.05, "the plain field is not masked");
  });

  it("without the mask the same boxes are not the mask colour (the check can fail)", async () => {
    const png = decodePng(await page.screenshot({ type: "png" }));
    for (const sel of ["#pw", "#card", "#otp", "#nick"]) assert.ok(maskedShare(png.px, await boxOf(sel), 0) < 0.05, `${sel} unmasked shows the page`);
  });

  it("JPEG as record.ts saves it (quality 70), decoded by the browser's canvas: still masked", async () => {
    const jpeg = await page.screenshot({ type: "jpeg", quality: 70, ...maskOptions(page, fields) });
    const viewer = await context.newPage();
    const pixels = await viewer.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      return { w: img.width, data: Array.from(g.getImageData(0, 0, img.width, img.height).data) };
    }, `data:image/jpeg;base64,${jpeg.toString("base64")}`);
    await viewer.close();
    const px = (x: number, y: number) => {
      const i = (y * pixels.w + x) * 4;
      return [pixels.data[i]!, pixels.data[i + 1]!, pixels.data[i + 2]!];
    };
    for (const sel of ["#pw", "#card", "#otp", "#nick"]) assert.ok(maskedShare(px, await boxOf(sel), 12) >= 0.98, `${sel} is masked in the JPEG`);
    assert.ok(maskedShare(px, await boxOf("#city"), 12) < 0.05);
  });

  it("a field in a same-origin frame is masked too", async () => {
    const p = await context.newPage();
    await p.setViewportSize({ width: 640, height: 480 });
    await p.setContent(`<body style="margin:0;background:#fff"><iframe style="position:absolute;left:0;top:0;width:600px;height:200px;border:0" srcdoc="<body style='margin:0;background:#fff'><input type=password value=abcdefgh style='position:absolute;left:20px;top:20px;width:200px;height:40px;border:0;background:#fff'></body>"></iframe></body>`);
    await p.waitForTimeout(200);
    const png = decodePng(await maskedScreenshot(p, { type: "png" }));
    assert.equal(maskedShare(png.px, { x: 20, y: 20, width: 200, height: 40 }, 0), 1);
    await p.close();
  });
});

describe("masking fixes", () => {
  it("a password shown as text (a show-password toggle) is still masked, by its autocomplete or name", async () => {
    const p = await context.newPage();
    await p.setViewportSize({ width: 640, height: 480 });
    await p.setContent(`<body style="margin:0;background:#fff"><input id=a type=text autocomplete=current-password style="position:absolute;left:20px;top:20px;width:260px;height:40px;border:0;background:#fff;font-size:22px"><input id=b type=text name=user_password style="position:absolute;left:20px;top:100px;width:260px;height:40px;border:0;background:#fff;font-size:22px"><input id=c type=text name=city style="position:absolute;left:20px;top:180px;width:260px;height:40px;border:0;background:#fff;font-size:22px"></body>`);
    for (const id of ["a", "b", "c"]) await p.fill(`#${id}`, "ShownSecret99");
    const png = decodePng(await maskedScreenshot(p, { type: "png" }));
    assert.equal(maskedShare(png.px, { x: 20, y: 20, width: 260, height: 40 }, 0), 1, "autocomplete=current-password");
    assert.equal(maskedShare(png.px, { x: 20, y: 100, width: 260, height: 40 }, 0), 1, "name*=password");
    assert.ok(maskedShare(png.px, { x: 20, y: 180, width: 260, height: 40 }, 0) < 0.05, "a plain field stays");
    await p.close();
  });
});
