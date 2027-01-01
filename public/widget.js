/* Triple S site chat widget (Hebrew, RTL). Embed:
 *   <script src="https://HOST/widget.js" data-persona="igor|shimshon" defer></script>
 * Legacy: data-site="storage" → igor, data-site="solar" → shimshon.
 * All model output is rendered with textContent (never innerHTML). */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || window.__tssChatLoaded) return;
  window.__tssChatLoaded = true;

  var BASE = new URL(script.src, location.href).origin;
  var site = script.getAttribute("data-site");
  var persona = script.getAttribute("data-persona") || (site === "storage" ? "igor" : "shimshon");
  if (persona !== "igor" && persona !== "shimshon") persona = "shimshon";
  var NAMES = { igor: "איגור – יועץ אגירה", shimshon: "שמשון – יועץ סולארי" };
  var GREET = {
    igor: "שלום, אני איגור, היועץ הדיגיטלי של טריפל אס אנרגיה מתחדשת לאגירה. במה אפשר לעזור?",
    shimshon: "שלום, אני שמשון, היועץ הדיגיטלי של טריפל אס אנרגיה מתחדשת לאנרגיה סולארית. במה אפשר לעזור?"
  };

  /* Service handoff: «שירות טריפל אס» (בן system). Always opened in a new tab, never framed. */
  var SOURCE = { igor: ["triples-storage.co.il", "איגור"], shimshon: ["triplesolar.co.il", "שמשון"] };
  var serviceUrl = "https://app.triplesolar.co.il/service-chat?source_site=" + SOURCE[persona][0] + "&bot_name=" + encodeURIComponent(SOURCE[persona][1]);
  function safeUrl(u) { return typeof u === "string" && /^https?:\/\/[^\s]+$/i.test(u) ? u : ""; }
  var configLoaded = false;
  function loadConfig(cb) {
    if (configLoaded) return;
    configLoaded = true;
    fetch(BASE + "/api/config", { credentials: "omit" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var u = j && j.personas && j.personas[persona] && safeUrl(j.personas[persona].serviceUrl);
      if (u) { serviceUrl = u; cb(u); }
    }).catch(function () { /* keep the default */ });
  }

  function token() {
    var k = "tss-chat-token.v1", t = null;
    try { t = localStorage.getItem(k); } catch (e) { /* storage blocked */ }
    if (!t) {
      var a = new Uint8Array(24); crypto.getRandomValues(a);
      t = Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      try { localStorage.setItem(k, t); } catch (e) { /* ignore */ }
    }
    return t;
  }
  var SKEY = "tss-chat-session." + persona;
  function getSession() { try { return sessionStorage.getItem(SKEY) || ""; } catch (e) { return ""; } }
  function setSession(v) { try { sessionStorage.setItem(SKEY, v); } catch (e) { /* ignore */ } }

  var css = "" +
    ".tss-btn{position:fixed;bottom:20px;left:20px;z-index:2147483000;border:0;border-radius:999px;padding:14px 18px;background:#0b5;color:#fff;font:600 15px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);cursor:pointer}" +
    ".tss-panel{position:fixed;bottom:80px;left:20px;z-index:2147483000;width:min(380px,calc(100vw - 24px));height:min(560px,calc(100vh - 110px));display:none;flex-direction:column;background:#fff;color:#111;border-radius:14px;box-shadow:0 8px 32px rgba(0,0,0,.25);font:15px/1.5 system-ui,sans-serif;direction:rtl;overflow:hidden}" +
    ".tss-panel.open{display:flex}.tss-head{padding:12px 14px;background:#0b5;color:#fff;font-weight:700;display:flex;justify-content:space-between;align-items:center}" +
    ".tss-head button{background:none;border:0;color:#fff;font-size:20px;cursor:pointer}.tss-log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px}" +
    ".tss-m{max-width:85%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word}.tss-u{align-self:flex-start;background:#e8f5ee}.tss-a{align-self:flex-end;background:#f2f2f2}" +
    ".tss-d{display:block;margin-top:6px;font-size:12px;color:#555}.tss-row{display:flex;gap:6px;padding:10px;border-top:1px solid #eee}" +
    ".tss-row textarea{flex:1;resize:none;border:1px solid #ccc;border-radius:8px;padding:8px;font:inherit;height:42px}.tss-row button,.tss-lead button{border:0;border-radius:8px;background:#0b5;color:#fff;padding:0 14px;font:inherit;cursor:pointer}" +
    ".tss-link{background:none;border:0;color:#075;text-decoration:underline;cursor:pointer;font:inherit;padding:0 12px 8px;text-align:right}" +
    ".tss-lead{display:none;flex-direction:column;gap:6px;padding:10px;border-top:1px solid #eee}.tss-lead.open{display:flex}.tss-lead input{border:1px solid #ccc;border-radius:8px;padding:7px;font:inherit}.tss-lead button{padding:8px}" +
    ".tss-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.tss-act{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;box-sizing:border-box;padding:8px 14px;border-radius:999px;border:1.5px solid #0b5;background:#fff;color:#064;font:600 14px/1.25 system-ui,sans-serif;text-decoration:none;cursor:pointer;text-align:center}" +
    ".tss-act:hover{background:#e8f5ee}.tss-act:focus-visible{outline:3px solid #075;outline-offset:2px}.tss-act.tss-svc{border-color:#c2410c;color:#9a3412}.tss-act.tss-svc:hover{background:#fff1e8}" +
    ".tss-act svg{width:14px;height:14px;flex:0 0 auto}.tss-sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}" +
    "@media (max-width:480px){.tss-acts{flex-direction:column}.tss-act{width:100%;min-height:44px}}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var btn = el("button", "tss-btn", "צ'אט עם " + NAMES[persona].split(" ")[0]);
  btn.type = "button"; btn.setAttribute("aria-expanded", "false");
  var panel = el("div", "tss-panel"); panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", NAMES[persona]); panel.lang = "he";
  var head = el("div", "tss-head"); head.appendChild(el("span", null, NAMES[persona]));
  var close = el("button", null, "×"); close.type = "button"; close.setAttribute("aria-label", "סגירה"); head.appendChild(close);
  var log = el("div", "tss-log"); log.setAttribute("aria-live", "polite");
  var leadLink = el("button", "tss-link", "השאירו פרטים ונציג יחזור אליכם"); leadLink.type = "button";
  var lead = el("form", "tss-lead");
  var fName = el("input"); fName.placeholder = "שם מלא"; fName.required = true; fName.maxLength = 120; fName.autocomplete = "name";
  var fPhone = el("input"); fPhone.placeholder = "טלפון"; fPhone.type = "tel"; fPhone.required = true; fPhone.autocomplete = "tel";
  var fCity = el("input"); fCity.placeholder = "יישוב (לא חובה)"; fCity.maxLength = 80;
  var fSend = el("button", null, "שליחה"); fSend.type = "submit";
  [fName, fPhone, fCity, fSend].forEach(function (x) { lead.appendChild(x); });
  var row = el("div", "tss-row");
  var input = el("textarea"); input.placeholder = "כתבו הודעה…"; input.maxLength = 2000; input.setAttribute("aria-label", "הודעה");
  var send = el("button", null, "שליחה"); send.type = "button";
  row.appendChild(input); row.appendChild(send);
  [head, log, leadLink, lead, row].forEach(function (x) { panel.appendChild(x); });
  document.body.appendChild(btn); document.body.appendChild(panel);

  function bubble(cls, text) { var b = el("div", "tss-m " + cls, text); log.appendChild(b); log.scrollTop = log.scrollHeight; return b; }
  var EXT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  /* New-tab anchor (never an iframe). The label is plain text; the icon is static markup. */
  function serviceLink(href, label) {
    var a = el("a", "tss-act tss-svc");
    a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.appendChild(el("span", null, label));
    a.insertAdjacentHTML("beforeend", EXT);
    a.appendChild(el("span", "tss-sr", " (נפתח בלשונית חדשה)"));
    return a;
  }
  var greeted = false, entryLink = null;
  function greet() {
    var b = bubble("tss-a", GREET[persona]);
    var acts = el("div", "tss-acts"); acts.setAttribute("role", "group"); acts.setAttribute("aria-label", "במה אפשר לעזור?");
    var sales = el("button", "tss-act", "שאלה / הצעת מחיר"); sales.type = "button";
    sales.addEventListener("click", function () { input.focus(); });
    entryLink = serviceLink(serviceUrl, "תקלה / שירות");
    acts.appendChild(sales); acts.appendChild(entryLink); b.appendChild(acts);
  }
  function toggle(open) {
    panel.classList.toggle("open", open); btn.setAttribute("aria-expanded", String(open));
    if (open && !greeted) { greeted = true; greet(); loadConfig(function (u) { if (entryLink) entryLink.href = u; }); }
    if (open) input.focus();
  }
  btn.addEventListener("click", function () { toggle(!panel.classList.contains("open")); });
  close.addEventListener("click", function () { toggle(false); });
  leadLink.addEventListener("click", function () { lead.classList.toggle("open"); });

  var transcript = [];
  var sending = false;
  function ask() {
    var text = input.value.trim();
    if (!text || sending) return;
    sending = true; send.disabled = true; input.value = "";
    bubble("tss-u", text); transcript.push("לקוח: " + text);
    var out = bubble("tss-a", ""), body = el("span", null, ""), answer = "";
    out.appendChild(body);
    var payload = { persona: persona, message: text, token: token() };
    var sid = getSession(); if (sid) payload.sessionId = sid;
    fetch(BASE + "/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
      .then(function (res) {
        if (!res.ok || !res.body) {
          if (res.status === 404) setSession("");
          return res.json().catch(function () { return {}; }).then(function (j) {
            body.textContent = j.error || "אירעה תקלה. נסו שוב.";
            if (res.status === 503 || res.status === 429) lead.classList.add("open");
          });
        }
        var reader = res.body.getReader(), dec = new TextDecoder(), buf = "";
        function handle(block) {
          var ev = "message", data = "";
          block.split("\n").forEach(function (l) { if (l.indexOf("event:") === 0) ev = l.slice(6).trim(); else if (l.indexOf("data:") === 0) data += l.slice(5).trim(); });
          if (!data) return;
          var d; try { d = JSON.parse(data); } catch (e) { return; }
          if (ev === "session" && d.sessionId) setSession(d.sessionId);
          else if (ev === "delta") { answer += d.text; body.textContent = answer; log.scrollTop = log.scrollHeight; }
          else if (ev === "error") body.textContent = d.error;
          else if (ev === "done") {
            if (d.disclaimer && answer.indexOf(d.disclaimer) === -1) out.appendChild(el("small", "tss-d", d.disclaimer));
            var hu = d.handoff && safeUrl(d.handoff.url);
            if (hu) { var acts = el("div", "tss-acts"); acts.appendChild(serviceLink(hu, "פתיחת קריאת שירות")); out.appendChild(acts); log.scrollTop = log.scrollHeight; }
          }
        }
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) { if (buf.trim()) handle(buf); return; }
            buf += dec.decode(r.value, { stream: true });
            var i; while ((i = buf.indexOf("\n\n")) !== -1) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); }
            return pump();
          });
        }
        return pump().then(function () { if (answer) transcript.push("יועץ: " + answer); });
      })
      .catch(function () { body.textContent = "אין חיבור לשירות כרגע. אפשר להשאיר פרטים או להתקשר 074-710-74-31."; })
      .then(function () { sending = false; send.disabled = false; });
  }
  send.addEventListener("click", ask);
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } });

  lead.addEventListener("submit", function (e) {
    e.preventDefault();
    fSend.disabled = true;
    var p = { persona: persona, name: fName.value.trim(), phone: fPhone.value.trim(), city: fCity.value.trim(), pageUrl: location.href.slice(0, 1000), summary: transcript.join("\n").slice(-4000) };
    var sid = getSession(); if (sid) p.sessionId = sid;
    fetch(BASE + "/api/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (x.ok) { lead.classList.remove("open"); bubble("tss-a", "תודה! הפרטים התקבלו ונציג של טריפל אס יחזור אליכם."); lead.reset(); }
        else bubble("tss-a", x.j.error || "לא הצלחנו לשמור את הפרטים. נסו שוב.");
      })
      .catch(function () { bubble("tss-a", "לא הצלחנו לשמור את הפרטים. אפשר להתקשר 074-710-74-31."); })
      .then(function () { fSend.disabled = false; });
  });
})();
