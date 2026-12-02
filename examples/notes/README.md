# Pebble Notes, a small site to ask

Four static pages to try `ask` on, with no dependencies: a home page, pricing, contact and a notes page.

```bash
node examples/notes/server.mjs                                  # http://localhost:3000
npx contextmachines ask "How much is the Pro plan?" --url localhost:3000
npx contextmachines ask "how to open the pricing page" --url localhost:3000
```

The question gets an answer only when the pricing page's own words prove it ("Pro: $6 a month"); "how to …" gets a step-by-step guide, proven on the site. The picture at the top of the README is these two runs.
