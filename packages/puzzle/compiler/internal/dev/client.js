(function () {
  var NAME = "__NAME__";
  var REV = __REV__;
  var EVENTS = ["reload", "hot", "builderror", "clear"];
  var overlay = document.getElementById("__puzzle-build-error");
  var ran = false; // the document is parsed, so its module scripts have run
  var es = null, channel = null, release = null, abort = null, lastError = null;
  function clearError() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
  }
  function showError(data) {
    try {
      var message = JSON.parse(data);
      clearError();
      overlay = document.createElement("div");
      overlay.id = "__puzzle-build-error";
      overlay.style.cssText = "__STYLE__";
      var heading = document.createElement("strong");
      heading.textContent = "Puzzle build error";
      overlay.appendChild(heading);
      overlay.appendChild(document.createTextNode("\n\n" + message));
      document.body.appendChild(overlay);
    } catch (e) {}
  }
  function reload() {
    try {
      var a = window.__PUZZLE_APP__;
      if (a && a.__devSnapshot) a.__devSnapshot();
    } catch (e) {}
    leave();
    location.reload();
  }
  // Load the new stylesheet beside the old one, which stays until it is ready.
  function swapStylesheet(path) {
    var links = [].filter.call(document.querySelectorAll('link[rel~="stylesheet"]'), function (link) {
      var url = new URL(link.href, location.href);
      return url.origin === location.origin && url.pathname === path;
    });
    var last = links[links.length - 1];
    if (!last) return false;
    var next = last.cloneNode();
    var url = new URL(last.href, location.href);
    url.searchParams.set("t", REV);
    next.href = url.href;
    next.onload = function () {
      links.forEach(function (link) { link.remove(); });
    };
    next.onerror = function () { if (next.isConnected) reload(); };
    last.after(next);
    return true;
  }
  // Take one update (updates.go). A page that is behind asks for what it missed.
  function apply(update) {
    if (update.to <= REV) return true;
    if (update.reload) return reload(), false;
    if (update.from !== REV) return catchUp(), false;
    clearError();
    REV = update.to;
    try {
      var hot = window.__PUZZLE_HOT__;
      if (update.modules && !(hot && hot.apply(update.modules))) return reload(), false;
      if (update.css && !update.css.every(swapStylesheet)) return reload(), false;
    } catch (e) {
      console.error("[puzzle] hot update failed, reloading:", e);
      return reload(), false;
    }
    return true;
  }
  function catchUp() {
    if (!ran) return; // asked again below, once the bundle has run
    fetch("__UPDATES__?rev=" + REV).then(function (response) {
      return response.ok ? response.json() : [];
    }).then(function (missed) { missed.every(apply); }, function () {});
  }
  function handle(type, data) {
    if (type === "builderror") showError(data);
    else if (type === "clear") { clearError(); catchUp(); }
    else if (ran) apply(JSON.parse(JSON.parse(data)));
  }
  function open() {
    es = new EventSource("__RELOAD__");
    es.onopen = catchUp;
    EVENTS.forEach(function (type) {
      es.addEventListener(type, function (event) {
        if (type === "builderror") lastError = event.data;
        else lastError = null;
        if (channel) channel.postMessage({ type: type, data: event.data });
        handle(type, event.data);
      });
    });
  }
  function join() {
    if (!navigator.locks || typeof BroadcastChannel !== "function") return open();
    var mine = (channel = new BroadcastChannel(NAME));
    mine.onmessage = function (event) {
      var m = event.data;
      if (!m || typeof m.type !== "string") return;
      if (m.type === "hello") {
        if (es && lastError !== null) mine.postMessage({ type: "builderror", data: lastError });
      } else if (EVENTS.indexOf(m.type) >= 0) {
        handle(m.type, m.data);
      }
    };
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    abort = controller;
    navigator.locks.request(NAME, controller ? { signal: controller.signal } : {}, function () {
      if (channel !== mine) return;
      open();
      return new Promise(function (resolve) { release = resolve; });
    }).catch(function () {
      // Aborted by leave(), or locks refused here: stream directly unless gone.
      if (channel === mine && !es) open();
    });
    mine.postMessage({ type: "hello" });
    catchUp();
  }
  function leave() {
    if (es) { es.close(); es = null; }
    if (channel) { channel.close(); channel = null; }
    if (release) { release(); release = null; }
    if (abort) { abort.abort(); abort = null; }
    lastError = null;
  }
  document.addEventListener("DOMContentLoaded", function () {
    ran = true;
    catchUp();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") clearError();
  });
  addEventListener("pagehide", leave);
  addEventListener("pageshow", function (event) {
    if (event.persisted && !es && !channel) join();
  });
  join();
})();
