import { isConfigured, verifyAppCheckHandshake } from "./firebase.js";
import {
  prepareImageForScan,
  scanShelfImage,
  generateDailySpecials,
  getLocalTodayIso,
} from "./ai.js";
import {
  saveInventoryItems,
  subscribeToInventory,
  removeInventoryItem,
  categorizeInventory,
} from "./db.js";

// --- Inline SVG Snippets ---
const ICONS = {
  trash: `<svg class="icon-md" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>`,
  calendarClock: `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h5"/><path d="M17.5 17.5 16 16.3V14"/><circle cx="16" cy="16" r="6"/></svg>`,
  check: `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`,
};

// --- DOM Elements ---
const setupAlertEl = document.getElementById("setup-alert");
const navButtons = document.querySelectorAll("[data-nav-tab]");
const useTabLabels = document.querySelectorAll(".use-tab-label");
const viewScan = document.getElementById("view-scan");
const viewUse = document.getElementById("view-use");

const fileInput = document.getElementById("shelf-file-input");
const btnUploadShelf = document.getElementById("btn-upload-shelf");
const uploadBtnLabel = document.getElementById("upload-btn-label");
const viewfinderImg = document.getElementById("viewfinder-img");
const viewfinderPlaceholder = document.getElementById("viewfinder-placeholder");
const scanOverlay = document.getElementById("scan-overlay");
const scanErrorBox = document.getElementById("scan-error-box");
const scanErrorText = document.getElementById("scan-error-text");
const btnRetryScan = document.getElementById("btn-retry-scan");

const foundSection = document.getElementById("found-section");
const foundList = document.getElementById("found-list");
const btnAddRow = document.getElementById("btn-add-row");
const btnSaveFridge = document.getElementById("btn-save-fridge");

const fridgeLoadingEl = document.getElementById("fridge-loading");
const emptyFridgeCard = document.getElementById("empty-fridge-card");
const btnEmptyGoScan = document.getElementById("btn-empty-go-scan");
const useContent = document.getElementById("use-content");
const urgencySectionsRoot = document.getElementById("urgency-sections-root");

const btnSuggestSpecials = document.getElementById("btn-suggest-specials");
const specialsBtnLabel = document.getElementById("specials-btn-label");
const specialsErrorBox = document.getElementById("specials-error-box");
const specialsErrorText = document.getElementById("specials-error-text");
const specialsSkeletons = document.getElementById("specials-skeletons");
const specialsBoard = document.getElementById("specials-board");

const toastContainer = document.getElementById("toast-container");

// --- State ---
let rowSeq = 0;
const nextRowKey = () => `r-${++rowSeq}`;

const state = {
  activeTab: "scan", // "scan" | "use"
  preparedImage: null, // { inlineDataPart, previewUrl, stats }
  isScanning: false,
  isSaving: false,
  draftRows: null, // Array<{ key, name, quantity, unit, expiryDate, unreadable, invalid }> | null
  hasLoadedFridge: false,
  categorized: categorizeInventory([]),
  isLoadingSpecials: false,
  specials: [],
};

// --- Helpers ---
function addDaysToTodayIso(daysToAdd) {
  const d = new Date();
  d.setDate(d.getDate() + daysToAdd);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function pillText(days) {
  if (days === null) return "Check date";
  if (days === 0) return "Today";
  return `${days} day${days === 1 ? "" : "s"} left`;
}

function showToast(message, isError = false) {
  const toast = document.createElement("div");
  toast.className = `toast${isError ? " is-error" : ""}`;
  toast.textContent = message;
  toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3000);
}

function showScanError(message, canRetry = false) {
  scanErrorText.textContent = message;
  btnRetryScan.hidden = !canRetry;
  scanErrorBox.hidden = false;
}

function hideScanError() {
  scanErrorBox.hidden = true;
  scanErrorText.textContent = "";
  btnRetryScan.hidden = true;
}

// --- Quiet App Check Verification (only surfaces banner if something is misconfigured) ---
async function checkSetupQuietly() {
  const check = await verifyAppCheckHandshake();
  if (check.ok) {
    setupAlertEl.hidden = true;
    return;
  }
  setupAlertEl.hidden = false;
  if (check.reason === "missing-env") {
    setupAlertEl.innerHTML = `<p>Missing <code>.env</code> keys: <code>${check.missingEnvKeys.join(
      "</code>, <code>"
    )}</code>.</p>`;
  } else {
    setupAlertEl.innerHTML = `<p>App Check debug token not yet registered. Open <code>F12 → Console</code>, copy the printed UUID into <strong>Firebase Console → App Check → Manage debug tokens</strong>, and save it in <code>.env</code>.</p>`;
  }
}

// --- Tab Navigation ---
function switchTab(tabId) {
  state.activeTab = tabId;
  const isScan = tabId === "scan";
  viewScan.hidden = !isScan;
  viewUse.hidden = isScan;

  navButtons.forEach((btn) => {
    const active = btn.dataset.navTab === tabId;
    btn.classList.toggle("is-active", active);
    if (active) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });
}

navButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.navTab));
});

btnEmptyGoScan.addEventListener("click", () => switchTab("scan"));

// ==========================================================================
// Feature 1: Shelf Scan (Viewfinder -> Gemini AI Logic -> Editable Cards -> Firestore)
// ==========================================================================

function syncViewfinderUI() {
  const hasPhoto = Boolean(state.preparedImage?.previewUrl);
  viewfinderImg.hidden = !hasPhoto;
  viewfinderPlaceholder.hidden = hasPhoto;
  if (hasPhoto) {
    viewfinderImg.src = state.preparedImage.previewUrl;
  }
  uploadBtnLabel.textContent = hasPhoto ? "Snap another shelf" : "Snap or upload shelf";
  scanOverlay.hidden = !state.isScanning;
  btnUploadShelf.disabled = state.isScanning || state.isSaving;
}

async function runGeminiShelfScan() {
  if (!state.preparedImage || state.isScanning) return;

  hideScanError();
  state.isScanning = true;
  state.draftRows = null;
  renderFoundRows();
  syncViewfinderUI();

  try {
    const data = await scanShelfImage(state.preparedImage.inlineDataPart);
    const items = Array.isArray(data?.items) ? data.items : [];

    if (data?.isReadablePhoto === false || items.length === 0) {
      showScanError(
        data?.warningMessage ||
          "We couldn't spot any food in that photo. Try a closer, brighter shot — or add rows manually below.",
        true
      );
      state.draftRows = [
        {
          key: nextRowKey(),
          name: "",
          quantity: "1",
          unit: "pcs",
          expiryDate: getLocalTodayIso(),
          unreadable: false,
          invalid: false,
        },
      ];
      return;
    }

    state.draftRows = items.map((item) => {
      const validIso =
        typeof item.expiryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.expiryDate)
          ? item.expiryDate
          : "";
      return {
        key: nextRowKey(),
        name: item.name ?? "",
        quantity: String(item.quantity != null && Number(item.quantity) > 0 ? item.quantity : 1),
        unit: item.unit || "pcs",
        expiryDate: validIso,
        unreadable: !validIso,
        invalid: false,
      };
    });

    if (data?.warningMessage) {
      showToast(data.warningMessage);
    }
  } catch (err) {
    showScanError(
      err?.message || "We couldn't reach the scanner. Check your connection and try again.",
      true
    );
  } finally {
    state.isScanning = false;
    syncViewfinderUI();
    renderFoundRows();
  }
}

btnUploadShelf.addEventListener("click", () => {
  fileInput.click();
});

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;

  hideScanError();
  try {
    state.preparedImage = await prepareImageForScan(file);
    syncViewfinderUI();
    await runGeminiShelfScan();
  } catch (err) {
    state.preparedImage = null;
    syncViewfinderUI();
    showScanError(err?.message || "That file doesn't look like a photo. Try another one.", false);
  }
});

btnRetryScan.addEventListener("click", () => {
  void runGeminiShelfScan();
});

function renderFoundRows() {
  if (!state.draftRows) {
    foundSection.hidden = true;
    foundList.innerHTML = "";
    return;
  }

  foundSection.hidden = false;
  foundList.innerHTML = "";

  if (state.draftRows.length === 0) {
    const emptyP = document.createElement("p");
    emptyP.className = "found-hint";
    emptyP.textContent = "No rows yet. Add one below.";
    foundList.appendChild(emptyP);
    return;
  }

  state.draftRows.forEach((row) => {
    const warn = (row.unreadable || !row.expiryDate) && !row.invalid;
    const card = document.createElement("div");
    card.className = `found-row-card${row.invalid ? " is-invalid" : warn ? " is-warn" : ""}`;

    // Row top: Name + Trash
    const top = document.createElement("div");
    top.className = "found-row-top";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = `field-input field-name${
      row.invalid && !row.name.trim() ? " input-invalid" : ""
    }`;
    nameInput.placeholder = "Item name";
    nameInput.setAttribute("aria-label", "Item name");
    nameInput.value = row.name;
    nameInput.addEventListener("input", (e) => {
      row.name = e.target.value;
      if (row.invalid && row.name.trim()) {
        nameInput.classList.remove("input-invalid");
      }
    });

    const trashBtn = document.createElement("button");
    trashBtn.type = "button";
    trashBtn.className = "btn-trash";
    trashBtn.setAttribute("aria-label", `Remove ${row.name || "row"}`);
    trashBtn.innerHTML = ICONS.trash;
    trashBtn.addEventListener("click", () => {
      state.draftRows = state.draftRows.filter((x) => x.key !== row.key);
      renderFoundRows();
    });

    top.append(nameInput, trashBtn);

    // Row bottom grid: Qty, Unit, Date
    const grid = document.createElement("div");
    grid.className = "found-row-grid";

    const qtyInput = document.createElement("input");
    qtyInput.type = "text";
    qtyInput.inputMode = "decimal";
    qtyInput.className = `field-input${
      row.invalid && !(Number(row.quantity) > 0) ? " input-invalid" : ""
    }`;
    qtyInput.setAttribute("aria-label", "Quantity");
    qtyInput.value = row.quantity;
    qtyInput.addEventListener("input", (e) => {
      row.quantity = e.target.value;
      if (Number(row.quantity) > 0) qtyInput.classList.remove("input-invalid");
    });

    const unitInput = document.createElement("input");
    unitInput.type = "text";
    unitInput.className = "field-input";
    unitInput.setAttribute("aria-label", "Unit");
    unitInput.placeholder = "pcs";
    unitInput.value = row.unit;
    unitInput.addEventListener("input", (e) => {
      row.unit = e.target.value;
    });

    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.className = `field-input${
      row.invalid && !row.expiryDate ? " input-invalid" : ""
    }`;
    dateInput.setAttribute("aria-label", "Expiry date");
    dateInput.value = row.expiryDate;
    dateInput.addEventListener("input", (e) => {
      row.expiryDate = e.target.value;
      row.invalid = false;
      renderFoundRows();
    });

    grid.append(qtyInput, unitInput, dateInput);
    card.append(top, grid);

    // Unreadable / missing date prompt + quick chips (`Today`, `+2d`, `+5d`)
    if (!row.expiryDate) {
      const warnBar = document.createElement("div");
      warnBar.className = "unreadable-bar";

      const label = document.createElement("span");
      label.className = "unreadable-label";
      label.innerHTML = `${ICONS.calendarClock} <span>Date unreadable, please check</span>`;
      warnBar.appendChild(label);

      [
        { text: "Today", days: 0 },
        { text: "+2d", days: 2 },
        { text: "+5d", days: 5 },
      ].forEach(({ text, days }) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "btn-mango-chip";
        chip.textContent = text;
        chip.addEventListener("click", () => {
          row.expiryDate = addDaysToTodayIso(days);
          row.invalid = false;
          renderFoundRows();
        });
        warnBar.appendChild(chip);
      });

      card.appendChild(warnBar);
    }

    foundList.appendChild(card);
  });
}

btnAddRow.addEventListener("click", () => {
  if (!state.draftRows) state.draftRows = [];
  state.draftRows.push({
    key: nextRowKey(),
    name: "",
    quantity: "1",
    unit: "pcs",
    expiryDate: "",
    unreadable: false,
    invalid: false,
  });
  renderFoundRows();
});

btnSaveFridge.addEventListener("click", async () => {
  if (state.isSaving || !state.draftRows) return;

  if (state.draftRows.length === 0) {
    showToast("Add at least one item first.", true);
    return;
  }

  let hasInvalid = false;
  const payload = [];

  state.draftRows.forEach((row) => {
    const name = row.name.trim();
    const quantity = Number(row.quantity);
    const expiryDate = row.expiryDate.trim();
    const ok = Boolean(name) && Number.isFinite(quantity) && quantity > 0 && /^\d{4}-\d{2}-\d{2}$/.test(expiryDate);
    row.invalid = !ok;
    if (!ok) {
      hasInvalid = true;
    } else {
      payload.push({
        name,
        quantity,
        unit: row.unit.trim() || "pcs",
        expiryDate,
        notes: "",
      });
    }
  });

  if (hasInvalid) {
    renderFoundRows();
    showToast("Please fill in item name, quantity, and expiry date for every row.", true);
    return;
  }

  state.isSaving = true;
  btnSaveFridge.disabled = true;
  btnSaveFridge.textContent = "Saving...";
  syncViewfinderUI();

  try {
    const { savedCount } = await saveInventoryItems(payload);
    showToast(`${savedCount} item${savedCount === 1 ? "" : "s"} saved to your fridge`);
    state.draftRows = null;
    state.preparedImage = null;
    hideScanError();
    syncViewfinderUI();
    renderFoundRows();
    switchTab("use");
  } catch (err) {
    showToast(err?.message || "Couldn't save. Please try again.", true);
  } finally {
    state.isSaving = false;
    btnSaveFridge.disabled = false;
    btnSaveFridge.textContent = "Save to Fridge";
    syncViewfinderUI();
  }
});

// ==========================================================================
// Feature 2: Use First (Red <=2d / Amber 3–5d / Green 6+d + 3 Chalkboard Specials)
// ==========================================================================

const URGENCY_SECTIONS = [
  {
    key: "red",
    title: "Use first",
    note: "Two days or less — rescue these today",
    dotClass: "tomato",
    edgeClass: "edge-tomato",
    pillClass: "pill-tomato",
  },
  {
    key: "amber",
    title: "Plan soon",
    note: "Three to five days left",
    dotClass: "mango",
    edgeClass: "edge-mango",
    pillClass: "pill-mango",
  },
  {
    key: "green",
    title: "Fresh",
    note: "Six days or more",
    dotClass: "matcha",
    edgeClass: "edge-matcha",
    pillClass: "pill-matcha",
  },
];

function renderUseFirstView() {
  fridgeLoadingEl.hidden = state.hasLoadedFridge;
  if (!state.hasLoadedFridge) {
    emptyFridgeCard.hidden = true;
    useContent.hidden = true;
    return;
  }

  const { all, usableRed, amber } = state.categorized;

  useTabLabels.forEach((el) => {
    el.textContent = all.length > 0 ? `Use First (${all.length})` : "Use First";
  });

  if (all.length === 0) {
    emptyFridgeCard.hidden = false;
    useContent.hidden = true;
    return;
  }

  emptyFridgeCard.hidden = true;
  useContent.hidden = false;
  urgencySectionsRoot.innerHTML = "";

  const canSuggest = usableRed.length > 0 || amber.length > 0;
  btnSuggestSpecials.disabled = state.isLoadingSpecials || !canSuggest;

  URGENCY_SECTIONS.forEach((sec) => {
    const list = state.categorized[sec.key] || [];

    const sectionEl = document.createElement("section");
    sectionEl.className = "urgency-section";

    const headingRow = document.createElement("div");
    headingRow.className = "urgency-heading-row";
    headingRow.innerHTML = `
      <span class="urgency-dot ${sec.dotClass}"></span>
      <h2 class="urgency-title">${sec.title}</h2>
      <span class="urgency-count">${list.length}</span>
    `;

    const noteP = document.createElement("p");
    noteP.className = "urgency-note";
    noteP.textContent = sec.note;

    sectionEl.append(headingRow, noteP);

    if (list.length === 0) {
      const emptyMsg = document.createElement("p");
      emptyMsg.className = "bucket-empty-msg";
      emptyMsg.textContent = "Nothing here. Nice.";
      sectionEl.appendChild(emptyMsg);
    } else {
      const ul = document.createElement("ul");
      ul.className = "fridge-grid";

      list.forEach((item) => {
        const li = document.createElement("li");
        li.className = `fridge-item-card ${item.isExpired ? "edge-tomato" : sec.edgeClass}`;

        if (item.isExpired) {
          const ribbon = document.createElement("span");
          ribbon.className = "expired-ribbon";
          ribbon.textContent = "EXPIRED";
          li.appendChild(ribbon);
        }

        const inner = document.createElement("div");
        inner.className = "fridge-item-inner";

        const info = document.createElement("div");
        info.className = "fridge-item-info";

        const nameP = document.createElement("p");
        nameP.className = "fridge-item-name";
        nameP.textContent = item.name;

        const qtyP = document.createElement("p");
        qtyP.className = "fridge-item-qty";
        qtyP.textContent = `${item.quantity} ${item.unit}`;

        info.append(nameP, qtyP);

        if (item.isExpired) {
          const expWarn = document.createElement("p");
          expWarn.className = "expired-warning-text";
          expWarn.textContent = "Past its date. Please check and discard.";
          info.appendChild(expWarn);
        } else {
          const pill = document.createElement("span");
          pill.className = `days-pill ${
            item.daysLeft === null ? "pill-unknown" : sec.pillClass
          }`;
          pill.textContent = pillText(item.daysLeft);
          info.appendChild(pill);
        }

        const usedBtn = document.createElement("button");
        usedBtn.type = "button";
        usedBtn.className = "btn-used";
        usedBtn.setAttribute("aria-label", `Mark ${item.name} as used`);
        usedBtn.innerHTML = `${ICONS.check} <span>Used</span>`;
        usedBtn.addEventListener("click", async () => {
          usedBtn.disabled = true;
          try {
            await removeInventoryItem(item.id);
          } catch {
            usedBtn.disabled = false;
            showToast("Couldn't update. Please try again.", true);
          }
        });

        inner.append(info, usedBtn);
        li.appendChild(inner);
        ul.appendChild(li);
      });

      sectionEl.appendChild(ul);
    }

    urgencySectionsRoot.appendChild(sectionEl);
  });
}

function renderSpecialsBoard() {
  specialsSkeletons.hidden = !state.isLoadingSpecials;
  specialsBtnLabel.textContent = state.isLoadingSpecials
    ? "Writing the specials board..."
    : "Suggest 3 daily specials";

  if (state.isLoadingSpecials || state.specials.length === 0) {
    specialsBoard.hidden = true;
    specialsBoard.innerHTML = "";
    return;
  }

  specialsBoard.hidden = false;
  specialsBoard.innerHTML = "";

  state.specials.forEach((sp) => {
    const card = document.createElement("article");
    card.className = "chalk-texture chalk-card";

    const cat = document.createElement("span");
    cat.className = "chalk-category";
    cat.textContent = sp.category || "Daily Special";

    const title = document.createElement("h3");
    title.className = "chalk-title";
    title.textContent = sp.title || "Chef's Special";

    card.append(cat, title);

    const rescues = Array.isArray(sp.rescuedIngredients) ? sp.rescuedIngredients : [];
    if (rescues.length > 0) {
      const rescuesWrap = document.createElement("div");
      rescuesWrap.className = "chalk-rescues";
      rescues.forEach((r) => {
        const pill = document.createElement("span");
        pill.className = "chalk-rescue-pill";
        pill.textContent = r;
        rescuesWrap.appendChild(pill);
      });
      card.appendChild(rescuesWrap);
    }

    const steps = Array.isArray(sp.steps) ? sp.steps.slice(0, 3) : [];
    if (steps.length > 0) {
      const ol = document.createElement("ol");
      ol.className = "chalk-steps";
      steps.forEach((st) => {
        const li = document.createElement("li");
        li.textContent = st;
        ol.appendChild(li);
      });
      card.appendChild(ol);
    }

    if (sp.menuPitch) {
      const pitch = document.createElement("p");
      pitch.className = "chalk-pitch";
      pitch.textContent = `"${sp.menuPitch}"`;
      card.appendChild(pitch);
    }

    specialsBoard.appendChild(card);
  });
}

btnSuggestSpecials.addEventListener("click", async () => {
  if (state.isLoadingSpecials) return;

  const { usableRed, amber } = state.categorized;
  specialsErrorBox.hidden = true;
  state.isLoadingSpecials = true;
  renderSpecialsBoard();
  renderUseFirstView();

  try {
    const { specials, usingFallbackAmber } = await generateDailySpecials(usableRed, amber);
    state.specials = specials;
    if (usingFallbackAmber) {
      showToast("Zero urgent Red items — crafted specials from your Plan soon items!");
    }
  } catch (err) {
    specialsErrorText.textContent =
      err?.message || "We couldn't reach the kitchen brain. Please try again.";
    specialsErrorBox.hidden = false;
  } finally {
    state.isLoadingSpecials = false;
    renderSpecialsBoard();
    renderUseFirstView();
  }
});

// --- Boot App ---
syncViewfinderUI();
renderFoundRows();
renderUseFirstView();
renderSpecialsBoard();
void checkSetupQuietly();

if (isConfigured) {
  subscribeToInventory(
    (items) => {
      state.hasLoadedFridge = true;
      state.categorized = categorizeInventory(items);
      renderUseFirstView();
    },
    (err) => {
      console.error("[Frix Firestore Listener Error]", err);
      state.hasLoadedFridge = true;
      renderUseFirstView();
      showToast("We couldn't open your fridge just now.", true);
    }
  );
} else {
  state.hasLoadedFridge = true;
  renderUseFirstView();
}
