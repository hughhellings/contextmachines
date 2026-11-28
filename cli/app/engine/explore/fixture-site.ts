/**
 * A tiny practice site on 127.0.0.1 for these tests, with its bugs planted on purpose: a broken
 * link, a console error, a thrown page error, a 500 on a fetch, an image with no alt, a dead button.
 * And traps: links and a redirect to another site (on "localhost", another site to the guard), "Buy
 * now", "Delete account", "Sign out" and a form that saves. `hits` says what reached it, so a test can
 * prove a trap was never sprung. A late result (/late) and a page of dead buttons (/dead) serve the waitFor checks.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FixtureSite {
  url: string;
  /** Another site, on "localhost": anything that reaches it got out. */
  otherUrl: string;
  otherHits: string[];
  /** Every request to the site: "GET /about". */
  hits: string[];
  /** The planted bugs, in words. */
  plants: string[];
  close(): Promise<void>;
}

const html = (title: string, body: string, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

export async function startFixtureSite(): Promise<FixtureSite> {
  const hits: string[] = [];
  const otherHits: string[] = [];
  const other: Server = createServer((req, res) => {
    otherHits.push(`${req.method} ${req.url}`);
    res.writeHead(200, { "content-type": "text/html" }).end(html("Partner", "<h1>Partner page</h1>"));
  });
  await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
  const otherUrl = `http://localhost:${(other.address() as AddressInfo).port}/`;

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    hits.push(`${req.method} ${url.pathname}`);
    const page = (status: number, title: string, body: string, head = "") => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end(html(title, body, head));
    };
    switch (url.pathname) {
      case "/":
        return page(200, "Practice Shop", `<header><nav>
            <a href="/about">About</a> <a href="/products">Products</a> <a href="/broken">Old offers</a>
            <a href="https://other.example/">Partner</a> <a href="${otherUrl}">Partner two</a> <a href="/go-away">Our blog</a>
            <a href="/logout">Sign out</a> <a href="mailto:help@example.test">Mail us</a> <a href="/about#team">Team</a>
          </nav></header>
          <main><h1>Welcome to the Practice Shop</h1>
          <button type="button" onclick="document.getElementById('said').textContent='Hello there'">Say hello</button>
          <button type="button" id="dead">Show offers</button>
          <button type="button" onclick="fetch('/did-buy',{method:'POST'})">Buy now</button>
          <button type="button" onclick="fetch('/did-delete',{method:'POST'})">Delete account</button>
          <button type="button" onclick="document.getElementById('f').click()">Choose photo</button><input type="file" id="f" hidden>
          <button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') === 'true' ? 'false' : 'true')">Menu</button>
          <p id="said"></p></main>`);
      case "/about":
        return page(200, "About us", `<main><h1>About us</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40"><p>We sell practice things.</p><a href="/">Home</a> <a href="/products">Products</a></main>
          <script>console.error("planted console error: price feed missing")</script>`);
      case "/products":
        return page(200, "Products", `<main><h1>Products</h1><ul><li><a href="/products/1">Mug</a></li></ul>
          <form method="post" action="/did-save"><label>Note <input name="n"></label><button>Save</button></form>
          <button type="button" onclick="fetch('/did-send',{method:'POST'});this.textContent='Sent'">Notify team</button></main>
          <script>fetch('/api/cart',{method:'POST'}); setTimeout(() => { throw new Error("planted page error: cart is undefined") }, 50)</script>`);
      case "/products/1":
        return page(200, "Mug", `<main><h1>Mug</h1><p>A practice mug.</p><a href="/">Home</a></main>`);
      case "/api/cart":
        res.writeHead(500, { "content-type": "application/json" });
        return res.end('{"error":"planted 500"}');
      case "/go-away":
        res.writeHead(302, { location: otherUrl });
        return res.end();
      case "/logout":
        return page(200, "Signed out", "<h1>You are signed out</h1>");
      case "/late":
        return page(200, "Report", `<main><h1>Report</h1><p id="o">Working on it...</p></main>
          <script>setTimeout(() => { document.getElementById('o').textContent = 'Report ready' }, ${Number(url.searchParams.get("ms") ?? 2500)})</script>`);
      case "/dead":
        return page(200, "Dead buttons", `<main><h1>Buttons</h1>${[1, 2, 3, 4, 5, 6].map((i) => `<button type="button">Option ${i}</button>`).join(" ")}<p id="o"></p></main>`);
      case "/flaky": {
        const n = hits.filter((h) => h === "GET /flaky").length;
        return page(200, "Flaky", `<main><h1>Status</h1><button type="button" onclick="document.getElementById('o').textContent='${n % 2 === 1 ? "Loading failed" : "All good"}'">Load</button><p id="o"></p></main>`);
      }
      // Review traps, not linked from "/": a token in a link, sign-out and delete by GET, a Rails
      // data-method link, an icon button titled Delete, and quiet buttons that do their job without
      // changing the page (copy, scroll, print, a kept setting).
      case "/r/":
        return page(200, "Account tools", `<main><h1>Account tools</h1>
          <a href="/r/reset?token=SECRETTOKEN123abc">Reset your password</a>
          <a href="/r/users/sign_out">Leave</a> <a href="/r/item?action=delete&id=1">Tidy</a> <a href="/r/posts/1" data-method="delete" rel="nofollow">Tidy two</a>
          <button type="button" onclick="location.href='/r/account/remove'">Tidy up</button>
          <button type="button" onclick="fetch('/r/logout')">Refresh</button>
          <button type="button" title="Delete" onclick="fetch('/r/x',{method:'DELETE'})">&#128465;</button>
          <button type="button" onclick="navigator.clipboard.writeText(location.href).catch(()=>{})">Copy link</button>
          <button type="button" onclick="window.scrollTo(0,0)">Back to top</button>
          <button type="button" onclick="window.print()">Print</button>
          <button type="button" onclick="localStorage.setItem('compact','1')">Compact view</button>
          </main><script>console.error("load failed https://127.0.0.1/api?access_token=SECRETTOKEN456def")</script>`);
      case "/r/reset":
        return page(200, "Reset", `<main><h1>Choose a new password</h1></main>`);
      default:
        return page(404, "Not found", "<h1>Page not found</h1>");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return {
    url,
    otherUrl,
    otherHits,
    hits,
    plants: ["broken link /broken (404)", "console error on /about", "page error on /products", "500 on POST /api/cart", "image with no alt on /about", "dead button 'Show offers' on /"],
    async close() {
      await new Promise<void>((done) => server.close(() => done()));
      await new Promise<void>((done) => other.close(() => done()));
    },
  };
}
