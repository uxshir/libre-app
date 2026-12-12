// SWEETSPOT_RENDER
// Sweetspot widget renderer. Installed widgets download this on every refresh (see widget.js),
// so design changes reach them without pasting again. SWEETSPOT and KEY come from the loader.
const C = {
  ink: "#FFFFFF", sub: "#C9C2DD", mute: "#9C95B2", faint: "#6F6886",
  line: "#E27BFF", dot: "#F4B8FF", band: "#B45CFF",
  pill: "#FFFFFF", inRange: "#7CDB8A", low: "#FF6B81", high: "#C58BFF", grey: "#8E889E",
};
// Background per state: [top-left glow, base]
const BG = {
  in: ["#5A2A9C", "#1A1228"], high: ["#5E2FA8", "#1C1330"], low: ["#7A2448", "#21121E"],
  stale: ["#3A3546", "#17151D"], none: ["#2C2836", "#141218"],
};
const SYMBOL = { fallingFast: "arrow.down", falling: "arrow.down.right", steady: "arrow.right", rising: "arrow.up.right", risingFast: "arrow.up" };
const col = (hex, a = 1) => new Color(hex, a);
const STALE_MIN = 15;

// ---------- data ----------
async function load() {
  const req = new Request(SWEETSPOT + "/api/widget");
  req.headers = { Authorization: "Bearer " + KEY };
  req.timeoutInterval = 15;
  const data = await req.loadJSON();
  if (req.response && req.response.statusCode !== 200) throw new Error(data.error || "Error " + req.response.statusCode);
  return data;
}

function state(d) {
  if (!d || d.value == null) return { kind: "none", v: null, d: d || { spark: [], low: 70, high: 180 } };
  const at = new Date(d.at);
  const age = Math.round((Date.now() - at.getTime()) / 60000);
  const v = Math.round(d.value);
  const kind = age > STALE_MIN ? "stale" : v < d.low ? "low" : v > d.high ? "high" : "in";
  return { kind, v, at, age, d, symbol: kind === "stale" ? null : SYMBOL[d.trend] || null };
}
const ago = (m) => (m < 1 ? "now" : m < 60 ? m + " min ago" : Math.round(m / 60) + " h ago");
const agoShort = (m) => (m < 60 ? Math.max(m, 0) + "m" : Math.round(m / 60) + "h");
const valueColor = (s) => (s.kind === "stale" || s.kind === "none" ? C.grey : C.ink);
function timeLabel(ms) {
  const f = new DateFormatter();
  f.useNoDateStyle();
  f.useShortTimeStyle();
  return f.string(new Date(ms));
}

// ---------- drawing ----------
function background(kind, w, h) {
  const [glowHex, baseHex] = BG[kind];
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = true;
  dc.respectScreenScale = true;
  dc.setFillColor(col(baseHex));
  dc.fillRect(new Rect(0, 0, w, h));
  const steps = 22;
  for (let i = steps; i > 0; i--) {
    const r = (Math.max(w, h) * 1.05 * i) / steps;
    dc.setFillColor(col(glowHex, 0.06));
    dc.fillEllipse(new Rect(-w * 0.1 - r, -h * 0.15 - r, r * 2, r * 2));
  }
  return dc.getImage();
}

function arc(dc, cx, cy, r, from, to, width, color) {
  const p = new Path();
  const n = Math.max(2, Math.ceil(Math.abs(to - from) * 40));
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    const pt = new Point(cx + r * Math.cos(a), cy + r * Math.sin(a));
    i ? p.addLine(pt) : p.move(pt);
  }
  dc.addPath(p);
  dc.setStrokeColor(color);
  dc.setLineWidth(width);
  dc.strokePath();
}

function ring(percent, size, color, track) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const w = size * 0.13, r = size / 2 - w;
  arc(dc, size / 2, size / 2, r, 0, Math.PI * 2, w, track);
  if (percent > 0) arc(dc, size / 2, size / 2, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, percent), w, color);
  return dc.getImage();
}

// Line chart with low/high labels and optional time labels underneath.
function chart(s, hours, w, h, opts = {}) {
  const pts = (s.d.spark || []).filter((p) => s.at && s.at.getTime() - p[0] <= hours * 36e5);
  if (pts.length < 2) return null;
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const lab = opts.labels ? 26 : 0, bottom = opts.times ? 18 : 4;
  const x0 = lab, x1 = w - 7, y0 = 6, y1 = h - bottom;
  const vals = pts.map((p) => p[1]);
  const top = Math.max(s.d.high + 10, Math.max(...vals) + 8), bot = Math.min(s.d.low - 10, Math.min(...vals) - 8);
  const t1 = s.at.getTime(), t0 = t1 - hours * 36e5;
  const x = (t) => x0 + ((t - t0) / (t1 - t0)) * (x1 - x0);
  const y = (v) => y0 + (1 - (v - bot) / (top - bot)) * (y1 - y0);
  const mono = opts.mono === false ? C.ink : C.line;
  // target band (not on the lock screen, where iOS would turn it into a grey box)
  if (opts.mono !== false) {
    dc.setFillColor(col(C.band, 0.14));
    dc.fillRect(new Rect(x0, y(s.d.high), x1 - x0, y(s.d.low) - y(s.d.high)));
  }
  if (opts.labels) {
    dc.setFont(Font.regularMonospacedSystemFont(9));
    dc.setTextColor(col(C.mute));
    dc.drawText(String(s.d.high), new Point(0, y(s.d.high) - 6));
    dc.drawText(String(s.d.low), new Point(0, y(s.d.low) - 6));
  }
  const path = new Path();
  pts.forEach((p, i) => (i ? path.addLine(new Point(x(p[0]), y(p[1]))) : path.move(new Point(x(p[0]), y(p[1])))));
  // soft glow, then the line
  dc.addPath(path);
  dc.setStrokeColor(col(mono, 0.25));
  dc.setLineWidth(opts.thin ? 4 : 6);
  dc.strokePath();
  dc.addPath(path);
  dc.setStrokeColor(col(mono));
  dc.setLineWidth(opts.thin ? 1.6 : 2.2);
  dc.strokePath();
  const last = pts[pts.length - 1], lx = x(last[0]), ly = y(last[1]);
  dc.setFillColor(col(mono, 0.3));
  dc.fillEllipse(new Rect(lx - 7, ly - 7, 14, 14));
  dc.setFillColor(col(opts.mono === false ? C.ink : C.dot));
  dc.fillEllipse(new Rect(lx - 3.5, ly - 3.5, 7, 7));
  if (opts.times) {
    dc.setFont(Font.systemFont(9));
    dc.setTextColor(col(C.sub));
    for (let k = 0; k < 3; k++) {
      const t = t0 + ((k + 0.5) / 3) * (t1 - t0);
      const label = timeLabel(t);
      dc.drawTextInRect(label, new Rect(x(t) - 30, h - 13, 60, 12));
    }
  }
  return dc.getImage();
}

// ---------- pieces ----------
function valueRow(stack, s, size) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const t = row.addText(s.v == null ? "—" : String(s.v));
  t.font = Font.lightSystemFont(size);
  t.textColor = col(valueColor(s));
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  if (s.symbol) {
    row.addSpacer(size * 0.1);
    const sym = SFSymbol.named(s.symbol);
    sym.applyFont(Font.lightSystemFont(size * 0.62));
    const img = row.addImage(sym.image);
    img.imageSize = new Size(size * 0.6, size * 0.6);
    img.tintColor = col(C.ink);
  }
}

function deltaPill(stack, s) {
  if (s.kind === "stale" || s.kind === "none" || s.d.delta15 == null) return;
  const p = stack.addStack();
  p.backgroundColor = col(C.pill, 0.16);
  p.cornerRadius = 11;
  p.setPadding(3, 9, 3, 9);
  const t = p.addText((s.d.delta15 > 0 ? "+" : "") + s.d.delta15);
  t.font = Font.mediumSystemFont(13);
  t.textColor = col(C.ink);
}

function statusText(s) {
  if (s.kind === "none") return "No connection";
  if (s.kind === "stale") return "Stale · " + agoShort(s.age) + " ago";
  return ago(s.age);
}

function small(t, size, color) {
  return (stack, text) => {
    const x = stack.addText(text);
    x.font = Font.systemFont(size);
    x.textColor = col(color);
    return x;
  };
}

// ---------- home screen ----------
function home(s, family) {
  const w = new ListWidget();
  const size = family === "large" ? [338, 354] : family === "medium" ? [338, 158] : [158, 158];
  w.backgroundImage = background(s.kind, size[0], size[1]);
  w.setPadding(14, 16, 14, 14);
  const sub = small(null, 13, C.sub);

  if (family === "small") {
    const top = w.addStack();
    top.addSpacer();
    deltaPill(top, s);
    w.addSpacer(2);
    valueRow(w, s, 40);
    sub(w, "mg/dL");
    w.addSpacer(4);
    sub(w, statusText(s)).textColor = col(s.kind === "stale" || s.kind === "none" ? C.mute : C.sub);
    w.addSpacer();
    return w;
  }

  if (family === "medium") {
    const body = w.addStack();
    body.layoutHorizontally();
    const left = body.addStack();
    left.layoutVertically();
    valueRow(left, s, 38);
    sub(left, "mg/dL");
    left.addSpacer(10);
    sub(left, statusText(s));
    left.addSpacer();
    body.addSpacer();
    const right = body.addStack();
    right.layoutVertically();
    const pr = right.addStack();
    pr.addSpacer();
    deltaPill(pr, s);
    right.addSpacer(4);
    const img = chart(s, 3, 186, 92, { labels: true, times: true });
    if (img) right.addImage(img).imageSize = new Size(186, 92);
    return w;
  }

  // large
  const head = w.addStack();
  head.layoutHorizontally();
  const hl = head.addStack();
  hl.layoutVertically();
  valueRow(hl, s, 40);
  sub(hl, s.kind === "none" ? "mg/dL · No connection" : "mg/dL · " + statusText(s));
  head.addSpacer();
  deltaPill(head, s);
  w.addSpacer(8);
  w.addSpacer();
  const img = chart(s, 12, 306, 170, { labels: true, times: true });
  if (img) w.addImage(img).imageSize = new Size(306, 170);
  w.addSpacer();
  divider(w);
  w.addSpacer(10);
  const stats = w.addStack();
  stats.layoutHorizontally();
  stats.centerAlignContent();
  const tir = s.d.timeInRange;
  const r = stats.addImage(ring((tir || 0) / 100, 40, col(C.line), col("#FFFFFF", 0.12)));
  r.imageSize = new Size(40, 40);
  stats.addSpacer(12);
  statBlock(stats, tir == null ? "—" : tir + "%", "Time in range");
  stats.addSpacer(18);
  const bar = stats.addStack();
  bar.size = new Size(1, 32);
  bar.backgroundColor = col("#FFFFFF", 0.14);
  stats.addSpacer(18);
  statBlock(stats, s.d.average == null ? "—" : String(s.d.average), "Avg mg/dL");
  stats.addSpacer();
  w.addSpacer(4);
  return w;
}

function statBlock(stack, big, label) {
  const b = stack.addStack();
  b.layoutVertically();
  const t = b.addText(big);
  t.font = Font.lightSystemFont(24);
  t.textColor = col(C.ink);
  const l = b.addText(label);
  l.font = Font.systemFont(11);
  l.textColor = col(C.sub);
}

function divider(w) {
  const d = w.addStack();
  d.size = new Size(306, 1);
  d.backgroundColor = col("#FFFFFF", 0.1);
}

// ---------- quiet mode (widget Parameter "quiet") ----------
// For a second person who only needs to step in when something has gone on too long.
// Optional settings in the Parameter, e.g. "quiet low=20 high=120 urgent=55 nodata=60".
function quietRules() {
  const p = String(args.widgetParameter || "").trim().toLowerCase();
  if (!p.startsWith("quiet")) return null;
  const r = { low: 20, high: 120, urgent: 55, nodata: 60 };
  for (const m of p.matchAll(/(low|high|urgent|nodata)\s*=\s*(\d+)/g)) r[m[1]] = Number(m[2]);
  return r;
}
// How long (minutes, up to now) the newest run of readings has met test.
function streak(s, test) {
  const pts = s.d.spark || [];
  let start = null;
  for (let i = pts.length - 1; i >= 0 && test(pts[i][1]); i--) start = pts[i][0];
  if (start == null) start = s.at.getTime();
  return Math.round((Date.now() - start) / 60000);
}
const inRange = (s) => s.v != null && s.v >= s.d.low && s.v <= s.d.high;
const dur = (m) => (m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : ""));
// What the quiet widget should say: null means "nothing for you to do".
function quietAlert(s, r) {
  if (s.kind === "none") return { label: "NO DATA", value: "—", bottom: "Open Sweetspot" };
  if (s.age >= r.nodata) return { label: "NO DATA", value: "—", bottom: "Last reading " + s.v + " mg/dL" };
  if (s.v < r.urgent) return { label: "URGENT LOW", urgent: true };
  if (s.v < s.d.low) {
    const m = streak(s, (v) => v < s.d.low);
    if (m >= r.low) return { label: "LOW", bottom: "Low for " + dur(m) };
  }
  if (s.v > s.d.high) {
    const m = streak(s, (v) => v > s.d.high);
    if (m >= r.high) return { label: "HIGH", bottom: "High for " + dur(m) };
  }
  return null;
}

// ---------- lock screen (iOS tints these one color) ----------
function lock(s, family) {
  const w = new ListWidget();
  const rules = quietRules();
  const q = rules ? quietAlert(s, rules) : null;
  const fine = rules && !q;
  let value = q && q.value ? q.value : s.v == null ? "—" : String(s.v);
  const ARROWS = { "arrow.down": "↓", "arrow.down.right": "↘", "arrow.right": "→", "arrow.up.right": "↗", "arrow.up": "↑" };
  const a = q && q.value ? "" : s.symbol ? ARROWS[s.symbol] : "";
  if (family === "accessoryInline") {
    if (fine) w.addText(inRange(s) ? "✓ In range" : "✓ Nothing to do");
    else if (q) w.addText(q.label + (q.value ? "" : " " + value + " " + a) + (q.bottom && !q.value ? " · " + q.bottom.replace(/^\w+ for /, "") : ""));
    else w.addText(s.kind === "none" ? "Sweetspot —" : value + " " + a + " · " + agoShort(s.age));
    return w;
  }
  if (fine && family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    w.addSpacer();
    const row = w.addStack();
    row.addSpacer();
    const t = row.addText("✓");
    t.font = Font.semiboldRoundedSystemFont(22);
    row.addSpacer();
    w.addSpacer();
    return w;
  }
  if (family === "accessoryCircular") {
    // Big number with a small arrow above it, on iOS's round backdrop.
    w.addAccessoryWidgetBackground = true;
    w.setPadding(0, 0, 0, 0);
    w.addSpacer();
    const row = w.addStack();
    row.layoutHorizontally();
    row.addSpacer();
    const c = row.addStack();
    c.layoutVertically();
    c.centerAlignContent();
    if (a) {
      const ar = c.addStack();
      ar.addSpacer();
      const t = ar.addText(a);
      t.font = Font.boldSystemFont(12);
      ar.addSpacer();
    }
    const vr = c.addStack();
    vr.addSpacer();
    const v = vr.addText(value);
    v.font = Font.semiboldRoundedSystemFont(value.length > 2 ? 21 : 24);
    v.minimumScaleFactor = 0.6;
    v.lineLimit = 1;
    vr.addSpacer();
    row.addSpacer();
    w.addSpacer();
    return w;
  }
  // rectangular: drawn as one image, a soft rounded glass backdrop with the text inside.
  // (Scriptable's own lock screen backdrop is a hard square, and iOS ignores background images there.)
  const W = 160, H = 70;
  const dc = new DrawContext();
  dc.size = new Size(W, H);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const bg = new Path();
  bg.addRoundedRect(new Rect(0, 0, W, H), 18, 18);
  dc.addPath(bg);
  // Quiet mode: urgent low gets brighter glass (iOS shows lock screen widgets in one tint, so no red).
  dc.setFillColor(col("#FFFFFF", q && q.urgent ? 0.44 : 0.22));
  dc.fillPath();
  // Shir's pick: "GLUCOSE" + time ago on top, number + mg/dL + arrow, then trend words.
  const WORDS = { fallingFast: "Falling fast", falling: "Falling slowly", steady: "Steady", rising: "Rising slowly", risingFast: "Rising fast" };
  const ago = (m) => (m < 60 ? Math.max(m, 0) + " min ago" : Math.round(m / 60) + " h ago");
  const x0 = 14;
  const soft = col("#FFFFFF", 0.7);
  const right = s.kind === "none" ? "Offline" : ago(s.age);
  let bottom = s.kind === "none" ? "Open Sweetspot" : s.kind === "stale" ? "No new reading" : WORDS[s.d.trend] || "";
  if (q && q.bottom) bottom = q.bottom;
  // Shir's pick for quiet mode "all fine": same card, a headline in the number's place.
  if (fine) {
    value = inRange(s) ? "In range" : "No action";
    bottom = inRange(s) ? "Nothing to do" : "Nothing to do yet";
  }
  dc.setTextColor(soft);
  dc.setFont(Font.semiboldSystemFont(11));
  dc.drawText(q ? q.label : "GLUCOSE", new Point(x0, 7));
  dc.setTextAlignedRight();
  dc.drawTextInRect(right, new Rect(60, 7, W - 60 - x0, 15));
  dc.setTextAlignedLeft();
  dc.setTextColor(col("#FFFFFF"));
  dc.setFont(Font.semiboldSystemFont(25));
  dc.drawText(value, new Point(x0, 21));
  // No text measuring in Scriptable: estimate digit widths ("1" is narrower).
  let x = x0 + [...value].reduce((t, ch) => t + (ch === "1" ? 10.7 : 14.7), 0) + 6;
  if (s.kind !== "none" && !fine && !(q && q.value)) {
    dc.setTextColor(soft);
    dc.setFont(Font.semiboldSystemFont(12));
    dc.drawText("mg/dL", new Point(x, 33));
    x += 38;
  }
  if (a && !fine) {
    dc.setTextColor(col("#FFFFFF"));
    dc.setFont(Font.semiboldSystemFont(19));
    dc.drawText(a, new Point(x + 2, 24));
  }
  dc.setTextColor(col("#FFFFFF", 0.72));
  dc.setFont(Font.systemFont(11));
  dc.drawText(bottom, new Point(x0, 50));
  w.setPadding(0, 0, 0, 0);
  const img = w.addImage(dc.getImage());
  img.imageSize = new Size(W, H);
  return w;
}

// ---------- run ----------
const family = config.widgetFamily || "large";
let s;
try {
  s = state(await load());
} catch (e) {
  s = state(null);
}
const widget = family.startsWith("accessory") ? lock(s, family) : home(s, family);
widget.url = SWEETSPOT;
widget.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
if (config.runsInWidget) Script.setWidget(widget);
else if (family === "small") await widget.presentSmall();
else if (family === "medium") await widget.presentMedium();
else await widget.presentLarge();
Script.complete();
