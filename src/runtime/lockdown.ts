const BLOCKED_GLOBALS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "WebTransport",
  "EventSource",
  "BroadcastChannel",
  "importScripts",
  "Worker",
  "SharedWorker",
  "ServiceWorker",
  "indexedDB",
  "caches",
  "cookieStore",
  "localStorage",
  "sessionStorage",
  "postMessage",
  "setTimeout",
  "setInterval",
];

const BLOCKED_NAVIGATOR_KEYS = [
  "sendBeacon",
  "locks",
  "storage",
  "serviceWorker",
  "usb",
  "hid",
  "serial",
  "bluetooth",
  "credentials",
  "clipboard",
];

function sealUndefined(target: object, key: string) {
  try {
    const desc = Object.getOwnPropertyDescriptor(target, key);
    if (desc && desc.configurable === false) {
      if (desc.writable) {
        (target as Record<string, unknown>)[key] = undefined;
      }
      return;
    }
    Object.defineProperty(target, key, {
      value: undefined,
      writable: false,
      configurable: false,
      enumerable: false,
    });
  } catch {
    try {
      (target as Record<string, unknown>)[key] = undefined;
    } catch {
      // ignore non-writable non-configurable host properties
    }
  }
}

function lockPrototypeChain(root: unknown, keys: readonly string[]) {
  let cur = root;
  const visited = new Set<unknown>();
  while (cur && (typeof cur === "object" || typeof cur === "function") && cur !== Object.prototype && !visited.has(cur)) {
    visited.add(cur);
    for (const key of keys) {
      if (cur === root || Object.prototype.hasOwnProperty.call(cur, key)) {
        sealUndefined(cur as object, key);
      }
    }
    cur = Object.getPrototypeOf(cur);
  }
}

/**
 * Hardens a Worker global scope against prototype-walk (`Object.getPrototypeOf(self).fetch`),
 * `delete self.fetch` restoration, forged `postMessage`, network/storage egress, and prototype pollution.
 *
 * NOTE: Capture `self.postMessage.bind(self)` in a private closure BEFORE calling `lockdown(self)`.
 */
export function lockdown(scope: Record<string, unknown>) {
  lockPrototypeChain(scope, BLOCKED_GLOBALS);

  if (scope.navigator && typeof scope.navigator === "object") {
    lockPrototypeChain(scope.navigator, BLOCKED_NAVIGATOR_KEYS);
  }

  for (const proto of [
    Object.prototype,
    Array.prototype,
    String.prototype,
    Number.prototype,
    Boolean.prototype,
    RegExp.prototype,
    Function.prototype,
  ]) {
    try {
      Object.freeze(proto);
    } catch {
      // ignore environments that disallow freezing a builtin prototype
    }
  }
}
