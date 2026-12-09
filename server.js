require("dotenv").config();
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const app = express();
const PORT = Number(process.env.PORT || 8080);
const STORE = process.env.RD_DATA_FILE || path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH || ".", "rd-data.json");
const API_TOKEN = process.env.RD_API_TOKEN || "";
const ADMIN_TOKEN = process.env.RD_ADMIN_TOKEN || "";
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE, "utf8")); }
  catch { return { patients: [], units: [], events: [] }; }
}
let db = readStore();
function save() {
  fs.mkdirSync(path.dirname(path.resolve(STORE)), { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify(db, null, 2), { mode: 0o600 });
}
function secureEqual(a, b) {
  const x = Buffer.from(String(a || "")); const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function requireAdmin(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!ADMIN_TOKEN || !secureEqual(token, ADMIN_TOKEN)) return res.status(401).json({ error: "Nicht autorisiert" });
  next();
}
function requireBot(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!API_TOKEN || !secureEqual(token, API_TOKEN)) return res.status(401).json({ error: "Bot nicht autorisiert" });
  next();
}
app.get("/health", (_req, res) => res.json({ ok: true, service: "rd-webseite" }));
app.post("/api/login", (req, res) => {
  if (!ADMIN_TOKEN || !secureEqual(req.body?.password, ADMIN_TOKEN)) return res.status(401).json({ error: "Zugangsdaten ungültig" });
  res.json({ token: ADMIN_TOKEN });
});
app.get("/api/duty", requireAdmin, (_req, res) => res.json(db.units));
app.get("/api/patients", requireAdmin, (_req, res) => res.json(db.patients));
app.post("/api/patients", requireAdmin, (req, res) => {
  const { reference, name, age, location, notes, status } = req.body || {};
  if (!reference || !name) return res.status(400).json({ error: "Fallnummer und Patienten-Kürzel sind Pflicht." });
  const patient = { id: crypto.randomUUID(), reference: String(reference).slice(0,40), name: String(name).slice(0,80), age: String(age || "").slice(0,10), location: String(location || "").slice(0,120), notes: String(notes || "").slice(0,1500), status: String(status || "Neu").slice(0,30), createdAt: new Date().toISOString() };
  db.patients.unshift(patient); save(); res.status(201).json(patient);
});
app.delete("/api/patients/:id", requireAdmin, (req, res) => {
  db.patients = db.patients.filter(p => p.id !== req.params.id); save(); res.json({ ok: true });
});
app.post("/api/integrations/discord/duty", requireBot, (req, res) => {
  const body = req.body || {};
  if (body.action === "start") {
    const unit = { discordUserId: String(body.discordUserId || ""), discordName: String(body.discordName || "Unbekannt"), vehicle: String(body.vehicle || "").slice(0,40), crew: String(body.crew || "").slice(0,500), station: String(body.station || "").slice(0,80), status: "Im Dienst", startedAt: body.startedAt || new Date().toISOString(), forumPostUrl: body.forumPostUrl || null };
    if (!unit.discordUserId || !unit.vehicle) return res.status(400).json({ error: "Discord-ID und Fahrzeug fehlen." });
    db.units = db.units.filter(u => u.discordUserId !== unit.discordUserId);
    db.units.push(unit); db.events.unshift({ type:"Dienstbeginn", ...unit });
  } else if (body.action === "stop") {
    const unit = db.units.find(u => u.discordUserId === String(body.discordUserId));
    if (unit) db.events.unshift({ type:"Dienstende", ...unit, endedAt: body.endedAt || new Date().toISOString() });
    db.units = db.units.filter(u => u.discordUserId !== String(body.discordUserId));
  } else return res.status(400).json({ error: "Unbekannte Aktion." });
  db.events = db.events.slice(0,500); save(); res.json({ ok:true, units:db.units.length });
});
app.get("/api/events", requireAdmin, (_req, res) => res.json(db.events.slice(0,100)));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, "0.0.0.0", () => console.log(`RD-Webseite läuft auf Port ${PORT}`));
