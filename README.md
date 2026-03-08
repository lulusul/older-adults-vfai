# Voice Interview AI

A voice interface that asks 6 questions, waits until you finish speaking (no interruption), and uses an **agent** to decide whether you’ve fully answered. If not, it asks a short follow-up based on **motivational interviewing (MI)** and repeats until it considers the answer complete, then moves to the next question. The agent does not give advice—only follow-up questions when it thinks more is needed.

## Features

- **Non-interrupting listening**: Uses silence detection (about 2.2s after you stop talking) before treating your response as complete.
- **MI-based evaluation**: The backend agent uses MI concepts (exploration, evocation, autonomy) to judge if the answer is complete.
- **Follow-ups only**: No unsolicited advice; the agent only returns a single open-ended follow-up when the answer is incomplete.
- **6 questions**: Configurable in `frontend/config.js` (defaults are MI-style interview questions).

## Setup

### 1. Backend (Python)

```bash
cd voice-ai-interview/backend
python -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env and set OPENAI_API_KEY=sk-your-key
uvicorn app:app --reload --port 8000
```

### 2. Frontend

Serve the frontend over HTTP (required for microphone):

```bash
cd voice-ai-interview/frontend
python -m http.server 8080
# Or: npx serve . -p 8080
```

Open **http://localhost:8080** in the browser (Chrome is most reliable for Web Speech API).

### 3. CORS

The backend allows all origins. For production, set `allow_origins` in `backend/app.py` to your frontend origin.

## Flow

1. You click **Start interview**. The app speaks the first question and starts listening.
2. You answer; the app does not interrupt. After ~2.2s of silence, it treats your turn as complete.
3. The app sends the question and your response(s) to the backend. The agent decides:
   - **Complete** → Move to the next of the 6 questions (or end the interview).
   - **Incomplete** → The agent returns one follow-up question; the app speaks it and listens again. This repeats until the agent marks the answer complete.
4. After all 6 questions, the app thanks you and stops.

## Config

- **Questions**: Edit `QUESTIONS` in `frontend/config.js`.
- **API URL**: Change `API_BASE` in `frontend/config.js` if the backend is not at `http://127.0.0.1:8000`.
- **Silence / minimum speech**: Adjust `SILENCE_AFTER_SPEECH_MS` and `MIN_SPEECH_MS` in `frontend/config.js`.

## Sharing with someone else

To let a colleague run the app on their computer:

**1. Send them the project**
- Zip the whole `voice-ai-interview` folder and email/share it, or
- If you use Git: push to a repo and they can clone it.

**2. What they need**
- **Python 3** (for backend and to serve the frontend)
- **Chrome** (best support for microphone and speech)
- **OpenAI API key** (they use their own key so usage is on their account)

**3. They set it up once**

In a terminal, from the project root:

```bash
# Backend
cd voice-ai-interview/backend
python -m venv venv
source venv/bin/activate          # Windows:  venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
```

They edit `backend/.env` and add their key:
```env
OPENAI_API_KEY=sk-proj-their-key-here
```

**4. They run it every time**

**Terminal 1 – backend:**
```bash
cd voice-ai-interview/backend
source venv/bin/activate            # Windows:  venv\Scripts\activate
uvicorn app:app --reload --port 8000
```

**Terminal 2 – frontend:**
```bash
cd voice-ai-interview/frontend
python -m http.server 8080
```

Then open **http://localhost:8080** in Chrome and allow the microphone when prompted.

**Notes**
- Transcripts are saved on their machine in `~/voice-ai-interview-transcripts/` (or the path in `TRANSCRIPT_DIR` in `.env`).
- If the frontend is on a different machine than the backend, they must set `API_BASE` in `frontend/config.js` to the backend URL (e.g. `http://your-ip:8000`).

## Tech

- **Frontend**: Vanilla JS, Web Speech API (SpeechRecognition + SpeechSynthesis).
- **Backend**: FastAPI, OpenAI (e.g. `gpt-4o-mini`) with a structured JSON response for `is_complete` and optional `follow_up_question`.
