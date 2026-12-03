// assets/track.js – logning i IT Support (til Herrup Portalens statistik)
//
// Logger en sidevisning, når siden åbnes, og giver window.ITTrack(titel, detaljer)
// til handlinger, fx ITTrack("Outlook signatur: gemt", "billede=jul.png").
// Indlæses automatisk af assets/auth.js – eller med
// <script src="/assets/track.js" defer></script> på sider uden auth.js.
(() => {
  if (window.ITTrack) return;
  function safeUrl(u) {
    try {
      const url = new URL(u, location.origin);
      return url.origin + url.pathname + (url.search ? url.search.substring(0, 200) : "");
    } catch { return String(u || "").substring(0, 500); }
  }
  function send(payload) {
    try {
      fetch("/api/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageUrl: safeUrl(location.href), path: location.pathname, ...payload }),
        keepalive: true
      }).catch(() => {});
    } catch { /* logning må aldrig forstyrre siden */ }
  }
  window.ITTrack = (title, details = "") =>
    send({ eventType: "Action", targetTitle: String(title || ""), details: String(details || "") });
  send({ eventType: "PageView", referrer: safeUrl(document.referrer || "") });
})();
