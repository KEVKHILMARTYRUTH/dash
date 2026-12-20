/* Health Log: blood pressure + weight, stored on this device only. */
(() => {
  "use strict";

  const KEY = "healthlog.v1";
  const EXPORT_KEY = "healthlog.lastExport";
  const KG_PER_LB = 0.45359237;

  // ---------- storage ----------
  const blank = () => ({ version: 1, settings: { unit: "lb" }, bp: [], weight: [], meds: [], doses: [] });

  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && Array.isArray(d.bp) && Array.isArray(d.weight)) {
        d.settings = Object.assign({ unit: "lb" }, d.settings);
        if (!Array.isArray(d.meds)) d.meds = [];
        if (!Array.isArray(d.doses)) d.doses = [];
        return d;
      }
    } catch (e) { /* fall through */ }
    return blank();
  }
  let db = load();

  function save() {
    localStorage.setItem(KEY, JSON.stringify(db));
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

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), 2200);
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
  function show(view) {
    $$(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + view));
    $$(".nav").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    $("main").scrollTop = 0;
    if (view === "meds") { medDay = dayKey(); renderMeds(); }
    if (view === "bp" || view === "weight") {
      $$(`#view-${view} input[name=at]`).forEach(i => (i.value = localInputValue()));
    }
  }
  $$(".nav").forEach(b => b.addEventListener("click", () => show(b.dataset.view)));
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
    const total = bp.length + wt.length + db.meds.length;
    const lastExp = localStorage.getItem(EXPORT_KEY);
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
      `${bp.length} PRESSURE READINGS · ${wt.length} WEIGHT READINGS · ${db.meds.length} MEDICATIONS<br>` +
      `<span style="color:#8a7a6a">LAST BACKUP: ${lastExp ? fmtWhen(lastExp) : "NEVER"}</span>`;

    renderMeds();
  }

  document.addEventListener("click", e => {
    const b = e.target.closest(".del");
    if (b) del(b.dataset.kind, b.dataset.id);
  });

  // ---------- export / import ----------
  async function deliverFile(name, text, type) {
    const blob = new Blob([text], { type });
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

  const today = () => new Date().toISOString().slice(0, 10);

  $("#btn-export").addEventListener("click", async () => {
    const payload = Object.assign({ app: "health-log", exportedAt: new Date().toISOString() }, db);
    const ok = await deliverFile(`health-backup-${today()}.json`, JSON.stringify(payload, null, 2), "application/json");
    if (ok) {
      localStorage.setItem(EXPORT_KEY, new Date().toISOString());
      render();
      toast("BACKUP SAVED");
    }
  });

  $("#btn-csv").addEventListener("click", () => {
    const rows = [["type", "datetime", "systolic", "diastolic", "pulse", "weight", "unit", "note"]];
    db.bp.forEach(r => rows.push(["bp", r.at, r.sys, r.dia, r.pulse ?? "", "", "", r.note ?? ""]));
    db.weight.forEach(r => rows.push(["weight", r.at, "", "", "", fmtW(r.kg), unit(), r.note ?? ""]));
    const medName = id => { const m = db.meds.find(x => x.id === id); return m ? `${m.name}${m.dose ? " " + m.dose : ""}` : "?"; };
    db.doses.forEach(d => rows.push(["med-taken", d.takenAt || d.date, "", "", "", "", "", `${medName(d.medId)} (${d.slot}) x${d.qty}`]));
    rows.sort((a, b) => (a[1] < b[1] ? -1 : 1));
    const csv = rows.map(r => r.map(c => /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(",")).join("\n");
    deliverFile(`health-${today()}.csv`, csv, "text/csv");
  });

  function validReading(kind, r) {
    if (!r || typeof r !== "object" || isNaN(new Date(r.at))) return false;
    if (kind === "bp") return Number.isFinite(r.sys) && Number.isFinite(r.dia);
    return Number.isFinite(r.kg);
  }

  $("#file-import").addEventListener("change", async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { toast("NOT A VALID BACKUP FILE"); return; }
    if (!data || !Array.isArray(data.bp) || !Array.isArray(data.weight)) { toast("NOT A VALID BACKUP FILE"); return; }

    let added = mergeMeds(data);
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
    if (data.settings && (data.settings.unit === "lb" || data.settings.unit === "kg") && db.bp.length + db.weight.length + db.meds.length + db.doses.length === added) {
      db.settings.unit = data.settings.unit;
    }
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
    if (!confirm("Erase ALL readings and medications from this device? Save a backup first if you want to keep them.")) return;
    if (!confirm("Are you sure? This cannot be undone.")) return;
    const u = db.settings.unit;
    db = blank();
    db.settings.unit = u;
    save();
    toast("DATA ERASED");
  });


  // ---------- medications ----------
  const SLOTS = ["AM", "PM"];
  const SLOT_LABEL = { AM: "AM", PM: "PM" };
  // Older data could use midday / bedtime / as-needed; fold them into AM and PM.
  const OLD_SLOT = { NOON: "AM", BED: "PM" };
  const DOSE_SLOTS = ["AM", "PM", "NOON", "BED", "PRN"];
  const normSlots = list => [...new Set((Array.isArray(list) ? list : []).map(x => OLD_SLOT[x] || x).filter(x => SLOTS.includes(x)))];
  db.meds.forEach(m => (m.slots = normSlots(m.slots)));
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const keyToDate = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = keyToDate(k); d.setDate(d.getDate() + n); return dayKey(d); };
  const fmtDay = k => keyToDate(k).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
  const fmtTime = iso => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toUpperCase();
  const num = n => (Math.round(n * 100) / 100).toString();
  let medDay = dayKey();

  const medSlots = m => SLOTS.filter(s => (m.slots || []).includes(s));
  const dailyUse = m => medSlots(m).length * m.perDose;
  const dosesFor = (medId, day) => db.doses.filter(d => d.medId === medId && (!day || d.date === day));

  function pillsLeft(m) {
    const bought = (m.refills || []).reduce((a, r) => a + r.qty, 0);
    const taken = dosesFor(m.id).reduce((a, d) => a + d.qty, 0);
    return Math.max(0, m.startCount + bought - taken);
  }

  // Doses still due today count against what is on hand before we start subtracting whole days.
  function runOut(m) {
    const use = dailyUse(m);
    if (!use) return null;
    const today = dayKey();
    const takenToday = dosesFor(m.id, today).filter(d => SLOTS.includes(d.slot)).length;
    const dueToday = Math.max(0, medSlots(m).length - takenToday) * m.perDose;
    let left = pillsLeft(m) - dueToday;
    if (left < 0) return { day: today, days: 0 };
    const days = Math.floor(left / use);
    return { day: addDays(today, days + 1), days: days + 1 };
  }
  const lastPurchased = m => (m.refills || []).reduce((a, r) => (!a || r.date > a ? r.date : a), m.purchased || "");

  const medsFor = slot => db.meds.filter(m => medSlots(m).includes(slot));
  const slotDose = (m, slot, day) => db.doses.find(d => d.medId === m.id && d.date === day && d.slot === slot);
  const slotDone = (slot, day) => { const ms = medsFor(slot); return ms.length > 0 && ms.every(m => slotDose(m, slot, day)); };

  // One tap marks every pill scheduled for that slot as taken (or un-marks them all).
  function toggleSlot(slot) {
    const ms = medsFor(slot);
    if (!ms.length) return;
    if (slotDone(slot, medDay)) {
      db.doses = db.doses.filter(d => !(d.date === medDay && d.slot === slot && ms.some(m => m.id === d.medId)));
      save();
      toast(`${slot} PILLS UNMARKED`);
      return;
    }
    const short = ms.filter(m => !slotDose(m, slot, medDay) && pillsLeft(m) < m.perDose);
    if (short.length && !confirm(`Supply shows none left for ${short.map(m => m.name).join(", ")}. Mark ${slot} pills as taken anyway?`)) return;
    const at = medDay === dayKey() ? new Date().toISOString() : null;  // past days: no clock time
    ms.forEach(m => {
      if (slotDose(m, slot, medDay)) return;
      const d = { id: uid(), medId: m.id, date: medDay, slot, qty: m.perDose };
      if (at) d.takenAt = at;
      db.doses.push(d);
    });
    save();
    toast(`${slot} PILLS TAKEN`);
  }

  function renderMeds() {
    const today = dayKey();
    $("#day-label").textContent = medDay === today ? "TODAY · " + fmtDay(medDay) : fmtDay(medDay);
    $("#day-next").disabled = medDay >= today;

    // check-off: one box for all AM pills, one for all PM pills
    if (!db.meds.length) {
      $("#med-today").innerHTML = '<span class="empty-row">NO MEDICATIONS YET. ADD THEM BELOW, THEN CHECK OFF AM AND PM HERE.</span>';
    } else {
      $("#med-today").innerHTML = SLOTS.map(slot => {
        const ms = medsFor(slot);
        const done = slotDone(slot, medDay);
        const missed = !done && ms.length && medDay < today &&
          ms.some(m => !m.created || medDay >= dayKey(new Date(m.created)));
        const pills = ms.reduce((a, m) => a + m.perDose, 0);
        const first = done && ms.map(m => slotDose(m, slot, medDay)).find(d => d.takenAt);
        const meta = !ms.length ? "NONE SCHEDULED"
          : done ? `TAKEN${first ? " " + fmtTime(first.takenAt) : ""}`
          : missed ? "MISSED" : `${num(pills)} PILL${pills === 1 ? "" : "S"} · ${ms.length} MED${ms.length === 1 ? "" : "S"}`;
        return `<button class="slot-box ${done ? "done" : missed ? "missed" : ""}" data-slot-box="${slot}" ${ms.length ? "" : "disabled"}>
          <span class="box">${done ? "✓" : ""}</span><span class="slot-name">${slot} PILLS</span><span class="slot-meta">${meta}</span></button>`;
      }).join("");
    }

    // supply cards
    $("#med-supply").innerHTML = db.meds.map(m => {
      const left = pillsLeft(m), ro = runOut(m), lp = lastPurchased(m);
      const cls = ro ? (ro.days <= 7 ? "low" : ro.days <= 14 ? "soon" : "") : "";
      return `<div class="med-card ${m.kind}">
        <div class="head"><span class="name">${esc(m.name)}</span><span class="badge ${m.kind}">${m.kind === "rx" ? "RX" : "OTC"}</span></div>
        <div class="row"><span>DOSAGE</span><b>${esc(m.dose || "--")} · ${num(m.perDose)} PILL${m.perDose === 1 ? "" : "S"}</b></div>
        <div class="row"><span>SCHEDULE</span><b>${medSlots(m).join(" + ") || "NOT SCHEDULED"}</b></div>
        <div class="row"><span>PILLS LEFT</span><b class="${cls}">${num(left)}</b></div>
        <div class="row"><span>RUNS OUT</span><b class="${cls}">${ro ? `~${fmtDay(ro.day)} (${ro.days}D)` : "--"}</b></div>
        <div class="row"><span>LAST PURCHASED</span><b>${lp ? fmtDay(lp) : "--"}</b></div>
        ${m.note ? `<div class="row"><span>${esc(m.note)}</span></div>` : ""}
        <div class="actions"><button class="c-amber" data-refill="${m.id}">+ REFILL</button><button class="c-tan" data-edit="${m.id}">EDIT</button></div>
      </div>`;
    }).join("");

    // status readout
    if (!db.meds.length) {
      $("#s-meds").textContent = "--";
      $("#s-meds-sub").textContent = "NONE SET UP";
    } else {
      $("#s-meds").innerHTML = SLOTS.filter(sl => medsFor(sl).length)
        .map(sl => `${sl}<small>${slotDone(sl, today) ? "✓" : "—"}</small>`).join(" ") || "--";
      const low = db.meds.map(m => [m, runOut(m)]).filter(([, r]) => r && r.days <= 7);
      $("#s-meds-sub").innerHTML = low.length
        ? `<b class="cat-stage2">LOW: ${low.map(([m, r]) => `${esc(m.name.toUpperCase())} (${r.days}D)`).join(", ")}</b>`
        : `${db.meds.length} ON FILE · SUPPLY OK`;
    }
  }

  $("#day-prev").addEventListener("click", () => { medDay = addDays(medDay, -1); renderMeds(); });
  $("#day-next").addEventListener("click", () => { if (medDay < dayKey()) { medDay = addDays(medDay, 1); renderMeds(); } });

  $("#view-meds").addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.slotBox) toggleSlot(t.dataset.slotBox);
    else if (t.dataset.refill) refill(t.dataset.refill);
    else if (t.dataset.edit) openMedForm(db.meds.find(m => m.id === t.dataset.edit));
  });

  function refill(id) {
    const m = db.meds.find(x => x.id === id);
    const last = (m.refills || []).slice(-1)[0];
    const ans = prompt(`How many pills did you buy for ${m.name}?`, last ? last.qty : "");
    if (ans === null) return;
    const qty = parseFloat(ans);
    if (!(qty > 0)) { toast("ENTER A NUMBER OF PILLS"); return; }
    (m.refills = m.refills || []).push({ id: uid(), date: dayKey(), qty });
    save();
    toast(`ADDED ${num(qty)} · ${num(pillsLeft(m))} ON HAND`);
  }

  const medForm = $("#med-form");
  function openMedForm(m) {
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
      medForm.perDose.value = m.perDose;
      $$("input[name=slot]", medForm).forEach(c => (c.checked = (m.slots || []).includes(c.value)));
      medForm.onHand.value = num(pillsLeft(m));
      medForm.purchased.value = lastPurchased(m);
      medForm.note.value = m.note || "";
    } else {
      medForm.purchased.value = dayKey();
    }
    medForm.scrollIntoView({ behavior: "smooth", block: "start" });
  }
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
      perDose: parseFloat(f.get("perDose")) || 1,
      slots: normSlots(f.getAll("slot")),
      note: f.get("note").trim(),
    };
    if (!fields.slots.length) { toast("PICK AM, PM OR BOTH"); return; }
    const onHand = parseFloat(f.get("onHand")) || 0;
    const purchased = f.get("purchased") || "";
    let m = db.meds.find(x => x.id === f.get("id"));
    if (m) {
      Object.assign(m, fields);
      // "Pills on hand" is a correction: shift the starting count so the remaining total matches.
      m.startCount += onHand - pillsLeft(m);
      if (purchased && purchased !== lastPurchased(m)) m.purchased = purchased;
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
        const clean = {
          id: String(r.id), name: r.name.slice(0, 60), kind: r.kind === "otc" ? "otc" : "rx",
          dose: String(r.dose || "").slice(0, 30), perDose: Number.isFinite(r.perDose) && r.perDose > 0 ? r.perDose : 1,
          slots: normSlots(r.slots),
          startCount: r.startCount, purchased: typeof r.purchased === "string" ? r.purchased : "",
          note: String(r.note || "").slice(0, 120), created: r.created,
          refills: Array.isArray(r.refills) ? r.refills.filter(x => x && Number.isFinite(x.qty) && typeof x.date === "string").map(x => ({ id: x.id || uid(), date: x.date, qty: x.qty })) : [],
        };
        const mine = db.meds.find(m => m.id === clean.id);
        if (!mine) { db.meds.push(clean); added++; continue; }
        const have = new Set(mine.refills.map(x => x.id));
        clean.refills.forEach(x => { if (!have.has(x.id)) { mine.refills.push(x); added++; } });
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
        db.doses.push({ id: String(d.id), medId: String(d.medId), date: d.date, slot: d.slot, qty: d.qty, takenAt: d.takenAt });
        ids.add(d.id); sigs.add(sig); added++;
      }
    }
    return added;
  }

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
  setInterval(stamp, 30000);

  $$("input[name=at]").forEach(i => (i.value = localInputValue()));
  render();
})();
