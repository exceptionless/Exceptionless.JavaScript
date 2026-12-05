import { KnownEventDataKeys } from "../../models/Event.js";
import { allowProcessToExitWithoutWaitingForTimerOrInterval } from "../../Utils.js";
import { EventPluginContext } from "../../plugins/EventPluginContext.js";
import { IEventPlugin } from "../../plugins/IEventPlugin.js";
import { PluginContext } from "../../plugins/PluginContext.js";
import type { ExceptionlessClient } from "../../ExceptionlessClient.js";

export class HeartbeatPlugin implements IEventPlugin {
  public priority = 100;
  public name = "HeartbeatPlugin";

  private _interval: number;
  private _intervalId: ReturnType<typeof setInterval> | undefined;

  constructor(heartbeatInterval: number = 60000) {
    this._interval = heartbeatInterval >= 30000 ? heartbeatInterval : 60000;
  }

  public startup(context: PluginContext): Promise<void> {
    this.stopHeartbeats();

    // Resume heartbeats for the current session (for example, when a hidden tab becomes visible again).
    const { client } = context;
    if (this._interval > 0 && client.config.currentSessionIdentifier) {
      this.startHeartbeats(client);
    }

    return Promise.resolve();
  }

  public suspend(): Promise<void> {
    this.stopHeartbeats();
    return Promise.resolve();
  }

  public run(context: EventPluginContext): Promise<void> {
    if (this._interval <= 0) {
      return Promise.resolve();
    }

    this.stopHeartbeats();

    const { config } = context.client;
    if (!config.currentSessionIdentifier) {
      const user = context.event.data?.[KnownEventDataKeys.UserInfo];
      if (!user?.identity) {
        return Promise.resolve();
      }

      config.currentSessionIdentifier = user.identity;
    }

    if (config.currentSessionIdentifier) {
      this.startHeartbeats(context.client);
    }

    return Promise.resolve();
  }

  private startHeartbeats(client: ExceptionlessClient): void {
    this.stopHeartbeats();

    // Heartbeats always go to the session that is current when they fire.
    this._intervalId = setInterval(() => void client.submitSessionHeartbeat(), this._interval);
    allowProcessToExitWithoutWaitingForTimerOrInterval(this._intervalId);
  }

  private stopHeartbeats(): void {
    clearInterval(this._intervalId);
    this._intervalId = undefined;
  }
}
