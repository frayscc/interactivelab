// Run the spike server first. Examples:
// node scripts/rendering-spike/optics-load.mjs baseline D baseline-20mbps D-20mbps
// node scripts/rendering-spike/optics-load.mjs Dplus Dplus-20mbps
// Every trial launches a separate temporary profile. No application code is patched.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import sharp from "sharp";

const port = Number(process.env.LOAD_PORT ?? 5176);
assert.ok([5176, 5178].includes(port));
const origin = "http://localhost:" + port;
const output = process.env.LOAD_DIR ?? "docs/rendering-evidence/optics";
const hybrid = "&wear=D&hybrid=D";
const profiles = {
  baseline: { query: "" },
  "baseline-20mbps": { query: "", simulated: true },
  D: { query: hybrid },
  "D-20mbps": { query: hybrid, simulated: true },
  Dplus: { query: hybrid + "&optics=1" },
  "Dplus-20mbps": { query: hybrid + "&optics=1", simulated: true },
};
const args = process.argv.slice(2);
const viewport = { width: 1440, height: 900 };
const width = 480,
  height = 300;
const crops = {
  battery: [64, 151, 124, 193],
  yoke: [169, 167, 279, 209],
  gong: [306, 143, 390, 198],
};
const round = (n) => Math.round(n * 10) / 10;
const median = (a) => {
  const b = [...a].sort((x, y) => x - y);
  return round((b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2);
};
const settings = {
  offline: false,
  latency: 50,
  downloadThroughput: 20_000_000 / 8,
  uploadThroughput: 20_000_000 / 8,
};
const kind = (url) => {
  const path = new URL(url).pathname;
  if (path.endsWith(".glb")) return "glb";
  if (
    /\.(?:exr|png|jpe?g|webp|hdr|bin|json|ktx2|avif|dds|lut|gltf|basis)$/i.test(
      path,
    )
  )
    return "externalAssets";
  return "app";
};
// Observe the page's normal ready marker. The overlay can still hide the WebGL
// canvas for several frames after the model has mounted.
function observeLoader() {
  performance.setResourceTimingBufferSize(2048);
  const marks = (window.loadMarks = {});
  const observer = new MutationObserver(() => {
    const loader = document.querySelector("#loader-overlay.done");
    if (!loader || window.__INTERACTIVE_LAB?.experimentId !== "electric-bell")
      return;
    observer.disconnect();
    marks.ready = performance.now();
    function poll() {
      const d = window.__INTERACTIVE_LAB.getDiagnostics();
      if (!marks.drew && d.drawCalls > 0 && d.triangles > 1000) {
        marks.drew = performance.now();
        marks.diagnostics = d;
      }
      if (!marks.hidden && getComputedStyle(loader).visibility === "hidden")
        marks.hidden = performance.now();
      if (!marks.hidden || !marks.drew) requestAnimationFrame(poll);
    }
    requestAnimationFrame(poll);
  });
  observer.observe(document, {
    attributes: true,
    attributeFilter: ["class"],
    subtree: true,
  });
}
// Actual compositor images, not WebGL submission timestamps. Correlation
// rejects the blank loading card; relative contrast measures the fade-in.
async function inspect(frames, reference, timeOrigin, ready) {
  const decode = async (img) => {
    // Some headless builds clip the bottom of the compositor surface. Match
    // by width without moving rows inside the three component rectangles.
    const data = await sharp(img).resize(width).greyscale().raw().toBuffer();
    assert.ok(
      data.length >= width * Math.max(...Object.values(crops).map((r) => r[3])),
    );
    return data;
  };
  const ref = await decode(reference);
  const regions = Object.entries(crops).map(([id, [x, y, r, b]]) => {
    const indices = [];
    for (let j = y; j < b; j++)
      for (let i = x; i < r; i++) indices.push(j * width + i);
    const mean = indices.reduce((acc, i) => acc + ref[i], 0) / indices.length;
    const sum = indices.reduce((acc, i) => acc + (ref[i] - mean) ** 2, 0);
    assert.ok(
      Math.sqrt(sum / indices.length) > 12,
      "Low reference contrast in " + id,
    );
    return { id, indices, mean, sum };
  });
  const stats = [];
  for (const f of frames) {
    const time = round(f.time * 1000 - timeOrigin);
    if (time < ready - 250) continue;
    const gray = await decode(Buffer.from(f.data, "base64"));
    const scores = {};
    for (const { id, indices, mean, sum } of regions) {
      let mu = 0,
        s = 0,
        t = 0;
      for (const i of indices) {
        mu += gray[i];
        s += gray[i] * gray[i];
        t += gray[i] * (ref[i] - mean);
      }
      const variance = Math.max(0, s - (mu * mu) / indices.length);
      scores[id] = {
        correlation: +(t / (Math.sqrt(variance * sum) || 1)).toFixed(3),
        contrast: +Math.sqrt(variance / sum).toFixed(3),
      };
    }
    stats.push({ time, scores });
  }
  const matches = (row, c) =>
    Object.values(row.scores).every(
      (x) => x.correlation >= 0.8 && x.contrast >= c,
    );
  const first = stats.findIndex((row) => matches(row, 0.1));
  const clear = stats.findIndex((row) => matches(row, 0.95));
  assert.ok(
    first >= 0 && clear >= first,
    "Missing visual samples " + JSON.stringify(stats.slice(-3)),
  );
  return {
    firstVisible: stats[first].time,
    nearFullContrast: stats[clear].time,
    previousSample: stats[first - 1]?.time ?? null,
    visualSamples: stats.slice(Math.max(0, first - 1), clear + 2),
  };
}
async function trial(url, simulated) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: [
      "--window-size=1440,900",
      "--use-angle=metal",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
    ],
  });
  try {
    const page = await browser.newPage({
      viewport,
      deviceScaleFactor: 1,
      serviceWorkers: "block",
    });
    await page.routeWebSocket("ws://localhost:" + port + "/**", () => {});
    const cdp = await page.context().newCDPSession(page);
    const requests = new Map(),
      frames = [],
      errors = [];
    let ignored = 0;
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(observeLoader);
    await cdp.send("Page.enable");
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    if (simulated) await cdp.send("Network.emulateNetworkConditions", settings);
    cdp.on("Network.requestWillBeSent", (e) => {
      const uri = new URL(e.request.url);
      if (!/^https?:$/.test(uri.protocol)) {
        ignored++;
        return;
      }
      if (uri.origin !== origin) errors.push("Unexpected origin " + uri.origin);
      requests.set(e.requestId, {
        path: uri.pathname + uri.search,
        kind: kind(uri.href),
        type: e.type,
        since: e.timestamp,
        wallTime: e.wallTime,
        bodyBytes: 0,
      });
    });
    cdp.on("Network.requestServedFromCache", (e) => {
      if (requests.has(e.requestId))
        errors.push("Cache hit " + requests.get(e.requestId).path);
    });
    cdp.on("Network.responseReceived", (e) => {
      const item = requests.get(e.requestId);
      if (!item) return;
      const r = e.response;
      if (r.status !== 200 || r.fromDiskCache || r.fromServiceWorker)
        errors.push(r.status + " " + item.path);
      Object.assign(item, {
        status: r.status,
        protocol: r.protocol,
        contentEncoding:
          r.headers["Content-Encoding"] ??
          r.headers["content-encoding"] ??
          "identity",
      });
    });
    cdp.on("Network.dataReceived", (e) => {
      const item = requests.get(e.requestId);
      if (item) item.bodyBytes += e.dataLength;
    });
    cdp.on("Network.loadingFinished", (e) => {
      const item = requests.get(e.requestId);
      if (item) {
        item.wireBytes = e.encodedDataLength;
        item.finish = e.timestamp;
      }
    });
    cdp.on("Network.loadingFailed", (e) => {
      if (requests.has(e.requestId))
        errors.push(e.errorText + " " + requests.get(e.requestId).path);
    });
    cdp.on("Page.screencastFrame", (e) => {
      cdp
        .send("Page.screencastFrameAck", { sessionId: e.sessionId })
        .catch(() => {});
      if (e.metadata.timestamp)
        frames.push({ data: e.data, time: e.metadata.timestamp });
      if (frames.length > 300) frames.shift();
    });
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 92,
      maxWidth: width,
      maxHeight: height,
      everyNthFrame: 1,
    });
    await page.goto(url, { waitUntil: "commit", timeout: 120000 });
    await page.waitForFunction(
      () => window.loadMarks?.hidden && window.loadMarks?.drew,
      undefined,
      {
        timeout: 150000,
      },
    );
    await page.waitForTimeout(550);
    await cdp.send("Page.stopScreencast");
    const reference = await page.screenshot();
    const meta = await page.evaluate(() => {
      const gl = document.querySelector("#webgl-canvas").getContext("webgl2");
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        marks: window.loadMarks,
        timeOrigin: performance.timeOrigin,
        observedUntil: performance.now(),
        device: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        mode: window.hybridAudit?.mode ?? "baseline",
        optics: window.hybridAudit?.optics,
        entries: [
          ...performance.getEntriesByType("navigation"),
          ...performance.getEntriesByType("resource"),
        ]
          .filter((e) => e.name.startsWith(location.origin + "/"))
          .map((e) => ({
            name: e.name,
            transferSize: e.transferSize,
            encodedBodySize: e.encodedBodySize,
          })),
      };
    });
    const { firstVisible, nearFullContrast, previousSample, visualSamples } =
      await inspect(frames, reference, meta.timeOrigin, meta.marks.ready);
    const resources = [...requests.values()].map((item) => {
      const { wallTime, since, finish, ...r } = item;
      const timing = meta.entries.find((e) => e.name === origin + item.path);
      if (!finish || !r.wireBytes || !timing?.encodedBodySize)
        errors.push("Incomplete " + item.path);
      if (
        r.contentEncoding === "identity" &&
        r.bodyBytes !== timing?.encodedBodySize
      )
        errors.push("Body byte mismatch " + item.path);
      return {
        ...r,
        startMs: round(wallTime * 1000 - meta.timeOrigin),
        endMs: round(
          wallTime * 1000 - meta.timeOrigin + (finish - since) * 1000,
        ),
        encodedBodyBytes: timing?.encodedBodySize,
        resourceTimingTransferBytes: timing?.transferSize,
      };
    });
    const totals = Object.fromEntries(
      ["glb", "externalAssets", "app", "all"].map((group) => {
        const entries = resources.filter(
          (r) => group === "all" || r.kind === group,
        );
        const sum = (k) => entries.reduce((acc, r) => acc + (r[k] ?? 0), 0);
        return [
          group,
          {
            count: entries.length,
            wireBytes: sum("wireBytes"),
            decodedBodyBytes: sum("bodyBytes"),
            encodedBodyBytes: sum("encodedBodyBytes"),
          },
        ];
      }),
    );
    const glb = resources.filter((r) => r.kind === "glb");
    assert.equal(glb.length, 1);
    assert.equal(meta.mode, url.includes("hybrid=D") ? "D" : "baseline");
    assert.equal(
      Boolean(meta.optics?.length),
      url.includes("optics=1"),
      "Wrong optics variant",
    );
    if (meta.optics) {
      const extra = resources.filter(
        (r) => r.path.includes("/optics/") && r.path.endsWith(".exr"),
      );
      assert.equal(
        extra.length,
        meta.optics.length,
        "Missing local reflection field",
      );
    }
    const timesMs = {
      glbStart: glb[0].startMs,
      glbEnd: glb[0].endMs,
      ready: round(meta.marks.ready),
      firstVisible,
      nearFullContrast,
      firstDiagnostics: round(meta.marks.drew),
      overlayHidden: round(meta.marks.hidden),
      lastHttpEnd: Math.max(...resources.map((r) => r.endMs)),
      observedUntil: round(meta.observedUntil),
    };
    assert.ok(
      firstVisible >= timesMs.ready,
      "Compositor timestamp predates model",
    );
    assert.ok(
      timesMs.glbEnd < timesMs.ready + 10,
      "Model reported ready before transfer",
    );
    assert.deepEqual(errors, []);
    return {
      browser: browser.version(),
      device: meta.device,
      mode: meta.mode,
      optics: meta.optics,
      timesMs,
      totals,
      diagnostics: meta.marks.diagnostics,
      previousSample,
      visualSamples,
      excludedNonHttpRequests: ignored,
      resources,
      errors,
    };
  } finally {
    await browser.close();
  }
}
await mkdir(output, { recursive: true });
for (const id of args.length ? args : ["baseline", "D", "D-20mbps"]) {
  const cfg = profiles[id];
  assert.ok(cfg, "Unknown profile " + id);
  const url = origin + "/?exp=electric-bell" + cfg.query;
  const n = Number(process.env.LOAD_TRIALS ?? (cfg.simulated ? 1 : 3));
  assert.ok(Number.isInteger(n) && n > 0);
  const samples = [];
  for (let i = 0; i < n; i++) {
    const sample = await trial(url, cfg.simulated);
    samples.push(sample);
    console.log(id, i + 1, sample.timesMs, sample.totals);
  }
  const timings = Object.fromEntries(
    Object.keys(samples[0].timesMs).map((k) => [
      k,
      median(samples.map((s) => s.timesMs[k])),
    ]),
  );
  const file = {
    id,
    url,
    viewport,
    network: cfg.simulated
      ? {
          simulation:
            "Chrome DevTools Protocol Network.emulateNetworkConditions",
          ...settings,
        }
      : "unthrottled localhost",
    scope:
      "Local Vite development page only. Each navigation uses a new Chrome profile with cache and service workers disabled. No production server, WAN, or cold server simulation.",
    bytes:
      "CDP loadingFinished.encodedDataLength counts HTTP responses including received headers. Resource Timing encodedBodySize reports encoded payload. Excludes browser-internal blob/data URLs and WebSocket hot reloads.",
    timings:
      "Milliseconds since navigation. Ready is the loader.done mutation after mounting. FirstVisible and nearFullContrast are the first observed CDP compositor frames where all three crops correlate with the settled page by at least 0.8 and retain 10% and 95% of its luminance contrast. Timestamps can skip frames. Not physical display latency.",
    compositor: { width, height, crops },
    medianMs: timings,
    samples,
  };
  await writeFile(
    output + "/load-" + id + ".json",
    JSON.stringify(file, null, 2) + "\n",
  );
}
