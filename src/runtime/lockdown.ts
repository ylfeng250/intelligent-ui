const BLOCKED = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "BroadcastChannel",
  "importScripts",
  "Worker",
  "SharedWorker",
  "indexedDB",
  "caches",
  "localStorage",
  "sessionStorage",
];

export function lockdown(scope: Record<string, unknown>) {
  for (const key of BLOCKED) {
    try {
      scope[key] = undefined;
    } catch {
      // ignore frozen props
    }
  }
  try {
    scope.setTimeout = undefined;
    scope.setInterval = undefined;
  } catch {
    // ignore
  }
  try {
    if (scope.navigator && typeof scope.navigator === "object") {
      (scope.navigator as Record<string, unknown>).sendBeacon = undefined;
    }
  } catch {
    // ignore
  }
  // Freeze core prototypes to prevent prototype pollution across re-evaluations
  for (const proto of [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype]) {
    try {
      Object.freeze(proto);
    } catch {
      // ignore
    }
  }
}
