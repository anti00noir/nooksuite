import fs from 'node:fs';

export async function connect(url = 'http://127.0.0.1:9222/json/list', pick = 0) {
  const list = await (await fetch(url)).json();
  const target = typeof pick === 'number' ? list[pick] : pick;
  if (!target) throw new Error('No CDP target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
      return;
    }
    if (message.method) {
      for (const listener of listeners) listener(message);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const evaluate = async (expression, awaitPromise = true, contextId) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
      ...(contextId ? { contextId } : {}),
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text,
      );
    }
    return result.result.value;
  };

  const screenshot = async (file, { width, height, scale = 2, fullPage = false } = {}) => {
    if (width && height) {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile: false,
      });
    }
    if (fullPage) {
      const metrics = await send('Page.getLayoutMetrics');
      const size = metrics.cssContentSize || metrics.contentSize;
      await send('Emulation.setDeviceMetricsOverride', {
        width: Math.ceil(size.width),
        height: Math.ceil(size.height),
        deviceScaleFactor: scale,
        mobile: false,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      fromSurface: true,
    });
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return file;
  };

  const resetMetrics = () => send('Emulation.clearDeviceMetricsOverride');

  return { send, on, evaluate, screenshot, resetMetrics, close: () => ws.close() };
}
