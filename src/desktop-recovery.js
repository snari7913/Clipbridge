export async function withTimeout(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function needsReconnect({ channelState, socketConnected, elapsedMs }) {
  return elapsedMs > 60_000 || channelState !== 'joined' || !socketConnected;
}

export function validClipboardPayload(payload) {
  return typeof payload?.id === 'string' && payload.id.length > 0 && payload.id.length <= 100
    && typeof payload.deviceId === 'string' && payload.deviceId.length > 0
    && typeof payload.text === 'string' && payload.text.length > 0
    && new TextEncoder().encode(payload.text).length <= 1_000_000;
}
