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
export const GEMINI_MODEL = "gemini-3.8-flash";

let app = null;
let appCheck = null;
let db = null;
let ai = null;

if (isConfigured) {
  app = initializeApp(firebaseConfig);

  // Localhost VIP pass for App Check (stripped automatically in production builds)
  if (import.meta.env.DEV) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN =
      !rawDebugToken || rawDebugToken === "true" ? true : rawDebugToken;
  }

  appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
    isTokenAutoRefreshEnabled: true,
  });

  db = getFirestore(app);
  ai = getAI(app, { backend: new GoogleAIBackend() });
}

/**
 * Triggers an App Check token exchange on load so:
 * 1) On first run (`VITE_APPCHECK_DEBUG_TOKEN=true`), Firebase immediately prints
 *    the generated debug UUID in the browser DevTools Console.
 * 2) Once that UUID is registered in Firebase Console -> App Check -> Manage debug tokens,
 *    this resolves cleanly to confirm Test 0.1 passed!
 */
export async function verifyAppCheckHandshake() {
  if (!isConfigured || !appCheck) {
    return { ok: false, reason: "missing-env", missingEnvKeys };
  }
  try {
    const result = await getToken(appCheck, false);
    return {
      ok: Boolean(result?.token),
      usingCustomUuid:
        Boolean(rawDebugToken) && rawDebugToken !== "true",
    };
  } catch (error) {
    return {
      ok: false,
      reason: "unregistered-or-invalid-token",
      message: error?.message || String(error),
    };
  }
}

export { app, appCheck, db, ai };
