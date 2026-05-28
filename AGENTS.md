# Constituent Bridge Agent Notes

## Project

Constituent Bridge is a Cloudflare Workers + Agents SDK demo for a multilingual MEP smart inbox.

## Commands

- `npm run dev` builds the client and starts `wrangler dev` with isolated local demo state.
- `npm run check` runs TypeScript type checking.
- `npm run build` builds the React client assets.
- `npm run types` regenerates Worker binding types.
- `npm run deploy` builds and deploys with Wrangler.

## Implementation Notes

- The main Worker and Think agent live in `src/server.ts`.
- The React demo UI lives in `src/client.tsx` and `src/styles.css`.
- Shared types live in `src/shared.ts`.
- Each inbox thread maps to its own `ConstituentBridgeAgent` Durable Object instance, so chat history is thread-specific.
- Demo user switching is client-side and uses per-user localStorage inbox lists.
- `Reset demo inboxes` creates a new demo run namespace rather than deleting existing Durable Object data.

## Development Guidance

- Keep the demo fast and obvious for live presentation use.
- Do not commit `.wrangler/`, `dist/`, or `node_modules/`.
- Run `npm run check` and `npm run build` before committing meaningful changes.
