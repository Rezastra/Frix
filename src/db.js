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
 * Subscribes to live inventory updates (used in Phase 2 Use-First tab).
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
