import { initializeApp } from "firebase/app";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken,
} from "firebase/app-check";
import { getFirestore } from "firebase/firestore";
import { getAI, GoogleAIBackend } from "firebase/ai";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim(),
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim(),
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim(),
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim(),
};

const recaptchaSiteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY?.trim();
const rawDebugToken = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN?.trim();

const requiredEnvMap = {
  VITE_FIREBASE_API_KEY: firebaseConfig.apiKey,
  VITE_FIREBASE_AUTH_DOMAIN: firebaseConfig.authDomain,
  VITE_FIREBASE_PROJECT_ID: firebaseConfig.projectId,
  VITE_FIREBASE_STORAGE_BUCKET: firebaseConfig.storageBucket,
  VITE_FIREBASE_MESSAGING_SENDER_ID: firebaseConfig.messagingSenderId,
  VITE_FIREBASE_APP_ID: firebaseConfig.appId,
  VITE_RECAPTCHA_SITE_KEY: recaptchaSiteKey,
};

export const missingEnvKeys = Object.entries(requiredEnvMap)
  .filter(([, value]) => !value)
  .map(([key]) => key);

export const isConfigured = missingEnvKeys.length === 0;

/**
 * Primary Flash model + automatic fallback chain for Firebase AI Logic (Gemini Developer API).
 * - `gemini-3.5-flash-lite`: Official @firebase/ai v3.1.0 fast default (Spark free tier, multimodal + JSON schema)
 * - `gemini-2.5-flash`: Active Gemini Developer API Flash model fallback
 * - `gemini-4-hydrogen`: Active general-use Spark-eligible fallback
 * (Note: `gemini-2.0-flash` was shut down June 1, 2026; `gemini-3.8-flash` can hit 503 timeouts under load.)
 */
export const GEMINI_MODEL_CANDIDATES = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-4-hydrogen",
];
export const GEMINI_MODEL = GEMINI_MODEL_CANDIDATES[0];

const isLocalhost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");

let app = null;
let appCheck = null;
let db = null;
let ai = null;

if (isConfigured) {
  app = initializeApp(firebaseConfig);

  // Enable App Check Debug Provider BEFORE initializeAppCheck whenever running on localhost / dev.
  // Reuses your saved UUID in VITE_APPCHECK_DEBUG_TOKEN if set, or `true` to auto-generate one.
  if (import.meta.env.DEV || isLocalhost) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN =
      !rawDebugToken || rawDebugToken === "true" ? true : rawDebugToken;
  }

  appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
    isTokenAutoRefreshEnabled: true,
  });

  db = getFirestore(app);

  // Official Firebase AI Logic initialization targeting the Gemini Developer API
  ai = getAI(app, { backend: new GoogleAIBackend() });
}

/**
 * Verifies that App Check can mint/exchange a valid token right now.
 * Separates App Check enforcement issues (401/403) from upstream Gemini model timeouts (503).
 */
export async function verifyAppCheckHandshake() {
  if (!isConfigured || !appCheck) {
    return { ok: false, reason: "missing-env", missingEnvKeys };
  }
  try {
    const result = await getToken(appCheck, false);
    return {
      ok: Boolean(result?.token),
      usingCustomUuid: Boolean(rawDebugToken) && rawDebugToken !== "true",
    };
  } catch (error) {
    console.error("[Frix App Check Error]", {
      code: error?.code,
      message: error?.message,
      customData: error?.customData,
      error,
    });
    return {
      ok: false,
      reason: "unregistered-or-invalid-token",
      message: error?.message || String(error),
    };
  }
}

export { app, appCheck, db, ai };
