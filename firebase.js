import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBDWWzusqGTWDGyoiq2_2Dc_JAoU2tlit4",
  authDomain: "waterlevelmonitoringsyst-30a3c.firebaseapp.com",
  databaseURL: "https://waterlevelmonitoringsyst-30a3c-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "waterlevelmonitoringsyst-30a3c",
  storageBucket: "waterlevelmonitoringsyst-30a3c.firebasestorage.app",
  messagingSenderId: "375287711393",
  appId: "1:375287711393:web:f6d623a4c50c7e8f5f12e0",
  measurementId: "G-CKGEQEB1J2"
};

export const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const database = getDatabase(app);