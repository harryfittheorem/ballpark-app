(function () {
  if (typeof window === "undefined" || window.__clubhouseFormResizeBound) return;
  window.__clubhouseFormResizeBound = true;

  var STORAGE_KEY = "clubhouse_lead_tracking_v1";
  var ALLOWED_TEXT = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fb_placement", "placement"];
  var ALLOWED_IDS = [
    ["fb_campaign_id", ["fb_campaign_id", "meta_campaign_id", "campaign_id"]],
    ["fb_adset_id", ["fb_adset_id", "meta_adset_id", "adset_id"]],
    ["fb_ad_id", ["fb_ad_id", "meta_ad_id", "ad_id"]],
  ];
  var NUMERIC_RE = /^\d{1,40}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var PHONE_RE = /^\+?[0-9][0-9\s().-]{7,18}$/;

  function sanitizeUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    try {
      var u = new URL(raw);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      if (u.username || u.password) return "";
      var path = u.pathname === "/" ? "/" : u.pathname.replace(/\/+$/, "");
      return (u.origin + path).slice(0, 500);
    } catch (_) {
      return "";
    }
  }

  function cleanText(raw) {
    if (!raw || typeof raw !== "string") return "";
    var t = raw.trim();
    if (!t || EMAIL_RE.test(t) || PHONE_RE.test(t)) return "";
    return t.slice(0, 200);
  }

  function readTrackingFromPage() {
    var stored = {};
    try {
      var rawStored = window.sessionStorage.getItem(STORAGE_KEY);
      if (rawStored) stored = JSON.parse(rawStored) || {};
    } catch (_) {
      stored = {};
    }

    var params = new URLSearchParams(window.location.search || "");
    var fresh = {};
    for (var i = 0; i < ALLOWED_TEXT.length; i++) {
      var key = ALLOWED_TEXT[i];
      var val = cleanText(params.get(key));
      if (val) fresh[key === "placement" ? "fb_placement" : key] = val;
    }
    for (var j = 0; j < ALLOWED_IDS.length; j++) {
      var target = ALLOWED_IDS[j][0];
      var aliases = ALLOWED_IDS[j][1];
      for (var k = 0; k < aliases.length; k++) {
        var rawId = (params.get(aliases[k]) || "").trim();
        if (NUMERIC_RE.test(rawId)) {
          fresh[target] = rawId;
          break;
        }
      }
    }

    var hasFresh = Object.keys(fresh).length > 0;
    var merged = Object.assign({}, stored, fresh);
    var currentPage = sanitizeUrl(window.location.href);
    var currentRef = sanitizeUrl(document.referrer || "");
    if (!merged.landing_page && currentPage) merged.landing_page = currentPage;
    if (hasFresh && currentPage) merged.landing_page = currentPage;
    if (!merged.referrer && currentRef) merged.referrer = currentRef;
    merged.page_url = currentPage || merged.landing_page || "";

    try {
      if (Object.keys(merged).length > 0) {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      }
    } catch (_) {
      // Storage may be blocked in strict third-party contexts; still post in-memory tracking.
    }

    return merged;
  }

  var pageTracking = readTrackingFromPage();

  function frameOrigin(frame) {
    try {
      return new URL(frame.src, window.location.href).origin;
    } catch (_) {
      return "*";
    }
  }

  function postTrackingToFrame(frame, slug) {
    if (!frame || !frame.contentWindow) return;
    var payload = {
      type: "clubhouse:form:attribution",
      slug: slug || frame.getAttribute("data-clubhouse-form") || "",
      attribution: pageTracking,
    };
    try {
      frame.contentWindow.postMessage(payload, frameOrigin(frame));
    } catch (_) {
      // Ignore cross-origin postMessage errors if iframe is not ready yet.
    }
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || typeof data !== "object") return;

    if (data.type === "clubhouse:form:ready") {
      pageTracking = readTrackingFromPage();
      var readyFrames = document.querySelectorAll("iframe");
      for (var r = 0; r < readyFrames.length; r++) {
        var rf = readyFrames[r];
        if (rf.contentWindow === event.source || (data.slug && rf.src && rf.src.indexOf("/forms/" + data.slug) !== -1)) {
          postTrackingToFrame(rf, data.slug);
          return;
        }
      }
      return;
    }

    if (data.type !== "clubhouse:form:resize") return;
    var height = Number(data.height);
    if (!Number.isFinite(height) || height < 120 || height > 4000) return;

    var frames = document.querySelectorAll("iframe");
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      if (frame.contentWindow === event.source) {
        frame.style.height = Math.ceil(height) + "px";
        frame.style.overflow = "hidden";
        return;
      }
      if (data.slug && frame.src && frame.src.indexOf("/forms/" + data.slug) !== -1) {
        frame.style.height = Math.ceil(height) + "px";
        frame.style.overflow = "hidden";
      }
    }
  });
})();
