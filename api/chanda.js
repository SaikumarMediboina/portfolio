import { createHash, timingSafeEqual } from "node:crypto";
import { editingEnabled } from "../src/chanda/ledger.js";
import { parseServiceAccount, getGoogleAccessToken } from "./send-update.js";

// Event contributions and costs are separate from the personal expense tracker.
// The service account is used only on this server. No public Firestore rules.
const eventId = "december-31-2026";
const maxHomes = 1000;
let cache;
let pendingToken;

class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, code) => { throw new Problem(status, code); };

async function requestJSON(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(8500) });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

async function requireOwner(req) {
  const raw = /^Bearer ([^\s]+)$/.exec(req.headers.authorization || "")?.[1];
  if (!raw || raw.length > 8192) fail(401, "sign_in");
  // Only the server can select an owner. Leave editing disabled until configured.
  const owner = (process.env.CHANDA_ADMIN_EMAIL || "").trim().toLowerCase();
  const project = process.env.VITE_FIREBASE_PROJECT_ID;
  const key = process.env.VITE_FIREBASE_API_KEY;
  if (!owner || !key || !project) fail(503, "admin_setup");

  // Firebase validates the end-user ID token and resolves its account.
  // Never accept an email, UID or role supplied in the request body.
  const { status, body } = await requestJSON(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(key),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: raw }) },
  );
  if (status >= 500 || status === 429) fail(503, "auth_unavailable");
  const user = body?.users?.[0];
  if (status !== 200 || !user?.localId || user.disabled) fail(401, "sign_in");

  // Require this project's verified Google sign-in, not another linked provider.
  let claims;
  try { claims = JSON.parse(Buffer.from(raw.split(".")[1], "base64url").toString()); }
  catch { fail(401, "sign_in"); }
  if (claims?.aud !== project || claims.iss !== "https://securetoken.google.com/" + project ||
      claims.sub !== user.localId || claims.firebase?.sign_in_provider !== "google.com" ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 ||
      claims.email_verified !== true || user.emailVerified !== true ||
      claims.email?.toLowerCase() !== owner || user.email?.toLowerCase() !== owner ||
      !user.providerUserInfo?.some(p => p.providerId === "google.com" && p.email?.toLowerCase() === owner)) {
    fail(403, "owner_only");
  }
}

async function database() {
  let account;
  try { account = parseServiceAccount(); } catch { fail(503, "database_setup"); }
  if (!account?.project_id || !account.client_email || !account.private_key ||
      account.project_id !== process.env.VITE_FIREBASE_PROJECT_ID) fail(503, "database_setup");
  if (!cache || cache.until < Date.now()) {
    pendingToken ??= getGoogleAccessToken(account).finally(() => { pendingToken = null; });
    const token = await pendingToken;
    if (!token) fail(503, "database_setup");
    cache = { token, until: Date.now() + 45 * 60000 };
  }
  return {
    url: "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(account.project_id) +
         "/databases/(default)/documents/chandaEvents/" + eventId,
    headers: { Authorization: "Bearer " + cache.token, "Content-Type": "application/json" },
  };
}

function cleanName(value) {
  if (typeof value !== "string") fail(400, "invalid_name");
  const name = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!name || name.length > 90 || !/\p{L}/u.test(name) ||
      !/^[\p{L}\p{M}\u200c\u200d .'’()\-]+$/u.test(name)) fail(400, "invalid_name");
  return name;
}

function readEvent(body) {
  const { names, expenses } = body?.fields ?? {};
  if (!body?.updateTime || !names?.arrayValue || (expenses && !expenses.arrayValue)) fail(503, "database");
  const rows = (expenses?.arrayValue.values ?? []).map(entry => {
    const fields = entry.mapValue?.fields;
    const label = fields?.label?.stringValue;
    const amount = Number(fields?.amount?.integerValue);
    if (typeof label !== "string" || !label.trim() || !Number.isSafeInteger(amount) || amount <= 0) {
      fail(503, "database");
    }
    return { label, amount };
  });
  return {
    names: (names.arrayValue.values ?? []).map(entry => cleanName(entry.stringValue)),
    expenses: rows, version: body.updateTime, updatedAt: body.updateTime,
  };
}

async function load(db) {
  const {status, body} = await requestJSON(db.url, {headers: db.headers});
  if (status === 404 && body?.error?.status === "NOT_FOUND") {
    return { names: [], expenses: [], version: "new", updatedAt: null };
  }
  if (status === 401) cache = null;
  if (status !== 200) fail(503, "database");
  return readEvent(body);
}

function change(names, command) {
  const { action, index, name, entries } = command;
  if (action === "import") {
    if (names.length) fail(409, "changed");
    if (!Array.isArray(entries) || !entries.length || entries.length > maxHomes) fail(400, "invalid_list");
    return entries.map(cleanName);
  }
  if (action === "add") {
    if (names.length >= maxHomes) fail(400, "full");
    names.push(cleanName(name));
  } else {
    if (!Number.isInteger(index) || index < 0 || index >= names.length) fail(400, "invalid_index");
    if (action === "edit") names[index] = cleanName(name);
    else if (action === "remove") names.splice(index, 1);
    else fail(400, "invalid_action");
  }
  return names;
}

async function commit(db, names, version) {
  const condition = version === "new" ? "currentDocument.exists=false" :
    "currentDocument.updateTime=" + encodeURIComponent(version);
  // A contribution update must leave the event's expenses intact.
  const { status, body } = await requestJSON(db.url + "?" + condition + "&updateMask.fieldPaths=names", {
    method: "PATCH", headers: db.headers,
    body: JSON.stringify({ fields: {
      names: { arrayValue: { values: names.map(stringValue => ({stringValue})) } }
    } }),
  });
  if (status === 409 || status === 412 ||
      ["ALREADY_EXISTS","ABORTED","FAILED_PRECONDITION"].includes(body?.error?.status)) fail(409, "changed");
  if (status !== 200) fail(503, "database");
  return readEvent(body);
}

// A single version-bound consolidation. Only the two named rows can be merged,
// and the combined amount must equal the sum of both payments.
async function mergeExpenses(req, res) {
  if (process.env.VERCEL_ENV !== "production" || req.headers.host !== "saikumarmediboina.com" ||
      Date.now() >= Date.parse("2027-01-01T12:48:13.815Z")) fail(403, "closed");
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) fail(415, "json_only");
  const {action, version, first, last, nonce} = req.body;
  if (Object.keys(req.body).length !== 5 || typeof nonce !== "string" || !/^[0-9a-f]{64}$/.test(nonce)) {
    fail(403, "not_approved");
  }
  const digest = createHash("sha256").update(JSON.stringify({action, version, first, last, nonce})).digest();
  if (!timingSafeEqual(digest, Buffer.from("afb1aa67ec6189785814be2f5215eda3c32bb098e0ead7c5f16844fc8f1a30ef", "hex"))) fail(403, "not_approved");
  const db = await database();
  const state = await load(db);
  const rows = state.expenses;
  const same = (a,b) => a?.label === b.label && a.amount === b.amount;
  if (version === "new" || state.version !== version || rows.length !== 19 ||
      !same(rows[13],first) || !same(rows[18],last)) fail(409, "changed");
  const combined = {label:first.label + " + " + last.label, amount:first.amount + last.amount};
  const next = rows.slice(0,18);
  next[13] = combined;
  const sum = entries => entries.reduce((total,e) => total + e.amount, 0);
  if (sum(next) !== sum(rows)) fail(409, "changed");
  const values = next.map(({label,amount}) => ({mapValue:{fields:{
    label:{stringValue:label}, amount:{integerValue:String(amount)},
  }}}));
  const {status, body} = await requestJSON(db.url + "?updateMask.fieldPaths=expenses&currentDocument.updateTime=" +
    encodeURIComponent(version), {
      method: "PATCH", headers: db.headers,
      body: JSON.stringify({fields:{expenses:{arrayValue:{values}}}}),
    });
  if (status !== 200 || !body?.updateTime) fail(409, "changed");
  return res.status(200).json({count:readEvent(body).expenses.length});
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  try {
    if (req.method === "POST" && req.body?.action === "merge-expenses") {
      return await mergeExpenses(req, res);
    }
    if (!editingEnabled && req.method !== "GET") {
      res.setHeader("Allow", "GET");
      fail(405, "read_only");
    }
    const writing = req.method === "POST";
    if (!writing && req.method !== "GET") {
      res.setHeader("Allow", "GET, POST");
      fail(405, "method");
    }
    if (writing) {
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) fail(415, "json_only");
      await requireOwner(req);
      if (!["check","add","edit","remove","import"].includes(req.body?.action)) fail(400, "invalid_action");
    }
    const db = await database();
    let state = await load(db);
    if (writing && req.body.action !== "check") {
      if (req.body.version !== state.version) fail(409, "changed");
      state = await commit(db, change(state.names, req.body), state.version);
    }
    return res.status(200).json(state);
  } catch (error) {
    if (error instanceof Problem) return res.status(error.status).json({ error: error.message });
    return res.status(503).json({ error: "unavailable" });
  }
}
