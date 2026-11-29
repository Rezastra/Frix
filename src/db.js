import {
  collection,
  doc,
  getDocs,
  writeBatch,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase.js";

export const INVENTORY_COLLECTION = "inventory";

/**
 * Computes whole days remaining from today's local midnight to `expiryDate` ("YYYY-MM-DD").
 * Returns null if `expiryDate` is missing or malformed.
 */
export function computeDaysLeft(expiryDate) {
  if (typeof expiryDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    return null;
  }
  const [y, m, d] = expiryDate.split("-").map(Number);
  const expiryLocal = new Date(y, m - 1, d);
  const now = new Date();
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((expiryLocal.getTime() - todayLocal.getTime()) / 86400000);
}

/**
 * Sorts inventory items earliest-expiry first and buckets them into:
 * - `red`: daysLeft <= 2 (includes `isExpired: true` when daysLeft < 0)
 * - `usableRed`: 0 <= daysLeft <= 2 (safe urgent items for Gemini specials)
 * - `expired`: daysLeft < 0 (flagged in Red UI, excluded from recipes for food safety)
 * - `amber`: 3 <= daysLeft <= 5
 * - `green`: daysLeft >= 6 (or unparsed fallback)
 */
export function categorizeInventory(items) {
  const enriched = items
    .map((item) => {
      const daysLeft = computeDaysLeft(item.expiryDate);
      const isExpired = daysLeft !== null && daysLeft < 0;
      let bucket = "green";
      if (daysLeft !== null && daysLeft <= 2) {
        bucket = "red";
      } else if (daysLeft !== null && daysLeft >= 3 && daysLeft <= 5) {
        bucket = "amber";
      }
      return { ...item, daysLeft, isExpired, bucket };
    })
    .sort((a, b) => {
      const da = a.daysLeft ?? 99999;
      const dbVal = b.daysLeft ?? 99999;
      if (da !== dbVal) return da - dbVal;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });

  return {
    all: enriched,
    red: enriched.filter((i) => i.bucket === "red"),
    usableRed: enriched.filter((i) => i.daysLeft !== null && i.daysLeft >= 0 && i.daysLeft <= 2),
    expired: enriched.filter((i) => i.isExpired),
    amber: enriched.filter((i) => i.bucket === "amber"),
    green: enriched.filter((i) => i.bucket === "green"),
  };
}

/**
 * Test 0.2 helper: performs a one-time read on `inventory` to confirm
 * Firestore is provisioned and reachable with App Check.
 */
export async function pingFirestore() {
  if (!db) {
    throw new Error("Firestore is not initialized. Check your .env values.");
  }
  const snapshot = await getDocs(collection(db, INVENTORY_COLLECTION));
  return { count: snapshot.size };
}

/**
 * Saves an array of reviewed shelf items atomically in a single Firestore Batched Write.
 * Appends new documents with auto-generated IDs to `inventory`.
 */
export async function saveInventoryItems(rows) {
  if (!db) {
    throw new Error("Firestore is not initialized.");
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("No items to save.");
  }

  const batch = writeBatch(db);
  const inventoryRef = collection(db, INVENTORY_COLLECTION);

  for (const row of rows) {
    const newDocRef = doc(inventoryRef);
    batch.set(newDocRef, {
      name: row.name.trim(),
      quantity: Number(row.quantity),
      unit: row.unit.trim() || "pcs",
      expiryDate: row.expiryDate.trim(),
      notes: (row.notes || "").trim(),
      createdAt: serverTimestamp(),
    });
  }

  await batch.commit();
  return { savedCount: rows.length };
}

/**
 * Subscribes to live inventory updates via Firestore `onSnapshot`.
 */
export function subscribeToInventory(onItems, onError) {
  if (!db) return () => {};
  const inventoryRef = collection(db, INVENTORY_COLLECTION);
  return onSnapshot(
    inventoryRef,
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      onItems(items);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

/**
 * Deletes a single inventory document when marked used/discarded.
 */
export async function removeInventoryItem(docId) {
  if (!db) {
    throw new Error("Firestore is not initialized.");
  }
  await deleteDoc(doc(db, INVENTORY_COLLECTION, docId));
}
