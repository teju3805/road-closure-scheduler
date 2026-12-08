// RoadWise front-end. All numbers come from web/data/*.json, produced by pipeline/build.py.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BLUE = "#1f5fa8", ORANGE = "#d9822b", GREY = "#9aa7b4";

// Typical urban traffic level by hour (0-1). This is a standard assumption,
// not learned from the closures dataset.
const TRAFFIC_WEEKDAY = [.10, .06, .05, .05, .08, .20, .50, .85, 1.0, .75, .60, .60,
                         .65, .62, .65, .75, .90, 1.0, .85, .60, .45, .35, .25, .15];
const TRAFFIC_WEEKEND = [.12, .08, .06, .05, .05, .08, .15, .25, .40, .55, .65, .70,
                         .72, .70, .68, .65, .62, .58, .50, .42, .35, .28, .22, .15];

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString("en-US");
const hh = (h) => `${String(h).padStart(2, "0")}:00`;
const hrs = (m) => (m / 60 >= 48 ? `${(m / 1440).toFixed(1)} days` : `${(m / 60).toFixed(1)} h`);

Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
Chart.defaults.color = "#5c6b7a";
Chart.defaults.plugins.legend.labels.boxWidth = 12;

async function load(name) {
  const r = await fetch(`data/${name}`);
  if (!r.ok) throw new Error(`Could not load data/${name}`);
  return r.json();
}

Promise.all([load("summary.json"), load("hotspots.json"), load("scheduler.json")])
  .then(([summary, hot, sched]) => {
    if (summary.is_test_data) $("test-banner").hidden = false;
    renderKpis(summary);
    initScheduler(sched);
    renderWhen(summary.eda);
    renderWhere(summary, hot);
    renderForecast(summary.forecast);
    renderModel(summary.model);
    $("source").textContent = `${summary.data_source}. States included: ${
      Array.isArray(summary.states_filter) ? summary.states_filter.join(", ") : "all"}.`;
    $("foot").textContent = `Data generated ${summary.generated} · ${fmt(summary.overview.clean_rows)} cleaned closure records.`;
  })
  .catch((e) => {
    document.querySelector("main").innerHTML =
      `<div class="card"><h2>Data not found</h2><p>${e.message}. Run <code>python pipeline/build.py --input ...</code> first,
      and open this page through a web server (e.g. <code>python -m http.server</code> inside the web folder), not by double-clicking.</p></div>`;
  });

// ---------------------------------------------------------------- KPIs
function renderKpis(s) {
  const o = s.overview, fc = s.forecast, m = s.model.results["Random Forest"];
  const items = [
    [fmt(o.clean_rows), "closure records analysed"],
    [o.states, "states"],
    [fmt(o.cities), "cities"],
    [`${o.date_from.slice(0, 4)}–${o.date_to.slice(0, 4)}`, "time span"],
    [`${o.median_duration_hrs} h`, "median closure length"],
    [`${fc.models[fc.best].mape}%`, `forecast error (${fc.best.split("(")[0].trim()})`],
  ];
  $("kpis").innerHTML = items.map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join("");
}

// ---------------------------------------------------------------- scheduler
function initScheduler(sched) {
  const cities = sched.cities;
  $("city").innerHTML = cities.map((c, i) => `<option value="${i}">${c.key} (${fmt(c.n)} closures)</option>`).join("");
  const now = new Date().getMonth();
  $("month").innerHTML = MONTHS.map((m, i) => `<option value="${i}" ${i === now ? "selected" : ""}>${m}</option>`).join("");

  // heatmap skeleton
  const heat = $("heat");
  let html = `<div></div>` + Array.from({ length: 24 }, (_, h) => `<div class="hd">${h}</div>`).join("");
  for (let d = 0; d < 7; d++) {
    html += `<div class="rl">${DAYS[d]}</div>`;
    for (let h = 0; h < 24; h++) html += `<div class="c" data-s="${d * 24 + h}"></div>`;
  }
  heat.innerHTML = html;

  let last = null;
  const update = () => {
    ["wD", "wA", "wT"].forEach((k) => ($(k + "v").textContent = $(k).value));
    last = scoreCity(cities[+$("city").value], +$("month").value,
      { d: +$("wD").value, a: +$("wA").value, t: +$("wT").value });
    paint(last);
  };
  ["city", "month", "wD", "wA", "wT"].forEach((id) => $(id).addEventListener("input", update));
  heat.addEventListener("mouseover", (e) => {
    const s = e.target.dataset.s;
    if (s === undefined || !last) return;
    const x = last.slots[+s];
    $("cell-info").innerHTML = `<b>${DAYS[x.d]} ${hh(x.h)}</b> · score <b>${x.score.toFixed(2)}</b> ·
      predicted closure ${hrs(x.pred)} · existing activity ${x.act}% of peak · typical traffic ${Math.round(x.traffic * 100)}%`;
  });
  update();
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
  return { city, slots, best: sorted.slice(0, 3), worst: sorted.slice(-3).reverse() };
}

function color(t) { // 0 green -> 0.5 yellow -> 1 red
  const a = [26, 152, 80], b = [254, 224, 139], c = [215, 48, 39];
  const [x, y, k] = t < 0.5 ? [a, b, t / 0.5] : [b, c, (t - 0.5) / 0.5];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(",")})`;
}

function paint(r) {
  const s = r.slots.map((x) => x.score), lo = Math.min(...s), hi = Math.max(...s);
  const best = new Set(r.best.map((x) => x.i));
  document.querySelectorAll("#heat .c").forEach((el) => {
    const x = r.slots[+el.dataset.s];
    el.style.background = color(hi > lo ? (x.score - lo) / (hi - lo) : 0);
    el.classList.toggle("best", best.has(x.i));
    el.title = `${DAYS[x.d]} ${hh(x.h)}: score ${x.score.toFixed(2)}`;
  });
  const li = (x) => `<li><div><b>${DAYS[x.d]} ${hh(x.h)}</b>
      <small>predicted closure ${hrs(x.pred)} · activity ${x.act}% · traffic ${Math.round(x.traffic * 100)}%</small></div>
      <span class="score">${x.score.toFixed(2)}</span></li>`;
  $("best").innerHTML = r.best.map(li).join("");
  $("worst").innerHTML = r.worst.map(li).join("");
}

// ---------------------------------------------------------------- charts
function barLine(id, title, d, lineLabel = "Median duration (h)") {
  return new Chart($(id), {
    data: {
      labels: d.labels,
      datasets: [
        { type: "bar", label: "Closures", data: d.count, backgroundColor: BLUE, yAxisID: "y", order: 2 },
        ...(d.median_hrs ? [{ type: "line", label: lineLabel, data: d.median_hrs, borderColor: ORANGE,
          backgroundColor: ORANGE, yAxisID: "y1", tension: .3, pointRadius: 2, order: 1 }] : []),
      ],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { title: { display: true, text: title, align: "start", font: { size: 14, weight: "600" } } },
      scales: {
        y: { beginAtZero: true, title: { display: true, text: "Closures" }, grid: { color: "#eef1f4" } },
        ...(d.median_hrs ? { y1: { position: "right", beginAtZero: true, grid: { display: false },
          title: { display: true, text: "Hours" } } } : {}),
        x: { grid: { display: false } },
      },
    },
  });
}

function renderWhen(e) {
  barLine("cHour", "By start hour", e.by_hour);
  barLine("cDow", "By weekday", e.by_weekday);
  barLine("cMonth", "By month", e.by_month);
  barLine("cYear", "By year", e.by_year);
  const peakH = e.by_hour.labels[e.by_hour.count.indexOf(Math.max(...e.by_hour.count))];
  const peakM = e.by_month.labels[e.by_month.count.indexOf(Math.max(...e.by_month.count))];
  $("when-insight").innerHTML = `Most closures start around <b>${peakH}</b> and in <b>${peakM}</b>.
    Weekday rush-hour closures have a median length of <b>${e.median_hrs_rush_weekday} h</b>, versus
    <b>${e.median_hrs_other_weekday} h</b> at other weekday times and <b>${e.median_hrs_weekend} h</b> on weekends.`;
}

function renderWhere(s, hot) {
  const map = L.map("map", { scrollWheelZoom: false }).setView([38, -96], 4);
  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
    maxZoom: 12,
  }).addTo(map);
  const max = Math.max(...hot.cells.map((c) => c.count));
  const pts = [];
  hot.cells.forEach((c) => {
    pts.push([c.lat, c.lng]);
    L.circleMarker([c.lat, c.lng], {
      radius: 3 + 17 * Math.sqrt(c.count / max),
      color: c.hot ? "#c0392b" : BLUE, fillColor: c.hot ? "#e74c3c" : BLUE,
      fillOpacity: .45, weight: 1,
    }).bindTooltip(`<b>${c.city}</b><br>${fmt(c.count)} closures<br>median ${c.median_hrs} h${c.hot ? "<br><b>Hotspot</b>" : ""}`)
      .addTo(map);
  });
  if (pts.length) map.fitBounds(pts, { padding: [20, 20], maxZoom: 7 });

  const hb = (id, title, d) => new Chart($(id), {
    type: "bar",
    data: { labels: d.labels, datasets: [{ label: "Closures", data: d.count, backgroundColor: BLUE }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false },
      title: { display: true, text: title, align: "start", font: { size: 14, weight: "600" } } },
      scales: { x: { grid: { color: "#eef1f4" } }, y: { grid: { display: false }, ticks: { autoSkip: false } } } },
  });
  hb("cStates", "Top states", { labels: s.eda.top_states.labels.slice(0, 10), count: s.eda.top_states.count.slice(0, 10) });
  hb("cCities", "Top cities", { labels: s.eda.top_cities.labels.slice(0, 10), count: s.eda.top_cities.count.slice(0, 10) });
  $("where-insight").innerHTML = `The map groups closures into ${hot.cell_deg}° grid cells (top ${hot.cells.length} shown).
    <b style="color:#c0392b">Red</b> cells are statistical hotspots (closure density z-score ≥ 1.96):
    <b>${s.hotspots.n_hotspots}</b> of ${fmt(s.hotspots.n_cells)} cells. The busiest state is <b>${s.eda.top_states.labels[0]}</b>
    and the busiest city is <b>${s.eda.top_cities.labels[0]}</b>.`;
}

function renderForecast(fc) {
  const labels = [...fc.labels, ...(fc.future ? fc.future.labels : [])];
  const n = fc.labels.length, i0 = fc.labels.indexOf(fc.test_start);
  const pad = (arr, start) => labels.map((_, i) => (i >= start && i - start < arr.length ? arr[i - start] : null));
  const colors = [GREY, "#8e44ad", "#16a085"];
  const ds = [{ label: "Actual", data: pad(fc.actual, 0), borderColor: "#1b2430", pointRadius: 0, borderWidth: 2 }];
  Object.entries(fc.models).forEach(([name, m], k) => ds.push({
    label: `${name} (test)`, data: pad(m.test_pred, i0), borderColor: colors[k % 3], borderDash: [5, 4], pointRadius: 0,
  }));
  if (fc.future) {
    ds.push({ label: "Next 12 months", data: pad(fc.future.pred, n), borderColor: ORANGE, pointRadius: 0, borderWidth: 2 });
    if (fc.future.lo) {
      ds.push({ label: "95% interval", data: pad(fc.future.hi, n), borderColor: "transparent",
        backgroundColor: "rgba(217,130,43,.15)", fill: "+1", pointRadius: 0 });
      ds.push({ label: "_lo", data: pad(fc.future.lo, n), borderColor: "transparent", pointRadius: 0 });
    }
  }
  new Chart($("cForecast"), {
    type: "line", data: { labels, datasets: ds },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { labels: { filter: (i) => i.text !== "_lo" } } },
      scales: { y: { beginAtZero: true, title: { display: true, text: "Closures per month" }, grid: { color: "#eef1f4" } },
        x: { grid: { display: false }, ticks: { maxTicksLimit: 14 } } } },
  });
  $("fcTable").innerHTML = `<tr><th>Model (tested on the last 12 months)</th><th>MAPE (lower is better)</th></tr>` +
    Object.entries(fc.models).map(([k, v]) => `<tr class="${k === fc.best ? "win" : ""}"><td>${k}</td><td class="num">${v.mape}%</td></tr>`).join("");
  $("fc-insight").innerHTML = `Closures are counted per month. Each model is trained on all months before
    <b>${fc.test_start}</b> and tested on the following 12 months. Best model: <b>${fc.best}</b>
    with ${fc.models[fc.best].mape}% average error.`;
}

function renderModel(m) {
  const best = m.best;
  $("modelTable").innerHTML = `<tr><th>Model</th><th>R² (log hours)</th><th>MAE (hours)</th><th>Median error (hours)</th></tr>` +
    Object.entries(m.results).map(([k, v]) => `<tr class="${k === best ? "win" : ""}"><td>${k}</td>
      <td class="num">${v.r2_log}</td><td class="num">${v.mae_hrs}</td><td class="num">${v.median_ae_hrs}</td></tr>`).join("");
  new Chart($("cImp"), {
    type: "bar",
    data: { labels: m.importance.labels.slice(0, 12), datasets: [{ label: "Importance", data: m.importance.values.slice(0, 12), backgroundColor: BLUE }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false },
      title: { display: true, text: "What drives closure length (Random Forest)", align: "start", font: { size: 14, weight: "600" } } },
      scales: { x: { grid: { color: "#eef1f4" } }, y: { grid: { display: false }, ticks: { autoSkip: false } } } },
  });
  const r = m.results[best];
  $("model-insight").innerHTML = `Predicts how long a closure will last from its start time, location, nearby road features
    and weather. Split: <b>${m.split}</b> (${fmt(m.n_train)} train / ${fmt(m.n_test)} test rows).
    The Random Forest reaches R² = <b>${r.r2_log}</b> with a median error of <b>${r.median_ae_hrs} h</b>.
    Closure length is noisy (it depends on the type of work, which the data doesn't record), so the model is
    best used to <i>compare</i> time slots, which is exactly what the scheduler does.`;
}
