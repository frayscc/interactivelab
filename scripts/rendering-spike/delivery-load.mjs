// Measure the real bell page, including the loading overlay and progressive replacement.
// Each cold run launches a new Chrome profile. Revisit opens another tab in the same
// context, without a reload, disabled HTTP cache or injected application changes.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import sharp from "sharp";

const { positionals: ids, values: flags } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string", default: "1" },
    slow: { type: "boolean" },
    revisit: { type: "boolean" },
    help: { type: "boolean" },
  },
});
const variants = ["old", "quality-direct", "quality", "compact-direct", "compact"];
if (flags.help || ids.length === 0) {
  console.log(
    "node scripts/rendering-spike/delivery-load.mjs " +
      variants.join(" ") +
      " [--runs=1] [--slow] [--revisit]",
  );
  console.log(
    "Choose any subset. --slow sets CDP 20 Mbps / 50 ms. --revisit records a second navigation in the same context.",
  );
  process.exit(0);
}
const runs = Number(flags.runs);
assert.ok(Number.isSafeInteger(runs) && runs > 0);
for (const id of ids) assert.ok(variants.includes(id), "Unknown case " + id);
const port = Number(process.env.LOAD_PORT ?? 5178);
assert.ok([5176, 5178].includes(port));
const origin = "http://localhost:" + port;
const out = process.env.LOAD_DIR ?? "docs/rendering-evidence/delivery";
const viewport = { width: 1440, height: 900 };
const throttle = {
  offline: false,
  latency: 50,
  downloadThroughput: 20_000_000 / 8,
  uploadThroughput: 20_000_000 / 8,
};
const width = 480,
  height = 300;
const crops = { battery: [64, 151, 124, 193], yoke: [169, 167, 279, 209], gong: [306, 143, 390, 198] };
const round = (value) => Math.round(value * 10) / 10;
const median = (values, digits = 1) => {
  const a = [...values].sort((x, y) => x - y);
  return +((a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2).toFixed(digits);
};
function observeLoader() {
  performance.setResourceTimingBufferSize(4096);
  const marks = (window.loadMarks = {});
  const observer = new MutationObserver(() => {
    const loader = document.querySelector("#loader-overlay.done");
    if (!loader) return;
    observer.disconnect();
    marks.mounted = performance.now();
    function poll() {
      if (!marks.hidden && getComputedStyle(loader).visibility === "hidden") marks.hidden = performance.now();
      if (!marks.hidden) requestAnimationFrame(poll);
    }
    requestAnimationFrame(poll);
  });
  observer.observe(document, { attributes: true, attributeFilter: ["class"], subtree: true });
}

// Capture timestamps come from the compositor. The same settled frame is used
// to identify the first bell pixels and to confirm the final material appearance.
// Mask pixels moving in the last seven frames (e.g. current and vibration).
async function inspect(frames, timeOrigin, ready, hd) {
  const screen = frames
    .map((f) => ({ ms: round(f.timestamp * 1000 - timeOrigin), data: f.data }))
    .filter((f) => f.ms >= ready - 300);
  assert.ok(screen.length >= 7, "Insufficient compositor samples");
  const decode = async (f) => {
    const { data, info } = await sharp(f.data)
      .resize(width)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.ok(info.channels === 3 && info.height >= 209, "Unexpected viewport");
    return data;
  };
  const tail = await Promise.all(screen.slice(-7).map(decode));
  const ref = tail.at(-1);
  const gray = (p, i) => (54 * p[i] + 183 * p[i + 1] + 19 * p[i + 2]) / 256;
  const masks = Object.entries(crops).map(([name, [l, t, r, b]]) => {
    const indices = [];
    for (let y = t; y < b; y++)
      for (let x = l; x < r; x++) {
        const i = (y * width + x) * 3;
        if (
          tail.every(
            (p) =>
              Math.max(
                Math.abs(p[i] - ref[i]),
                Math.abs(p[i + 1] - ref[i + 1]),
                Math.abs(p[i + 2] - ref[i + 2]),
              ) <= 10,
          )
        )
          indices.push(i);
      }
    const n = indices.length;
    const mean = indices.reduce((a, i) => a + gray(ref, i), 0) / n;
    const sum = indices.reduce((a, i) => a + (gray(ref, i) - mean) ** 2, 0);
    assert.ok(n > (r - l) * (b - t) * 0.45 && Math.sqrt(sum / n) > 12, "Unstable or blank " + name);
    return { name, indices, n, mean, sum };
  });
  function compare(image, region) {
    const { indices, n, mean, sum } = region;
    let total = 0,
      square = 0,
      cross = 0,
      error = 0;
    for (const i of indices) {
      const value = gray(image, i);
      total += value;
      square += value * value;
      cross += value * (gray(ref, i) - mean);
      error +=
        Math.abs(image[i] - ref[i]) +
        Math.abs(image[i + 1] - ref[i + 1]) +
        Math.abs(image[i + 2] - ref[i + 2]);
    }
    const variance = Math.max(0, square - (total * total) / n);
    return {
      correlation: +(cross / (Math.sqrt(variance * sum) || 1)).toFixed(3),
      contrast: +Math.sqrt(variance / sum).toFixed(3),
      rgbMae: +(error / n / 3).toFixed(3),
    };
  }
  const rows = [];
  for (let i = 0; i < screen.length; i++) {
    const f = screen[i];
    // During a long preview, keep sampling around both transitions. The rest
    // of the preview adds no timing information once it has been identified.
    if (rows.some((row) => row.visible) && f.ms < hd - 500 && f.ms > ready + 2000) continue;
    const image = await decode(f);
    const scores = Object.fromEntries(masks.map((r) => [r.name, compare(image, r)]));
    const parts = Object.values(scores);
    rows.push({
      ms: f.ms,
      scores,
      visible: parts.every((p) => p.correlation >= 0.8 && p.contrast >= 0.1),
      // The vibrating gong has a little more temporal variation than the
      // stationary battery and yoke. The latter distinguish preview and HD
      // even when the two look very similar in a composited thumbnail.
      close: Object.entries(scores).every(
        ([name, p]) =>
          p.correlation >= 0.95 &&
          p.contrast >= 0.95 &&
          p.contrast <= 1.05 &&
          p.rgbMae <= (name === "gong" ? 3 : 1),
      ),
    });
  }
  const first = rows.findIndex((row) => row.visible);
  const full = rows.findIndex((row, i) => row.ms >= hd && row.close && rows[i + 1]?.close);
  assert.ok(
    first >= 0 && full >= first,
    "No confirmed full-quality frame: " + JSON.stringify(rows.slice(-3)),
  );
  const firstVisible = rows[first].ms,
    hdVisible = rows[full].ms;
  assert.ok(firstVisible >= ready - 1, "First visible sample predates mounting");
  const pre = rows.findLastIndex((row) => row.ms < hd);
  const evidence = rows.filter(
    (_, i) => Math.abs(i - first) <= 1 || Math.abs(i - full) <= 1 || i === pre || i === rows.length - 1,
  );
  return {
    firstVisible,
    hdVisible,
    visual: {
      stablePixels: Object.fromEntries(masks.map((m) => [m.name, m.n])),
      samples: screen.length,
      alreadyCloseBeforeHd: rows.some((row) => row.ms < hd && row.close),
      evidence,
    },
  };
}

function monitor(cdp, errors) {
  const requests = new Map(),
    extra = new Map();
  let internal = 0;
  cdp.on("Network.requestWillBeSent", (e) => {
    const url = new URL(e.request.url);
    if (!/^https?:$/.test(url.protocol)) {
      internal++;
      return;
    }
    if (url.origin !== origin) errors.push("Unexpected request origin " + url.origin);
    if (e.redirectResponse) errors.push("Unexpected redirect " + url.href);
    const kind = /\.glb($|\.)/.test(url.pathname)
      ? "glb"
      : ["Document", "Stylesheet", "Script", "Font"].includes(e.type)
        ? "app"
        : "asset";
    requests.set(e.requestId, {
      path: url.pathname + url.search,
      kind,
      start: e.timestamp,
      wall: e.wallTime,
      parts: [],
      bodyBytes: 0,
    });
  });
  cdp.on("Network.responseReceivedExtraInfo", (e) => {
    extra.set(e.requestId, {
      status: e.statusCode,
      headers: e.headersText && Buffer.byteLength(e.headersText),
    });
  });
  cdp.on("Network.requestServedFromCache", (e) => {
    const r = requests.get(e.requestId);
    if (r) r.cached = true;
  });
  cdp.on("Network.responseReceived", (e) => {
    const r = requests.get(e.requestId);
    if (!r) return;
    const res = e.response;
    r.status = res.status;
    r.disk = res.fromDiskCache;
    if (res.fromServiceWorker) errors.push("Service worker " + r.path);
    r.encoding = res.headers["Content-Encoding"] ?? res.headers["content-encoding"] ?? "identity";
    r.cacheControl = res.headers["Cache-Control"] ?? res.headers["cache-control"] ?? null;
    r.parts.push([e.timestamp, Math.max(0, res.encodedDataLength)]);
  });
  cdp.on("Network.dataReceived", (e) => {
    const r = requests.get(e.requestId);
    if (!r) return;
    r.bodyBytes += e.dataLength;
    r.parts.push([e.timestamp, e.encodedDataLength]);
  });
  cdp.on("Network.loadingFinished", (e) => {
    const r = requests.get(e.requestId);
    if (!r) return;
    r.end = e.timestamp;
    r.encoded = e.encodedDataLength;
  });
  cdp.on("Network.loadingFailed", (e) => {
    const r = requests.get(e.requestId);
    if (r) errors.push(e.errorText + " " + r.path);
  });

  return (meta, firstVisible, hdVisible) => {
    const resources = [];
    for (const [requestId, r] of requests) {
      const info = extra.get(requestId);
      const status = info?.status ?? r.status;
      assert.ok([200, 206, 304].includes(status) && r.end, "Incomplete " + r.path + " " + status);
      const source = status === 304 ? "revalidated" : r.disk ? "disk" : r.cached ? "memory" : "network";
      const wireBytes = source === "network" ? r.encoded : status === 304 ? (info?.headers ?? r.encoded) : 0;
      const startMs = round(r.wall * 1000 - meta.timeOrigin);
      const ms = (t) => round(startMs + (t - r.start) * 1000);
      const endMs = ms(r.end);
      const partsBefore = (limit) => r.parts.reduce((n, [t, bytes]) => n + (ms(t) <= limit ? bytes : 0), 0);
      // Count only events reported by the cutoff, not the eventual size of
      // a file still in flight. Expose both bounds for those transfers.
      const at = (limit) => (endMs <= limit ? wireBytes : Math.min(wireBytes, partsBefore(limit)));
      resources.push({
        path: r.path,
        kind: r.kind,
        startMs,
        endMs,
        status,
        source,
        cacheControl: r.cacheControl,
        encoding: r.encoding,
        decodedBytes: r.bodyBytes,
        wireBytes,
        bytesAtFirstVisible: at(firstVisible),
        bytesAtHdVisible: at(hdVisible),
      });
    }
    const summary = (items) => ({
      count: items.length,
      wireBytes: items.reduce((s, r) => s + r.wireBytes, 0),
      decodedBytes: items.reduce((s, r) => s + r.decodedBytes, 0),
    });
    const atFirst = resources.filter((r) => r.startMs <= firstVisible);
    const complete = atFirst.filter((r) => r.endMs <= firstVisible);
    const finished = summary(complete);
    const firstScreen = {
      complete: finished,
      inFlight: atFirst.length - complete.length,
      observedBytes: atFirst.reduce((s, r) => s + r.bytesAtFirstVisible, 0),
      upperBoundBytes: summary(atFirst).wireBytes,
    };
    const overall = summary(resources);
    const progressive = meta.audit?.tier && !meta.audit.direct;
    // Classify by actual request, independently of compositor timing. A fast
    // connection may already have downloaded HD data under the loading fade.
    const later = (r) => progressive && /\/delivery\/(?:quality|compact)(?:\.patch|\/)/.test(r.path);
    const startup = summary(resources.filter((r) => !later(r)));
    const upgrade = summary(resources.filter(later));
    const byKind = {};
    for (const kind of ["glb", "asset", "app"])
      byKind[kind] = summary(resources.filter((r) => r.kind === kind));
    const bySource = {};
    for (const source of ["network", "revalidated", "disk", "memory"])
      bySource[source] = summary(resources.filter((r) => r.source === source));
    const lastHttpEnd = Math.max(...resources.map((r) => r.endMs));
    const httpSpanMs = lastHttpEnd - Math.min(...resources.map((r) => r.startMs));
    return {
      overall,
      startup,
      upgrade,
      byKind,
      bySource,
      firstScreen,
      lastHttpEnd,
      bytesAtHdVisible: resources.reduce((s, r) => s + r.bytesAtHdVisible, 0),
      effectiveMbps: +((overall.wireBytes * 8) / 1000 / Math.max(0.1, httpSpanMs)).toFixed(4),
      excludedNonHttp: internal,
      resources,
    };
  };
}

async function visit(context, profile, cold) {
  const { url, tier, direct } = profile;
  const page = await context.newPage();
  try {
    await page.routeWebSocket("ws://localhost:" + port + "/**", () => {});
    const cdp = await context.newCDPSession(page);
    const frames = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (e) => {
      if (e.type() === "error") errors.push(e.text());
    });
    await page.addInitScript(observeLoader);
    await cdp.send("Page.enable");
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    if (flags.slow) await cdp.send("Network.emulateNetworkConditions", throttle);
    const report = monitor(cdp, errors);
    cdp.on("Page.screencastFrame", (e) => {
      cdp.send("Page.screencastFrameAck", { sessionId: e.sessionId }).catch(() => {});
      if (e.metadata.timestamp)
        frames.push({ timestamp: e.metadata.timestamp, data: Buffer.from(e.data, "base64") });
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
      (needsAudit) => {
        const a = window.deliveryAudit;
        if (a?.error) return true;
        return (
          window.__INTERACTIVE_LAB?.experimentId === "electric-bell" &&
          window.loadMarks?.hidden > 0 &&
          (!needsAudit || (a?.readyMs > 0 && a?.hdMs > 0))
        );
      },
      Boolean(tier),
      { timeout: 180000 },
    );
    await page.waitForTimeout(950);
    await cdp.send("Page.stopScreencast");
    const meta = await page.evaluate(() => {
      const gl = document.querySelector("#webgl-canvas").getContext("webgl2");
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      const a = window.deliveryAudit;
      return {
        timeOrigin: performance.timeOrigin,
        marks: window.loadMarks,
        observedUntil: performance.now(),
        device: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        diagnostics: window.__INTERACTIVE_LAB?.getDiagnostics(),
        hybrid: window.hybridAudit?.mode,
        audit: a && {
          tier: a.tier,
          direct: a.direct,
          readyMs: a.readyMs,
          hdMs: a.hdMs,
          downloadStart: a.downloadStart,
          assetsMs: a.assetsMs,
          commitMs: a.commitMs,
          commitCPU: a.commitCPU,
          upgraded: a.upgraded,
          swaps: a.swaps,
          previewFrames: a.previewFrames,
          error: a.error ? String(a.error) : null,
        },
      };
    });
    if (meta.audit?.error) errors.push(meta.audit.error);
    assert.deepEqual(errors, []);
    assert.equal(meta.hybrid, "D");
    assert.ok(meta.diagnostics.triangles > 1000);
    if (tier) {
      assert.equal(meta.audit.tier, tier);
      assert.equal(meta.audit.direct, direct);
    }
    const mounted = round(meta.marks.mounted);
    const ready = tier ? round(meta.audit.readyMs) : mounted;
    const hd = tier ? round(meta.audit.hdMs) : mounted;
    const { firstVisible, hdVisible, visual } = await inspect(frames, meta.timeOrigin, mounted, hd);
    const network = report(meta, firstVisible, hdVisible);
    assert.deepEqual(errors, []);
    const model = network.resources.filter((r) => r.kind === "glb");
    assert.equal(model.length, 1);
    if (tier) {
      assert.ok(model[0].path.includes("/delivery/" + (direct ? tier : "preview") + ".glb"), "Wrong GLB");
      assert.equal(network.upgrade.count > 0, !direct, "Unexpected delivery path");
      assert.equal(meta.audit.swaps, direct ? 0 : 1);
    }
    const preview = tier && !direct && firstVisible < hd;
    const timesMs = {
      mounted,
      ready,
      firstVisible,
      hd,
      hdVisible,
      visiblePreviewWait: preview ? round(hdVisible - firstVisible) : 0,
      firstToHd: round(hdVisible - firstVisible),
      overlayHidden: round(meta.marks.hidden),
      lastHttpEnd: network.lastHttpEnd,
      observedUntil: round(meta.observedUntil),
    };
    return {
      browser: (await cdp.send("Browser.getVersion")).product,
      device: meta.device,
      cold,
      timesMs,
      previewShown: Boolean(preview),
      audit: meta.audit,
      diagnostics: meta.diagnostics,
      visual,
      network,
      errors,
    };
  } finally {
    await page.close();
  }
}

function summarize(samples) {
  const med = (fn) => median(samples.map(fn));
  return {
    count: samples.length,
    timesMs: Object.fromEntries(Object.keys(samples[0].timesMs).map((k) => [k, med((s) => s.timesMs[k])])),
    firstScreenBytes: med((s) => s.network.firstScreen.observedBytes),
    startupBytes: med((s) => s.network.startup.wireBytes),
    upgradeBytes: med((s) => s.network.upgrade.wireBytes),
    wireBytes: med((s) => s.network.overall.wireBytes),
    effectiveMbps: median(samples.map((s) => s.network.effectiveMbps), 4),
  };
}
await mkdir(out, { recursive: true });
for (const id of ids) {
  const tier = id === "old" ? null : id.split("-")[0];
  const direct = id.endsWith("-direct");
  const url =
    origin +
    "/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun" +
    (tier ? "&delivery=" + tier + (direct ? "&direct" : "") : "");
  const profile = { id, tier, direct, url };
  const samples = [],
    revisits = [];
  for (let i = 0; i < runs; i++) {
    // An empty userDataDir creates an isolated temporary *regular* Chrome
    // profile. Off-the-record contexts can skip large cached GLB/patch bodies.
    const context = await chromium.launchPersistentContext("", {
      viewport,
      deviceScaleFactor: 1,
      serviceWorkers: "block",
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
      for (const cold of flags.revisit ? [true, false] : [true]) {
        const s = await visit(context, profile, cold);
        (cold ? samples : revisits).push(s);
        console.log(id, i + 1, cold ? "cold" : "revisit", JSON.stringify(summarize([s])));
      }
    } finally {
      await context.close();
    }
  }
  const result = {
    ...profile,
    viewport,
    network: flags.slow
      ? { simulation: "CDP Network.emulateNetworkConditions", ...throttle }
      : "unthrottled localhost",
    scope:
      "Local preview server. Fresh regular Chrome profile per cold run, optional second navigation in another tab in the same context. HTTP caching enabled, service workers blocked. Not a production or physical display test.",
    bytes:
      "CDP HTTP response bytes including headers. A 304 counts only the revalidation response. Cached bodies, blob URLs and WebSocket traffic are excluded. First screen uses response bytes observed by firstVisible, bounded by completed and started requests. Effective Mbps covers first request to last completion, including gaps. Use wireBytes for transfer totals. It uses CDP loadingFinished.encodedDataLength for network responses. decodedBytes only sums available dataReceived.dataLength events. Missing events yield zero, including WebP consumed as a Blob, so decodedBytes totals may be incomplete and cannot measure transfer size.",
    time: "Milliseconds from navigation. mounted is the loader.done DOM mutation. ready and hd use deliveryAudit, or mounted for old. firstVisible requires correlation >=0.8 and contrast >=10% over each crop. hdVisible requires two consecutive matches after the hd signal, reporting the first. Stable-region RGB MAE <=1/255 for battery and yoke, <=3/255 for vibrating gong, correlation >=0.95 and contrast within 5% of the same final compositor image. Screencast samples can skip frames. visiblePreviewWait only counts an observed progressive preview before hd; firstToHd also includes fade-in on direct loads.",
    compositor: { width, height, crops, format: "JPEG quality 92" },
    median: summarize(samples),
    samples,
    ...(revisits.length ? { revisitMedian: summarize(revisits), revisits } : {}),
  };
  await writeFile(
    out + "/load-" + id + (flags.slow ? "-20mbps" : "") + ".json",
    JSON.stringify(result, null, 2) + "\n",
  );
}
