/**
 * Tiny server-sent-events hub.  Every authenticated page subscribes to the
 * same channel, which is how an applied change reaches all open tabs instantly.
 */
export function createEventHub() {
  const clients = new Set();

  function add(req, res, meta = {}) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const client = { res, meta, alive: true };
    clients.add(client);
    res.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
    const heartbeat = setInterval(() => {
      if (!client.alive) return;
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        drop(client);
      }
    }, 15_000);
    heartbeat.unref?.();

    const drop = () => {
      if (!client.alive) return;
      client.alive = false;
      clearInterval(heartbeat);
      clients.delete(client);
      try { res.end(); } catch { /* already closed */ }
    };
    req.on('close', drop);
    req.on('aborted', drop);
    res.on('error', drop);
    return drop;
  }

  function send(client, event, data) {
    if (!client.alive) return;
    try {
      client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      client.alive = false;
      clients.delete(client);
    }
  }

  function broadcast(event, data) {
    for (const client of clients) send(client, event, data);
    return clients.size;
  }

  function close() {
    for (const client of clients) {
      client.alive = false;
      try { client.res.end(); } catch { /* ignore */ }
    }
    clients.clear();
  }

  return { add, broadcast, close, count: () => clients.size };
}
