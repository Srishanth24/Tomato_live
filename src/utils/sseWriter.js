export function createSseWriter(res, { maxBytes, maxEvents, timeoutMs, onClose }) {
  let blocked = false,
    bytes = 0,
    timer,
    closed = false;
  const pending = [];
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    pending.length = 0;
    bytes = 0;
    res.off('drain', drain);
    res.off('close', close);
    onClose?.();
  }
  function disconnect() {
    close();
    res.destroy();
  }
  function write(frame) {
    if (closed || res.destroyed || res.writableEnded) return;
    const size = Buffer.byteLength(frame);
    if (size + bytes + (res.writableLength || 0) > maxBytes || pending.length >= maxEvents)
      return disconnect();
    if (blocked) {
      pending.push(frame);
      bytes += size;
      return;
    }
    // Node owns the frame that made write return false.
    if (!res.write(frame)) {
      blocked = true;
      timer = setTimeout(disconnect, timeoutMs);
      timer.unref?.();
    }
  }
  function drain() {
    if (closed) return;
    clearTimeout(timer);
    blocked = false;
    while (pending.length && !blocked) {
      const frame = pending.shift();
      bytes -= Buffer.byteLength(frame);
      write(frame);
    }
  }
  res.on('drain', drain);
  res.once('close', close);
  return {
    send: (data, event = 'update') => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    close,
    disconnect
  };
}
