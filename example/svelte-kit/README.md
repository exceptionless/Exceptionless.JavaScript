## Exceptionless SvelteKit example

The browser and Node SDKs report errors from SvelteKit's client and server `handleError` hooks. SvelteKit 3 passes the error category as `kind`. The example reports unexpected exceptions as unhandled and includes the HTTP status on reports for expected errors.

From the repository root, use Node.js 22.17 or later. Install the dependencies and build the local SDK workspaces before starting the example.

```sh
npm ci
npm run build --workspace=packages/core --workspace=packages/browser --workspace=packages/node
npm run dev --workspace=example/svelte-kit -- --open
```

The sample targets a local test server. Set the API key and server URL in both hooks to send events to your instance. SvelteKit 3 configures the adapter in `vite.config.js` and exports the hook types from `@sveltejs/kit/hooks`. See the [SvelteKit 3 migration guide](https://svelte.dev/docs/kit/migrating-to-sveltekit-3).
