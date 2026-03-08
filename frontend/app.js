(function () {
  "use strict";

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;

  const el = {
    currentQ: document.getElementById("current-q"),
    progressFill: document.getElementById("progress-fill"),
    currentPrompt: document.getElementById("current-prompt"),
    status: document.getElementById("status"),
    transcript: document.getElementById("transcript"),
    btnStart: document.getElementById("btn-start"),
    btnPause: document.getElementById("btn-pause"),
    btnStop: document.getElementById("btn-stop"),
  };

  let state = {
    questionIndex: 0,
    turnsForCurrentQuestion: [],
    interviewLog: [],
    paused: false,
    isListening: false,
    isSpeaking: false,
    recognition: null,
    silenceTimeout: null,
    speechStartTime: null,
    fullTranscript: "",
  };

  if (synth && synth.onvoiceschanged !== undefined) {
    synth.onvoiceschanged = function () { synth.getVoices(); };
  }

  function unlockAudio() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx();
      if (ctx.state === "suspended") ctx.resume();
      var buf = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch (e) {}
  }

  function setStatus(text, className = "") {
    el.status.textContent = text;
    el.status.className = "status " + className;
  }

  function setPrompt(text) {
    el.currentPrompt.textContent = text;
  }

  function setTranscript(text) {
    el.transcript.textContent = text || "";
  }

  function updateProgress() {
    const p = (state.questionIndex / QUESTIONS.length) * 100;
    el.progressFill.style.width = p + "%";
    el.currentQ.textContent = state.questionIndex + 1;
  }

  function pickNaturalVoice() {
    var voices = synth.getVoices();
    if (!voices.length) return null;
    var preferred = [
      "Samantha", "Karen", "Daniel", "Alex",
      "Google US English", "Microsoft Zira", "Microsoft Aria",
      "Samantha (Enhanced)", "Moira", "Kate"
    ];
    for (var i = 0; i < preferred.length; i++) {
      for (var j = 0; j < voices.length; j++) {
        if (voices[j].name.indexOf(preferred[i]) !== -1 && voices[j].lang.indexOf("en") !== -1) {
          return voices[j];
        }
      }
    }
    for (var k = 0; k < voices.length; k++) {
      if (voices[k].lang === "en-US" || voices[k].lang === "en_US") return voices[k];
    }
    return voices[0];
  }

  function speakWithBrowser(text, done) {
    var u = new SpeechSynthesisUtterance(text);
    u.rate = 0.92;
    u.pitch = 1.02;
    var v = pickNaturalVoice();
    if (v) u.voice = v;
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
    setTimeout(done, 15000);
  }

  function speak(text) {
    return new Promise(function (resolve) {
      if (!text || !text.trim()) {
        resolve();
        return;
      }
      state.isSpeaking = true;
      setStatus("Speaking…", "listening");

      var resolved = false;
      function done() {
        if (resolved) return;
        resolved = true;
        state.isSpeaking = false;
        resolve();
      }

      if (typeof API_BASE !== "undefined" && API_BASE) {
        fetch(API_BASE + "/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: text }),
        })
          .then(function (res) {
            if (!res.ok) throw new Error(res.status + " " + res.statusText);
            return res.blob();
          })
          .then(function (blob) {
            if (blob.size < 100) {
              throw new Error("Empty or invalid audio");
            }
            var url = URL.createObjectURL(blob);
            var audio = new Audio(url);
            audio.onended = function () {
              URL.revokeObjectURL(url);
              done();
            };
            audio.onerror = function () {
              URL.revokeObjectURL(url);
              setStatus("Using browser voice (audio failed).", "error");
              speakWithBrowser(text, done);
            };
            audio.play().catch(function (err) {
              URL.revokeObjectURL(url);
              setStatus("Using browser voice (playback blocked).", "error");
              speakWithBrowser(text, done);
            });
          })
          .catch(function (err) {
            setStatus("Speaking (browser voice — server: " + (err.message || "unavailable") + ")", "listening");
            if (synth) speakWithBrowser(text, done);
            else done();
          });
      } else {
        if (synth) speakWithBrowser(text, done);
        else done();
      }
    });
  }

  function startListening() {
    if (!SpeechRecognition) {
      setStatus("Speech recognition is not supported in this browser.", "error");
      return;
    }

    state.recognition = state.recognition || new SpeechRecognition();
    const rec = state.recognition;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";

    state.fullTranscript = "";
    state.speechStartTime = null;

    rec.onresult = function (event) {
      let interim = "";
      let final = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const r = event.results[i];
        const t = r[0].transcript;
        if (r.isFinal) {
          final += t;
          if (!state.speechStartTime) state.speechStartTime = Date.now();
        } else {
          interim += t;
        }
      }
      if (final) state.fullTranscript += final;
      setTranscript(state.fullTranscript + interim);
      resetSilenceTimeout();
    };

    rec.onspeechend = function () {
      resetSilenceTimeout();
    };

    rec.onend = function () {
      if (state.isListening) {
        rec.start();
      }
    };

    rec.onerror = function (event) {
      if (event.error === "no-speech" || event.error === "aborted") return;
      setStatus("Recognition error: " + event.error, "error");
    };

    state.isListening = true;
    setStatus("Listening… speak your answer. I won’t interrupt.", "listening");
    setTranscript("");
    rec.start();
  }

  function resetSilenceTimeout() {
    if (state.silenceTimeout) clearTimeout(state.silenceTimeout);
    state.silenceTimeout = setTimeout(function () {
      state.silenceTimeout = null;
      onUserFinishedSpeaking();
    }, SILENCE_AFTER_SPEECH_MS);
  }

  function stopListening() {
    state.isListening = false;
    if (state.silenceTimeout) {
      clearTimeout(state.silenceTimeout);
      state.silenceTimeout = null;
    }
    if (state.recognition) {
      try {
        state.recognition.stop();
      } catch (_) {}
    }
    setStatus("");
  }

  function onUserFinishedSpeaking() {
    if (!state.isListening) return;
    const text = (state.fullTranscript || "").trim();
    const duration = state.speechStartTime ? Date.now() - state.speechStartTime : 0;

    if (duration < MIN_SPEECH_MS && !text) {
      resetSilenceTimeout();
      return;
    }

    stopListening();

    if (!text) {
      setStatus("No speech detected. I’ll ask again.", "error");
      runCycleForCurrentQuestion();
      return;
    }

    state.turnsForCurrentQuestion.push({ role: "user", content: text });
    setStatus("Checking your answer…", "evaluating");

    evaluateAndContinue(text);
  }

  function getCurrentQuestion() {
    return QUESTIONS[state.questionIndex] || null;
  }

  function buildTranscriptText(log, currentQuestion, currentTurns) {
    var lines = ["Voice Interview – Transcript", "========================", ""];
    var n = 1;
    for (var i = 0; i < log.length; i++) {
      var entry = log[i];
      lines.push("Question " + n + ": " + entry.question);
      for (var j = 0; j < entry.turns.length; j++) {
        var t = entry.turns[j];
        if (t.role === "user") lines.push("Response: " + t.content);
        else lines.push("Follow-up: " + t.content);
      }
      lines.push("");
      n += 1;
    }
    if (currentQuestion && currentTurns && currentTurns.length > 0) {
      lines.push("Question " + n + " (in progress): " + currentQuestion);
      for (var k = 0; k < currentTurns.length; k++) {
        var turn = currentTurns[k];
        if (turn.role === "user") lines.push("Response: " + turn.content);
        else lines.push("Follow-up: " + turn.content);
      }
    }
    return lines.join("\n");
  }

  function saveTranscript(transcriptText) {
    if (!transcriptText || !transcriptText.trim()) return;
    if (typeof API_BASE !== "undefined" && API_BASE) {
      fetch(API_BASE + "/save-transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: transcriptText }),
      })
        .then(function (res) {
          if (!res.ok) throw new Error(res.statusText);
          return res.json();
        })
        .then(function (data) {
          setStatus("Transcript saved to " + (data.saved_to || "folder."), "listening");
        })
        .catch(function (err) {
          setStatus("Transcript could not be saved: " + err.message, "error");
          downloadTranscriptFallback(transcriptText);
        });
    } else {
      downloadTranscriptFallback(transcriptText);
    }
  }

  function downloadTranscriptFallback(text) {
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "voice-interview-transcript_" + new Date().toISOString().slice(0, 19).replace(/:/g, "-") + ".txt";
    a.click();
    URL.revokeObjectURL(url);
    setStatus("Transcript downloaded (server unavailable).", "listening");
  }

  function evaluateAndContinue(lastUserText) {
    const currentQuestion = getCurrentQuestion();
    if (!currentQuestion) {
      setStatus("No question found.", "error");
      return;
    }

    // Build full conversation: start with initial question if this is first response
    const turns = state.turnsForCurrentQuestion.length === 0
      ? [{ role: "assistant", content: currentQuestion }, { role: "user", content: lastUserText }]
      : state.turnsForCurrentQuestion.map(function (t) {
          return { role: t.role, content: t.content };
        });

    const body = {
      current_question: currentQuestion,
      conversation_turns: turns,
      question_index: state.questionIndex,
    };

    fetch(API_BASE + "/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(function (res) {
        if (!res.ok) {
          return res.text().then(function (text) {
            var msg = res.status + " " + res.statusText;
            try {
              var j = JSON.parse(text);
              if (j.detail) msg += ": " + (typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail));
            } catch (_) {}
            throw new Error(msg);
          });
        }
        return res.json();
      })
      .then(function (data) {
        if (data.is_complete) {
          state.interviewLog.push({
            question: getCurrentQuestion(),
            turns: state.turnsForCurrentQuestion.slice(),
          });
          state.questionIndex += 1;
          state.turnsForCurrentQuestion = [];
          updateProgress();
          if (state.questionIndex >= QUESTIONS.length) {
            var transcriptText = buildTranscriptText(state.interviewLog, null, null);
            saveTranscript(transcriptText);
            setPrompt("That was the last question. Thanks for sharing.");
            setStatus("Interview complete. Transcript saved.", "listening");
            speak("That was the last question. Thanks for sharing.");
            el.btnStart.textContent = "Start interview";
            el.btnStart.disabled = false;
            el.btnPause.disabled = true;
            el.btnStop.disabled = true;
            return;
          }
          runCycleForCurrentQuestion();
        } else {
          const followUp = (data.follow_up_question || "").trim() || "Could you say a bit more about that?";
          state.turnsForCurrentQuestion.push({ role: "assistant", content: followUp });
          setPrompt(followUp);
          speak(followUp).then(function () {
            startListening();
          });
        }
      })
      .catch(function (err) {
        setStatus("Something went wrong: " + err.message + " Say your answer again when ready.", "error");
        startListening();
      });
  }

  function runCycleForCurrentQuestion() {
    const q = getCurrentQuestion();
    if (!q) return;

    setPrompt(q);
    setTranscript("");
    setStatus("");
    speak(q).then(function () {
      startListening();
    });
  }

  function startInterview() {
    if (typeof QUESTIONS === "undefined" || !QUESTIONS || QUESTIONS.length === 0) {
      setStatus("Error: config.js did not load. Check that config.js exists and defines QUESTIONS.", "error");
      return;
    }
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
      setStatus("Speech recognition is not supported. Try Chrome.", "error");
      return;
    }
    if (state.paused) {
      state.paused = false;
      el.btnStart.textContent = "Start interview";
      el.btnStart.disabled = true;
      el.btnPause.disabled = false;
      el.btnStop.disabled = false;
      setStatus("Resuming…", "listening");
      runCycleForCurrentQuestion();
      return;
    }
    unlockAudio();
    state.questionIndex = 0;
    state.turnsForCurrentQuestion = [];
    state.interviewLog = [];
    setPrompt(QUESTIONS[0]);
    setStatus("Starting…", "listening");
    updateProgress();
    el.btnStart.disabled = true;
    el.btnPause.disabled = false;
    el.btnStop.disabled = false;
    runCycleForCurrentQuestion();
  }

  function pauseInterview() {
    stopListening();
    if (synth) synth.cancel();
    state.paused = true;
    setStatus("Paused. Click Start to resume.", "listening");
    setPrompt("Paused — question " + (state.questionIndex + 1) + " of 6");
    el.btnStart.textContent = "Resume";
    el.btnStart.disabled = false;
    el.btnPause.disabled = true;
    el.btnStop.disabled = false;
  }

  function stopInterview() {
    stopListening();
    if (synth) synth.cancel();
    state.paused = false;
    el.btnStart.textContent = "Start interview";
    var currentQ = getCurrentQuestion();
    if (state.interviewLog.length > 0 || (currentQ && state.turnsForCurrentQuestion.length > 0)) {
      if (currentQ && state.turnsForCurrentQuestion.length > 0) {
        state.interviewLog.push({
          question: currentQ,
          turns: state.turnsForCurrentQuestion.slice(),
        });
      }
      var transcriptText = buildTranscriptText(state.interviewLog, null, null);
      saveTranscript(transcriptText);
      setStatus("Stopped. Transcript saved.");
    } else {
      setStatus("Stopped.");
    }
    el.btnStart.disabled = false;
    el.btnPause.disabled = true;
    el.btnStop.disabled = true;
    setPrompt("Press Start to begin again.");
  }

  el.btnStart.addEventListener("click", startInterview);
  el.btnPause.addEventListener("click", pauseInterview);
  el.btnStop.addEventListener("click", stopInterview);
})();
