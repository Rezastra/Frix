# Frix — Café & Bakery Shelf Rescue

Built for the **Road-To-DevFest Buildathon**, **Frix** helps café and bakery owners cut food waste and turn soon-to-expire ingredients into profitable daily specials in two quick steps:

1. **Shelf Scan:** Snap or upload a photo of a fridge, dairy chiller, or pastry display. **Gemini (via Firebase AI Logic)** extracts item names, quantities, units, and expiry dates into an editable review table, then batch-saves them to **Cloud Firestore**.
2. **Use-First Plan:** Saved inventory is sorted into **Red** (≤ 2 days left), **Amber** (3–5 days left), and **Green** (6+ days left). One click asks **Gemini** for **3 daily café/bakery specials** built around urgent Red ingredients.

---

## Try It Now — Sample Shelf Photos for Judges

Right-click either photo below → **"Save image as..."**, then upload it in **Tab 1: Shelf Scan** to test Gemini's multimodal extraction and editable review table:

| Sample 1 — Stocked Fridge (Milk, Yogurt, Cheese) | Sample 2 — Café Dairy & Yogurt Chiller |
| :---: | :---: |
| ![Stocked Fridge Sample](public/samples/01-stocked-fridge.jpg) | ![Dairy and Yogurt Chiller Sample](public/samples/02-dairy-yogurt-shelf.jpg) |

More test photos included in [`public/samples/`](public/samples/):
- [`01-stocked-fridge.jpg`](public/samples/01-stocked-fridge.jpg) — Stocked fridge with milk cartons (printed top date), cheese, and Parmalat yogurt packs
- [`02-dairy-yogurt-shelf.jpg`](public/samples/02-dairy-yogurt-shelf.jpg) — Multi-shelf dairy & beverage chiller (milk, bottled yogurt, yogurt cups, cans)
- [`03-bakery-pastry-case.jpg`](public/samples/03-bakery-pastry-case.jpg) — Café & bakery glass pastry case (great for testing missing-date `+2d` quick chips!)
- [`04-expiry-date-label-1.jpg`](public/samples/04-expiry-date-label-1.jpg) — Carton of 6 Free-Range Eggs with a visible `BEST BEFORE` sticker
- [`05-rescued-produce-groceries.jpg`](public/samples/05-rescued-produce-groceries.jpg) — Pantry boxes, coffee bag, canned goods, and fresh produce

*(Photos sourced from Wikimedia Commons under open Creative Commons / Public Domain licenses.)*

---

## Tech Stack

- **Frontend:** Plain HTML, CSS, and Vanilla ES Modules (`index.html`, `style.css`, `src/*.js`) bundled with Vite
- **AI:** **Firebase AI Logic** (`firebase/ai` + `GoogleAIBackend` / Gemini Developer API) with Structured JSON Output (`Schema.object`) — **zero Gemini API keys in client code**
- **Security:** **Firebase App Check** (Google Cloud Fraud Defense / reCAPTCHA Enterprise + localhost debug token support)
- **Database & Hosting:** **Cloud Firestore** (`inventory` collection) + **Firebase Hosting**

---

## Local Development

1. Copy `.env.example` to `.env` (already ignored by `.gitignore`) and fill in your Firebase Web App config, reCAPTCHA Site Key, and App Check debug token.
2. Install dependencies and start the dev server:
   ```bash
   npm install
   npm run dev
   ```
