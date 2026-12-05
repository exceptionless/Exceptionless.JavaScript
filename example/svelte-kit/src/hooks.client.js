import { Exceptionless, toError } from "@exceptionless/browser";

Exceptionless.startup((c) => {
  c.apiKey = "LhhP1C9gijpSKCslHHCvwdSIz298twx271nTest";
  c.serverUrl = "https://ex.dev.localhost:7111";
  c.useDebugLogger();

  c.defaultTags.push("Example", "svelte-kit", "client");
});

/** @type {import("@sveltejs/kit/hooks").HandleClientError} */
export const handleError = async ({ error, event, kind }) => {
  console.warn({ error, event, kind, source: "client error handler" });
  try {
    const builder =
      kind === "unknown" ? Exceptionless.createUnhandledException(toError(error), "sveltekit.client") : Exceptionless.createException(toError(error.message));
    builder.setProperty("sveltekit.kind", kind);
    if (kind !== "unknown") {
      builder.setProperty("status", error.status);
    }
    await builder.submit();
  } catch (submissionError) {
    console.error("Exceptionless failed to report the client error", submissionError);
  }
};
