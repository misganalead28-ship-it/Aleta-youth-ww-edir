import { initializeApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: "AIzaSyC9lm-pYX5yZZUTW53te9sqwMQ7u80GN2A",
  authDomain: "performance-tracker-fcd90.firebaseapp.com",
  projectId: "performance-tracker-fcd90",
  storageBucket: "performance-tracker-fcd90.firebasestorage.app",
  messagingSenderId: "451877391872",
  appId: "1:451877391872:web:a049c9d85b45c6ea4a12e5",
  measurementId: "G-DJYQ786GXZ",
};

const app = initializeApp(firebaseConfig);
export let analytics: Analytics | null = null;
if (typeof window !== "undefined") {
  isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
      }
    })
    .catch(() => {});
}

export const db = getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);
export default app;
