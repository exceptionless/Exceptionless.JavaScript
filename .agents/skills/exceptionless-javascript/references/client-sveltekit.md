# SvelteKit

Use the browser client in `hooks.client.js` and the Node client in `hooks.server.js` when running on Node. The complete, executable integration is in `example/svelte-kit`; configure the API key and server URL for your own installation.

SvelteKit 3 invokes `handleError` for application, framework, validation, and unknown errors. The example reports all of them to Exceptionless: `unknown` errors use `createUnhandledException`, while the expected categories use `createException` with their HTTP status. The SDK marks unhandled errors in the client-side event context and adds the submission method to event data; the context flag itself is not serialized. Validation issues are not sent by the example. Check your data-exclusion and privacy requirements before adding request details or custom error data.

The client and server hook types are exported by `@sveltejs/kit/hooks`. The example awaits reporting and catches submission failures so the hook does not throw; it enables `compilerOptions.experimental.async` in the SvelteKit Vite plugin so asynchronous client error hooks can be awaited during rendering. This option is experimental.

SvelteKit does not pass an error already handled on the server to the client hook again. The SDK also installs global browser error and rejection handlers on startup; errors outside SvelteKit can reach those handlers. Avoid reporting the same error manually in multiple places.

- [SvelteKit hooks](https://svelte.dev/docs/kit/hooks#handleError)
- [SvelteKit 3 migration guide](https://svelte.dev/docs/kit/migrating-to-sveltekit-3)
- `example/svelte-kit/src/hooks.client.js`
- `example/svelte-kit/src/hooks.server.js`
- `example/svelte-kit/vite.config.js`
