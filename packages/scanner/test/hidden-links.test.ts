import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scanSite, type ScanResult } from "../src/scan.ts";

/**
 * One page with all its sections in the document, as a tabbed page often has, one shown per
 * address. A link in a hidden section can be followed, but it's no way from the section on screen.
 */
const page = (shown: string) => `<!doctype html><title>Kitchen</title><body>
<nav><a href="/kitchen/pantry">Pantry</a> <a href="/kitchen/tools">Tools</a></nav>
<main>
  <section ${shown === "pantry" ? "" : "hidden"}><h1>Pantry</h1><p>What you have in, and what is running low.</p><a href="/shopping">Make a shopping list</a></section>
  <section ${shown === "tools" ? "" : 'style="display:none"'}><h1>Tools</h1><p>Pans, knives and gadgets, and when each was last sharpened or seasoned.</p><a href="/care">How to look after cast iron</a></section>
  <section style="visibility:hidden;height:0"><a href="/ghost">Ghost</a></section>
  <section aria-hidden="true"><a href="/shadow">Shadow</a></section>
</main></body>`;
const plain = (name: string) => `<!doctype html><title>${name}</title><h1>${name}</h1><p>A page of its own, with enough words on it to be read as one by the learner.</p>`;

describe("a link in a hidden section", () => {
  let server: http.Server;
  let result: ScanResult;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const path = req.url ?? "/";
      res.writeHead(200, { "content-type": "text/html" }).end(path.startsWith("/kitchen/") ? page(path.split("/")[2]!) : plain(path.slice(1)));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    result = await scanSite({ startUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/kitchen/pantry`, maxPages: 8, maxDurationMs: 15_000, delayMs: 0, screenshots: false, exploreButtons: false, learnActions: false });
  }, 40_000);
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("is lent to no section that isn't showing it", () => {
    const fromPantry = result.links["/kitchen/pantry"] ?? [];
    expect(fromPantry).toContain("/shopping");
    expect(fromPantry).not.toContain("/care");
    for (const hidden of ["/ghost", "/shadow"]) expect(fromPantry).not.toContain(hidden);
  });

  it("is a way from the section that shows it", () => {
    const fromTools = result.links["/kitchen/tools"] ?? [];
    expect(fromTools).toContain("/care");
    expect(fromTools).not.toContain("/shopping");
  });

  it("is still followed, so the screen behind it is learned", () => {
    expect(result.pagesVisited).toContain("/care");
  });
});
