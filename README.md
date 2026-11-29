# Frix — Café & Bakery Shelf Rescue

**Live Demo:** [https://frix-b7e65.web.app](https://frix-b7e65.web.app)

Built for the **Road-To-DevFest Buildathon**, **Frix** helps café and bakery owners cut food waste and turn soon-to-expire ingredients into profitable daily specials in two quick steps:

1. **Shelf Scan:** Snap or upload a photo of a fridge, dairy chiller, or pastry rack. **Gemini (via Firebase AI Logic)** extracts item names, quantities, units, and expiry dates into an editable review table, then batch-saves them to **Cloud Firestore**.
2. **Use-First Plan:** Saved inventory is sorted into **Red** (≤ 2 days left), **Amber** (3–5 days left), and **Green** (6+ days left). One click asks **Gemini** for **3 daily café/bakery specials** built around urgent Red ingredients.

---

## Try It Now — Sample Shelf Photos for Judges

Right-click either photo below → **"Save image as..."**, then upload it in **Tab 1: Shelf Scan** to test Gemini's multimodal extraction, Red/Amber/Green sorting, and 3-Daily-Specials generation:

| Sample 1 — Café Dairy Shelf (Red Urgency) | Sample 2 — Bakery Chiller (Red + Amber + Green) |
| :---: | :---: |
| ![Cafe Dairy Shelf Sample](public/samples/01-cafe-dairy-expiry.jpg) | ![Bakery Ingredients Chiller Sample](public/samples/02-bakery-ingredients-expiry.jpg) |

All 5 test photos in [`public/samples/`](public/samples/):
1. [`01-cafe-dairy-expiry.jpg`](public/samples/01-cafe-dairy-expiry.jpg) *(clear expiry dates)* — 3 cartons of Barista Oat Milk (`EXP: 2026-11-30`) + 2 tubs of Greek Yogurt (`USE BY: 2026-12-01`)
2. [`02-bakery-ingredients-expiry.jpg`](public/samples/02-bakery-ingredients-expiry.jpg) *(clear expiry dates across Red, Amber & Green)* — 2 Heavy Whipping Cream (`2026-11-30`), 2 Fresh Strawberries (`2026-12-03`), and 1 Unsalted Butter (`2026-12-10`)
3. [`03-juice-creamcheese-expiry.jpg`](public/samples/03-juice-creamcheese-expiry.jpg) *(clear expiry dates)* — 3 Cold-Pressed Orange Juice (`2026-12-01`) + 2 Plain Cream Cheese (`2026-12-04`)
4. [`04-expiry-date-label-1.jpg`](public/samples/04-expiry-date-label-1.jpg) *(clear archival expiry sticker)* — 6 Free-Range Eggs (`BEST BEFORE 29 12 07`, also demonstrates Frix's `EXPIRED` food-safety filter!)
5. [`05-no-expiry-croissants.jpg`](public/samples/05-no-expiry-croissants.jpg) *(no expiry date — edge-case demo)* — 6 fresh butter croissants with **no label**, demonstrating Frix's amber missing-date highlight and `Today` / `+2d` / `+5d` quick chips!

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
