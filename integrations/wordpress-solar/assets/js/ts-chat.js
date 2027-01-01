/* ts-chat.js — «שמשון» AI chat widget (1.1.4.13 – service handoff). Config: window.tsChat (inc/chat-widget.php).
 * Streams POST {api}/api/chat (SSE events: session, delta, tool, done, error). Anonymous sessionId + token
 * and a short transcript live in localStorage. Lead form → WP REST ts-solar/v1/chat-lead + {api}/api/leads.
 * Opening the chat closes the #tsfab panel, and opening #tsfab closes the chat.
 * Service handoff («שירות טריפל אס»): the welcome bubble offers «שאלה / הצעת מחיר» (focus the input) and
 * «תקלה / שירות» (service page in a NEW TAB, never an iframe). When a reply's `done` event carries
 * `handoff.url`, a «פתיחת קריאת שירות» link is added under it. The service URL comes from {api}/api/config
 * (fetched once, on first open); window.tsChat.serviceUrl overrides it. wpLeadUrl is optional (staging previews). */
(function () {
  "use strict";
  var C = window.tsChat || {};
  var root = document.getElementById("tsch");
  var launch = document.getElementById("tsch-launch");
  if (!root || !launch || !C.api || !window.fetch) return;

  var html = document.documentElement;
  var API = String(C.api).replace(/\/+$/, "");
  var PERSONA = C.persona || "shimshon";
  var PHONE = C.phone || "074-710-74-31";
  var TEL = "tel:" + PHONE.replace(/\D/g, "");
  var DISC = C.disclaimer || "החישוב לפי החלטות רשות החשמל 75705 ו-75704 (2027–2031). ט.ל.ח.";
  var KEY = "ts-shimshon-chat";
  var MAX_KEEP = 40;
  function safeUrl(u) { return typeof u === "string" && /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : ""; }
  var SERVICE_URL = safeUrl(C.serviceUrl) ||
    "https://app.triplesolar.co.il/service-chat?source_site=triplesolar.co.il&bot_name=" + encodeURIComponent("שמשון");

  var log = root.querySelector(".tsch-log");
  var msgs = root.querySelector(".tsch-msgs");
  var welcome = root.querySelector(".tsch-welcome");
  var live = root.querySelector(".tsch-live");
  var inForm = root.querySelector(".tsch-in");
  var input = root.querySelector("#tsch-q");
  var sendBtn = root.querySelector(".tsch-send");
  var leadTg = root.querySelector("[data-tsch-lead]");
  var lead = root.querySelector(".tsch-lead");
  var leadErr = lead.querySelector(".tsch-lead-err");
  var leadBtn = lead.querySelector(".tsch-send-lead");
  var avatarSvg = (root.querySelector(".tsch-welcome .tsch-av") || {}).outerHTML || "";

  var TOOL_LABEL = {
    estimate_solar_system: "חישוב לפי מחשבון טריפל אס"
  };
  /* Known result fields (shown only when the service sends them; nothing is computed here). */
  var FIELDS = [
    ["roofAreaSqm", "שטח גג (מ״ר)"],
    ["systemKwp", "הספק מערכת (kWp)"],
    ["inverterAcKw", "ממיר (kW AC)"],
    ["annualKwhYear1", "ייצור בשנה הראשונה (קוט״ש)"],
    ["annualRevenueIlsYear1", "הכנסה בשנה הראשונה (₪)"],
    ["revenue25YearsIls", "הכנסה ל-25 שנה (₪)"],
    ["effectiveRateAgorot", "תעריף אפקטיבי (אג׳)"]
  ];

  /* ---------- Track (GA4 when present) ---------- */
  function track(ev, p) {
    try {
      p = Object.assign({ site: "triplesolar", persona: PERSONA }, p || {});
      if (window.gtag) window.gtag("event", ev, p);
      (window.dataLayer = window.dataLayer || []).push(Object.assign({ event: ev }, p));
    } catch (e) {}
  }

  /* ---------- State (localStorage) ---------- */
  function randToken() {
    var a = new Uint8Array(32), s = "", i;
    (window.crypto || window.msCrypto).getRandomValues(a);
    for (i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function load() {
    var st = null;
    try { st = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
    if (!st || typeof st !== "object" || !/^[A-Za-z0-9_-]{32,128}$/.test(st.token || "")) st = { token: randToken(), sessionId: "", msgs: [] };
    if (!Array.isArray(st.msgs)) st.msgs = [];
    return st;
  }
  var state = load();
  function save() {
    state.msgs = state.msgs.slice(-MAX_KEEP);
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }
  function resetSession() {
    state = { token: randToken(), sessionId: "", msgs: [] };
    save();
  }

  /* ---------- Rendering ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  /* Minimal, safe formatting: escape → **bold**, bare URLs and the phone number as links. */
  function fmt(t) {
    var s = esc(t);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/074-?710-?74-?31/g, function (m) { return '<a href="' + TEL + '">' + m + "</a>"; });
    return s;
  }
  function scrollEnd() { log.scrollTop = log.scrollHeight; }
  function bubble(role, text) {
    var m = document.createElement("div");
    m.className = "tsch-msg " + (role === "user" ? "tsch-u" : "tsch-a");
    m.innerHTML = (role === "user" ? "" : avatarSvg) + '<div class="tsch-b"></div>';
    var b = m.querySelector(".tsch-b");
    if (text) b.innerHTML = fmt(text);
    msgs.appendChild(m);
    scrollEnd();
    return b;
  }
  function addDisclaimer(b, text) {
    if (b.querySelector(".tsch-disc")) return;
    var p = document.createElement("p");
    p.className = "tsch-disc";
    p.textContent = text || DISC;
    b.appendChild(p);
  }
  function addCard(b, name, data) {
    var card = document.createElement("div");
    card.className = "tsch-card";
    card.innerHTML = '<p class="tsch-card-h"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/></svg><span></span></p>';
    card.querySelector("span").textContent = TOOL_LABEL[name] || "חישוב לפי מחשבון טריפל אס";
    var r = data && typeof data === "object" ? (data.result && typeof data.result === "object" ? data.result : data) : null;
    if (r) {
      var dl = document.createElement("dl"), n = 0;
      if (r.overLowVoltageCap && r.message) {
        var p = document.createElement("p"); p.textContent = String(r.message); card.appendChild(p);
      }
      FIELDS.forEach(function (f) {
        var v = r[f[0]];
        if (typeof v !== "number" || !isFinite(v)) return;
        var dt = document.createElement("dt"), dd = document.createElement("dd");
        dt.textContent = f[1];
        dd.textContent = v.toLocaleString("he-IL", { maximumFractionDigits: 2 });
        dl.appendChild(dt); dl.appendChild(dd); n++;
      });
      if (n) card.appendChild(dl);
    }
    // Card(s) and the reply share one column next to the avatar.
    var col = b.parentNode;
    if (!col.classList.contains("tsch-col")) {
      col = document.createElement("div");
      col.className = "tsch-col";
      b.parentNode.insertBefore(col, b);
      col.appendChild(b);
    }
    col.insertBefore(card, b);
    scrollEnd();
  }
  function errorBubble(text) {
    var b = bubble("assistant", "");
    b.parentNode.classList.add("tsch-err");
    b.innerHTML = fmt(text) + '<span class="tsch-ctas"><button type="button" class="tsch-cta" data-tsch-lead-open>השאירו פרטים לנציג</button><a class="tsch-cta is-alt" href="' + TEL + '">חייגו ' + esc(PHONE) + "</a></span>";
    live.textContent = text;
    scrollEnd();
  }
  /* ---------- Service handoff («שירות טריפל אס», new tab only) ---------- */
  var EXT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>';
  function serviceLink(href, label, where) {
    var a = document.createElement("a");
    a.className = "tsch-act is-svc";
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.innerHTML = '<span></span>' + EXT_ICON + '<span class="screen-reader-text"> (נפתח בלשונית חדשה)</span>';
    a.firstChild.textContent = label;
    a.addEventListener("click", function () { track("chat_service_open", { where: where }); });
    return a;
  }
  function addHandoff(b, url) {
    url = safeUrl(url);
    if (!url || b.querySelector(".tsch-acts")) return;
    var g = document.createElement("span");
    g.className = "tsch-acts";
    g.appendChild(serviceLink(url, "פתיחת קריאת שירות", "reply"));
    var disc = b.querySelector(".tsch-disc");
    b.insertBefore(g, disc || null);
  }
  // Opening choice: one group inside the welcome bubble (the welcome block is static, so it never duplicates).
  var entryLink = null;
  (function () {
    var wb = welcome.querySelector(".tsch-msg .tsch-b");
    if (!wb || wb.querySelector(".tsch-acts")) return;
    var g = document.createElement("span");
    g.className = "tsch-acts is-entry";
    g.setAttribute("role", "group");
    g.setAttribute("aria-label", "במה אפשר לעזור?");
    var sales = document.createElement("button");
    sales.type = "button";
    sales.className = "tsch-act";
    sales.textContent = "שאלה / הצעת מחיר";
    sales.addEventListener("click", function () { track("chat_entry_sales"); input.focus(); });
    entryLink = serviceLink(SERVICE_URL, "תקלה / שירות", "entry");
    g.appendChild(sales);
    g.appendChild(entryLink);
    wb.appendChild(g);
  })();
  var cfgLoaded = !!safeUrl(C.serviceUrl);
  function loadServiceConfig() {
    if (cfgLoaded) return;
    cfgLoaded = true;
    fetch(API + "/api/config", { credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        var u = j && j.personas && j.personas[PERSONA] && safeUrl(j.personas[PERSONA].serviceUrl);
        if (u) { SERVICE_URL = u; if (entryLink) entryLink.href = u; }
      })
      .catch(function () {});
  }

  function renderHistory() {
    msgs.innerHTML = "";
    state.msgs.forEach(function (m) {
      var b = bubble(m.role, m.text);
      if (m.role !== "user" && m.tools && m.tools.length) m.tools.forEach(function (t) { addCard(b, t, null); });
      if (m.role !== "user" && m.handoff) addHandoff(b, m.handoff);
      if (m.disc) addDisclaimer(b, m.disc);
    });
    welcome.hidden = state.msgs.length > 0;
  }

  /* ---------- Open / close ---------- */
  var lastFocus = null, rendered = false;
  function isOpen() { return !root.hidden; }
  function open() {
    if (isOpen()) return;
    var F = document.getElementById("tsfab");
    if (F && F.classList.contains("open") && window.tsFab && window.tsFab.close) window.tsFab.close();
    if (!rendered) { renderHistory(); rendered = true; }
    loadServiceConfig();
    lastFocus = document.activeElement;
    root.hidden = false;
    html.classList.add("ts-chat-open");
    launch.setAttribute("aria-expanded", "true");
    scrollEnd();
    setTimeout(function () { input.focus({ preventScroll: true }); }, 30);
    track("chat_open");
  }
  function close() {
    if (!isOpen()) return;
    root.hidden = true;
    html.classList.remove("ts-chat-open");
    launch.setAttribute("aria-expanded", "false");
    var t = lastFocus && document.contains(lastFocus) && lastFocus !== document.body && !lastFocus.closest("#tsfab") ? lastFocus : launch;
    try { t.focus({ preventScroll: true }); } catch (e) {}
  }
  launch.hidden = false;
  // 1.1.4.12 – desktop: sit on top of the #tsfab stack (right edge). --tsch-lb = viewport bottom → stack top + gap.
  var mqDesk = window.matchMedia ? window.matchMedia("(min-width: 1024px)") : null;
  function place() {
    var fab = document.querySelector("#tsfab .fab"), v = "";
    if (mqDesk && mqDesk.matches && fab) {
      var r = fab.getBoundingClientRect();
      if (r.height > 0) v = Math.round(html.clientHeight - r.top + 14) + "px";
    }
    if (v) launch.style.setProperty("--tsch-lb", v); else launch.style.removeProperty("--tsch-lb");
  }
  place();
  window.addEventListener("resize", place);
  window.addEventListener("load", place);
  if (mqDesk) { if (mqDesk.addEventListener) mqDesk.addEventListener("change", place); else if (mqDesk.addListener) mqDesk.addListener(place); }
  var fabBox = document.querySelector("#tsfab .fab");
  if (fabBox && window.ResizeObserver) new ResizeObserver(place).observe(fabBox);
  // Let the back-to-top button re-check what sits in the bottom-left corner (ts-engage.js lifts it above us).
  try { window.dispatchEvent(new Event("resize")); } catch (e) {}
  launch.addEventListener("click", open);
  root.querySelector("[data-tsch-close]").addEventListener("click", close);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && isOpen()) close(); });
  // #tsfab opened (calculator / contact) → close the chat.
  var F = document.getElementById("tsfab");
  if (F && window.MutationObserver) {
    new MutationObserver(function () { if (F.classList.contains("open")) close(); }).observe(F, { attributes: true, attributeFilter: ["class"] });
  }
  window.tsChatWidget = { open: open, close: close };

  /* ---------- New conversation ---------- */
  var ctrl = null;
  root.querySelector("[data-tsch-new]").addEventListener("click", function () {
    if (ctrl) { try { ctrl.abort(); } catch (e) {} ctrl = null; }
    resetSession();
    renderHistory();
    setBusy(false);
    toggleLead(false);
    input.value = "";
    input.focus();
    track("chat_new");
  });

  /* ---------- Sending ---------- */
  var busy = false;
  function setBusy(v) { busy = v; sendBtn.disabled = v; root.querySelectorAll(".tsch-chip").forEach(function (c) { c.disabled = v; }); }
  function autoGrow() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 120) + "px"; }
  input.addEventListener("input", autoGrow);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); inForm.requestSubmit ? inForm.requestSubmit() : submit(); }
  });
  inForm.addEventListener("submit", function (e) { e.preventDefault(); submit(); });
  root.querySelectorAll("[data-tsch-q]").forEach(function (c) {
    c.addEventListener("click", function () { ask(c.getAttribute("data-tsch-q")); });
  });
  function submit() {
    var t = input.value.trim();
    if (!t || busy) return;
    if (t.length > 2000) t = t.slice(0, 2000);
    input.value = "";
    autoGrow();
    ask(t);
  }

  function parseSSE(buf, onEvent) {
    var parts = buf.split(/\r?\n\r?\n/), rest = parts.pop();
    parts.forEach(function (block) {
      var ev = "message", data = [];
      block.split(/\r?\n/).forEach(function (line) {
        if (line.indexOf("event:") === 0) ev = line.slice(6).trim();
        else if (line.indexOf("data:") === 0) data.push(line.slice(5).replace(/^ /, ""));
      });
      if (!data.length) return;
      var d;
      try { d = JSON.parse(data.join("\n")); } catch (e) { d = { text: data.join("\n") }; }
      onEvent(ev, d);
    });
    return rest;
  }

  function ask(text, retried) {
    if (busy) return;
    welcome.hidden = true;
    if (!retried) {
      bubble("user", text);
      state.msgs.push({ role: "user", text: text });
      save();
      track("chat_message");
    }
    setBusy(true);
    var b = bubble("assistant", "");
    b.innerHTML = '<span class="tsch-wait" aria-hidden="true"><i></i><i></i><i></i></span>';
    var answer = "", tools = [], disc = "", handoff = "", started = false, finished = false;
    var body = { persona: PERSONA, message: text, token: state.token };
    if (state.sessionId) body.sessionId = state.sessionId;
    ctrl = window.AbortController ? new AbortController() : null;
    var myCtrl = ctrl;

    function paint() {
      if (!started) { started = true; b.innerHTML = ""; b.classList.add("is-typing"); }
      b.innerHTML = fmt(answer);
      b.classList.add("is-typing");
      scrollEnd();
    }
    function fail(msg) {
      var m = b.closest(".tsch-msg");
      if (m) m.remove();
      errorBubble(msg || "אירעה תקלה בשירות. נסו שוב, או השאירו פרטים ונציג יחזור אליכם בטלפון " + PHONE + ".");
    }
    function finish() {
      if (finished) return;
      finished = true;
      b.classList.remove("is-typing");
      if (!answer && !tools.length) { fail(); return; }
      if (!disc && (tools.length || /\d/.test(answer.replace(/074-?710-?74-?31|41772/g, "")))) disc = DISC;
      if (handoff) { addHandoff(b, handoff); track("chat_service_offer"); }
      if (disc) addDisclaimer(b, disc);
      var entry = { role: "assistant", text: answer };
      if (tools.length) entry.tools = tools;
      if (handoff) entry.handoff = handoff;
      if (disc) entry.disc = disc;
      state.msgs.push(entry);
      save();
      live.textContent = answer;
      scrollEnd();
    }
    function onEvent(ev, d) {
      if (ev === "session" && d && d.sessionId) { state.sessionId = d.sessionId; save(); }
      else if (ev === "delta" && d && typeof d.text === "string") { answer += d.text; paint(); }
      else if (ev === "tool" && d) {
        tools.push(d.name || "");
        if (!started) { started = true; b.innerHTML = ""; }
        addCard(b, d.name, d);
        if (d.result && d.result.disclaimer) disc = d.result.disclaimer; // Shown once, under the reply.
      } else if (ev === "done") {
        if (d && d.sessionId) state.sessionId = d.sessionId;
        if (d && d.disclaimer) disc = d.disclaimer;
        if (d && d.handoff) handoff = safeUrl(d.handoff.url);
        finish();
      } else if (ev === "error") {
        finished = true;
        fail(d && d.error);
      }
    }

    fetch(API + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal: myCtrl ? myCtrl.signal : undefined,
      credentials: "omit"
    }).then(function (res) {
      var ct = res.headers.get("content-type") || "";
      if (!res.ok || ct.indexOf("text/event-stream") < 0) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (res.status === 404 && state.sessionId && !retried) {
            // Session expired on the server: start a fresh one and resend once.
            state.sessionId = ""; state.token = randToken(); save();
            b.closest(".tsch-msg").remove();
            setBusy(false);
            ask(text, true);
            return;
          }
          finished = true;
          if (res.status === 503) {
            fail((j && j.error) || "שירות הצ'אט האוטומטי אינו זמין כרגע. אפשר להשאיר פרטים ונציג יחזור אליכם, או להתקשר " + PHONE + ".");
          } else {
            fail(j && j.error);
          }
          track("chat_error", { status: res.status });
        });
      }
      if (!res.body || !res.body.getReader) {
        return res.text().then(function (t) { parseSSE(t + "\n\n", onEvent); finish(); });
      }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = "";
      return (function pump() {
        return reader.read().then(function (r) {
          if (r.done) { buf = parseSSE(buf + dec.decode() + "\n\n", onEvent); finish(); return; }
          buf = parseSSE(buf + dec.decode(r.value, { stream: true }), onEvent);
          if (!finished) return pump();
        });
      })();
    }).catch(function (e) {
      if (e && e.name === "AbortError") return;
      if (finished) return;
      if (answer) finish(); // Connection dropped mid-answer: keep what arrived.
      else { finished = true; fail(); }
    }).then(function () {
      if (ctrl === myCtrl) { ctrl = null; setBusy(false); }
    });
  }

  /* ---------- Lead form ---------- */
  function toggleLead(v) {
    if (typeof v !== "boolean") v = lead.hidden;
    lead.hidden = !v;
    leadTg.setAttribute("aria-expanded", v ? "true" : "false");
    if (v) {
      var n = lead.querySelector("[name=name]");
      setTimeout(function () { n.focus(); }, 20);
      track("chat_lead_open");
    }
  }
  leadTg.addEventListener("click", function () { toggleLead(); });
  root.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("[data-tsch-lead-open]")) toggleLead(true);
  });

  function normPhone(raw) {
    raw = String(raw || "").trim();
    if (!/^[\d\s+()\-.]{7,25}$/.test(raw)) return "";
    var d = raw.replace(/\D/g, "");
    if (d.indexOf("00") === 0) d = d.slice(2);
    if (d.indexOf("972") === 0) d = "0" + d.slice(3);
    if (d.indexOf("00") === 0) return "";
    return /^(05\d{8}|07\d{8}|0[23489]\d{7})$/.test(d) ? d : "";
  }
  function summary() {
    var q = state.msgs.filter(function (m) { return m.role === "user"; }).map(function (m) { return m.text.replace(/\s+/g, " ").slice(0, 200); });
    if (!q.length) return "";
    var used = [];
    state.msgs.forEach(function (m) { (m.tools || []).forEach(function (t) { if (used.indexOf(t) < 0) used.push(t); }); });
    var s = "שאלות הלקוח בצ'אט: " + q.map(function (t, i) { return (i + 1) + ") " + t; }).join(" | ");
    if (used.length) s += "\nבוצע חישוב במחשבון טריפל אס (" + used.join(", ") + ").";
    return s.slice(0, 1500);
  }
  function post(url, data) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), credentials: url.indexOf(API) === 0 ? "omit" : "same-origin" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j && j.ok !== false, status: r.status, j: j }; }); })
      .catch(function () { return { ok: false, status: 0, j: {} }; });
  }
  lead.addEventListener("input", function (e) {
    if (e.target.getAttribute("aria-invalid") === "true") e.target.removeAttribute("aria-invalid");
  });
  lead.addEventListener("submit", function (e) {
    e.preventDefault();
    var f = lead.elements;
    var name = f.name.value.trim(), phone = normPhone(f.phone.value);
    f.name.setAttribute("aria-invalid", name.length < 2 ? "true" : "false");
    f.phone.setAttribute("aria-invalid", phone ? "false" : "true");
    if (name.length < 2 || !phone) {
      leadErr.textContent = "נא למלא שם מלא ומספר טלפון ישראלי תקין.";
      leadErr.hidden = false;
      (name.length < 2 ? f.name : f.phone).focus();
      return;
    }
    leadErr.hidden = true;
    leadBtn.disabled = true;
    var page = location.href.split("#")[0];
    var data = {
      name: name, phone: phone, city: f.city.value.trim(), notes: f.notes.value.trim(),
      pageUrl: page, summary: summary(), website: f.website.value
    };
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(state.sessionId || "")) data.sessionId = state.sessionId;
    var svc = { persona: PERSONA, name: name, phone: phone, city: data.city, notes: data.notes, interest: C.isStaging ? "סביבת בדיקה – לא לטיפול" : "בקשת נציג / הצעת מחיר", pageUrl: /^https?:/.test(page) ? page : "", summary: data.summary };
    if (data.sessionId) svc.sessionId = data.sessionId;
    // 1. WordPress (email to the sales inbox; skipped when wpLeadUrl is not configured, e.g. staging previews),
    // 2. the shared chat service (→ intake when configured).
    (C.wpLeadUrl ? post(C.wpLeadUrl, data) : Promise.resolve({ ok: false, status: 0, j: {} })).then(function (wp) {
      return (data.website ? Promise.resolve({ ok: true }) : post(API + "/api/leads", svc)).then(function (api) {
        leadBtn.disabled = false;
        if (wp.ok || api.ok) {
          lead.reset();
          toggleLead(false);
          var msg = C.isStaging
            ? "סביבת בדיקה – הפרטים נרשמו בשרת הצ'אט כבדיקה בלבד ולא נשלחו לאתר."
            : "תודה " + name + "! הפרטים התקבלו ונציג של טריפל אס יחזור אליכם בהקדם. אפשר גם להתקשר " + PHONE + ".";
          bubble("assistant", msg);
          state.msgs.push({ role: "assistant", text: msg });
          save();
          live.textContent = msg;
          track("chat_lead_submit", { wp: wp.ok ? 1 : 0, api: api.ok ? 1 : 0 });
        } else {
          leadErr.textContent = (wp.j && wp.j.error) || (api.j && api.j.error) || ("השליחה לא הצליחה. אפשר להתקשר " + PHONE + ".");
          leadErr.hidden = false;
          track("chat_lead_error", { wp: wp.status, api: api.status });
        }
      });
    });
  });
})();
