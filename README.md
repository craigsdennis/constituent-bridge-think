# Constituent Bridge

Constituent Bridge is a multilingual smart inbox demo for Members of the European Parliament.

MEPs represent citizens speaking many languages. A staffer can paste or simulate receiving a constituent complaint in one language, and the Think agent will:

- detect the constituent language
- translate the message into the logged-in MEP's native language
- summarize the main request
- draft a reply in the constituent's language
- draft the same reply in the MEP's native language
- support free-form follow-up chat per thread

The app uses Cloudflare Workers, Static Assets, Durable Objects, the Agents SDK, `@cloudflare/think`, Workers AI, and Kimi 2.6.

## Demo Features

- Multiple demo users with separate inbox views.
- Bob Example from the US speaks English.
- EU-area MEP demo users speak Polish, French, Portuguese, Spanish, Italian, and German.
- Each complaint is a separate durable thread.
- `onEmail` simulation is available under the collapsed demo tools section.
- Reset control starts a fresh local demo run without deleting old Durable Object data.

## Development

Install dependencies:

```bash
npm install
```

Run locally:

```bash
npm run dev
```

Validate the app:

```bash
npm run check
npm run build
```

Deploy:

```bash
npm run deploy
```

## Important Files

- `src/server.ts` - Worker entrypoint, Think agent, and email routing.
- `src/client.tsx` - React smart inbox UI.
- `src/styles.css` - Demo styling and work-in-progress animations.
- `src/shared.ts` - Shared thread and analysis types.
- `wrangler.jsonc` - Cloudflare bindings and Workers configuration.

## Local State

`npm run dev` uses `.wrangler/demo-state` for local persistence. This keeps the demo isolated from stale Miniflare state.
