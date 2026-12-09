// RoadWise front-end. All numbers come from web/data/*.json, produced by pipeline/build.py.
"use strict";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];
const DEFAULT_W = { wD: 4, wA: 2, wT: 4 };
const C = { ink: "#1a1d21", ink2: "#5f6670", ink3: "#8a919b", line: "#eef0f3", blue: "#257de0", orange: "#f47230", grey: "#a3a9b1" };
// Disruption scale: one hue (work-zone orange), light -> dark.
const RAMP = ["#fff4e8", "#fdd7b0", "#f9a868", "#ee7a2c", "#c9540f", "#8f3a08"];

// Typical urban traffic level by hour (0-1). A standard assumption, not learned from this dataset.
const TRAFFIC_WEEKDAY = [.10, .06, .05, .05, .08, .20, .50, .85, 1.0, .75, .60, .60,
                         .65, .62, .65, .75, .90, 1.0, .85, .60, .45, .35, .25, .15];
const TRAFFIC_WEEKEND = [.12, .08, .06, .05, .05, .08, .15, .25, .40, .55, .65, .70,
                         .72, .70, .68, .65, .62, .58, .50, .42, .35, .28, .22, .15];

const FEATURE_NAMES = {
  Year: "Year", Hour: "Start hour", DayOfWeek: "Day of week", Month: "Month", IsWeekend: "Weekend",
  IsRushHour: "Rush-hour start", IsNight: "Night start", Start_Lat: "Latitude", Start_Lng: "Longitude",
  StateCode: "State", CityActivity: "City roadwork activity", POI_Count: "Nearby road features",
  Junction: "Near a junction", Traffic_Signal: "Near a traffic signal", "Temperature(F)": "Temperature",
  "Humidity(%)": "Humidity", "Visibility(mi)": "Visibility", "Wind_Speed(mph)": "Wind speed", HasPrecip: "Rain or snow",
};

const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho",
  IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska",
  NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina",
  ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };
const stateName = (s) => STATES[s] || s;
const monthYear = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString("en-US");
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const hh = (h) => `${String(h).padStart(2, "0")}:00`;
const hrs = (m) => (m / 60 >= 48 ? `${(m / 1440).toFixed(1)} days` : `${(m / 60).toFixed(1)} h`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const facts = (el, items) => { el.innerHTML = items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join(""); };

let DATA = null;
const rendered = new Set();
const charts = {};

// ------------------------------------------------------------------ boot
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 1800);
}

async function loadJSON(name) {
  const r = await fetch(`data/${name}`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`data/${name} returned ${r.status}`);
  return r.json();
}

async function boot() {
  $("stateLoading").hidden = false;
  $("stateError").hidden = true;
  try {
    if (typeof Chart === "undefined" || typeof L === "undefined") {
      throw new Error("The chart or map library didn't load. Check your internet connection");
    }
    const [summary, hot, sched] = await Promise.all(
      [loadJSON("summary.json"), loadJSON("hotspots.json"), loadJSON("scheduler.json")]);
    DATA = { summary, hot, sched };
  } catch (e) {
    $("stateLoading").hidden = true;
    $("stateError").hidden = false;
    $("errorText").textContent = `${e.message}. If you opened index.html directly, serve the folder instead: ` +
      "run python -m http.server inside web/ and open http://localhost:8000.";
    return;
  }
  $("stateLoading").hidden = true;
  $("testNotice").hidden = !DATA.summary.is_test_data;
  setupChartDefaults();
  setupAbout();
  route();
}

$("retry").addEventListener("click", boot);
window.addEventListener("hashchange", route);
document.addEventListener("DOMContentLoaded", boot);

// ------------------------------------------------------------------ routing (tabs)
const VIEWS = ["scheduler", "patterns", "hotspots", "forecast", "model"];
const RENDER = { scheduler: renderScheduler, patterns: renderPatterns, hotspots: renderHotspots,
                 forecast: renderForecast, model: renderModel };

function route() {
  if (!DATA) return;
  const name = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "scheduler";
  VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== name; });
  document.querySelectorAll(".tabs a").forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const titles = { scheduler: "Scheduler", patterns: "Patterns", hotspots: "Hotspots", forecast: "Forecast", model: "Model" };
  document.title = `${titles[name]} · RoadWise`;
  if (!rendered.has(name)) { RENDER[name](); rendered.add(name); }
  if (name === "hotspots" && charts.map) setTimeout(() => charts.map.invalidateSize(), 0);
}

// ------------------------------------------------------------------ about dialog
function setupAbout() {
  const s = DATA.summary, o = s.overview;
  facts($("aboutStats"), [
    ["Closures analysed", fmt(o.clean_rows)],
    ["Raw records", fmt(o.raw_rows)],
    ["Period", `${monthYear(o.date_from)} to ${monthYear(o.date_to)}`],
    ["Coverage", `${o.states} states, ${fmt(o.cities)} cities`],
    ["Median closure length", `${o.median_duration_hrs} h`],
    ["Results generated", s.generated],
  ]);
  $("aboutSource").innerHTML = s.is_test_data
    ? "Sample data for testing only."
    : `<a href="https://www.kaggle.com/datasets/sobhanmoosavi/us-road-construction-and-closures" target="_blank" rel="noopener">US Road Construction and Closures (2016–2021)</a>, Kaggle. ` +
      `States included: ${Array.isArray(s.states_filter) ? s.states_filter.join(", ") : "all"}.`;
  const dlg = $("about");
  $("openAbout").onclick = () => dlg.showModal();
  $("closeAbout").onclick = () => dlg.close();
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}

// ------------------------------------------------------------------ scheduler
let SCHED = { last: null, sel: null };

function renderScheduler() {
  const cities = DATA.sched.cities || [];
  if (!cities.length) {
    $("schedEmpty").hidden = false;
    ["rec", "heat"].forEach((id) => ($(id).hidden = true));
    return;
  }
  $("city").innerHTML = cities.map((c, i) => `<option value="${i}">${esc(c.key)}</option>`).join("");
  $("month").innerHTML = MONTHS_LONG.map((m, i) => `<option value="${i}">${m}</option>`).join("");
  $("month").value = String(new Date().getMonth());

  buildHeat();
  PHONE.addEventListener("change", () => { buildHeat(); updateScheduler(); });

  ["city", "month", "wD", "wA", "wT"].forEach((id) => $(id).addEventListener("input", updateScheduler));
  $("toggleWeights").onclick = () => {
    const open = $("weights").hidden;
    $("weights").hidden = !open;
    $("toggleWeights").setAttribute("aria-expanded", String(open));
  };
  $("resetWeights").onclick = () => {
    Object.entries(DEFAULT_W).forEach(([k, v]) => ($(k).value = v));
    updateScheduler();
    toast("Weights reset");
  };
  $("copyRec").onclick = copyRecommendation;

  const heat = $("heat");
  heat.addEventListener("mouseover", (e) => { if (e.target.dataset.s) showCell(+e.target.dataset.s); });
  heat.addEventListener("click", (e) => { if (e.target.dataset.s) selectCell(+e.target.dataset.s); });
  heat.addEventListener("keydown", (e) => {
    // move within the grid as drawn: days are rows on desktop, columns on phones
    const v = PHONE.matches;
    const dDay = { ArrowDown: v ? 0 : 1, ArrowUp: v ? 0 : -1, ArrowRight: v ? 1 : 0, ArrowLeft: v ? -1 : 0 }[e.key];
    const dHour = { ArrowDown: v ? 1 : 0, ArrowUp: v ? -1 : 0, ArrowRight: v ? 0 : 1, ArrowLeft: v ? 0 : -1 }[e.key];
    if (dDay === undefined) return;
    e.preventDefault();
    const cur = SCHED.sel ?? SCHED.last.best[0].i;
    const d = Math.min(6, Math.max(0, Math.floor(cur / 24) + dDay));
    const h = Math.min(23, Math.max(0, (cur % 24) + dHour));
    selectCell(d * 24 + h);
  });
  heat.addEventListener("focus", () => { if (SCHED.sel === null && SCHED.last) selectCell(SCHED.last.best[0].i); });

  updateScheduler();
}

const PHONE = window.matchMedia("(max-width: 720px)");

// Desktop: 7 day rows x 24 hour columns. Phones: 24 hour rows x 7 day columns (no sideways scrolling).
function buildHeat() {
  const heat = $("heat"), v = PHONE.matches;
  heat.classList.toggle("vertical", v);
  const cell = (d, h) => `<div class="c" role="gridcell" data-s="${d * 24 + h}"></div>`;
  let html = "<div></div>";
  if (!v) {
    html += Array.from({ length: 24 }, (_, h) => `<div class="hh" aria-hidden="true">${h % 3 === 0 ? h : ""}</div>`).join("");
    for (let d = 0; d < 7; d++) {
      html += `<div class="dl" aria-hidden="true">${DAYS[d]}</div>`;
      for (let h = 0; h < 24; h++) html += cell(d, h);
    }
  } else {
    html += DAYS.map((d) => `<div class="dl" aria-hidden="true">${d}</div>`).join("");
    for (let h = 0; h < 24; h++) {
      html += `<div class="hh" aria-hidden="true">${hh(h)}</div>`;
      for (let d = 0; d < 7; d++) html += cell(d, h);
    }
  }
  heat.innerHTML = html;
  if (SCHED.sel !== null) document.querySelector(`#heat .c[data-s="${SCHED.sel}"]`).classList.add("sel");
}

function scoreCity(city, month, w) {
  const pred = city.pred_min[month];
  const lo = Math.min(...pred), hi = Math.max(...pred);
  const tot = w.d + w.a + w.t || 1;
  const slots = pred.map((p, i) => {
    const d = Math.floor(i / 24), h = i % 24;
    const traffic = (d >= 5 ? TRAFFIC_WEEKEND : TRAFFIC_WEEKDAY)[h];
    const pn = hi > lo ? (p - lo) / (hi - lo) : 0;
    const act = city.activity[i];
    const score = (w.d * pn + w.a * act / 100 + w.t * traffic) / tot;
    return { i, d, h, pred: p, act, traffic, score };
  });
  const sorted = [...slots].sort((a, b) => a.score - b.score);
  return { city, month, slots, best: sorted.slice(0, 3), worst: sorted.slice(-3).reverse() };
}

function rampColor(t) {
  const x = Math.max(0, Math.min(1, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x)), k = x - i;
  const a = RAMP[i].match(/\w\w/g).map((v) => parseInt(v, 16));
  const b = RAMP[i + 1].match(/\w\w/g).map((v) => parseInt(v, 16));
  return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(",")})`;
}

function updateScheduler() {
  ["wD", "wA", "wT"].forEach((k) => ($(`${k}v`).textContent = $(k).value));
  const city = DATA.sched.cities[+$("city").value];
  const r = scoreCity(city, +$("month").value, { d: +$("wD").value, a: +$("wA").value, t: +$("wT").value });
  SCHED.last = r;
  const s = r.slots.map((x) => x.score), lo = Math.min(...s), hi = Math.max(...s);
  r.norm = (x) => (hi > lo ? (x.score - lo) / (hi - lo) : 0);
  const rank = new Map(r.best.map((x, k) => [x.i, k + 1]));

  document.querySelectorAll("#heat .c").forEach((el) => {
    const x = r.slots[+el.dataset.s];
    const t = r.norm(x);
    el.style.background = rampColor(t);
    el.style.color = t > 0.55 ? "#fff" : C.ink;
    el.classList.toggle("top", rank.has(x.i));
    el.textContent = rank.get(x.i) || "";
    el.setAttribute("aria-label", `${DAYS_LONG[x.d]} ${hh(x.h)}, disruption ${Math.round(t * 100)} of 100`);
  });

  const b = r.best[0];
  $("bestSlot").textContent = `${DAYS[b.d]} ${hh(b.h)}`;
  $("bestMeta").textContent = `Est. closure ${hrs(b.pred)}, traffic ${trafficWord(b.traffic)}`;
  const chip = (x) => `<li><i style="background:${rampColor(r.norm(x))}"></i>${DAYS[x.d]} ${hh(x.h)}</li>`;
  $("alsoGood").innerHTML = r.best.slice(1).map(chip).join("");
  $("avoid").innerHTML = r.worst.map(chip).join("");
  if (SCHED.sel !== null) showCell(SCHED.sel); else $("cellDetail").textContent = "Hover or tap a cell to see why.";
}

function trafficWord(t) { return t < 0.3 ? "low" : t < 0.7 ? "moderate" : "heavy"; }

function showCell(i) {
  const r = SCHED.last, x = r.slots[i];
  $("cellDetail").innerHTML = `<b>${DAYS_LONG[x.d]} ${hh(x.h)}</b>: disruption ${Math.round(r.norm(x) * 100)}/100. ` +
    `Est. closure ${hrs(x.pred)}, existing roadwork ${x.act}% of peak, traffic ${trafficWord(x.traffic)}.`;
}

function selectCell(i) {
  document.querySelectorAll("#heat .c.sel").forEach((el) => el.classList.remove("sel"));
  document.querySelector(`#heat .c[data-s="${i}"]`).classList.add("sel");
  SCHED.sel = i;
  showCell(i);
}

async function copyRecommendation() {
  const r = SCHED.last, f = (x) => `${DAYS[x.d]} ${hh(x.h)}`;
  const text = `Best time to start roadwork in ${r.city.key} (${MONTHS_LONG[r.month]}): ${f(r.best[0])}. ` +
    `Also good: ${r.best.slice(1).map(f).join(", ")}. Avoid: ${r.worst.map(f).join(", ")}.`;
  try { await navigator.clipboard.writeText(text); toast("Copied"); }
  catch { toast("Couldn't copy. Select the text instead."); }
}

// ------------------------------------------------------------------ charts (shared)
function setupChartDefaults() {
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = C.ink2;
  Chart.defaults.animation = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? false : { duration: 250 };
  Chart.defaults.plugins.legend.labels.boxWidth = 10;
  Chart.defaults.plugins.legend.labels.boxHeight = 10;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: "#fff", titleColor: C.ink, bodyColor: C.ink, borderColor: "#e2e5e9", borderWidth: 1,
    padding: 10, cornerRadius: 6, displayColors: true, boxPadding: 4, titleFont: { weight: "600" },
  });
}

const axisY = (title) => ({ beginAtZero: true, border: { display: false }, grid: { color: C.line },
  ticks: { maxTicksLimit: 5, callback: (v) => compact(v) }, title: { display: !!title, text: title } });
const axisX = () => ({ grid: { display: false }, border: { color: "#e2e5e9" }, ticks: { autoSkip: true, maxRotation: 0 } });

// ------------------------------------------------------------------ patterns
function renderPatterns() {
  const e = DATA.summary.eda;
  const peak = (d) => d.labels[d.count.indexOf(Math.max(...d.count))];
  facts($("patternFacts"), [
    ["Busiest start hour", peak(e.by_hour)],
    ["Busiest day", DAYS_LONG[DAYS.indexOf(peak(e.by_weekday))] || peak(e.by_weekday)],
    ["Busiest month", MONTHS_LONG[MONTHS.indexOf(peak(e.by_month))] || peak(e.by_month)],
    ["Median length, weekday rush hour", `${e.median_hrs_rush_weekday} h`],
    ["Median length, weekend", `${e.median_hrs_weekend} h`],
  ]);
  const sets = { cHour: e.by_hour, cDow: e.by_weekday, cMonth: e.by_month, cYear: e.by_year };
  Object.entries(sets).forEach(([id, d]) => {
    charts[id] = new Chart($(id), {
      type: "bar",
      data: { labels: id === "cHour" ? d.labels.map((l) => l.slice(0, 2)) : d.labels,
              datasets: [{ label: "Closures", data: d.count, backgroundColor: C.blue, borderRadius: { topLeft: 4, topRight: 4 },
                           borderSkipped: "bottom", barPercentage: 0.75, categoryPercentage: 0.9 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false },
        tooltip: { callbacks: { title: (it) => (id === "cHour" ? `${it[0].label}:00` : it[0].label),
          label: (it) => (charts[id]._metric === "median_hrs" ? ` ${it.raw} h median` : ` ${fmt(it.raw)} closures`) } } },
        scales: { x: axisX(), y: axisY() } },
    });
    charts[id]._metric = "count";
    charts[id].canvas.setAttribute("role", "img");
    charts[id].canvas.setAttribute("aria-label", `Closures by ${id.slice(1).toLowerCase()}`);
  });

  document.querySelectorAll("#view-patterns .seg button").forEach((btn) => {
    btn.onclick = () => {
      const m = btn.dataset.metric;
      document.querySelectorAll("#view-patterns .seg button").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      Object.entries(sets).forEach(([id, d]) => {
        const ch = charts[id];
        ch._metric = m;
        ch.data.datasets[0].data = d[m] || d.count;
        ch.data.datasets[0].label = m === "count" ? "Closures" : "Median length (h)";
        ch.options.scales.y.ticks.callback = m === "count" ? (v) => compact(v) : (v) => `${v} h`;
        ch.update();
      });
    };
  });
}

// ------------------------------------------------------------------ hotspots
function renderHotspots() {
  const s = DATA.summary, hot = DATA.hot, e = s.eda;
  facts($("hotFacts"), [
    ["Hotspot areas", `${fmt(s.hotspots.n_hotspots)} of ${fmt(s.hotspots.n_cells)}`],
    ["Busiest state", stateName(e.top_states.labels[0])],
    ["Busiest city", e.top_cities.labels[0]],
  ]);

  const map = L.map("map", { scrollWheelZoom: false, zoomControl: true, attributionControl: true }).setView([38, -96], 4);
  charts.map = map;
  // Esri light-gray basemap: free, no API key needed
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors",
    maxZoom: 12,
  }).addTo(map);
  const max = Math.max(...hot.cells.map((c) => c.count));
  const pts = [];
  hot.cells.forEach((c) => {
    pts.push([c.lat, c.lng]);
    const col = c.hot ? C.orange : C.blue;
    L.circleMarker([c.lat, c.lng], { radius: 3 + 16 * Math.sqrt(c.count / max), color: "#fff", weight: 1,
      fillColor: col, fillOpacity: 0.7 })
      .bindTooltip(`<b>${esc(c.city)}</b><br>${fmt(c.count)} closures, median ${c.median_hrs} h${c.hot ? "<br>Hotspot" : ""}`)
      .addTo(map);
  });
  if (pts.length) map.fitBounds(pts, { padding: [24, 24], maxZoom: 7 });

  const list = (d) => {
    const top = Math.max(...d.count);
    $("rankList").innerHTML = d.labels.slice(0, 10).map((l, i) =>
      `<li><span class="name">${esc(l)}</span><span class="val">${fmt(d.count[i])}</span>` +
      `<span class="track"><span class="fill" style="width:${(100 * d.count[i] / top).toFixed(1)}%"></span></span></li>`).join("");
  };
  list(e.top_cities);
  document.querySelectorAll("#view-hotspots .seg button").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll("#view-hotspots .seg button").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      list(btn.dataset.rank === "states" ? { labels: e.top_states.labels.map(stateName), count: e.top_states.count } : e.top_cities);
    };
  });
}

// ------------------------------------------------------------------ forecast
function renderForecast() {
  const fc = DATA.summary.forecast;
  const best = fc.models[fc.best];
  const nextTotal = fc.future ? fc.future.pred.reduce((a, b) => a + (b || 0), 0) : null;
  facts($("fcFacts"), [
    ["Best model", fc.best.split("(")[0].trim()],
    ["Error on held-out year", `${best.mape}%`],
    ...(nextTotal ? [["Projected next 12 months", compact(nextTotal)]] : []),
  ]);

  const labels = [...fc.labels, ...(fc.future ? fc.future.labels : [])];
  const n = fc.labels.length, i0 = fc.labels.indexOf(fc.test_start);
  const pad = (arr, start) => labels.map((_, i) => (i >= start && i - start < arr.length ? arr[i - start] : null));
  const sarima = Object.keys(fc.models).find((k) => k.startsWith("SARIMA"));
  const ds = [{ label: "Actual", data: pad(fc.actual, 0), borderColor: C.blue, backgroundColor: C.blue, borderWidth: 2, pointRadius: 0 }];
  if (sarima) ds.push({ label: "SARIMA", data: pad(fc.models[sarima].test_pred, i0), borderColor: C.orange,
    backgroundColor: C.orange, borderWidth: 2, borderDash: [5, 4], pointRadius: 0 });
  if (fc.models["Seasonal naive"]) ds.push({ label: "Same month last year", data: pad(fc.models["Seasonal naive"].test_pred, i0),
    borderColor: C.grey, backgroundColor: C.grey, borderWidth: 2, borderDash: [2, 3], pointRadius: 0 });
  if (fc.future) {
    ds.push({ label: "Forecast", data: pad(fc.future.pred, n), borderColor: C.orange, backgroundColor: C.orange, borderWidth: 2, pointRadius: 0 });
    if (fc.future.lo) {
      ds.push({ label: "_hi", data: pad(fc.future.hi, n), borderColor: "transparent", backgroundColor: "rgba(244,114,48,.14)", fill: "+1", pointRadius: 0 });
      ds.push({ label: "_lo", data: pad(fc.future.lo, n), borderColor: "transparent", pointRadius: 0 });
    }
  }
  charts.forecast = new Chart($("cForecast"), {
    type: "line", data: { labels, datasets: ds },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "top", align: "start",
        labels: { usePointStyle: true, pointStyle: "line", boxWidth: 22, filter: (i) => !i.text.startsWith("_") } },
        tooltip: { filter: (i) => !i.dataset.label.startsWith("_") && i.raw !== null,
          callbacks: { label: (it) => ` ${it.dataset.label}: ${fmt(Math.round(it.raw))}` } } },
      scales: { x: { ...axisX(), ticks: { maxTicksLimit: 8, maxRotation: 0 } }, y: axisY() } },
  });
  charts.forecast.canvas.setAttribute("role", "img");
  charts.forecast.canvas.setAttribute("aria-label", "Monthly closures, actual and forecast");

  $("fcTable").innerHTML = `<thead><tr><th>Model, tested on ${fc.test_start.slice(0, 4)}</th><th class="num">Average error</th></tr></thead><tbody>` +
    Object.entries(fc.models).sort((a, b) => a[1].mape - b[1].mape).map(([k, v]) =>
      `<tr><td>${k === "Seasonal naive" ? "Same month last year (baseline)" : esc(k)}${k === fc.best ? '<span class="tag">Best</span>' : ""}</td>` +
      `<td class="num">${v.mape}%</td></tr>`).join("") + "</tbody>";
}

// ------------------------------------------------------------------ model
function renderModel() {
  const m = DATA.summary.model, best = m.results[m.best];
  facts($("modelFacts"), [
    ["Best model", m.best],
    ["R²", best.r2_log],
    ["Typical error", `${best.median_ae_hrs} h`],
    ["Trained on", `${compact(m.n_train)} closures`],
  ]);
  const names = { "Median baseline": "Median (baseline)" };
  $("modelTable").innerHTML = `<thead><tr><th>Model</th><th class="num">R²</th><th class="num">Typical error</th></tr></thead><tbody>` +
    Object.entries(m.results).sort((a, b) => b[1].r2_log - a[1].r2_log).map(([k, v]) =>
      `<tr><td>${esc(names[k] || k)}${k === m.best ? '<span class="tag">Best</span>' : ""}</td>` +
      `<td class="num">${v.r2_log}</td><td class="num">${v.median_ae_hrs} h</td></tr>`).join("") + "</tbody>";
  $("modelSplit").textContent = `Split: ${m.split}. ${fmt(m.n_train)} closures for training, ${fmt(m.n_test)} for testing. ` +
    "R² is measured on log hours. Typical error is the median absolute error in hours. " +
    "Closure length also depends on the type of work, which the data doesn't record, so the model is best used to compare time slots.";

  const imp = m.importance;
  const top = Math.max(...imp.values);
  let showAll = false;
  const draw = () => {
    const k = showAll ? imp.labels.length : 8;
    $("impList").innerHTML = imp.labels.slice(0, k).map((l, i) =>
      `<li><span class="name">${esc(FEATURE_NAMES[l] || l)}</span><span class="val">${(imp.values[i] * 100).toFixed(1)}%</span>` +
      `<span class="track"><span class="fill" style="width:${(100 * imp.values[i] / top).toFixed(1)}%"></span></span></li>`).join("");
    $("impMore").textContent = showAll ? "Show top 8" : "Show all features";
  };
  $("impMore").onclick = () => { showAll = !showAll; draw(); };
  draw();
}
