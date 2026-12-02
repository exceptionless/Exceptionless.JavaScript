import { Exceptionless, toError } from "@exceptionless/node";

Exceptionless.startup((c) => {
  c.apiKey = "LhhP1C9gijpSKCslHHCvwdSIz298twx271nTest";
  c.serverUrl = "https://ex.dev.localhost:7111";
  c.useDebugLogger();

  c.defaultTags.push("Example", "svelte-kit", "server");
});

/** @type {import("@sveltejs/kit/hooks").HandleServerError} */
export const handleError = async ({ error, kind }) => {
  if (kind !== "unknown") {
    return;
  }
  console.log("server error handler");
  await Exceptionless.submitException(toError(error));
};
