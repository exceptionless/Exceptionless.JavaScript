import { ExceptionlessClient, IEventPlugin, PluginContext } from "@exceptionless/core";

export class BrowserLifeCyclePlugin implements IEventPlugin {
  public priority: number = 105;
  public name: string = "BrowserLifeCyclePlugin";

  private _client: ExceptionlessClient | null = null;

  public startup(context: PluginContext): Promise<void> {
    if (this._client || typeof document !== "object") {
      return Promise.resolve();
    }

    this._client = context.client;

    // pagehide fires reliably on mobile and doesn't stop the page from entering the back/forward cache, unlike beforeunload.
    globalThis.addEventListener("pagehide", () => {
      if (this._client?.config.sessionsEnabled) {
        void this._client?.submitSessionEnd();
      }

      void this._client?.suspend();
    });

    // A page restored from the back/forward cache starts a new session.
    globalThis.addEventListener("pageshow", (event: PageTransitionEvent) => {
      if (event.persisted) {
        void this._client?.startup();
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void this._client?.startup();
      } else {
        void this._client?.suspend();
      }
    });

    return Promise.resolve();
  }
}
