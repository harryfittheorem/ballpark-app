(function () {
  if (typeof window === "undefined" || window.__clubhouseFormResizeBound) return;
  window.__clubhouseFormResizeBound = true;

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || data.type !== "clubhouse:form:resize") return;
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
