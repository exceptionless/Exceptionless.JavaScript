import { Exceptionless, toError } from "@exceptionless/browser";

Exceptionless.startup((c) => {
  c.apiKey = "LhhP1C9gijpSKCslHHCvwdSIz298twx271nTest";
  c.serverUrl = "https://ex.dev.localhost:7111";
  c.useDebugLogger();

  c.defaultTags.push("Example", "svelte-kit", "client");
});

/** @type {import("@sveltejs/kit/hooks").HandleClientError} */
export async function handleError({ error, kind }) {
  const builder =
    kind === "unknown" ? Exceptionless.createUnhandledException(toError(error), "sveltekit.client") : Exceptionless.createException(toError(error.message));

  if (kind !== "unknown") {
    builder.setProperty("status", error.status);
  }

  await builder.submit();
}
