// Sweetspot widget for Scriptable (https://scriptable.app)
// Paste once. The design itself is downloaded from your Sweetspot server on each refresh,
// so updates arrive on their own. The last good copy is kept for when you're offline.
const SWEETSPOT = "__SWEETSPOT_URL__";
const KEY = "__WIDGET_KEY__"; // read-only: it can only see readings, never change anything

const fm = FileManager.local();
const cached = fm.joinPath(fm.documentsDirectory(), "sweetspot-render.js");
let code = null;
try {
  const req = new Request(SWEETSPOT + "/widget-render.js");
  req.timeoutInterval = 10;
  const text = await req.loadString();
  if (text.startsWith("// SWEETSPOT_RENDER")) {
    code = text;
    fm.writeString(cached, text);
  }
} catch (e) {}
if (!code && fm.fileExists(cached)) code = fm.readString(cached);

if (code) {
  await new Function("SWEETSPOT", "KEY", "return (async () => {\n" + code + "\n})()")(SWEETSPOT, KEY);
} else {
  const w = new ListWidget();
  w.backgroundColor = new Color("#141218");
  const t = w.addText("Can't reach Sweetspot");
  t.font = Font.semiboldSystemFont(13);
  t.textColor = new Color("#C9C2DD");
  w.url = SWEETSPOT;
  if (config.runsInWidget) Script.setWidget(w);
  else await w.presentSmall();
  Script.complete();
}
