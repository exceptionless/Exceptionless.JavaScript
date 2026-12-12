## Exceptionless SvelteKit example

The browser and Node SDKs report errors from SvelteKit's client and server `handleError` hooks. SvelteKit 3 passes the error category as `kind`. The example reports unexpected exceptions as unhandled and includes the HTTP status on reports for expected errors.

Run `npm run dev` from this directory to start the example.

On a fresh checkout, run these commands here first. The example imports the compiled browser and Node SDKs, which both depend on core.

```sh
npm ci --include-workspace-root
npm run build -w @exceptionless/core -w @exceptionless/browser -w @exceptionless/node
```

The sample targets a local test server. Set the API key and server URL in both hooks to send events to your instance. SvelteKit 3 configures the adapter in `vite.config.js` and exports the hook types from `@sveltejs/kit/hooks`. See the [SvelteKit 3 migration guide](https://svelte.dev/docs/kit/migrating-to-sveltekit-3).
