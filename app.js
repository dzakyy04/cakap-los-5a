const STORAGE_KEY_GAS = "cakap_los_gas_url";
const STORAGE_KEY_CACHE = "cakap_los_cached_data";
const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbwhAfWv9pAHAVZF9WdXZcEKbU9KzFDfkflKgokciXjlktmnQaytiOOjgLeCN5sZEueA/exec";

const state = {
  data: null,
  gasUrl: localStorage.getItem(STORAGE_KEY_GAS) || DEFAULT_GAS_URL,
  activeTab: "display",
  kpiFilter: "ALL",
  search: "",
  statusFilter: "ALL",
  dpjpFilter: "ALL",
  ttvShift: "pagi",
  refDate: null,
  syncing: false,
  pages: {
    display: { page: 1, size: 10 },
    dpjp: { page: 1, size: 10 },
    ttv: { page: 1, size: 10 },
  },
};

// ===== Utilities =====
function getWibNow() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta" }));
}

function formatWibClock() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
  return `${fmt} WIB`;
}

function getGreetingWib() {
  const h = getWibNow().getHours();
  if (h >= 4 && h < 11) return "Selamat pagi";
  if (h >= 11 && h < 15) return "Selamat siang";
  if (h >= 15 && h < 18) return "Selamat sore";
  return "Selamat malam";
}

function parseDateFlexible(str) {
  if (!str) return null;
  const clean = str.trim();
  // dd-mm-yyyy or dd/mm/yyyy
  let m = clean.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  // yyyy-mm-dd or yyyy/mm/dd
  m = clean.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return null;
}

function toInputDate(str) {
  const d = parseDateFlexible(str);
  if (!d) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function toDisplayDate(inputDate) {
  const d = parseDateFlexible(inputDate);
  if (!d) return inputDate || "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function getRefDateObj() {
  if (state.refDate) {
    const parsed = parseDateFlexible(state.refDate);
    if (parsed) return parsed;
  }
  const now = getWibNow();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function calcHariRawat(tglStr) {
  const start = parseDateFlexible(tglStr);
  if (!start) return 0;
  const today = getRefDateObj();
  const diff = Math.floor((today - start) / 86400000) + 1;
  return Math.max(1, diff);
}

function computeStatusLos(hari, target) {
  if (!hari || !target) return { code: "KOSONG", label: "Bed Kosong", cls: "status-empty" };
  if (hari > target) {
    return { code: "MERAH", label: `MERAH (Overstay +${hari - target} hr)`, cls: "status-red" };
  }
  if (hari >= target - 1) {
    return { code: "KUNING", label: "KUNING (Batas SL)", cls: "status-amber" };
  }
  return { code: "HIJAU", label: `HIJAU (Aman, sisa ${target - hari} hr)`, cls: "status-green" };
}

const ASA_TARGET_MAP = {
  "ASA I": { min: 2, max: 3 },
  "ASA II": { min: 3, max: 4 },
  "ASA III": { min: 5, max: 7 },
  "ASA IV": { min: 7, max: 10 },
};

function computeStatusLosAsa(statusBedah, tglOperasi, statusAsa, hariRawat) {
  const sb = (statusBedah || "Non-Operasi").trim();
  const asa = (statusAsa || "Non-ASA").trim();
  const target = ASA_TARGET_MAP[asa] || null;
  const targetLabel = target ? `${target.min}-${target.max} hr` : "-";

  if (sb === "Pre-Op") {
    let label = "⏳ Pre-Op (Persiapan Bedah)";
    const opDate = parseDateFlexible(tglOperasi);
    if (opDate) {
      const today = getRefDateObj();
      const diff = Math.round((opDate - today) / 86400000);
      const disp = toDisplayDate(tglOperasi);
      if (diff > 0) label = `⏳ Pre-Op (H-${diff} | Rencana: ${disp})`;
      else if (diff === 0) label = `⏳ Pre-Op (Hari-H | ${disp})`;
      else label = `⏳ Pre-Op (Lewat Jadwal ${Math.abs(diff)} hr)`;
    }
    return { code: "PREOP", label, cls: "status-amber", isOverstay: false, targetLabel, postOpDays: 0 };
  }

  if (sb === "Post-Op") {
    const h = parseDateFlexible(tglOperasi) ? calcHariRawat(tglOperasi) : (Number(hariRawat) || 1);
    if (!target) {
      return {
        code: "POSTOP",
        label: `Post-Op (Hari ke-${h} | Pilih ASA)`,
        cls: "status-empty",
        isOverstay: false,
        targetLabel,
        postOpDays: h,
      };
    }
    if (h > target.max) {
      return {
        code: "MERAH",
        label: `MERAH (Overstay ASA +${h - target.max} hr | Hari ke-${h})`,
        cls: "status-red",
        isOverstay: true,
        targetLabel,
        postOpDays: h,
      };
    }
    if (h > target.min) {
      return {
        code: "KUNING",
        label: `KUNING (Batas ASA ${target.min}-${target.max} hr | Hari ke-${h})`,
        cls: "status-amber",
        isOverstay: false,
        targetLabel,
        postOpDays: h,
      };
    }
    return {
      code: "HIJAU",
      label: `HIJAU (Aman ASA, sisa ${target.max - h} hr | Hari ke-${h})`,
      cls: "status-green",
      isOverstay: false,
      targetLabel,
      postOpDays: h,
    };
  }

  return { code: "NON", label: "-", cls: "status-empty", isOverstay: false, targetLabel, postOpDays: 0 };
}

function isBedActive(p) {
  return Boolean(p.nama && !p.nama.includes("[Bed Kosong]"));
}

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("is-show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("is-show"), 3200);
}

// ===== Data Loading & Sync =====
async function loadInitialData() {
  const cached = localStorage.getItem(STORAGE_KEY_CACHE);
  if (cached) {
    try {
      state.data = JSON.parse(cached);
    } catch (_) {}
  }
  if (!state.data) {
    const res = await fetch("data/initial-data.json");
    state.data = await res.json();
  }
  normalizePatients();
  renderAll();

  if (state.gasUrl) {
    await syncFromSheet(true);
  }
}

function normalizePatients() {
  if (!state.data || !state.data.patients) return;
  state.data.patients = state.data.patients.map((p) => {
    if (!isBedActive(p)) {
      return {
        ...p,
        hariRawat: 0,
        statusBedah: p.statusBedah || "Non-Operasi",
        tglOperasi: p.tglOperasi || "",
        statusAsa: p.statusAsa || "Non-ASA",
        statusInfo: computeStatusLos(0, 0),
        statusLosAsaInfo: computeStatusLosAsa("Non-Operasi", "", "Non-ASA", 0),
      };
    }
    const hari = p.tglMasuk ? calcHariRawat(p.tglMasuk) : p.hariRawat;
    const target = Number(p.targetSl) || 5;
    const statusBedah = p.statusBedah || "Non-Operasi";
    const tglOperasi = p.tglOperasi || "";
    const statusAsa = p.statusAsa || "Non-ASA";
    return {
      ...p,
      hariRawat: hari,
      targetSl: target,
      statusBedah,
      tglOperasi,
      statusAsa,
      statusInfo: computeStatusLos(hari, target),
      statusLosAsaInfo: computeStatusLosAsa(statusBedah, tglOperasi, statusAsa, hari),
    };
  });
}

function updateSyncBadge(isLive, label) {
  const dot = document.getElementById("syncDot");
  const txt = document.getElementById("syncLabel");
  dot.classList.toggle("is-live", isLive);
  txt.textContent = label;
}

async function syncFromSheet(quiet = false) {
  if (!state.gasUrl) {
    updateSyncBadge(false, "Mode Preview Lokal");
    if (!quiet) showToast("Masukkan URL Google Apps Script di tab Master & Sync.");
    return;
  }
  if (state._syncPromise) return state._syncPromise;
  state._syncPromise = (async () => {
    try {
      state.syncing = true;
      updateSyncBadge(true, "Menyinkronkan...");
      const sep = state.gasUrl.includes("?") ? "&" : "?";
      const res = await fetch(`${state.gasUrl}${sep}_ts=${Date.now()}`);
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Gagal membaca spreadsheet");
      state.data = {
        ...state.data,
        templates: json.templates || state.data.templates,
        patients: json.patients || state.data.patients,
        master: json.master || state.data.master,
        ttv: json.ttv || state.data.ttv,
        praKoding: json.praKoding || state.data.praKoding || [],
      };
      normalizePatients();
      localStorage.setItem(STORAGE_KEY_CACHE, JSON.stringify(state.data));
      renderAll();
      const jam = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" }).format(new Date());
      updateSyncBadge(true, `Tersinkron · ${jam} WIB`);
      if (!quiet) showToast("Data berhasil disinkronkan dari Google Sheets.");
    } catch (err) {
      updateSyncBadge(false, "Gagal Sinkron");
      if (!quiet) showToast(`Gagal sinkron: ${err.message}`);
    } finally {
      state.syncing = false;
      state._syncPromise = null;
    }
  })();
  return state._syncPromise;
}

async function postToSheet(payload) {
  if (!state.gasUrl) {
    localStorage.setItem(STORAGE_KEY_CACHE, JSON.stringify(state.data));
    showToast("Tersimpan di browser (Mode Preview). Hubungkan Apps Script untuk sync ke Sheets.");
    return true;
  }
  try {
    updateSyncBadge(true, "Menyimpan ke Sheets...");
    const res = await fetch(state.gasUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || "Gagal menyimpan");
    localStorage.setItem(STORAGE_KEY_CACHE, JSON.stringify(state.data));
    updateSyncBadge(true, "Tersimpan ke Sheets");
    showToast(json.message || "Tersimpan ke Google Sheets.");
    return true;
  } catch (err) {
    const isOffline = !navigator.onLine || /failed to fetch|networkerror/i.test(err.message || "");
    updateSyncBadge(false, isOffline ? "Offline · Sync Error" : "Sync Error");
    showToast(isOffline
      ? "Koneksi internet terputus — perubahan hanya tersimpan di browser, periksa Wi-Fi lalu sinkronkan."
      : `Gagal kirim ke Sheets: ${err.message}`);
    return false;
  }
}

// ===== Rendering =====
function renderAll() {
  renderKpis();
  populateFilterDropdowns();
  renderDisplayTable();
  renderDpjpRekap();
  renderBedGrid();
  renderTtvTable();
  renderHandover();
  renderBedahRekap();
  renderMaster();
}

function renderKpis() {
  const active = state.data.patients.filter(isBedActive);
  const hijau = active.filter((p) => p.statusInfo.code === "HIJAU").length;
  const kuning = active.filter((p) => p.statusInfo.code === "KUNING").length;
  const merah = active.filter((p) => p.statusInfo.code === "MERAH").length;

  document.getElementById("kpiTotal").textContent = active.length;
  document.getElementById("kpiHijau").textContent = hijau;
  document.getElementById("kpiKuning").textContent = kuning;
  document.getElementById("kpiMerah").textContent = merah;
  document.getElementById("kpiBedCapacity").textContent = `dari ${state.data.patients.length} bed terdaftar`;
}

function populateFilterDropdowns() {
  const dpjpSel = document.getElementById("filterDpjp");
  const current = dpjpSel.value;
  const set = new Set();
  state.data.patients.forEach((p) => {
    if (p.dpjp1) set.add(p.dpjp1.trim());
  });
  dpjpSel.innerHTML = `<option value="ALL">Semua DPJP (${set.size})</option>` +
    Array.from(set).sort().map((d) => `<option value="${escHtml(d)}">${escHtml(d)}</option>`).join("");
  if (Array.from(set).includes(current)) dpjpSel.value = current;

  // Select options for Diagnosis, DPJP, and Perawat PJ
  const diagSel = document.getElementById("fDiagnosisSelect");
  if (diagSel) {
    diagSel.innerHTML = `<option value="">-- Pilih dari Master Diagnosis (Opsional) --</option>` +
      (state.data.master.diagnoses || [])
        .map((d) => `<option value="${escHtml(d.name)}">${escHtml(d.name)} (SL ${d.sl} hr)</option>`)
        .join("");
  }

  const nurseOpts = (state.data.master.nurses || [])
    .map((n) => `<option value="${escHtml(n.name)}">${escHtml(n.name)}</option>`)
    .join("");
  const nurseEl = document.getElementById("fPerawatPj");
  if (nurseEl) nurseEl.innerHTML = `<option value="">-- Pilih Perawat PJ --</option>${nurseOpts}`;
}

function renderPagination(containerId, totalItems, pageObj, onRefresh) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!totalItems) {
    el.innerHTML = "";
    return;
  }
  const size = pageObj.size === "ALL" ? totalItems : Number(pageObj.size) || 10;
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  if (pageObj.page > totalPages) pageObj.page = totalPages;
  if (pageObj.page < 1) pageObj.page = 1;

  const start = (pageObj.page - 1) * size + 1;
  const end = Math.min(totalItems, pageObj.page * size);

  const pageBtns = [];
  for (let i = 1; i <= totalPages; i++) {
    pageBtns.push(`<button type="button" class="page-btn ${i === pageObj.page ? "is-active" : ""}" data-p="${i}">${i}</button>`);
  }

  el.innerHTML = `
    <div>Menampilkan <strong>${start}–${end}</strong> dari <strong>${totalItems}</strong> data</div>
    <div class="pagination-controls">
      <label>Per hal:
        <select data-psize="1">
          <option value="10" ${pageObj.size === 10 ? "selected" : ""}>10</option>
          <option value="20" ${pageObj.size === 20 ? "selected" : ""}>20</option>
          <option value="ALL" ${pageObj.size === "ALL" ? "selected" : ""}>Semua</option>
        </select>
      </label>
      <button type="button" class="page-btn" data-p="${pageObj.page - 1}" ${pageObj.page <= 1 ? "disabled" : ""}>&lsaquo;</button>
      ${pageBtns.join("")}
      <button type="button" class="page-btn" data-p="${pageObj.page + 1}" ${pageObj.page >= totalPages ? "disabled" : ""}>&rsaquo;</button>
    </div>
  `;

  el.querySelectorAll("[data-p]").forEach((btn) => {
    btn.addEventListener("click", () => {
      pageObj.page = Number(btn.dataset.p);
      onRefresh();
    });
  });
  el.querySelector("[data-psize]")?.addEventListener("change", (e) => {
    pageObj.size = e.target.value === "ALL" ? "ALL" : Number(e.target.value);
    pageObj.page = 1;
    onRefresh();
  });
}

function renderDisplayTable() {
  const tbody = document.getElementById("patientTableBody");
  const q = state.search.toLowerCase().trim();
  const statusF = state.kpiFilter !== "ALL" ? state.kpiFilter : state.statusFilter;

  const filtered = state.data.patients.filter((p) => {
    const active = isBedActive(p);
    if (statusF === "KOSONG" && active) return false;
    if (statusF !== "ALL" && statusF !== "KOSONG") {
      if (!active || p.statusInfo.code !== statusF) return false;
    }
    if (state.dpjpFilter !== "ALL" && p.dpjp1.trim() !== state.dpjpFilter) return false;
    if (q) {
      const hay = `${p.bed} ${p.nama} ${p.noRm} ${p.noReg} ${p.diagnosis} ${p.dpjp1} ${p.perawatPj}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:28px;color:var(--p-muted)">Tidak ada data pasien yang cocok dengan filter.</td></tr>`;
    renderPagination("displayPagination", 0, state.pages.display, renderDisplayTable);
    return;
  }

  const pObj = state.pages.display;
  const size = pObj.size === "ALL" ? filtered.length : Number(pObj.size) || 10;
  const totalPages = Math.max(1, Math.ceil(filtered.length / size));
  if (pObj.page > totalPages) pObj.page = totalPages;
  const pageItems = filtered.slice((pObj.page - 1) * size, pObj.page * size);

  tbody.innerHTML = pageItems.map((p) => {
    const active = isBedActive(p);
    if (!active) {
      return `
        <tr>
          <td><span class="bed-chip">${escHtml(p.bed)}</span></td>
          <td colspan="7"><span class="status-pill status-empty">Bed Kosong · Siap Pakai</span></td>
          <td></td>
          <td><button type="button" class="btn btn-secondary btn-sm" onclick="openPatientModal(${p.slotIndex})">Isi Pasien</button></td>
        </tr>
      `;
    }

    return `
      <tr>
        <td><span class="bed-chip">${escHtml(p.bed)}</span></td>
        <td>
          <div class="patient-name">${escHtml(p.nama)}</div>
          <div class="patient-ids">RM: ${escHtml(p.noRm || "-")} · Reg: ${escHtml(p.noReg || "-")}</div>
        </td>
        <td>
          <div class="diag-text">${escHtml(p.diagnosis || "-")}</div>
          ${p.kategoriSl ? `<span class="sl-tag">${escHtml(p.kategoriSl)}</span>` : ""}
          ${(p.statusBedah && p.statusBedah !== "Non-Operasi") || (p.statusAsa && p.statusAsa !== "Non-ASA")
            ? `<div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
                ${p.statusBedah && p.statusBedah !== "Non-Operasi" ? `<span class="sl-tag" style="background:#fff7ed;color:#c2410c;border-color:#fed7aa">${escHtml(p.statusBedah)}</span>` : ""}
                ${p.statusAsa && p.statusAsa !== "Non-ASA" ? `<span class="sl-tag" style="background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe">${escHtml(p.statusAsa)}</span>` : ""}
              </div>`
            : ""}
        </td>
        <td>
          <div class="dpjp-list">
            <div>${escHtml(p.dpjp1 || "-")}</div>
            ${p.dpjp2 ? `<div class="dpjp-sub">+ ${escHtml(p.dpjp2)}</div>` : ""}
            ${p.dpjp3 ? `<div class="dpjp-sub">+ ${escHtml(p.dpjp3)}</div>` : ""}
          </div>
        </td>
        <td>${escHtml(p.perawatPj || "-")}</td>
        <td class="num">${escHtml(p.tglMasuk || "-")}</td>
        <td class="num"><span class="days-badge">${p.hariRawat} / ${p.targetSl} hr</span></td>
        <td><span class="status-pill ${p.statusInfo.cls}">${escHtml(p.statusInfo.label)}</span></td>
        <td>
          <select class="inline-select" aria-label="Status ingatkan ${escHtml(p.nama)}" onchange="quickUpdateReminder(${p.slotIndex}, this.value)">
            ${["Belum Perlu", "Belum Diingatkan", "Sudah Diingatkan (Pagi)", "Sudah Diingatkan (WA)"]
              .map((opt) => `<option value="${opt}" ${p.statusIngatkan === opt ? "selected" : ""}>${opt}</option>`)
              .join("")}
          </select>
          ${p.rencana ? `<div class="rencana-note">${escHtml(p.rencana)}</div>` : ""}
        </td>
        <td>
          <div class="actions-col">
            <button type="button" class="btn btn-wa btn-sm" onclick="openWaModal(${p.slotIndex})">Kirim WA</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="openPatientModal(${p.slotIndex})">Edit</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
  renderPagination("displayPagination", filtered.length, state.pages.display, renderDisplayTable);
}

function renderDpjpRekap() {
  const activePatients = state.data.patients.filter(isBedActive);
  const rows = [];
  const docSet = new Set();
  const map = new Map();
  let utamaCount = 0;
  let bersamaCount = 0;

  activePatients.forEach((p) => {
    const docs = [
      { name: (p.dpjp1 || "").trim(), role: "DPJP Utama", isUtama: true },
      { name: (p.dpjp2 || "").trim(), role: "DPJP Rawat Bersama 1", isUtama: false },
      { name: (p.dpjp3 || "").trim(), role: "DPJP Rawat Bersama 2", isUtama: false },
    ].filter((d) => d.name);

    docs.forEach((d) => {
      docSet.add(d.name);
      if (d.isUtama) utamaCount++;
      else bersamaCount++;

      rows.push({
        doctor: d.name,
        role: d.role,
        isUtama: d.isUtama,
        bed: p.bed,
        nama: p.nama,
        rmReg: `${p.noRm || "-"}${p.noReg ? ` | ${p.noReg}` : ""}`,
        diagnosis: p.diagnosis || "-",
        hariRawat: p.hariRawat,
        status: p.statusInfo,
      });

      if (!map.has(d.name)) map.set(d.name, { name: d.name, items: [] });
      map.get(d.name).items.push({
        slotIndex: p.slotIndex,
        bed: p.bed,
        nama: p.nama,
        diagnosis: p.diagnosis || "-",
        kategoriSl: p.kategoriSl || `SL ${p.targetSl} Hr`,
        targetSl: p.targetSl,
        hariRawat: p.hariRawat,
        status: p.statusInfo,
        role: d.isUtama ? "Utama" : "Bersama",
        isUtama: d.isUtama,
      });
    });
  });

  // 4 KPIs matching Tab 3 Spreadsheet
  document.getElementById("dpjpKpiDocs").textContent = `${docSet.size} Dokter`;
  document.getElementById("dpjpKpiPatients").textContent = `${activePatients.length} Pasien`;
  document.getElementById("dpjpKpiUtama").textContent = `${utamaCount} Kasus`;
  document.getElementById("dpjpKpiBersama").textContent = `${bersamaCount} Kasus`;

  // Populate DPJP filter dropdown
  const sel = document.getElementById("rekapDpjpFilter");
  const prev = sel.value;
  sel.innerHTML = `<option value="ALL">Semua DPJP (${docSet.size} Dokter)</option>` +
    Array.from(docSet).sort().map((d) => `<option value="${escHtml(d)}">${escHtml(d)}</option>`).join("");
  if (Array.from(docSet).includes(prev)) sel.value = prev;

  const filterDoc = sel.value;
  const filterRole = document.getElementById("rekapRoleFilter").value;

  const filteredRows = rows.filter((r) => {
    if (filterDoc !== "ALL" && r.doctor !== filterDoc) return false;
    if (filterRole === "UTAMA" && !r.isUtama) return false;
    if (filterRole === "BERSAMA" && r.isUtama) return false;
    return true;
  });

  const searchQ = (document.getElementById("rekapDpjpSearch")?.value || "").toLowerCase().trim();

  const filteredCards = Array.from(map.values())
    .filter((doc) => filterDoc === "ALL" || doc.name === filterDoc)
    .map((doc) => ({
      ...doc,
      items: doc.items.filter((i) => {
        if (filterRole === "UTAMA" && !i.isUtama) return false;
        if (filterRole === "BERSAMA" && i.isUtama) return false;
        if (searchQ) {
          const hay = `${doc.name} ${i.bed} ${i.nama} ${i.diagnosis} ${i.kategoriSl}`.toLowerCase();
          if (!hay.includes(searchQ)) return false;
        }
        return true;
      }),
    }))
    .filter((doc) => doc.items.length > 0)
    .sort((a, b) => b.items.length - a.items.length);

  const totalShown = filteredCards.reduce((acc, d) => acc + d.items.length, 0);
  document.getElementById("rekapDpjpCount").textContent = `${totalShown} penanganan`;

  const getInitials = (name) => {
    const clean = name.replace(/^(dr\.|prof\.|dr)\s+/gi, "").trim();
    const parts = clean.split(/[\s,]+/).filter(Boolean);
    return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "DR";
  };

  const grid = document.getElementById("dpjpGrid");
  grid.innerHTML = filteredCards.map((doc) => {
    const merah = doc.items.filter((i) => i.status.code === "MERAH").length;
    const kuning = doc.items.filter((i) => i.status.code === "KUNING").length;
    const hijau = doc.items.filter((i) => i.status.code === "HIJAU").length;
    const priorityCls = merah ? "has-red" : kuning ? "has-amber" : "has-green";
    return `
      <article class="dpjp-card ${priorityCls}">
        <div class="dpjp-card-head">
          <div class="dpjp-doc-identity">
            <span class="dpjp-avatar" aria-hidden="true">${escHtml(getInitials(doc.name))}</span>
            <div class="dpjp-card-name">${escHtml(doc.name)}</div>
          </div>
          <div class="dpjp-card-stats">
            <span class="badge">${doc.items.length} Pasien</span>
            ${merah ? `<span class="status-pill status-red">${merah} Merah</span>` : ""}
            ${kuning ? `<span class="status-pill status-amber">${kuning} Kuning</span>` : ""}
            ${hijau ? `<span class="status-pill status-green">${hijau} Hijau</span>` : ""}
          </div>
        </div>
        <div class="dpjp-card-patients">
          ${doc.items.map((i) => `
            <button type="button" class="dpjp-patient-item" onclick="openPatientModal(${i.slotIndex})" title="${escHtml(i.diagnosis)}">
              <div class="dpjp-patient-top">
                <span><span class="bed-chip">${escHtml(i.bed)}</span> <strong style="margin-left:4px;color:var(--p-text)">${escHtml(i.nama)}</strong></span>
                <span class="status-pill ${i.status.cls}">${escHtml(i.status.label)}</span>
              </div>
              <div class="dpjp-patient-diag">${escHtml(i.diagnosis)}</div>
              <div class="dpjp-patient-meta">
                <div class="dpjp-meta-left">
                  <span>${escHtml(i.kategoriSl)}</span>
                  <span>·</span>
                  <span>Hari ke-${i.hariRawat} / ${i.targetSl} hr</span>
                  <span>·</span>
                  <span>DPJP ${i.role}</span>
                </div>
                <span class="dpjp-meta-action">Edit &rarr;</span>
              </div>
            </button>
          `).join("")}
        </div>
      </article>
    `;
  }).join("") || `<div class="muted" style="padding:20px">Tidak ada data pasien DPJP yang cocok.</div>`;
}

function renderBedGrid() {
  const allBeds = state.data.patients;
  const active = allBeds.filter(isBedActive);
  const totalBed = allBeds.length || 32;
  const terisi = active.length;
  const kosong = Math.max(0, totalBed - terisi);
  const borPct = totalBed ? Math.round((terisi / totalBed) * 100) : 0;

  const sl1 = active.filter((p) => (p.kategoriSl || "").includes("SL 1")).length;
  const sl2 = active.filter((p) => (p.kategoriSl || "").includes("SL 2")).length;
  const sl3 = active.filter((p) => (p.kategoriSl || "").includes("SL 3")).length;
  const pct = (n) => (terisi ? Math.round((n / terisi) * 100) : 0);

  document.getElementById("kamarTotalBed").textContent = `${totalBed} Bed`;
  document.getElementById("kamarTerisiBor").textContent = `${terisi} (${borPct}%)`;
  document.getElementById("kamarKosong").textContent = `${kosong} Bed`;
  document.getElementById("kamarSl1").textContent = `${sl1} (${pct(sl1)}%)`;
  document.getElementById("kamarSl2").textContent = `${sl2} (${pct(sl2)}%)`;
  document.getElementById("kamarSl3").textContent = `${sl3} (${pct(sl3)}%)`;

  // Per-Kamar summary (Kamar 1..8)
  const sumBody = document.getElementById("rekapKamarSummaryBody");
  if (sumBody) {
    const sumRows = [];
    for (let k = 1; k <= 8; k++) {
      let kTotal = 0, kTerisi = 0, kHijau = 0, kKuning = 0, kMerah = 0;
      for (let b = 1; b <= 4; b++) {
        kTotal++;
        const p = allBeds.find((x) => {
          const xb = (x.bed || "").trim();
          return xb === `${k}.${b}` || xb === `${k},${b}` || xb === `${k}${b}`;
        });
        if (p && isBedActive(p)) {
          kTerisi++;
          if (p.statusInfo.code === "HIJAU") kHijau++;
          else if (p.statusInfo.code === "KUNING") kKuning++;
          else if (p.statusInfo.code === "MERAH") kMerah++;
        }
      }
      sumRows.push(`
        <tr>
          <td class="num"><strong>Kamar ${k}</strong></td>
          <td class="num">${kTotal}</td>
          <td class="num"><strong>${kTerisi}</strong></td>
          <td class="num">${kTotal - kTerisi}</td>
          <td class="num"><span class="status-pill status-green">${kHijau}</span></td>
          <td class="num"><span class="status-pill status-amber">${kKuning}</span></td>
          <td class="num"><span class="status-pill status-red">${kMerah}</span></td>
        </tr>
      `);
    }
    sumBody.innerHTML = sumRows.join("");
  }

  const grid = document.getElementById("bedGrid");
  grid.innerHTML = allBeds.map((p) => {
    const isAct = isBedActive(p);
    const tileCls = !isAct ? "tile-empty" :
      p.statusInfo.code === "MERAH" ? "tile-red" :
      p.statusInfo.code === "KUNING" ? "tile-amber" : "tile-green";
    return `
      <button type="button" class="bed-tile ${tileCls}" onclick="openPatientModal(${p.slotIndex})">
        <div class="bed-tile-top">
          <span class="bed-chip">Bed ${escHtml(p.bed)}</span>
          <span class="status-pill ${isAct ? p.statusInfo.cls : "status-empty"}">
            ${isAct ? `${p.hariRawat}/${p.targetSl} hr` : "Kosong"}
          </span>
        </div>
        <div class="patient-name">${isAct ? escHtml(p.nama) : "Siap Pakai"}</div>
        <div class="muted small-note">${isAct ? escHtml(p.dpjp1 || "-") : "Klik untuk isi pasien baru"}</div>
      </button>
    `;
  }).join("");
}

function findPatientForTtv(row, fallbackIdx) {
  const b = (row.bed || "").trim();
  if (b) {
    const byBed = state.data.patients.find((p) => {
      const pb = (p.bed || "").trim();
      return pb === b || pb === b.replace(",", ".") || pb === b.replace(".", ",");
    });
    if (byBed) return byBed;
  }
  return state.data.patients[fallbackIdx] || null;
}

function renderTtvTable() {
  const tbody = document.getElementById("ttvTableBody");
  const rows = state.data.ttv || [];
  const shift = state.ttvShift;
  const pObj = state.pages.ttv;
  const size = pObj.size === "ALL" ? Math.max(1, rows.length) : Number(pObj.size) || 10;
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  if (pObj.page > totalPages) pObj.page = totalPages;
  const startIdx = (pObj.page - 1) * size;
  const pageRows = rows.slice(startIdx, startIdx + size);

  tbody.innerHTML = pageRows.map((row, localIdx) => {
    const idx = startIdx + localIdx;
    const d = row[shift] || {};
    const pat = findPatientForTtv(row, idx);
    const hasIds = pat && isBedActive(pat) && (pat.noRm || pat.noReg);
    return `
      <tr>
        <td><span class="bed-chip">${escHtml(row.bed)}</span></td>
        <td>
          <strong>${escHtml(row.nama || "-")}</strong>
          ${hasIds ? `<div class="patient-ids">RM: ${escHtml(pat.noRm || "-")} · Reg: ${escHtml(pat.noReg || "-")}</div>` : ""}
        </td>
        <td><input class="ttv-input" data-ttv="${idx}" data-field="td" value="${escHtml(d.td || "")}" placeholder="120/80"></td>
        <td><input class="ttv-input" data-ttv="${idx}" data-field="hr" value="${escHtml(d.hr || "")}" placeholder="80"></td>
        <td><input class="ttv-input" data-ttv="${idx}" data-field="rr" value="${escHtml(d.rr || "")}" placeholder="20"></td>
        <td><input class="ttv-input" data-ttv="${idx}" data-field="suhu" value="${escHtml(d.suhu || "")}" placeholder="36.5"></td>
        <td><input class="ttv-input" data-ttv="${idx}" data-field="spo2" value="${escHtml(d.spo2 || "")}" placeholder="98"></td>
        <td><input class="ttv-input" data-ttv="${idx}" data-field="bss" value="${escHtml(d.bss || "")}" placeholder="-"></td>
        <td><button type="button" class="btn btn-secondary btn-sm" onclick="saveTtvRow(${idx})">Simpan</button></td>
      </tr>
    `;
  }).join("");
  renderPagination("ttvPagination", rows.length, state.pages.ttv, renderTtvTable);
}

function resolveOperanVal(operanMap, bedCode, patient, active) {
  if (!active) return "";
  const entry = operanMap[bedCode];
  if (entry && typeof entry === "object") {
    return entry.nama === patient.nama ? (entry.text ?? "") : (patient.rencana || "");
  }
  if (typeof entry === "string" && entry.trim()) return entry;
  return patient.rencana || "";
}

function renderHandover() {
  const container = document.getElementById("handoverRoomsContainer");
  if (!container) return;

  const refDate = getRefDateObj();
  const dateLabel = new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(refDate).toUpperCase();
  document.getElementById("handoverTitle").textContent = `HANDOVER PASIEN RANAP 1B 05 A — ${dateLabel}`;

  const operanMap = JSON.parse(localStorage.getItem("cakap_los_operan") || "{}");
  const cardsHtml = [];

  for (let kamar = 1; kamar <= 8; kamar++) {
    let activeCount = 0;
    const rows = [];

    for (let bedNum = 1; bedNum <= 4; bedNum++) {
      const bedCodeDot = `${kamar}.${bedNum}`;
      const bedCodeComma = `${kamar},${bedNum}`;
      const p = state.data.patients.find((x) => {
        const b = (x.bed || "").trim();
        return b === bedCodeDot || b === bedCodeComma || b === `${kamar}${bedNum}`;
      });
      const active = p && isBedActive(p);
      if (active) activeCount++;

      const dpjpCombined = active ? [p.dpjp1, p.dpjp2, p.dpjp3].map((d) => d.trim()).filter(Boolean).join(" + ") : "";
      const mrsLabel = active ? (p.kategoriSl ? p.kategoriSl.split("(")[0].trim() : "SL 1") : "-";
      const operanVal = resolveOperanVal(operanMap, bedCodeDot, p, active);

      rows.push(`
        <tr>
          <td class="num"><span class="bed-chip">${bedCodeDot}</span></td>
          <td>${active ? `<div class="patient-name">${escHtml(p.nama)}</div>` : `<span class="muted small-note">[Bed Kosong]</span>`}</td>
          <td style="font-family:var(--font-mono);font-size:11.5px">${active ? escHtml(`${p.noRm || "-"}${p.noReg ? ` / ${p.noReg}` : ""}`) : "-"}</td>
          <td class="num">${active ? `<span class="sl-tag">${escHtml(mrsLabel)}</span>` : "-"}</td>
          <td class="num">${active ? `<span class="status-pill ${p.statusInfo.cls}">${p.hariRawat} hr</span>` : "-"}</td>
          <td style="font-size:12px">${active ? escHtml(dpjpCombined || "-") : "-"}</td>
          <td>
            ${active
              ? `<textarea class="operan-input" rows="3" placeholder="Tulis catatan operan shift..." oninput="this.style.height='auto';this.style.height=this.scrollHeight+'px'" onchange="saveOperan('${bedCodeDot}', this.value)">${escHtml(operanVal)}</textarea>`
              : `<span class="muted small-note">-</span>`}
          </td>
        </tr>
      `);
    }

    cardsHtml.push(`
      <article class="handover-room-card">
        <div class="handover-room-head">
          <span>Kamar ${kamar} (Bed ${kamar}.1 – ${kamar}.4)</span>
          <span class="badge">${activeCount} / 4 Terisi</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="num">BED</th>
                <th>NAMA PASIEN</th>
                <th>MEDREC / REGISTER</th>
                <th class="num">MRS</th>
                <th class="num">KET (HR)</th>
                <th>DPJP</th>
                <th>OPERAN</th>
              </tr>
            </thead>
            <tbody>${rows.join("")}</tbody>
          </table>
        </div>
      </article>
    `);
  }

  container.innerHTML = cardsHtml.join("");

  // Also build clean Word-style A4 Landscape print sheet
  const printEl = document.getElementById("printHandoverSheet");
  if (printEl) {
    const pRows = [];
    for (let kamar = 1; kamar <= 8; kamar++) {
      for (let bedNum = 1; bedNum <= 4; bedNum++) {
        const bedCodeDot = `${kamar}.${bedNum}`;
        const p = state.data.patients.find((x) => {
          const b = (x.bed || "").trim();
          return b === bedCodeDot || b === `${kamar},${bedNum}` || b === `${kamar}${bedNum}`;
        });
        const active = p && isBedActive(p);
        const dpjpCombined = active ? [p.dpjp1, p.dpjp2, p.dpjp3].map((d) => d.trim()).filter(Boolean).join(" + ") : "";
        const mrsLabel = active ? (p.kategoriSl ? p.kategoriSl.split("(")[0].trim() : "SL 1") : "";
        const operanVal = resolveOperanVal(operanMap, bedCodeDot, p, active);

        pRows.push(`
          <tr>
            ${bedNum === 1 ? `<td class="kamar-cell" rowspan="4">${kamar}</td>` : ""}
            <td class="c">${bedNum}</td>
            <td>${active ? `<strong>${escHtml(p.nama)}</strong>` : ""}</td>
            <td class="c" style="font-family:var(--font-mono);font-size:0.95em">${active ? escHtml(`${p.noRm || ""}${p.noReg ? ` / ${p.noReg}` : ""}`) : ""}</td>
            <td class="c">${active ? escHtml(mrsLabel) : ""}</td>
            <td class="c">${active ? escHtml(String(p.hariRawat)) : ""}</td>
            <td>${active ? escHtml(dpjpCombined) : ""}</td>
            <td><div class="print-operan-space">${active ? escHtml(operanVal) : ""}</div></td>
          </tr>
        `);
      }
    }
    printEl.innerHTML = `
      <h1 class="print-title">HANDOVER PASIEN RANAP 1B 05 A — ${dateLabel}</h1>
      <table class="print-table">
        <colgroup>
          <col style="width:3.5%">
          <col style="width:3%">
          <col style="width:14%">
          <col style="width:13%">
          <col style="width:4.5%">
          <col style="width:4%">
          <col style="width:18%">
          <col style="width:40%">
        </colgroup>
        <thead>
          <tr>
            <th colspan="2">NO KAMAR</th>
            <th>NAMA PASIEN</th>
            <th>MEDREC / REGISTER</th>
            <th>MRS</th>
            <th>KET</th>
            <th>DPJP</th>
            <th>OPERAN</th>
          </tr>
        </thead>
        <tbody>${pRows.join("")}</tbody>
      </table>
    `;
  }
}

window.saveOperan = function (bedCode, value) {
  const operanMap = JSON.parse(localStorage.getItem("cakap_los_operan") || "{}");
  const p = state.data.patients.find((x) => {
    const b = (x.bed || "").trim();
    return b === bedCode || b === bedCode.replace(".", ",") || b === bedCode.replace(".", "");
  });
  operanMap[bedCode] = { nama: p?.nama || "", text: value };
  localStorage.setItem("cakap_los_operan", JSON.stringify(operanMap));
  showToast(`Operan Bed ${bedCode} tersimpan.`);
};

const ICON_EDIT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const ICON_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`;

function renderBedahRekap() {
  const active = state.data.patients.filter(isBedActive);
  const preOpPatients = active.filter((p) => p.statusBedah === "Pre-Op");
  const postOpPatients = active.filter((p) => p.statusBedah === "Post-Op");
  const asaGroups = ["ASA I", "ASA II", "ASA III", "ASA IV"];
  const hasAsa = (p) => asaGroups.includes(p.statusAsa);
  const bedahTotal = active.filter((p) => p.statusBedah === "Pre-Op" || p.statusBedah === "Post-Op");

  const praList = state.data.praKoding || [];
  const findPra = (p) =>
    praList.find((x) => x.bed && x.bed === p.bed) ||
    praList.find((x) => x.nama && p.nama && x.nama.toLowerCase().trim() === p.nama.toLowerCase().trim()) ||
    { statusPraKoding: "Belum Pra Koding", keterangan: "" };

  const praOkCount = preOpPatients.filter((p) => findPra(p).statusPraKoding === "Sudah Pra Koding").length;
  const overstayAsaCount = postOpPatients.filter((p) => p.statusLosAsaInfo && p.statusLosAsaInfo.isOverstay).length;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setTxt("bedahKpiTotal", bedahTotal.length);
  setTxt("bedahKpiPreOp", preOpPatients.length);
  setTxt("bedahKpiPraKodingOk", praOkCount);
  setTxt("bedahKpiPostOp", postOpPatients.length);
  setTxt("bedahKpiOverstayAsa", overstayAsaCount);
  setTxt("preOpSummaryBadge", `${preOpPatients.length} pasien`);
  setTxt("postOpSummaryBadge", `${postOpPatients.length} pasien`);

  // Section 1: Pre-Op & Pra-Koding
  const praStatuses = ["Belum Pra Koding", "Proses Verifikasi", "Sudah Pra Koding", "Pending Dokumen"];
  const praCountsEl = document.getElementById("praKodingCounts");
  if (praCountsEl) {
    const preTotal = preOpPatients.length;
    praCountsEl.innerHTML = praStatuses
      .map((st) => {
        const cnt = preOpPatients.filter((p) => (findPra(p).statusPraKoding || "Belum Pra Koding") === st).length;
        const pct = preTotal ? ((cnt / preTotal) * 100).toFixed(1) : "0.0";
        const cls = st === "Sudah Pra Koding" ? "status-green" : st === "Proses Verifikasi" ? "status-amber" : st === "Pending Dokumen" ? "status-red" : "status-empty";
        return `<span class="status-pill ${cls}">${escHtml(st)}: <strong>${cnt}</strong> (${pct}%)</span>`;
      })
      .join("");
  }

  const preBody = document.getElementById("preOpTableBody");
  if (preBody) {
    if (!preOpPatients.length) {
      preBody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:24px;color:var(--p-muted)">Belum ada pasien berstatus Pre-Op.</td></tr>`;
    } else {
      preBody.innerHTML = preOpPatients
        .map((p, idx) => {
          const pra = findPra(p);
          const curStatus = pra.statusPraKoding || "Belum Pra Koding";
          const curKet = pra.keterangan || "";
          const rowNumHint = pra.rowNum || (14 + idx);
          return `
            <tr>
              <td class="num">${idx + 1}</td>
              <td class="num"><span class="bed-chip">${escHtml(p.bed)}</span></td>
              <td>
                <div class="patient-name">${escHtml(p.nama)}</div>
                <div class="patient-ids">RM: ${escHtml(p.noRm || "-")}</div>
              </td>
              <td class="num">${escHtml(p.tglMasuk || "-")}</td>
              <td class="num">${escHtml(p.tglOperasi || "-")}</td>
              <td class="num"><span class="sl-tag">${escHtml(p.statusAsa || "Non-ASA")}</span></td>
              <td>${escHtml(p.dpjp1 || "-")}</td>
              <td><div class="diag-text">${escHtml(p.diagnosis || "-")}</div></td>
              <td>
                <select class="inline-select" aria-label="Status Pra Koding ${escHtml(p.nama)}" onchange="savePraKoding('${escHtml(p.bed)}', '${escHtml(p.nama)}', 'status', this.value, ${rowNumHint})">
                  ${praStatuses.map((opt) => `<option value="${opt}" ${curStatus === opt ? "selected" : ""}>${opt}</option>`).join("")}
                </select>
              </td>
              <td>
                <input type="text" class="inline-select" style="min-width:140px" value="${escHtml(curKet)}" placeholder="Catatan pra koding..." onchange="savePraKoding('${escHtml(p.bed)}', '${escHtml(p.nama)}', 'ket', this.value, ${rowNumHint})" />
              </td>
            </tr>
          `;
        })
        .join("");
    }
  }

  // Section 2: Post-Op & Status LOS ASA
  const postCountsEl = document.getElementById("postOpAsaCounts");
  if (postCountsEl) {
    const postTotal = postOpPatients.length;
    const asaSummary = [...asaGroups, "Non-ASA"]
      .map((asa) => {
        const cnt = postOpPatients.filter((p) => (asa === "Non-ASA" ? !hasAsa(p) : p.statusAsa === asa)).length;
        if (asa === "Non-ASA" && cnt === 0) return "";
        const t = ASA_TARGET_MAP[asa];
        const label = t ? `${asa} (${t.min}-${t.max} hr)` : "Non-ASA";
        return `<span class="status-pill status-empty">${label}: <strong>${cnt}</strong></span>`;
      })
      .filter(Boolean);
    const amanCnt = postOpPatients.filter((p) => p.statusLosAsaInfo?.code === "HIJAU").length;
    const kuningCnt = postOpPatients.filter((p) => p.statusLosAsaInfo?.code === "KUNING").length;
    const merahCnt = postOpPatients.filter((p) => p.statusLosAsaInfo?.code === "MERAH").length;
    const kepatuhan = postTotal ? (((postTotal - merahCnt) / postTotal) * 100).toFixed(1) : "0.0";
    postCountsEl.innerHTML = [
      ...asaSummary,
      `<span class="status-pill status-green">Aman: <strong>${amanCnt}</strong></span>`,
      `<span class="status-pill status-amber">Batas ASA: <strong>${kuningCnt}</strong></span>`,
      `<span class="status-pill status-red">Overstay ASA: <strong>${merahCnt}</strong></span>`,
      `<span class="status-pill status-empty">Kepatuhan: <strong>${kepatuhan}%</strong></span>`,
    ].join("");
  }

  const postBody = document.getElementById("postOpTableBody");
  if (postBody) {
    if (!postOpPatients.length) {
      postBody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:24px;color:var(--p-muted)">Belum ada pasien berstatus Post-Op.</td></tr>`;
    } else {
      postBody.innerHTML = postOpPatients
        .map((p, idx) => {
          const info = p.statusLosAsaInfo || computeStatusLosAsa(p.statusBedah, p.tglOperasi, p.statusAsa, p.hariRawat);
          return `
            <tr>
              <td class="num">${idx + 1}</td>
              <td class="num"><span class="bed-chip">${escHtml(p.bed)}</span></td>
              <td>
                <div class="patient-name">${escHtml(p.nama)}</div>
                <div class="patient-ids">RM: ${escHtml(p.noRm || "-")}</div>
              </td>
              <td class="num">${escHtml(p.tglOperasi || "-")}</td>
              <td class="num"><span class="sl-tag">${escHtml(p.statusAsa || "Non-ASA")}</span></td>
              <td><span class="status-pill ${info.cls}">${escHtml(info.label)}</span></td>
              <td>${escHtml(p.dpjp1 || "-")}</td>
              <td><div class="diag-text">${escHtml(p.diagnosis || "-")}</div></td>
              <td><div class="rencana-note" style="margin:0">${escHtml(p.rencana || "-")}</div></td>
              <td><span class="status-pill ${p.statusInfo.cls}">${escHtml(p.statusInfo.label)}</span></td>
            </tr>
          `;
        })
        .join("");
    }
  }

  // Section 3: ASA I - IV Card Grid
  const asaGrid = document.getElementById("asaGroupGrid");
  if (asaGrid) {
    asaGrid.innerHTML = asaGroups
      .map((asa) => {
        const list = active.filter((p) => p.statusAsa === asa);
        const t = ASA_TARGET_MAP[asa];
        const merah = list.filter((p) => p.statusLosAsaInfo?.code === "MERAH").length;
        const kuning = list.filter((p) => p.statusLosAsaInfo?.code === "KUNING").length;
        const priorityCls = merah ? "has-red" : kuning ? "has-amber" : list.length ? "has-green" : "";
        const roman = asa.replace("ASA ", "");

        const itemsHtml = list.length
          ? list
              .map((p) => {
                const info = p.statusLosAsaInfo || computeStatusLosAsa(p.statusBedah, p.tglOperasi, p.statusAsa, p.hariRawat);
                const statusBadge = info.label !== "-" ? info.label : `${p.statusBedah || "Non-Operasi"} · Hari rawat ${p.hariRawat} hr`;
                const badgeCls = info.label !== "-" ? info.cls : p.statusInfo.cls;
                return `
                  <button type="button" class="dpjp-patient-item" onclick="openPatientModal(${p.slotIndex})" title="${escHtml(p.diagnosis)}">
                    <div class="dpjp-patient-top">
                      <span><span class="bed-chip">${escHtml(p.bed)}</span> <strong style="margin-left:4px;color:var(--p-text)">${escHtml(p.nama)}</strong></span>
                      <span class="status-pill ${badgeCls}">${escHtml(statusBadge)}</span>
                    </div>
                    <div class="dpjp-patient-diag">${escHtml(p.diagnosis || "-")}</div>
                    <div class="dpjp-patient-meta">
                      <div class="dpjp-meta-left">
                        <span class="sl-tag">${escHtml(p.statusBedah || "Non-Operasi")}</span>
                        <span>DPJP: ${escHtml(p.dpjp1 || "-")}</span>
                      </div>
                      <span class="dpjp-meta-action">Edit &rarr;</span>
                    </div>
                  </button>
                `;
              })
              .join("")
          : `<div class="muted small-note" style="padding:18px 16px">Tidak ada pasien ${asa}.</div>`;

        return `
          <article class="dpjp-card ${priorityCls}">
            <div class="dpjp-card-head">
              <div class="dpjp-doc-identity">
                <span class="dpjp-avatar" aria-hidden="true">${escHtml(roman)}</span>
                <div>
                  <div class="dpjp-card-name">${asa}</div>
                  <div class="muted small-note">Target rawat: ${t.min}–${t.max} hari</div>
                </div>
              </div>
              <div class="dpjp-card-stats">
                <span class="badge">${list.length} Pasien</span>
                ${merah ? `<span class="status-pill status-red">${merah} Overstay</span>` : ""}
              </div>
            </div>
            <div class="dpjp-card-patients">${itemsHtml}</div>
          </article>
        `;
      })
      .join("");
  }
}

window.savePraKoding = async function (bed, nama, field, value, rowNumHint) {
  if (!state.data.praKoding) state.data.praKoding = [];
  let row = state.data.praKoding.find((x) => x.bed === bed) ||
    state.data.praKoding.find((x) => x.nama && nama && x.nama.toLowerCase().trim() === nama.toLowerCase().trim());
  if (!row) {
    row = { rowNum: Number(rowNumHint) || 14, bed, nama, statusPraKoding: "Belum Pra Koding", keterangan: "" };
    state.data.praKoding.push(row);
  }
  if (!row.rowNum && rowNumHint) row.rowNum = Number(rowNumHint);
  if (field === "status") row.statusPraKoding = value;
  if (field === "ket") row.keterangan = value;

  renderBedahRekap();
  await postToSheet({
    action: "updatePraKoding",
    rowNum: row.rowNum,
    bed,
    nama,
    statusPraKoding: row.statusPraKoding,
    keterangan: row.keterangan,
  });
  showToast(`Pra Koding bed ${bed} diperbarui`);
};

function renderMaster() {
  const diags = state.data.master.diagnoses || [];
  const dpjps = state.data.master.dpjps || [];
  const nurses = state.data.master.nurses || [];

  const qDiag = (document.getElementById("searchMasterDiag")?.value || "").toLowerCase().trim();
  const qDpjp = (document.getElementById("searchMasterDpjp")?.value || "").toLowerCase().trim();
  const qNurse = (document.getElementById("searchMasterNurse")?.value || "").toLowerCase().trim();

  document.getElementById("countDiagnoses").textContent = `${diags.length} item`;
  document.getElementById("countDpjps").textContent = `${dpjps.length} / 500 dokter`;
  document.getElementById("countNurses").textContent = `${nurses.length} perawat`;

  const tplDpjpEl = document.getElementById("tplDpjpInput");
  const tplPerawatEl = document.getElementById("tplPerawatInput");
  const tplDpjpBedahEl = document.getElementById("tplDpjpBedahInput");
  const tplPerawatBedahEl = document.getElementById("tplPerawatBedahInput");
  if (tplDpjpEl && state.data.templates) tplDpjpEl.value = state.data.templates.dpjp || "";
  if (tplPerawatEl && state.data.templates) tplPerawatEl.value = state.data.templates.perawat || "";
  if (tplDpjpBedahEl && state.data.templates) tplDpjpBedahEl.value = state.data.templates.dpjpBedah || "";
  if (tplPerawatBedahEl && state.data.templates) tplPerawatBedahEl.value = state.data.templates.perawatBedah || "";

  const filtDiags = diags
    .map((d, origIdx) => ({ ...d, origIdx }))
    .filter((d) => !qDiag || `${d.name} ${d.ksm}`.toLowerCase().includes(qDiag));
  document.getElementById("masterDiagBody").innerHTML = filtDiags.map((d) => `
    <tr>
      <td>${escHtml(d.name)}</td>
      <td class="num"><strong>${d.sl}</strong></td>
      <td>${escHtml(d.ksm)}</td>
      <td class="num">
        <div class="master-actions">
          <button type="button" class="btn btn-secondary btn-icon" title="Edit" aria-label="Edit" onclick="editMasterItem('diagnosis', ${d.origIdx})">${ICON_EDIT}</button>
          <button type="button" class="btn btn-danger-outline btn-icon" title="Hapus" aria-label="Hapus" onclick="deleteMasterItem('diagnosis', ${d.origIdx})">${ICON_TRASH}</button>
        </div>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="4" style="text-align:center;padding:16px;color:var(--p-muted)">Tidak ada hasil</td></tr>`;

  const filtDpjps = dpjps
    .map((d, origIdx) => ({ ...d, origIdx }))
    .filter((d) => !qDpjp || `${d.name} ${d.wa}`.toLowerCase().includes(qDpjp));
  document.getElementById("masterDpjpBody").innerHTML = filtDpjps.map((d, i) => `
    <tr>
      <td class="num">${i + 1}</td>
      <td>${escHtml(d.name)}</td>
      <td style="font-family:var(--font-mono);font-size:12px">${escHtml(d.wa || "-")}</td>
      <td class="num">
        <div class="master-actions">
          <button type="button" class="btn btn-secondary btn-icon" title="Edit" aria-label="Edit" onclick="editMasterItem('dpjp', ${d.origIdx})">${ICON_EDIT}</button>
          <button type="button" class="btn btn-danger-outline btn-icon" title="Hapus" aria-label="Hapus" onclick="deleteMasterItem('dpjp', ${d.origIdx})">${ICON_TRASH}</button>
        </div>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="4" style="text-align:center;padding:16px;color:var(--p-muted)">Tidak ada hasil</td></tr>`;

  const filtNurses = nurses
    .map((n, origIdx) => ({ ...n, origIdx }))
    .filter((n) => !qNurse || `${n.name} ${n.wa}`.toLowerCase().includes(qNurse));
  document.getElementById("masterNurseBody").innerHTML = filtNurses.map((n, i) => `
    <tr>
      <td class="num">${i + 1}</td>
      <td>${escHtml(n.name)}</td>
      <td style="font-family:var(--font-mono);font-size:12px">${escHtml(n.wa || "-")}</td>
      <td class="num">
        <div class="master-actions">
          <button type="button" class="btn btn-secondary btn-icon" title="Edit" aria-label="Edit" onclick="editMasterItem('nurse', ${n.origIdx})">${ICON_EDIT}</button>
          <button type="button" class="btn btn-danger-outline btn-icon" title="Hapus" aria-label="Hapus" onclick="deleteMasterItem('nurse', ${n.origIdx})">${ICON_TRASH}</button>
        </div>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="4" style="text-align:center;padding:16px;color:var(--p-muted)">Tidak ada hasil</td></tr>`;
}

// ===== Actions =====
window.quickUpdateReminder = async function (slotIndex, value) {
  const p = state.data.patients.find((x) => x.slotIndex === slotIndex);
  if (!p) return;
  p.statusIngatkan = value;
  await postToSheet({ action: "updateStatus", baseRow: p.baseRow, statusIngatkan: value });
};

window.openPatientModal = function (slotIndex) {
  const modal = document.getElementById("patientModal");
  const isNew = slotIndex === null || slotIndex === undefined;
  let p;
  if (isNew) {
    // Find first empty bed or next slot
    p = state.data.patients.find((x) => !isBedActive(x)) || {
      slotIndex: state.data.patients.length,
      baseRow: 7 + state.data.patients.length * 3,
      bed: "",
      nama: "",
      noRm: "",
      noReg: "",
      diagnosis: "",
      kategoriSl: "SL 1 (3-5 Hr)",
      dpjp1: "",
      dpjp2: "",
      dpjp3: "",
      perawatPj: "",
      tglMasuk: toDisplayDate(new Date().toISOString().slice(0, 10)),
      targetSl: 5,
      statusIngatkan: "Belum Perlu",
      rencana: "",
    };
  } else {
    p = state.data.patients.find((x) => x.slotIndex === slotIndex);
  }

  document.getElementById("modalTitle").textContent = isBedActive(p) ? `Edit Pasien · Bed ${p.bed}` : `Input Pasien · Bed ${p.bed || "Baru"}`;
  document.getElementById("fSlotIndex").value = p.slotIndex;
  document.getElementById("fBaseRow").value = p.baseRow;
  document.getElementById("fBed").value = p.bed || "";
  document.getElementById("fTglMasuk").value = toInputDate(p.tglMasuk) || new Date().toISOString().slice(0, 10);
  document.getElementById("fNama").value = isBedActive(p) ? p.nama : "";
  document.getElementById("fNoRm").value = p.noRm || "";
  document.getElementById("fNoReg").value = p.noReg || "";
  document.getElementById("fDiagnosis").value = p.diagnosis || "";
  const diagSel = document.getElementById("fDiagnosisSelect");
  if (diagSel) {
    const matchDiag = (state.data.master.diagnoses || []).find(
      (d) => d.name.trim().toLowerCase() === (p.diagnosis || "").trim().toLowerCase()
    );
    diagSel.value = matchDiag ? matchDiag.name : "";
  }
  document.getElementById("fKategoriSl").value = p.kategoriSl || "SL 1 (3-5 Hr)";
  document.getElementById("fTargetSl").value = p.targetSl || 5;
  function setSelectWithFallback(id, val) {
    const el = document.getElementById(id);
    if (!el) return;
    const clean = (val || "").trim();
    if (clean && !Array.from(el.options).some((o) => o.value === clean)) {
      const opt = document.createElement("option");
      opt.value = clean;
      opt.textContent = clean;
      el.appendChild(opt);
    }
    el.value = clean;
  }

  const setComboValue = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    const clean = (val || "").trim();
    el.value = clean;
    el.closest(".combo-wrap")?.classList.toggle("has-value", Boolean(clean));
    document.getElementById(`${id}Menu`)?.classList.remove("is-open");
  };

  setComboValue("fDpjp1", p.dpjp1);
  setComboValue("fDpjp2", p.dpjp2);
  setComboValue("fDpjp3", p.dpjp3);
  setSelectWithFallback("fPerawatPj", p.perawatPj);
  document.getElementById("fStatusIngatkan").value = p.statusIngatkan || "Belum Perlu";
  document.getElementById("fStatusBedah").value = p.statusBedah || "Non-Operasi";
  document.getElementById("fTglOperasi").value = toInputDate(p.tglOperasi);
  document.getElementById("fStatusAsa").value = p.statusAsa || "Non-ASA";
  document.getElementById("fRencana").value = p.rencana || "";
  document.getElementById("btnClearBed").style.display = isBedActive(p) ? "inline-flex" : "none";

  modal.showModal();
};

function normalizePersonName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stripTitles(s) {
  return normalizePersonName(s)
    .split(",")[0]
    .replace(/^(dr\.|prof\.|ns\.|ners\.?)\s+/i, "")
    .trim();
}

function findPhone(list, name) {
  if (!name || !list || !list.length) return "";
  const target = normalizePersonName(name);
  const targetBase = stripTitles(name);

  // 1. Exact normalized match
  let found = list.find((x) => normalizePersonName(x.name) === target);
  if (found && found.wa) return found.wa;

  // 2. Prefix / substring match (handles extra suffix like "oooo" or missing ", S.Kep., Ners")
  found = list.find((x) => {
    const m = normalizePersonName(x.name);
    return (m.startsWith(target) || target.startsWith(m)) && x.wa;
  });
  if (found) return found.wa;

  // 3. Base name match without titles (handles "Ayu Sevtianingrum" vs "Ayu Sevtianingrum, S.Kep., Ners")
  if (targetBase.length >= 4) {
    found = list.find((x) => {
      const mBase = stripTitles(x.name);
      return (mBase === targetBase || mBase.includes(targetBase) || targetBase.includes(mBase)) && x.wa;
    });
    if (found) return found.wa;
  }

  return "";
}

function buildWaMessage(template, vars) {
  let msg = template || "";
  Object.entries(vars).forEach(([k, v]) => {
    msg = msg.split(k).join(v || "-");
  });
  return msg;
}

window.openWaModal = function (slotIndex) {
  const p = state.data.patients.find((x) => x.slotIndex === slotIndex);
  if (!p) return;

  const salam = getGreetingWib();
  const pasienFull = `${p.nama}${p.noRm || p.noReg ? ` (${p.noRm}${p.noRm && p.noReg ? " | " : ""}${p.noReg})` : ""}`;
  const recipients = [
    { role: "DPJP 1 (Utama)", name: p.dpjp1, wa: findPhone(state.data.master.dpjps, p.dpjp1), isNurse: false },
    { role: "DPJP 2 (Bersama)", name: p.dpjp2, wa: findPhone(state.data.master.dpjps, p.dpjp2), isNurse: false },
    { role: "DPJP 3 (Bersama)", name: p.dpjp3, wa: findPhone(state.data.master.dpjps, p.dpjp3), isNurse: false },
    { role: "Perawat PJ", name: p.perawatPj, wa: findPhone(state.data.master.nurses, p.perawatPj), isNurse: true },
  ].filter((r) => r.name && r.name.trim());

  const body = document.getElementById("waModalBody");
  if (!recipients.length) {
    body.innerHTML = `<p class="muted">Belum ada DPJP atau Perawat PJ yang dipilih untuk pasien ini.</p>`;
  } else {
    const isBedah =
      p.statusBedah === "Pre-Op" ||
      p.statusBedah === "Post-Op" ||
      (p.statusAsa && p.statusAsa !== "Non-ASA");
    const asaInfo = p.statusLosAsaInfo || computeStatusLosAsa(p.statusBedah, p.tglOperasi, p.statusAsa, p.hariRawat);
    const dpjpTpl = (isBedah && state.data.templates.dpjpBedah) ? state.data.templates.dpjpBedah : state.data.templates.dpjp;
    const perawatTpl = (isBedah && state.data.templates.perawatBedah) ? state.data.templates.perawatBedah : state.data.templates.perawat;

    body.innerHTML = recipients.map((r) => {
      const msg = r.isNurse
        ? buildWaMessage(perawatTpl, {
            "[SALAM]": salam,
            "[PERAWAT]": r.name,
            "[DOKTER]": [p.dpjp1, p.dpjp2, p.dpjp3].filter(Boolean).join(", "),
            "[SL]": p.kategoriSl || "SL",
            "[PASIEN]": pasienFull,
            "[KAMAR]": p.bed,
            "[DIAGNOSIS]": p.diagnosis,
            "[H]": String(p.hariRawat),
            "[STATUS_BEDAH]": p.statusBedah || "Non-Operasi",
            "[TGL_OP]": p.tglOperasi || "-",
            "[ASA]": p.statusAsa || "Non-ASA",
            "[TARGET_ASA]": asaInfo.targetLabel || "-",
            "[STATUS_LOS_ASA]": asaInfo.label || "-",
          })
        : buildWaMessage(dpjpTpl, {
            "[SALAM]": salam,
            "[DOKTER]": `${r.name} (${r.role})`,
            "[PASIEN]": pasienFull,
            "[KAMAR]": p.bed,
            "[DIAGNOSIS]": p.diagnosis,
            "[SL]": p.kategoriSl || "SL",
            "[HARI]": String(p.hariRawat),
            "[TARGET]": String(p.targetSl),
            "[STATUS_BEDAH]": p.statusBedah || "Non-Operasi",
            "[TGL_OP]": p.tglOperasi || "-",
            "[ASA]": p.statusAsa || "Non-ASA",
            "[TARGET_ASA]": asaInfo.targetLabel || "-",
            "[STATUS_LOS_ASA]": asaInfo.label || "-",
          });
      const waHref = r.wa ? `https://api.whatsapp.com/send?phone=${r.wa}&text=${encodeURIComponent(msg)}` : "";
      return `
        <div class="wa-preview-box">
          <strong>${escHtml(r.role)}: ${escHtml(r.name)}</strong>
          <span class="muted small-note" style="margin-left:8px">${r.wa ? `WA: ${escHtml(r.wa)}` : "No. HP belum terdaftar di Master"}</span>
          <pre>${escHtml(msg)}</pre>
          ${waHref
            ? `<a class="btn btn-wa btn-sm" href="${waHref}" target="_blank" rel="noopener noreferrer">Buka WhatsApp</a>`
            : `<span class="status-pill status-amber">Lengkapi No. HP di Tab 2 Master</span>`}
        </div>
      `;
    }).join("");
  }
  document.getElementById("waModal").showModal();
};

window.saveTtvRow = async function (idx) {
  const row = state.data.ttv[idx];
  if (!row) return;
  const inputs = document.querySelectorAll(`[data-ttv="${idx}"]`);
  const data = {};
  inputs.forEach((inp) => { data[inp.dataset.field] = inp.value.trim(); });
  row[state.ttvShift] = data;
  await postToSheet({ action: "updateTtv", rowNum: row.rowNum, shift: state.ttvShift, data });
};

function initDpjpCombos() {
  const ids = ["fDpjp1", "fDpjp2", "fDpjp3"];
  const closeAll = (exceptId) => {
    ids.forEach((id) => {
      if (id !== exceptId) document.getElementById(`${id}Menu`)?.classList.remove("is-open");
    });
  };

  ids.forEach((id) => {
    const input = document.getElementById(id);
    const menu = document.getElementById(`${id}Menu`);
    const wrap = input?.closest(".combo-wrap");
    if (!input || !menu || !wrap) return;

    let activeIdx = -1;

    const renderList = (showAll = false) => {
      const q = showAll ? "" : input.value.trim().toLowerCase();
      const docs = (state.data?.master?.dpjps || []).map((d) => d.name).filter(Boolean);
      const filtered = q ? docs.filter((name) => name.toLowerCase().includes(q)) : docs;
      activeIdx = -1;

      if (!filtered.length) {
        menu.innerHTML = `<div class="combo-empty">Tidak ada di Master — nama ketikan manual tetap tersimpan.</div>`;
      } else {
        menu.innerHTML = filtered
          .map((name) => `<button type="button" class="combo-item" role="option" data-val="${escHtml(name)}">${escHtml(name)}</button>`)
          .join("");
      }
      menu.classList.add("is-open");
    };

    const pick = (val) => {
      input.value = val;
      wrap.classList.toggle("has-value", Boolean(val.trim()));
      menu.classList.remove("is-open");
    };

    input.addEventListener("focus", () => {
      closeAll(id);
      renderList(!input.value.trim());
    });

    input.addEventListener("input", () => {
      wrap.classList.toggle("has-value", Boolean(input.value.trim()));
      renderList(false);
    });

    input.addEventListener("keydown", (e) => {
      const items = Array.from(menu.querySelectorAll(".combo-item"));
      if (e.key === "Escape") {
        menu.classList.remove("is-open");
        return;
      }
      if (!items.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!menu.classList.contains("is-open")) renderList(false);
        activeIdx = Math.min(items.length - 1, activeIdx + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = Math.max(0, activeIdx - 1);
      } else if (e.key === "Enter" && menu.classList.contains("is-open") && activeIdx >= 0) {
        e.preventDefault();
        pick(items[activeIdx].dataset.val || "");
        return;
      } else {
        return;
      }
      items.forEach((el, idx) => el.classList.toggle("is-active", idx === activeIdx));
      items[activeIdx]?.scrollIntoView({ block: "nearest" });
    });

    menu.addEventListener("mousedown", (e) => {
      const btn = e.target.closest(".combo-item");
      if (!btn) return;
      e.preventDefault();
      pick(btn.dataset.val || "");
    });

    wrap.querySelector(`[data-toggle="${id}"]`)?.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const wasOpen = menu.classList.contains("is-open");
      closeAll(id);
      if (wasOpen) {
        menu.classList.remove("is-open");
      } else {
        renderList(true);
        input.focus();
      }
    });

    wrap.querySelector(`[data-clear="${id}"]`)?.addEventListener("mousedown", (e) => {
      e.preventDefault();
      pick("");
      renderList(true);
      input.focus();
    });
  });

  document.addEventListener("mousedown", (e) => {
    if (!e.target.closest(".combo-wrap")) closeAll(null);
  });
  document.addEventListener("focusin", (e) => {
    if (!e.target.closest(".combo-wrap")) closeAll(null);
  });
}

// ===== Event Listeners =====
document.addEventListener("DOMContentLoaded", () => {
  initDpjpCombos();
  // Default Tgl Pantau = hari ini (WIB)
  const wib = getWibNow();
  const todayStr = `${wib.getFullYear()}-${String(wib.getMonth() + 1).padStart(2, "0")}-${String(wib.getDate()).padStart(2, "0")}`;
  state.refDate = todayStr;
  const refInput = document.getElementById("refDateInput");
  if (refInput) {
    refInput.value = todayStr;
    refInput.addEventListener("change", (e) => {
      state.refDate = e.target.value || todayStr;
      normalizePatients();
      renderAll();
    });
  }

  // Tabs (simpan tab aktif agar tidak reset ke Tab 1 saat refresh)
  const activateTab = (tabName) => {
    const targetBtn = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
    const targetPanel = document.getElementById(`panel-${tabName}`);
    if (!targetBtn || !targetPanel) return;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("is-active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("is-active"));
    targetBtn.classList.add("is-active");
    targetPanel.classList.add("is-active");
    state.activeTab = tabName;
    localStorage.setItem("cakap_los_active_tab", tabName);
  };

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  });

  const savedTab = localStorage.getItem("cakap_los_active_tab");
  if (savedTab) activateTab(savedTab);

  // KPI Filter
  document.querySelectorAll("[data-kpi-filter]").forEach((card) => {
    card.addEventListener("click", () => {
      document.querySelectorAll("[data-kpi-filter]").forEach((c) => c.classList.remove("is-active"));
      card.classList.add("is-active");
      state.kpiFilter = card.dataset.kpiFilter;
      renderDisplayTable();
    });
  });

  // Search & Filters
  document.getElementById("searchPatient").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderDisplayTable();
  });
  document.getElementById("filterStatus").addEventListener("change", (e) => {
    state.statusFilter = e.target.value;
    state.kpiFilter = "ALL";
    document.querySelectorAll("[data-kpi-filter]").forEach((c) => c.classList.toggle("is-active", c.dataset.kpiFilter === "ALL"));
    renderDisplayTable();
  });
  document.getElementById("filterDpjp").addEventListener("change", (e) => {
    state.dpjpFilter = e.target.value;
    renderDisplayTable();
  });

  document.getElementById("rekapDpjpSearch")?.addEventListener("input", renderDpjpRekap);
  document.getElementById("rekapDpjpFilter")?.addEventListener("change", renderDpjpRekap);
  document.getElementById("rekapRoleFilter")?.addEventListener("change", renderDpjpRekap);

  // TTV Shift Switch
  document.querySelectorAll("[data-shift]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-shift]").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      state.ttvShift = btn.dataset.shift;
      renderTtvTable();
    });
  });

  // Auto-fill Diagnosis & Target SL when selecting from Master Diagnosis dropdown
  document.getElementById("fDiagnosisSelect")?.addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val) return;
    document.getElementById("fDiagnosis").value = val;
    const match = (state.data.master.diagnoses || []).find((d) => d.name === val);
    if (match) document.getElementById("fTargetSl").value = match.sl;
  });

  // Patient Modal controls
  document.getElementById("btnAddPatient").addEventListener("click", () => openPatientModal(null));
  document.getElementById("btnCloseModal").addEventListener("click", () => document.getElementById("patientModal").close());
  document.getElementById("btnCancelModal").addEventListener("click", () => document.getElementById("patientModal").close());
  document.getElementById("btnCloseWaModal").addEventListener("click", () => document.getElementById("waModal").close());

  document.getElementById("patientForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const slotIndex = Number(document.getElementById("fSlotIndex").value);
    const updated = {
      slotIndex,
      baseRow: Number(document.getElementById("fBaseRow").value),
      bed: document.getElementById("fBed").value.trim(),
      nama: document.getElementById("fNama").value.trim(),
      noRm: document.getElementById("fNoRm").value.trim(),
      noReg: document.getElementById("fNoReg").value.trim(),
      diagnosis: document.getElementById("fDiagnosis").value.trim(),
      kategoriSl: document.getElementById("fKategoriSl").value,
      targetSl: Number(document.getElementById("fTargetSl").value) || 5,
      dpjp1: document.getElementById("fDpjp1").value.trim(),
      dpjp2: document.getElementById("fDpjp2").value.trim(),
      dpjp3: document.getElementById("fDpjp3").value.trim(),
      perawatPj: document.getElementById("fPerawatPj").value.trim(),
      tglMasuk: toDisplayDate(document.getElementById("fTglMasuk").value),
      statusIngatkan: document.getElementById("fStatusIngatkan").value,
      statusBedah: document.getElementById("fStatusBedah").value,
      tglOperasi: toDisplayDate(document.getElementById("fTglOperasi").value),
      statusAsa: document.getElementById("fStatusAsa").value,
      rencana: document.getElementById("fRencana").value.trim(),
    };

    const existingIdx = state.data.patients.findIndex((x) => x.slotIndex === slotIndex);
    if (existingIdx >= 0) state.data.patients[existingIdx] = updated;
    else state.data.patients.push(updated);

    normalizePatients();
    renderAll();
    document.getElementById("patientModal").close();
    await postToSheet({ action: "updatePatient", patient: updated });
  });

  document.getElementById("btnClearBed").addEventListener("click", async () => {
    const slotIndex = Number(document.getElementById("fSlotIndex").value);
    const p = state.data.patients.find((x) => x.slotIndex === slotIndex);
    if (!p) return;
    p.nama = "";
    p.noRm = "";
    p.noReg = "";
    p.diagnosis = "";
    p.dpjp1 = "";
    p.dpjp2 = "";
    p.dpjp3 = "";
    p.perawatPj = "";
    p.tglMasuk = "";
    p.statusIngatkan = "Belum Perlu";
    p.statusBedah = "Non-Operasi";
    p.tglOperasi = "";
    p.statusAsa = "Non-ASA";
    p.rencana = "";
    normalizePatients();
    renderAll();
    document.getElementById("patientModal").close();
    await postToSheet({ action: "clearPatient", baseRow: p.baseRow });
  });

  // Sync button
  document.getElementById("btnManualSync").addEventListener("click", () => syncFromSheet(false));
  document.getElementById("btnCopySheetLink")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText("https://docs.google.com/spreadsheets/d/1DlcMRJDbMwsmitefYauBsafygrZ85-65GiOtQAj8Dis/edit");
      showToast("Link Google Spreadsheet berhasil disalin!");
    } catch (_) {
      showToast("Gagal menyalin link.");
    }
  });

  // Auto-sync every 60 seconds when connected
  setInterval(() => {
    if (state.gasUrl && !state.syncing) syncFromSheet(true);
  }, 60000);

  // Save WhatsApp Templates
  document.getElementById("btnSaveTemplates")?.addEventListener("click", async () => {
    const dpjp = document.getElementById("tplDpjpInput").value.trim();
    const perawat = document.getElementById("tplPerawatInput").value.trim();
    const dpjpBedah = document.getElementById("tplDpjpBedahInput").value.trim();
    const perawatBedah = document.getElementById("tplPerawatBedahInput").value.trim();
    state.data.templates = { dpjp, perawat, dpjpBedah, perawatBedah };
    await postToSheet({ action: "updateTemplates", dpjp, perawat, dpjpBedah, perawatBedah });
  });

  // Master Search Filters
  ["searchMasterDiag", "searchMasterDpjp", "searchMasterNurse"].forEach((id) => {
    document.getElementById(id).addEventListener("input", renderMaster);
  });

  // Master Data Add / Edit / Delete Modals (Terpisah: Diagnosis, DPJP, Perawat PJ)
  let masterEditState = null;

  function openDiagModal(editIdx = null) {
    const isEdit = editIdx !== null;
    const item = isEdit ? state.data.master.diagnoses[editIdx] : { name: "", sl: 5, ksm: "" };
    masterEditState = isEdit ? { type: "diagnosis", idx: editIdx, rowNum: item.rowNum || (10 + editIdx) } : null;
    document.getElementById("mType").value = "diagnosis";
    document.getElementById("masterModalTitle").textContent = isEdit ? "Edit Master Diagnosis & SL BPJS" : "Tambah Master Diagnosis & SL BPJS";
    document.getElementById("masterFormFields").innerHTML = `
      <div class="field span-2">
        <label for="mDiagName">Nama Diagnosis & Kode INA-CBG</label>
        <input type="text" id="mDiagName" required value="${escHtml(item.name)}" placeholder="Contoh: Sepsis Berat (INA-CBG A-4-10)">
      </div>
      <div class="field">
        <label for="mDiagSl">Target SL BPJS (Hari)</label>
        <input type="number" id="mDiagSl" min="1" max="60" value="${item.sl || 5}" required>
      </div>
      <div class="field">
        <label for="mDiagKsm">KSM / Catatan</label>
        <input type="text" id="mDiagKsm" value="${escHtml(item.ksm)}" placeholder="Contoh: KSM Penyakit Dalam">
      </div>
    `;
    document.getElementById("masterModal").showModal();
  }

  function openStaffModal(role, editIdx = null) {
    const isDpjp = role === "DPJP";
    const list = isDpjp ? state.data.master.dpjps : state.data.master.nurses;
    const isEdit = editIdx !== null;
    const item = isEdit ? list[editIdx] : { name: "", wa: "" };
    masterEditState = isEdit ? { type: isDpjp ? "dpjp" : "nurse", idx: editIdx, rowNum: item.rowNum || (10 + editIdx) } : null;
    document.getElementById("mType").value = isDpjp ? "dpjp" : "nurse";
    document.getElementById("masterModalTitle").textContent = `${isEdit ? "Edit" : "Tambah"} Master ${isDpjp ? "Dokter DPJP" : "Perawat PJ"}`;
    document.getElementById("masterFormFields").innerHTML = `
      <div class="field span-2">
        <label for="mStaffName">${isDpjp ? "Nama Lengkap & Gelar Dokter DPJP" : "Nama Lengkap & Gelar Perawat PJ"}</label>
        <input type="text" id="mStaffName" required value="${escHtml(item.name)}" placeholder="${isDpjp ? "Contoh: dr. Budi Santoso, Sp.PD" : "Contoh: Ns. Siti Aminah, S.Kep., Ners"}">
      </div>
      <div class="field span-2">
        <label for="mStaffWa">No. WhatsApp Aktif (format awalan 628... tanpa + atau spasi)</label>
        <input type="text" id="mStaffWa" required value="${escHtml(item.wa)}" placeholder="6281234567890">
      </div>
    `;
    document.getElementById("masterModal").showModal();
  }

  window.editMasterItem = function (type, idx) {
    if (type === "diagnosis") openDiagModal(idx);
    else if (type === "dpjp") openStaffModal("DPJP", idx);
    else openStaffModal("Perawat PJ", idx);
  };

  window.deleteMasterItem = async function (type, idx) {
    const list = type === "diagnosis" ? state.data.master.diagnoses : type === "dpjp" ? state.data.master.dpjps : state.data.master.nurses;
    const item = list[idx];
    if (!item) return;
    if (!confirm(`Hapus "${item.name}" dari Master?`)) return;
    const rowNum = item.rowNum || (10 + idx);
    list.splice(idx, 1);
    populateFilterDropdowns();
    renderMaster();
    if (type === "diagnosis") {
      await postToSheet({ action: "deleteMasterDiagnosis", rowNum });
    } else {
      await postToSheet({ action: "deleteMasterStaff", role: type === "dpjp" ? "DPJP" : "Perawat PJ", rowNum });
    }
  };

  document.getElementById("btnAddDiag").addEventListener("click", () => openDiagModal(null));
  document.getElementById("btnAddDpjp").addEventListener("click", () => openStaffModal("DPJP", null));
  document.getElementById("btnAddNurse").addEventListener("click", () => openStaffModal("Perawat PJ", null));

  document.getElementById("btnCloseMasterModal").addEventListener("click", () => document.getElementById("masterModal").close());
  document.getElementById("btnCancelMasterModal").addEventListener("click", () => document.getElementById("masterModal").close());

  document.getElementById("btnOpenGuideModal")?.addEventListener("click", () => document.getElementById("guideModal").showModal());
  document.getElementById("btnCloseGuideModal")?.addEventListener("click", () => document.getElementById("guideModal").close());
  document.getElementById("btnOkGuideModal")?.addEventListener("click", () => document.getElementById("guideModal").close());

  async function triggerHandoverPrint() {
    const btn = document.getElementById("btnPrintHandover");
    const origHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Menyinkronkan...";
    }
    try {
      if (state.gasUrl) await syncFromSheet(true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
    renderHandover();

    const printEl = document.getElementById("printHandoverSheet");
    const styleEl = document.getElementById("printPageStyle");
    let chosenFont = 8.5;
    let chosenPad = "3px 4px";
    let chosenLine = "1.2";

    if (printEl && styleEl) {
      const printableW = 748;   // A4 Portrait (210-12)mm
      const printableH = 1045;  // full 1-page A4 Portrait height
      printEl.style.cssText = `display:block;position:fixed;left:-99999px;top:0;width:${printableW}px;background:#fff;`;
      const tbl = printEl.querySelector(".print-table");
      if (tbl) {
        for (let fs = 9.5; fs >= 4.5; fs -= 0.2) {
          chosenFont = Number(fs.toFixed(2));
          chosenPad = fs >= 8.0 ? "7px 4px" : fs >= 6.8 ? "5.5px 4px" : fs >= 5.8 ? "4px 3.5px" : "2.5px 3px";
          chosenLine = fs >= 6.2 ? "1.28" : "1.18";
          tbl.style.fontSize = `${chosenFont}pt`;
          tbl.style.lineHeight = chosenLine;
          tbl.querySelectorAll("th, td").forEach((c) => { c.style.padding = chosenPad; });
          if (printEl.scrollHeight <= printableH) break;
        }
      }
      printEl.style.cssText = "";
    }

    if (styleEl) {
      styleEl.textContent = `@media print { @page { size: A4 portrait; margin: 6mm; } .print-only-sheet { zoom: 1; } .print-table { font-size: ${chosenFont}pt !important; line-height: ${chosenLine} !important; } .print-table th, .print-table td { padding: ${chosenPad} !important; } }`;
    }
    window.print();
  }

  document.getElementById("btnPrintHandover")?.addEventListener("click", triggerHandoverPrint);

  async function triggerTtvPrint() {
    const btn = document.getElementById("btnPrintTtv");
    const origHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Menyinkronkan...";
    }
    try {
      if (state.gasUrl) await syncFromSheet(true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
    const printEl = document.getElementById("printTtvSheet");
    const styleEl = document.getElementById("printPageStyle");
    if (!printEl) return;

    const refDate = getRefDateObj();
    const dateLabel = new Intl.DateTimeFormat("id-ID", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(refDate).toUpperCase();

    const rows = (state.data.ttv || []).filter((r) => r.nama && !r.nama.includes("[Bed Kosong]"));
    const cellVal = (v) => escHtml(v || "");
    const tRows = rows.map((r, idx) => {
      const pat = findPatientForTtv(r, idx);
      const idStr = pat && (pat.noRm || pat.noReg) ? `${pat.noRm || "-"}${pat.noReg ? ` / ${pat.noReg}` : ""}` : "";
      return `
      <tr>
        <td class="c">${idx + 1}</td>
        <td class="c"><strong>${escHtml(r.bed || "")}</strong></td>
        <td>
          <div>${escHtml(r.nama)}</div>
          ${idStr ? `<div style="font-family:var(--font-mono);font-size:0.85em;color:#475569">${escHtml(idStr)}</div>` : ""}
        </td>
        <td class="c">${cellVal(r.pagi?.td)}</td>
        <td class="c">${cellVal(r.pagi?.hr)}</td>
        <td class="c">${cellVal(r.pagi?.rr)}</td>
        <td class="c">${cellVal(r.pagi?.suhu)}</td>
        <td class="c">${cellVal(r.pagi?.spo2)}</td>
        <td class="c">${cellVal(r.pagi?.bss)}</td>
        <td class="c">${cellVal(r.siang?.td)}</td>
        <td class="c">${cellVal(r.siang?.hr)}</td>
        <td class="c">${cellVal(r.siang?.rr)}</td>
        <td class="c">${cellVal(r.siang?.suhu)}</td>
        <td class="c">${cellVal(r.siang?.spo2)}</td>
        <td class="c">${cellVal(r.siang?.bss)}</td>
        <td class="c">${cellVal(r.malam?.td)}</td>
        <td class="c">${cellVal(r.malam?.hr)}</td>
        <td class="c">${cellVal(r.malam?.rr)}</td>
        <td class="c">${cellVal(r.malam?.suhu)}</td>
        <td class="c">${cellVal(r.malam?.spo2)}</td>
        <td class="c">${cellVal(r.malam?.bss)}</td>
      </tr>
    `;
    }).join("");

    printEl.innerHTML = `
      <h1 class="print-title">LEMBAR PEMANTAUAN TANDA-TANDA VITAL (TTV) 3 SHIFT — RANAP 1B LT. 5A — ${dateLabel}</h1>
      <table class="print-table">
        <thead>
          <tr>
            <th rowspan="2" style="width:2.5%">No</th>
            <th rowspan="2" style="width:4%">Bed</th>
            <th rowspan="2" style="width:15.5%">Nama Pasien</th>
            <th colspan="6">SHIFT PAGI (07.00 - 14.00)</th>
            <th colspan="6">SHIFT SIANG (14.00 - 21.00)</th>
            <th colspan="6">SHIFT MALAM (21.00 - 07.00)</th>
          </tr>
          <tr>
            <th>TD</th><th>HR</th><th>RR</th><th>T</th><th>SpO2</th><th>BSS</th>
            <th>TD</th><th>HR</th><th>RR</th><th>T</th><th>SpO2</th><th>BSS</th>
            <th>TD</th><th>HR</th><th>RR</th><th>T</th><th>SpO2</th><th>BSS</th>
          </tr>
        </thead>
        <tbody>${tRows}</tbody>
      </table>
    `;

    let chosenFont = 8.0;
    let chosenPad = "3.5px 3px";
    const printableW = 1077;
    const printableH = 715;
    printEl.style.cssText = `display:block;position:fixed;left:-99999px;top:0;width:${printableW}px;background:#fff;`;
    const tbl = printEl.querySelector(".print-table");
    if (tbl) {
      for (let fs = 9.0; fs >= 5.0; fs -= 0.25) {
        chosenFont = Number(fs.toFixed(2));
        chosenPad = fs >= 7.5 ? "4px 3px" : fs >= 6.5 ? "3px 3px" : "2px 2.5px";
        tbl.style.fontSize = `${chosenFont}pt`;
        tbl.style.lineHeight = "1.22";
        tbl.querySelectorAll("th, td").forEach((c) => { c.style.padding = chosenPad; });
        if (printEl.scrollHeight <= printableH) break;
      }
    }
    printEl.style.cssText = "";

    if (styleEl) {
      styleEl.textContent = `@media print { @page { size: A4 landscape; margin: 6mm; } .print-only-sheet { zoom: 1; } .print-table { font-size: ${chosenFont}pt !important; line-height: 1.18 !important; } .print-table th, .print-table td { padding: ${chosenPad} !important; } }`;
    }

    document.body.classList.add("printing-ttv");
    window.addEventListener("afterprint", () => document.body.classList.remove("printing-ttv"), { once: true });
    window.print();
  }

  document.getElementById("btnPrintTtv")?.addEventListener("click", triggerTtvPrint);
  document.getElementById("btnCopyHandover")?.addEventListener("click", async () => {
    const operanMap = JSON.parse(localStorage.getItem("cakap_los_operan") || "{}");
    const lines = [document.getElementById("handoverTitle").textContent, ""];
    for (let k = 1; k <= 8; k++) {
      for (let b = 1; b <= 4; b++) {
        const code = `${k}.${b}`;
        const p = state.data.patients.find((x) => {
          const xb = (x.bed || "").trim();
          return xb === code || xb === `${k},${b}` || xb === `${k}${b}`;
        });
        if (p && isBedActive(p)) {
          const op = resolveOperanVal(operanMap, code, p, true) || "-";
          lines.push(`*${code}* ${p.nama} (${p.noRm || "-"}) | Hari ke-${p.hariRawat} | ${p.dpjp1} | Operan: ${op}`);
        }
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast("Ringkasan Handover berhasil disalin!");
    } catch (_) {
      showToast("Gagal menyalin teks handover.");
    }
  });

  document.getElementById("masterForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const type = document.getElementById("mType").value;
    if (type === "diagnosis") {
      const name = document.getElementById("mDiagName").value.trim();
      const sl = Number(document.getElementById("mDiagSl").value) || 5;
      const ksm = document.getElementById("mDiagKsm").value.trim();
      if (masterEditState) {
        state.data.master.diagnoses[masterEditState.idx] = { rowNum: masterEditState.rowNum, name, sl, ksm };
        populateFilterDropdowns();
        renderMaster();
        document.getElementById("masterModal").close();
        await postToSheet({ action: "updateMasterDiagnosis", rowNum: masterEditState.rowNum, name, sl, ksm });
      } else {
        state.data.master.diagnoses.push({ name, sl, ksm });
        populateFilterDropdowns();
        renderMaster();
        document.getElementById("masterModal").close();
        await postToSheet({ action: "addMasterDiagnosis", name, sl, ksm });
      }
    } else {
      const role = type === "dpjp" ? "DPJP" : "Perawat PJ";
      const list = type === "dpjp" ? state.data.master.dpjps : state.data.master.nurses;
      const name = document.getElementById("mStaffName").value.trim();
      const wa = document.getElementById("mStaffWa").value.replace(/[^0-9]/g, "");
      if (masterEditState) {
        list[masterEditState.idx] = { rowNum: masterEditState.rowNum, name, wa };
        populateFilterDropdowns();
        renderMaster();
        document.getElementById("masterModal").close();
        await postToSheet({ action: "updateMasterStaff", role, rowNum: masterEditState.rowNum, name, wa });
      } else {
        list.push({ name, wa });
        populateFilterDropdowns();
        renderMaster();
        document.getElementById("masterModal").close();
        await postToSheet({ action: "addMasterStaff", role, name, wa });
      }
    }
  });

  loadInitialData();
});
