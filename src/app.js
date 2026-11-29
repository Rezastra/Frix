import { verifyAppCheckHandshake } from "./firebase.js";
import {
  pingGemini,
  prepareImageForScan,
  scanShelfImage,
  getLocalTodayIso,
} from "./ai.js";
import { pingFirestore, saveInventoryItems } from "./db.js";

// --- DOM Elements ---
const statusEl = document.getElementById("setup-status");
const tabButtons = document.querySelectorAll(".tab-btn");
const panels = {
  scan: document.getElementById("panel-scan"),
  "use-first": document.getElementById("panel-use-first"),
};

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

// --- State ---
let preparedScanImage = null;
let isScanning = false;
let isSaving = false;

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

function showFeedback(kind, message) {
  feedbackEl.hidden = false;
  feedbackEl.className = `status-banner ${kind}`;
  feedbackEl.textContent = message;
}

function hideFeedback() {
  feedbackEl.hidden = true;
  feedbackEl.textContent = "";
}

function updateDraftCount() {
  const count = scanTbody.querySelectorAll("tr").length;
  draftCountEl.textContent = `${count} ${count === 1 ? "item" : "items"}`;
  reviewCard.hidden = count === 0;
}

// --- Tab Switching ---
tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    tabButtons.forEach((b) => b.classList.toggle("active", b === btn));
    Object.entries(panels).forEach(([key, panel]) => {
      const isActive = key === target;
      panel.classList.toggle("active", isActive);
      panel.hidden = !isActive;
    });
  });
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
    "<strong>App Check Verified (Test 0.1)</strong> — Ready to verify Firestore &amp; Gemini.";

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
      textSpan.innerHTML = `<strong>Test 0.2 Passed!</strong> Firestore <code>inventory</code> (${fsRes.count} saved) &amp; Gemini (<code>${aiRes.model}</code> → "${aiRes.reply}") are both live.`;
      smokeBtn.textContent = "Re-run Test 0.2";
    } catch (err) {
      statusEl.className = "status-banner error row-between";
      textSpan.textContent = `Test 0.2 Error: ${err?.message || String(err)} — Make sure both Firestore Database (Test mode) and Firebase AI Logic (Gemini Developer API) are enabled in Firebase Console.`;
      smokeBtn.textContent = "Retry Test 0.2";
    } finally {
      smokeBtn.disabled = false;
    }
  });

  statusEl.append(textSpan, smokeBtn);
}

// --- Feature 1: Editable Table Row Builder (XSS-safe DOM creation) ---
function appendEditableRow(item = {}) {
  const tr = document.createElement("tr");

  // 1. Item Name
  const tdName = document.createElement("td");
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.className = "table-input row-name";
  nameInput.placeholder = "e.g. Barista Oat Milk";
  nameInput.value = item.name ?? "";
  nameInput.addEventListener("input", () => nameInput.classList.remove("invalid"));
  tdName.appendChild(nameInput);

  // 2. Quantity
  const tdQty = document.createElement("td");
  const qtyInput = document.createElement("input");
  qtyInput.type = "number";
  qtyInput.min = "0.1";
  qtyInput.step = "any";
  qtyInput.className = "table-input row-qty";
  qtyInput.value = item.quantity != null && Number(item.quantity) > 0 ? item.quantity : 1;
  qtyInput.addEventListener("input", () => qtyInput.classList.remove("invalid"));
  tdQty.appendChild(qtyInput);

  // 3. Unit
  const tdUnit = document.createElement("td");
  const unitInput = document.createElement("input");
  unitInput.type = "text";
  unitInput.className = "table-input row-unit";
  unitInput.placeholder = "pcs, cartons, L";
  unitInput.value = item.unit ?? "pcs";
  tdUnit.appendChild(unitInput);

  // 4. Expiry Date + Quick Helpers for Unreadable Labels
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

  // 5. Notes
  const tdNotes = document.createElement("td");
  const notesInput = document.createElement("input");
  notesInput.type = "text";
  notesInput.className = "table-input row-notes";
  notesInput.placeholder = "Optional note";
  notesInput.value = item.notes ?? "";
  tdNotes.appendChild(notesInput);

  // 6. Remove Row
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

// --- Photo Upload & Client-Side Resize (Test 1.1) ---
photoInput.addEventListener("change", async () => {
  hideFeedback();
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
    showFeedback("error", err?.message || "Could not prepare that image.");
  }
});

// --- Gemini Shelf Scan (Test 1.2) ---
scanBtn.addEventListener("click", async () => {
  if (!preparedScanImage || isScanning) return;

  isScanning = true;
  scanBtn.disabled = true;
  const originalLabel = scanBtn.textContent;
  scanBtn.textContent = "Scanning Shelf with Gemini...";
  hideFeedback();

  try {
    const data = await scanShelfImage(preparedScanImage.inlineDataPart);
    const extracted = Array.isArray(data?.items) ? data.items : [];

    if (data?.isReadablePhoto === false || extracted.length === 0) {
      const reason =
        data?.warningMessage ||
        "Couldn't clearly spot shelf items in that photo. Try a closer, well-lit shot, or add rows manually below.";
      showFeedback("warn", reason);
      if (scanTbody.querySelectorAll("tr").length === 0) {
        appendEditableRow({ expiryDate: getLocalTodayIso() });
      }
      return;
    }

    // Populate extracted rows into editable table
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
      showFeedback("warn", `${data?.warningMessage || "Scan complete."}${extra}`);
    } else {
      showFeedback(
        "ok",
        `Extracted ${extracted.length} ${
          extracted.length === 1 ? "item" : "items"
        }. Review any edits below, then click "Save to Fridge".`
      );
    }
  } catch (err) {
    showFeedback(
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
  hideFeedback();
  appendEditableRow({ unit: "pcs", quantity: 1, expiryDate: "" });
});

addRowBtn.addEventListener("click", () => {
  appendEditableRow({ unit: "pcs", quantity: 1, expiryDate: "" });
});

clearRowsBtn.addEventListener("click", () => {
  scanTbody.innerHTML = "";
  updateDraftCount();
  hideFeedback();
});

// --- Batch Save to Firestore (Test 1.3) ---
saveFridgeBtn.addEventListener("click", async () => {
  if (isSaving) return;

  const trList = Array.from(scanTbody.querySelectorAll("tr"));
  if (trList.length === 0) {
    showFeedback("warn", "Add at least one item before saving.");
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
    showFeedback(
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
    showFeedback(
      "ok",
      `Saved ${savedCount} ${
        savedCount === 1 ? "item" : "items"
      } to your Firestore "inventory" collection!`
    );
  } catch (err) {
    showFeedback(
      "error",
      `Could not save to Firestore: ${
        err?.message || String(err)
      }. Check that Firestore Database is created in Test Mode.`
    );
  } finally {
    isSaving = false;
    saveFridgeBtn.disabled = false;
    saveFridgeBtn.textContent = originalSaveText;
  }
});

initSetupBanner();
