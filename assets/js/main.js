/**
 * Demo Frontend (Static) — Outdoor Media Analytics
 * - Load filters & sites from ./data/sample_base.json
 * - Generate KPI/Traffic/Demography deterministically per site_id + date range
 * - No backend needed (Vercel friendly)
 */
let __reqSeq = 0;

const $ = (id) => document.getElementById(id);

const state = {
  base: null,
  charts: {},
  map: null,
  markers: [],
};

function fmtInt(n){ return new Intl.NumberFormat("id-ID").format(Math.round(n)); }

function clamp(n, a, b){ return Math.max(a, Math.min(b, n)); }

// deterministic pseudo random based on seed
function mulberry32(a){
  return function() {
    let t = a += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
}

function parseDate(s){
  const [y,m,d] = s.split("-").map(Number);
  return new Date(y, m-1, d);
}
function toISODate(d){
  const y=d.getFullYear();
  const m=String(d.getMonth()+1).padStart(2,"0");
  const dd=String(d.getDate()).padStart(2,"0");
  return `${y}-${m}-${dd}`;
}
function daysBetween(a,b){
  const ms = 24*3600*1000;
  return Math.round((b-a)/ms);
}

async function loadBase(){
  const r = await fetch("./data/sample_base.json", {cache:"no-store"});
  if(!r.ok) throw new Error("Gagal load sample_base.json");
  state.base = await r.json();
}

function fillSelect(el, options, getLabel, getValue){
  el.innerHTML = "";
  for(const opt of options){
    const o = document.createElement("option");
    o.value = getValue(opt);
    o.textContent = getLabel(opt);
    el.appendChild(o);
  }
}

function initFilters(){
  const sites = state.base.sites.slice().sort((a,b)=>a.id-b.id);

  fillSelect($("filterLocation"), sites, (s)=>`#${s.id} — ${s.city} — ${s.name}`, (s)=>String(s.id));
  // city & type with "All"
  const cities = ["All Cities", ...state.base.cities];
  fillSelect($("filterCity"), cities, (c)=>c, (c)=>c);

  const types = ["All Types", ...state.base.ooh_types];
  fillSelect($("filterOOHType"), types, (t)=>t, (t)=>t);

  const months = state.base.meta.months;
  fillSelect($("filterMonth"), months, (m)=>m, (m)=>m);

  // default date range: whole selected month
  const m = months[0];
  const [yy,mm]=m.split("-").map(Number);
  const start = new Date(yy, mm-1, 1);
  const end = new Date(yy, mm, 0);
  $("filterStartDate").value = toISODate(start);
  $("filterEndDate").value = toISODate(end);

  $("filterMonth").addEventListener("change", ()=>{
    const [y,mon] = $("filterMonth").value.split("-").map(Number);
    const s = new Date(y, mon-1, 1);
    const e = new Date(y, mon, 0);
    $("filterStartDate").value = toISODate(s);
    $("filterEndDate").value = toISODate(e);
  });

  $("filterApply").addEventListener("click", apply);
  $("btnPdf").addEventListener("click", ()=>window.print());
}

function findSite(siteId){
  return state.base.sites.find(s=>String(s.id)===String(siteId));
}

function generateKpis(siteId, dateFrom, dateTo){
  const site = findSite(siteId);
  const seed = site.id*100000 + parseInt(dateFrom.replaceAll("-",""),10) + parseInt(dateTo.replaceAll("-",""),10);
  const rnd = mulberry32(seed);

  const base = site.base_scores;
  const poi = clamp(base.poi_score + Math.round((rnd()-0.5)*6), 60, 95);
  const tech = clamp(base.technical_score + Math.round((rnd()-0.5)*6), 60, 95);
  const traff = clamp(base.traffic_score + Math.round((rnd()-0.5)*6), 60, 95);
  const demo = clamp(base.demographic_score + Math.round((rnd()-0.5)*6), 60, 95);

  const total = Math.round((poi+tech+traff+demo)/4);

  // impression scaled by range
  const d0 = parseDate(dateFrom), d1=parseDate(dateTo);
  const days = Math.max(1, daysBetween(d0,d1)+1);
  const monthFactor = days/30;
  const monthlyImpr = Math.round(site.monthly_impression_base * (0.85 + rnd()*0.3));
  const scaled = Math.round(monthlyImpr * monthFactor);

  return { poi_score: poi, technical_score: tech, traffic_score: traff, demographic_score: demo, monthly_impression: scaled, total_score: total };
}

function generateTraffic(siteId, dateFrom, dateTo){
  const site = findSite(siteId);
  const d0=parseDate(dateFrom), d1=parseDate(dateTo);
  const n = Math.max(1, daysBetween(d0,d1)+1);

  const seed = site.id*99991 + n*17;
  const rnd = mulberry32(seed);

  const series=[];
  let bestDay = null, bestVal = -1;
  let sum=0;
  for(let i=0;i<n;i++){
    const day = new Date(d0.getTime()+i*24*3600*1000);
    // weekly pattern + noise
    const dow = day.getDay(); // 0..6
    const weekdayBoost = (dow>=1 && dow<=5) ? 1.05 : 0.92;
    const noise = 0.85 + rnd()*0.35;
    const val = Math.round(site.traffic_mean_daily * weekdayBoost * noise);
    sum += val;
    const x = toISODate(day);
    series.push({x, value: val});
    if(val>bestVal){ bestVal=val; bestDay=x; }
  }
  const avg = Math.round(sum/n);

  return { summary: { avg_daily_traffic: avg, best_day: bestDay, peak_hour: null }, series };
}

function generateDemography(siteId){
  const site = findSite(siteId);
  const seed = site.id*424242;
  const rnd = mulberry32(seed);

  const male = clamp(Math.round(45 + rnd()*20), 35, 70);
  const female = 100 - male;

  const motor = clamp(Math.round(45 + rnd()*30), 30, 80);
  const car = clamp(Math.round(10 + rnd()*25), 5, 50);
  const publicT = clamp(100 - motor - car, 5, 40);

  function pickCats(items){
    // deterministic shuffle + take 6
    const arr = items.slice();
    for(let i=arr.length-1;i>0;i--){
      const j=Math.floor(rnd()*(i+1));
      [arr[i],arr[j]]=[arr[j],arr[i]];
    }
    return arr.slice(0,6).map(label=>({label, value: clamp(Math.round(8 + rnd()*30), 5, 45)}));
  }

  const place = pickCats(["Office","School","Hospital","Mall","Market","Terminal","Station","Cafe","Gym","Park"]);
  const interest = pickCats(["Worker","Student","Family","Traveler","Foodie","Sports","Gaming","Automotive","Fashion","Tech"]);

  return {
    charts: {
      audience_gender: { type:"donut", series:[{label:"Male", value: male},{label:"Female", value:female}] },
      audience_mobile: { type:"donut", series:[{label:"Motorcycle", value: motor},{label:"Car", value:car},{label:"Public Transport", value: publicT}] },
      place_category: { type:"bar_horizontal", series: place },
      interest_segmentation: { type:"donut", series: interest.slice(0,4) }
    }
  };
}

function ensureCharts(){
  if(state.charts.traffic) return;

  state.charts.traffic = new Chart($("trafficChart"), {
    type: "line",
    data: { labels: [], datasets: [{ label: "Traffic", data: [] }] },
    options: { responsive:true, maintainAspectRatio:false, plugins:{ legend:{ display:false } } }
  });

  state.charts.gender = new Chart($("genderChart"), {
    type: "doughnut",
    data: { labels: [], datasets: [{ data: [] }] },
    options: { responsive:true, maintainAspectRatio:false }
  });

  state.charts.mobile = new Chart($("mobileChart"), {
    type: "doughnut",
    data: { labels: [], datasets: [{ data: [] }] },
    options: { responsive:true, maintainAspectRatio:false }
  });

  state.charts.place = new Chart($("placeChart"), {
    type: "bar",
    data: { labels: [], datasets: [{ label:"%", data: [] }] },
    options: { indexAxis:"y", responsive:true, maintainAspectRatio:false, plugins:{ legend:{ display:false } } }
  });

  state.charts.interest = new Chart($("interestChart"), {
    type: "doughnut",
    data: { labels: [], datasets: [{ data: [] }] },
    options: { responsive:true, maintainAspectRatio:false }
  });
}

function renderAll(siteId, dateFrom, dateTo){
  const k = generateKpis(siteId, dateFrom, dateTo);
  $("kpiPoi").textContent = k.poi_score;
  $("kpiTech").textContent = k.technical_score;
  $("kpiTraffic").textContent = k.traffic_score;
  $("kpiDemo").textContent = k.demographic_score;
  $("kpiImpr").textContent = fmtInt(k.monthly_impression);
  $("kpiTotal").textContent = k.total_score;

  const tr = generateTraffic(siteId, dateFrom, dateTo);
  $("trafficSummary").textContent = `Avg/day: ${fmtInt(tr.summary.avg_daily_traffic)} • Best day: ${tr.summary.best_day}`;

  // traffic chart
  const labels = tr.series.map(p=>p.x);
  const values = tr.series.map(p=>p.value);
  state.charts.traffic.data.labels = labels;
  state.charts.traffic.data.datasets[0].data = values;
  state.charts.traffic.update();

  const dem = generateDemography(siteId);
  const g = dem.charts.audience_gender.series;
  state.charts.gender.data.labels = g.map(x=>x.label);
  state.charts.gender.data.datasets[0].data = g.map(x=>x.value);
  state.charts.gender.update();

  const m = dem.charts.audience_mobile.series;
  state.charts.mobile.data.labels = m.map(x=>x.label);
  state.charts.mobile.data.datasets[0].data = m.map(x=>x.value);
  state.charts.mobile.update();

  const p = dem.charts.place_category.series;
  state.charts.place.data.labels = p.map(x=>x.label);
  state.charts.place.data.datasets[0].data = p.map(x=>x.value);
  state.charts.place.update();

  const it = dem.charts.interest_segmentation.series;
  state.charts.interest.data.labels = it.map(x=>x.label);
  state.charts.interest.data.datasets[0].data = it.map(x=>x.value);
  state.charts.interest.update();

  renderMap(siteId);
}

function initMap(){
  const first = state.base.sites.find(s=>s.lat && s.lng) || state.base.sites[0];
  state.map = L.map("map", { zoomControl:true }).setView([first.lat||-6.2, first.lng||106.8], 11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap'
  }).addTo(state.map);
}

function clearMarkers(){
  for(const m of state.markers) m.remove();
  state.markers = [];
}

function renderMap(siteId){
  if(!state.map) return;
  clearMarkers();
  const site = findSite(siteId);
  const here = [site.lat, site.lng];
  if(site.lat && site.lng){
    state.map.setView(here, 12);
    const main = L.marker(here).addTo(state.map).bindPopup(`<b>${site.city}</b><br/>${site.name}`);
    state.markers.push(main);

    // show 5 nearest (demo)
    const others = state.base.sites
      .filter(s=>s.id!==site.id && s.lat && s.lng)
      .map(s=>({s, d: (s.lat-site.lat)**2 + (s.lng-site.lng)**2}))
      .sort((a,b)=>a.d-b.d)
      .slice(0,5);

    for(const o of others){
      const mk = L.circleMarker([o.s.lat,o.s.lng], {radius:6}).addTo(state.map)
        .bindPopup(`<b>${o.s.city}</b><br/>${o.s.name}`);
      state.markers.push(mk);
    }
  }
}

async function apply(){
  const mySeq = ++__reqSeq;

  const siteId = $("filterLocation").value;
  const dateFrom = $("filterStartDate").value;
  const dateTo = $("filterEndDate").value;

  const site = findSite(siteId);
  $("status").textContent = `Lokasi: #${site.id} — ${site.city} • Range: ${dateFrom} s/d ${dateTo}`;

  // simulate async
  await new Promise(r=>setTimeout(r, 50));

  if(mySeq !== __reqSeq) return;

  renderAll(siteId, dateFrom, dateTo);
}

(async function boot(){
  try{
    $("status").textContent = "Loading sample data…";
    await loadBase();
    initFilters();
    ensureCharts();
    initMap();
    $("status").textContent = "Siap. Klik Terapkan untuk refresh.";
    await apply();
  }catch(err){
    console.error(err);
    $("status").textContent = "Gagal init demo: " + (err?.message || err);
  }
})();