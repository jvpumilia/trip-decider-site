/* The lodging-company side: account, regions, houses, calendars and feeds, leads, billing. Reads go straight to the
   database under row-level security (a partner sees only its own rows); writes that need the server go through functions. */
window.Partner = (() => {
  const g = () => window.TD;
  let cur = null, P = null;
  const KINDS = [["placed", "Added to a trip"], ["viewed", "Opened"], ["nominated", "Nominated"], ["book_direct_click", "Book-direct clicks"], ["inquiry", "Inquiries"]];

  async function load() {
    const { sb } = g();
    const { data: ps } = await sb.from("partners").select("*").order("created_at");
    if (!ps || !ps.length) { P = { partners: [] }; return; }
    const partner = ps.find((p) => p.id === cur) || ps[0]; cur = partner.id;
    const since = new Date(Date.now() - 90 * 864e5).toISOString();
    const [regions, houses, feeds, leads, inquiries, statement, closed, featured] = await Promise.all([
      sb.from("partner_regions").select("*").eq("partner_id", cur).order("created_at"),
      sb.from("listings").select("id,title,city,state,bedrooms,bathrooms,sleeps,canonical_url,price_night_cents,fetched_at").eq("partner_id", cur).order("title"),
      sb.from("partner_feeds").select("*").eq("partner_id", cur).order("created_at"),
      sb.from("lead_events").select("listing_id,kind,created_at,trip_id").eq("partner_id", cur).gte("created_at", since).limit(5000),
      sb.from("inquiries").select("*").eq("partner_id", cur).order("created_at", { ascending: false }).limit(50),
      sb.rpc("partner_statement", { p: cur }),
      sb.from("partner_statements").select("month,plan,billable_groups,amount_cents,detail").eq("partner_id", cur).order("month", { ascending: false }).limit(12),
      sb.rpc("my_region_sponsorships", { p: cur }),
    ]);
    P = { partners: ps, partner, regions: regions.data || [], houses: houses.data || [], feeds: feeds.data || [], leads: leads.data || [], inquiries: inquiries.data || [], statement: statement.data || null, closed: closed.data || [], featured: featured.data || [] };
  }

  // A statement as a spreadsheet file, one row per house.
  function statementCsv(st, name) {
    const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const rows = [["Partner", name], ["Month", st.month.slice(0, 7)], ["Plan", st.plan === "per_lead" ? "Per qualified group" : "Flat monthly"], ["Qualified groups", st.billable_groups], ["Amount (USD)", (st.amount_cents / 100).toFixed(2)], [],
      ["House", "Added to a trip", "Opened", "Nominated", "Book-direct clicks", "Inquiries", "Qualified groups"],
      ...(st.by_house || []).map((h) => [h.title, h.placed, h.viewed, h.nominated, h.book_direct_clicks, h.inquiries, h.groups])];
    return rows.map((r) => r.map(q).join(",")).join("\r\n");
  }

  async function render() {
    const { $, S } = g();
    if (!S.session) { renderSignedOut(); return; }
    $("#app").innerHTML = `<p class="progress"><span class="spinner"></span>Loading…</p>`;
    await load();
    if (!P.partners.length) renderStart(); else renderDash();
  }

  function renderSignedOut() {
    const { $ } = g();
    $("#app").innerHTML = `<div class="card pad stack" style="max-width:680px;margin:0 auto"><a href="#/welcome" class="muted tiny">← About Trip Decider</a>
      <h1>List your houses</h1>
      <p>Groups on Trip Decider are choosing one place for everyone: they know their headcount, their bedroom count, their budget and roughly their week. Your houses can be on their list, with your own Book Direct link and your real calendar.</p>
      <p class="small"><b>How it works for you.</b> Tell us the areas you serve and add your houses by link. When a group considers a place in your area, your houses are added to their list, marked Sponsored, and scored against that group's rules exactly like every other house. You see how many groups looked, nominated and clicked through, and any questions they send you.</p>
      <p class="small"><b>What you can't buy.</b> A score, or a spot on a ballot. Groups trust the list because nobody can. That is also why the groups you hear from are ones your house actually fits.</p>
      <div class="row"><a class="btn primary" id="partner-signin" href="#/signin">Sign in to get started</a></div></div>`;
    $("#partner-signin").onclick = () => { try { localStorage.setItem("td_next", JSON.stringify({ to: "#/partners", at: Date.now() })); } catch { /* fine */ } };
  }

  function renderStart() {
    const { $, esc, callFn, toast, S } = g();
    $("#app").innerHTML = `<div class="stack" style="max-width:760px;margin:0 auto"><div><a href="#/" class="muted tiny">← Your trips</a><h1>List your houses</h1><p class="muted">For lodging companies. Planning a trip instead? <a href="#/">Go to your trips.</a></p></div>
      <form id="f-partner" class="card stack"><h3>Open a partner account</h3>
        <div class="grid2"><label class="f">Company name <input name="name" required placeholder="e.g. Smoky Ridge Cabins"></label><label class="f">Your website <input name="website" required placeholder="e.g. smokyridgecabins.com"></label>
        <label class="f">Your name <input name="contact_name" value="${esc(S.profile?.display_name || "")}"></label><label class="f">Booking software (optional) <input name="booking_engine" placeholder="e.g. Streamline, OwnerRez, Track"></label></div>
        <p class="muted tiny">House links are checked against your website, so only your own pages can be listed under your name. Inquiries from groups go to ${esc(S.session.user.email || "your sign-in email")}.</p>
        <button class="btn primary">Create the account</button><p id="p-msg" class="msg" hidden></p></form>
      <form id="f-claim" class="card stack"><h3>Joining a company that's already here?</h3><div class="row"><label class="f" style="flex:1">Code from your teammate <input name="code" required style="text-transform:uppercase"></label><button class="btn">Join</button></div></form></div>`;
    const fail = (m) => { const el = $("#p-msg"); el.textContent = m; el.hidden = false; };
    $("#f-partner").onsubmit = async (e) => { e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true; try { const r = await callFn("partner", { action: "create", ...Object.fromEntries(new FormData(e.target).entries()) }); cur = r.partner.id; toast("Account created."); await render(); } catch (x) { fail(x.message); b.disabled = false; } };
    $("#f-claim").onsubmit = async (e) => { e.preventDefault(); try { const r = await callFn("partner", { action: "claim", code: new FormData(e.target).get("code") }); cur = r.partner.id; await render(); } catch (x) { toast(x.message, 6000); } };
  }

  function renderDash() {
    const { $, $$, esc, sb, callFn, toast, fmtDT, money } = g();
    const p = P.partner, CFG = window.TD_CONFIG;
    const covered = p.status === "active" ? (p.paid_regions || 0) : 0;
    const statusLine = p.status === "active" ? `<span class="tag ok">Listed</span> Your houses are added to trips considering your ${covered === 1 ? "region" : covered + " regions"}.`
      : p.status === "paused" ? `<span class="tag warn">Paused</span> There's a payment problem. Fix it under Billing and your listing resumes.`
      : p.status === "churned" ? `<span class="tag neutral">Ended</span> Your listing has stopped. Start again under Billing any time.`
      : `<span class="tag sun">Not listed yet</span> Add a region and at least one house, then start your listing under Billing.`;
    const nice = (st) => { const t = String(st || "").replace(/^ok:\s*/, "").replace(/^error:\s*/, "Problem: "); return t ? t[0].toUpperCase() + t.slice(1) : ""; };
    const monthName = (iso) => new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const dollars = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
    const statementCard = () => {
      const st = P.statement; if (!st) return "";
      const perLead = st.plan === "per_lead", n = st.billable_groups;
      const owed = perLead ? `<b>${dollars(st.amount_cents)}</b> so far: ${n} qualified group${n === 1 ? "" : "s"} at ${dollars(st.unit_cents)} each.`
        : st.amount_cents ? `Your flat fee this month is <b>${dollars(st.amount_cents)}</b>${n ? `, which works out to <b>${dollars(Math.round(st.amount_cents / n))}</b> per qualified group so far` : ""}.` : "Nothing is owed while your listing is off.";
      return `<div class="card stack"><div class="row" style="justify-content:space-between;align-items:center"><h3>Statement: ${esc(monthName(st.month))} so far</h3><button class="btn small" data-csv="now">Download as a spreadsheet</button></div>
        <div class="grid3"><div><div class="score">${n}</div><div class="muted tiny">qualified groups</div></div><div><div class="score">${st.trips_reached}</div><div class="muted tiny">trips your houses were added to</div></div><div><div class="score">${st.inquiries}</div><div class="muted tiny">questions sent to you</div></div></div>
        <p class="small">${owed}</p>
        <p class="muted tiny">A qualified group is one trip that nominated one of your houses for its ballot, clicked through to book with you, or sent you a question. Being added to a list or opened does not count. Months run on UTC time and close on the 1st.</p>
        ${(st.by_house || []).length ? `<div class="table-wrap"><table class="t"><tr><th>House</th><th>Added</th><th>Opened</th><th>Nominated</th><th>Clicks</th><th>Questions</th><th>Qualified groups</th></tr>${st.by_house.map((h) => `<tr><td>${esc(h.title)}</td><td>${h.placed}</td><td>${h.viewed}</td><td>${h.nominated}</td><td>${h.book_direct_clicks}</td><td>${h.inquiries}</td><td><b>${h.groups}</b></td></tr>`).join("")}</table></div>` : ""}
        ${P.closed.length ? `<details><summary class="small">Earlier months</summary><div class="table-wrap" style="margin-top:8px"><table class="t"><tr><th>Month</th><th>Plan</th><th>Qualified groups</th><th>Amount</th><th></th></tr>${P.closed.map((c) => `<tr><td>${esc(monthName(c.month))}</td><td>${c.plan === "per_lead" ? "Per group" : "Flat"}</td><td>${c.billable_groups}</td><td>${dollars(c.amount_cents)}</td><td><button class="link" data-csv="${esc(c.month)}">Spreadsheet</button></td></tr>`).join("")}</table></div></details>` : ""}</div>`;
    };
    const feedFor = (hid) => P.feeds.find((f) => f.kind === "ical" && f.listing_id === hid);
    const listingFeeds = P.feeds.filter((f) => f.kind !== "ical");
    const count = (hid, kind, days) => { const cut = Date.now() - days * 864e5; return P.leads.filter((e) => (hid == null || e.listing_id === hid) && e.kind === kind && new Date(e.created_at).getTime() >= cut).length; };
    const trips30 = new Set(P.leads.filter((e) => e.trip_id && new Date(e.created_at).getTime() >= Date.now() - 30 * 864e5).map((e) => e.trip_id)).size;
    const price = CFG.PARTNER_PRICE_LABEL || "";
    $("#app").innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:flex-end"><div><a href="#/" class="muted tiny">← Your trips</a><h1>${esc(p.name)}</h1><div class="small">${statusLine}</div></div>
        ${P.partners.length > 1 ? `<select id="p-pick" style="max-width:260px">${P.partners.map((x) => `<option value="${x.id}" ${x.id === p.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : ""}</div>

      <div class="card stack"><h3>Groups reached, last 30 days</h3>
        <div class="grid3">${[["Trips your houses appeared in", trips30], ["Times a house was opened", count(null, "viewed", 30)], ["Nominated for a ballot", count(null, "nominated", 30)], ["Book-direct clicks", count(null, "book_direct_click", 30)], ["Inquiries", count(null, "inquiry", 30)]].map(([l, n]) => `<div><div class="score">${n}</div><div class="muted tiny">${l}</div></div>`).join("")}</div>
        ${P.houses.length ? `<div class="table-wrap"><table class="t"><tr><th>House</th>${KINDS.map(([, l]) => `<th>${l}</th>`).join("")}</tr>${P.houses.map((h) => `<tr><td>${esc(h.title)}</td>${KINDS.map(([k]) => `<td>${count(h.id, k, 30)} <span class="muted tiny">/ ${count(h.id, k, 90)}</span></td>`).join("")}</tr>`).join("")}</table></div><p class="muted tiny">First number is the last 30 days, second is the last 90. We never show you who a group is; you only learn that when someone sends you a question.</p>` : ""}</div>

      <div class="grid2">
        <div class="card stack"><h3>Regions you serve</h3><p class="muted small">When a group considers a place inside one of these circles, your houses there are added to their list.</p>
          ${P.regions.map((r, i) => `<div class="rank-item"><div class="n">${i + 1}</div><div><b>${esc(r.name)}</b> <span class="muted tiny">within ${Number(r.radius_miles)} miles</span> ${p.status === "active" && i >= covered ? `<span class="tag sun">not covered by your plan</span>` : ""}</div><div class="ctl"><button data-del-region="${r.id}">Remove</button></div></div>`).join("") || `<p class="empty">No regions yet.</p>`}
          <form id="f-region" class="row"><label class="f" style="flex:2 1 200px">Town at the center <input name="town" required placeholder="e.g. Gatlinburg, TN"></label><label class="f" style="flex:1 1 110px">Reach <select name="radius"><option value="25">25 miles</option><option value="45" selected>45 miles</option><option value="60">60 miles</option></select></label><button class="btn">Add region</button></form></div>

        <div class="card stack"><h3>Billing</h3>
          ${p.status === "active" ? `<p class="small">You're paying for <b>${covered}</b> region${covered === 1 ? "" : "s"}${p.monthly_fee_cents ? ` at ${money(p.monthly_fee_cents)} each per month` : ""}.</p>` : `<p class="small">Listing is ${esc(price || "a flat monthly fee")} per region, month to month. Cancel any time; houses already on a group's list stay there.</p>`}
          <div class="row">${p.status !== "active" && CFG.PARTNER_CHECKOUT_URL ? `<a class="btn primary" id="p-checkout" target="_blank" rel="noopener" href="${esc(CFG.PARTNER_CHECKOUT_URL)}?client_reference_id=${p.id}&prefilled_email=${encodeURIComponent(p.contact_email || "")}">Start listing${P.regions.length > 1 ? ` (${P.regions.length} regions)` : ""}</a>` : ""}
          ${p.stripe_customer_id && CFG.PARTNER_PORTAL_URL ? `<a class="btn" target="_blank" rel="noopener" href="${esc(CFG.PARTNER_PORTAL_URL)}?prefilled_email=${encodeURIComponent(p.contact_email || "")}">Manage billing</a>` : ""}</div>
          ${!CFG.PARTNER_CHECKOUT_URL ? `<p class="muted tiny">${p.status === "active" ? "Online billing changes aren't switched on yet." : "Online payment isn't switched on yet. Your regions and houses are saved, and listing starts as soon as it opens."}</p>` : p.status !== "active" ? `<p class="muted tiny">On the payment page, set the quantity to the number of regions you want covered. Payment is handled by Stripe; after you pay, this page updates within a minute.</p>` : `<p class="muted tiny">To add or drop a region, change the quantity under Manage billing.</p>`}
          <h3 style="margin-top:8px">Teammates</h3><p class="small">Someone else at ${esc(p.name)} can join this account with the code <b style="letter-spacing:.06em">${esc(p.claim_code || "")}</b> after signing in.</p></div>
      </div>

      ${statementCard()}
      ${P.featured.length ? `<div class="card stack"><h3>Featured region</h3><p class="muted small">Your line is shown, marked Sponsored, when a group looks at a place inside your area. It never changes a score.</p>
        ${P.featured.map((f) => `<div style="border-top:1px solid var(--line2);padding-top:8px"><b>${esc(f.name)}</b> ${f.active ? `<span class="tag ok">running</span>` : `<span class="tag neutral">not running</span>`} <span class="muted tiny">within ${Number(f.radius_miles)} miles${f.ends_on ? " · until " + esc(f.ends_on) : ""}</span><div class="small">${esc(f.tagline)}</div>
          <div class="grid3" style="margin-top:6px"><div><div class="score">${f.shown_30}</div><div class="muted tiny">groups shown your line, last 30 days</div></div><div><div class="score">${f.click_30}</div><div class="muted tiny">clicks to your site, last 30 days</div></div><div><div class="score">${f.shown_90} <span class="muted tiny">/ ${f.click_90}</span></div><div class="muted tiny">shown / clicks, last 90 days</div></div></div></div>`).join("")}</div>` : ""}

      <div class="card stack"><h3>Your houses (${P.houses.length})</h3>
        <form id="f-house" class="stack"><div class="row"><label class="f" style="flex:1">Link to the house on ${esc(p.website)} <input name="url" type="url" required placeholder="https://${esc(p.website)}/…"></label><button class="btn primary">Add this house</button></div>
          <div id="house-needs" class="stack" hidden><p class="msg info" id="house-note"></p><div class="grid3"><label class="f">Name <input name="title"></label><label class="f">Town <input name="city"></label><label class="f">State <input name="state" maxlength="40"></label><label class="f">Bedrooms <input name="bedrooms" type="number" min="1" max="60"></label><label class="f">Bathrooms <input name="bathrooms" type="number" step="0.5" min="0" max="60"></label><label class="f">Sleeps <input name="sleeps" type="number" min="1" max="120"></label></div></div>
          <div id="house-progress" class="progress" hidden></div></form>
        ${P.houses.map((h) => { const f = feedFor(h.id); return `<div style="border-top:1px solid var(--line2);padding-top:10px" class="stack">
          <div class="row" style="justify-content:space-between;align-items:center"><div><b>${esc(h.title)}</b> <span class="muted tiny">${esc([h.city, h.state].filter(Boolean).join(", "))} · ${h.bedrooms ?? "?"} BR · ${h.bathrooms ?? "?"} BA${h.sleeps ? " · sleeps " + h.sleeps : ""}${h.price_night_cents ? " · " + money(h.price_night_cents) + "/night" : ""}</span> <a class="tiny" href="${esc(h.canonical_url)}" target="_blank" rel="noopener">page ↗</a></div><button class="btn small" data-del-house="${h.id}">Remove</button></div>
          <form class="row" data-cal="${h.id}"><label class="f" style="flex:1">Calendar link for this house (.ics) <input name="url" type="url" value="${esc(f?.url || "")}" placeholder="The iCal export from your booking software"></label><button class="btn small">${f ? "Save & sync now" : "Connect calendar"}</button></form>
          ${f ? `<div class="tiny ${/^error/.test(f.last_status || "") ? "" : "muted"}" style="${/^error/.test(f.last_status || "") ? "color:var(--warn)" : ""}">${esc(nice(f.last_status) || "Not synced yet")}${f.last_run_at ? " · " + fmtDT(f.last_run_at) : ""}. Syncs on its own every few hours.</div>` : `<div class="muted tiny">With a calendar connected, groups see “availability confirmed” for their week instead of having to ask.</div>`}</div>`; }).join("") || `<p class="empty">No houses yet. Paste a link above.</p>`}
        <details><summary class="small">Have many houses? Import them from a feed</summary><div class="stack" style="margin-top:8px">
          <p class="muted small">A JSON feed, a WordPress site (/wp-json/wp/v2/…), or a CSV with the columns title, url, city, state, bedrooms, bathrooms, sleeps, price_night. Only houses whose link is on ${esc(p.website)} are imported, up to 60.</p>
          <form id="f-feed" class="row"><label class="f" style="flex:0 0 150px">Kind <select name="kind"><option value="json">JSON</option><option value="wp_rest">WordPress</option><option value="csv">CSV</option></select></label><label class="f" style="flex:1">Feed address <input name="url" type="url" required></label><button class="btn">Import now</button></form>
          ${listingFeeds.map((f) => `<div class="tiny"><b>${esc(f.kind)}</b> ${esc(f.url)} · ${esc(nice(f.last_status) || "not run yet")}${f.last_run_at ? " · " + fmtDT(f.last_run_at) : ""} <button class="link" data-run-feed="${f.id}">Run again</button> · <button class="link" data-del-feed="${f.id}">Remove</button></div>`).join("")}</div></details></div>

      <div class="card stack"><h3>Questions from groups (${P.inquiries.length})</h3>
        ${P.inquiries.map((q) => `<div style="border-top:1px solid var(--line2);padding-top:8px"><div class="tiny"><b>${esc(q.contact_name)}</b> <a href="mailto:${esc(q.contact_email)}">${esc(q.contact_email)}</a> · ${fmtDT(q.created_at)} · ${esc(P.houses.find((h) => h.id === q.listing_id)?.title || "")}${q.group_size ? ` · ${q.group_size} people` : ""}${q.check_in ? ` · ${esc(q.check_in)} to ${esc(q.check_out)}` : ""}</div><div style="white-space:pre-wrap">${esc(q.message || "")}</div>
          <label class="tiny">Status <select data-inq="${q.id}" style="width:auto;min-height:32px;padding:2px 8px">${["sent", "replied", "booked", "closed"].map((s) => `<option ${q.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>`).join("") || `<p class="empty">None yet. They also arrive by email at ${esc(p.contact_email || "")}; just reply to answer.</p>`}</div>`;

    const again = async () => { await load(); renderDash(); };
    $$("[data-csv]").forEach((b) => b.onclick = () => {
      const st = b.dataset.csv === "now" ? P.statement : P.closed.find((c) => c.month === b.dataset.csv)?.detail; if (!st) return;
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([statementCsv(st, p.name)], { type: "text/csv" })); a.download = `trip-decider-statement-${st.month.slice(0, 7)}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.parentNode.removeChild(a); }, 500);
    });
    $("#p-pick")?.addEventListener("change", async (e) => { cur = e.target.value; await again(); });
    $("#f-region").onsubmit = async (e) => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target).entries()); const b = e.target.querySelector("button"); b.disabled = true;
      try {
        const [town, region] = f.town.split(",").map((x) => x.trim());
        const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(town)}&count=8&language=en&format=json`).then((x) => x.json());
        const rg = (region || "").toLowerCase();
        const hit = (r.results || []).find((x) => !rg || (x.admin1 || "").toLowerCase().startsWith(rg) || (x.admin1 || "").toLowerCase().split(" ").map((w) => w[0]).join("") === rg || (x.country_code || "").toLowerCase() === rg) || (rg.length === 2 ? (r.results || []).find((x) => x.country_code === "US" && US[rg.toUpperCase()] === x.admin1) : null) || (!rg ? (r.results || [])[0] : null);
        if (!hit) { toast(`Couldn't find “${f.town}” on the map. Try “Town, State”.`, 6000); b.disabled = false; return; }
        const { error } = await sb.from("partner_regions").insert({ partner_id: p.id, name: [hit.name, hit.admin1].filter(Boolean).join(", "), lat: hit.latitude, lng: hit.longitude, radius_miles: Number(f.radius) || 45 });
        if (error) throw error; await again();
      } catch (x) { toast(x.message || "Couldn't add that region.", 6000); b.disabled = false; }
    };
    $$("[data-del-region]").forEach((b) => b.onclick = async () => { await sb.from("partner_regions").delete().eq("id", b.dataset.delRegion); await again(); });
    $("#f-house").onsubmit = async (e) => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target).entries()); const prog = $("#house-progress"); const b = e.target.querySelector("button.primary"); b.disabled = true;
      prog.hidden = false; prog.innerHTML = `<span class="spinner"></span>Reading the page and your site for beds, baths and amenities (up to a minute)…`;
      try {
        const r = await callFn("partner", { action: "add_house", partner_id: p.id, ...f });
        if (r.needs) { $("#house-needs").hidden = false; $("#house-note").textContent = r.note; for (const [k, v] of Object.entries(r.needs)) { const i = e.target.elements[k]; if (i && v != null && !i.value) i.value = v; } prog.hidden = true; b.disabled = false; b.textContent = "Save this house"; return; }
        toast(`Added ${r.listing.title}.${r.placed_in_trips ? ` It's now on ${r.placed_in_trips} group list${r.placed_in_trips === 1 ? "" : "s"}.` : ""}`, 6000); await again();
      } catch (x) { prog.innerHTML = esc(x.message); b.disabled = false; }
    };
    $$("[data-del-house]").forEach((b) => b.onclick = async () => { if (!confirm("Remove this house from your account? It stays on any group lists it's already on, without the Sponsored label going forward.")) return; try { await callFn("partner", { action: "remove_house", partner_id: p.id, listing_id: b.dataset.delHouse }); await again(); } catch (x) { toast(x.message, 6000); } });
    $$("[data-cal]").forEach((form) => form.onsubmit = async (e) => {
      e.preventDefault(); const url = new FormData(form).get("url").trim(); const hid = form.dataset.cal; const ex = feedFor(hid); const b = form.querySelector("button"); b.disabled = true;
      try {
        let id = ex?.id;
        if (!url) { if (ex) await sb.from("partner_feeds").delete().eq("id", ex.id); await again(); return; }
        if (ex) { const { error } = await sb.from("partner_feeds").update({ url, active: true }).eq("id", ex.id); if (error) throw error; }
        else { const { data, error } = await sb.from("partner_feeds").insert({ partner_id: p.id, kind: "ical", url, listing_id: hid }).select("id").single(); if (error) throw error; id = data.id; }
        const r = await callFn("feeds", { action: "run", feed_id: id }); toast(/^error/.test(r.status) ? r.status.replace(/^error: /, "") : "Calendar synced.", 6000); await again();
      } catch (x) { toast(x.message || "Couldn't save the calendar.", 6000); b.disabled = false; }
    });
    $("#f-feed")?.addEventListener("submit", async (e) => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target).entries()); const b = e.target.querySelector("button"); b.disabled = true; b.innerHTML = `<span class="spinner"></span>Importing…`;
      try { const { data, error } = await sb.from("partner_feeds").insert({ partner_id: p.id, kind: f.kind, url: f.url }).select("id").single(); if (error) throw error; const r = await callFn("feeds", { action: "run", feed_id: data.id }); toast(r.status.replace(/^(ok|error): /, ""), 7000); await again(); }
      catch (x) { toast(x.message || "Import failed.", 6000); b.disabled = false; b.textContent = "Import now"; }
    });
    $$("[data-run-feed]").forEach((b) => b.onclick = async () => { b.disabled = true; try { const r = await callFn("feeds", { action: "run", feed_id: b.dataset.runFeed }); toast(r.status.replace(/^(ok|error): /, ""), 7000); } catch (x) { toast(x.message, 6000); } await again(); });
    $$("[data-del-feed]").forEach((b) => b.onclick = async () => { await sb.from("partner_feeds").delete().eq("id", b.dataset.delFeed); await again(); });
    $$("[data-inq]").forEach((sel) => sel.onchange = async () => { const { error } = await sb.from("inquiries").update({ status: sel.value }).eq("id", sel.dataset.inq); if (error) toast(error.message, 6000); else toast("Saved."); });
  }
  const US = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };
  return { render };
})();
