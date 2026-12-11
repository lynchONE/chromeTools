function combineAbortSignals(signals) {
  const list = signals.filter(Boolean);
  if (typeof AbortSignal.any === "function") return AbortSignal.any(list);

  const controller = new AbortController();
  const cleanup = () => {
    for (const signal of list) signal.removeEventListener("abort", onAbort);
  };
  const onAbort = event => {
    cleanup();
    controller.abort(event.target.reason);
  };
  for (const signal of list) {
    if (signal.aborted) {
      cleanup();
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }
  return controller.signal;
}

function requestTimeoutSignal(milliseconds) {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(milliseconds);

  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), milliseconds);
  return controller.signal;
}
