import { isConfigured, verifyAppCheckHandshake } from "./firebase.js";
import {
  pingGemini,
  prepareImageForScan,
  scanShelfImage,
  generateDailySpecials,
  getLocalTodayIso,
} from "./ai.js";
import {
  pingFirestore,
  saveInventoryItems,
  subscribeToInventory,
  removeInventoryItem,
  categorizeInventory,
} from "./db.js";

// --- DOM Elements: Header & Tabs ---
const statusEl = document.getElementById("setup-status");
const tabButtons = document.querySelectorAll(".tab-btn");
const useFirstTabBtn = document.getElementById("tab-use-first");
const panels = {
  scan: document.getElementById("panel-scan"),
  "use-first": document.getElementById("panel-use-first"),
};

// --- DOM Elements: Tab 1 (Shelf Scan) ---
const photoInput = document.getElementById("photo-input");
const scanBtn = document.getElementById("scan-btn");
const manualStartBtn = document.getElementById("manual-start-btn");
const previewWrap = document.getElementById("preview-wrap");
const photoPreview = document.getElementById("photo-preview");
const resizeStats = document.getElementById("resize-stats");

const feedbackEl = document.getElementById("scan-feedback");
const reviewCard = document.getElementById("review-card");
const draftCountEl = document.getElementById("draft-count");
const scanTbody = document.getElementById("scan-tbody");
const addRowBtn = document.getElementById("add-row-btn");
const clearRowsBtn = document.getElementById("clear-rows-btn");
const saveFridgeBtn = document.getElementById("save-fridge-btn");

// --- DOM Elements: Tab 2 (Use First) ---
const specialsHintEl = document.getElementById("specials-hint");
const generateSpecialsBtn = document.getElementById("generate-specials-btn");
const specialsFeedbackEl = document.getElementById("specials-feedback");
const specialsGridEl = document.getElementById("specials-grid");

const countRedEl = document.getElementById("count-red");
const countAmberEl = document.getElementById("count-amber");
const countGreenEl = document.getElementById("count-green");
const listRedEl = document.getElementById("list-red");
const listAmberEl = document.getElementById("list-amber");
const listGreenEl = document.getElementById("list-green");

// --- State ---
let preparedScanImage = null;
let isScanning = false;
let isSaving = false;
let isGeneratingSpecials = false;
let categorizedState = categorizeInventory([]);

// --- Helpers ---
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function addDaysToTodayIso(daysToAdd) {
  const d = new Date();
  d.setDate(d.getDate() + daysToAdd);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function showBanner(el, kind, message) {
  el.hidden = false;
  el.className = `status-banner ${kind}`;
  el.textContent = message;
}

function hideBanner(el) {
  el.hidden = true;
  el.textContent = "";
}

function updateDraftCount() {
  const count = scanTbody.querySelectorAll("tr").length;
  draftCountEl.textContent = `${count} ${count === 1 ? "item" : "items"}`;
  reviewCard.hidden = count === 0;
}

function switchTab(target) {
  tabButtons.forEach((b) => b.classList.toggle("active", b.dataset.tab === target));
  Object.entries(panels).forEach(([key, panel]) => {
    const isActive = key === target;
    panel.classList.toggle("active", isActive);
    panel.hidden = !isActive;
  });
}

tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// --- Phase 0: Test 0.1 + Test 0.2 Smoke Check ---
async function initSetupBanner() {
  const check = await verifyAppCheckHandshake();

  if (!check.ok && check.reason === "missing-env") {
    statusEl.className = "status-banner warn";
    statusEl.innerHTML = `
      <strong>Fill in <code>.env</code>:</strong>
      Missing <code>${check.missingEnvKeys.join("</code>, <code>")}</code>.
    `;
    return;
  }

  if (!check.ok) {
    statusEl.className = "status-banner warn";
    statusEl.innerHTML = `
      <strong>Register Debug Token (Test 0.1):</strong>
      Open <code>F12 → Console</code>, copy the <code>Firebase App Check debug token</code> UUID,
      register it in <strong>Firebase Console → App Check → Manage debug tokens</strong>,
      paste into <code>.env</code>, and refresh.
    `;
    return;
  }

  statusEl.className = "status-banner ok row-between";
  statusEl.innerHTML = "";

  const textSpan = document.createElement("span");
  textSpan.innerHTML =
    "<strong>App Check Verified (Test 0.1)</strong> — Firestore &amp; Gemini connected.";

  const smokeBtn = document.createElement("button");
  smokeBtn.type = "button";
  smokeBtn.className = "btn secondary small";
  smokeBtn.textContent = "Run Smoke Test (Test 0.2)";

  smokeBtn.addEventListener("click", async () => {
    smokeBtn.disabled = true;
    smokeBtn.textContent = "Pinging Firestore & Gemini...";
    try {
      const [fsRes, aiRes] = await Promise.all([pingFirestore(), pingGemini()]);
      statusEl.className = "status-banner ok row-between";
      textSpan.innerHTML = `<strong>Test 0.2 Passed!</strong> Firestore <code>inventory</code> (${fsRes.count} saved) &amp; Gemini (<code>${aiRes.model}</code> → "${aiRes.reply}" in ${aiRes.elapsedMs}ms) are both live.`;
      smokeBtn.textContent = "Re-run Test 0.2";
    } catch (err) {
      console.error("[Frix Smoke Test 0.2 Failed]", err);
      statusEl.className = "status-banner error row-between";
      textSpan.textContent = `Test 0.2 Error: ${err?.message || String(err)}`;
      smokeBtn.textContent = "Retry Test 0.2";
    } finally {
      smokeBtn.disabled = false;
    }
  });

  statusEl.append(textSpan, smokeBtn);
}

// --- Feature 1: Editable Table Row Builder ---
function appendEditableRow(item = {}) {
  const tr = document.createElement("tr");

  const tdName = document.createElement("td");
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.className = "table-input row-name";
  nameInput.placeholder = "e.g. Barista Oat Milk";
  nameInput.value = item.name ?? "";
  nameInput.addEventListener("input", () => nameInput.classList.remove("invalid"));
  tdName.appendChild(nameInput);

  const tdQty = document.createElement("td");
  const qtyInput = document.createElement("input");
  qtyInput.type = "number";
  qtyInput.min = "0.1";
  qtyInput.step = "any";
  qtyInput.className = "table-input row-qty";
  qtyInput.value = item.quantity != null && Number(item.quantity) > 0 ? item.quantity : 1;
  qtyInput.addEventListener("input", () => qtyInput.classList.remove("invalid"));
  tdQty.appendChild(qtyInput);

  const tdUnit = document.createElement("td");
  const unitInput = document.createElement("input");
  unitInput.type = "text";
  unitInput.className = "table-input row-unit";
  unitInput.placeholder = "pcs, cartons, L";
  unitInput.value = item.unit ?? "pcs";
  tdUnit.appendChild(unitInput);

  const tdDate = document.createElement("td");
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.className = "table-input row-expiry";
  const hasValidIsoDate =
    typeof item.expiryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.expiryDate);
  dateInput.value = hasValidIsoDate ? item.expiryDate : "";

  const helperWrap = document.createElement("div");
  helperWrap.className = "date-helpers";

  const missingTag = document.createElement("span");
  missingTag.className = "missing-date-tag";
  missingTag.textContent = "Needs date:";
  missingTag.hidden = hasValidIsoDate;

  if (!hasValidIsoDate) {
    dateInput.classList.add("needs-attention");
  }

  const syncDateHighlight = () => {
    const filled = Boolean(dateInput.value);
    dateInput.classList.remove("invalid");
    dateInput.classList.toggle("needs-attention", !filled);
    missingTag.hidden = filled;
  };
  dateInput.addEventListener("input", syncDateHighlight);

  helperWrap.appendChild(missingTag);
  [
    { label: "Today", days: 0 },
    { label: "+2d", days: 2 },
    { label: "+5d", days: 5 },
  ].forEach(({ label, days }) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip-btn";
    chip.textContent = label;
    chip.title = `Set expiry to ${addDaysToTodayIso(days)}`;
    chip.addEventListener("click", () => {
      dateInput.value = addDaysToTodayIso(days);
      syncDateHighlight();
    });
    helperWrap.appendChild(chip);
  });

  tdDate.append(dateInput, helperWrap);

  const tdNotes = document.createElement("td");
  const notesInput = document.createElement("input");
  notesInput.type = "text";
  notesInput.className = "table-input row-notes";
  notesInput.placeholder = "Optional note";
  notesInput.value = item.notes ?? "";
  tdNotes.appendChild(notesInput);

  const tdRemove = document.createElement("td");
  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "remove-row-btn";
  removeBtn.title = "Remove row";
  removeBtn.setAttribute("aria-label", "Remove row");
  removeBtn.textContent = "✕";
  removeBtn.addEventListener("click", () => {
    tr.remove();
    updateDraftCount();
  });
  tdRemove.appendChild(removeBtn);

  tr.append(tdName, tdQty, tdUnit, tdDate, tdNotes, tdRemove);
  scanTbody.appendChild(tr);
  updateDraftCount();
}

// --- Photo Upload & Client-Side Resize ---
photoInput.addEventListener("change", async () => {
  hideBanner(feedbackEl);
  const file = photoInput.files?.[0];
  if (!file) {
    preparedScanImage = null;
    previewWrap.hidden = true;
    scanBtn.disabled = true;
    return;
  }

  scanBtn.disabled = true;
  try {
    const prepared = await prepareImageForScan(file);
    preparedScanImage = prepared;
    photoPreview.src = prepared.previewUrl;
    resizeStats.textContent = `Prepared JPEG: ${formatBytes(prepared.stats.originalBytes)} → ${formatBytes(
      prepared.stats.resizedBytes
    )} (${prepared.stats.width}×${prepared.stats.height}px)`;
    previewWrap.hidden = false;
    scanBtn.disabled = false;
  } catch (err) {
    preparedScanImage = null;
    previewWrap.hidden = true;
    showBanner(feedbackEl, "error", err?.message || "Could not prepare that image.");
  }
});

// --- Gemini Shelf Scan ---
scanBtn.addEventListener("click", async () => {
  if (!preparedScanImage || isScanning) return;

  isScanning = true;
  scanBtn.disabled = true;
  const originalLabel = scanBtn.textContent;
  scanBtn.textContent = "Scanning Shelf with Gemini...";
  hideBanner(feedbackEl);

  try {
    const data = await scanShelfImage(preparedScanImage.inlineDataPart);
    const extracted = Array.isArray(data?.items) ? data.items : [];

    if (data?.isReadablePhoto === false || extracted.length === 0) {
      const reason =
        data?.warningMessage ||
        "Couldn't clearly spot shelf items in that photo. Try a closer, well-lit shot, or add rows manually below.";
      showBanner(feedbackEl, "warn", reason);
      if (scanTbody.querySelectorAll("tr").length === 0) {
        appendEditableRow({ expiryDate: getLocalTodayIso() });
      }
      return;
    }

    scanTbody.innerHTML = "";
    extracted.forEach((item) => appendEditableRow(item));

    const missingDatesCount = extracted.filter(
      (i) => !i.expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(i.expiryDate)
    ).length;

    if (data?.warningMessage || missingDatesCount > 0) {
      const extra =
        missingDatesCount > 0
          ? ` (${missingDatesCount} ${
              missingDatesCount === 1 ? "item has" : "items have"
            } an unreadable date highlighted in amber — pick or tap a date chip before saving.)`
          : "";
      showBanner(feedbackEl, "warn", `${data?.warningMessage || "Scan complete."}${extra}`);
    } else {
      showBanner(
        feedbackEl,
        "ok",
        `Extracted ${extracted.length} ${
          extracted.length === 1 ? "item" : "items"
        }. Review any edits below, then click "Save to Fridge".`
      );
    }
  } catch (err) {
    showBanner(
      feedbackEl,
      "error",
      `Shelf scan failed: ${
        err?.message || String(err)
      }. Any rows already in your table are still safe.`
    );
  } finally {
    isScanning = false;
    scanBtn.textContent = originalLabel;
    scanBtn.disabled = !preparedScanImage;
  }
});

// --- Manual Row Controls ---
manualStartBtn.addEventListener("click", () => {
  hideBanner(feedbackEl);
  appendEditableRow({ unit: "pcs", quantity: 1, expiryDate: "" });
});

addRowBtn.addEventListener("click", () => {
  appendEditableRow({ unit: "pcs", quantity: 1, expiryDate: "" });
});

clearRowsBtn.addEventListener("click", () => {
  scanTbody.innerHTML = "";
  updateDraftCount();
  hideBanner(feedbackEl);
});

// --- Batch Save to Firestore ---
saveFridgeBtn.addEventListener("click", async () => {
  if (isSaving) return;

  const trList = Array.from(scanTbody.querySelectorAll("tr"));
  if (trList.length === 0) {
    showBanner(feedbackEl, "warn", "Add at least one item before saving.");
    return;
  }

  const rowsToSave = [];
  let hasValidationError = false;

  for (const tr of trList) {
    const nameInput = tr.querySelector(".row-name");
    const qtyInput = tr.querySelector(".row-qty");
    const unitInput = tr.querySelector(".row-unit");
    const expiryInput = tr.querySelector(".row-expiry");
    const notesInput = tr.querySelector(".row-notes");

    const name = nameInput.value.trim();
    const quantity = Number(qtyInput.value);
    const expiryDate = expiryInput.value.trim();

    if (!name) {
      nameInput.classList.add("invalid");
      hasValidationError = true;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      qtyInput.classList.add("invalid");
      hasValidationError = true;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      expiryInput.classList.add("invalid");
      hasValidationError = true;
    }

    rowsToSave.push({
      name,
      quantity,
      unit: unitInput.value.trim() || "pcs",
      expiryDate,
      notes: notesInput.value.trim(),
    });
  }

  if (hasValidationError) {
    showBanner(
      feedbackEl,
      "warn",
      "Please complete the highlighted fields (every item needs a name, quantity > 0, and an expiry date) before saving."
    );
    return;
  }

  isSaving = true;
  saveFridgeBtn.disabled = true;
  const originalSaveText = saveFridgeBtn.textContent;
  saveFridgeBtn.textContent = "Saving to Firestore...";

  try {
    const { savedCount } = await saveInventoryItems(rowsToSave);
    scanTbody.innerHTML = "";
    updateDraftCount();
    showBanner(
      feedbackEl,
      "ok",
      `Saved ${savedCount} ${
        savedCount === 1 ? "item" : "items"
      } to Firestore! Switch to "2. Use First" to view sorted urgency & generate daily specials.`
    );
  } catch (err) {
    showBanner(
      feedbackEl,
      "error",
      `Could not save to Firestore: ${err?.message || String(err)}.`
    );
  } finally {
    isSaving = false;
    saveFridgeBtn.disabled = false;
    saveFridgeBtn.textContent = originalSaveText;
  }
});

// ============================================================================
// Phase 2 — Feature 2: Use-First Plan (Red / Amber / Green + 3 Daily Specials)
// ============================================================================

function formatDaysLeftLabel(item) {
  if (item.daysLeft === null) return "Unknown date";
  if (item.daysLeft < 0) {
    const ago = Math.abs(item.daysLeft);
    return `EXPIRED (${ago}d ago)`;
  }
  if (item.daysLeft === 0) return "Expires TODAY";
  if (item.daysLeft === 1) return "1 day left";
  return `${item.daysLeft} days left`;
}

function renderBucketList(ulEl, items, emptyMessage) {
  ulEl.innerHTML = "";
  if (items.length === 0) {
    const li = document.createElement("li");
    li.className = "empty-bucket";
    li.textContent = emptyMessage;
    ulEl.appendChild(li);
    return;
  }

  for (const item of items) {
    const li = document.createElement("li");
    li.className = "item-row";

    const mainDiv = document.createElement("div");
    mainDiv.className = "item-main";

    const titleSpan = document.createElement("span");
    titleSpan.className = "item-title";
    titleSpan.textContent = item.name;

    const qtySpan = document.createElement("span");
    qtySpan.className = "item-qty";
    qtySpan.textContent = `· ${item.quantity} ${item.unit} (exp ${item.expiryDate})`;

    mainDiv.append(titleSpan, qtySpan);

    if (item.notes) {
      const noteSpan = document.createElement("span");
      noteSpan.className = "item-note";
      noteSpan.textContent = `— ${item.notes}`;
      mainDiv.appendChild(noteSpan);
    }

    const rightDiv = document.createElement("div");
    rightDiv.className = "item-right";

    const badge = document.createElement("span");
    badge.className = `expiry-badge ${item.isExpired ? "expired" : item.bucket}`;
    badge.textContent = formatDaysLeftLabel(item);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "remove-row-btn";
    deleteBtn.title = "Mark used / remove from Firestore";
    deleteBtn.setAttribute("aria-label", `Remove ${item.name}`);
    deleteBtn.textContent = "✕";
    deleteBtn.addEventListener("click", async () => {
      deleteBtn.disabled = true;
      try {
        await removeInventoryItem(item.id);
      } catch (err) {
        deleteBtn.disabled = false;
        showBanner(
          specialsFeedbackEl,
          "error",
          `Could not remove item: ${err?.message || String(err)}`
        );
      }
    });

    rightDiv.append(badge, deleteBtn);
    li.append(mainDiv, rightDiv);
    ulEl.appendChild(li);
  }
}

function updateUseFirstUI(rawItems) {
  categorizedState = categorizeInventory(rawItems);
  const { all, red, usableRed, expired, amber, green } = categorizedState;

  useFirstTabBtn.textContent =
    all.length > 0 ? `2. Use First (${all.length})` : "2. Use First";

  countRedEl.textContent = String(red.length);
  countAmberEl.textContent = String(amber.length);
  countGreenEl.textContent = String(green.length);

  renderBucketList(listRedEl, red, "No urgent Red items (≤ 2 days).");
  renderBucketList(listAmberEl, amber, "No Amber items (3–5 days).");
  renderBucketList(listGreenEl, green, "No Green items (6+ days).");

  const expiredNotice =
    expired.length > 0
      ? ` (${expired.length} already-expired ${
          expired.length === 1 ? "item is" : "items are"
        } flagged EXPIRED below and excluded from recipes for food safety.)`
      : "";

  if (usableRed.length > 0) {
    specialsHintEl.textContent = `${usableRed.length} urgent Red ${
      usableRed.length === 1 ? "ingredient" : "ingredients"
    } ready to rescue into 3 daily specials.${expiredNotice}`;
    generateSpecialsBtn.disabled = isGeneratingSpecials;
  } else if (amber.length > 0) {
    specialsHintEl.textContent = `Zero cookable Red items right now — Gemini can suggest 3 specials from your ${amber.length} Amber (3–5d) ${
      amber.length === 1 ? "item" : "items"
    }.${expiredNotice}`;
    generateSpecialsBtn.disabled = isGeneratingSpecials;
  } else {
    specialsHintEl.textContent =
      all.length === 0
        ? "Your fridge inventory is empty. Scan or add items in Tab 1 first!"
        : `No cookable Red (0–2d) or Amber (3–5d) items available right now.${expiredNotice}`;
    generateSpecialsBtn.disabled = true;
  }
}

function renderSpecialsCards(specials) {
  specialsGridEl.innerHTML = "";
  if (!Array.isArray(specials) || specials.length === 0) {
    specialsGridEl.hidden = true;
    return;
  }

  for (const sp of specials) {
    const card = document.createElement("article");
    card.className = "special-card";

    const cat = document.createElement("span");
    cat.className = "special-category";
    cat.textContent = sp.category || "Daily Special";

    const title = document.createElement("h4");
    title.textContent = sp.title || "Chef's Special";

    const pitch = document.createElement("p");
    pitch.className = "special-pitch";
    pitch.textContent = `"${sp.menuPitch || ""}"`;

    const rescued = document.createElement("div");
    rescued.className = "special-tags";
    const rescuedLabel = document.createElement("strong");
    rescuedLabel.textContent = "Rescues: ";
    rescued.append(
      rescuedLabel,
      document.createTextNode((sp.rescuedIngredients || []).join(", "))
    );

    const staples = document.createElement("div");
    staples.className = "special-tags";
    const staplesLabel = document.createElement("strong");
    staplesLabel.textContent = "Pantry staples: ";
    staples.append(
      staplesLabel,
      document.createTextNode((sp.pantryStaples || []).join(", ") || "Standard bar/kitchen basics")
    );

    const prep = document.createElement("p");
    prep.className = "special-prep";
    prep.textContent = sp.prepSummary || "";

    card.append(cat, title, pitch, rescued, staples, prep);
    specialsGridEl.appendChild(card);
  }

  specialsGridEl.hidden = false;
}

generateSpecialsBtn.addEventListener("click", async () => {
  if (isGeneratingSpecials) return;

  const { usableRed, amber } = categorizedState;
  isGeneratingSpecials = true;
  generateSpecialsBtn.disabled = true;
  const originalLabel = generateSpecialsBtn.textContent;
  generateSpecialsBtn.textContent = "Crafting 3 Specials...";
  hideBanner(specialsFeedbackEl);

  try {
    const { specials, usingFallbackAmber, modelUsed } = await generateDailySpecials(
      usableRed,
      amber
    );
    renderSpecialsCards(specials);

    if (usingFallbackAmber) {
      showBanner(
        specialsFeedbackEl,
        "info",
        `Zero urgent Red items — generated 3 specials using your Amber (3–5d) items via ${modelUsed}.`
      );
    } else {
      showBanner(
        specialsFeedbackEl,
        "ok",
        `Generated 3 daily specials rescuing your urgent Red ingredients (${modelUsed})!`
      );
    }
  } catch (err) {
    showBanner(
      specialsFeedbackEl,
      "error",
      `Could not generate specials: ${err?.message || String(err)}`
    );
  } finally {
    isGeneratingSpecials = false;
    generateSpecialsBtn.textContent = originalLabel;
    updateUseFirstUI(categorizedState.all);
  }
});

// Start App Check banner + real-time Firestore inventory listener
initSetupBanner();

if (isConfigured) {
  subscribeToInventory(
    (items) => updateUseFirstUI(items),
    (err) => {
      console.error("[Frix Firestore Listener Error]", err);
      showBanner(
        specialsFeedbackEl,
        "error",
        `Firestore live sync error: ${err?.message || String(err)}`
      );
    }
  );
}
