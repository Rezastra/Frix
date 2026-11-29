import { getGenerativeModel, Schema } from "firebase/ai";
import {
  ai,
  GEMINI_MODEL,
  GEMINI_MODEL_CANDIDATES,
  verifyAppCheckHandshake,
} from "./firebase.js";

/**
 * Structured Output Schema #1 — Shelf Scan
 * In `firebase/ai`, all properties in Schema.object are required by default.
 * Fields that may legitimately be unreadable on a photo use `nullable: true`.
 */
const shelfScanSchema = Schema.object({
  properties: {
    isReadablePhoto: Schema.boolean({
      description:
        "False only if the image is completely blurry, dark, or shows no food, drink, or cafe/bakery shelf items.",
    }),
    warningMessage: Schema.string({
      nullable: true,
      description:
        "Short plain-English note if parts of the photo are blurry, cut off, or some expiry dates were not visible.",
    }),
    items: Schema.array({
      items: Schema.object({
        properties: {
          name: Schema.string({
            description: "Ingredient, beverage, dairy, produce, or bakery item name.",
          }),
          quantity: Schema.number({
            description: "Visible count or numeric amount (use 1 if a single item is shown).",
          }),
          unit: Schema.string({
            description: "Unit label such as cartons, pcs, L, ml, kg, g, tubs, bags, loaves.",
          }),
          expiryDate: Schema.string({
            nullable: true,
            description:
              "Expiry, use-by, or best-before date formatted strictly as YYYY-MM-DD, or null if not visible or unreadable.",
          }),
          notes: Schema.string({
            nullable: true,
            description:
              "Optional short note if the date was hidden, smudged, or calculated from a 'use within X days' label.",
          }),
        },
      }),
    }),
  },
});

/**
 * Structured Output Schema #2 — Use-First 3 Daily Specials
 */
const specialsSchema = Schema.object({
  properties: {
    specials: Schema.array({
      description: "Exactly 3 practical daily specials for a cafe or bakery.",
      items: Schema.object({
        properties: {
          title: Schema.string({
            description: "Catchy chalkboard menu name for the daily special.",
          }),
          category: Schema.string({
            description: "Type such as Specialty Drink, Bakery/Pastry, or Cafe Bite.",
          }),
          rescuedIngredients: Schema.array({
            items: Schema.string(),
            description: "Exact urgent inventory items (and amounts) used in this special.",
          }),
          pantryStaples: Schema.array({
            items: Schema.string(),
            description: "Basic cafe/bakery staples assumed on hand (e.g. espresso, flour, honey, butter).",
          }),
          prepSummary: Schema.string({
            description: "Concise 2-3 sentence prep guide for baristas or bakers.",
          }),
          menuPitch: Schema.string({
            description: "Short appetizing 1-sentence description for customers.",
          }),
        },
      }),
    }),
  },
});

export function getLocalTodayIso() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isRetryableModelError(err) {
  const msg = `${err?.code || ""} ${err?.message || ""}`.toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("deadline expired") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("aborted") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable") ||
    msg.includes("429") ||
    msg.includes("404") ||
    msg.includes("not found")
  );
}

function classifyAiError(err, appCheckOk) {
  const raw = err?.message || String(err);
  if (!appCheckOk || /app\s*check|401|unauthenticated/i.test(raw)) {
    return `App Check token rejected while Enforced: verify your localhost debug token is registered in Firebase Console -> App Check -> Manage debug tokens. (${raw})`;
  }
  if (/403|permission_denied/i.test(raw)) {
    return `Permission denied (403): confirm Firebase AI Logic (Gemini Developer API) is enabled and your App Check debug token is registered. (${raw})`;
  }
  if (/503|deadline expired|timeout|aborted/i.test(raw)) {
    return `Gemini upstream timeout / 503 Deadline expired across fallback models. Wait a few seconds and retry. (${raw})`;
  }
  return raw;
}

/**
 * Calls `generateContent` with:
 * 1) Pre-flight App Check check + detailed console diagnostics (`[Frix AI]`),
 * 2) Explicit SDK `RequestOptions.timeout` + client timeout guard (instead of the 180s SDK default),
 * 3) Automatic retry/fallback across `GEMINI_MODEL_CANDIDATES` on 503 / timeout / 404 errors.
 */
async function generateWithRetryAndFallback({
  contents,
  generationConfig,
  timeoutMs = 20000,
  label = "generateContent",
}) {
  if (!ai) {
    throw new Error("Firebase AI Logic is not initialized. Check your .env values.");
  }

  const appCheckStatus = await verifyAppCheckHandshake();
  if (!appCheckStatus.ok) {
    const err = new Error(
      `App Check failed before calling Gemini (${appCheckStatus.message || appCheckStatus.reason}).`
    );
    console.error(`[Frix AI] ${label} blocked by App Check:`, appCheckStatus);
    throw err;
  }

  let lastError = null;

  for (const modelName of GEMINI_MODEL_CANDIDATES) {
    const startMs = performance.now();
    let timerId = null;
    try {
      console.info(`[Frix AI] ${label}: calling model "${modelName}" (timeout ${timeoutMs}ms)...`);

      const model = getGenerativeModel(
        ai,
        {
          model: modelName,
          ...(generationConfig ? { generationConfig } : {}),
        },
        { timeout: timeoutMs }
      );

      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          reject(new Error(`Client timeout after ${timeoutMs}ms waiting for ${modelName}`));
        }, timeoutMs + 1500);
      });

      const result = await Promise.race([
        model.generateContent(contents),
        timeoutPromise,
      ]);

      const elapsedMs = Math.round(performance.now() - startMs);
      console.info(`[Frix AI] ${label}: "${modelName}" succeeded in ${elapsedMs}ms.`);
      return { result, modelUsed: modelName, elapsedMs };
    } catch (err) {
      lastError = err;
      const elapsedMs = Math.round(performance.now() - startMs);
      console.error(`[Frix AI] ${label}: "${modelName}" failed after ${elapsedMs}ms`, {
        model: modelName,
        code: err?.code,
        message: err?.message,
        customErrorData: err?.customErrorData,
        stack: err?.stack,
        rawError: err,
      });

      if (!isRetryableModelError(err)) {
        break;
      }
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  const friendlyMessage = classifyAiError(lastError, appCheckStatus.ok);
  const wrapped = new Error(friendlyMessage);
  wrapped.cause = lastError;
  throw wrapped;
}

/**
 * Test 0.2 helper: sends a minimal prompt with a 15s per-model timeout and automatic fallback.
 */
export async function pingGemini() {
  const { result, modelUsed, elapsedMs } = await generateWithRetryAndFallback({
    contents: "Reply with the single word: READY",
    generationConfig: {
      maxOutputTokens: 16,
      temperature: 0,
    },
    timeoutMs: 15000,
    label: "Test 0.2 Smoke Ping",
  });

  const text = result.response.text().trim() || "READY";
  return { reply: text, model: modelUsed || GEMINI_MODEL, elapsedMs };
}

/**
 * Downscales large phone camera photos (5–15 MB) on an HTML <canvas> to <= 1280px JPEG.
 */
export async function prepareImageForScan(file, maxDimension = 1280, quality = 0.82) {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Please choose a valid image file (JPEG, PNG, WebP, or HEIC).");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error("Browser could not decode this image format. Try a JPEG or PNG photo."));
      el.src = objectUrl;
    });

    let width = img.naturalWidth;
    let height = img.naturalHeight;

    if (width > maxDimension || height > maxDimension) {
      if (width >= height) {
        height = Math.round((height * maxDimension) / width);
        width = maxDimension;
      } else {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const base64Data = dataUrl.split(",")[1];
    const resizedBytes = Math.round((base64Data.length * 3) / 4);

    return {
      inlineDataPart: {
        inlineData: {
          data: base64Data,
          mimeType: "image/jpeg",
        },
      },
      previewUrl: dataUrl,
      stats: {
        originalBytes: file.size,
        resizedBytes,
        width,
        height,
      },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Feature 1: Sends resized shelf photo + today's local date to Gemini
 * and returns structured JSON matching `shelfScanSchema`.
 */
export async function scanShelfImage(inlineDataPart) {
  const todayIso = getLocalTodayIso();
  const prompt = [
    `You are an inventory assistant for a cafe and bakery. Today's date is ${todayIso}.`,
    "Inspect this fridge, pantry, or counter photo and extract every visible food, beverage, dairy, produce, or bakery ingredient.",
    "Rules:",
    "1. Group identical items that share the same expiry date into a single entry with their combined quantity.",
    "2. Convert any visible expiry, best-before, or use-by date strictly to YYYY-MM-DD. If a label shows only day and month (e.g., '02 DEC'), assume the current year unless that date is more than 30 days in the past, in which case use next year.",
    "3. NEVER invent or guess an unseen expiry date. If an item's date label is facing away, smudged, or absent, set expiryDate to null and explain briefly in notes.",
    "4. If the photo is completely blurry, pitch dark, or contains no food/cafe items at all, set isReadablePhoto to false, items to [], and explain in warningMessage.",
  ].join("\n");

  const { result } = await generateWithRetryAndFallback({
    contents: [prompt, inlineDataPart],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: shelfScanSchema,
      temperature: 0.1,
    },
    timeoutMs: 35000,
    label: "Shelf Scan",
  });

  const rawText = result.response.text();
  return JSON.parse(rawText);
}

/**
 * Feature 2: Generates 3 daily cafe/bakery specials prioritizing non-expired Red items (0–2d left),
 * optionally pairing with Amber items (3–5d left) — or using Amber items if 0 Red items exist.
 */
export async function generateDailySpecials(usableRedItems = [], amberItems = []) {
  const usingFallbackAmber = usableRedItems.length === 0 && amberItems.length > 0;
  const primaryItems = usingFallbackAmber ? amberItems : usableRedItems;

  if (primaryItems.length === 0) {
    throw new Error(
      "No cookable Red (0–2 days) or Amber (3–5 days) ingredients available. Scan or add non-expired items first!"
    );
  }

  const formatLine = (item) =>
    `- ${item.name}: ${item.quantity} ${item.unit} (${
      item.daysLeft === 0 ? "expires TODAY" : `${item.daysLeft}d left`
    }${item.notes ? `, note: ${item.notes}` : ""})`;

  const primaryBlock = primaryItems.map(formatLine).join("\n");
  const secondaryBlock =
    !usingFallbackAmber && amberItems.length > 0
      ? `\nOptional Amber supporting ingredients (3–5 days left):\n${amberItems
          .map(formatLine)
          .join("\n")}`
      : "";

  const prompt = [
    "You are a creative head chef and head barista for an independent cafe and bakery.",
    usingFallbackAmber
      ? "We have zero urgent Red items today, so suggest 3 daily specials that smartly use these Amber (3–5 days left) ingredients before they become urgent:"
      : "Suggest 3 distinct, profitable daily specials for today's menu board that rescue as many of these urgent RED ingredients (expiring in 0–2 days) as possible:",
    primaryBlock,
    secondaryBlock,
    "",
    "Rules:",
    "1. Return EXACTLY 3 daily specials (aim for variety across drinks, pastries/toast, or light cafe plates depending on the ingredients).",
    "2. Every special MUST feature at least one item from the primary list above in `rescuedIngredients`.",
    "3. You may assume standard cafe/bakery pantry staples (espresso, tea, flour, sugar, eggs, butter, salt, cocoa, cinnamon, ice) in `pantryStaples`, but do NOT invent perishable specialty ingredients we don't have.",
    "4. Keep prep practical for a small cafe kitchen.",
  ].join("\n");

  const { result, modelUsed } = await generateWithRetryAndFallback({
    contents: prompt,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: specialsSchema,
      temperature: 0.6,
    },
    timeoutMs: 30000,
    label: "Daily Specials",
  });

  const parsed = JSON.parse(result.response.text());
  return {
    specials: Array.isArray(parsed?.specials) ? parsed.specials.slice(0, 3) : [],
    usingFallbackAmber,
    modelUsed,
  };
}

