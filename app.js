/* Health Log: blood pressure + weight, stored on this device only. */
(() => {
  "use strict";

  const KEY = "healthlog.v1";
  const EXPORT_KEY = "healthlog.lastExport";
  const KG_PER_LB = 0.45359237;

  // ---------- storage ----------
  const blank = () => ({ version: 1, settings: { unit: "lb" }, bp: [], weight: [] });

  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && Array.isArray(d.bp) && Array.isArray(d.weight)) {
        d.settings = Object.assign({ unit: "lb" }, d.settings);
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
    const total = bp.length + wt.length;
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
      `${bp.length} PRESSURE READINGS · ${wt.length} WEIGHT READINGS<br>` +
      `<span style="color:#8a7a6a">LAST BACKUP: ${lastExp ? fmtWhen(lastExp) : "NEVER"}</span>`;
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

    let added = 0;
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
    if (data.settings && (data.settings.unit === "lb" || data.settings.unit === "kg") && db.bp.length + db.weight.length === added) {
      db.settings.unit = data.settings.unit;
    }
    save();
    toast(added ? `RESTORED ${added} READINGS` : "NOTHING NEW IN FILE");
  });

  $("#unit-toggle").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    db.settings.unit = b.dataset.unit;
    save();
  });

  $("#btn-wipe").addEventListener("click", () => {
    if (!confirm("Erase ALL readings from this device? Save a backup first if you want to keep them.")) return;
    if (!confirm("Are you sure? This cannot be undone.")) return;
    const u = db.settings.unit;
    db = blank();
    db.settings.unit = u;
    save();
    toast("DATA ERASED");
  });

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
