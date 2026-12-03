// api/track/index.js – IT Support
//
// Logger sidevisninger og handlinger (fx "Outlook signatur: gemt") til
// Herrup Portalens Dataverse-tabel lch_accesslog, så det kan ses sammen med
// portalens statistik. Kaldes fra assets/track.js.
//
// For at kunne skelne fra portalen:
//   - path får præfikset /it-support (fx /it-support/otherhelp.html)
//   - targetcategory er altid "IT Support"
// Handlinger gemmes med eventtype "Action", navnet i targettitle og
// detaljer (billede, Lely standard osv.) i targeturl.
//
// Brugeren tages fra SWA's login (x-ms-client-principal), ikke fra klienten.
// App settings: DV_URL, DV_CLIENT_ID, DV_CLIENT_SECRET, DV_TENANT_ID
// og evt. ACCESSLOG_ENTITY_SET (standard cr175_lch_accesslogs).

const { dvFetch } = require("../_dv");

const ENTITY_SET = process.env.ACCESSLOG_ENTITY_SET || "cr175_lch_accesslogs";
const EVENT_TYPES = ["PageView", "Click", "Action"];
const PATH_PREFIX = "/it-support";
const CATEGORY = "IT Support";

function json(context, status, body) {
  context.res = {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body
  };
}

function getClientPrincipal(req) {
  try { return JSON.parse(Buffer.from(req.headers["x-ms-client-principal"] || "", "base64").toString("utf8")); }
  catch { return null; }
}

function pickEmail(cp) {
  if (!cp) return "";
  const claims = Array.isArray(cp.claims) ? cp.claims : [];
  const getClaim = t => claims.find(c => c.typ === t)?.val;
  return String(getClaim("preferred_username") || getClaim("upn") || cp.userDetails || "").toLowerCase();
}

const cut = (v, n) => String(v ?? "").substring(0, n);

module.exports = async function (context, req) {
  try {
    const cp = getClientPrincipal(req);
    const userEmail = pickEmail(cp);
    if (!userEmail) return json(context, 401, { ok: false });
    const body = req.body || {};

    const eventType = EVENT_TYPES.includes(body.eventType) ? body.eventType : "PageView";
    const pageUrl = cut(body.pageUrl, 1000);
    let queryString = "";
    try { queryString = cut(new URL(pageUrl).search, 1000); } catch { /* ugyldig URL */ }
    const path = String(body.path || "/").startsWith("/") ? String(body.path || "/") : "/" + body.path;

    const base = {
      cr175_lch_useremail: cut(userEmail, 100),
      cr175_lch_timestamputc: new Date().toISOString(),
      cr175_lch_url: pageUrl,
      cr175_lch_path: cut(PATH_PREFIX + path, 300),
      cr175_lch_querystring: queryString,
      cr175_lch_referrer: cut(body.referrer, 1000),
      cr175_lch_clientip: cut(String(req.headers["x-forwarded-for"] || "").split(",")[0].trim(), 100),
      cr175_lch_useragent: cut(req.headers["user-agent"], 500)
    };
    const extra = {
      cr175_lch_eventtype: eventType,
      cr175_lch_targettitle: cut(body.targetTitle, 200),
      cr175_lch_targeturl: cut(body.details ?? body.targetUrl, 1000),
      cr175_lch_targetcategory: CATEGORY
    };

    try {
      await dvFetch(ENTITY_SET, { method: "POST", body: { ...base, ...extra } });
    } catch (e) {
      // Mangler de valgfri kolonner? Så gem kun sidevisningen uden dem.
      const missingColumn = e.status === 400 && /property|attribute|does not exist|not found/i.test(e.message);
      if (!missingColumn) throw e;
      if (eventType !== "PageView") return json(context, 200, { ok: false, skipped: "kolonner mangler" });
      await dvFetch(ENTITY_SET, { method: "POST", body: base });
    }
    return json(context, 200, { ok: true });
  } catch (e) {
    context.log("TRACK ERROR", e.message);
    return json(context, 200, { ok: false, error: "track_failed", details: cut(e.message, 500) });
  }
};
