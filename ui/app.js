(function () {
  "use strict";

  const state = {
    view: "dashboard",
    bomTab: "NR4",
    globalSearch: "",
    invFilterCat: "",
    invFilterStatus: "",
    invFilterCrpa: "",
    txFilterType: "",
    txFilterCrpa: "",
    labelSelection: new Set(),
    labelLayout: "grid",
    dashboard: null,
    inventory: [],
    boms: [],
    coding: { categories: [], prefixes: [] },
    settings: { staff_users: ["ADMIN", "STAFF"], active_user: "ADMIN", lab_name: "Electronics Lab" },
    buildLogs: [],
  };

  const $ = (sel) => document.querySelector(sel);
  const esc = (v) =>
    String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function fmtNum(n) {
    const num = Number(n || 0);
    return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
  }

  function fmtCurrency(n) {
    return "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  }

  function fmtDateDMY(val) {
    const s = String(val || "").trim();
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}-${iso[2]}-${iso[1].slice(2)}`;
    return s;
  }

  function toast(msg, kind = "ok") {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = msg;
    $("#toastStack").appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  async function apiCall(url, opts = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`Server error (${res.status}): ${res.statusText || "Invalid response"}`);
    }
    if (!body.ok) throw new Error(body.error || "Request failed");
    return body.data;
  }

  function statusBadge(status) {
    if (status === "IN STOCK" || status === "OK" || status === "READY TO BUILD" || status === "RECEIVED") {
      return `<span class="badge badge-ok">${esc(status)}</span>`;
    }
    if (status === "LOW STOCK" || status === "ORDERED" || status === "DRAFT") {
      return `<span class="badge badge-warn">${esc(status)}</span>`;
    }
    return `<span class="badge badge-danger">${esc(status)}</span>`;
  }

  function openModal(title, html, onMount) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = html;
    $("#modalBackdrop").classList.remove("hidden");
    if (onMount) onMount($("#modalBody"));
  }

  function closeModal() {
    $("#modalBackdrop").classList.add("hidden");
    $("#modalBody").innerHTML = "";
  }

  async function refreshCore() {
    const [dash, inv, boms, coding, settings] = await Promise.all([
      apiCall("/api/dashboard"),
      apiCall("/api/inventory"),
      apiCall("/api/boms"),
      apiCall("/api/coding"),
      apiCall("/api/settings"),
    ]);
    state.dashboard = dash;
    state.inventory = inv;
    state.boms = boms;
    if (boms.length && !boms.some((b) => b.name === state.bomTab)) {
      state.bomTab = boms[0].name;
    }
    state.coding = coding;
    state.settings = settings;

    $("#navInvCount").textContent = inv.length;
    const shortPill = $("#navShortCount");
    if (dash.items_to_buy > 0) {
      shortPill.textContent = dash.items_to_buy;
      shortPill.classList.remove("hidden");
    } else {
      shortPill.classList.add("hidden");
    }

    $("#sidebarLabName").textContent = settings.lab_name || "Electronics Lab";
    const sel = $("#activeUserSelect");
    const users = settings.staff_users || ["ADMIN", "STAFF"];
    sel.innerHTML = users.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
    sel.value = settings.active_user || users[0] || "ADMIN";
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    const titles = {
      dashboard: "Dashboard",
      inventory: "Inventory Master",
      bom: "CRPA BOM & 1-Click Build",
      shortage: "Shortage & Purchase List",
      transactions: "Transactions Ledger (IN / OUT)",
      coding: "Item Coding System",
      labels: "Bin Labels",
      settings: "Import / Export & Database",
    };
    $("#pageTitle").textContent = titles[view] || "Lab Inventory";
    renderCurrentView();
  }

  async function renderCurrentView() {
    const area = $("#contentArea");
    if (state.view === "dashboard") renderDashboard(area);
    else if (state.view === "inventory") renderInventory(area);
    else if (state.view === "bom") await renderBom(area);
    else if (state.view === "shortage") await renderShortages(area);
    else if (state.view === "transactions") await renderTransactions(area);
    else if (state.view === "coding") renderCoding(area);
    else if (state.view === "labels") renderLabels(area);
    else if (state.view === "settings") await renderSettings(area);
  }

  /* ================= 1. DASHBOARD ================= */
  function renderDashboard(area) {
    const d = state.dashboard;
    if (!d) return;

    area.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Registered Items</div>
          <div class="kpi-value">${d.registered_items}</div>
          <div class="kpi-sub">${d.in_stock_items} In Stock</div>
        </div>
        <div class="kpi-card warn">
          <div class="kpi-label">Low Stock Alerts</div>
          <div class="kpi-value">${d.low_stock_items}</div>
          <div class="kpi-sub">At or below Min Stock</div>
        </div>
        <div class="kpi-card danger">
          <div class="kpi-label">Out of Stock</div>
          <div class="kpi-value">${d.out_of_stock_items}</div>
          <div class="kpi-sub">Immediate reorder needed</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Transactions</div>
          <div class="kpi-value">${d.total_in_tx} / ${d.total_out_tx}</div>
          <div class="kpi-sub">IN / OUT entries</div>
        </div>
        <div class="kpi-card ${d.items_to_buy > 0 ? "danger" : "ok"}">
          <div class="kpi-label">Planned Shortage</div>
          <div class="kpi-value">${d.items_to_buy}</div>
          <div class="kpi-sub">Items needing restock</div>
        </div>
      </div>

      <div class="card-head">
        <h3 class="card-title">CRPA / Product Build Status &amp; 1-Click Production Deduct</h3>
        <div style="display:flex; align-items:center; gap:10px;">
          <span class="muted">Change Planned Qty for shortages, or click "Build &amp; Deduct"</span>
          <button class="btn btn-sm btn-primary" id="btnDashNewBom">+ New BOM / Product</button>
        </div>
      </div>
      <div class="grid-3">
        ${d.crpa_status
          .map(
            (c) => `
          <div class="crpa-card">
            <div class="crpa-top">
              <div class="crpa-name">${esc(c.crpa)} CRPA</div>
              ${statusBadge(c.status)}
            </div>
            <div class="crpa-metrics">
              <div><div class="crpa-m-val">${c.bom_items}</div><div class="crpa-m-lbl">BOM Items</div></div>
              <div><div class="crpa-m-val">${c.max_buildable}</div><div class="crpa-m-lbl">Max Buildable</div></div>
              <div><div class="crpa-m-val" style="color:${c.items_short > 0 ? "var(--rose)" : "var(--emerald)"}">${c.items_short}</div><div class="crpa-m-lbl">Items Short</div></div>
            </div>
            <div class="crpa-actions">
              <label class="muted" style="font-size:12px;">Plan Qty:
                <input type="number" min="0" class="dash-plan-input" data-crpa="${esc(c.crpa)}" value="${c.planned_qty}" style="width:72px; margin-left:4px;" />
              </label>
              <div style="display:flex; gap:6px;">
                <button class="btn btn-sm btn-outline btn-open-bom" data-crpa="${esc(c.crpa)}">View BOM</button>
                <button class="btn btn-sm btn-primary btn-quick-build" data-crpa="${esc(c.crpa)}">Build &amp; Deduct</button>
              </div>
            </div>
          </div>
        `
          )
          .join("")}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">Stock Alerts (Out / Low Stock)</h3>
            <button class="btn btn-sm btn-outline" id="btnDashSeeAllAlerts">Open Inventory</button>
          </div>
          <div class="table-wrap" style="max-height:320px; overflow:auto;">
            <table>
              <thead><tr><th>Code</th><th>Item Name</th><th class="right">Stock</th><th class="right">Min</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${d.alerts
                  .map(
                    (a) => `
                  <tr>
                    <td class="mono">${esc(a.item_code)}</td>
                    <td>${esc(a.item_name)}</td>
                    <td class="right"><strong>${fmtNum(a.current_stock)}</strong> ${esc(a.unit)}</td>
                    <td class="right">${a.min_stock == null ? "-" : fmtNum(a.min_stock)}</td>
                    <td>${statusBadge(a.stock_status)}</td>
                    <td><button class="btn btn-sm btn-emerald btn-row-in" data-code="${esc(a.item_code)}">+IN</button></td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3 class="card-title">Recent Transactions</h3>
            <button class="btn btn-sm btn-outline" id="btnDashSeeAllTx">All Ledger</button>
          </div>
          <div class="table-wrap" style="max-height:320px; overflow:auto;">
            <table>
              <thead><tr><th>Date</th><th>Type</th><th>Code</th><th>Item</th><th class="right">Qty</th><th>CRPA / By</th></tr></thead>
              <tbody>
                ${d.recent_transactions
                  .map(
                    (t) => `
                  <tr>
                    <td class="mono">${esc(fmtDateDMY(t.tx_date))}</td>
                    <td><span class="badge ${t.tx_type === "IN" ? "badge-ok" : "badge-danger"}">${esc(t.tx_type)}</span></td>
                    <td class="mono">${esc(t.item_code)}</td>
                    <td>${esc(t.item_name || "")}</td>
                    <td class="right"><strong>${fmtNum(t.quantity)}</strong> ${esc(t.unit || "")}</td>
                    <td class="muted">${esc(t.crpa || "-")} ${t.entered_by ? "· " + esc(t.entered_by) : ""}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    area.querySelectorAll(".dash-plan-input").forEach((inp) => {
      inp.addEventListener("change", async () => {
        try {
          await apiCall(`/api/bom/${encodeURIComponent(inp.dataset.crpa)}/plan`, {
            method: "PUT",
            body: JSON.stringify({ planned_qty: Number(inp.value || 0) }),
          });
          await refreshCore();
          renderDashboard(area);
          toast(`${inp.dataset.crpa} planned qty updated`);
        } catch (e) {
          toast(e.message, "err");
        }
      });
    });

    area.querySelectorAll(".btn-open-bom").forEach((b) =>
      b.addEventListener("click", () => {
        state.bomTab = b.dataset.crpa;
        switchView("bom");
      })
    );
    area.querySelectorAll(".btn-quick-build").forEach((b) =>
      b.addEventListener("click", () => openBuildModal(b.dataset.crpa))
    );
    area.querySelectorAll(".btn-row-in").forEach((b) =>
      b.addEventListener("click", () => openTxModal("IN", b.dataset.code))
    );
    $("#btnDashSeeAllAlerts").addEventListener("click", () => {
      state.invFilterStatus = "ALERTS";
      switchView("inventory");
    });
    $("#btnDashSeeAllTx").addEventListener("click", () => switchView("transactions"));
    $("#btnDashNewBom").addEventListener("click", () => openCreateBomModal());
  }

  /* ================= 2. INVENTORY MASTER ================= */
  function getFilteredInventory() {
    const q = state.globalSearch.trim().toLowerCase();
    return state.inventory.filter((x) => {
      if (state.invFilterCat && x.category_code !== state.invFilterCat) return false;
      if (state.invFilterStatus === "ALERTS") {
        if (x.stock_status !== "LOW STOCK" && x.stock_status !== "OUT OF STOCK") return false;
      } else if (state.invFilterStatus && x.stock_status !== state.invFilterStatus) {
        return false;
      }
      if (state.invFilterCrpa) {
        const bq = x.bom_qtys && x.bom_qtys[state.invFilterCrpa];
        if (!(bq > 0)) return false;
      }
      if (q) {
        const hay = `${x.item_code} ${x.item_name} ${x.mfr_part_no} ${x.category_name} ${x.lab_location} ${x.remarks}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderInventory(area) {
    const rows = getFilteredInventory();
    area.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <select id="fInvCat">
            <option value="">All Categories (${state.coding.categories.length})</option>
            ${state.coding.categories.map((c) => `<option value="${esc(c.code)}">${esc(c.code)} — ${esc(c.name)}</option>`).join("")}
          </select>
          <select id="fInvStatus">
            <option value="">All Stock Status</option>
            <option value="ALERTS">Alerts (Low + Out)</option>
            <option value="IN STOCK">IN STOCK</option>
            <option value="LOW STOCK">LOW STOCK</option>
            <option value="OUT OF STOCK">OUT OF STOCK</option>
          </select>
          <select id="fInvCrpa">
            <option value="">All BOM Usage</option>
            ${state.boms.map((b) => `<option value="${esc(b.name)}">Used in ${esc(b.name)}</option>`).join("")}
          </select>
          <button class="btn btn-outline btn-sm" id="btnInvReset">Reset Filters</button>
          <span class="muted" style="margin-left:auto;">Showing <strong>${rows.length}</strong> of ${state.inventory.length} items</span>
          <button class="btn btn-primary btn-sm" id="btnInvAdd">+ Add New Item</button>
        </div>

        <div class="table-wrap" style="max-height: calc(100vh - 220px); overflow:auto;">
          <table>
            <thead>
              <tr>
                <th>Item Code</th>
                <th>Photo</th>
                <th>Item Name</th>
                <th>Category</th>
                <th>Mfr Part No.</th>
                <th>Unit</th>
                <th class="right">Open</th>
                <th class="right">IN</th>
                <th class="right">OUT</th>
                <th class="right">Current</th>
                <th class="right">Min</th>
                <th>Status</th>
                <th>Location</th>
                <th>Used In (BOM Qtys)</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (x) => `
                <tr>
                  <td class="mono"><strong>${esc(x.item_code)}</strong></td>
                  <td>
                    ${
                      x.photo_url
                        ? `<img class="item-thumb act-photo" data-code="${esc(x.item_code)}" src="${esc(x.photo_url)}" alt="${esc(x.item_name)}" title="Click to view / change photo" />`
                        : `<button type="button" class="item-thumb-add act-photo" data-code="${esc(x.item_code)}" title="Add photo">+Pic</button>`
                    }
                  </td>
                  <td>
                    <div>${esc(x.item_name)}</div>
                    ${x.remarks ? `<div class="muted" style="font-size:11px;">Note: ${esc(x.remarks)}</div>` : ""}
                  </td>
                  <td>${esc(x.category_name)}</td>
                  <td class="mono">${esc(x.mfr_part_no || "-")}</td>
                  <td>${esc(x.unit)}</td>
                  <td class="right">${fmtNum(x.opening_stock)}</td>
                  <td class="right">${fmtNum(x.total_in)}</td>
                  <td class="right">${fmtNum(x.total_out)}</td>
                  <td class="right"><strong>${fmtNum(x.current_stock)}</strong></td>
                  <td class="right">${x.min_stock == null ? "-" : fmtNum(x.min_stock)}</td>
                  <td>${statusBadge(x.stock_status)}</td>
                  <td>${esc(x.lab_location || "-")}</td>
                  <td>
                    <span class="muted">${esc(x.used_in)}</span>
                    ${
                      x.bom_qtys && Object.keys(x.bom_qtys).length
                        ? `<div class="mono" style="font-size:11px; color:var(--muted);">${Object.entries(x.bom_qtys)
                            .map(([bn, bq]) => `${esc(bn)}:${fmtNum(bq)}`)
                            .join(" · ")}</div>`
                        : ""
                    }
                  </td>
                  <td style="white-space:nowrap;">
                    <button class="btn btn-sm btn-emerald act-in" data-code="${esc(x.item_code)}" title="Stock IN">+IN</button>
                    <button class="btn btn-sm btn-rose act-out" data-code="${esc(x.item_code)}" title="Stock OUT">-OUT</button>
                    <button class="btn btn-sm btn-outline act-edit" data-code="${esc(x.item_code)}" title="Edit Item">Edit</button>
                    <button class="btn btn-sm btn-outline act-qr" data-code="${esc(x.item_code)}" title="Print Bin Label">Label</button>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $("#fInvCat").value = state.invFilterCat;
    $("#fInvStatus").value = state.invFilterStatus;
    $("#fInvCrpa").value = state.invFilterCrpa;

    $("#fInvCat").addEventListener("change", (e) => { state.invFilterCat = e.target.value; renderInventory(area); });
    $("#fInvStatus").addEventListener("change", (e) => { state.invFilterStatus = e.target.value; renderInventory(area); });
    $("#fInvCrpa").addEventListener("change", (e) => { state.invFilterCrpa = e.target.value; renderInventory(area); });
    $("#btnInvReset").addEventListener("click", () => {
      state.invFilterCat = ""; state.invFilterStatus = ""; state.invFilterCrpa = ""; state.globalSearch = "";
      $("#globalSearchInput").value = "";
      renderInventory(area);
    });
    $("#btnInvAdd").addEventListener("click", () => openItemModal(null));

    area.querySelectorAll(".act-in").forEach((b) => b.addEventListener("click", () => openTxModal("IN", b.dataset.code)));
    area.querySelectorAll(".act-out").forEach((b) => b.addEventListener("click", () => openTxModal("OUT", b.dataset.code)));
    area.querySelectorAll(".act-photo").forEach((b) => b.addEventListener("click", () => openPhotoModal(b.dataset.code)));
    area.querySelectorAll(".act-edit").forEach((b) => b.addEventListener("click", () => {
      const item = state.inventory.find((i) => i.item_code === b.dataset.code);
      openItemModal(item);
    }));
    area.querySelectorAll(".act-qr").forEach((b) => b.addEventListener("click", () => {
      state.labelSelection.clear();
      state.labelSelection.add(b.dataset.code);
      switchView("labels");
    }));
  }

  function readAndResizeImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        reject(new Error("Please choose a valid image file."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Failed to read image file."));
      reader.onload = () => {
        const rawUrl = String(reader.result || "");
        const img = new Image();
        img.onerror = () => resolve({ filename: file.name || "photo.jpg", data_url: rawUrl });
        img.onload = () => {
          const maxDim = 1200;
          if (img.width <= maxDim && img.height <= maxDim && rawUrl.length < 700000) {
            resolve({ filename: file.name || "photo.png", data_url: rawUrl });
            return;
          }
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve({ filename: "photo.jpg", data_url: canvas.toDataURL("image/jpeg", 0.86) });
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  function openPhotoModal(itemCode) {
    const item = state.inventory.find((i) => i.item_code === itemCode);
    if (!item) return;

    const renderPhotoBody = (curItem) => {
      openModal(
        `Item Photo — ${curItem.item_code}`,
        `
        <div style="display:flex; flex-direction:column; gap:12px;">
          <div>
            <div style="font-weight:700; font-size:15px;">${esc(curItem.item_name)}</div>
            <div class="muted" style="font-size:12px;">
              Mfr: ${esc(curItem.mfr_part_no || "-")} · Location: ${esc(curItem.lab_location || "-")} · Stock: <strong>${fmtNum(curItem.current_stock)} ${esc(curItem.unit)}</strong>
            </div>
          </div>
          ${
            curItem.photo_url
              ? `<img class="photo-lightbox-img" src="${esc(curItem.photo_url)}" alt="${esc(curItem.item_name)}" />`
              : `<div style="padding:36px 16px; border:1.5px dashed var(--border); border-radius:10px; text-align:center; background:var(--surface-2);" class="muted">
                  Abhi is item ki koi photo nahi lagi hai.<br/>Niche <strong>"Choose Photo"</strong> par click karein ya screenshot copy karke <strong>Ctrl+V</strong> paste karein.
                </div>`
          }
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <input type="file" id="pmFileInput" accept="image/*" class="hidden" />
            <button type="button" class="btn btn-primary" id="pmBtnPick">${curItem.photo_url ? "Change Photo" : "Choose Photo"}</button>
            <span class="muted" style="font-size:12px;">Tip: Screenshot / photo <strong>Ctrl+V</strong> se direct paste bhi kar sakte ho</span>
            ${curItem.photo_url ? `<button type="button" class="btn btn-rose" id="pmBtnRemove" style="margin-left:auto;">Remove Photo</button>` : ""}
          </div>
        </div>
        `,
        (root) => {
          const handleFile = async (file) => {
            try {
              const imgPayload = await readAndResizeImage(file);
              await apiCall(`/api/inventory/${encodeURIComponent(curItem.item_code)}/photo`, {
                method: "POST",
                body: JSON.stringify(imgPayload),
              });
              await refreshCore();
              renderCurrentView();
              const updated = state.inventory.find((i) => i.item_code === curItem.item_code);
              if (updated) renderPhotoBody(updated);
              toast(`Photo saved for ${curItem.item_code}`);
            } catch (err) {
              toast(err.message, "err");
            }
          };

          const picker = root.querySelector("#pmFileInput");
          root.querySelector("#pmBtnPick").addEventListener("click", () => picker.click());
          picker.addEventListener("change", () => {
            if (picker.files && picker.files[0]) handleFile(picker.files[0]);
          });

          const onPaste = (e) => {
            if ($("#modalBackdrop").classList.contains("hidden")) return;
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (const ci of items) {
              if (ci.type.startsWith("image/")) {
                const file = ci.getAsFile();
                if (file) {
                  e.preventDefault();
                  window.removeEventListener("paste", onPaste);
                  handleFile(file);
                  break;
                }
              }
            }
          };
          window.addEventListener("paste", onPaste, { once: false });
          const cleanObs = new MutationObserver(() => {
            if ($("#modalBackdrop").classList.contains("hidden")) {
              window.removeEventListener("paste", onPaste);
              cleanObs.disconnect();
            }
          });
          cleanObs.observe($("#modalBackdrop"), { attributes: true, attributeFilter: ["class"] });

          const remBtn = root.querySelector("#pmBtnRemove");
          if (remBtn) {
            remBtn.addEventListener("click", async () => {
              if (!confirm(`Remove photo from ${curItem.item_code}?`)) return;
              try {
                await apiCall(`/api/inventory/${encodeURIComponent(curItem.item_code)}/photo`, { method: "DELETE" });
                await refreshCore();
                renderCurrentView();
                const updated = state.inventory.find((i) => i.item_code === curItem.item_code);
                if (updated) renderPhotoBody(updated);
                toast(`Photo removed from ${curItem.item_code}`);
              } catch (err) {
                toast(err.message, "err");
              }
            });
          }
        }
      );
    };

    renderPhotoBody(item);
  }

  function openItemModal(item) {
    const isEdit = Boolean(item);
    const prefixes = state.coding.prefixes;
    openModal(
      isEdit ? `Edit Item — ${item.item_code}` : "Add New Lab Item",
      `
      <form id="itemForm">
        <div class="form-grid">
          ${
            !isEdit
              ? `
          <div class="form-field">
            <label>Select Prefix (auto-picks Next Code)</label>
            <select id="fPrefixPick">
              ${prefixes.map((p) => `<option value="${esc(p.prefix)}" data-next="${esc(p.next_code)}" data-cat="${esc(p.cat_code)}">${esc(p.prefix)} — ${esc(p.description)} (Next: ${esc(p.next_code)})</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Item Code *</label>
            <input type="text" id="fItemCode" class="mono" required value="${esc(prefixes[0] ? prefixes[0].next_code : "")}" />
          </div>
          `
              : `
          <div class="form-field">
            <label>Category</label>
            <select id="fItemCat">
              ${state.coding.categories.map((c) => `<option value="${esc(c.code)}" ${item.category_code === c.code ? "selected" : ""}>${esc(c.code)} — ${esc(c.name)}</option>`).join("")}
            </select>
          </div>
          `
          }
          <div class="form-field full">
            <label>Item Name *</label>
            <input type="text" id="fItemName" required value="${esc(item ? item.item_name : "")}" />
          </div>
          <div class="form-field">
            <label>Mfr Part No.</label>
            <input type="text" id="fMfr" value="${esc(item ? item.mfr_part_no : "")}" />
          </div>
          <div class="form-field">
            <label>Unit</label>
            <select id="fUnit">
              ${["PCS", "SHEET", "PACK", "Meter", "SET", "ROLL", "KG", "BOX"].map((u) => `<option value="${u}" ${item && item.unit === u ? "selected" : ""}>${u}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Opening Stock</label>
            <input type="number" step="any" id="fOpening" value="${item ? item.opening_stock : 0}" />
          </div>
          <div class="form-field">
            <label>Minimum Stock (Alert threshold)</label>
            <input type="number" step="any" id="fMinStock" placeholder="Blank = no min alert" value="${item && item.min_stock != null ? item.min_stock : ""}" />
          </div>
          <div class="form-field">
            <label>Lab Location (Bin / Rack)</label>
            <input type="text" id="fLocation" placeholder="e.g. Rack-A2 / Drawer-4" value="${esc(item ? item.lab_location : "")}" />
          </div>
          <div class="form-field">
            <label>Unit Price (₹)</label>
            <input type="number" step="any" id="fPrice" value="${item ? item.unit_price : 0}" />
          </div>
          <div class="form-field full" style="background:var(--surface-2); padding:10px; border-radius:8px;">
            <label style="margin-bottom:6px;">BOM Qty per 1 Unit (0 if not used)</label>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:10px;">
              ${state.boms
                .map((b) => {
                  const val = item && item.bom_qtys ? (item.bom_qtys[b.name] || 0) : 0;
                  return `<div><label style="font-size:11px;">Qty per ${esc(b.name)}</label><input type="number" step="any" min="0" class="item-bom-qty" data-bom="${esc(b.name)}" style="width:100%;" value="${val}" /></div>`;
                })
                .join("")}
            </div>
          </div>
          <div class="form-field full">
            <label>Remarks</label>
            <input type="text" id="fRemarks" value="${esc(item ? item.remarks : "")}" />
          </div>
          <div class="form-field full">
            <label>Item Photo (Optional — File choose ya Ctrl+V paste karein)</label>
            <div class="photo-drop-box">
              <div class="photo-preview-box" id="fPhotoPreview">
                ${item && item.photo_url ? `<img src="${esc(item.photo_url)}" alt="Item Photo" />` : `No Photo`}
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; flex:1;">
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <input type="file" id="fPhotoFile" accept="image/*" class="hidden" />
                  <button type="button" class="btn btn-sm btn-outline" id="btnPickPhoto">Choose Photo</button>
                  <button type="button" class="btn btn-sm btn-outline ${(item && item.photo_url) ? "" : "hidden"}" id="btnClearPhoto" style="color:var(--rose);">Remove Photo</button>
                </div>
                <span class="muted" style="font-size:11.5px;">JPG, PNG, WEBP supported. Screenshot copy karke yahan Ctrl+V bhi kar sakte ho.</span>
              </div>
            </div>
          </div>
        </div>
        <div class="form-actions">
          ${isEdit ? `<button type="button" class="btn btn-rose" id="btnRetireItem" style="margin-right:auto;">Retire Item</button>` : ""}
          <button type="button" class="btn btn-outline" id="btnCancelModal">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Save Changes" : "Create Item"}</button>
        </div>
      </form>
      `,
      (root) => {
        let pendingPhoto = null; // null = keep existing, "" = remove, {filename, data_url} = upload new
        const previewBox = root.querySelector("#fPhotoPreview");
        const photoFile = root.querySelector("#fPhotoFile");
        const btnClearPhoto = root.querySelector("#btnClearPhoto");

        const setSelectedPhoto = async (file) => {
          try {
            pendingPhoto = await readAndResizeImage(file);
            previewBox.innerHTML = `<img src="${pendingPhoto.data_url}" alt="Preview" />`;
            btnClearPhoto.classList.remove("hidden");
          } catch (err) {
            toast(err.message, "err");
          }
        };

        root.querySelector("#btnPickPhoto").addEventListener("click", () => photoFile.click());
        photoFile.addEventListener("change", () => {
          if (photoFile.files && photoFile.files[0]) setSelectedPhoto(photoFile.files[0]);
        });
        btnClearPhoto.addEventListener("click", () => {
          pendingPhoto = "";
          photoFile.value = "";
          previewBox.innerHTML = "No Photo";
          btnClearPhoto.classList.add("hidden");
        });

        const onModalPaste = (e) => {
          if ($("#modalBackdrop").classList.contains("hidden")) return;
          const items = e.clipboardData && e.clipboardData.items;
          if (!items) return;
          for (const ci of items) {
            if (ci.type.startsWith("image/")) {
              const file = ci.getAsFile();
              if (file) {
                e.preventDefault();
                setSelectedPhoto(file);
                break;
              }
            }
          }
        };
        window.addEventListener("paste", onModalPaste);
        const modalObs = new MutationObserver(() => {
          if ($("#modalBackdrop").classList.contains("hidden")) {
            window.removeEventListener("paste", onModalPaste);
            modalObs.disconnect();
          }
        });
        modalObs.observe($("#modalBackdrop"), { attributes: true, attributeFilter: ["class"] });

        if (!isEdit) {
          const pick = root.querySelector("#fPrefixPick");
          pick.addEventListener("change", () => {
            const opt = pick.options[pick.selectedIndex];
            root.querySelector("#fItemCode").value = opt.dataset.next || "";
          });
        } else {
          root.querySelector("#btnRetireItem").addEventListener("click", async () => {
            if (!confirm(`Retire ${item.item_code}? Its code will never be reused (per Coding Rules).`)) return;
            try {
              await apiCall(`/api/inventory/${encodeURIComponent(item.item_code)}`, { method: "DELETE" });
              closeModal();
              await refreshCore();
              renderCurrentView();
              toast(`Retired ${item.item_code}`);
            } catch (e) {
              toast(e.message, "err");
            }
          });
        }
        root.querySelector("#btnCancelModal").addEventListener("click", closeModal);
        root.querySelector("#itemForm").addEventListener("submit", async (e) => {
          e.preventDefault();
          const minVal = root.querySelector("#fMinStock").value.trim();
          const bomQtys = {};
          root.querySelectorAll(".item-bom-qty").forEach((inp) => {
            bomQtys[inp.dataset.bom] = Number(inp.value || 0);
          });
          const payload = {
            item_name: root.querySelector("#fItemName").value.trim(),
            mfr_part_no: root.querySelector("#fMfr").value.trim(),
            unit: root.querySelector("#fUnit").value,
            opening_stock: Number(root.querySelector("#fOpening").value || 0),
            min_stock: minVal === "" ? null : Number(minVal),
            lab_location: root.querySelector("#fLocation").value.trim(),
            unit_price: Number(root.querySelector("#fPrice").value || 0),
            remarks: root.querySelector("#fRemarks").value.trim(),
            bom_qtys: bomQtys,
          };
          try {
            let targetCode = "";
            if (isEdit) {
              targetCode = item.item_code;
              payload.category_code = root.querySelector("#fItemCat").value;
              await apiCall(`/api/inventory/${encodeURIComponent(item.item_code)}`, {
                method: "PUT",
                body: JSON.stringify(payload),
              });
              toast(`Updated ${item.item_code}`);
            } else {
              const code = root.querySelector("#fItemCode").value.trim().toUpperCase();
              targetCode = code;
              payload.item_code = code;
              payload.category_code = code.split("-")[0];
              await apiCall("/api/inventory", {
                method: "POST",
                body: JSON.stringify(payload),
              });
              toast(`Created ${code}`);
            }
            if (pendingPhoto === "" && isEdit) {
              await apiCall(`/api/inventory/${encodeURIComponent(targetCode)}/photo`, { method: "DELETE" });
            } else if (pendingPhoto && typeof pendingPhoto === "object") {
              await apiCall(`/api/inventory/${encodeURIComponent(targetCode)}/photo`, {
                method: "POST",
                body: JSON.stringify(pendingPhoto),
              });
            }
            closeModal();
            await refreshCore();
            renderCurrentView();
          } catch (err) {
            toast(err.message, "err");
          }
        });
      }
    );
  }

  /* ================= 3. CRPA BOM & 1-CLICK BUILD ================= */
  async function renderBom(area) {
    if (!state.boms.length) {
      area.innerHTML = `<div class="card"><div class="card-head"><h3 class="card-title">No BOMs Yet</h3><button class="btn btn-primary" id="btnCreateBomTop">+ New BOM / Product</button></div><p class="muted">Create your first CRPA / product BOM to get started.</p></div>`;
      $("#btnCreateBomTop").addEventListener("click", () => openCreateBomModal());
      return;
    }
    if (!state.boms.some((b) => b.name === state.bomTab)) {
      state.bomTab = state.boms[0].name;
    }
    const [bom, logs] = await Promise.all([
      apiCall(`/api/bom/${encodeURIComponent(state.bomTab)}`),
      apiCall("/api/build-logs"),
    ]);
    state.buildLogs = logs;

    area.innerHTML = `
      <div class="tabs no-print" style="align-items:center;">
        ${state.boms
          .map((b) => `<button class="tab-btn ${state.bomTab === b.name ? "active" : ""}" data-tab="${esc(b.name)}">BOM — ${esc(b.name)} (${b.bom_items})</button>`)
          .join("")}
        <button class="btn btn-primary btn-sm" id="btnCreateBomTab" style="margin-left:auto;">+ New BOM / Product</button>
      </div>

      <div class="kpi-grid no-print">
        <div class="kpi-card">
          <div class="kpi-label">Planned Qty (${esc(bom.crpa)})</div>
          <div style="display:flex; align-items:center; gap:8px; margin-top:6px;">
            <input type="number" min="0" id="bomPlanQtyInput" value="${bom.planned_qty}" style="width:95px; font-size:16px; font-weight:700;" />
            <button class="btn btn-sm btn-primary" id="btnSaveBomPlan">Update Plan</button>
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total BOM Items</div>
          <div class="kpi-value">${bom.total_bom_items}</div>
        </div>
        <div class="kpi-card ${bom.max_buildable > 0 ? "ok" : "warn"}">
          <div class="kpi-label">Max Buildable (from stock)</div>
          <div class="kpi-value">${bom.max_buildable}</div>
        </div>
        <div class="kpi-card ${bom.items_short > 0 ? "danger" : "ok"}">
          <div class="kpi-label">Status</div>
          <div style="margin-top:8px;">${statusBadge(bom.status)} <span class="muted">(${bom.items_short} short)</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">1-Click Production &amp; Print</div>
          <div style="display:flex; gap:6px; margin-top:6px;">
            <button class="btn btn-primary" id="btnBomDeduct" style="flex:1;">Build &amp; Deduct ${esc(bom.crpa)}</button>
            <button class="btn btn-outline" id="btnPrintBom" title="Print this BOM">&#128424; Print BOM</button>
          </div>
        </div>
      </div>

      <div class="print-only" style="margin-bottom:12px; border-bottom:2px solid #0f172a; padding-bottom:8px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-end;">
          <div>
            <h2 style="margin:0; font-size:18px;">${esc(state.settings.lab_name || "Electronics Lab")} — ${esc(bom.crpa)} Bill of Materials</h2>
            ${bom.description ? `<div style="font-size:12px; color:#475569;">${esc(bom.description)}</div>` : ""}
          </div>
          <div style="text-align:right; font-size:11.5px; color:#334155;">
            <div>Total Items: <strong>${bom.total_bom_items}</strong> · Planned Qty: <strong>${bom.planned_qty}</strong> · Max Buildable: <strong>${bom.max_buildable}</strong></div>
            <div>Printed: ${new Date().toLocaleDateString()}</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head no-print">
          <div>
            <h3 class="card-title">${esc(bom.crpa)} Bill of Materials</h3>
            ${bom.description ? `<div class="muted" style="font-size:12px;">${esc(bom.description)}</div>` : ""}
          </div>
          <div style="display:flex; gap:8px; align-items:center;">
            <button class="btn btn-sm btn-emerald" id="btnAddBomItem">+ Add / Edit BOM Item</button>
            <button class="btn btn-sm btn-outline" id="btnDeleteBom" style="color:var(--rose);">Delete BOM</button>
          </div>
        </div>
        ${
          bom.items.length === 0
            ? `<div style="padding:18px; background:var(--surface-2); border-radius:8px;">Abhi is BOM me koi item nahi hai. Upar <strong>"+ Add / Edit BOM Item"</strong> par click karke inventory se items jodein.</div>`
            : `
            <div class="table-wrap" style="max-height: 460px; overflow:auto;">
              <table>
                <thead>
                  <tr>
                    <th>Sr</th>
                    <th>Item Code</th>
                    <th>Item Name</th>
                    <th>Category</th>
                    <th>Unit</th>
                    <th class="right">Qty / 1 ${esc(bom.crpa)}</th>
                    <th class="right">Required</th>
                    <th class="right">Current Stock</th>
                    <th class="right">Shortage</th>
                    <th class="right">Can Make</th>
                    <th>Status</th>
                    <th>Location</th>
                    <th class="no-print">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${bom.items
                    .map(
                      (b) => `
                    <tr>
                      <td>${b.sr}</td>
                      <td class="mono"><strong>${esc(b.item_code)}</strong></td>
                      <td>
                        <div style="display:flex; align-items:center; gap:8px;">
                          ${b.photo_url ? `<img class="item-thumb-sm act-bom-photo no-print" data-code="${esc(b.item_code)}" src="${esc(b.photo_url)}" alt="" title="View photo" />` : ""}
                          <span>${esc(b.item_name)}</span>
                        </div>
                      </td>
                      <td>${esc(b.category_name)}</td>
                      <td>${esc(b.unit)}</td>
                      <td class="right">
                        <input type="number" step="any" min="0" class="bom-inline-qty no-print" data-code="${esc(b.item_code)}" value="${b.qty_per_unit}" style="width:68px; text-align:right; padding:3px 6px; font-weight:700;" />
                        <span class="print-only-inline">${fmtNum(b.qty_per_unit)}</span>
                      </td>
                      <td class="right">${fmtNum(b.required_total)}</td>
                      <td class="right"><strong>${fmtNum(b.current_stock)}</strong></td>
                      <td class="right" style="color:${b.shortage > 0 ? "var(--rose)" : "inherit"}; font-weight:${b.shortage > 0 ? "700" : "400"};">${fmtNum(b.shortage)}</td>
                      <td class="right">${b.can_make}</td>
                      <td>${statusBadge(b.status)}</td>
                      <td>${esc(b.lab_location || "-")}</td>
                      <td class="no-print"><button class="btn btn-sm btn-outline btn-rem-bom-item" data-code="${esc(b.item_code)}" title="Remove from BOM">&times;</button></td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
            `
        }
      </div>

      <div class="card no-print">
        <div class="card-head"><h3 class="card-title">1-Click Build History</h3></div>
        ${
          logs.length === 0
            ? `<div class="muted">No 1-Click CRPA builds logged yet.</div>`
            : `<div class="table-wrap"><table><thead><tr><th>Date/Time</th><th>CRPA</th><th>Qty Built</th><th>Built By</th><th>Notes</th><th>Action</th></tr></thead><tbody>
              ${logs.map((l) => `<tr><td class="mono">${esc(l.created_at)}</td><td><strong>${esc(l.crpa)}</strong></td><td>${l.qty_built}</td><td>${esc(l.built_by || "-")}</td><td>${esc(l.notes || "-")}</td><td><button class="btn btn-sm btn-rose btn-del-build" data-id="${l.id}" data-crpa="${esc(l.crpa)}" data-qty="${l.qty_built}" data-tx="${l.tx_count || 0}">Undo / Remove</button></td></tr>`).join("")}
              </tbody></table></div>`
        }
      </div>
    `;

    area.querySelectorAll(".tab-btn").forEach((b) =>
      b.addEventListener("click", () => {
        state.bomTab = b.dataset.tab;
        renderBom(area);
      })
    );
    $("#btnCreateBomTab").addEventListener("click", () => openCreateBomModal());
    $("#btnAddBomItem").addEventListener("click", () => openAddBomItemModal(state.bomTab));
    $("#btnDeleteBom").addEventListener("click", async () => {
      if (!confirm(`Delete BOM "${state.bomTab}"? Inventory items safe rahenge, sirf ye BOM template hatega.`)) return;
      try {
        await apiCall(`/api/boms/${encodeURIComponent(state.bomTab)}`, { method: "DELETE" });
        await refreshCore();
        renderBom(area);
        toast(`Deleted BOM ${state.bomTab}`);
      } catch (e) {
        toast(e.message, "err");
      }
    });
    area.querySelectorAll(".bom-inline-qty").forEach((inp) =>
      inp.addEventListener("change", async () => {
        try {
          await apiCall(`/api/bom/${encodeURIComponent(state.bomTab)}/items`, {
            method: "PUT",
            body: JSON.stringify({ item_code: inp.dataset.code, qty_per_unit: Number(inp.value || 0) }),
          });
          await refreshCore();
          renderBom(area);
          toast(`Updated ${inp.dataset.code} qty in ${state.bomTab}`);
        } catch (e) {
          toast(e.message, "err");
        }
      })
    );
    area.querySelectorAll(".btn-rem-bom-item").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try {
          await apiCall(`/api/bom/${encodeURIComponent(state.bomTab)}/items`, {
            method: "PUT",
            body: JSON.stringify({ item_code: btn.dataset.code, qty_per_unit: 0 }),
          });
          await refreshCore();
          renderBom(area);
          toast(`Removed ${btn.dataset.code} from ${state.bomTab}`);
        } catch (e) {
          toast(e.message, "err");
        }
      })
    );
    $("#btnSaveBomPlan").addEventListener("click", async () => {
      try {
        await apiCall(`/api/bom/${encodeURIComponent(state.bomTab)}/plan`, {
          method: "PUT",
          body: JSON.stringify({ planned_qty: Number($("#bomPlanQtyInput").value || 0) }),
        });
        await refreshCore();
        renderBom(area);
        toast(`Saved ${state.bomTab} plan`);
      } catch (e) {
        toast(e.message, "err");
      }
    });
    $("#btnBomDeduct").addEventListener("click", () => openBuildModal(state.bomTab));
    $("#btnPrintBom").addEventListener("click", () => window.print());
    area.querySelectorAll(".act-bom-photo").forEach((img) =>
      img.addEventListener("click", () => openPhotoModal(img.dataset.code))
    );
    area.querySelectorAll(".btn-del-build").forEach((b) =>
      b.addEventListener("click", async () => {
        const msg = `Remove 1-Click Build (${b.dataset.qty}x ${b.dataset.crpa})? Iske saare ${b.dataset.tx} OUT transaction(s) delete ho jayenge aur stock wapas pehle jaisa ho jayega.`;
        if (!confirm(msg)) return;
        try {
          const res = await apiCall(`/api/build-logs/${b.dataset.id}`, { method: "DELETE" });
          await refreshCore();
          renderBom(area);
          toast(`Removed build (${res.qty_built}x ${res.crpa}, ${res.transactions_deleted} tx restored)`);
        } catch (e) {
          toast(e.message, "err");
        }
      })
    );
  }

  function openCreateBomModal() {
    openModal(
      "Create New Product / BOM",
      `
      <form id="createBomForm">
        <div class="form-grid">
          <div class="form-field">
            <label>BOM / Product Name *</label>
            <input type="text" id="nbName" required placeholder="e.g. NR12, NR16, Gimbal-V2" />
          </div>
          <div class="form-field">
            <label>Clone Items From (Optional)</label>
            <select id="nbClone">
              <option value="">-- Start Empty --</option>
              ${state.boms.map((b) => `<option value="${esc(b.name)}">Copy from ${esc(b.name)} (${b.bom_items} items)</option>`).join("")}
            </select>
          </div>
          <div class="form-field full">
            <label>Description / Notes</label>
            <input type="text" id="nbDesc" placeholder="e.g. 12-Channel CRPA Assembly" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="nbCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create BOM</button>
        </div>
      </form>
      `,
      (root) => {
        root.querySelector("#nbCancel").addEventListener("click", closeModal);
        root.querySelector("#createBomForm").addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            const created = await apiCall("/api/boms", {
              method: "POST",
              body: JSON.stringify({
                name: root.querySelector("#nbName").value.trim(),
                description: root.querySelector("#nbDesc").value.trim(),
                clone_from: root.querySelector("#nbClone").value,
              }),
            });
            closeModal();
            state.bomTab = created.name;
            await refreshCore();
            switchView("bom");
            toast(`Created BOM "${created.name}"`);
          } catch (err) {
            toast(err.message, "err");
          }
        });
      }
    );
  }

  function openAddBomItemModal(bomName) {
    openModal(
      `Add / Update Item in ${bomName} BOM`,
      `
      <form id="addBomItemForm">
        <div class="form-grid">
          <div class="form-field full">
            <label>Select Inventory Item *</label>
            <select id="abiCode" required>
              ${state.inventory
                .map((i) => {
                  const curQ = i.bom_qtys && i.bom_qtys[bomName] ? ` [Currently: ${fmtNum(i.bom_qtys[bomName])}]` : "";
                  return `<option value="${esc(i.item_code)}">${esc(i.item_code)} — ${esc(i.item_name)} (Stock: ${fmtNum(i.current_stock)} ${esc(i.unit)})${curQ}</option>`;
                })
                .join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Qty per 1 ${esc(bomName)} * (0 to remove)</label>
            <input type="number" step="any" min="0" id="abiQty" required value="1" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="abiCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save to ${esc(bomName)} BOM</button>
        </div>
      </form>
      `,
      (root) => {
        const syncQty = () => {
          const code = root.querySelector("#abiCode").value;
          const it = state.inventory.find((x) => x.item_code === code);
          const cur = it && it.bom_qtys ? (it.bom_qtys[bomName] || 1) : 1;
          root.querySelector("#abiQty").value = cur;
        };
        syncQty();
        root.querySelector("#abiCode").addEventListener("change", syncQty);
        root.querySelector("#abiCancel").addEventListener("click", closeModal);
        root.querySelector("#addBomItemForm").addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            await apiCall(`/api/bom/${encodeURIComponent(bomName)}/items`, {
              method: "PUT",
              body: JSON.stringify({
                item_code: root.querySelector("#abiCode").value,
                qty_per_unit: Number(root.querySelector("#abiQty").value || 0),
              }),
            });
            closeModal();
            await refreshCore();
            renderCurrentView();
            toast(`Updated ${bomName} BOM`);
          } catch (err) {
            toast(err.message, "err");
          }
        });
      }
    );
  }

  async function openBuildModal(crpa) {
    let bom;
    try {
      bom = await apiCall(`/api/bom/${encodeURIComponent(crpa)}`);
    } catch (e) {
      toast(e.message, "err");
      return;
    }
    const defaultQty = Math.max(1, bom.planned_qty || 1);
    openModal(
      `1-Click Build & Deduct — ${crpa} CRPA`,
      `
      <p class="muted" style="margin-top:0;">
        This will automatically log <strong>${bom.total_bom_items} OUT transactions</strong> for all BOM components of <strong>${esc(crpa)}</strong>.
        Max buildable from current stock: <strong>${bom.max_buildable}</strong>.
      </p>
      <form id="buildForm">
        <div class="form-grid">
          <div class="form-field">
            <label>Units Built (${esc(crpa)}) *</label>
            <input type="number" min="1" id="bQty" required value="${defaultQty}" />
          </div>
          <div class="form-field">
            <label>Built / Entered By</label>
            <input type="text" id="bUser" value="${esc(state.settings.active_user || "ADMIN")}" />
          </div>
          <div class="form-field full">
            <label>Batch / Serial / Notes</label>
            <input type="text" id="bNotes" placeholder="e.g. Assembly Batch #12 / Serial 001-005" />
          </div>
          <div class="form-field full">
            <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
              <input type="checkbox" id="bAllowNeg" />
              Allow deduction even if some item stock goes negative
            </label>
          </div>
        </div>
        <div id="buildPreview" class="table-wrap" style="max-height:240px; overflow:auto; margin-top:12px;"></div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="bCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Confirm Build &amp; Deduct Stock</button>
        </div>
      </form>
      `,
      (root) => {
        const renderPrev = () => {
          const q = Math.max(1, Number(root.querySelector("#bQty").value || 1));
          root.querySelector("#buildPreview").innerHTML = `
            <table>
              <thead><tr><th>Code</th><th>Item</th><th class="right">Deduct</th><th class="right">In Stock</th><th>Check</th></tr></thead>
              <tbody>
                ${bom.items
                  .map((i) => {
                    const need = q * i.qty_per_unit;
                    const ok = i.current_stock >= need;
                    return `<tr>
                      <td class="mono">${esc(i.item_code)}</td>
                      <td>${esc(i.item_name)}</td>
                      <td class="right"><strong>-${fmtNum(need)}</strong> ${esc(i.unit)}</td>
                      <td class="right">${fmtNum(i.current_stock)}</td>
                      <td>${ok ? `<span class="badge badge-ok">OK</span>` : `<span class="badge badge-danger">SHORT (${fmtNum(need - i.current_stock)})</span>`}</td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          `;
        };
        renderPrev();
        root.querySelector("#bQty").addEventListener("input", renderPrev);
        root.querySelector("#bCancel").addEventListener("click", closeModal);
        root.querySelector("#buildForm").addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            const res = await apiCall(`/api/bom/${encodeURIComponent(crpa)}/build`, {
              method: "POST",
              body: JSON.stringify({
                qty_built: Number(root.querySelector("#bQty").value || 1),
                built_by: root.querySelector("#bUser").value.trim(),
                notes: root.querySelector("#bNotes").value.trim(),
                allow_negative: root.querySelector("#bAllowNeg").checked,
              }),
            });
            closeModal();
            await refreshCore();
            renderCurrentView();
            toast(`Built ${res.qty_built}x ${res.crpa} — ${res.transactions_created} OUT entries logged`);
          } catch (err) {
            toast(err.message, "err");
          }
        });
      }
    );
  }

  /* ================= 4. SHORTAGE & PURCHASE LIST ================= */
  async function renderShortages(area) {
    const shortages = await apiCall("/api/shortages");
    const lowAlerts = state.inventory.filter((x) => x.stock_status !== "IN STOCK");
    const totalEst = shortages.reduce((acc, x) => acc + Number(x.est_cost || 0), 0);

    area.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">Planned CRPA Build Shortages</h3>
            <div class="muted">Combined shortages across NR4, NR4+4, and NR8 planned quantities</div>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-outline btn-sm" id="btnExportShortCsv">&#8681; Export CSV</button>
          </div>
        </div>
        ${
          shortages.length === 0
            ? `<div style="padding:18px; background:var(--surface-2); border-radius:8px;">No shortages for current planned build quantities. Set Planned Qty in <strong>Dashboard</strong> or <strong>CRPA BOM</strong> to see required purchases.</div>`
            : `
            <div class="table-wrap">
              <table>
                <thead><tr><th>Sr</th><th>Code</th><th>Item Name</th><th>Unit</th><th class="right">Stock</th><th class="right">Required</th><th class="right">Shortage</th><th>Used In</th><th class="right">Est Cost</th></tr></thead>
                <tbody>
                  ${shortages
                    .map(
                      (s) => `
                    <tr>
                      <td>${s.sr}</td>
                      <td class="mono">${esc(s.item_code)}</td>
                      <td>${esc(s.item_name)}</td>
                      <td>${esc(s.unit)}</td>
                      <td class="right">${fmtNum(s.current_stock)}</td>
                      <td class="right">${fmtNum(s.total_required)}</td>
                      <td class="right" style="color:var(--rose); font-weight:800;">${fmtNum(s.shortage)}</td>
                      <td>${esc(s.used_in)}</td>
                      <td class="right">${fmtCurrency(s.est_cost)}</td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
            <div class="right" style="margin-top:10px; font-weight:700;">Total Estimated Cost: ${fmtCurrency(totalEst)}</div>
            `
        }
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">General Lab Reorder Suggestions (${lowAlerts.length} Low / Out of Stock)</h3>
            <div class="muted">Items currently below Minimum Stock or Out of Stock regardless of build plan</div>
          </div>
        </div>
        <div class="table-wrap" style="max-height:360px; overflow:auto;">
          <table>
            <thead><tr><th>Code</th><th>Item Name</th><th>Status</th><th class="right">Current</th><th class="right">Min Stock</th><th class="right">Suggested Order</th><th>Used In</th></tr></thead>
            <tbody>
              ${lowAlerts
                .map((x) => {
                  const sugg = Math.max((x.min_stock || 5) - x.current_stock, 1);
                  return `<tr>
                    <td class="mono">${esc(x.item_code)}</td>
                    <td>${esc(x.item_name)}</td>
                    <td>${statusBadge(x.stock_status)}</td>
                    <td class="right">${fmtNum(x.current_stock)} ${esc(x.unit)}</td>
                    <td class="right">${x.min_stock == null ? "-" : fmtNum(x.min_stock)}</td>
                    <td class="right"><strong>${fmtNum(sugg)}</strong></td>
                    <td>${esc(x.used_in)}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $("#btnExportShortCsv").addEventListener("click", () => exportCsv("shortages"));
  }

  /* ================= 5. TRANSACTIONS LEDGER ================= */
  async function renderTransactions(area) {
    const params = new URLSearchParams();
    if (state.txFilterType) params.set("type", state.txFilterType);
    if (state.txFilterCrpa) params.set("crpa", state.txFilterCrpa);
    if (state.globalSearch.trim()) params.set("search", state.globalSearch.trim());
    const txs = await apiCall(`/api/transactions?${params.toString()}`);

    area.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <select id="fTxType">
            <option value="">All Types (IN + OUT)</option>
            <option value="IN">IN Only</option>
            <option value="OUT">OUT Only</option>
          </select>
          <select id="fTxCrpa">
            <option value="">All CRPA / BOM</option>
            ${state.boms.map((b) => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join("")}
            <option value="General">General</option>
          </select>
          <span class="muted" style="margin-left:auto;">${txs.length} transaction(s)</span>
          <button class="btn btn-emerald btn-sm" id="btnTxNewIn">+ Stock IN</button>
          <button class="btn btn-rose btn-sm" id="btnTxNewOut">- Stock OUT</button>
          <button class="btn btn-outline btn-sm" id="btnTxCsv">&#8681; CSV</button>
        </div>

        <div class="table-wrap" style="max-height: calc(100vh - 220px); overflow:auto;">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Item Code</th>
                <th>Item Name</th>
                <th class="right">Qty</th>
                <th>Unit</th>
                <th>CRPA</th>
                <th>Received From / Issued To</th>
                <th>Purpose / Remarks</th>
                <th>Entered By</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${txs
                .map(
                  (t) => `
                <tr>
                  <td class="mono">${esc(fmtDateDMY(t.tx_date))}</td>
                  <td><span class="badge ${t.tx_type === "IN" ? "badge-ok" : "badge-danger"}">${esc(t.tx_type)}</span></td>
                  <td class="mono">${esc(t.item_code)}</td>
                  <td>${esc(t.item_name || "")}</td>
                  <td class="right"><strong>${fmtNum(t.quantity)}</strong></td>
                  <td>${esc(t.unit || "")}</td>
                  <td>${esc(t.crpa || "-")}</td>
                  <td>${esc(t.party || "-")}</td>
                  <td>${esc(t.purpose || "-")}</td>
                  <td>${esc(t.entered_by || "-")}</td>
                  <td style="white-space:nowrap;">
                    ${t.build_log_id ? `<button class="btn btn-sm btn-outline btn-undo-build" data-build-id="${t.build_log_id}" title="Remove entire 1-Click Build #${t.build_log_id} & restore all items" style="margin-right:4px;">Undo Build</button>` : ""}
                    <button class="btn btn-sm btn-outline btn-del-tx" data-id="${t.id}" title="Delete transaction">&times;</button>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $("#fTxType").value = state.txFilterType;
    $("#fTxCrpa").value = state.txFilterCrpa;
    $("#fTxType").addEventListener("change", (e) => { state.txFilterType = e.target.value; renderTransactions(area); });
    $("#fTxCrpa").addEventListener("change", (e) => { state.txFilterCrpa = e.target.value; renderTransactions(area); });
    $("#btnTxNewIn").addEventListener("click", () => openTxModal("IN"));
    $("#btnTxNewOut").addEventListener("click", () => openTxModal("OUT"));
    $("#btnTxCsv").addEventListener("click", () => exportCsv("transactions"));

    area.querySelectorAll(".btn-del-tx").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("Delete this transaction? Stock totals will recalculate automatically.")) return;
        try {
          await apiCall(`/api/transactions/${b.dataset.id}`, { method: "DELETE" });
          await refreshCore();
          renderTransactions(area);
          toast("Transaction deleted");
        } catch (e) {
          toast(e.message, "err");
        }
      })
    );
    area.querySelectorAll(".btn-undo-build").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm(`Undo/Remove entire 1-Click Build #${b.dataset.buildId}? Is build ke saare OUT transactions delete ho jayenge aur stock restore ho jayega.`)) return;
        try {
          const res = await apiCall(`/api/build-logs/${b.dataset.buildId}`, { method: "DELETE" });
          await refreshCore();
          renderTransactions(area);
          toast(`Removed build (${res.qty_built}x ${res.crpa}, ${res.transactions_deleted} tx restored)`);
        } catch (e) {
          toast(e.message, "err");
        }
      })
    );
  }

  function openTxModal(defaultType = "OUT", preselectCode = "") {
    const today = new Date().toISOString().slice(0, 10);
    openModal(
      `Record Stock ${defaultType}`,
      `
      <form id="txForm">
        <div class="form-grid">
          <div class="form-field">
            <label>Type *</label>
            <select id="tType">
              <option value="IN" ${defaultType === "IN" ? "selected" : ""}>IN (Stock Received)</option>
              <option value="OUT" ${defaultType === "OUT" ? "selected" : ""}>OUT (Stock Issued / Used)</option>
            </select>
          </div>
          <div class="form-field">
            <label>Date *</label>
            <input type="date" id="tDate" required value="${today}" />
          </div>
          <div class="form-field full">
            <label>Item *</label>
            <select id="tItem" required>
              ${state.inventory
                .map(
                  (i) => `<option value="${esc(i.item_code)}" ${i.item_code === preselectCode ? "selected" : ""}>${esc(i.item_code)} — ${esc(i.item_name)} (Stock: ${fmtNum(i.current_stock)} ${esc(i.unit)})</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Quantity *</label>
            <input type="number" step="any" min="0.01" id="tQty" required value="1" />
          </div>
          <div class="form-field">
            <label>CRPA / Project</label>
            <select id="tCrpa">
              <option value="">- None -</option>
              ${state.boms.map((b) => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join("")}
              <option value="General">General</option>
            </select>
          </div>
          <div class="form-field">
            <label>Entered By</label>
            <input type="text" id="tUser" value="${esc(state.settings.active_user || "ADMIN")}" />
          </div>
          <div class="form-field">
            <label>Received From / Issued To</label>
            <input type="text" id="tParty" placeholder="Engineer or source name" />
          </div>
          <div class="form-field full">
            <label>Purpose / Remarks</label>
            <input type="text" id="tPurpose" placeholder="e.g. ASSBLY NR4 EXT WIRE" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="tCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Transaction</button>
        </div>
      </form>
      `,
      (root) => {
        root.querySelector("#tCancel").addEventListener("click", closeModal);
        root.querySelector("#txForm").addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            await apiCall("/api/transactions", {
              method: "POST",
              body: JSON.stringify({
                tx_type: root.querySelector("#tType").value,
                tx_date: root.querySelector("#tDate").value,
                item_code: root.querySelector("#tItem").value,
                quantity: Number(root.querySelector("#tQty").value),
                crpa: root.querySelector("#tCrpa").value,
                unit_price: 0,
                entered_by: root.querySelector("#tUser").value.trim(),
                party: root.querySelector("#tParty").value.trim(),
                purpose: root.querySelector("#tPurpose").value.trim(),
              }),
            });
            closeModal();
            await refreshCore();
            renderCurrentView();
            toast("Transaction saved");
          } catch (err) {
            toast(err.message, "err");
          }
        });
      }
    );
  }

  /* ================= 7. ITEM CODING SYSTEM ================= */
  function renderCoding(area) {
    const { categories, prefixes } = state.coding;
    area.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">Categories (3-Letter CAT)</h3>
            <button class="btn btn-primary btn-sm" id="btnAddCat">+ Add Category</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>CAT</th><th>Category Name</th><th>Action</th></tr></thead>
              <tbody>
                ${categories
                  .map(
                    (c) =>
                      `<tr><td class="mono"><strong>${esc(c.code)}</strong></td><td>${esc(c.name)}</td><td style="white-space:nowrap;"><button class="btn btn-sm btn-outline btn-edit-cat" data-code="${esc(c.code)}">Edit</button> <button class="btn btn-sm btn-outline btn-del-cat" data-code="${esc(c.code)}" style="color:var(--rose);">Delete</button></td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
          <div class="muted" style="margin-top:12px; font-size:12px; line-height:1.6;">
            <strong>Coding Rules:</strong><br/>
            1. Format: <span class="mono">CAT-SUB-NNN</span> (e.g. <span class="mono">CON-JST-005</span>)<br/>
            2. One code belongs to one item forever — never reuse retired codes.
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3 class="card-title">Prefixes &amp; Next Auto Code</h3>
            <button class="btn btn-primary btn-sm" id="btnAddPref">+ Add Prefix</button>
          </div>
          <div class="table-wrap" style="max-height:540px; overflow:auto;">
            <table>
              <thead><tr><th>PREFIX</th><th>Kis Item Ke Liye</th><th>NEXT CODE</th><th>Action</th></tr></thead>
              <tbody>
                ${prefixes
                  .map(
                    (p) =>
                      `<tr><td class="mono"><strong>${esc(p.prefix)}</strong></td><td>${esc(p.description)}</td><td class="mono"><span class="badge badge-info">${esc(p.next_code)}</span></td><td style="white-space:nowrap;"><button class="btn btn-sm btn-outline btn-edit-pref" data-prefix="${esc(p.prefix)}">Edit</button> <button class="btn btn-sm btn-outline btn-del-pref" data-prefix="${esc(p.prefix)}" style="color:var(--rose);">Delete</button></td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    area.querySelectorAll(".btn-del-cat").forEach((b) => {
      b.addEventListener("click", async () => {
        const code = b.dataset.code;
        if (!confirm(`Delete category "${code}"? Iske unused prefixes bhi remove ho jayenge (agar kisi active item me use ho rahi hai toh delete nahi hogi).`)) return;
        try {
          await apiCall(`/api/coding/category/${encodeURIComponent(code)}`, { method: "DELETE" });
          await refreshCore();
          renderCoding(area);
          toast(`Deleted category ${code}`);
        } catch (err) { toast(err.message, "err"); }
      });
    });

    area.querySelectorAll(".btn-del-pref").forEach((b) => {
      b.addEventListener("click", async () => {
        const prefix = b.dataset.prefix;
        if (!confirm(`Delete prefix "${prefix}"? (Agar koi active item is prefix par hai toh pehle use move/retire karein.)`)) return;
        try {
          await apiCall(`/api/coding/prefix/${encodeURIComponent(prefix)}`, { method: "DELETE" });
          await refreshCore();
          renderCoding(area);
          toast(`Deleted prefix ${prefix}`);
        } catch (err) { toast(err.message, "err"); }
      });
    });

    area.querySelectorAll(".btn-edit-cat").forEach((b) => {
      b.addEventListener("click", () => {
        const cat = state.coding.categories.find((c) => c.code === b.dataset.code);
        if (!cat) return;
        openModal(
          `Edit Category — ${cat.code}`,
          `<form id="editCatForm">
            <div class="form-grid">
              <div class="form-field"><label>3-Letter Code *</label><input type="text" id="ecCode" maxlength="3" class="mono" required value="${esc(cat.code)}" /></div>
              <div class="form-field"><label>Category Name *</label><input type="text" id="ecName" required value="${esc(cat.name)}" /></div>
            </div>
            <div class="muted" style="font-size:12px; margin-top:8px;">Category code ya name change karne par inventory items aur matching prefixes automatically update ho jayenge.</div>
            <div class="form-actions"><button type="button" class="btn btn-outline" id="ecCancel">Cancel</button><button type="submit" class="btn btn-primary">Save Category</button></div>
          </form>`,
          (root) => {
            root.querySelector("#ecCancel").addEventListener("click", closeModal);
            root.querySelector("#editCatForm").addEventListener("submit", async (e) => {
              e.preventDefault();
              try {
                await apiCall(`/api/coding/category/${encodeURIComponent(cat.code)}`, {
                  method: "PUT",
                  body: JSON.stringify({
                    code: root.querySelector("#ecCode").value,
                    name: root.querySelector("#ecName").value,
                  }),
                });
                closeModal();
                await refreshCore();
                renderCoding(area);
                toast("Category updated & inventory synced");
              } catch (err) { toast(err.message, "err"); }
            });
          }
        );
      });
    });

    area.querySelectorAll(".btn-edit-pref").forEach((b) => {
      b.addEventListener("click", () => {
        const pref = state.coding.prefixes.find((p) => p.prefix === b.dataset.prefix);
        if (!pref) return;
        openModal(
          `Edit Prefix — ${pref.prefix}`,
          `<form id="editPrefForm">
            <div class="form-grid">
              <div class="form-field"><label>Prefix (CAT-SUB) *</label><input type="text" id="epPref" class="mono" required value="${esc(pref.prefix)}" /></div>
              <div class="form-field"><label>Description *</label><input type="text" id="epDesc" required value="${esc(pref.description)}" /></div>
            </div>
            <div class="muted" style="font-size:12px; margin-top:8px;">Prefix change karne par is prefix ke saare inventory item codes aur unki category bhi update ho jayegi.</div>
            <div class="form-actions"><button type="button" class="btn btn-outline" id="epCancel">Cancel</button><button type="submit" class="btn btn-primary">Save Prefix</button></div>
          </form>`,
          (root) => {
            root.querySelector("#epCancel").addEventListener("click", closeModal);
            root.querySelector("#editPrefForm").addEventListener("submit", async (e) => {
              e.preventDefault();
              try {
                await apiCall(`/api/coding/prefix/${encodeURIComponent(pref.prefix)}`, {
                  method: "PUT",
                  body: JSON.stringify({
                    prefix: root.querySelector("#epPref").value,
                    description: root.querySelector("#epDesc").value,
                  }),
                });
                closeModal();
                await refreshCore();
                renderCoding(area);
                toast("Prefix updated & inventory synced");
              } catch (err) { toast(err.message, "err"); }
            });
          }
        );
      });
    });

    $("#btnAddCat").addEventListener("click", () => {
      openModal(
        "Add Category",
        `<form id="catForm">
          <div class="form-grid">
            <div class="form-field"><label>3-Letter Code *</label><input type="text" id="cCode" maxlength="3" class="mono" required placeholder="e.g. ANT" /></div>
            <div class="form-field"><label>Category Name *</label><input type="text" id="cName" required placeholder="e.g. Antenna Parts" /></div>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">Add Category</button></div>
        </form>`,
        (root) => {
          root.querySelector("#catForm").addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
              await apiCall("/api/coding/category", {
                method: "POST",
                body: JSON.stringify({ code: root.querySelector("#cCode").value, name: root.querySelector("#cName").value }),
              });
              closeModal();
              await refreshCore();
              renderCoding(area);
              toast("Category added");
            } catch (err) { toast(err.message, "err"); }
          });
        }
      );
    });

    $("#btnAddPref").addEventListener("click", () => {
      openModal(
        "Add Prefix (CAT-SUB)",
        `<form id="prefForm">
          <div class="form-grid">
            <div class="form-field"><label>Prefix (CAT-SUB) *</label><input type="text" id="pPref" class="mono" required placeholder="e.g. CON-USB" /></div>
            <div class="form-field"><label>Description *</label><input type="text" id="pDesc" required placeholder="e.g. USB Type-C connector" /></div>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">Add Prefix</button></div>
        </form>`,
        (root) => {
          root.querySelector("#prefForm").addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
              await apiCall("/api/coding/prefix", {
                method: "POST",
                body: JSON.stringify({ prefix: root.querySelector("#pPref").value, description: root.querySelector("#pDesc").value }),
              });
              closeModal();
              await refreshCore();
              renderCoding(area);
              toast("Prefix added");
            } catch (err) { toast(err.message, "err"); }
          });
        }
      );
    });
  }

  /* ================= 8. BIN LABELS ================= */
  function renderLabels(area) {
    if (state.labelSelection.size === 0 && state.inventory.length > 0) {
      state.inventory.slice(0, 9).forEach((x) => state.labelSelection.add(x.item_code));
    }
    const selectedItems = state.inventory.filter((x) => state.labelSelection.has(x.item_code));

    area.innerHTML = `
      <div class="card no-print">
        <div class="toolbar">
          <button class="btn btn-sm btn-outline" id="lblAll">Select All (${state.inventory.length})</button>
          ${state.boms.map((b) => `<button class="btn btn-sm btn-outline lbl-bom-pick" data-bom="${esc(b.name)}">${esc(b.name)} BOM</button>`).join("")}
          <button class="btn btn-sm btn-outline" id="lblNone">Clear</button>
          <select id="lblLayout" style="margin-left:auto;">
            <option value="grid" ${state.labelLayout === "grid" ? "selected" : ""}>A4 3-Column Sticker Grid</option>
            <option value="thermal" ${state.labelLayout === "thermal" ? "selected" : ""}>Thermal Bin Labels (50mm)</option>
          </select>
          <button class="btn btn-primary" id="btnPrintLabels">&#128424; Print ${selectedItems.length} Label(s)</button>
        </div>

        <div style="max-height:160px; overflow:auto; border:1px solid var(--border); border-radius:8px; padding:8px; display:flex; flex-wrap:wrap; gap:6px;">
          ${state.inventory
            .map(
              (x) => `
            <label style="display:inline-flex; align-items:center; gap:4px; padding:3px 8px; border-radius:6px; background:var(--surface-2); font-size:11.5px; cursor:pointer;">
              <input type="checkbox" class="lbl-chk" value="${esc(x.item_code)}" ${state.labelSelection.has(x.item_code) ? "checked" : ""} />
              <span class="mono">${esc(x.item_code)}</span>
            </label>`
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div class="label-grid ${state.labelLayout === "thermal" ? "thermal" : ""}" id="labelPreviewGrid">
          ${selectedItems
            .map(
              (x) => `
              <div class="bin-label">
                <div class="bin-meta">
                  <div class="bin-code">${esc(x.item_code)}</div>
                  <div class="bin-name">${esc(x.item_name)}</div>
                  <div class="bin-sub">
                    ${esc(x.category_name || x.category_code)} &middot; ${esc(x.unit)}${x.lab_location ? " &middot; Loc: <strong>" + esc(x.lab_location) + "</strong>" : ""}${x.mfr_part_no ? " &middot; Mfr: " + esc(x.mfr_part_no) : ""}${x.used_in && x.used_in !== "-" ? " &middot; " + esc(x.used_in) : ""}
                  </div>
                </div>
              </div>`
            )
            .join("")}
        </div>
      </div>
    `;

    area.querySelectorAll(".lbl-chk").forEach((c) =>
      c.addEventListener("change", () => {
        if (c.checked) state.labelSelection.add(c.value);
        else state.labelSelection.delete(c.value);
        renderLabels(area);
      })
    );
    $("#lblAll").addEventListener("click", () => { state.inventory.forEach((x) => state.labelSelection.add(x.item_code)); renderLabels(area); });
    area.querySelectorAll(".lbl-bom-pick").forEach((btn) =>
      btn.addEventListener("click", () => {
        const bn = btn.dataset.bom;
        state.labelSelection = new Set(state.inventory.filter((x) => x.bom_qtys && x.bom_qtys[bn] > 0).map((x) => x.item_code));
        renderLabels(area);
      })
    );
    $("#lblNone").addEventListener("click", () => { state.labelSelection.clear(); renderLabels(area); });
    $("#lblLayout").addEventListener("change", (e) => { state.labelLayout = e.target.value; renderLabels(area); });
    $("#btnPrintLabels").addEventListener("click", () => window.print());
  }

  /* ================= 9. IMPORT / EXPORT & SETTINGS ================= */
  async function renderSettings(area) {
    const backups = await apiCall("/api/backups");
    area.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3 class="card-title">Excel (.xlsx) &amp; CSV Import / Export</h3></div>
          <p class="muted">Export your entire lab inventory, all 3 CRPA BOMs, Shortage List, Transactions, Coding System, and Vendors into a multi-sheet Excel file — or import from CSV/Excel.</p>
          <div style="display:flex; flex-wrap:wrap; gap:10px; margin-top:12px;">
            <button class="btn btn-primary" id="btnSetExportXlsx">&#8681; Export Full Excel (.xlsx)</button>
            <button class="btn btn-outline" id="btnSetExportInvCsv">&#8681; Inventory CSV</button>
            <button class="btn btn-outline" id="btnSetExportTxCsv">&#8681; Transactions CSV</button>
            <button class="btn btn-emerald" id="btnSetImport">&#8679; Import CSV / Excel (.xlsx)</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3 class="card-title">Lab &amp; Staff Settings ("Entered By")</h3></div>
          <form id="settingsForm">
            <div class="form-grid">
              <div class="form-field full">
                <label>Lab Title</label>
                <input type="text" id="sLabName" value="${esc(state.settings.lab_name || "")}" />
              </div>
              <div class="form-field full">
                <label>Staff Names (comma separated for quick Entered By selection)</label>
                <input type="text" id="sStaff" value="${esc((state.settings.staff_users || []).join(", "))}" />
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary">Save Settings</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">SQLite Database Backups</h3>
          <button class="btn btn-outline btn-sm" id="btnSetBackupNow">+ Create Backup Now</button>
        </div>
        ${
          backups.length === 0
            ? `<div class="muted">No manual or pre-import backups yet. Click "Create Backup Now" to snapshot your database.</div>`
            : `<div class="table-wrap"><table><thead><tr><th>Backup File</th><th>Size</th><th>Location</th><th>Actions</th></tr></thead><tbody>
              ${backups
                .map(
                  (b) =>
                    `<tr><td class="mono">${esc(b.name)}</td><td>${b.size_kb} KB</td><td class="mono muted">${esc(b.path)}</td><td style="white-space:nowrap;"><button class="btn btn-sm btn-emerald btn-restore-backup" data-name="${esc(b.name)}">Restore</button> <button class="btn btn-sm btn-outline btn-del-backup" data-name="${esc(b.name)}" style="color:var(--rose);">Delete</button></td></tr>`
                )
                .join("")}
              </tbody></table></div>`
        }
      </div>
    `;

    $("#btnSetExportXlsx").addEventListener("click", exportXlsx);
    $("#btnSetExportInvCsv").addEventListener("click", () => exportCsv("inventory"));
    $("#btnSetExportTxCsv").addEventListener("click", () => exportCsv("transactions"));
    $("#btnSetImport").addEventListener("click", async () => {
      try {
        const res = await apiCall("/api/import", { method: "POST", body: JSON.stringify({}) });
        if (res.cancelled) return;
        await refreshCore();
        renderSettings(area);
        toast(`Imported: +${res.items_added} new, ${res.items_updated} updated, +${res.transactions_added} tx`);
      } catch (e) { toast(e.message, "err"); }
    });
    $("#btnSetBackupNow").addEventListener("click", async () => {
      try {
        const res = await apiCall("/api/backup", { method: "POST" });
        renderSettings(area);
        toast(`Backup saved: ${res.path}`);
      } catch (e) { toast(e.message, "err"); }
    });
    area.querySelectorAll(".btn-restore-backup").forEach((b) =>
      b.addEventListener("click", async () => {
        const name = b.dataset.name;
        if (!confirm(`Restore database from "${name}"? Current data ka ek automatic safety backup pehle banega, aur database is backup par wapas chala jayega.`)) return;
        try {
          const res = await apiCall(`/api/backups/${encodeURIComponent(name)}/restore`, { method: "POST" });
          await refreshCore();
          renderSettings(area);
          toast(`Restored ${res.restored} (safety backup: ${res.safety_backup})`);
        } catch (e) { toast(e.message, "err"); }
      })
    );
    area.querySelectorAll(".btn-del-backup").forEach((b) =>
      b.addEventListener("click", async () => {
        const name = b.dataset.name;
        if (!confirm(`Delete backup file "${name}" permanently?`)) return;
        try {
          await apiCall(`/api/backups/${encodeURIComponent(name)}`, { method: "DELETE" });
          renderSettings(area);
          toast(`Deleted backup ${name}`);
        } catch (e) { toast(e.message, "err"); }
      })
    );
    $("#settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const users = $("#sStaff").value.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      try {
        await apiCall("/api/settings", {
          method: "PUT",
          body: JSON.stringify({
            lab_name: $("#sLabName").value.trim(),
            staff_users: users.length ? users : ["ADMIN"],
          }),
        });
        await refreshCore();
        renderSettings(area);
        toast("Settings saved");
      } catch (err) { toast(err.message, "err"); }
    });
  }

  async function exportXlsx() {
    try {
      const res = await apiCall("/api/export/xlsx", { method: "POST", body: "{}" });
      if (!res.cancelled) toast(`Excel exported: ${res.path}`);
    } catch (e) { toast(e.message, "err"); }
  }

  async function exportCsv(kind) {
    try {
      const res = await apiCall("/api/export/csv", { method: "POST", body: JSON.stringify({ kind }) });
      if (!res.cancelled) toast(`CSV exported: ${res.path}`);
    } catch (e) { toast(e.message, "err"); }
  }

  /* ================= INIT & GLOBAL EVENTS ================= */
  async function init() {
    document.querySelectorAll(".nav-item").forEach((b) =>
      b.addEventListener("click", () => switchView(b.dataset.view))
    );

    $("#modalClose").addEventListener("click", closeModal);
    $("#modalBackdrop").addEventListener("click", (e) => {
      if (e.target === $("#modalBackdrop")) closeModal();
    });

    $("#globalSearchInput").addEventListener("input", (e) => {
      state.globalSearch = e.target.value;
      if (state.view === "dashboard") switchView("inventory");
      else renderCurrentView();
    });

    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        $("#globalSearchInput").focus();
      }
      if (e.key === "Escape") closeModal();
    });

    $("#activeUserSelect").addEventListener("change", async (e) => {
      try {
        await apiCall("/api/settings", { method: "PUT", body: JSON.stringify({ active_user: e.target.value }) });
        state.settings.active_user = e.target.value;
        toast(`Active staff: ${e.target.value}`);
      } catch (err) { toast(err.message, "err"); }
    });

    $("#btnThemeToggle").addEventListener("click", () => {
      const dark = document.body.classList.toggle("theme-dark");
      document.body.classList.toggle("theme-light", !dark);
    });

    $("#btnQuickBackup").addEventListener("click", async () => {
      try {
        const res = await apiCall("/api/backup", { method: "POST" });
        toast(`Backup created: ${res.path}`);
      } catch (e) { toast(e.message, "err"); }
    });

    $("#btnTopQuickIn").addEventListener("click", () => openTxModal("IN"));
    $("#btnTopQuickOut").addEventListener("click", () => openTxModal("OUT"));
    $("#btnTopAddItem").addEventListener("click", () => openItemModal(null));
    $("#btnTopExportXlsx").addEventListener("click", exportXlsx);

    await refreshCore();
    switchView("dashboard");
  }

  init().catch((err) => {
    console.error(err);
    alert("Startup error: " + err.message);
  });
})();
