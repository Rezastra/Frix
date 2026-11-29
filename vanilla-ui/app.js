/* ==========================================================================
   Frix — Standalone Vanilla ES6 UI Controller (Mocked In-Memory State)
   No frameworks, no build step, zero backend/API calls.
   ========================================================================== */

(() => {
  "use strict";

  // --- Date & Urgency Utilities (ported from `src/lib/urgency.ts`) ---
  function localToday(d = new Date()) {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  }

  function addDays(isoDate, n) {
    const t = Date.parse(`${isoDate}T00:00:00Z`) + n * 86400000;
    return new Date(t).toISOString().slice(0, 10);
  }

  function daysLeft(expiry, today = localToday()) {
    if (!expiry) return null;
    const a = Date.parse(`${today}T00:00:00Z`);
    const b = Date.parse(`${expiry}T00:00:00Z`);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return Math.round((b - a) / 86400000);
  }

  /** Past = expired, today/tomorrow = today, 2–4 days = soon, 5+ = fresh */
  function urgencyFor(days) {
    if (days === null) return "unknown";
    if (days < 0) return "expired";
    if (days <= 1) return "today";
    if (days <= 4) return "soon";
    return "fresh";
  }

  function pillText(d) {
    if (d === null) return "Check date";
    if (d === 0) return "Today";
    return `${d} day${d === 1 ? "" : "s"} left`;
  }

  // --- Simple In-Memory Application State ---
  let idSeq = 100;
  const nextId = (prefix = "item") => `${prefix}-${++idSeq}`;
  const todayIso = localToday();

  const state = {
    activeTab: "scan", // "scan" | "use"
    photoDataUrl: null,
    isScanning: false,
    draftRows: null, // null when idle, Array<{ key, name, quantity, unit, expiry_date, unreadable }> after scan
    isLoadingSpecials: false,
    specials: [],
    fridgeItems: [
      // "Use today" bucket (includes an EXPIRED ribbon item + 0–1 day items)
      {
        id: "seed-1",
        name: "Whole Milk (Opened)",
        quantity: 2,
        unit: "L",
        expiry_date: addDays(todayIso, -1), // EXPIRED ribbon example
      },
      {
        id: "seed-2",
        name: "Barista Oat Milk",
        quantity: 3,
        unit: "cartons",
        expiry_date: addDays(todayIso, 0), // Today
      },
      {
        id: "seed-3",
        name: "Greek Yogurt",
        quantity: 2,
        unit: "tubs",
        expiry_date: addDays(todayIso, 1), // 1 day left
      },
      // "Plan soon" bucket (2–4 days left)
      {
        id: "seed-4",
        name: "Fresh Strawberries",
        quantity: 3,
        unit: "punnets",
        expiry_date: addDays(todayIso, 2),
      },
      {
        id: "seed-5",
        name: "Heavy Whipping Cream",
        quantity: 2,
        unit: "cartons",
        expiry_date: addDays(todayIso, 4),
      },
      // "Fresh" bucket (5+ days left)
      {
        id: "seed-6",
        name: "Unsalted Butter",
        quantity: 4,
        unit: "blocks",
        expiry_date: addDays(todayIso, 9),
      },
      {
        id: "seed-7",
        name: "Free-Range Eggs",
        quantity: 24,
        unit: "pcs",
        expiry_date: addDays(todayIso, 12),
      },
    ],
  };

  // Mock scan batches cycled when simulating a shelf scan
  const MOCK_SCAN_BATCHES = [
    () => [
      {
        key: nextId("row"),
        name: "Cold-Pressed Orange Juice",
        quantity: "3",
        unit: "bottles",
        expiry_date: addDays(localToday(), 1),
        unreadable: false,
      },
      {
        key: nextId("row"),
        name: "Plain Cream Cheese",
        quantity: "2",
        unit: "tubs",
        expiry_date: addDays(localToday(), 3),
        unreadable: false,
      },
      {
        key: nextId("row"),
        name: "Butter Croissants",
        quantity: "6",
        unit: "pcs",
        expiry_date: "",
        unreadable: true, // Showcases dashed mango warning + +2d / +5d chips
      },
    ],
    () => [
      {
        key: nextId("row"),
        name: "Almond Croissant Filling",
        quantity: "1",
        unit: "tub",
        expiry_date: addDays(localToday(), 0),
        unreadable: false,
      },
      {
        key: nextId("row"),
        name: "Organic Blueberries",
        quantity: "4",
        unit: "punnets",
        expiry_date: addDays(localToday(), 2),
        unreadable: false,
      },
      {
        key: nextId("row"),
        name: "Sourdough Boule",
        quantity: "3",
        unit: "loaves",
        expiry_date: addDays(localToday(), 6),
        unreadable: false,
      },
    ],
  ];
  let mockScanIndex = 0;

  // --- Inline SVG Icon Snippets ---
  const ICONS = {
    trash: `<svg class="icon-md" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>`,
    calendarClock: `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h5"/><path d="M17.5 17.5 16 16.3V14"/><circle cx="16" cy="16" r="6"/></svg>`,
    check: `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`,
  };

  // --- DOM References ---
  const navButtons = document.querySelectorAll("[data-nav-tab]");
  const viewScan = document.getElementById("view-scan");
  const viewUse = document.getElementById("view-use");

  const fileInput = document.getElementById("shelf-file-input");
  const btnUploadShelf = document.getElementById("btn-upload-shelf");
  const uploadBtnLabel = document.getElementById("upload-btn-label");
  const btnSimulateScan = document.getElementById("btn-simulate-scan");
  const simulateBtnLabel = document.getElementById("simulate-btn-label");
  const viewfinderImg = document.getElementById("viewfinder-img");
  const viewfinderPlaceholder = document.getElementById("viewfinder-placeholder");
  const scanOverlay = document.getElementById("scan-overlay");
  const scanErrorBox = document.getElementById("scan-error-box");
  const scanErrorText = document.getElementById("scan-error-text");

  const foundSection = document.getElementById("found-section");
  const foundList = document.getElementById("found-list");
  const btnAddRow = document.getElementById("btn-add-row");
  const btnSaveFridge = document.getElementById("btn-save-fridge");

  const emptyFridgeCard = document.getElementById("empty-fridge-card");
  const btnEmptyGoScan = document.getElementById("btn-empty-go-scan");
  const useContent = document.getElementById("use-content");
  const urgencySectionsRoot = document.getElementById("urgency-sections-root");
  const btnSuggestSpecials = document.getElementById("btn-suggest-specials");
  const specialsBtnLabel = document.getElementById("specials-btn-label");
  const specialsSkeletons = document.getElementById("specials-skeletons");
  const specialsBoard = document.getElementById("specials-board");

  const toastContainer = document.getElementById("toast-container");

  // --- Toast Helper ---
  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 2800);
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

    if (!isScan) {
      renderUseFirstView();
    }
  }

  navButtons.forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.navTab));
  });

  btnEmptyGoScan.addEventListener("click", () => switchTab("scan"));

  // --- Image Shrink & Preview Helper ---
  async function shrinkImageFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.85);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function updateViewfinderUI() {
    const hasPhoto = Boolean(state.photoDataUrl);
    viewfinderImg.hidden = !hasPhoto;
    viewfinderPlaceholder.hidden = hasPhoto;
    if (hasPhoto) {
      viewfinderImg.src = state.photoDataUrl;
    }
    uploadBtnLabel.textContent = hasPhoto ? "Snap another shelf" : "Snap or upload shelf";
    simulateBtnLabel.textContent = hasPhoto
      ? "Scan previewed shelf (mock)"
      : "Simulate shelf scan";

    scanOverlay.hidden = !state.isScanning;
    btnUploadShelf.disabled = state.isScanning;
    btnSimulateScan.disabled = state.isScanning;
  }

  // --- Simulated Scan Execution ---
  function triggerSimulatedScan() {
    if (state.isScanning) return;
    scanErrorBox.hidden = true;
    state.isScanning = true;
    state.draftRows = null;
    renderFoundRows();
    updateViewfinderUI();

    setTimeout(() => {
      state.isScanning = false;
      const factory = MOCK_SCAN_BATCHES[mockScanIndex % MOCK_SCAN_BATCHES.length];
      mockScanIndex += 1;
      state.draftRows = factory();
      updateViewfinderUI();
      renderFoundRows();
    }, 950);
  }

  btnUploadShelf.addEventListener("click", () => {
    fileInput.click();
  });

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!file) return;

    scanErrorBox.hidden = true;
    try {
      state.photoDataUrl = await shrinkImageFile(file);
      updateViewfinderUI();
      triggerSimulatedScan();
    } catch {
      scanErrorText.textContent = "That file doesn't look like a photo. Try another one.";
      scanErrorBox.hidden = false;
    }
  });

  btnSimulateScan.addEventListener("click", () => {
    triggerSimulatedScan();
  });

  // --- Editable Draft Rows Rendering (`ScanTab`) ---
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
      const warn = row.unreadable && !row.expiry_date;

      const card = document.createElement("div");
      card.className = `found-row-card${warn ? " is-warn" : ""}`;

      // Top line: Name input + Trash button
      const top = document.createElement("div");
      top.className = "found-row-top";

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "field-input field-name";
      nameInput.placeholder = "Item name";
      nameInput.setAttribute("aria-label", "Item name");
      nameInput.value = row.name;
      nameInput.addEventListener("input", (e) => {
        row.name = e.target.value;
      });

      const trashBtn = document.createElement("button");
      trashBtn.type = "button";
      trashBtn.className = "btn-trash";
      trashBtn.setAttribute("aria-label", `Remove ${row.name || "row"}`);
      trashBtn.innerHTML = ICONS.trash;
      trashBtn.addEventListener("click", () => {
        state.draftRows = state.draftRows.filter((r) => r.key !== row.key);
        renderFoundRows();
      });

      top.append(nameInput, trashBtn);

      // Second line: Quantity, Unit, Expiry date
      const grid = document.createElement("div");
      grid.className = "found-row-grid";

      const qtyInput = document.createElement("input");
      qtyInput.type = "text";
      qtyInput.inputMode = "decimal";
      qtyInput.className = "field-input";
      qtyInput.setAttribute("aria-label", "Quantity");
      qtyInput.value = row.quantity;
      qtyInput.addEventListener("input", (e) => {
        row.quantity = e.target.value;
      });

      const unitInput = document.createElement("input");
      unitInput.type = "text";
      unitInput.className = "field-input";
      unitInput.setAttribute("aria-label", "Unit");
      unitInput.value = row.unit;
      unitInput.addEventListener("input", (e) => {
        row.unit = e.target.value;
      });

      const dateInput = document.createElement("input");
      dateInput.type = "date";
      dateInput.className = "field-input";
      dateInput.setAttribute("aria-label", "Expiry date");
      dateInput.value = row.expiry_date;
      dateInput.addEventListener("input", (e) => {
        row.expiry_date = e.target.value;
        renderFoundRows();
      });

      grid.append(qtyInput, unitInput, dateInput);
      card.append(top, grid);

      // Unreadable date warning bar + +2d / +5d quick chips
      if (warn) {
        const warnBar = document.createElement("div");
        warnBar.className = "unreadable-bar";

        const label = document.createElement("span");
        label.className = "unreadable-label";
        label.innerHTML = `${ICONS.calendarClock} <span>Date unreadable, please check</span>`;
        warnBar.appendChild(label);

        [2, 5].forEach((n) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "btn-mango-chip";
          chip.textContent = `+${n}d`;
          chip.addEventListener("click", () => {
            row.expiry_date = addDays(localToday(), n);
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
      key: nextId("row"),
      name: "",
      quantity: "1",
      unit: "pcs",
      expiry_date: "",
      unreadable: false,
    });
    renderFoundRows();
  });

  btnSaveFridge.addEventListener("click", () => {
    const valid = (state.draftRows || [])
      .filter((r) => r.name.trim())
      .map((r) => ({
        id: nextId("fridge"),
        name: r.name.trim(),
        quantity: Number(r.quantity) || 1,
        unit: r.unit.trim() || "pcs",
        expiry_date: r.expiry_date || null,
      }));

    if (valid.length === 0) {
      showToast("Add at least one item first.");
      return;
    }

    state.fridgeItems = [...valid, ...state.fridgeItems];
    state.draftRows = null;
    state.photoDataUrl = null;
    updateViewfinderUI();
    renderFoundRows();
    showToast(`${valid.length} item${valid.length === 1 ? "" : "s"} saved to your fridge`);
    switchTab("use");
  });

  // --- Use First View Rendering (`UseFirstTab`) ---
  const URGENCY_SECTIONS = [
    {
      id: "today",
      title: "Use today",
      note: "Expires today or tomorrow",
      dotClass: "tomato",
      edgeClass: "edge-tomato",
      pillClass: "pill-tomato",
    },
    {
      id: "soon",
      title: "Plan soon",
      note: "Two to four days left",
      dotClass: "mango",
      edgeClass: "edge-mango",
      pillClass: "pill-mango",
    },
    {
      id: "fresh",
      title: "Fresh",
      note: "Five days or more",
      dotClass: "matcha",
      edgeClass: "edge-matcha",
      pillClass: "pill-matcha",
    },
  ];

  function getEnrichedItems() {
    const today = localToday();
    return state.fridgeItems
      .map((item) => {
        const days = daysLeft(item.expiry_date, today);
        return { ...item, days, urgency: urgencyFor(days) };
      })
      .sort((a, b) => (a.days ?? 999) - (b.days ?? 999));
  }

  function renderUseFirstView() {
    const items = getEnrichedItems();

    if (items.length === 0) {
      emptyFridgeCard.hidden = false;
      useContent.hidden = true;
      return;
    }

    emptyFridgeCard.hidden = true;
    useContent.hidden = false;
    urgencySectionsRoot.innerHTML = "";

    const usableCount = items.filter((i) => i.urgency !== "expired").length;
    btnSuggestSpecials.disabled = state.isLoadingSpecials || usableCount === 0;

    URGENCY_SECTIONS.forEach((sec) => {
      const list = items.filter((i) =>
        sec.id === "today"
          ? i.urgency === "today" || i.urgency === "expired"
          : sec.id === "soon"
          ? i.urgency === "soon" || i.urgency === "unknown"
          : i.urgency === "fresh"
      );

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
          const isExpired = item.urgency === "expired";
          const li = document.createElement("li");
          li.className = `fridge-item-card ${isExpired ? "edge-tomato" : sec.edgeClass}`;

          if (isExpired) {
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

          if (isExpired) {
            const expWarn = document.createElement("p");
            expWarn.className = "expired-warning-text";
            expWarn.textContent = "Past its date. Please check and discard.";
            info.appendChild(expWarn);
          } else {
            const pill = document.createElement("span");
            pill.className = `days-pill ${
              item.days === null ? "pill-unknown" : sec.pillClass
            }`;
            pill.textContent = pillText(item.days);
            info.appendChild(pill);
          }

          const usedBtn = document.createElement("button");
          usedBtn.type = "button";
          usedBtn.className = "btn-used";
          usedBtn.setAttribute("aria-label", `Mark ${item.name} as used`);
          usedBtn.innerHTML = `${ICONS.check} <span>Used</span>`;
          usedBtn.addEventListener("click", () => {
            state.fridgeItems = state.fridgeItems.filter((x) => x.id !== item.id);
            renderUseFirstView();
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

  // --- Mock Chalkboard Daily Specials Generator ---
  function buildMockSpecialsFromFridge() {
    const usable = getEnrichedItems().filter((i) => i.urgency !== "expired");
    const urgentNames = usable
      .filter((i) => i.urgency === "today" || i.urgency === "soon")
      .map((i) => i.name);

    const pick = (idx, fallback) => urgentNames[idx] || usable[idx]?.name || fallback;

    return [
      {
        category: "Signature Drink",
        title: "Honey-Cardamom Oat Cortado",
        rescues: [pick(0, "Barista Oat Milk")],
        steps: [
          "Steam chilled barista oat milk with a pinch of ground cardamom until velvety.",
          "Pull a double ristretto shot over raw wildflower honey.",
          "Pour steamed oat milk into a warm Gibraltar glass and dust with cinnamon.",
        ],
        pitch: "Velvety spiced oat cortado kissed with wildflower honey — brewed to warm your morning.",
      },
      {
        category: "Bakery Special",
        title: "Roasted Strawberry & Whipped Yogurt Brioche",
        rescues: [pick(1, "Greek Yogurt"), pick(2, "Fresh Strawberries")],
        steps: [
          "Roast halved strawberries with brown sugar and vanilla at 200°C for 10 minutes.",
          "Whip thick Greek yogurt with lemon zest and a splash of cream.",
          "Spoon warm ruby berries and citrus yogurt onto toasted buttered brioche.",
        ],
        pitch: "Warm jammy roasted berries over cloud-whipped lemon yogurt on golden brioche.",
      },
      {
        category: "Afternoon Treat",
        title: "Chantilly Berry Cold-Foam Iced Latte",
        rescues: [pick(3, "Heavy Whipping Cream"), pick(0, "Barista Oat Milk")],
        steps: [
          "Muddle ripe berries with a touch of cane syrup in the bottom of a tall glass.",
          "Add ice, barista oat milk, and two shots of espresso.",
          "Float softly whipped sweet cream on top for a layered café dessert drink.",
        ],
        pitch: "Crisp iced oat espresso crowned with house-whipped berry Chantilly cream.",
      },
    ];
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
      cat.textContent = sp.category;

      const title = document.createElement("h3");
      title.className = "chalk-title";
      title.textContent = sp.title;

      card.append(cat, title);

      if (sp.rescues && sp.rescues.length > 0) {
        const rescuesWrap = document.createElement("div");
        rescuesWrap.className = "chalk-rescues";
        sp.rescues.forEach((r) => {
          const pill = document.createElement("span");
          pill.className = "chalk-rescue-pill";
          pill.textContent = r;
          rescuesWrap.appendChild(pill);
        });
        card.appendChild(rescuesWrap);
      }

      const ol = document.createElement("ol");
      ol.className = "chalk-steps";
      sp.steps.slice(0, 3).forEach((stepText) => {
        const li = document.createElement("li");
        li.textContent = stepText;
        ol.appendChild(li);
      });

      const pitch = document.createElement("p");
      pitch.className = "chalk-pitch";
      pitch.textContent = `"${sp.pitch}"`;

      card.append(ol, pitch);
      specialsBoard.appendChild(card);
    });
  }

  btnSuggestSpecials.addEventListener("click", () => {
    if (state.isLoadingSpecials) return;
    state.isLoadingSpecials = true;
    renderSpecialsBoard();
    renderUseFirstView();

    setTimeout(() => {
      state.isLoadingSpecials = false;
      state.specials = buildMockSpecialsFromFridge();
      renderSpecialsBoard();
      renderUseFirstView();
    }, 650);
  });

  // Initial mount
  updateViewfinderUI();
  renderFoundRows();
  renderUseFirstView();
  renderSpecialsBoard();
})();
