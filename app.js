/* Health Log: blood pressure + weight, stored on this device only. */
(() => {
  "use strict";

  // Each profile has its own data. The first profile keeps the original keys so existing data stays put.
  const PROFILES_KEY = "healthlog.profiles";
  const dataKey = id => (id === "main" ? "healthlog.v1" : "healthlog.v1." + id);
  const exportKey = id => (id === "main" ? "healthlog.lastExport" : "healthlog.lastExport." + id);
  const MODULES = ["bp", "weight", "meds", "devices", "gym", "food"];
  const KG_PER_LB = 0.45359237;

  // ---------- storage ----------
  const blank = () => ({
    version: 2,
    settings: { unit: "lb", modules: { bp: true, weight: true, meds: true, devices: true, gym: true, food: true } },
    bp: [], weight: [], meds: [], doses: [], devices: [], gym: [], workouts: [], feedings: [], waters: [],
  });

  function normalize(d) {
    const b = blank();
    d.settings = Object.assign({}, b.settings, d.settings);
    d.settings.modules = Object.assign({}, b.settings.modules, d.settings.modules);
    for (const k of ["bp", "weight", "meds", "doses", "devices", "gym", "workouts", "feedings", "waters"]) if (!Array.isArray(d[k])) d[k] = [];
    return d;
  }

  function load(id) {
    try {
      const d = JSON.parse(localStorage.getItem(dataKey(id)));
      if (d && Array.isArray(d.bp) && Array.isArray(d.weight)) return normalize(d);
    } catch (e) { /* fall through */ }
    return blank();
  }

  function loadProfiles() {
    try {
      const p = JSON.parse(localStorage.getItem(PROFILES_KEY));
      if (p && Array.isArray(p.list) && p.list.length) {
        if (!p.list.some(x => x.id === p.active)) p.active = p.list[0].id;
        return p;
      }
    } catch (e) { /* fall through */ }
    return { active: "main", list: [{ id: "main", name: "ME" }] };
  }
  let profiles = loadProfiles();
  const saveProfiles = () => localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  const activeProfile = () => profiles.list.find(x => x.id === profiles.active);

  let db = load(profiles.active);

  function save() {
    localStorage.setItem(dataKey(profiles.active), JSON.stringify(db));
    render();
  }

  // Ask the browser not to evict our data (best effort).
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const byTime = (a, b) => new Date(a.at) - new Date(b.at);
  const pad = n => String(n).padStart(2, "0");

  function localInputValue(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fmtWhen(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" }).toUpperCase() +
      " · " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  function ago(iso) {
    const days = Math.floor((Date.now() - new Date(iso)) / 86400000);
    if (days <= 0) return "TODAY";
    if (days === 1) return "YESTERDAY";
    return days + " DAYS AGO";
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const unit = () => db.settings.unit;
  const toUnit = kg => unit() === "kg" ? kg : kg / KG_PER_LB;
  const fromUnit = v => unit() === "kg" ? v : v * KG_PER_LB;
  const fmtW = kg => toUnit(kg).toFixed(1);

  function toast(msg, big) {
    const t = $("#toast");
    if (big) t.innerHTML = `<small>SWITCHED TO PROFILE</small>${esc(msg)}`;
    else t.textContent = msg;
    t.classList.toggle("big", !!big);
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), big ? 1600 : 2200);
  }

  // American Heart Association adult categories.
  function bpCategory(sys, dia) {
    if (sys > 180 || dia > 120) return { key: "crisis", label: "HYPERTENSIVE CRISIS" };
    if (sys >= 140 || dia >= 90) return { key: "stage2", label: "STAGE 2 HIGH" };
    if (sys >= 130 || dia >= 80) return { key: "stage1", label: "STAGE 1 HIGH" };
    if (sys >= 120) return { key: "elevated", label: "ELEVATED" };
    return { key: "normal", label: "NORMAL" };
  }

  function within(list, days) {
    if (!days) return list;
    const cutoff = Date.now() - days * 86400000;
    return list.filter(r => new Date(r.at) >= cutoff);
  }

  // ---------- navigation ----------
  const VIEW_MOD = { bp: "bp", weight: "weight", meds: "meds", devices: "devices", gym: "gym", food: "food" };
  const profMods = id => (id === profiles.active ? db.settings.modules : load(id).settings.modules);
  // ---------- fit text to the screen (no sideways scrolling) ----------
  function fitText() {
    $$(".fit, .readout .value, .all-card .who").forEach(el => {
      el.style.fontSize = ""; el.classList.toggle("wrapped", false);
      if (!el.clientWidth) return;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      while (el.scrollWidth > el.clientWidth + 1 && size > base * 0.55) {
        size -= 1; el.style.fontSize = size + "px";
      }
      if (el.scrollWidth > el.clientWidth + 1) el.classList.toggle("wrapped", true);
    });
  }
  let fitQueued = false;
  function queueFit() {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitText(); });
  }
  new MutationObserver(queueFit).observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("resize", queueFit);
  window.addEventListener("orientationchange", queueFit);

  function show(view) {
    const mod = VIEW_MOD[view];
    if (mod && !db.settings.modules[mod]) {
      const p = profiles.list.find(x => profMods(x.id)[mod]);
      if (p) switchProfile(p.id); else view = "status";
    }
    $$(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + view));
    $$(".nav").forEach(b => b.classList.toggle("active", b.dataset.view === (view === "all" ? "status" : view)));
    $("main").scrollTop = 0;
    closeMedForm(); closeDevForm();
    queueFit();
    if (view === "meds") { medDay = dayKey(); renderMeds(); }
    if (view === "food") { foodDay = dayKey(); closeWaterForm(); renderFood(); }
    if (view === "gym") { gymDay = dayKey(); closeExForm(); renderGym(); }
    if (view === "bp" || view === "weight") {
      $$(`#view-${view} input[name=at]`).forEach(i => (i.value = localInputValue()));
    }
  }
  // Status always opens on ALL when there is more than one profile.
  const landing = view => (view === "status" && profiles.list.length > 1 ? "all" : view);
  $$(".nav").forEach(b => b.addEventListener("click", () => { show(landing(b.dataset.view)); renderProfiles(); }));
  $$("[data-goto]").forEach(b => b.addEventListener("click", () => show(b.dataset.goto)));

  // ---------- forms ----------
  $("#bp-form").addEventListener("submit", e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const sys = +f.get("sys"), dia = +f.get("dia");
    if (dia >= sys) { toast("DIASTOLIC MUST BE BELOW SYSTOLIC"); return; }
    const r = { id: uid(), at: new Date(f.get("at")).toISOString(), sys, dia };
    if (f.get("pulse")) r.pulse = +f.get("pulse");
    if (f.get("note").trim()) r.note = f.get("note").trim();
    db.bp.push(r);
    db.bp.sort(byTime);
    save();
    e.target.reset();
    e.target.at.value = localInputValue();
    toast(`RECORDED ${sys}/${dia}`);
  });

  $("#wt-form").addEventListener("submit", e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const v = +f.get("value");
    const r = { id: uid(), at: new Date(f.get("at")).toISOString(), kg: fromUnit(v) };
    if (f.get("note").trim()) r.note = f.get("note").trim();
    db.weight.push(r);
    db.weight.sort(byTime);
    save();
    e.target.reset();
    e.target.at.value = localInputValue();
    toast(`RECORDED ${v.toFixed(1)} ${unit().toUpperCase()}`);
  });

  function del(kind, id) {
    if (!confirm("Delete this reading?")) return;
    db[kind] = db[kind].filter(r => r.id !== id);
    save();
    toast("ENTRY DELETED");
  }

  // ---------- charts ----------
  const ranges = { bp: 30, wt: 30 };
  $$(".range[data-chart]").forEach(g => g.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    ranges[g.dataset.chart] = +b.dataset.days;
    $$("button", g).forEach(x => x.classList.toggle("on", x === b));
    render();
  }));

  /**
   * series: [{ points:[{t,v}], color, dot }]
   * guides: [{ v, color, label }]
   */
  function lineChart(el, series, guides = [], decimals = 0) {
    const all = series.flatMap(s => s.points);
    if (all.length === 0) { el.innerHTML = '<div class="empty">NO DATA IN RANGE</div>'; return; }
    const W = 320, H = 170, L = 34, R = 8, T = 10, B = 22;
    const ts = all.map(p => p.t);
    let t0 = Math.min(...ts), t1 = Math.max(...ts);
    if (t1 - t0 < 86400000) { t0 -= 43200000; t1 += 43200000; }
    const vs = all.map(p => p.v).concat(guides.map(g => g.v));
    let v0 = Math.min(...vs), v1 = Math.max(...vs);
    const padV = Math.max((v1 - v0) * 0.12, decimals ? 1 : 4);
    v0 -= padV; v1 += padV;
    const x = t => L + (t - t0) / (t1 - t0) * (W - L - R);
    const y = v => T + (1 - (v - v0) / (v1 - v0)) * (H - T - B);

    let s = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
    // horizontal grid
    for (let i = 0; i <= 4; i++) {
      const v = v0 + (v1 - v0) * i / 4, yy = y(v).toFixed(1);
      s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#222" stroke-width="1"/>`;
      s += `<text x="${L - 4}" y="${+yy + 3}" fill="#8a7a6a" font-size="9" text-anchor="end">${v.toFixed(decimals)}</text>`;
    }
    // guides
    guides.forEach(g => {
      const yy = y(g.v).toFixed(1);
      s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${g.color}" stroke-width="1" stroke-dasharray="4 3" opacity=".6"/>`;
      s += `<text x="${L + 3}" y="${+yy - 3}" fill="${g.color}" font-size="8" opacity=".8">${g.label}</text>`;
    });
    // date labels
    const fmtD = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase();
    s += `<text x="${L}" y="${H - 6}" fill="#8a7a6a" font-size="9">${fmtD(t0)}</text>`;
    s += `<text x="${W - R}" y="${H - 6}" fill="#8a7a6a" font-size="9" text-anchor="end">${fmtD(t1)}</text>`;
    // series
    series.forEach(se => {
      const pts = se.points.map(p => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`);
      if (pts.length > 1) s += `<polyline points="${pts.join(" ")}" fill="none" stroke="${se.color}" stroke-width="2" stroke-linejoin="round"/>`;
      se.points.forEach(p => {
        s += `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${se.points.length > 60 ? 1.6 : 2.6}" fill="${se.color}"/>`;
      });
    });
    el.innerHTML = s + "</svg>";
  }

  // ---------- render ----------
  const LOG_LIMIT = 50;

  function render() {
    const bp = db.bp, wt = db.weight;
    const u = unit().toUpperCase();
    $$(".unit-label").forEach(e => (e.textContent = u));
    $$("#unit-toggle button").forEach(b => b.classList.toggle("on", b.dataset.unit === unit()));

    // status: BP
    if (bp.length) {
      const last = bp[bp.length - 1], c = bpCategory(last.sys, last.dia);
      $("#s-bp").innerHTML = `${last.sys}/${last.dia}${last.pulse ? `<small>♥${last.pulse}</small>` : ""}`;
      $("#s-bp-sub").innerHTML = `<b class="cat-${c.key}">${c.label}</b> · ${ago(last.at)}`;
      const w = within(bp, 7);
      if (w.length) {
        const as = Math.round(w.reduce((a, r) => a + r.sys, 0) / w.length);
        const ad = Math.round(w.reduce((a, r) => a + r.dia, 0) / w.length);
        $("#s-bp7").innerHTML = `<span class="cat-${bpCategory(as, ad).key}">${as}/${ad}</span> <small style="color:#8a7a6a">(${w.length})</small>`;
      } else $("#s-bp7").textContent = "--";
    } else {
      $("#s-bp").textContent = "---/--";
      $("#s-bp-sub").textContent = "NO READINGS";
      $("#s-bp7").textContent = "--";
    }

    // status: weight
    if (wt.length) {
      const last = wt[wt.length - 1];
      $("#s-wt").innerHTML = `${fmtW(last.kg)}<small>${u}</small>`;
      $("#s-wt-sub").textContent = ago(last.at);
      const w = within(wt, 30);
      if (w.length > 1) {
        const d = toUnit(w[w.length - 1].kg) - toUnit(w[0].kg);
        $("#s-wt30").textContent = (d > 0 ? "+" : d < 0 ? "−" : "±") + Math.abs(d).toFixed(1) + " " + u;
      } else $("#s-wt30").textContent = "--";
    } else {
      $("#s-wt").textContent = "---";
      $("#s-wt-sub").textContent = "NO READINGS";
      $("#s-wt30").textContent = "--";
    }

    // backup reminder
    const total = bp.length + wt.length + db.meds.length + db.devices.length + db.gym.length + db.workouts.length + db.feedings.length + db.waters.length;
    const lastExp = localStorage.getItem(exportKey(profiles.active));
    const alertEl = $("#s-backup");
    if (total === 0) {
      alertEl.className = "alert";
      alertEl.textContent = "";
    } else if (!lastExp || Date.now() - new Date(lastExp) > 14 * 86400000) {
      alertEl.className = "alert warn";
      alertEl.textContent = lastExp ? `LAST BACKUP ${ago(lastExp)}. SAVE A NEW ONE IN DATA.` : "NO BACKUP SAVED YET. SAVE ONE IN DATA.";
    } else {
      alertEl.className = "alert";
      alertEl.textContent = `LAST BACKUP ${ago(lastExp)}`;
    }

    // charts
    const bpR = within(bp, ranges.bp);
    lineChart($("#bp-chart"), [
      { points: bpR.map(r => ({ t: +new Date(r.at), v: r.sys })), color: "#cc99cc" },
      { points: bpR.map(r => ({ t: +new Date(r.at), v: r.dia })), color: "#9999ff" },
    ], [{ v: 120, color: "#ffbb33", label: "120" }, { v: 80, color: "#ffbb33", label: "80" }]);
    const wtR = within(wt, ranges.wt);
    lineChart($("#wt-chart"), [
      { points: wtR.map(r => ({ t: +new Date(r.at), v: toUnit(r.kg) })), color: "#9999ff" },
    ], [], 1);

    // logs (newest first)
    const bpRows = bp.slice().reverse().slice(0, LOG_LIMIT).map(r => {
      const c = bpCategory(r.sys, r.dia);
      return `<li><span class="when">${fmtWhen(r.at)}<br><span class="cat-${c.key}">${c.label}</span></span>
        <span class="reading">${r.sys}/${r.dia}${r.pulse ? ` <small style="color:#8a7a6a">♥${r.pulse}</small>` : ""}</span>
        <button class="del" data-kind="bp" data-id="${r.id}" aria-label="Delete">✕</button>
        ${r.note ? `<span class="note">${esc(r.note)}</span>` : ""}</li>`;
    });
    if (bp.length > LOG_LIMIT) bpRows.push(`<li><span class="more">+${bp.length - LOG_LIMIT} OLDER IN BACKUP / CSV</span></li>`);
    $("#bp-log").innerHTML = bpRows.join("") || '<li><span class="when">NO ENTRIES</span></li>';

    const wtRows = wt.slice().reverse().slice(0, LOG_LIMIT).map(r =>
      `<li><span class="when">${fmtWhen(r.at)}</span>
        <span class="reading">${fmtW(r.kg)} <small style="color:#8a7a6a">${u}</small></span>
        <button class="del" data-kind="weight" data-id="${r.id}" aria-label="Delete">✕</button>
        ${r.note ? `<span class="note">${esc(r.note)}</span>` : ""}</li>`);
    if (wt.length > LOG_LIMIT) wtRows.push(`<li><span class="more">+${wt.length - LOG_LIMIT} OLDER IN BACKUP / CSV</span></li>`);
    $("#wt-log").innerHTML = wtRows.join("") || '<li><span class="when">NO ENTRIES</span></li>';

    // data summary
    $("#d-summary").innerHTML =
      `PROFILE: ${esc(activeProfile().name.toUpperCase())}<br>` +
      `${bp.length} PRESSURE READINGS · ${wt.length} WEIGHT READINGS · ${db.meds.length} MEDICATIONS · ${db.devices.length} DEVICES · ${db.workouts.length} EXERCISES<br>` +
      `<span style="color:#8a7a6a">LAST BACKUP: ${lastExp ? fmtWhen(lastExp) : "NEVER"}</span>`;

    renderMeds();
    renderDevices();
    renderGym();
    renderFood();
    renderProfiles();
    applyModules();
  }

  document.addEventListener("click", e => {
    const b = e.target.closest(".del");
    if (b) del(b.dataset.kind, b.dataset.id);
  });

  // ---------- export / import ----------
  async function deliverFile(name, text, type) {
    const blob = new Blob([text], { type });
    // Desktop Chrome/Edge can open a save dialog that remembers its folder. iPhone Safari can't, so it uses the share sheet.
    if (window.showSaveFilePicker) {
      try {
        const ext = name.split(".").pop();
        const h = await window.showSaveFilePicker({ id: "healthlog-files", suggestedName: name,
          types: [{ description: ext.toUpperCase() + " file", accept: { [type]: ["." + ext] } }] });
        const w = await h.createWritable();
        await w.write(blob);
        await w.close();
        return true;
      } catch (err) {
        if (err && err.name === "AbortError") return false;
      }
    }
    const file = new File([blob], name, { type });
    // On iPhone the share sheet ("Save to Files") is the most reliable route, especially from the home-screen app.
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return true;
      } catch (err) {
        if (err && err.name === "AbortError") return false;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }

  const today = () => dayKey();
  const fileTag = () => activeProfile().name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "profile";

  $("#btn-export").addEventListener("click", async () => {
    const payload = Object.assign({ app: "health-log", profile: { name: activeProfile().name }, exportedAt: new Date().toISOString() }, db);
    const ok = await deliverFile(`health-backup-${fileTag()}-${today()}.json`, JSON.stringify(payload, null, 2), "application/json");
    if (ok) {
      localStorage.setItem(exportKey(profiles.active), new Date().toISOString());
      render();
      toast("BACKUP SAVED");
    }
  });

  $("#btn-export-all").addEventListener("click", async () => {
    saveProfiles();
    const payload = {
      app: "health-log", kind: "all-profiles", exportedAt: new Date().toISOString(),
      profiles: profiles.list.map(p => ({ name: p.name, data: p.id === profiles.active ? db : load(p.id) })),
    };
    const ok = await deliverFile(`health-backup-all-profiles-${today()}.json`, JSON.stringify(payload, null, 2), "application/json");
    if (ok) {
      const now = new Date().toISOString();
      profiles.list.forEach(p => localStorage.setItem(exportKey(p.id), now));
      render();
      toast(`BACKUP SAVED · ${profiles.list.length} PROFILES`);
    }
  });

  $("#btn-csv").addEventListener("click", () => {
    const rows = [["type", "datetime", "systolic", "diastolic", "pulse", "weight", "unit", "note"]];
    db.bp.forEach(r => rows.push(["bp", r.at, r.sys, r.dia, r.pulse ?? "", "", "", r.note ?? ""]));
    db.weight.forEach(r => rows.push(["weight", r.at, "", "", "", fmtW(r.kg), unit(), r.note ?? ""]));
    const medName = id => { const m = db.meds.find(x => x.id === id); return m ? `${m.name}${m.dose ? " " + m.dose : ""}` : "?"; };
    db.doses.forEach(d => rows.push(["med-taken", d.takenAt || d.date, "", "", "", "", "", `${medName(d.medId)} (${d.slot}) x${d.qty}`]));
    db.devices.forEach(dv => dv.uses.forEach(u => {
      rows.push(["device-started", u.start, "", "", "", "", "", dv.name]);
      if (u.failedAt) rows.push(["device-failed", u.failedAt, "", "", "", "", "", `${dv.name} (lost ${fmtD1(useSummary(dv, u).lost)} days)`]);
    }));
    db.feedings.forEach(f => rows.push(["feeding", f.at || f.date, "", "", "", "", "", f.slot]));
    db.waters.forEach(w => rows.push(["water-refresh", w.at || w.date, "", "", "", "", "", ""]));
    db.gym.forEach(g => rows.push([g.went ? "gym-went" : "gym-skipped", g.date, "", "", "", "", "", (g.types || []).join(" + ")]));
    db.workouts.forEach(w => rows.push(["exercise", w.date, "", "", "", "", "", `${w.type}: ${w.name} · ${exMetrics(w)}${w.note ? " · " + w.note : ""}`]));
    rows.sort((a, b) => (a[1] < b[1] ? -1 : 1));
    const csv = rows.map(r => r.map(c => /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(",")).join("\n");
    deliverFile(`health-${fileTag()}-${today()}.csv`, csv, "text/csv");
  });

  function validReading(kind, r) {
    if (!r || typeof r !== "object" || isNaN(new Date(r.at))) return false;
    if (kind === "bp") return Number.isFinite(r.sys) && Number.isFinite(r.dia);
    return Number.isFinite(r.kg);
  }

  // Merge one profile's backup into the loaded profile (db). Returns how many items were new.
  function mergeProfileData(data) {
    const wasEmpty = !db.bp.length && !db.weight.length && !db.meds.length && !db.devices.length && !db.gym.length && !db.workouts.length && !db.feedings.length && !db.waters.length;
    let added = mergeMeds(data) + mergeGym(data) + mergeFood(data);
    for (const kind of ["bp", "weight"]) {
      const ids = new Set(db[kind].map(r => r.id));
      const sigs = new Set(db[kind].map(r => kind === "bp" ? `${r.at}|${r.sys}|${r.dia}` : `${r.at}|${r.kg.toFixed(3)}`));
      for (const r of data[kind]) {
        if (!validReading(kind, r)) continue;
        const sig = kind === "bp" ? `${r.at}|${r.sys}|${r.dia}` : `${r.at}|${r.kg.toFixed(3)}`;
        if (ids.has(r.id) || sigs.has(sig)) continue;
        const clean = kind === "bp"
          ? { id: r.id || uid(), at: new Date(r.at).toISOString(), sys: r.sys, dia: r.dia }
          : { id: r.id || uid(), at: new Date(r.at).toISOString(), kg: r.kg };
        if (kind === "bp" && Number.isFinite(r.pulse)) clean.pulse = r.pulse;
        if (typeof r.note === "string" && r.note) clean.note = r.note.slice(0, 120);
        db[kind].push(clean);
        ids.add(clean.id); sigs.add(sig);
        added++;
      }
      db[kind].sort(byTime);
    }
    // A fresh profile also takes the backup's settings (unit, trackers, AM/PM on Status).
    if (wasEmpty && data.settings && typeof data.settings === "object") {
      const st = data.settings;
      if (st.unit === "lb" || st.unit === "kg") db.settings.unit = st.unit;
      if (st.modules && typeof st.modules === "object") MODULES.forEach(m => { if (typeof st.modules[m] === "boolean") db.settings.modules[m] = st.modules[m]; });
      if (st.statusSlots && typeof st.statusSlots === "object") {
        db.settings.statusSlots = {};
        ["AM", "PM"].forEach(k => { if (typeof st.statusSlots[k] === "boolean") db.settings.statusSlots[k] = st.statusSlots[k]; });
      }
    }
    migrateAll();
    return added;
  }

  // Run fn with another profile's data loaded, then put the current one back.
  function withProfile(id, fn, write) {
    const keep = db;
    db = load(id);
    migrateAll();
    try {
      const out = fn();
      if (write) localStorage.setItem(dataKey(id), JSON.stringify(db));
      return out;
    } finally { db = keep; }
  }

  function importAll(data) {
    const list = data.profiles.filter(x => x && x.data && Array.isArray(x.data.bp) && Array.isArray(x.data.weight));
    if (!list.length) { toast("NOT A VALID BACKUP FILE"); return; }
    const names = list.map(x => String(x.name || "PROFILE").slice(0, 24));
    if (!confirm(`This backup has ${list.length} profile${list.length === 1 ? "" : "s"}: ${names.join(", ")}. Load them? Each goes into the profile with the same name, or is added as a new one.`)) return;
    let added = 0;
    // After a cache clear there is just one empty profile: reuse it for the first person in the file.
    if (profiles.list.length === 1 && withProfile(profiles.list[0].id, () => !db.bp.length && !db.weight.length && !db.meds.length && !db.devices.length) &&
        !profiles.list.some(q => names.some(n => n.toLowerCase() === q.name.toLowerCase()))) {
      profiles.list[0].name = names[0];
    }
    list.forEach((x, i) => {
      let p = profiles.list.find(q => q.name.toLowerCase() === names[i].toLowerCase());
      if (!p) { p = { id: uid(), name: names[i] }; profiles.list.push(p); }
      added += withProfile(p.id, () => mergeProfileData(x.data), true);
    });
    saveProfiles();
    db = load(profiles.active);
    migrateAll();
    render();
    toast(added ? `RESTORED ${added} ITEMS` : "NOTHING NEW IN FILE");
  }

  $("#file-import").addEventListener("change", async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { toast("NOT A VALID BACKUP FILE"); return; }
    if (data && data.kind === "all-profiles" && Array.isArray(data.profiles)) { importAll(data); return; }
    if (!data || !Array.isArray(data.bp) || !Array.isArray(data.weight)) { toast("NOT A VALID BACKUP FILE"); return; }
    const from = data.profile && typeof data.profile.name === "string" ? data.profile.name : "";
    if (from && from.toLowerCase() !== activeProfile().name.toLowerCase() &&
        !confirm(`This backup belongs to "${from}". Load it into "${activeProfile().name}"?`)) return;

    const added = mergeProfileData(data);
    save();
    toast(added ? `RESTORED ${added} ITEMS` : "NOTHING NEW IN FILE");
  });

  $("#unit-toggle").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    db.settings.unit = b.dataset.unit;
    save();
  });

  $("#btn-wipe").addEventListener("click", () => {
    if (!confirm(`Erase all of ${activeProfile().name}'s readings, medications and devices? Save a backup first if you want to keep them.`)) return;
    if (!confirm("Are you sure? This cannot be undone.")) return;
    const settings = db.settings;
    db = blank();
    db.settings = settings;
    delete db.settings.waterStart;
    save();
    toast("DATA ERASED");
  });


  // ---------- medications ----------
  // A schedule is a time of day (which check-off box) plus how often it repeats, from a start date.
  const TIMES = { am: { label: "AM", slots: ["AM"] }, pm: { label: "PM", slots: ["PM"] }, ampm: { label: "AM + PM", slots: ["AM", "PM"] }, any: { label: "ANY TIME", slots: ["D"] } };
  const REPEATS = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY" };
  const BOX_LABEL = { AM: "AM", PM: "PM", D: "DAILY" };
  const DOSE_SLOTS = ["AM", "PM", "D", "W", "M", "NOON", "BED", "PRN"];
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const keyToDate = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = keyToDate(k); d.setDate(d.getDate() + n); return dayKey(d); };
  const addMonths = (k, n) => { const d = keyToDate(k); d.setMonth(d.getMonth() + n); return dayKey(d); };
  const daysBetween = (a, b) => Math.round((keyToDate(b) - keyToDate(a)) / 86400000);
  const fmtDay = k => keyToDate(k).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
  const fmtTime = iso => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toUpperCase();
  const num = n => (Math.round(n * 100) / 100).toString();
  let medDay = dayKey();

  // Older versions stored AM/PM checkboxes, then a single frequency; turn them into time + repeat + start date.
  function migrateMed(m) {
    if (!TIMES[m.times] || !REPEATS[m.repeat]) {
      let f = m.freq;
      if (!f) {
        const sl = (m.slots || []).map(x => ({ NOON: "AM", BED: "PM" }[x] || x));
        f = sl.includes("AM") && sl.includes("PM") ? "ampm" : sl.includes("AM") ? "am" : sl.includes("PM") ? "pm" : "daily";
      }
      m.times = { am: "am", pm: "pm", ampm: "ampm" }[f] || "any";
      m.repeat = f === "weekly" || f === "monthly" ? f : "daily";
    }
    if (!/^\d{4}-\d\d-\d\d$/.test(m.startDate || "")) {
      // weekly/monthly used to count from the last dose; anchor on it so due days don't move
      const last = isPeriodicRaw(m) && Array.isArray(db.doses) ? db.doses.filter(d => d.medId === m.id).map(d => d.date).sort().pop() : null;
      m.startDate = last || (m.created ? dayKey(new Date(m.created)) : dayKey());
    }
    delete m.slots; delete m.freq;
    if (!Array.isArray(m.refills)) m.refills = [];
    return m;
  }
  const isPeriodicRaw = m => m.repeat === "weekly" || m.repeat === "monthly" || m.freq === "weekly" || m.freq === "monthly";
  const migrateAll = () => {
    db.meds.forEach(migrateMed);
    db.doses.forEach(d => { if (d.slot === "W" || d.slot === "M") d.slot = "D"; });  // old weekly/monthly doses
  };
  migrateAll();

  const medSlots = m => TIMES[m.times].slots;
  const isPeriodic = m => m.repeat !== "daily";
  // Is this med due on that day? Weekly: every 7 days from the start. Monthly: same day of the month (or the month's last day).
  // weekly / monthly meds can run several days in a row each time (e.g. 7 days, once a month)
  const spanOf = m => m.repeat === "weekly" ? Math.min(7, Math.max(1, m.spanDays || 1))
    : m.repeat === "monthly" ? Math.min(28, Math.max(1, m.spanDays || 1)) : 1;
  // the most recent day this med's run started, on or before `day` (null before the start date)
  function cycleStart(m, day) {
    if (day < m.startDate) return null;
    if (m.repeat === "weekly") return addDays(day, -(daysBetween(m.startDate, day) % 7));
    if (m.repeat === "monthly") {
      const sd = +m.startDate.slice(8), d = keyToDate(day);
      const anchor = (y, mo) => new Date(y, mo, Math.min(sd, new Date(y, mo + 1, 0).getDate()));
      let a = anchor(d.getFullYear(), d.getMonth());
      if (a > d) a = anchor(d.getFullYear(), d.getMonth() - 1);
      const k = dayKey(a);
      return k < m.startDate ? m.startDate : k;
    }
    return day;
  }
  function spanDayOf(m, day) {
    const cs = cycleStart(m, day);
    return cs == null ? 0 : daysBetween(cs, day) + 1;
  }
  const liveMeds = () => db.meds.filter(m => !m.retired);
  const liveDevs = () => db.devices.filter(d => !d.retired);
  function isDueOn(m, day) {
    if (day < m.startDate) return false;
    if (m.retired && day >= m.retired) return false;
    if (m.paused && m.paused.some(p => day >= p.from && day < p.to)) return false;
    if (m.endDate && day > m.endDate) return false;
    if (!isPeriodic(m)) return true;
    return spanDayOf(m, day) <= spanOf(m);
  }
  function nextDueFrom(m, day) {
    for (let i = 0, k = day < m.startDate ? m.startDate : day; i < 70; i++, k = addDays(k, 1)) if (isDueOn(m, k)) return k;
    return null;
  }
  function syncSpan() {
    const rep = medForm.repeat.value, row = $("#span-row");
    row.hidden = rep === "daily";
    const max = rep === "weekly" ? 7 : 28;
    medForm.spanDays.max = max;
    if (+medForm.spanDays.value > max) medForm.spanDays.value = max;
    const n = Math.max(1, parseInt(medForm.spanDays.value, 10) || 1);
    $("#span-hint").textContent = n === 1
      ? `ONE DAY ${rep === "weekly" ? "EACH WEEK" : "EACH MONTH"}, FROM THE START DATE`
      : `${n} DAYS IN A ROW ${rep === "weekly" ? "EACH WEEK" : "EACH MONTH"}, STARTING ON THE START DATE`;
  }
  function scheduleLabel(m) {
    const t = TIMES[m.times].label, sd = keyToDate(m.startDate);
    const r = m.repeat === "weekly" ? `WEEKLY ON ${sd.toLocaleDateString(undefined, { weekday: "short" }).toUpperCase()}`
      : m.repeat === "monthly" ? `MONTHLY ON DAY ${sd.getDate()}` : "DAILY";
    const span = spanOf(m);
    if (span > 1) return `${m.times === "any" ? "" : t + " · "}${span} DAYS, ${r}`;
    return `${m.times === "any" ? "" : t + " · "}${r}`;
  }
  const dosesFor = (medId, day) => db.doses.filter(d => d.medId === medId && (!day || d.date === day));
  const createdDay = x => (x.created ? dayKey(new Date(x.created)) : "0000-00-00");

  // What a dose is counted in, by the medication's form.
  const FORMS = {
    pill: ["PILL", "PILLS"], capsule: ["CAPSULE", "CAPSULES"], liquid: ["ML", "ML"],
    ointment: ["APPLICATION", "APPLICATIONS"], injection: ["INJECTION", "INJECTIONS"],
    inhaler: ["PUFF", "PUFFS"], patch: ["PATCH", "PATCHES"], drops: ["DROP", "DROPS"], other: ["DOSE", "DOSES"],
  };
  const formOf = m => (FORMS[m.form] ? m.form : "pill");
  const unitWord = (m, n) => FORMS[formOf(m)][n === 1 ? 0 : 1];

  function pillsLeft(m) {
    const bought = m.refills.reduce((a, r) => a + r.qty, 0);
    const taken = dosesFor(m.id).reduce((a, d) => a + d.qty, 0);
    return Math.max(0, m.startCount + bought - taken);
  }

  // Estimated first day without enough: walk forward through the schedule using what's on hand.
  function runOut(m) {
    const today = dayKey();
    let left = pillsLeft(m), day = today;
    for (let i = 0; i < 1500; i++, day = addDays(day, 1)) {
      if (!isDueOn(m, day)) continue;
      for (const sl of medSlots(m)) {
        if (day === today && slotDose(m, sl, day)) continue;
        left -= m.perDose;
        if (left < 0) return { day, days: daysBetween(today, day) };
      }
    }
    return { day, days: daysBetween(today, day) };
  }
  const lastPurchased = m => m.refills.reduce((a, r) => (!a || r.date > a ? r.date : a), m.purchased || "");

  // Meds in a check-off box on a given day: right time of day and due that day.
  const isCourse = m => !!m.endDate || isPeriodic(m);  // set-period, weekly and monthly meds get their own box
  const medsFor = (slot, day) => db.meds.filter(m => !isCourse(m) && medSlots(m).includes(slot) && isDueOn(m, day));
  // set-period meds due that day, one entry per time of day
  const courseDue = day => db.meds.filter(m => isCourse(m) && isDueOn(m, day)).flatMap(m => medSlots(m).map(sl => ({ m, sl })));
  const courseStat = day => courseDue(day).map(({ m, sl }) =>
    `${esc(m.name.toUpperCase())} ${BOX_LABEL[sl]} <span class="${slotDose(m, sl, day) ? "ok" : "bad"}">${slotDose(m, sl, day) ? "✓" : "✗"}</span>`);
  const kindCount = () => { const ms = liveMeds(), rx = ms.filter(m => m.kind !== "otc").length; return `${rx} RX · ${ms.length - rx} OTC ON FILE`; };
  const hasSlot = slot => liveMeds().some(m => medSlots(m).includes(slot));
  function slotDose(m, slot, day) { return db.doses.find(d => d.medId === m.id && d.date === day && d.slot === slot); }
  const slotDone = (slot, day) => { const ms = medsFor(slot, day); return ms.length > 0 && ms.every(m => slotDose(m, slot, day)); };

  function toggleCourse(id, slot) {
    const m = db.meds.find(x => x.id === id);
    if (!m) return;
    const d = slotDose(m, slot, medDay);
    if (d) { db.doses = db.doses.filter(x => x !== d); save(); toast(`${m.name.toUpperCase()} UNMARKED`); return; }
    if (pillsLeft(m) < m.perDose && !confirm(`Supply shows none left for ${m.name}. Mark it as taken anyway?`)) return;
    const nd = { id: uid(), medId: m.id, date: medDay, slot, qty: m.perDose };
    if (medDay === dayKey()) nd.takenAt = new Date().toISOString();
    db.doses.push(nd);
    save();
    toast(`${m.name.toUpperCase()} TAKEN`);
  }

  // One tap marks every pill for that time of day as taken (or un-marks them all).
  function toggleSlot(slot) {
    const ms = medsFor(slot, medDay);
    if (!ms.length) return;
    if (slotDone(slot, medDay)) {
      db.doses = db.doses.filter(d => !(d.date === medDay && d.slot === slot && ms.some(m => m.id === d.medId)));
      save();
      toast(`${BOX_LABEL[slot]} MEDS UNMARKED`);
      return;
    }
    const short = ms.filter(m => !slotDose(m, slot, medDay) && pillsLeft(m) < m.perDose);
    if (short.length && !confirm(`Supply shows none left for ${short.map(m => m.name).join(", ")}. Mark ${BOX_LABEL[slot]} meds as taken anyway?`)) return;
    const at = medDay === dayKey() ? new Date().toISOString() : null;  // past days: no clock time
    ms.forEach(m => {
      if (slotDose(m, slot, medDay)) return;
      const d = { id: uid(), medId: m.id, date: medDay, slot, qty: m.perDose };
      if (at) d.takenAt = at;
      db.doses.push(d);
    });
    save();
    toast(`${BOX_LABEL[slot]} MEDS TAKEN`);
  }

  // Which of AM / PM show on Status. Until someone sets it, follow the meds they have.
  function statusSlotOn(sl) {
    const ss = db.settings.statusSlots;
    if (ss && typeof ss[sl] === "boolean") return ss[sl];
    return hasSlot(sl);
  }
  $("#slot-toggles").addEventListener("change", e => {
    if (!["AM", "PM"].includes(e.target.value)) return;
    const ss = db.settings.statusSlots = Object.assign({ AM: statusSlotOn("AM"), PM: statusSlotOn("PM") }, db.settings.statusSlots);
    ss[e.target.value] = e.target.checked;
    save();
  });

  // Only times of day that have at least one med get a check-off box.
  function boxSlots(day) {
    return ["AM", "PM", "D"].filter(sl => medsFor(sl, day).length);
  }

  function renderMeds() {
    const today = dayKey();
    $("#day-label").textContent = medDay === today ? "TODAY · " + fmtDay(medDay) : fmtDay(medDay);
    $("#day-next").disabled = medDay >= today;

    // check-off boxes: one per time of day, covering every pill due then
    const slots = boxSlots(medDay);
    const box = $("#med-today");
    box.classList.toggle("three", slots.length === 3);
    box.classList.toggle("one", slots.length === 1);
    if (!liveMeds().length) {
      box.innerHTML = '<span class="empty-row">NO MEDICATIONS YET. ADD THEM BELOW, THEN CHECK THEM OFF HERE.</span>';
    } else if (!slots.length) {
      box.innerHTML = courseDue(medDay).length ? "" : '<span class="empty-row">NOTHING DUE THIS DAY.</span>';
    } else {
      box.innerHTML = slots.map(slot => {
        const ms = medsFor(slot, medDay);
        const done = slotDone(slot, medDay);
        const missed = !done && medDay < today;
        const first = done && ms.map(m => slotDose(m, slot, medDay)).find(d => d.takenAt);
        const meta = !ms.length ? "NONE SCHEDULED"
          : done ? `TAKEN${first ? " " + fmtTime(first.takenAt) : ""}`
          : missed ? "MISSED" : `${ms.length} MED${ms.length === 1 ? "" : "S"} TO TAKE`;
        return `<button class="slot-box ${done ? "done" : missed ? "missed" : ""}" data-slot-box="${slot}" ${ms.length ? "" : "disabled"}>
          <span class="box">${done ? "✓" : ""}</span><span class="slot-name fit">${BOX_LABEL[slot]} MEDS</span><span class="slot-meta">${meta}</span></button>`;
      }).join("");
    }

    // set-period meds: one box each, per time of day
    $("#med-course").innerHTML = courseDue(medDay).map(({ m, sl }) => {
      const d = slotDose(m, sl, medDay), missed = !d && medDay < today;
      const left = m.endDate ? daysBetween(medDay, m.endDate) : null, sp = spanOf(m);
      const meta = d ? `TAKEN${d.takenAt ? " " + fmtTime(d.takenAt) : ""}` : missed ? "MISSED"
        : left === null ? (sp > 1 ? `DAY ${spanDayOf(m, medDay)} OF ${sp} · ${m.repeat.toUpperCase()}` : m.repeat.toUpperCase())
        : left === 0 ? "LAST DAY" : `${left} MORE DAY${left === 1 ? "" : "S"}`;
      return `<button class="course-box ${d ? "done" : missed ? "missed" : ""}" data-course="${m.id}" data-course-slot="${sl}">
        <span class="box">${d ? "✓" : ""}</span><span class="cname fit">${esc(m.name)}${medSlots(m).length > 1 || sl !== "D" ? ` · ${BOX_LABEL[sl]}` : ""}</span><span class="cmeta">${meta}</span></button>`;
    }).join("");

    // weekly / monthly meds: when they're next due (they join the boxes above on their due days)
    $("#med-due").innerHTML = liveMeds().filter(isPeriodic).map(m => {
      const nd = nextDueFrom(m, medDay);
      const sp = spanOf(m), sday = spanDayOf(m, medDay);
      const meta = nd === medDay
        ? `<span class="due">DUE ${medDay === dayKey() ? "TODAY" : "THIS DAY"}${sp > 1 ? ` · DAY ${sday} OF ${sp}` : ""}</span>`
        : `NEXT ${sp > 1 ? "RUN STARTS" : "DUE"} ${nd ? fmtDay(nd) : "--"}`;
      return `<li><div><div class="med-name fit">${esc(m.name)} ${m.dose ? `<small>${esc(m.dose)}</small>` : ""}</div>
        <div class="med-meta">${scheduleLabel(m)} · ${meta}</div></div></li>`;
    }).join("");

    // setup cards
    $("#med-supply").innerHTML = liveMeds().map(m => {
      const left = pillsLeft(m), ro = runOut(m), lp = lastPurchased(m);
      const cls = ro.days <= 7 ? "low" : ro.days <= 14 ? "soon" : "";
      return `<div class="med-card ${m.kind}">
        <div class="head"><span class="name fit">${esc(m.name)}</span><span class="badge ${m.kind}">${m.kind === "rx" ? "RX" : "OTC"} · ${FORMS[formOf(m)][1] === "ML" ? "LIQUID" : formOf(m).toUpperCase()}</span></div>
        <div class="row"><span>DOSAGE</span><b>${esc(m.dose || "--")} · ${num(m.perDose)} ${unitWord(m, m.perDose)}</b></div>
        <div class="row"><span>HOW OFTEN</span><b>${scheduleLabel(m)}</b></div>
        ${m.startDate > today ? `<div class="row"><span>STARTS</span><b class="soon">${fmtDay(m.startDate)}</b></div>` : ""}
        <div class="row"><span>${unitWord(m, 2)} LEFT</span><b class="${cls}">${num(left)}</b></div>
        ${m.endDate ? `<div class="row"><span>${m.endDate < today ? "ENDED" : "ENDS"}</span><b>${fmtDay(m.endDate)}</b></div>` : ""}
        <div class="row"><span>RUNS OUT</span><b class="${cls}">${m.endDate && ro.day > m.endDate ? "ENOUGH TO THE END" : `~${fmtDay(ro.day)} (${ro.days}D)`}</b></div>
        <div class="row"><span>LAST PICKED UP</span><b>${lp ? fmtDay(lp) : "--"}</b></div>
        ${m.note ? `<div class="row"><span>${esc(m.note)}</span></div>` : ""}
        <div class="actions four"><button class="c-amber" data-refill="${m.id}">+ REFILL${m.refillQty ? " (+" + num(m.refillQty) + ")" : ""}</button><button class="c-tan" data-edit="${m.id}">EDIT</button><button class="c-gray" data-retire="${m.id}">RETIRE</button></div>
        ${medLogHtml(m)}
      </div>`;
    }).join("");

    // retired meds: everything kept, shown here instead of the main view
    const gone = db.meds.filter(m => m.retired);
    $("#med-retired-wrap").hidden = !gone.length;
    $("#med-retired-sum").textContent = `RETIRED MEDICATIONS (${gone.length})`;
    $("#med-retired").innerHTML = gone.map(m => `<div class="med-card retired">
        <div class="head"><span class="name fit">${esc(m.name)}</span><span class="badge retired">RETIRED</span></div>
        <div class="row"><span>DOSAGE</span><b>${esc(m.dose || "--")} · ${num(m.perDose)} ${unitWord(m, m.perDose)}</b></div>
        <div class="row"><span>HOW OFTEN</span><b>${scheduleLabel(m)}</b></div>
        <div class="row"><span>USED</span><b>${fmtDay(m.startDate)} – ${fmtDay(m.retired)}</b></div>
        <div class="row"><span>${unitWord(m, 2)} LEFT</span><b>${num(pillsLeft(m))}</b></div>
        <div class="actions"><button class="c-green" data-unretire="${m.id}">BRING BACK</button><button class="c-tan" data-edit="${m.id}">EDIT</button></div>
        ${medLogHtml(m)}
      </div>`).join("");

    // status readout: AM and PM are always shown, taken or not
    $$("#slot-toggles input").forEach(c => (c.checked = statusSlotOn(c.value)));
    if (!liveMeds().length) {
      $("#s-meds").innerHTML = '<span class="slot-stat none">--</span>';
      $("#s-meds-sub").textContent = "NO MEDICATIONS SET UP";
    } else {
      $("#s-meds").innerHTML = boxSlots(today).filter(sl => sl === "D" || statusSlotOn(sl)).map(sl => {
        const ms = medsFor(sl, today);
        const st = !ms.length ? "none" : slotDone(sl, today) ? "taken" : "open";
        return `<span class="slot-stat ${st}">${BOX_LABEL[sl]}<small>${st === "taken" ? "✓" : st === "open" ? "✗" : "–"}</small></span>`;
      }).join("") || '<span class="slot-stat none">--</span>';
      const notes = [];

      const low = liveMeds().map(m => [m, runOut(m)]).filter(([m, r]) => r.days <= 7 && !(m.endDate && r.day > m.endDate));
      const cs = courseStat(today);
      if (cs.length) notes.unshift(`<span class="course-stat">${cs.join(" · ")}</span>`);
      if (low.length) notes.push(`<b class="cat-stage2">LOW: ${low.map(([m, r]) => `${esc(m.name.toUpperCase())} (${r.days}D)`).join(", ")}</b>`);
      $("#s-meds-sub").innerHTML = (notes.length ? notes.join("<br>") + "<br>" : "") + `${kindCount()}${low.length ? "" : " · SUPPLY OK"}`;
    }
  }

  $("#day-prev").addEventListener("click", () => { medDay = addDays(medDay, -1); renderMeds(); });
  $("#day-next").addEventListener("click", () => { if (medDay < dayKey()) { medDay = addDays(medDay, 1); renderMeds(); } });

  $("#view-meds").addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.slotBox) toggleSlot(t.dataset.slotBox);
    else if (t.dataset.course) toggleCourse(t.dataset.course, t.dataset.courseSlot);
    else if (t.dataset.refill) refill(t.dataset.refill);
    else if (t.dataset.edit) openMedForm(db.meds.find(m => m.id === t.dataset.edit));
    else if (t.dataset.retire) retireMed(t.dataset.retire, true);
    else if (t.dataset.unretire) retireMed(t.dataset.unretire, false);
  });

  // Retire: off the main view, out of check-off and alerts, but every record kept.
  function retireMed(id, on) {
    const m = db.meds.find(x => x.id === id);
    if (!m) return;
    if (on && !confirm(`Retire ${m.name}? It leaves your check-off list and Status, and all its history stays under RETIRED MEDICATIONS.`)) return;
    if (!on && !confirm(`Bring ${m.name} back? It goes back on your check-off list from today.`)) return;
    const today = dayKey();
    m.log = m.log || [];
    if (on) { m.retired = today; m.log.push({ id: uid(), date: today, what: "RETIRED" }); }
    else {
      m.log.push({ id: uid(), date: today, what: "BROUGHT BACK" });
      // the retired stretch isn't due (so not missed); the schedule keeps its original days
      if (m.retired < today) (m.paused = m.paused || []).push({ from: m.retired, to: today });
      delete m.retired;
    }
    save();
    toast(on ? `${m.name.toUpperCase()} RETIRED` : `${m.name.toUpperCase()} IS BACK`);
  }

  // A med's history: added, refills, retire/bring back, plus doses taken and missed.
  function medStats(m) {
    const today = dayKey();
    let taken = 0, missed = 0;
    const end = m.retired && m.retired < today ? m.retired : today;
    for (let day = m.startDate, i = 0; day < end && i < 3000; day = addDays(day, 1), i++) {
      if (!isDueOn(m, day)) continue;
      for (const sl of medSlots(m)) slotDose(m, sl, day) ? taken++ : missed++;
    }
    dosesFor(m.id, today).length && (taken += dosesFor(m.id, today).length);
    return { taken, missed };
  }
  function medLogHtml(m) {
    const u = unitWord(m, 2);
    const ev = [{ date: createdDay(m) === "0000-00-00" ? m.startDate : createdDay(m), what: `ADDED · ${num(m.startCount)} ${u} ON HAND` }];
    m.refills.forEach(r => ev.push({ date: r.date, what: `REFILLED · +${num(r.qty)} ${u}` }));
    (m.log || []).forEach(l => ev.push(l));
    ev.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const st = medStats(m);
    return `<details class="dev-history med-log"><summary>LOG (${ev.length})</summary><ul>
      <li><span>DOSES</span><b>${st.taken} TAKEN · <span class="${st.missed ? "fail" : ""}">${st.missed} MISSED</span></b></li>
      ${ev.map(e => `<li><span>${fmtDay(e.date)}</span><b>${esc(e.what)}</b></li>`).join("")}</ul></details>`;
  }

  function askRefillQty(item, what) {
    if (item.refillQty) return item.refillQty;
    const ans = prompt(`How many ${what} come in a full refill of ${item.name}? (You can change this later in EDIT.)`, "");
    if (ans === null) return 0;
    const q = parseFloat(ans);
    if (!(q > 0)) { toast("ENTER A NUMBER"); return 0; }
    item.refillQty = q;
    return q;
  }

  // Refill: back to the full refill amount, picked up today.
  function refill(id) {
    const m = db.meds.find(x => x.id === id);
    const full = askRefillQty(m, unitWord(m, 2).toLowerCase());
    if (!full) return;
    const u = unitWord(m, 2).toLowerCase();
    if (!confirm(`Refill ${m.name}: add ${num(full)} ${u} to the ${num(pillsLeft(m))} on hand (${num(pillsLeft(m) + full)} total), picked up today?`)) { save(); return; }
    m.refills.push({ id: uid(), date: dayKey(), qty: full });
    save();
    toast(`${m.name.toUpperCase()} REFILLED · ${num(pillsLeft(m))} ON HAND`);
  }

  const medForm = $("#med-form");
  function openMedForm(m) {
    closeDevForm();
    medForm.reset();
    medForm.hidden = false;
    $("#btn-add-med").hidden = true;
    $("#med-form-title").textContent = m ? "EDIT " + m.name.toUpperCase() : "NEW MEDICATION";
    $("#med-delete").hidden = !m;
    medForm.id.value = m ? m.id : "";
    if (m) {
      medForm.name.value = m.name;
      medForm.kind.value = m.kind;
      medForm.dose.value = m.dose || "";
      medForm.times.value = m.times;
      medForm.repeat.value = m.repeat;
      medForm.startDate.value = m.startDate;
      medForm.spanDays.value = m.spanDays || 1;
      medForm.endDate.value = m.endDate || "";
      medForm.form.value = formOf(m);
      medForm.perDose.value = m.perDose;
      medForm.onHand.value = num(pillsLeft(m));
      medForm.refillQty.value = m.refillQty || "";
      medForm.purchased.value = lastPurchased(m);
      medForm.note.value = m.note || "";
    } else {
      medForm.purchased.value = dayKey();
      medForm.startDate.value = dayKey();
      medForm.spanDays.value = 1;
      medForm.endDate.value = "";
    }
    syncFormUnits();
    syncSpan();
    medForm.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const syncFormUnits = () => $$(".u-per", medForm).forEach(e => (e.textContent = FORMS[medForm.form.value][1]));
  medForm.form.addEventListener("change", syncFormUnits);
  medForm.repeat.addEventListener("change", syncSpan);
  medForm.spanDays.addEventListener("input", syncSpan);

  function closeMedForm() {
    medForm.hidden = true;
    $("#btn-add-med").hidden = false;
  }
  $("#btn-add-med").addEventListener("click", () => openMedForm(null));
  $("#med-cancel").addEventListener("click", closeMedForm);

  medForm.addEventListener("submit", e => {
    e.preventDefault();
    const f = new FormData(medForm);
    const fields = {
      name: f.get("name").trim(),
      kind: f.get("kind") === "otc" ? "otc" : "rx",
      dose: f.get("dose").trim(),
      times: TIMES[f.get("times")] ? f.get("times") : "am",
      repeat: REPEATS[f.get("repeat")] ? f.get("repeat") : "daily",
      startDate: f.get("startDate") || dayKey(),
      endDate: /^\d{4}-\d\d-\d\d$/.test(f.get("endDate") || "") ? f.get("endDate") : "",
      spanDays: f.get("repeat") === "daily" ? 1 : Math.min(f.get("repeat") === "weekly" ? 7 : 28, Math.max(1, parseInt(f.get("spanDays"), 10) || 1)),
      form: FORMS[f.get("form")] ? f.get("form") : "pill",
      perDose: parseFloat(f.get("perDose")) || 1,
      refillQty: parseFloat(f.get("refillQty")) || 0,
      note: f.get("note").trim(),
    };
    const onHand = parseFloat(f.get("onHand")) || 0;
    const purchased = f.get("purchased") || "";
    let m = db.meds.find(x => x.id === f.get("id"));
    if (m) {
      Object.assign(m, fields);
      // "Pills on hand" is a correction: shift the starting count so the remaining total matches.
      m.startCount += onHand - pillsLeft(m);
      if (purchased && purchased !== lastPurchased(m)) {
        // An edited pick-up date replaces the latest one.
        const lastR = m.refills.reduce((a, r) => (!a || r.date >= a.date ? r : a), null);
        if (lastR && lastR.date >= (m.purchased || "")) lastR.date = purchased; else m.purchased = purchased;
      }
    } else {
      m = Object.assign({ id: uid(), startCount: onHand, purchased, refills: [], created: new Date().toISOString() }, fields);
      db.meds.push(m);
    }
    closeMedForm();
    save();
    toast(`${m.name.toUpperCase()} SAVED`);
  });

  $("#med-delete").addEventListener("click", () => {
    const id = medForm.id.value;
    const m = db.meds.find(x => x.id === id);
    if (!m || !confirm(`Delete ${m.name} and its dose history?`)) return;
    db.meds = db.meds.filter(x => x.id !== id);
    db.doses = db.doses.filter(d => d.medId !== id);
    closeMedForm();
    save();
    toast("MEDICATION DELETED");
  });

  function mergeMeds(data) {
    let added = 0;
    if (Array.isArray(data.meds)) {
      for (const r of data.meds) {
        if (!r || typeof r.name !== "string" || !r.id || !Number.isFinite(r.startCount)) continue;
        const clean = migrateMed({
          id: String(r.id), name: r.name.slice(0, 60), kind: r.kind === "otc" ? "otc" : "rx",
          dose: String(r.dose || "").slice(0, 30), perDose: Number.isFinite(r.perDose) && r.perDose > 0 ? r.perDose : 1,
          freq: r.freq, slots: r.slots, times: r.times, repeat: r.repeat,
          startDate: typeof r.startDate === "string" ? r.startDate : undefined,
          endDate: /^\d{4}-\d\d-\d\d$/.test(r.endDate || "") ? r.endDate : "",
          spanDays: Math.min(28, Math.max(1, parseInt(r.spanDays, 10) || 1)), form: FORMS[r.form] ? r.form : "pill",
          refillQty: Number.isFinite(r.refillQty) && r.refillQty > 0 ? r.refillQty : 0,
          startCount: r.startCount, purchased: typeof r.purchased === "string" ? r.purchased : "",
          note: String(r.note || "").slice(0, 120), created: r.created,
          ...(/^\d{4}-\d\d-\d\d$/.test(r.retired || "") ? { retired: r.retired } : {}),
          paused: Array.isArray(r.paused) ? r.paused.filter(x => x && typeof x.from === "string" && typeof x.to === "string").map(x => ({ from: x.from, to: x.to })) : [],
          log: Array.isArray(r.log) ? r.log.filter(x => x && typeof x.date === "string" && typeof x.what === "string").map(x => ({ id: x.id || uid(), date: x.date, what: x.what.slice(0, 80) })) : [],
          refills: Array.isArray(r.refills) ? r.refills.filter(x => x && Number.isFinite(x.qty) && typeof x.date === "string").map(x => ({ id: x.id || uid(), date: x.date, qty: x.qty })) : [],
        });
        const mine = db.meds.find(m => m.id === clean.id);
        if (!mine) { db.meds.push(clean); added++; continue; }
        const have = new Set(mine.refills.map(x => x.id));
        clean.refills.forEach(x => { if (!have.has(x.id)) { mine.refills.push(x); added++; } });
        mine.log = mine.log || [];
        const haveLog = new Set(mine.log.map(x => x.id));
        clean.log.forEach(x => { if (!haveLog.has(x.id)) { mine.log.push(x); added++; } });
      }
    }
    if (Array.isArray(data.doses)) {
      const ids = new Set(db.doses.map(d => d.id));
      const sigs = new Set(db.doses.filter(d => d.slot !== "PRN").map(d => `${d.medId}|${d.date}|${d.slot}`));
      for (const d of data.doses) {
        if (!d || !d.id || !d.medId || !/^\d{4}-\d\d-\d\d$/.test(d.date) || !DOSE_SLOTS.includes(d.slot) || !Number.isFinite(d.qty)) continue;
        const sig = `${d.medId}|${d.date}|${d.slot}`;
        if (ids.has(d.id) || (d.slot !== "PRN" && sigs.has(sig))) continue;
        if (!db.meds.some(m => m.id === d.medId)) continue;
        const nd = { id: String(d.id), medId: String(d.medId), date: d.date, slot: d.slot, qty: d.qty };
        if (typeof d.takenAt === "string") nd.takenAt = d.takenAt;
        db.doses.push(nd);
        ids.add(d.id); sigs.add(sig); added++;
      }
    }
    if (Array.isArray(data.devices)) {
      for (const r of data.devices) {
        if (!r || typeof r.name !== "string" || !r.id || !(r.lifeDays > 0)) continue;
        const okDate = v => typeof v === "string" && !isNaN(new Date(v));
        const uses = Array.isArray(r.uses) ? r.uses.filter(u => u && okDate(u.start)).map(u => {
          const c = { id: String(u.id || uid()), start: new Date(u.start).toISOString() };
          if (okDate(u.failedAt)) c.failedAt = new Date(u.failedAt).toISOString();
          if (okDate(u.endedAt)) c.endedAt = new Date(u.endedAt).toISOString();
          return c;
        }) : [];
        const mine = db.devices.find(x => x.id === String(r.id));
        if (!mine) {
          db.devices.push({
            id: String(r.id), name: r.name.slice(0, 60), lifeDays: r.lifeDays,
            spares: Number.isFinite(r.spares) ? Math.max(0, Math.round(r.spares)) : 0,
            refillQty: Number.isFinite(r.refillQty) && r.refillQty > 0 ? r.refillQty : 0,
            purchased: typeof r.purchased === "string" ? r.purchased : "",
            note: String(r.note || "").slice(0, 120), created: r.created, uses,
            ...(/^\d{4}-\d\d-\d\d$/.test(r.retired || "") ? { retired: r.retired } : {}),
          });
          added++;
          continue;
        }
        const have = new Set(mine.uses.map(u => u.id));
        uses.forEach(u => {
          if (!have.has(u.id)) { mine.uses.push(u); added++; return; }
          const m = mine.uses.find(x => x.id === u.id);
          if (u.failedAt && !m.failedAt) { m.failedAt = u.failedAt; added++; }
          if (u.endedAt && !m.endedAt) m.endedAt = u.endedAt;
        });
        mine.uses.sort((a, b) => new Date(a.start) - new Date(b.start));
      }
    }
    return added;
  }

  // ---------- devices (one in use at a time, each expires) ----------
  const currentUse = dv => dv.uses[dv.uses.length - 1] || null;
  const activeUse = dv => { const u = currentUse(dv); return u && !u.failedAt ? u : null; };
  const expiresAt = dv => { const u = activeUse(dv); return u ? new Date(new Date(u.start).getTime() + dv.lifeDays * 86400000) : null; };
  const DAY = 86400000;
  const fmtD1 = d => (Math.round(d * 10) / 10).toFixed(1).replace(/\.0$/, "");
  // How a past or current use ended, and how many days of its life were lost.
  function useSummary(dv, u) {
    const start = new Date(u.start).getTime(), life = dv.lifeDays * DAY;
    if (u.failedAt) {
      const used = Math.max(0, new Date(u.failedAt) - start);
      return { kind: "failed", used: used / DAY, lost: Math.max(0, life - used) / DAY };
    }
    if (u === currentUse(dv) && start + life > Date.now()) return { kind: "active", used: (Date.now() - start) / DAY, lost: 0 };
    const end = u.endedAt ? Math.min(new Date(u.endedAt).getTime(), start + life) : start + life;
    return { kind: end < start + life ? "replaced" : "expired", used: (end - start) / DAY, lost: 0 };
  }
  const failStats = dv => dv.uses.reduce((a, u) => {
    const sm = useSummary(dv, u);
    if (sm.kind === "failed") { a.count++; a.lost += sm.lost; }
    return a;
  }, { count: 0, lost: 0 });
  function fmtLeft(ms) {
    if (ms <= 0) return "EXPIRED";
    const h = Math.floor(ms / 3600000), d = Math.floor(h / 24);
    return d ? `${d}D ${h % 24}H LEFT` : `${h}H ${Math.floor(ms / 60000) % 60}M LEFT`;
  }
  const fmtDT = dt => dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).toUpperCase() + " " + fmtTime(dt.toISOString());
  function devState(dv) {
    const cu = currentUse(dv);
    if (cu && cu.failedAt) return { cls: "low", text: "FAILED", pct: 0, failed: true };
    const exp = expiresAt(dv);
    if (!exp) return { cls: "", text: "NONE IN USE", pct: 0 };
    const ms = exp - Date.now();
    const pct = Math.max(0, Math.min(100, ms / (dv.lifeDays * 86400000) * 100));
    return { cls: ms <= 86400000 ? "low" : ms <= 2 * 86400000 ? "soon" : "", text: fmtLeft(ms), pct, exp, ms };
  }

  function renderDevices() {
    $("#dev-list").innerHTML = liveDevs().map(dv => {
      const st = devState(dv);
      const u = activeUse(dv);
      const cu = currentUse(dv);
      const fs = failStats(dv);
      const hist = dv.uses.slice().reverse().map(x => {
        const sm = useSummary(dv, x);
        const label = sm.kind === "failed" ? `<b class="failed">FAILED AFTER ${fmtD1(sm.used)}D · LOST ${fmtD1(sm.lost)}D</b>`
          : sm.kind === "active" ? `<b>IN USE · ${fmtD1(sm.used)}D SO FAR</b>`
          : sm.kind === "replaced" ? `<b>REPLACED AFTER ${fmtD1(sm.used)}D</b>`
          : `<b>EXPIRED · FULL ${fmtD1(sm.used)}D</b>`;
        return `<li><span>${fmtDay(dayKey(new Date(x.start)))}</span>${label}</li>`;
      }).join("");
      // spares last: what's left on the current one plus each spare's full life
      const coverEnd = st.exp ? new Date(Math.max(st.exp, Date.now()) + dv.spares * dv.lifeDays * 86400000) : null;
      return `<div class="med-card dev">
        <div class="head"><span class="name fit">${esc(dv.name)}</span><span class="badge dev">${num(dv.lifeDays)}-DAY</span></div>
        ${u ? `<div class="bar"><i class="${st.cls}" style="width:${st.pct.toFixed(0)}%"></i></div>` : ""}
        <div class="row"><span>CURRENT ONE</span><b class="${st.cls}">${st.text}</b></div>
        ${u ? `<div class="row"><span>STARTED</span><b>${fmtDT(new Date(u.start))}</b></div>
        <div class="row"><span>EXPIRES</span><b class="${st.cls}">${fmtDT(st.exp)}</b></div>` : ""}
        ${st.failed ? `<div class="row"><span>FAILED AT</span><b class="low">${fmtDT(new Date(cu.failedAt))}</b></div>` : ""}
        <div class="row"><span>SPARES</span><b class="${dv.spares === 0 ? "low" : dv.spares === 1 ? "soon" : ""}">${dv.spares}</b></div>
        ${coverEnd ? `<div class="row"><span>COVERED UNTIL</span><b>~${fmtDay(dayKey(coverEnd))}</b></div>` : ""}
        <div class="row"><span>LAST PICKED UP</span><b>${dv.purchased ? fmtDay(dv.purchased) : "--"}</b></div>
        <div class="row"><span>USED SO FAR</span><b>${dv.uses.length}</b></div>
        <div class="row"><span>FAILURES · DAYS LOST</span><b class="${fs.count ? "low" : ""}">${fs.count} · ${fmtD1(fs.lost)}D</b></div>
        ${dv.note ? `<div class="row"><span>${esc(dv.note)}</span></div>` : ""}
        <div class="actions four"><button class="c-green" data-dev-start="${dv.id}">START NEW</button>${u ? `<button class="c-red" data-dev-fail="${dv.id}">MARK FAILED</button>` : st.failed ? `<button class="c-tan" data-dev-unfail="${dv.id}">UNDO FAILED</button>` : ""}<button class="c-amber" data-dev-refill="${dv.id}">+ REFILL${dv.refillQty ? " (+" + dv.refillQty + ")" : ""}</button><button class="c-tan" data-dev-edit="${dv.id}">EDIT</button><button class="c-gray" data-dev-retire="${dv.id}">RETIRE</button></div>
        ${hist ? `<details class="dev-history"><summary>LOG (${dv.uses.length})</summary><ul>${hist}</ul></details>` : ""}
      </div>`;
    }).join("") || '<p class="info small">NO DEVICES IN USE.</p>';

    const goneD = db.devices.filter(d => d.retired);
    $("#dev-retired-wrap").hidden = !goneD.length;
    $("#dev-retired-sum").textContent = `RETIRED DEVICES (${goneD.length})`;
    $("#dev-retired").innerHTML = goneD.map(dv => {
      const fs = failStats(dv);
      const hist = dv.uses.slice().reverse().map(x => {
        const sm = useSummary(dv, x);
        const label = sm.kind === "failed" ? `<b class="failed">FAILED AFTER ${fmtD1(sm.used)}D · LOST ${fmtD1(sm.lost)}D</b>`
          : sm.kind === "replaced" || sm.kind === "active" ? `<b>USED ${fmtD1(sm.used)}D</b>` : `<b>EXPIRED · FULL ${fmtD1(sm.used)}D</b>`;
        return `<li><span>${fmtDay(dayKey(new Date(x.start)))}</span>${label}</li>`;
      }).join("");
      return `<div class="med-card dev retired">
        <div class="head"><span class="name fit">${esc(dv.name)}</span><span class="badge retired">RETIRED</span></div>
        <div class="row"><span>RETIRED ON</span><b>${fmtDay(dv.retired)}</b></div>
        <div class="row"><span>USED · SPARES LEFT</span><b>${dv.uses.length} · ${dv.spares}</b></div>
        <div class="row"><span>FAILURES · DAYS LOST</span><b class="${fs.count ? "low" : ""}">${fs.count} · ${fmtD1(fs.lost)}D</b></div>
        <div class="actions"><button class="c-green" data-dev-unretire="${dv.id}">BRING BACK</button><button class="c-tan" data-dev-edit="${dv.id}">EDIT</button></div>
        ${hist ? `<details class="dev-history"><summary>LOG (${dv.uses.length})</summary><ul>${hist}</ul></details>` : ""}
      </div>`;
    }).join("");

    $("#s-dev").innerHTML = liveDevs().length ? liveDevs().map(dv => {
      const st = devState(dv);
      return `<div><span>${esc(dv.name.toUpperCase())}</span><b class="${st.cls === "low" ? "cat-stage2" : st.cls === "soon" ? "cat-elevated" : ""}">${st.text}</b></div>
        <div class="sub">${st.exp ? "EXPIRES " + fmtDT(st.exp) + " · " : st.failed ? "START A NEW ONE · " : ""}${dv.spares} SPARE${dv.spares === 1 ? "" : "S"}${failStats(dv).count ? ` · <span class="fail">${failStats(dv).count} FAILED, ${fmtD1(failStats(dv).lost)}D LOST</span>` : ""}</div>`;
    }).join("") : (db.devices.length ? '<div class="sub">NO DEVICES IN USE</div>' : '<div class="sub">NO DEVICES SET UP</div>');
  }

  $("#view-devices").addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    const dv = db.devices.find(x => x.id === (t.dataset.devStart || t.dataset.devRefill || t.dataset.devEdit || t.dataset.devFail || t.dataset.devUnfail || t.dataset.devRetire || t.dataset.devUnretire));
    if (!dv) return;
    if (t.dataset.devRetire) {
      const u = activeUse(dv);
      if (!confirm(`Retire ${dv.name}? ${u ? "The one in use is marked as stopped now. " : ""}It leaves your devices and Status, and all its history stays under RETIRED DEVICES.`)) return;
      if (u && !u.endedAt) u.endedAt = new Date().toISOString();
      dv.retired = dayKey();
      save();
      toast(`${dv.name.toUpperCase()} RETIRED`);
    } else if (t.dataset.devUnretire) {
      if (!confirm(`Bring ${dv.name} back? Tap START NEW when you put one on.`)) return;
      delete dv.retired;
      save();
      toast(`${dv.name.toUpperCase()} IS BACK`);
    } else if (t.dataset.devFail) markFailed(dv);
    else if (t.dataset.devUnfail) {
      const cu = currentUse(dv);
      if (!cu || !confirm(`Undo the failure on the current ${dv.name}? It goes back to in use.`)) return;
      delete cu.failedAt;
      save();
      toast("FAILURE UNDONE");
    } else if (t.dataset.devStart) {
      const msg = dv.spares > 0
        ? `Start a new ${dv.name} now? Spares go from ${dv.spares} to ${dv.spares - 1}.`
        : `Start a new ${dv.name} now? You have no spares on record.`;
      if (!confirm(msg)) return;
      startNew(dv);
    } else if (t.dataset.devRefill) {
      const full = askRefillQty(dv, "pieces");
      if (!full) return;
      if (!confirm(`Refill ${dv.name}: add ${full} to the ${dv.spares} spares (${dv.spares + full} total), picked up today?`)) { save(); return; }
      dv.spares += full;
      dv.purchased = dayKey();
      save();
      toast(`${dv.name.toUpperCase()} REFILLED · ${dv.spares} SPARES`);
    } else openDevForm(dv);
  });

  function startNew(dv) {
    const now = new Date().toISOString();
    const prev = activeUse(dv);
    if (prev && !prev.endedAt) prev.endedAt = now;  // swapped out before it expired
    dv.uses.push({ id: uid(), start: now });
    dv.spares = Math.max(0, dv.spares - 1);
    save();
    toast(`NEW ${dv.name.toUpperCase()} STARTED`);
  }

  // Failure: when it stopped working, so the days it should still have lasted count as lost.
  function markFailed(dv) {
    const u = activeUse(dv);
    if (!u) return;
    const nowStr = localInputValue().replace("T", " ");
    const ans = prompt(`When did the ${dv.name} fail? Keep this for right now, or type an earlier date and time (YYYY-MM-DD HH:MM).`, nowStr);
    if (ans === null) return;
    const when = new Date(ans.trim().replace(" ", "T"));
    if (isNaN(when) || when < new Date(u.start) || when > new Date(Date.now() + 60000)) {
      toast("THAT TIME DOESN'T FIT THIS ONE");
      return;
    }
    u.failedAt = when.toISOString();
    const sm = useSummary(dv, u);
    save();
    toast(`FAILED AFTER ${fmtD1(sm.used)}D · ${fmtD1(sm.lost)}D LOST`);
    if (confirm(`Start a new ${dv.name} now?${dv.spares > 0 ? ` Spares go from ${dv.spares} to ${dv.spares - 1}.` : ""}`)) startNew(dv);
  }

  const devForm = $("#dev-form");
  function openDevForm(dv) {
    closeMedForm();
    devForm.reset();
    devForm.hidden = false;
    $("#btn-add-dev").hidden = true;
    $("#dev-form-title").textContent = dv ? "EDIT " + dv.name.toUpperCase() : "NEW DEVICE";
    $("#dev-delete").hidden = !dv;
    devForm.id.value = dv ? dv.id : "";
    if (dv) {
      devForm.name.value = dv.name;
      devForm.lifeDays.value = dv.lifeDays;
      devForm.spares.value = dv.spares;
      devForm.refillQty.value = dv.refillQty || "";
      devForm.purchased.value = dv.purchased || "";
      const u = activeUse(dv);
      devForm.started.value = u ? localInputValue(new Date(u.start)) : "";
      devForm.note.value = dv.note || "";
    } else {
      devForm.purchased.value = dayKey();
      devForm.started.value = localInputValue();
    }
    devForm.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function closeDevForm() {
    devForm.hidden = true;
    $("#btn-add-dev").hidden = false;
  }
  $("#btn-add-dev").addEventListener("click", () => openDevForm(null));
  $("#dev-cancel").addEventListener("click", closeDevForm);

  devForm.addEventListener("submit", e => {
    e.preventDefault();
    const f = new FormData(devForm);
    const fields = {
      name: f.get("name").trim(),
      lifeDays: parseFloat(f.get("lifeDays")) || 1,
      spares: Math.max(0, Math.round(parseFloat(f.get("spares")) || 0)),
      refillQty: Math.round(parseFloat(f.get("refillQty"))) || 0,
      purchased: f.get("purchased") || "",
      note: f.get("note").trim(),
    };
    const started = f.get("started");
    let dv = db.devices.find(x => x.id === f.get("id"));
    if (dv) Object.assign(dv, fields);
    else {
      dv = Object.assign({ id: uid(), created: new Date().toISOString(), uses: [] }, fields);
      db.devices.push(dv);
    }
    if (started) {
      const iso = new Date(started).toISOString();
      const u = activeUse(dv);
      if (u) u.start = iso; else dv.uses.push({ id: uid(), start: iso });
    }
    closeDevForm();
    save();
    toast(`${dv.name.toUpperCase()} SAVED`);
  });

  $("#dev-delete").addEventListener("click", () => {
    const id = devForm.id.value;
    const dv = db.devices.find(x => x.id === id);
    if (!dv || !confirm(`Delete ${dv.name} and its history?`)) return;
    db.devices = db.devices.filter(x => x.id !== id);
    closeDevForm();
    save();
    toast("DEVICE DELETED");
  });

  // ---------- exercise ----------
  const EXERCISES = {
    cardio: ["Treadmill run", "Treadmill walk", "Incline walk", "Elliptical", "Stationary bike", "Spin class", "Rowing machine",
      "Stair climber", "Outdoor run", "Outdoor walk", "Outdoor bike", "Swimming", "Jump rope", "HIIT class"],
    strength: ["Bench press", "Incline bench press", "Dumbbell press", "Chest fly", "Push-ups", "Squat", "Leg press", "Lunges",
      "Deadlift", "Romanian deadlift", "Hip thrust", "Leg curl", "Leg extension", "Calf raise", "Lat pulldown", "Pull-ups",
      "Seated row", "Bent-over row", "Shoulder press", "Lateral raise", "Shrugs", "Bicep curl", "Hammer curl",
      "Tricep pushdown", "Skull crushers", "Dips", "Plank", "Crunches", "Ab machine", "Cable crunch"],
  };
  const OTHER = "__other";
  let gymDay = dayKey();
  const distUnit = () => (unit() === "kg" ? "KM" : "MI");
  const KM_PER_MI = 1.609344;
  const toDist = km => (unit() === "kg" ? km : km / KM_PER_MI);
  const fromDist = v => (unit() === "kg" ? v : v * KM_PER_MI);
  const gymRec = day => db.gym.find(g => g.date === day);
  const workoutsOn = day => db.workouts.filter(w => w.date === day);
  function ensureGymDay(day) {
    let g = gymRec(day);
    if (!g) { g = { id: uid(), date: day, went: true, types: [] }; db.gym.push(g); db.gym.sort((a, b) => (a.date < b.date ? -1 : 1)); }
    return g;
  }
  function exMetrics(w) {
    const p = [];
    if (w.minutes) p.push(`${num(w.minutes)} MIN`);
    if (w.type === "cardio") {
      if (w.distKm) p.push(`${toDist(w.distKm).toFixed(2)} ${distUnit()}`);
      if (w.level) p.push(`SPEED/LEVEL ${w.level}`);
      if (w.incline) p.push(`INCLINE ${w.incline}`);
      if (w.calories) p.push(`${w.calories} CAL`);
      if (w.hr) p.push(`♥${w.hr}`);
    } else {
      if (w.sets || w.reps) p.push(`${w.sets || "?"} × ${w.reps || "?"}`);
      if (w.kg) p.push(`@ ${num(Math.round(toUnit(w.kg) * 10) / 10)} ${unit().toUpperCase()}`);
    }
    return p.join(" · ") || "--";
  }
  const exRow = (w, del) => `<li><div><div class="ex-name"><span class="tag ${w.type}">${w.type === "cardio" ? "CARDIO" : "STRENGTH"}</span>${esc(w.name)}</div>
      <div class="ex-meta">${exMetrics(w)}${w.note ? " · " + esc(w.note) : ""}</div></div>
      ${del ? `<button class="del" data-kind="workouts" data-id="${w.id}" aria-label="Delete">✕</button>` : ""}</li>`;

  // Monday-start weeks
  const weekStart = day => { const d = keyToDate(day); return addDays(day, -((d.getDay() + 6) % 7)); };
  function gymWeeks(n) {
    const out = [], ws = weekStart(dayKey());
    for (let i = n - 1; i >= 0; i--) {
      const s = addDays(ws, -7 * i), e = addDays(s, 7);
      const days = db.gym.filter(g => g.went && g.date >= s && g.date < e).length;
      const ws_ = db.workouts.filter(w => w.date >= s && w.date < e);
      const c = ws_.filter(w => w.type === "cardio").reduce((a, w) => a + (w.minutes || 0), 0);
      const st = ws_.filter(w => w.type === "strength").reduce((a, w) => a + (w.minutes || 0), 0);
      out.push({ start: s, days, cardio: c, strength: st });
    }
    return out;
  }
  function gymStreak() {
    // weeks in a row (ending this week, or last week if none yet this week) with at least one gym day
    const w = gymWeeks(104).reverse();
    let i = w[0].days ? 0 : 1, n = 0;
    while (i < w.length && w[i].days) { n++; i++; }
    return n;
  }
  function gymSummaryHtml() {
    const t = gymRec(dayKey()), wk = gymWeeks(1)[0];
    const today = t ? (t.went ? '<span class="ok">TODAY ✓</span>' : '<span class="bad">TODAY ✗</span>') : "TODAY –";
    return `${today} · ${wk.days} THIS WEEK`;
  }

  function barChart(el, bars, colors, labels) {
    const W = 320, H = 130, L = 24, R = 4, T = 8, B = 18;
    const max = Math.max(1, ...bars.map(b => b.reduce((a, v) => a + v, 0)));
    const bw = (W - L - R) / bars.length;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
    [0, 0.5, 1].forEach(f => {
      const y = T + (H - T - B) * (1 - f), v = Math.round(max * f);
      s += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#222"/><text x="${L - 3}" y="${y + 3}" fill="#8a7a6a" font-size="9" text-anchor="end">${v}</text>`;
    });
    bars.forEach((b, i) => {
      let y = H - B;
      b.forEach((v, k) => {
        const h = (H - T - B) * v / max;
        if (h > 0) s += `<rect x="${(L + i * bw + 2).toFixed(1)}" y="${(y - h).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${h.toFixed(1)}" fill="${colors[k]}" rx="2"/>`;
        y -= h;
      });
    });
    [0, Math.floor(bars.length / 2), bars.length - 1].forEach(i =>
      s += `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${H - 5}" fill="#8a7a6a" font-size="9" text-anchor="middle">${labels[i]}</text>`);
    el.innerHTML = s + "</svg>";
  }

  const exForm = $("#ex-form");
  function fillExNames() {
    const type = exForm.type.value, cur = exForm.name.value;
    const used = [...new Set(db.workouts.filter(w => w.type === type).map(w => w.name))].filter(n => !EXERCISES[type].includes(n));
    exForm.name.innerHTML = [...used.sort(), ...EXERCISES[type]].map(n => `<option>${esc(n)}</option>`).join("") + `<option value="${OTHER}">OTHER…</option>`;
    if ([...exForm.name.options].some(o => o.value === cur)) exForm.name.value = cur;
    syncExForm();
  }
  function syncExForm() {
    const c = exForm.type.value === "cardio";
    $$(".ex-cardio", exForm).forEach(e => (e.hidden = !c));
    $$(".ex-strength", exForm).forEach(e => (e.hidden = c));
    $("#ex-other").hidden = exForm.name.value !== OTHER;
    $$(".dist-unit").forEach(e => (e.textContent = distUnit()));
  }
  function closeExForm() { exForm.reset(); fillExNames(); }
  exForm.type.addEventListener("change", fillExNames);
  exForm.name.addEventListener("change", syncExForm);
  exForm.addEventListener("submit", e => {
    e.preventDefault();
    const f = new FormData(exForm), type = f.get("type") === "strength" ? "strength" : "cardio";
    let name = f.get("name") === OTHER ? f.get("other").trim() : f.get("name");
    if (!name) { toast("ENTER THE EXERCISE NAME"); return; }
    const n = k => { const v = parseFloat(f.get(k)); return Number.isFinite(v) && v > 0 ? v : 0; };
    const w = { id: uid(), date: gymDay, type, name: name.slice(0, 40), created: new Date().toISOString() };
    if (n("minutes")) w.minutes = n("minutes");
    if (type === "cardio") {
      if (n("distance")) w.distKm = fromDist(n("distance"));
      if (n("calories")) w.calories = Math.round(n("calories"));
      if (n("hr")) w.hr = Math.round(n("hr"));
      if (f.get("level").trim()) w.level = f.get("level").trim().slice(0, 20);
      if (f.get("incline").trim()) w.incline = f.get("incline").trim().slice(0, 20);
    } else {
      if (n("sets")) w.sets = Math.round(n("sets"));
      if (n("reps")) w.reps = Math.round(n("reps"));
      if (n("weight")) w.kg = fromUnit(n("weight"));
    }
    if (f.get("note").trim()) w.note = f.get("note").trim().slice(0, 120);
    db.workouts.push(w);
    const g = ensureGymDay(gymDay);
    g.went = true;
    if (!g.types.includes(type)) g.types.push(type);
    // keep the type and exercise picked, clear the numbers for the next set
    const keepType = exForm.type.value, keepName = exForm.name.value;
    exForm.reset(); exForm.type.value = keepType; fillExNames(); exForm.name.value = keepName; syncExForm();
    save();
    toast(`${name.toUpperCase()} ADDED`);
  });

  $("#gym-prev").addEventListener("click", () => { gymDay = addDays(gymDay, -1); renderGym(); });
  $("#gym-next").addEventListener("click", () => { if (gymDay < dayKey()) { gymDay = addDays(gymDay, 1); renderGym(); } });
  $("#view-gym").addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.went !== undefined) {
      const want = t.dataset.went === "1", g = gymRec(gymDay);
      if (g && g.went === want) {
        // tapping the chosen one again clears the day (only if nothing is logged)
        if (want && workoutsOn(gymDay).length) { toast("DELETE THE EXERCISES FIRST"); return; }
        db.gym = db.gym.filter(x => x !== g);
      } else {
        if (!want && workoutsOn(gymDay).length && !confirm("Mark this day as didn't go? The exercises logged for it stay in the log.")) return;
        const r = ensureGymDay(gymDay); r.went = want;
      }
      save();
    } else if (t.dataset.gtype) {
      const g = ensureGymDay(gymDay), ty = t.dataset.gtype;
      g.went = true;
      g.types = g.types.includes(ty) ? g.types.filter(x => x !== ty) : [...g.types, ty];
      save();
    }
  });
  $("#gym-prog-ex").addEventListener("change", () => renderGym());

  function renderGym() {
    const today = dayKey();
    $("#gym-day-label").textContent = gymDay === today ? "TODAY · " + fmtDay(gymDay) : fmtDay(gymDay);
    $("#gym-next").disabled = gymDay >= today;
    const g = gymRec(gymDay);
    $$("[data-went]").forEach(b => {
      const on = g && g.went === (b.dataset.went === "1");
      b.classList.toggle("done", !!on && b.dataset.went === "1");
      b.classList.toggle("skip", !!on && b.dataset.went === "0");
      $(".box", b).textContent = on ? (b.dataset.went === "1" ? "✓" : "✕") : "";
    });
    const types = g && g.went ? new Set([...(g.types || []), ...workoutsOn(gymDay).map(w => w.type)]) : new Set();
    $(".gym-types").hidden = !!g && !g.went;
    $$("[data-gtype]").forEach(b => b.classList.toggle("on", types.has(b.dataset.gtype)));
    $("#gym-today").innerHTML = workoutsOn(gymDay).map(w => exRow(w, true)).join("") ||
      `<li><span class="ex-meta">${g && !g.went ? "RECORDED AS A DAY OFF." : "NO EXERCISES LOGGED FOR THIS DAY."}</span></li>`;
    if (!exForm.name.options.length) fillExNames();
    $$(".dist-unit").forEach(e => (e.textContent = distUnit()));

    // trends
    const wk = gymWeeks(12), went = db.gym.filter(x => x.went);
    const last30 = went.filter(x => x.date > addDays(today, -30)).length;
    const avg = wk.reduce((a, w) => a + w.days, 0) / wk.length;
    const thisW = wk[wk.length - 1];
    $("#gym-stats").innerHTML = [
      [thisW.days, "GYM DAYS THIS WEEK"], [last30, "LAST 30 DAYS"],
      [avg.toFixed(1), "AVG DAYS / WEEK (12 WK)"], [gymStreak(), "WEEKS IN A ROW"],
      [num(thisW.cardio), "CARDIO MIN THIS WEEK"], [num(thisW.strength), "STRENGTH MIN THIS WEEK"],
    ].map(([v, k]) => `<div><b>${v}</b><span>${k}</span></div>`).join("");
    const lbl = wk.map(w => keyToDate(w.start).toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase());
    barChart($("#gym-days-chart"), wk.map(w => [w.days]), ["#cc4444"], lbl);
    barChart($("#gym-min-chart"), wk.map(w => [w.cardio, w.strength]), ["#ff9900", "#9999ff"], lbl);

    // progress for one exercise
    const sel = $("#gym-prog-ex"), names = [...new Set(db.workouts.map(w => w.name))].sort();
    const cur = sel.value;
    sel.innerHTML = names.map(n => `<option>${esc(n)}</option>`).join("") || "<option value=''>NO EXERCISES YET</option>";
    if (names.includes(cur)) sel.value = cur;
    const pick = sel.value, ws = db.workouts.filter(w => w.name === pick);
    if (!ws.length) lineChart($("#gym-prog-chart"), [{ points: [], color: "#ff9900" }]);
    else {
      const byDay = {};
      ws.forEach(w => (byDay[w.date] = byDay[w.date] || []).push(w));
      const days = Object.keys(byDay).sort(), t = d => +keyToDate(d);
      if (ws[0].type === "strength" && ws.some(w => w.kg)) {
        lineChart($("#gym-prog-chart"), [{ points: days.filter(d => byDay[d].some(w => w.kg)).map(d => ({ t: t(d), v: toUnit(Math.max(...byDay[d].map(w => w.kg || 0))) })), color: "#9999ff" }], [], 1);
        $("#gym-prog-chart").insertAdjacentHTML("beforeend", `<p class="info small">HEAVIEST WEIGHT EACH DAY (${unit().toUpperCase()})</p>`);
      } else if (ws.some(w => w.distKm)) {
        lineChart($("#gym-prog-chart"), [{ points: days.filter(d => byDay[d].some(w => w.distKm)).map(d => ({ t: t(d), v: toDist(byDay[d].reduce((a, w) => a + (w.distKm || 0), 0)) })), color: "#ff9900" }], [], 2);
        $("#gym-prog-chart").insertAdjacentHTML("beforeend", `<p class="info small">DISTANCE EACH DAY (${distUnit()})</p>`);
      } else {
        lineChart($("#gym-prog-chart"), [{ points: days.map(d => ({ t: t(d), v: byDay[d].reduce((a, w) => a + (w.minutes || 0), 0) })), color: "#ff9900" }]);
        $("#gym-prog-chart").insertAdjacentHTML("beforeend", '<p class="info small">MINUTES EACH DAY</p>');
      }
    }

    // log: newest day first
    const allDays = [...new Set([...db.gym.map(x => x.date), ...db.workouts.map(w => w.date)])].sort().reverse();
    $("#gym-log").innerHTML = allDays.slice(0, 60).map(d => {
      const r = gymRec(d), ex = workoutsOn(d), mins = ex.reduce((a, w) => a + (w.minutes || 0), 0);
      const tys = [...new Set([...((r && r.types) || []), ...ex.map(w => w.type)])].map(x => x.toUpperCase()).join(" + ");
      const st = r && !r.went ? '<b class="skip">DIDN\'T GO</b>' : '<b class="went">WENT</b>';
      return `<li class="day"><div class="dhead"><b>${fmtDay(d)}</b><span>${st}${tys ? " · " + tys : ""}${mins ? ` · ${num(mins)} MIN` : ""}</span></div>
        <ul class="log">${ex.map(w => exRow(w, false)).join("")}</ul></li>`;
    }).join("") || '<li><span class="when">NO ENTRIES</span></li>';

    // status
    const t = gymRec(today);
    $("#s-gym").innerHTML = t ? (t.went ? '<span class="ok">TODAY ✓</span>' : '<span class="bad">TODAY ✗</span>') : "TODAY –";
    $("#s-gym-sub").textContent = `${thisW.days} GYM DAY${thisW.days === 1 ? "" : "S"} THIS WEEK · ${num(thisW.cardio + thisW.strength)} MIN`;
  }

  function mergeGym(data) {
    let added = 0;
    const okDay = v => /^\d{4}-\d\d-\d\d$/.test(v || "");
    if (Array.isArray(data.gym)) for (const r of data.gym) {
      if (!r || !okDay(r.date) || gymRec(r.date)) continue;
      db.gym.push({ id: String(r.id || uid()), date: r.date, went: r.went !== false,
        types: Array.isArray(r.types) ? r.types.filter(x => x === "cardio" || x === "strength") : [] });
      added++;
    }
    db.gym.sort((a, b) => (a.date < b.date ? -1 : 1));
    if (Array.isArray(data.workouts)) {
      const ids = new Set(db.workouts.map(w => w.id));
      for (const r of data.workouts) {
        if (!r || !r.id || ids.has(String(r.id)) || !okDay(r.date) || typeof r.name !== "string") continue;
        const w = { id: String(r.id), date: r.date, type: r.type === "strength" ? "strength" : "cardio", name: r.name.slice(0, 40), created: r.created };
        ["minutes", "distKm", "calories", "hr", "sets", "reps", "kg"].forEach(k => { if (Number.isFinite(r[k]) && r[k] > 0) w[k] = r[k]; });
        ["level", "incline", "note"].forEach(k => { if (typeof r[k] === "string" && r[k]) w[k] = r[k].slice(0, k === "note" ? 120 : 20); });
        db.workouts.push(w); ids.add(w.id); added++;
      }
    }
    return added;
  }

  // ---------- food: AM / PM feeding ----------
  let foodDay = dayKey();
  const fed = (day, slot) => db.feedings.find(f => f.date === day && f.slot === slot);
  const foodSummaryHtml = day => ["AM", "PM"].map(sl =>
    `${sl} <span class="${fed(day, sl) ? "ok" : "bad"}">${fed(day, sl) ? "✓" : "✗"}</span>`).join("  ") + (waterCycle(day) ? `  WATER ${waterMark(day)}` : "");

  // ---------- food: water refresh, every 2 days from a start date the user picks ----------
  // Each refresh covers its due day and the day after, so doing it a day late still counts.
  const WATER_EVERY = 2;
  const isDay = k => typeof k === "string" && /^\d{4}-\d\d-\d\d$/.test(k) && dayKey(keyToDate(k)) === k;
  let waterEdit = false;
  const closeWaterForm = () => { waterEdit = false; $("#water-form").start.value = ""; };
  const wateredOn = day => db.waters.find(w => w.date === day);
  // { due, last, next, rec } for the stretch holding this day, or null when not tracked that day.
  function waterCycle(day) {
    const start = db.settings.waterStart;
    if (!start || day < start) return null;
    const due = addDays(day, -(daysBetween(start, day) % WATER_EVERY));
    const next = addDays(due, WATER_EVERY), last = addDays(next, -1);
    return { due, last, next, rec: db.waters.find(w => w.date >= due && w.date <= last) };
  }
  const waterMark = day => (waterCycle(day).rec ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>');
  function waterLogCell(day, today) {
    if (wateredOn(day)) return ["ok", "✓"];
    const c = waterCycle(day);
    if (!c || c.rec) return ["", ""];
    if (c.last < today) return day === c.due ? ["bad", "✗"] : ["", ""];
    return day === today ? ["", "–"] : ["", ""];
  }
  function renderWater(today) {
    const start = db.settings.waterStart, b = $("#water-box"), form = $("#water-form");
    b.hidden = !start;
    form.hidden = !!start && !waterEdit;
    $("#water-set").hidden = !start || waterEdit;
    $("#water-off").hidden = $("#water-cancel").hidden = !start;
    if (form.hidden || !form.start.value) form.start.value = start || today;
    if (!start) return;
    $("#water-since").textContent = (start > today ? "STARTS " : "EVERY 2 DAYS SINCE ") + fmtDay(start);
    const c = waterCycle(foodDay), rec = wateredOn(foodDay);
    const missed = !!c && !c.rec && c.last < today;
    b.disabled = !rec && (!c || !!c.rec);
    b.classList.toggle("done", !!rec);
    b.classList.toggle("missed", missed);
    $(".box", b).textContent = rec ? "✓" : "";
    $(".slot-meta", b).textContent =
      rec ? (rec.at ? "DONE " + fmtTime(rec.at) : "DONE") + (c ? " · NEXT " + fmtDay(c.next) : "")
      : !c ? "FIRST ONE DUE " + fmtDay(start)
      : c.rec ? `DONE ${fmtDay(c.rec.date)} · NEXT ${fmtDay(c.next)}`
      : missed ? "MISSED · WAS DUE " + fmtDay(c.due)
      : c.due === today ? "DUE TODAY · TAP WHEN DONE"
      : "WAS DUE " + fmtDay(c.due) + " · TAP WHEN DONE";
  }
  $("#water-box").addEventListener("click", () => {
    const rec = wateredOn(foodDay);
    if (rec) db.waters = db.waters.filter(x => x !== rec);
    else db.waters.push({ id: uid(), date: foodDay, ...(foodDay === dayKey() ? { at: new Date().toISOString() } : {}) });
    save();
  });
  $("#water-form").addEventListener("submit", e => {
    e.preventDefault();
    const v = e.target.start.value;
    if (!isDay(v)) { toast("PICK A START DATE"); return; }
    db.settings.waterStart = v;
    closeWaterForm();
    save();
    toast("WATER TRACKING " + (v > dayKey() ? "STARTS " : "SET FROM ") + fmtDay(v));
  });
  $("#water-change").addEventListener("click", () => { waterEdit = true; renderFood(); });
  $("#water-cancel").addEventListener("click", () => { closeWaterForm(); renderFood(); });
  $("#water-off").addEventListener("click", () => {
    if (!confirm("Stop tracking water refreshes? Past check-offs are kept.")) return;
    delete db.settings.waterStart;
    closeWaterForm();
    save();
  });
  $("#food-prev").addEventListener("click", () => { foodDay = addDays(foodDay, -1); renderFood(); });
  $("#food-next").addEventListener("click", () => { if (foodDay < dayKey()) { foodDay = addDays(foodDay, 1); renderFood(); } });
  $("#view-food").addEventListener("click", e => {
    const t = e.target.closest("[data-feed]");
    if (!t) return;
    const sl = t.dataset.feed, f = fed(foodDay, sl);
    if (f) db.feedings = db.feedings.filter(x => x !== f);
    else db.feedings.push({ id: uid(), date: foodDay, slot: sl, ...(foodDay === dayKey() ? { at: new Date().toISOString() } : {}) });
    save();
  });
  function renderFood() {
    const today = dayKey();
    $("#food-day-label").textContent = foodDay === today ? "TODAY · " + fmtDay(foodDay) : fmtDay(foodDay);
    $("#food-next").disabled = foodDay >= today;
    $$("[data-feed]").forEach(b => {
      const f = fed(foodDay, b.dataset.feed);
      const missed = !f && foodDay < today;
      b.classList.toggle("done", !!f);
      b.classList.toggle("missed", missed);
      $(".box", b).textContent = f ? "✓" : "";
      $(".slot-meta", b).textContent = f ? (f.at ? "DONE " + fmtTime(f.at) : "DONE") : missed ? "MISSED" : "TAP WHEN DONE";
    });
    renderWater(today);
    const days = Array.from({ length: 14 }, (_, i) => addDays(today, -i));
    const showWater = !!db.settings.waterStart || days.some(wateredOn);
    $("#food-log").classList.toggle("with-water", showWater);
    $("#food-log").innerHTML = '<li class="head"><span>DAY</span><b>AM</b><b>PM</b>' + (showWater ? "<b>WATER</b>" : "") + '</li>' + days.map(d =>
      `<li><span>${fmtDay(d)}</span>${["AM", "PM"].map(sl => `<b class="${fed(d, sl) ? "ok" : d < today ? "bad" : ""}">${fed(d, sl) ? "✓" : d < today ? "✗" : "–"}</b>`).join("")}${showWater ? (([cls, mark]) => `<b class="${cls}">${mark}</b>`)(waterLogCell(d, today)) : ""}</li>`).join("");
    const past = days.slice(1), done = past.reduce((a, d) => a + (fed(d, "AM") ? 1 : 0) + (fed(d, "PM") ? 1 : 0), 0);
    $("#food-rate").textContent = `${done} OF ${past.length * 2} FEEDINGS DONE IN THE 13 DAYS BEFORE TODAY.`;
    $("#s-food").innerHTML = ["AM", "PM"].map(sl =>
      `<span>${sl} <span class="${fed(today, sl) ? "ok" : "bad"}">${fed(today, sl) ? "✓" : "✗"}</span></span>`).join("");
    $("#s-water").innerHTML = waterCycle(today) ? "WATER " + waterMark(today) : "";
  }
  function mergeFood(data) {
    let added = 0;
    const st = data.settings;
    if (!db.settings.waterStart && st && isDay(st.waterStart)) db.settings.waterStart = st.waterStart;
    for (const w of Array.isArray(data.waters) ? data.waters : []) {
      if (!w || !isDay(w.date) || wateredOn(w.date)) continue;
      const n = { id: String(w.id || uid()), date: w.date };
      if (typeof w.at === "string" && !isNaN(new Date(w.at))) n.at = new Date(w.at).toISOString();
      db.waters.push(n); added++;
    }
    for (const f of Array.isArray(data.feedings) ? data.feedings : []) {
      if (!f || !/^\d{4}-\d\d-\d\d$/.test(f.date || "") || (f.slot !== "AM" && f.slot !== "PM") || fed(f.date, f.slot)) continue;
      const n = { id: String(f.id || uid()), date: f.date, slot: f.slot };
      if (typeof f.at === "string" && !isNaN(new Date(f.at))) n.at = new Date(f.at).toISOString();
      db.feedings.push(n); added++;
    }
    return added;
  }

  // ---------- trackers on/off ----------
  function applyModules() {
    const mods = db.settings.modules;
    $$("[data-mod]").forEach(el => {
      const m = el.dataset.mod;
      // side buttons stay while any profile tracks it; everything else follows this profile
      el.classList.toggle("off", el.classList.contains("nav") ? !profiles.list.some(p => profMods(p.id)[m]) : !mods[m]);
    });
    $$("#mod-toggles input").forEach(c => (c.checked = !!mods[c.value]));
    $("#s-none").hidden = MODULES.some(m => mods[m]);
    const cur = $(".view.active");
    const map = { "view-bp": "bp", "view-weight": "weight", "view-meds": "meds", "view-devices": "devices", "view-gym": "gym", "view-food": "food" };
    if (cur && map[cur.id] && !mods[map[cur.id]]) {
      const p = profiles.list.find(x => profMods(x.id)[map[cur.id]]);
      if (p) setTimeout(() => switchProfile(p.id)); else show("status");
    }
  }
  $("#mod-toggles").addEventListener("change", e => {
    if (!MODULES.includes(e.target.value)) return;
    db.settings.modules[e.target.value] = e.target.checked;
    save();
  });

  // ---------- profiles ----------
  const inOverview = () => $("#view-all").classList.contains("active");
  function renderProfiles() {
    if (inOverview() && profiles.list.length < 2) show("status");
    const ov = inOverview();
    const cur = ($(".view.active") || {}).id || "";
    const mod = VIEW_MOD[cur.replace("view-", "")];
    const showAll = profiles.list.length > 1 && (ov || cur === "view-status");
    const list = mod ? profiles.list.filter(p => profMods(p.id)[mod]) : profiles.list;
    $("#profile-tabs").innerHTML =
      (showAll ? `<button role="tab" class="all ${ov ? "on" : ""}" aria-selected="${ov}" data-profile-all>ALL</button>` : "") +
      list.map(p => {
        const on = !ov && p.id === profiles.active;
        return `<button role="tab" class="${on ? "on" : ""}" aria-selected="${on}" data-profile="${p.id}"><span class="fit">${esc(p.name.toUpperCase())}</span></button>`;
      }).join("") + '<button class="add" data-profile-add aria-label="Add profile">+</button>';
    if (ov) renderOverview();
  }

  // One card per profile with the essentials from its Status screen.
  function renderOverview() {
    $("#all-list").innerHTML = profiles.list.map(p => withProfile(p.id, () => {
      const mods = db.settings.modules, ln = [];
      if (mods.bp) {
        const last = db.bp[db.bp.length - 1];
        ln.push(["BP", last ? `<span class="cat-${bpCategory(last.sys, last.dia).key}">${last.sys}/${last.dia}</span> · ${ago(last.at)}` : "--"]);
      }
      if (mods.weight) {
        const last = db.weight[db.weight.length - 1];
        ln.push(["WEIGHT", last ? `${fmtW(last.kg)} ${unit().toUpperCase()} · ${ago(last.at)}` : "--"]);
      }
      if (mods.meds && liveMeds().length) {
        const today = dayKey();
        const slots = boxSlots(today).filter(sl => sl === "D" || statusSlotOn(sl));
        const st = slots.map(sl => `${BOX_LABEL[sl]} <span class="${slotDone(sl, today) ? "ok" : "bad"}">${slotDone(sl, today) ? "✓" : "✗"}</span>`).join("  ");
        const low = liveMeds().filter(m => { const r = runOut(m); return r.days <= 7 && !(m.endDate && r.day > m.endDate); }).map(m => esc(m.name.toUpperCase()));
        const cst = courseStat(today);
        const due = liveMeds().filter(m => isPeriodic(m) && isDueOn(m, today) && medSlots(m).some(sl => !slotDose(m, sl, today))).map(m => esc(m.name.toUpperCase()));
        ln.push(["MEDS", (st || (cst.length ? "" : "--")) + (cst.length ? (st ? "<br>" : "") + cst.join(" · ") : "") + (low.length ? `<br><span class="bad">LOW: ${low.join(", ")}</span>` : "")]);
      }
      if (mods.gym) ln.push(["EXERCISE", gymSummaryHtml()]);
      if (mods.food) ln.push(["FOOD", foodSummaryHtml(dayKey())]);
      if (mods.devices) liveDevs().forEach(dv => {
        const s = devState(dv);
        ln.push([esc(dv.name.toUpperCase()), `<span class="${s.cls === "low" ? "bad" : s.cls === "soon" ? "warn" : ""}">${s.text}</span>`]);
      });
      return `<button class="all-card" data-open-profile="${p.id}">
        <div class="who">${esc(p.name.toUpperCase())}<small>OPEN ▸</small></div>
        ${ln.map(([k, v]) => `<div class="ln"><span>${k}</span><b>${v}</b></div>`).join("") || '<div class="ln"><span>NOTHING TRACKED YET</span></div>'}
      </button>`;
    })).join("");
  }
  $("#all-list").addEventListener("click", e => {
    const c = e.target.closest("[data-open-profile]");
    if (!c) return;
    switchProfile(c.dataset.openProfile, true);
    show("status");
    renderProfiles();
  });
  function switchProfile(id) {
    if (id === profiles.active) return;
    profiles.active = id;
    saveProfiles();
    db = load(id);
    migrateAll();
    medDay = dayKey();
    closeWaterForm();
    closeMedForm(); closeDevForm();
    render();

  }
  function addProfile() {
    const name = (prompt("Name for the new profile?", "") || "").trim().slice(0, 24);
    if (!name) return;
    const id = uid();
    profiles.list.push({ id, name });
    saveProfiles();
    localStorage.setItem(dataKey(id), JSON.stringify(blank()));
    switchProfile(id);
  }
  $("#profile-tabs").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-profile-add")) addProfile();
    else if (b.hasAttribute("data-profile-all")) { show("all"); renderProfiles(); }
    else { switchProfile(b.dataset.profile, true); if (inOverview()) show("status"); renderProfiles(); }
  });
  $("#btn-add-profile").addEventListener("click", addProfile);
  $("#btn-rename-profile").addEventListener("click", () => {
    const p = activeProfile();
    const name = (prompt("Rename this profile:", p.name) || "").trim().slice(0, 24);
    if (!name) return;
    p.name = name;
    saveProfiles();
    render();
  });
  $("#btn-del-profile").addEventListener("click", () => {
    if (profiles.list.length < 2) { toast("THIS IS THE ONLY PROFILE"); return; }
    const p = activeProfile();
    if (!confirm(`Delete the profile "${p.name}" and all of its data? Save a backup first if you want to keep it.`)) return;
    if (!confirm("Are you sure? This cannot be undone.")) return;
    localStorage.removeItem(dataKey(p.id));
    localStorage.removeItem(exportKey(p.id));
    profiles.list = profiles.list.filter(x => x.id !== p.id);
    profiles.active = "";
    switchProfile(profiles.list[0].id);
    saveProfiles();
  });

  // ---------- refresh (pull the newest version of the site) ----------
  async function refreshApp() {
    $("#btn-refresh").classList.add("spin");
    toast("CHECKING FOR UPDATES…");
    const files = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest"];
    // cache: "reload" skips the browser's copy and stores the fresh one, so the reload below uses it.
    await Promise.all(files.map(f => fetch(f, { cache: "reload" }).catch(() => null)));
    location.reload();
  }
  $("#btn-refresh").addEventListener("click", refreshApp);
  $("#btn-update").addEventListener("click", refreshApp);

  // ---------- footer stamp ----------
  function stamp() {
    const d = new Date();
    const doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
    $("#stamp").textContent = `${d.getFullYear()}.${String(doy).padStart(3, "0")} · ${pad(d.getHours())}${pad(d.getMinutes())}`;
  }
  stamp();
  setInterval(() => { stamp(); renderDevices(); }, 30000);

  $$("input[name=at]").forEach(i => (i.value = localInputValue()));
  if (profiles.list.length > 1) show("all");
  render();
})();
