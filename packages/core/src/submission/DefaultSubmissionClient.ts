import { Configuration } from "../configuration/Configuration.js";
import { ServerSettings, SettingsManager } from "../configuration/SettingsManager.js";
import { Event } from "../models/Event.js";
import { UserDescription } from "../models/data/UserDescription.js";
import { ISubmissionClient } from "../submission/ISubmissionClient.js";
import { Response } from "../submission/Response.js";
import { allowProcessToExitWithoutWaitingForTimerOrInterval } from "../Utils.js";

export class DefaultSubmissionClient implements ISubmissionClient {
  protected readonly RateLimitRemainingHeader: string = "x-ratelimit-remaining";
  protected readonly ConfigurationVersionHeader: string = "x-exceptionless-configversion";
  /** How long to wait for the server before a request is aborted. */
  protected readonly RequestTimeout: number = 30000;
  /** Browsers reject keepalive requests once the in-flight keepalive bodies exceed 64 KiB, so stay under it. */
  protected readonly KeepAliveBodyLimit: number = 60000;
  private static _keepAliveBytesInFlight = 0;

  public constructor(
    protected config: Configuration,
    private fetch = globalThis.fetch?.bind(globalThis)
  ) {}

  public getSettings(version: number): Promise<Response<ServerSettings>> {
    const url = `${this.config.configServerUrl}/api/v2/projects/config?v=${version}`;
    return this.apiFetch<ServerSettings>(url, {
      method: "GET"
    });
  }

  public async submitEvents(events: Event[]): Promise<Response> {
    const url = `${this.config.serverUrl}/api/v2/events`;
    const response = await this.apiFetch(url, {
      method: "POST",
      body: JSON.stringify(events)
    });

    await this.updateSettingsVersion(response.settingsVersion);
    return response;
  }

  public async submitUserDescription(referenceId: string, description: UserDescription): Promise<Response> {
    const url = `${this.config.serverUrl}/api/v2/events/by-ref/${encodeURIComponent(referenceId)}/user-description`;

    const response = await this.apiFetch(url, {
      method: "POST",
      body: JSON.stringify(description)
    });

    await this.updateSettingsVersion(response.settingsVersion);

    return response;
  }

  public async submitHeartbeat(sessionIdOrUserId: string, closeSession: boolean): Promise<Response<void>> {
    const url = `${this.config.heartbeatServerUrl}/api/v2/events/session/heartbeat?id=${encodeURIComponent(sessionIdOrUserId)}&close=${closeSession + ""}`;
    return await this.apiFetch<void>(url, {
      method: "GET"
    });
  }

  protected async updateSettingsVersion(serverSettingsVersion: number): Promise<void> {
    if (isNaN(serverSettingsVersion)) {
      this.config.services.log.error("No config version header was returned.");
    } else if (serverSettingsVersion > this.config.settingsVersion) {
      await SettingsManager.updateSettings(this.config);
    }
  }

  protected async apiFetch<T = void>(url: string, options: FetchOptions): Promise<Response<T>> {
    const requestOptions: RequestInit = {
      method: options.method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
        "User-Agent": this.config.userAgent
      },
      body: options.body ?? null
    };

    if (options.method === "POST" && this.isHeaders(requestOptions.headers)) {
      requestOptions.headers["Content-Type"] = "application/json";
    }

    // keepalive lets a submission started while the page is being hidden or unloaded finish after the page is gone.
    const keepAliveBytes = this.getKeepAliveBytes(options.body);
    if (keepAliveBytes !== undefined) {
      requestOptions.keepalive = true;
      DefaultSubmissionClient._keepAliveBytesInFlight += keepAliveBytes;
    }

    const controller = typeof AbortController === "function" ? new AbortController() : undefined;
    const timeoutId = controller ? setTimeout(() => controller.abort(), this.RequestTimeout) : undefined;
    if (controller) {
      requestOptions.signal = controller.signal;
      allowProcessToExitWithoutWaitingForTimerOrInterval(timeoutId);
    }

    try {
      const response = await this.fetch(url, requestOptions);
      const rateLimitRemaining: number = parseInt(response.headers.get(this.RateLimitRemainingHeader) || "", 10);
      const settingsVersion: number = parseInt(response.headers.get(this.ConfigurationVersionHeader) || "", 10);

      const responseText = await response.text();
      return new Response<T>(response.status, response.statusText, rateLimitRemaining, settingsVersion, <T>this.parseResponseData<T>(responseText));
    } catch (ex) {
      if (controller?.signal.aborted) {
        throw new Error(`Request to ${url} timed out after ${this.RequestTimeout}ms`, {
          cause: ex
        });
      }

      throw ex;
    } finally {
      clearTimeout(timeoutId);
      DefaultSubmissionClient._keepAliveBytesInFlight -= keepAliveBytes ?? 0;
    }
  }

  private parseResponseData<T>(responseText: string): T | null {
    if (!responseText) {
      return null;
    }

    try {
      return JSON.parse(responseText) as T;
    } catch {
      // Proxies, captive portals and gateways can answer with HTML or plain text.
      this.config.services.log.trace("Response body was not valid JSON");
      return null;
    }
  }

  /** Returns the body size to reserve from the keepalive budget, or undefined when the request can't use keepalive. */
  private getKeepAliveBytes(body: string | undefined): number | undefined {
    if (!body) {
      // Requests without a body (session heartbeats and ends) don't count against the budget.
      return 0;
    }

    // UTF-8 uses at most 3 bytes per UTF-16 code unit, so this avoids encoding the body just to measure it.
    const maxBytes = body.length * 3;
    let bytes = maxBytes;
    if (maxBytes > this.KeepAliveBodyLimit) {
      if (typeof TextEncoder !== "function" || body.length > this.KeepAliveBodyLimit) {
        return undefined;
      }

      bytes = new TextEncoder().encode(body).length;
    }

    return DefaultSubmissionClient._keepAliveBytesInFlight + bytes <= this.KeepAliveBodyLimit ? bytes : undefined;
  }

  private isHeaders(headers: HeadersInit | undefined): headers is Record<string, string> {
    return (headers as Record<string, string>) !== undefined;
  }
}

export interface FetchOptions {
  method: "GET" | "POST";
  body?: string;
}
