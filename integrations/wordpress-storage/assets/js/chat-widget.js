/* «איגור» – storage-advisor chat widget (theme 0.1.14 – service handoff). Config: window.TSS_CHAT_CONFIG (inc/chat-widget.php).
 * No network request happens until the visitor opens the chat (one GET {api}/api/config for the service link),
 * sends a message or sends a lead.
 * Service handoff («שירות טריפל אס»): the welcome bubble offers «שאלה / הצעת מחיר» (focus the input) and
 * «תקלה / שירות» (service page in a NEW TAB, never an iframe). When a reply's `done` event carries `handoff.url`,
 * a «פתיחת קריאת שירות» link is added under it. TSS_CHAT_CONFIG.serviceUrl overrides the fetched URL. */
(function () {
	'use strict';
	var d = document, root = d.getElementById('tsc');
	if (!root) return;
	var CFG = window.TSS_CHAT_CONFIG || {};
	var API = String(CFG.api || root.getAttribute('data-api') || '').replace(/\/+$/, '');
	var PERSONA = CFG.persona || 'igor';
	var PHONE = CFG.phone || '074-710-74-31';
	var PHONE_HREF = CFG.phoneHref || 'tel:0747107431';
	var K = { token: 'tss-igor-token', session: 'tss-igor-session', log: 'tss-igor-log' };
	function safeUrl(u) { return typeof u === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : ''; }
	var SERVICE_URL = safeUrl(CFG.serviceUrl) ||
		'https://app.triplesolar.co.il/service-chat?source_site=triples-storage.co.il&bot_name=' + encodeURIComponent('איגור');

	var drawer = d.getElementById('tsc-drawer');
	var log = root.querySelector('[data-tsc-log]');
	var chips = root.querySelector('[data-tsc-chips]');
	var ask = root.querySelector('[data-tsc-ask]');
	var input = ask.querySelector('textarea');
	var sendBtn = ask.querySelector('button[type=submit]');
	var leadForm = root.querySelector('[data-tsc-lead]');
	var leadToggle = root.querySelector('[data-tsc-lead-toggle]');
	var leadSt = root.querySelector('[data-tsc-lead-st]');
	var openers = root.querySelectorAll('[data-tsc-open]');
	var busy = false, opener = null, history = [];

	/* ---------- storage ---------- */
	function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
	function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
	function token() {
		var t = lsGet(K.token);
		if (t && /^[A-Za-z0-9_-]{32,128}$/.test(t)) return t;
		var b = new Uint8Array(32), s = '';
		(window.crypto || window.msCrypto).getRandomValues(b);
		for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
		t = btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		lsSet(K.token, t);
		return t;
	}
	function saveLog() { lsSet(K.log, JSON.stringify(history.slice(-30))); }

	/* ---------- rendering ---------- */
	// Minimal safe formatting: text nodes only, **bold** → <strong>.
	function fill(el, text) {
		el.textContent = '';
		String(text).split(/(\*\*[^*]+\*\*)/).forEach(function (part) {
			if (/^\*\*[^*]+\*\*$/.test(part)) { var s = d.createElement('strong'); s.textContent = part.slice(2, -2); el.appendChild(s); }
			else if (part) el.appendChild(d.createTextNode(part));
		});
	}
	function scroll() { log.scrollTop = log.scrollHeight; }
	function bubble(role, text) {
		var m = d.createElement('div');
		m.className = 'tsc-msg ' + (role === 'user' ? 'tsc-user' : 'tsc-bot');
		var p = d.createElement('p');
		fill(p, text || '');
		m.appendChild(p);
		log.appendChild(m);
		scroll();
		return m;
	}
	function addDisclaimer(m, text) {
		if (!text || m.querySelector('.tsc-disc')) return;
		var s = d.createElement('small');
		s.className = 'tsc-disc';
		s.textContent = text;
		m.appendChild(s);
	}
	var TOOL_LABELS = { estimate_storage_system: 'חישוב לפי מחשבון האגירה' };
	var FIELD_LABELS = {
		energyKwh: ['צריכה יומית', 'קוט"ש'], peakKw: ['הספק שיא', 'קילוואט'],
		recommendedBatteryKwh: ['סוללה מומלצת', 'קוט"ש'], recommendedInverterKw: ['ממיר מומלץ', 'קילוואט'],
		safetyAndLicensingNote: ['בטיחות ורישוי', '']
	};
	function toolCard(data) {
		var c = d.createElement('div');
		c.className = 'tsc-tool';
		var h = d.createElement('strong');
		h.textContent = (TOOL_LABELS[data && data.name] || 'חישוב לפי מחשבון האגירה');
		c.appendChild(h);
		var res = data && (data.result || data.output);
		if (res && typeof res === 'object') {
			var dl = d.createElement('dl');
			Object.keys(FIELD_LABELS).forEach(function (k) {
				if (res[k] === undefined || res[k] === null || res[k] === '') return;
				var dt = d.createElement('dt'), dd = d.createElement('dd');
				dt.textContent = FIELD_LABELS[k][0];
				dd.textContent = String(res[k]) + (FIELD_LABELS[k][1] ? ' ' + FIELD_LABELS[k][1] : '');
				dl.appendChild(dt); dl.appendChild(dd);
			});
			if (dl.children.length) c.appendChild(dl);
		} else {
			var p = d.createElement('p');
			p.style.margin = '4px 0 0';
			p.textContent = 'החישוב בוצע בכלי הקבוע של טריפל אס (לא הערכה חופשית).';
			c.appendChild(p);
		}
		log.appendChild(c);
		scroll();
		return c;
	}
	function errorBox(msg) {
		var m = d.createElement('div');
		m.className = 'tsc-msg tsc-err';
		m.setAttribute('role', 'alert');
		var p = d.createElement('p');
		p.textContent = msg;
		m.appendChild(p);
		var act = d.createElement('div');
		act.className = 'tsc-err-act';
		var b = d.createElement('button');
		b.type = 'button'; b.className = 'tsc-err-btn'; b.textContent = 'השארת פרטים לנציג';
		b.addEventListener('click', function () { toggleLead(true); });
		var a = d.createElement('a');
		a.className = 'tsc-err-btn'; a.href = PHONE_HREF;
		a.appendChild(d.createTextNode('התקשרו '));
		var n = d.createElement('span'); n.dir = 'ltr'; n.textContent = PHONE; a.appendChild(n);
		act.appendChild(b); act.appendChild(a);
		m.appendChild(act);
		log.appendChild(m);
		scroll();
	}
	/* ---------- service handoff («שירות טריפל אס», new tab only) ---------- */
	var SVG_NS = 'http://www.w3.org/2000/svg';
	function extIcon() {
		var s = d.createElementNS(SVG_NS, 'svg'), p = d.createElementNS(SVG_NS, 'path');
		s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
		p.setAttribute('d', 'M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5');
		s.appendChild(p);
		return s;
	}
	function serviceLink(href, label) {
		var a = d.createElement('a');
		a.className = 'tsc-act is-svc';
		a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
		var t = d.createElement('span'); t.textContent = label; a.appendChild(t);
		a.appendChild(extIcon());
		var sr = d.createElement('span'); sr.className = 'tsc-sr'; sr.textContent = ' (נפתח בלשונית חדשה)'; a.appendChild(sr);
		return a;
	}
	function addHandoff(m, url) {
		url = safeUrl(url);
		if (!url || m.querySelector('.tsc-acts')) return;
		var g = d.createElement('div');
		g.className = 'tsc-acts';
		g.appendChild(serviceLink(url, 'פתיחת קריאת שירות'));
		m.insertBefore(g, m.querySelector('.tsc-disc'));
	}
	// Opening choice inside the static welcome bubble (kept across «שיחה חדשה», so it never duplicates).
	var entryLink = null;
	(function () {
		var w = log.querySelector('.tsc-welcome');
		if (!w || w.querySelector('.tsc-acts')) return;
		var g = d.createElement('div');
		g.className = 'tsc-acts is-entry';
		g.setAttribute('role', 'group');
		g.setAttribute('aria-label', 'במה אפשר לעזור?');
		var sales = d.createElement('button');
		sales.type = 'button'; sales.className = 'tsc-act'; sales.textContent = 'שאלה / הצעת מחיר';
		sales.addEventListener('click', function () { input.focus(); });
		entryLink = serviceLink(SERVICE_URL, 'תקלה / שירות');
		g.appendChild(sales); g.appendChild(entryLink);
		w.appendChild(g);
	})();
	var cfgLoaded = !!safeUrl(CFG.serviceUrl) || !API;
	function loadServiceConfig() {
		if (cfgLoaded) return;
		cfgLoaded = true;
		fetch(API + '/api/config', { mode: 'cors', credentials: 'omit' })
			.then(function (r) { return r.ok ? r.json() : null; })
			.then(function (j) {
				var u = j && j.personas && j.personas[PERSONA] && safeUrl(j.personas[PERSONA].serviceUrl);
				if (u) { SERVICE_URL = u; if (entryLink) entryLink.href = u; }
			})
			.catch(function () {});
	}

	function restore() {
		try { history = JSON.parse(lsGet(K.log) || '[]') || []; } catch (e) { history = []; }
		if (!Array.isArray(history)) history = [];
		history.forEach(function (h) {
			if (h.tool) { toolCard({ name: h.tool }); return; }
			var m = bubble(h.role, h.text);
			if (h.handoff) addHandoff(m, h.handoff);
			if (h.disc) addDisclaimer(m, h.disc);
		});
		if (history.length && chips) chips.hidden = true;
	}

	/* ---------- open / close ---------- */
	function setOpen(on) {
		drawer.hidden = !on;
		root.classList.toggle('is-open', on);
		openers.forEach(function (b) { b.setAttribute('aria-expanded', on ? 'true' : 'false'); });
		if (on) { loadServiceConfig(); opener = d.activeElement; setTimeout(function () { input.focus(); scroll(); }, 30); }
		else if (opener && opener.focus && d.contains(opener) && opener.offsetParent !== null) opener.focus();
	}
	openers.forEach(function (b) { b.addEventListener('click', function () { setOpen(drawer.hidden); }); });
	root.querySelector('[data-tsc-close]').addEventListener('click', function () { setOpen(false); });
	d.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !drawer.hidden) setOpen(false); });

	root.querySelector('[data-tsc-new]').addEventListener('click', function () {
		if (busy) return;
		lsSet(K.session, null); lsSet(K.log, null); history = [];
		[].slice.call(log.children).forEach(function (c) { if (!c.classList.contains('tsc-welcome') && c !== chips) c.remove(); });
		if (chips) chips.hidden = false;
		input.value = ''; input.focus();
	});

	/* ---------- chat (SSE over fetch) ---------- */
	function parseSSE(chunk, onEvent) {
		var ev = 'message', data = [];
		chunk.split('\n').forEach(function (line) {
			if (line.indexOf('event:') === 0) ev = line.slice(6).trim();
			else if (line.indexOf('data:') === 0) data.push(line.slice(5).replace(/^ /, ''));
		});
		if (!data.length) return;
		var obj; try { obj = JSON.parse(data.join('\n')); } catch (e) { obj = { text: data.join('\n') }; }
		onEvent(ev, obj);
	}
	function setBusy(on) { busy = on; sendBtn.disabled = on; input.setAttribute('aria-busy', on ? 'true' : 'false'); }

	function send(text, retried) {
		text = String(text || '').trim();
		if (!text || busy) return;
		if (text.length > 2000) text = text.slice(0, 2000);
		if (chips) chips.hidden = true;
		if (!retried) { bubble('user', text); history.push({ role: 'user', text: text }); saveLog(); }
		setBusy(true);
		var bot = null, acc = '', usedTool = false;
		var body = { persona: PERSONA, message: text, token: token() };
		var sid = lsGet(K.session);
		if (sid) body.sessionId = sid;
		fetch(API + '/api/chat', {
			method: 'POST', mode: 'cors', credentials: 'omit',
			headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
			body: JSON.stringify(body)
		}).then(function (res) {
			var ct = res.headers.get('content-type') || '';
			if (!res.ok || ct.indexOf('text/event-stream') === -1) {
				return res.json().catch(function () { return {}; }).then(function (j) {
					if (res.status === 404 && sid && !retried) { lsSet(K.session, null); setBusy(false); send(text, true); return 'retry'; }
					var msg = (j && j.error) || '';
					if (res.status === 503) msg = msg || 'שירות הצ׳אט האוטומטי אינו זמין כרגע.';
					throw new Error(msg || 'אירעה תקלה בשירות.');
				});
			}
			bot = bubble('bot', '');
			bot.classList.add('is-typing');
			var p = bot.querySelector('p');
			var reader = res.body.getReader(), dec = new TextDecoder(), buf = '', failed = null;
			function onEvent(ev, data) {
				if (ev === 'session' && data.sessionId) lsSet(K.session, data.sessionId);
				else if (ev === 'delta' && typeof data.text === 'string') { acc += data.text; fill(p, acc); scroll(); }
				else if (ev === 'tool') {
					usedTool = true;
					var card = toolCard(data);
					log.insertBefore(card, bot); // the card sits above the answer it feeds
					history.push({ tool: data.name || 'estimate_storage_system' });
				} else if (ev === 'done') {
					if (data.sessionId) lsSet(K.session, data.sessionId);
					var disc = data.disclaimer || ((usedTool || (data.tools && data.tools.length) || /\d/.test(acc)) ? CFG.disclaimer : '');
					if (disc && acc.indexOf(disc) === -1) addDisclaimer(bot, disc);
					var hand = data.handoff ? safeUrl(data.handoff.url) : '';
					if (hand) addHandoff(bot, hand);
					var entry = { role: 'bot', text: acc, disc: disc && acc.indexOf(disc) === -1 ? disc : '' };
					if (hand) entry.handoff = hand;
					history.push(entry);
					saveLog();
				} else if (ev === 'error') failed = data.error || 'אירעה תקלה בשירות.';
			}
			function pump() {
				return reader.read().then(function (r) {
					if (r.value) {
						buf += dec.decode(r.value, { stream: true }).replace(/\r\n/g, '\n');
						var i;
						while ((i = buf.indexOf('\n\n')) !== -1) { parseSSE(buf.slice(0, i), onEvent); buf = buf.slice(i + 2); }
					}
					if (r.done) { if (buf.trim()) parseSSE(buf, onEvent); return; }
					return pump();
				});
			}
			return pump().then(function () {
				bot.classList.remove('is-typing');
				if (failed) { if (!acc) bot.remove(); throw new Error(failed); }
				if (!acc) { bot.remove(); throw new Error('לא התקבלה תשובה.'); }
			});
		}).then(function (r) {
			if (r !== 'retry') setBusy(false);
		}).catch(function (err) {
			setBusy(false);
			if (bot) bot.classList.remove('is-typing');
			var msg = err && err.message && !/Failed to fetch|NetworkError|Load failed/i.test(err.message) ? err.message : 'אין כרגע חיבור לשירות הצ׳אט.';
			if (msg.indexOf(PHONE) === -1) msg += ' אפשר להשאיר פרטים ונציג יחזור אליכם, או להתקשר ' + PHONE + '.';
			errorBox(msg);
		});
	}

	ask.addEventListener('submit', function (e) { e.preventDefault(); var t = input.value; input.value = ''; autoGrow(); send(t); });
	input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask.requestSubmit ? ask.requestSubmit() : ask.dispatchEvent(new Event('submit', { cancelable: true })); } });
	function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; }
	input.addEventListener('input', autoGrow);
	if (chips) chips.addEventListener('click', function (e) { var b = e.target.closest('[data-tsc-q]'); if (b) send(b.getAttribute('data-tsc-q')); });

	/* ---------- lead form ---------- */
	function toggleLead(on) {
		on = typeof on === 'boolean' ? on : leadForm.hidden;
		leadForm.hidden = !on;
		leadToggle.setAttribute('aria-expanded', on ? 'true' : 'false');
		if (on) leadForm.querySelector('input[name=name]').focus();
	}
	leadToggle.addEventListener('click', function () { toggleLead(); });

	function phoneOk(v) {
		var x = String(v).replace(/\D+/g, '').replace(/^972/, '0');
		return /^0(5\d{8}|7\d{8}|[2-489]\d{7})$/.test(x);
	}
	function summary() {
		return history.filter(function (h) { return h.text; }).slice(-10).map(function (h) {
			return (h.role === 'user' ? 'לקוח: ' : 'איגור: ') + h.text.replace(/\*\*/g, '').replace(/\s+/g, ' ').slice(0, 350);
		}).join('\n').slice(0, 4000);
	}
	function postJSON(url, data) {
		return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: url.indexOf(API) === 0 ? 'omit' : 'same-origin' })
			.then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j = j || {}; j._ok = r.ok && j.ok !== false; return j; }); })
			.catch(function () { return { _ok: false }; });
	}

	leadForm.addEventListener('submit', function (e) {
		e.preventDefault();
		var f = leadForm.elements, bad = null;
		var checks = [[f.name, String(f.name.value).trim().length >= 2], [f.phone, phoneOk(f.phone.value)], [f.consent, f.consent.checked]];
		checks.forEach(function (c) { c[0].setAttribute('aria-invalid', c[1] ? 'false' : 'true'); if (!c[1] && !bad) bad = c[0]; });
		if (bad) {
			leadSt.className = 'tsc-lead-st is-error';
			leadSt.textContent = 'נא למלא שם, מספר טלפון ישראלי תקין ולאשר את מדיניות הפרטיות.';
			bad.focus();
			return;
		}
		if (f.website.value) { leadSt.textContent = ''; return; } // honeypot
		var fields = { name: f.name.value.trim(), phone: f.phone.value.trim(), city: f.city.value.trim(), message: f.notes.value.trim() };
		var sum = summary();
		var sid = lsGet(K.session) || '';

		// 1. Documented hook (inc/lead-form.php contract).
		d.dispatchEvent(new CustomEvent('triples_storage_lead_sent', { detail: {
			form: 'igor-chat', subject: 'sales', dept: 'sales', fields: fields, source: 'chat', dryRun: !CFG.formsLive
		} }));

		var btn = leadForm.querySelector('button[type=submit]');
		btn.disabled = true;
		leadSt.className = 'tsc-lead-st';
		leadSt.textContent = 'שולח…';
		var page = location.origin + location.pathname;

		// 2. WordPress (validates; do_action only when live) + 3. shared chat backend.
		var wp = CFG.wpLeadUrl ? postJSON(CFG.wpLeadUrl, { name: fields.name, phone: fields.phone, city: fields.city, notes: fields.message, consent: true, website: '', pageUrl: page, summary: sum }) : Promise.resolve({ _ok: false });
		var apiBody = { persona: PERSONA, name: fields.name, phone: fields.phone, city: fields.city, notes: fields.message,
			interest: CFG.isStaging ? 'סביבת בדיקה – לא לטיפול' : 'בקשת נציג / הצעת מחיר (צ׳אט איגור)', pageUrl: page, summary: sum };
		if (/^[0-9a-f-]{36}$/.test(sid)) apiBody.sessionId = sid;
		var be = API ? postJSON(API + '/api/leads', apiBody) : Promise.resolve({ _ok: false });

		Promise.all([wp, be]).then(function (r) {
			btn.disabled = false;
			var wpOk = r[0]._ok, wpDry = r[0].dryRun !== false, beOk = r[1]._ok;
			var delivered = beOk || (wpOk && !wpDry);
			if (CFG.isStaging) {
				leadSt.className = 'tsc-lead-st is-ok';
				leadSt.textContent = 'סביבת בדיקה – הטופס לא נשלח בדוא״ל' + (beOk ? ' (נרשם בשרת הצ׳אט כבדיקה).' : '.');
			} else if (delivered) {
				leadSt.className = 'tsc-lead-st is-ok';
				leadSt.textContent = 'תודה! הפרטים התקבלו ונציג יחזור אליכם בהקדם.';
				leadForm.reset();
			} else {
				leadSt.className = 'tsc-lead-st is-error';
				leadSt.textContent = 'לא הצלחנו לשלוח את הפרטים כרגע. אפשר להתקשר ' + PHONE + '.';
			}
		});
	});

	restore();
})();
