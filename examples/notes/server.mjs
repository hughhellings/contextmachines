#!/usr/bin/env node
// A small notes site to ask questions of, with no dependencies:
//   node server.mjs              the site, at http://localhost:3000 (PORT to change it)
// It serves the pages beside it as they are; any other address is not found.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 3000);
const pages = new Set(["index.html", "pricing.html", "contact.html", "notes.html"]);

const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  const name = path === "/" ? "index.html" : path.slice(1);
  if (!pages.has(name)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(new URL(`./${name}`, import.meta.url)));
});
server.listen(port, () => console.log(`Pebble Notes at http://localhost:${port}`));
