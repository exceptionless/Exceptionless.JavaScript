export function getHashCode(source: string): number {
  if (!source || source.length === 0) {
    return 0;
  }

  let hash = 0;
  for (let index = 0; index < source.length; index++) {
    const character = source.charCodeAt(index);
    hash = (hash << 5) - hash + character;
    hash |= 0;
  }

  return hash;
}

export function getCookies(cookies: string, exclusions?: string[]): Record<string, string> | null {
  const result: Record<string, string> = {};

  const parts: string[] = (cookies || "").split("; ");
  for (const part of parts) {
    const [name, value] = splitKeyValuePair(part);
    if (name && !isMatch(name, exclusions || [])) {
      result[name] = value;
    }
  }

  return !isEmpty(result) ? result : null;
}

/**
 * Splits a `key=value` pair on the first `=` and decodes both parts. A pair without a value yields an empty string.
 */
function splitKeyValuePair(pair: string): [string, string] {
  const separatorIndex = pair.indexOf("=");
  if (separatorIndex === -1) {
    return [safeDecodeURIComponent(pair), ""];
  }

  return [safeDecodeURIComponent(pair.slice(0, separatorIndex)), safeDecodeURIComponent(pair.slice(separatorIndex + 1))];
}

/**
 * Decodes a URI component, returning the original text when it is not valid percent encoding.
 */
function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function getSecureCrypto(): Crypto | null {
  const { crypto } = globalThis;
  if (!crypto || typeof crypto.getRandomValues !== "function") {
    return null;
  }

  return crypto;
}

function toHex(bytes: Uint8Array, start: number, length: number): string {
  let result = "";
  for (let index = start; index < start + length; index++) {
    result += bytes[index].toString(16).padStart(2, "0");
  }

  return result;
}

export function guid(): string {
  const crypto = getSecureCrypto();
  if (crypto) {
    if (typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }

    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    return `${toHex(bytes, 0, 4)}-${toHex(bytes, 4, 2)}-${toHex(bytes, 6, 2)}-${toHex(bytes, 8, 2)}-${toHex(bytes, 10, 6)}`;
  }

  function s4() {
    return Math.floor((1 + Math.random()) * 0x10000)
      .toString(16)
      .substring(1);
  }

  return s4() + s4() + "-" + s4() + "-" + s4() + "-" + s4() + "-" + s4() + s4() + s4();
}

function isDigitCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isVersionIdentifierCode(code: number): boolean {
  return isDigitCode(code) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 45;
}

function readDigits(input: string, start: number): number {
  let index = start;
  while (index < input.length && isDigitCode(input.charCodeAt(index))) {
    index++;
  }

  return index > start ? index : -1;
}

function readVersionIdentifiers(input: string, start: number): number {
  let index = start;
  let lastValidEnd = -1;
  while (index < input.length) {
    const segmentStart = index;
    while (index < input.length && isVersionIdentifierCode(input.charCodeAt(index))) {
      index++;
    }

    if (index === segmentStart) {
      return lastValidEnd;
    }

    lastValidEnd = index;

    if (input[index] !== ".") {
      return index;
    }

    index++;
  }

  return lastValidEnd;
}

export function parseVersion(source: string): string | null {
  if (!source) {
    return null;
  }

  for (let index = 0; index < source.length; ) {
    const start = index;
    let cursor = index;

    if (source[cursor] === "v") {
      if (!isDigitCode(source.charCodeAt(cursor + 1))) {
        index++;
        continue;
      }

      cursor++;
    } else if (!isDigitCode(source.charCodeAt(cursor))) {
      index++;
      continue;
    }

    const majorEnd = readDigits(source, cursor);
    if (source[majorEnd] !== ".") {
      index = majorEnd;
      continue;
    }

    const minorEnd = readDigits(source, majorEnd + 1);
    if (minorEnd === -1) {
      index = majorEnd + 1;
      continue;
    }

    let end = minorEnd;
    if (source[end] === ".") {
      const patchEnd = readDigits(source, end + 1);
      if (patchEnd !== -1) {
        end = patchEnd;
      }
    }

    if (source[end] === "-") {
      const preReleaseEnd = readVersionIdentifiers(source, end + 1);
      if (preReleaseEnd !== -1) {
        end = preReleaseEnd;
      }
    }

    if (source[end] === "+") {
      const buildEnd = readVersionIdentifiers(source, end + 1);
      if (buildEnd !== -1) {
        end = buildEnd;
      }
    }

    return source.slice(start, end);
  }

  return null;
}

export function parseQueryString(query: string, exclusions?: string[]): Record<string, string> {
  if (!query || query.length === 0) {
    return {};
  }

  const pairs: string[] = query.split("&");
  if (pairs.length === 0) {
    return {};
  }

  const result: Record<string, string> = {};
  for (const pair of pairs) {
    const [key, value] = splitKeyValuePair(pair);
    if (key && (!exclusions || !isMatch(key, exclusions))) {
      result[key] = value;
    }
  }

  return !isEmpty(result) ? result : {};
}

export function randomNumber(): number {
  const crypto = getSecureCrypto();
  if (crypto) {
    const values = new Uint32Array(2);
    crypto.getRandomValues(values);

    return (values[0] & 0x1fffff) * 0x100000000 + values[1];
  }

  return Math.floor(Math.random() * 9007199254740992);
}

/**
 * Checks to see if a value matches a pattern.
 * @param input the value to check against the @pattern.
 * @param pattern The pattern to check, supports wild cards (*).
 */
export function isMatch(input: string | undefined, patterns: string[], ignoreCase = true): boolean {
  if (typeof input !== "string") {
    return false;
  }

  input = (ignoreCase ? input.toLowerCase() : input).trim();

  return (patterns || []).some((pattern) => {
    if (typeof pattern !== "string") {
      return false;
    }

    if (pattern) {
      pattern = (ignoreCase ? pattern.toLowerCase() : pattern).trim();
    }

    if (!pattern) {
      return input === undefined || input === null;
    }

    if (pattern === "*") {
      return true;
    }

    if (input === undefined || input === null) {
      return false;
    }

    const startsWithWildcard: boolean = pattern[0] === "*";
    if (startsWithWildcard) {
      pattern = pattern.slice(1);
    }

    const endsWithWildcard: boolean = pattern[pattern.length - 1] === "*";
    if (endsWithWildcard) {
      pattern = pattern.substring(0, pattern.length - 1);
    }

    if (startsWithWildcard && endsWithWildcard) {
      return pattern.length <= input.length && input.indexOf(pattern, 0) !== -1;
    }

    if (startsWithWildcard) {
      return endsWith(input, pattern);
    }

    if (endsWithWildcard) {
      return startsWith(input, pattern);
    }

    return input === pattern;
  });
}

/**
 * Very simple implementation to check primitive types for emptiness.
 * - If the input is null or undefined, it will return true.
 * - If the input is an array, it will return true if the array is empty.
 * - If the input is an object, it will return true if the object has no properties.
 * - If the input is a string, it will return true if the string is empty or "{}" or "[]".
 * @param input The input to check.
 */
export function isEmpty(input: Record<string, unknown> | null | undefined | unknown): input is null | undefined | Record<string, never> {
  if (input === null || input === undefined) {
    return true;
  }

  if (typeof input === "object") {
    if (Array.isArray(input)) {
      return input.length === 0;
    }

    if (input instanceof Date) {
      return false;
    }

    return Object.getOwnPropertyNames(input).length === 0;
  }

  if (typeof input === "string") {
    const trimmedInput = input.trim();
    return trimmedInput.length === 0 || trimmedInput === "{}" || trimmedInput === "[]";
  }

  return false;
}

export function startsWith(input: string, prefix: string): boolean {
  return input.substring(0, prefix.length) === prefix;
}

export function endsWith(input: string, suffix: string): boolean {
  return input.indexOf(suffix, input.length - suffix.length) !== -1;
}

/**
 * This function will prune an object to a certain depth and return a new object.
 * The following rules will be applied:
 * 1. If the value is null or undefined, it will be returned as is.
 * 2. If the value is a function or unsupported type it will be return undefined.
 * 3. If the value is an array, it will be pruned to the specified depth.
 * 4. If the value is an object, it will be pruned to the specified depth and
 *    a. If the object is a Circular Reference (it contains itself, including through arrays and errors) it will return undefined. Repeated references that are not circular are kept.
 *    b. If the object is a Map, it will be converted to an object. Some data loss might occur if map keys are object types as last in wins.
 *    c. If the object is a Set, it will be converted to an array.
 *    d. If the object contains prototype properties, they will be picked up.
 *    e. If the object contains a toJSON function, it will be called and it's value will be normalized. Nested toJSON calls count against the depth.
 *    f. If the object is is not iterable or cloneable (e.g., WeakMap, WeakSet, etc.), it will return undefined.
 *    g. If a symbol property is encountered, it will be converted to a string representation and could overwrite existing object keys.
 * 5. If the value is an Error, we will treat it as an object.
 * 6. If the value is a primitive, it will be returned as is.
 * 7. If the value is a Regexp, Symbol we will convert it to the string representation.
 * 8. BigInt and other typed arrays will be converted to a string unless number type works.
 * 9. All other values will be returned as undefined (E.g., Buffer, DataView, Promises, Generators etc..)
 * 10. If reading a value throws (e.g., a throwing getter or toJSON, or a revoked Proxy), that value will return undefined and the rest of the object is kept.
 */
export function prune(value: unknown, depth: number = 10): unknown {
  function isUnsupportedType(value: unknown): boolean {
    if (value === null || value === undefined) {
      return false;
    }

    switch (typeof value) {
      case "function":
        return true;
      case "object":
        switch (Object.prototype.toString.call(value)) {
          case "[object AsyncGenerator]":
          case "[object Generator]":
          case "[object ArrayBuffer]":
          case "[object Buffer]":
          case "[object DataView]":
          case "[object Promise]":
          case "[object WeakMap]":
          case "[object WeakSet]":
            return true;
        }

        // Check for buffer;
        if ("writeBigInt64LE" in value) {
          return true;
        }

        break;
    }

    return false;
  }

  function normalizeValue(value: unknown, toJSONDepth: number): unknown {
    function hasToJSONFunction(value: unknown): value is { toJSON: () => unknown } {
      return value !== null && typeof value === "object" && typeof (value as { toJSON?: unknown }).toJSON === "function";
    }

    if (typeof value === "bigint") {
      return `${value.toString()}n`;
    }

    if (typeof value === "object") {
      if (Array.isArray(value)) {
        return value;
      }

      if (value instanceof Date) {
        return value;
      }

      if (value instanceof Map) {
        const result: Record<PropertyKey, unknown> = {};
        for (const [key, val] of value) {
          result[key] = val;
        }

        return result;
      }

      if (value instanceof RegExp) {
        return value.toString();
      }

      if (value instanceof Set) {
        return Array.from(value);
      }

      // Handle all TypedArray variants, including BigInt typed arrays.
      if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        return Array.from(value as unknown as ArrayLike<unknown>);
      }

      if (hasToJSONFunction(value)) {
        // Each toJSON call counts against the depth so a toJSON that returns itself or another toJSON object terminates.
        if (toJSONDepth > depth) {
          return undefined;
        }

        return normalizeValue(value.toJSON(), toJSONDepth + 1);
      }

      return value;
    }

    if (typeof value === "symbol") {
      return value.description;
    }

    return value;
  }

  function pruneImpl(value: unknown, maxDepth: number, currentDepth: number = 10, ancestors: Set<object> = new Set(), parentIsArray: boolean = false): unknown {
    if (value === null || value === undefined) {
      return value;
    }

    if (currentDepth > maxDepth) {
      return undefined;
    }

    // Only the objects on the current path are tracked, so a value referenced more than once is kept unless it contains itself.
    const pathEntries: object[] = [];
    try {
      if (typeof value === "object") {
        if (ancestors.has(value)) {
          return undefined;
        }

        ancestors.add(value);
        pathEntries.push(value);
      }

      if (isUnsupportedType(value)) {
        return undefined;
      }

      const normalizedValue = normalizeValue(value, currentDepth);
      if (normalizedValue !== null && typeof normalizedValue === "object") {
        if (currentDepth == maxDepth) {
          return undefined;
        }

        if (normalizedValue !== value) {
          if (ancestors.has(normalizedValue)) {
            return undefined;
          }

          ancestors.add(normalizedValue);
          pathEntries.push(normalizedValue);
        }

        if (Array.isArray(normalizedValue)) {
          // Treat an object inside of an array as a single level
          const depth: number = parentIsArray ? currentDepth + 1 : currentDepth;
          // Read each element separately so a throwing index getter only drops that element.
          const array = normalizedValue as unknown[];
          const result: unknown[] = [];
          for (let index = 0; index < array.length; index++) {
            let element: unknown;
            try {
              element = array[index];
            } catch {
              result[index] = undefined;
              continue;
            }

            result[index] = pruneImpl(element, maxDepth, depth, ancestors, true);
          }

          return result;
        }

        if (normalizedValue instanceof Date) {
          if (normalizedValue.toJSON === Date.prototype.toJSON && normalizedValue.toISOString === Date.prototype.toISOString) {
            return normalizedValue;
          }

          // A Date with an overridden toJSON is serialized here, where a throw only drops this value.
          return normalizedValue.toJSON();
        }

        const keys = new Set<PropertyKey>([...Object.getOwnPropertyNames(normalizedValue), ...Object.getOwnPropertySymbols(normalizedValue)]);
        // Loop over and add any inherited prototype properties
        for (const key in normalizedValue) {
          keys.add(key);
        }

        type NonSymbolPropertyKey = Exclude<PropertyKey, symbol>;
        const result: Record<NonSymbolPropertyKey, unknown> = {};
        for (const key of keys) {
          // Normalize the key so Symbols are converted to strings.
          const normalizedKey = normalizeValue(key, currentDepth) as NonSymbolPropertyKey;

          let objectValue: unknown;
          try {
            objectValue = (normalizedValue as { [index: PropertyKey]: unknown })[key];
          } catch {
            // Drop properties whose getter throws.
            result[normalizedKey] = undefined;
            continue;
          }

          result[normalizedKey] = pruneImpl(objectValue, maxDepth, currentDepth + 1, ancestors);
        }

        return result;
      }

      return normalizedValue;
    } catch {
      // Drop values that cannot be read, such as a throwing toJSON or a revoked Proxy.
      return undefined;
    } finally {
      for (const entry of pathEntries) {
        ancestors.delete(entry);
      }
    }
  }

  if (depth < 0) {
    return undefined;
  }

  return pruneImpl(value, depth, 0);
}

export function stringify(data: unknown, exclusions?: string[], maxDepth: number = 10): string | undefined {
  function stringifyImpl(obj: unknown, excludedKeys: string[]): string {
    return JSON.stringify(obj, (key: string, value: unknown) => {
      if (isMatch(key, excludedKeys)) {
        return;
      }

      return value;
    });
  }

  if (data === undefined) {
    return data;
  }

  const prunedData = prune(data, maxDepth);
  return stringifyImpl(prunedData, exclusions || []);
}

export function toBoolean(input: unknown, defaultValue: boolean = false): boolean {
  if (typeof input === "boolean") {
    return input;
  }

  if (input === null || (typeof input !== "number" && typeof input !== "string")) {
    return defaultValue;
  }

  switch ((input + "").toLowerCase().trim()) {
    case "true":
    case "yes":
    case "1":
      return true;
    case "false":
    case "no":
    case "0":
    case null:
      return false;
  }

  return defaultValue;
}

export function toError(errorOrMessage: unknown, defaultMessage = "Unknown Error"): Error {
  if (errorOrMessage === null || errorOrMessage === undefined) {
    const error = new Error(defaultMessage);
    error.stack = undefined!;
    return error;
  }

  if (errorOrMessage instanceof Error) {
    return errorOrMessage;
  }

  if (typeof errorOrMessage === "string") {
    const error = new Error(errorOrMessage);
    error.stack = undefined!;
    return error;
  }

  const error = new Error(stringify(errorOrMessage) || defaultMessage);
  error.stack = undefined!;
  return error;
}

/**
 * Unrefs a timeout or interval. When called, the active Timeout object will not require the Node.js event loop to remain active
 */
export function allowProcessToExitWithoutWaitingForTimerOrInterval(timeoutOrIntervalId: ReturnType<typeof setTimeout> | undefined): void {
  if (typeof timeoutOrIntervalId === "object" && "unref" in timeoutOrIntervalId) {
    (timeoutOrIntervalId as { unref: () => ReturnType<typeof setTimeout> }).unref();
  }
}
