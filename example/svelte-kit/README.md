## Exceptionless SvelteKit Example

This example uses `@exceptionless/browser` in the client and `@exceptionless/node` on the server. SvelteKit 3 passes application, framework, validation, and unknown errors to `hooks.client.js` and `hooks.server.js`. The hooks report all of them to Exceptionless, marking unknown errors as unhandled and preserving the HTTP status for expected errors.

SvelteKit 3 requires Node.js 22.17 or later. The adapter is configured in `vite.config.js`, `jsconfig.json` extends `$app/tsconfig`, and the hook types come from `@sveltejs/kit/hooks`. The Vite configuration enables Svelte's experimental async compiler option so the client error hook can be awaited during rendering. See the [SvelteKit 3 migration guide](https://svelte.dev/docs/kit/migrating-to-sveltekit-3) for other requirements.

To run locally, follow these steps:

1. `git clone https://github.com/exceptionless/Exceptionless.JavaScript`
2. `cd Exceptionless.JavaScript`
3. `npm ci`
4. `npm run build --workspace=packages/core --workspace=packages/browser --workspace=packages/node`
5. `npm run dev --workspace=example/svelte-kit -- --open`

The sample is configured for a local test server. Update its API key and server URL in the client and server hooks to send events to your own instance.
