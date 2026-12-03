// api/getSignatureFiles/index.js
//
// Billeder og tekstskabelon til Outlook-signaturen (otherhelp.html) fra en
// SharePoint-mappe, så IT/marketing kan opdatere dem uden kodeændringer.
//
//   GET /api/getSignatureFiles              -> { folderUrl, templateUrl, images: [navne], template: "..." | null }
//   GET /api/getSignatureFiles?img=<navn>   -> selve billedet (proxy, så siden kan læse det)
//
// App settings (samme SharePoint-drev som de øvrige DELING_SPO_*):
//   DELING_SPO_DRIVE_ID                drevet (dokumentbiblioteket)
//   DELING_SPO_OUTLOOKSIGNATURE_PATH   mappen i drevet, fx IT/Outlooksignatur
//   SIG_TEMPLATE_FILE                  skabelonfilen i mappen (standard: signatur-skabelon.txt)

const { getGraphToken, graphGet, jsonResponse } = require("../shared/graph");

const IMG_EXT = /\.(png|jpe?g|gif)$/i;
const CACHE_MS = 2 * 60 * 1000;
let cache = { at: 0, data: null };

function principal(req) {
  try { return JSON.parse(Buffer.from(req.headers["x-ms-client-principal"] || "", "base64").toString("utf8")); }
  catch { return null; }
}

async function readFolder() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  const driveId = String(process.env.DELING_SPO_DRIVE_ID || "").trim();
  const path = String(process.env.DELING_SPO_OUTLOOKSIGNATURE_PATH || "").trim().replace(/^\/+|\/+$/g, "");
  if (!driveId || !path) throw new Error("Mangler app setting DELING_SPO_DRIVE_ID eller DELING_SPO_OUTLOOKSIGNATURE_PATH");
  const templateName = String(process.env.SIG_TEMPLATE_FILE || "signatur-skabelon.txt").trim().toLowerCase();

  const token = await getGraphToken();
  const encPath = path.split("/").map(encodeURIComponent).join("/");
  const folder = await graphGet(token, `/drives/${encodeURIComponent(driveId)}/root:/${encPath}?$select=id,name,webUrl,folder`);
  if (!folder.folder) throw new Error(`${path} er ikke en mappe`);
  const kids = (await graphGet(token, `/drives/${driveId}/items/${folder.id}/children?$select=id,name,file,webUrl&$top=200`)).value || [];

  const files = new Map();
  const images = [];
  let tplItem = null;
  for (const k of kids) {
    if (!k.file) continue;
    if (IMG_EXT.test(k.name)) { images.push(k.name); files.set(k.name, k.id); }
    if (k.name.toLowerCase() === templateName) tplItem = k;
  }
  images.sort((a, b) => a.localeCompare(b, "da"));

  let template = null;
  if (tplItem) {
    const r = await fetch(`https://graph.microsoft.com/v1.0/drives/${driveId}/items/${tplItem.id}/content`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      // UTF-8 (evt. med BOM), ellers Windows-1252 fra Notesblok
      let txt = buf.toString("utf8");
      if (txt.includes("�")) txt = new TextDecoder("windows-1252").decode(buf);
      template = txt.replace(/^﻿/, "");
    }
  }

  cache = {
    at: Date.now(),
    data: { driveId, files, images, template, folderUrl: folder.webUrl, templateUrl: tplItem?.webUrl || null, templateName }
  };
  return cache.data;
}

module.exports = async function (context, req) {
  if (!principal(req)?.userDetails) { context.res = jsonResponse(401, { error: "Ikke logget ind" }); return; }

  try {
    const d = await readFolder();
    const img = String(req.query?.img || "");

    if (img) {
      const id = d.files.get(img);
      if (!id) { context.res = jsonResponse(404, { error: "Billedet findes ikke" }); return; }
      const token = await getGraphToken();
      const r = await fetch(`https://graph.microsoft.com/v1.0/drives/${d.driveId}/items/${id}/content`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!r.ok) { context.res = jsonResponse(502, { error: `Kunne ikke hente billedet (${r.status})` }); return; }
      const ext = img.split(".").pop().toLowerCase();
      context.res = {
        status: 200,
        isRaw: true,
        headers: {
          "Content-Type": ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/jpeg",
          "Cache-Control": "private, max-age=300"
        },
        body: Buffer.from(await r.arrayBuffer())
      };
      return;
    }

    context.res = jsonResponse(200, {
      folderUrl: d.folderUrl,
      templateUrl: d.templateUrl,
      templateName: d.templateName,
      images: d.images,
      template: d.template
    });
  } catch (err) {
    context.log.error("getSignatureFiles:", err);
    context.res = jsonResponse(500, { error: err.message });
  }
};
