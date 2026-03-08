// Interview questions (edit these as needed)
var QUESTIONS = [
  "Can you walk me through what a typical day looks like for you?",
  "What are some of the everyday activities that are most important for you to do on your own?",
  "How confident do you feel doing those activities right now?",
  "Are there any parts of your daily routine that have become easier or harder for you over time?",
  "When something in your day becomes challenging, what usually helps you manage or work through it?",
  "If you think about the things you do each day, which ones do you feel most confident about, and which ones would you like to feel more confident doing?",
];

// API base URL (backend). Use full URL when backend runs on another port.
var API_BASE = "http://127.0.0.1:8000";

// Silence after speech (ms) before we treat the user as "done" speaking
var SILENCE_AFTER_SPEECH_MS = 2200;

// Minimum speech length (ms) before we consider it a real response (avoid accidental triggers)
var MIN_SPEECH_MS = 800;
