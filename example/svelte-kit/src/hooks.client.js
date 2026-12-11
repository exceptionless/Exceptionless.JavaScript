import { Exceptionless, toError } from "@exceptionless/browser";

Exceptionless.startup((c) => {
  c.apiKey = "LhhP1C9gijpSKCslHHCvwdSIz298twx271nTest";
  c.serverUrl = "https://ex.dev.localhost:7111";
  c.useDebugLogger();

  c.defaultTags.push("Example", "svelte-kit", "client");
});

/** @type {import("@sveltejs/kit/hooks").HandleClientError} */
export const handleError = ({ error, kind }) => {
  try {
    const builder =
      kind === "unknown" ? Exceptionless.createUnhandledException(toError(error), "sveltekit.client") : Exceptionless.createException(toError(error.message));
    builder.setProperty("sveltekit.kind", kind);
    if (kind !== "unknown") {
      builder.setProperty("status", error.status);
    }
    void builder.submit().catch(reportSubmissionFailure);
  } catch (submissionError) {
    reportSubmissionFailure(submissionError);
  }
};

/** @param {unknown} error */
function reportSubmissionFailure(error) {
  console.error("Exceptionless failed to report the client error", error);
}
