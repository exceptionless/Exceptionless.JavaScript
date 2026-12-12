# Troubleshooting

Docs: https://exceptionless.com/docs/clients/javascript/troubleshooting/

## First Checks

- Confirm the package is current enough for the code being written.
- Confirm `Exceptionless.startup(...)` ran before the event submission.
- Confirm the API key is present and valid for the target project.
- Enable SDK diagnostics while debugging.

```js
import { Exceptionless } from "@exceptionless/browser";

await Exceptionless.startup((config) => {
  config.apiKey = "API_KEY_HERE";
  config.useDebugLogger();
});
```

## Queue Timing

Events are queued and sent in the background. If the app exits or navigates immediately after submitting an event, flush the queue.

```js
import { Exceptionless } from "@exceptionless/browser";

await Exceptionless.processQueue();
```

This matters most for Node scripts, CLIs, serverless handlers, route handlers, tests, and hard redirects.

`processQueue()` sends every queued batch until the queue is empty or a submission fails. After a failed submission (network error, timeout after 30 seconds, `429`, `503`, or `5xx`) the queue keeps the events and pauses for 5 minutes; `processQueue()` does nothing during the pause. Authentication failures pause for 15 minutes and a `400` or `404` for 4 hours; those batches are discarded. Submissions within the browser `keepalive` budget can finish after the page is hidden or closed. SDK clients on the same page share that budget. A `NaN` batch size falls back to sending one event per batch.

Overlapping `processQueue()` calls wait for the same delivery run. Asynchronous `onEventsPosted` callbacks can call `processQueue()` themselves. Callbacks for successive batches may overlap. Browser clients using persisted local storage coordinate submissions across same-origin tabs when Web Locks are available. Without Web Locks, overlapping tabs may submit the same event.


## Privacy Filters

If expected data is absent from an event, check `includePrivateInformation`, `includeHeaders`, `includeCookies`, `includePostData`, `includeQueryString`, and `dataExclusions`.

## Runtime Settings

If expected events are missing, check synced settings and client-side filters such as `@@log:*`, `@@error:*`, `@@usage:*`, and custom plugins that set `context.cancelled = true`.

## Source Anchors

- `packages/core/src/queue/DefaultEventQueue.ts`
- `packages/core/src/plugins/default/EventExclusionPlugin.ts`
- `packages/core/src/submission/DefaultSubmissionClient.ts`
