"""
Voice Interview API: Agent that evaluates whether a user has fully answered
a question using motivational interviewing (MI) principles. Only asks follow-up
questions when the answer is incomplete; never gives unsolicited advice.
"""

import json
import logging
import os
from datetime import datetime
from pathlib import Path
from typing import Optional

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from openai import OpenAI
from pydantic import BaseModel, Field

load_dotenv()

app = FastAPI(title="Voice Interview Agent API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

client = OpenAI(api_key=os.environ.get("OPENAI_API_KEY"))


# --- Request/Response models ---

class Turn(BaseModel):
    """A single Q&A turn (either initial question or follow-up)."""
    role: str = Field(..., description="'assistant' for question, 'user' for response")
    content: str


class EvaluateRequest(BaseModel):
    """Request to evaluate if the user has fully answered the current question."""
    current_question: str = Field(..., description="The question we are evaluating the answer for")
    conversation_turns: list[Turn] = Field(
        ...,
        description="Full conversation so far for this question (questions and user responses in order)"
    )
    question_index: int = Field(..., ge=0, description="Which of the 6 questions this is (0-5)")


class EvaluateResponse(BaseModel):
    """Response indicating whether the answer is complete and optional follow-up."""
    is_complete: bool = Field(..., description="True if the user has given a sufficiently complete answer")
    follow_up_question: Optional[str] = Field(
        None,
        description="If is_complete is False, one open-ended follow-up question to elicit more. Null if complete."
    )
    reasoning: str = Field(..., description="Brief internal reasoning (MI-based) for the decision")


# --- Motivational Interviewing system prompt ---

EVALUATOR_SYSTEM_PROMPT = """You are an expert in motivational interviewing (MI). Your only job is to decide whether a person has given a *complete enough* answer to a specific question in a voice interview.

## Your task
- You will receive: (1) the current interview question, (2) the conversation so far for that question (the question plus any follow-ups, and the user's responses).
- Decide: Has the person given a sufficiently complete answer to the *original* question?
- If yes: set is_complete to true and leave follow_up_question null.
- If no: set is_complete to false and you MUST provide exactly one short, open-ended follow-up question in "follow_up_question". Never leave follow_up_question null or empty when is_complete is false. Do NOT give advice—only ask a follow-up that invites them to elaborate (e.g., "What was that like for you?" "Can you say more about that?" "What did you notice?").

## MI principles for "complete answer"
Use these ideas to judge completeness (you are not conducting MI yourself; you are judging if they have *answered* the question):
- **Exploration**: Have they had a chance to express their own perspective and experience? A complete answer usually has some depth (not just one word or a vague phrase).
- **Evocation**: Have they said enough that we understand their view on the topic of the question? We are not demanding perfection—we are avoiding moving on when they have barely responded or only given a surface answer.
- **Autonomy**: We do not push; we only ask one follow-up at a time. If they have given a reasonable, substantive response (even if brief), that can be complete.
- **Resistance**: If the answer is very short, dismissive, or unclear, a gentle follow-up is appropriate. If they have clearly engaged and shared something meaningful, treat as complete.

## Rules
- Do NOT give any advice, tips, or unsolicited information. Only output: is_complete, follow_up_question (if incomplete), and reasoning.
- Follow-up questions must be open-ended and neutral. No leading questions, no advice embedded in the question.
- Keep follow-up questions concise and natural for a voice assistant to speak (one short sentence).
- If in doubt between "complete" and "incomplete", prefer "complete" so we do not over-question the user.

## Output format
Respond with a single JSON object with exactly these keys:
- "is_complete" (boolean): true if the answer is complete, false otherwise
- "follow_up_question" (string): when is_complete is false you MUST include a short follow-up question here; when is_complete is true use null
- "reasoning" (string): brief explanation of your decision
"""


def build_user_message(req: EvaluateRequest) -> str:
    """Build the user message for the LLM from the request."""
    lines = [
        f"**Current interview question (question #{req.question_index + 1}):**",
        req.current_question,
        "",
        "**Conversation so far for this question:**",
    ]
    for t in req.conversation_turns:
        lines.append(f"{t.role.upper()}: {t.content}")
    return "\n".join(lines)


@app.post("/evaluate", response_model=EvaluateResponse)
def evaluate(req: EvaluateRequest) -> EvaluateResponse:
    """Evaluate whether the user has fully answered the current question. Returns completion status and optional follow-up."""
    if not client.api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")

    user_message = build_user_message(req)

    try:
        response = client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[
                {"role": "system", "content": EVALUATOR_SYSTEM_PROMPT},
                {"role": "user", "content": user_message},
            ],
            response_format={"type": "json_object"},
            temperature=0.3,
        )
    except Exception as e:
        log.exception("LLM request failed")
        raise HTTPException(status_code=502, detail=f"LLM request failed: {str(e)}")

    text = response.choices[0].message.content
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        log.error("Invalid JSON from LLM: %s", text[:200] if text else "(empty)")
        raise HTTPException(status_code=502, detail="Invalid JSON from LLM")

    is_complete = data.get("is_complete", False)
    follow_up = data.get("follow_up_question")
    reasoning = data.get("reasoning", "")

    if is_complete:
        follow_up = None
    elif not follow_up or not str(follow_up).strip():
        # LLM said incomplete but gave no follow-up; use a safe fallback so we don't re-ask the same question
        follow_up = "Could you say a bit more about that?"

    return EvaluateResponse(
        is_complete=is_complete,
        follow_up_question=follow_up,
        reasoning=reasoning,
    )


class SpeakRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4096)


class SaveTranscriptRequest(BaseModel):
    transcript: str = Field(..., description="Full interview transcript text to save")


@app.post("/speak")
def speak(req: SpeakRequest) -> Response:
    """Return TTS audio (MP3) for the given text. Uses best available model, fallback to tts-1-hd."""
    if not client.api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")

    # Prefer newer conversational model; fall back to tts-1-hd if not available
    try:
        speech = client.audio.speech.create(
            model="gpt-4o-mini-tts",
            voice="marin",
            input=req.text,
            instructions="Speak in a warm, calm, and empathetic tone. Sound like a supportive person having a natural conversation, not a robot reading a script. Use natural pacing and slight variation in tone, as if you are gently asking a question or listening.",
        )
        return Response(content=speech.read(), media_type="audio/mpeg")
    except Exception as e1:
        log.warning("gpt-4o-mini-tts failed (%s), trying tts-1-hd", e1)
        try:
            speech = client.audio.speech.create(
                model="tts-1-hd",
                voice="shimmer",
                input=req.text,
            )
            return Response(content=speech.read(), media_type="audio/mpeg")
        except Exception as e2:
            log.exception("TTS failed (both models)")
            raise HTTPException(status_code=502, detail=f"TTS failed: {str(e2)}")


def _transcript_dir() -> Path:
    raw = os.environ.get("TRANSCRIPT_DIR", "")
    if raw:
        return Path(raw).expanduser().resolve()
    return Path.home() / "voice-ai-interview-transcripts"


@app.post("/save-transcript")
def save_transcript(req: SaveTranscriptRequest) -> dict:
    """Save the interview transcript to a timestamped file in the transcript folder."""
    folder = _transcript_dir()
    folder.mkdir(parents=True, exist_ok=True)
    now = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    path = folder / f"transcript_{now}.txt"
    path.write_text(req.transcript, encoding="utf-8")
    log.info("Saved transcript to %s", path)
    return {"saved_to": str(path), "status": "ok"}


@app.get("/health")
def health():
    return {"status": "ok"}
