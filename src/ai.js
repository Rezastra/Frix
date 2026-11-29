import { getGenerativeModel, Schema } from "firebase/ai";
import { ai, GEMINI_MODEL } from "./firebase.js";

/**
 * Structured Output Schema #1 — Shelf Scan
 * Note: In `firebase/ai`, all properties in Schema.object are required by default.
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
 * Returns today's local date formatted as YYYY-MM-DD (avoids UTC midnight shift).
 */
export function getLocalTodayIso() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Test 0.2 helper: sends a tiny text prompt to Gemini via Firebase AI Logic
 * to confirm the Gemini Developer API backend and model are active.
 */
export async function pingGemini() {
  if (!ai) {
    throw new Error("Firebase AI Logic is not initialized. Check your .env values.");
  }
  const model = getGenerativeModel(ai, { model: GEMINI_MODEL });
  const result = await model.generateContent("Reply with the single word: READY");
  const text = result.response.text().trim();
  return { reply: text, model: GEMINI_MODEL };
}

/**
 * Downscales large phone camera photos (5–15 MB) on an HTML <canvas> to <= 1280px JPEG
 * before base64 encoding, cutting upload size to < 400 KB for fast hackathon Wi-Fi scans.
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
 * Feature 1: Sends the resized shelf photo + today's local date to Gemini
 * and returns guaranteed structured JSON matching `shelfScanSchema`.
 */
export async function scanShelfImage(inlineDataPart) {
  if (!ai) {
    throw new Error("Firebase AI Logic is not initialized.");
  }

  const scanModel = getGenerativeModel(ai, {
    model: GEMINI_MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: shelfScanSchema,
      temperature: 0.1,
    },
  });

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

  const result = await scanModel.generateContent([prompt, inlineDataPart]);
  const rawText = result.response.text();
  return JSON.parse(rawText);
}
