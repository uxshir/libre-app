// Sweetspot widget for Scriptable (https://scriptable.app)
// Home screen: small or medium. Lock screen: circular, rectangular or inline.
// The app fills in the two lines below when you tap "Copy widget script".
const SWEETSPOT = "__SWEETSPOT_URL__";
const KEY = "__WIDGET_KEY__"; // read-only: can only see the current reading, not change anything

const C = {
  bg: "#08070C", violet: "#9B6BFF", line: "#B45CFF", dot: "#F06BFF",
  ink: "#FFFFFF", sub: "#B7B2C9", mute: "#8A8698",
  low: "#FF5C7A", high: "#F3A6FF", up: "#1FB45A", down: "#F0384F", steady: "#6E6A80",
};
const ARROW = { fallingFast: "↓", falling: "↘", steady: "→", rising: "↗", risingFast: "↑", unknown: "" };
const col = (hex, a = 1) => new Color(hex, a);

async function load() {
  const req = new Request(SWEETSPOT + "/api/widget");
  req.headers = { Authorization: "Bearer " + KEY };
  req.timeoutInterval = 15;
  const data = await req.loadJSON();
  if (req.response && req.response.statusCode !== 200) throw new Error(data.error || "Error " + req.response.statusCode);
  return data;
}

function info(d) {
  const at = d.at ? new Date(d.at) : null;
  const stale = !at || Date.now() - at.getTime() > 15 * 60 * 1000;
  const v = d.value == null ? null : Math.round(d.value);
  const zone = v == null ? "none" : v < d.low ? "low" : v > d.high ? "high" : "in";
  const t = d.trend || "unknown";
  const badge = stale ? C.steady : t.startsWith("rising") ? C.up : t.startsWith("falling") ? C.down : C.steady;
  const delta = d.delta15 == null ? "" : (d.delta15 > 0 ? "+" : "") + d.delta15;
  return {
    at, stale, v, zone, arrow: stale ? "" : ARROW[t] || "", delta, badge,
    color: stale ? C.mute : zone === "low" ? C.low : zone === "high" ? C.high : C.ink,
  };
}

// Dark ground with a soft violet glow, like the app.
function glow(w, h) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = true;
  dc.respectScreenScale = true;
  dc.setFillColor(col(C.bg));
  dc.fillRect(new Rect(0, 0, w, h));
  const cx = w * 0.3, cy = h * 0.15;
  for (let i = 24; i > 0; i--) {
    const r = (Math.max(w, h) * 0.9 * i) / 24;
    dc.setFillColor(col("#5B2BD9", 0.035));
    dc.fillEllipse(new Rect(cx - r, cy - r, r * 2, r * 2));
  }
  return dc.getImage();
}

function sparkline(d, w, h) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const pts = (d.spark || []).filter((p) => p[0] <= 180);
  if (pts.length < 2) return null;
  const vals = pts.map((p) => p[1]);
  const top = Math.max(d.high + 20, Math.max(...vals) + 10), bot = Math.min(40, Math.min(...vals) - 10);
  const pad = 6;
  const x = (m) => pad + (w - pad * 2) * (1 - m / 180);
  const y = (v) => pad + (h - pad * 2) * (1 - (Math.min(top, Math.max(bot, v)) - bot) / (top - bot));
  dc.setFillColor(col(C.violet, 0.1));
  dc.fillRect(new Rect(0, y(d.high), w, y(d.low) - y(d.high)));
  const path = new Path();
  pts.forEach((p, i) => (i ? path.addLine(new Point(x(p[0]), y(p[1]))) : path.move(new Point(x(p[0]), y(p[1])))));
  dc.addPath(path);
  dc.setStrokeColor(col(C.line));
  dc.setLineWidth(3);
  dc.strokePath();
  const last = pts[pts.length - 1];
  const lx = x(last[0]), ly = y(last[1]);
  dc.setFillColor(col(C.dot, 0.25));
  dc.fillEllipse(new Rect(lx - 9, ly - 9, 18, 18));
  dc.setFillColor(col(C.dot));
  dc.fillEllipse(new Rect(lx - 4.5, ly - 4.5, 9, 9));
  return dc.getImage();
}

function header(w, i) {
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const name = row.addText("Sweetspot");
  name.font = Font.semiboldSystemFont(11);
  name.textColor = col(C.sub);
  row.addSpacer();
  if (i.at) {
    const t = row.addDate(i.at);
    t.applyRelativeStyle();
    t.font = Font.regularMonospacedSystemFont(10);
    t.textColor = col(i.stale ? C.low : C.mute);
    t.rightAlignText();
  }
}

function reading(stack, i, size) {
  const v = stack.addText(i.v == null ? "–" : String(i.v));
  v.font = Font.lightSystemFont(size);
  v.textColor = col(i.color);
  v.minimumScaleFactor = 0.6;
  v.lineLimit = 1;
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  if (i.arrow || i.delta) {
    const b = row.addStack();
    b.backgroundColor = col(i.badge);
    b.cornerRadius = 9;
    b.setPadding(2, 7, 2, 7);
    const bt = b.addText((i.arrow + " " + i.delta).trim());
    bt.font = Font.semiboldMonospacedSystemFont(11);
    bt.textColor = col(C.ink);
    row.addSpacer(6);
  }
  const u = row.addText(i.stale && i.at ? "old reading" : "mg/dL");
  u.font = Font.systemFont(11);
  u.textColor = col(C.mute);
}

function home(d, family) {
  const i = info(d);
  const w = new ListWidget();
  const medium = family === "medium";
  w.backgroundImage = glow(medium ? 340 : 170, 170);
  w.setPadding(14, 16, 14, 16);
  header(w, i);
  w.addSpacer();
  if (medium) {
    const body = w.addStack();
    body.layoutHorizontally();
    body.bottomAlignContent();
    const left = body.addStack();
    left.layoutVertically();
    reading(left, i, 52);
    body.addSpacer(12);
    const img = sparkline(d, 160, 84);
    if (img) {
      const pic = body.addImage(img);
      pic.imageSize = new Size(160, 84);
    }
  } else {
    reading(w, i, 52);
  }
  return w;
}

function lock(d, family) {
  const i = info(d);
  const w = new ListWidget();
  const value = i.v == null ? "–" : String(i.v);
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const s = w.addStack();
    s.layoutVertically();
    s.centerAlignContent();
    const t = s.addText(value);
    t.font = Font.semiboldRoundedSystemFont(20);
    t.centerAlignText();
    t.minimumScaleFactor = 0.6;
    const a = s.addText(i.arrow || " ");
    a.font = Font.boldSystemFont(12);
    a.centerAlignText();
  } else if (family === "accessoryInline") {
    w.addText(value + " " + i.arrow + " " + i.delta + " mg/dL");
  } else {
    const t = w.addText(value + " " + i.arrow + (i.delta ? "  " + i.delta : ""));
    t.font = Font.semiboldRoundedSystemFont(24);
    t.minimumScaleFactor = 0.7;
    if (i.at) {
      const when = w.addDate(i.at);
      when.applyRelativeStyle();
      when.font = Font.systemFont(12);
    }
  }
  return w;
}

function failed(message, family) {
  const w = new ListWidget();
  if (!String(family).startsWith("accessory")) w.backgroundImage = glow(family === "medium" ? 340 : 170, 170);
  const t = w.addText(String(family).startsWith("accessory") ? "Sweetspot –" : "Can't reach Sweetspot");
  t.font = Font.semiboldSystemFont(13);
  t.textColor = col(C.sub);
  if (!String(family).startsWith("accessory")) {
    const m = w.addText(message);
    m.font = Font.systemFont(10);
    m.textColor = col(C.mute);
  }
  return w;
}

const family = config.widgetFamily || "medium";
let widget;
try {
  const d = await load();
  widget = family.startsWith("accessory") ? lock(d, family) : home(d, family);
} catch (e) {
  widget = failed(e.message, family);
}
widget.url = SWEETSPOT;
widget.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
