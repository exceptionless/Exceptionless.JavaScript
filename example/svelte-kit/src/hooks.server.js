import { Exceptionless, toError } from "@exceptionless/node";

Exceptionless.startup((c) => {
  c.apiKey = "LhhP1C9gijpSKCslHHCvwdSIz298twx271nTest";
  c.serverUrl = "https://ex.dev.localhost:7111";
  c.useDebugLogger();

  c.defaultTags.push("Example", "svelte-kit", "server");
});

/** @type {import("@sveltejs/kit/hooks").HandleServerError} */
export const handleError = async ({ error, kind }) => {
  console.log("server error handler");
  try {
    const builder =
      kind === "unknown" ? Exceptionless.createUnhandledException(toError(error), "sveltekit.server") : Exceptionless.createException(toError(error.message));
    builder.setProperty("sveltekit.kind", kind);
    if (kind !== "unknown") {
      builder.setProperty("status", error.status);
    }
    await builder.submit();
  } catch (submissionError) {
    console.error("Exceptionless failed to report the server error", submissionError);
  }
};
