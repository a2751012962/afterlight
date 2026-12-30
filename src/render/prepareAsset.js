// A restricted WebView may block a worker or never deliver its result.
// Returning undefined selects the same deterministic builder on the main thread.
export async function prepareAsset(start, timeout = 4000) {
  if (typeof Worker === 'undefined') return;
  let worker, timer;
  try {
    worker = start();
    return await new Promise(resolve => {
      timer = setTimeout(resolve, timeout);
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => { e.preventDefault(); resolve(); };
      worker.onmessageerror = () => resolve();
    });
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    worker?.terminate();
  }
}
