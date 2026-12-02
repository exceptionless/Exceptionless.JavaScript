/** Expo config plugin for @exceptionless/react-native. Returns the Expo config unchanged. */
type WithExceptionless = <TConfig>(config: TConfig) => TConfig;

interface ExceptionlessConfigPlugin extends WithExceptionless {
  default: ExceptionlessConfigPlugin;
  withExceptionless: WithExceptionless;
}

declare const plugin: ExceptionlessConfigPlugin;
export = plugin;
