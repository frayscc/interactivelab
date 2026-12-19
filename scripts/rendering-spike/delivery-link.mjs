// Human review only. The measurements in delivery-load use CDP against :5178.
// This separate loopback origin is intentionally cold on every navigation.
import { createServer, request } from "node:http";
import { performance } from "node:perf_hooks";

const bytesPerMs = 2500;
const latencyMs = 50;
const queue = [];
let timer, prior;
function drain() {
  const now = performance.now();
  // All open tabs share 20 Mbit/s. No credit for idle time.
  let budget = Math.floor(Math.min(25, now - prior) * bytesPerMs);
  prior = now;
  while (budget > 0 && queue.length) {
    const job = queue.shift();
    const { res, body, pos } = job;
    if (res.destroyed) continue;
    const end = Math.min(body.length, pos + Math.min(budget, 8192));
    const bytes = body.subarray(pos, end);
    budget -= bytes.length;
    job.pos = end;
    if (end === body.length) res.end(bytes);
    else if (res.write(bytes)) queue.push(job);
    else res.once("drain", () => enqueue(job));
  }
  if (!queue.length) {
    clearInterval(timer);
    timer = undefined;
  }
}
function enqueue(job) {
  if (job.res.destroyed) return;
  queue.push(job);
  if (!timer) {
    prior = performance.now();
    timer = setInterval(drain, 5);
  }
}

createServer((req, res) => {
  if (
    !["GET", "HEAD"].includes(req.method) ||
    !req.url.startsWith("/") ||
    req.url.startsWith("//")
  ) {
    res.writeHead(400).end();
    return;
  }
  const started = performance.now();
  const upstream = request(
    {
      host: "127.0.0.1",
      port: 5178,
      method: req.method,
      path: req.url,
      headers: {
        "accept-encoding": req.headers["accept-encoding"] ?? "identity",
      },
    },
    (incoming) => {
      const chunks = [];
      incoming.on("data", (chunk) => chunks.push(chunk));
      incoming.on("error", () => res.destroy());
      incoming.on("end", () => {
        const body = Buffer.concat(chunks);
        setTimeout(
          () => {
            if (res.destroyed) return;
            const headers = { "Cache-Control": "no-store" };
            for (const key of [
              "content-type",
              "content-length",
              "content-encoding",
              "vary",
            ])
              if (incoming.headers[key]) headers[key] = incoming.headers[key];
            res.writeHead(incoming.statusCode, headers);
            if (body.length) enqueue({ res, body, pos: 0 });
            else res.end();
          },
          Math.max(0, latencyMs - (performance.now() - started)),
        );
      });
    },
  );
  upstream.on("error", () => {
    if (!res.destroyed)
      res.writeHead(502).end("Start delivery-server.mjs on port 5178.");
  });
  upstream.end();
}).listen(5179, "127.0.0.1", () =>
  console.log("Cold preview http://localhost:5179/ · 20 Mbps shared / 50 ms"),
);
