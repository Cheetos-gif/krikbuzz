// Voice for "Ask the match", using the browser's own speech features. No server, no extra service.
//   - SpeechRecognition turns what the fan says into text (Chrome, Edge and Safari; not Firefox).
//   - speechSynthesis reads an answer aloud (all current browsers).
// Both are feature-detected, so a browser without them simply does not show the buttons.

export function speechSupport(win = globalThis) {
  return {
    Recognition: win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null,
    canSpeak: Boolean(win.speechSynthesis && win.SpeechSynthesisUtterance),
  };
}

// What a person should be told for each way recognition can fail.
const ERROR_TEXT = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser settings, or type your question.',
  'service-not-allowed': 'Microphone access is blocked. Allow it in your browser settings, or type your question.',
  'no-speech': 'I did not hear anything. Tap the microphone and try again.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection.',
};
export const speechErrorText = (code) => ERROR_TEXT[code] ?? 'Speech recognition stopped. You can type your question instead.';

// One listening session at a time. `onText(text, isFinal)` is called as the words come in; the final call
// carries the finished sentence. `onEnd()` is called when listening stops for any reason.
export function createVoiceInput({ Recognition, lang = 'en-IN', onText, onEnd, onError }) {
  let rec = null;
  let listening = false;

  return {
    get listening() {
      return listening;
    },
    start() {
      if (listening || !Recognition) return;
      rec = new Recognition();
      rec.lang = lang;
      rec.interimResults = true; // show words while they are being said
      rec.continuous = false; // one question, then stop
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        let text = '';
        let isFinal = false;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          text += event.results[i][0].transcript;
          isFinal ||= event.results[i].isFinal;
        }
        onText(text.trim(), isFinal);
      };
      rec.onerror = (event) => onError?.(event.error);
      rec.onend = () => {
        listening = false;
        rec = null;
        onEnd?.();
      };
      listening = true;
      try {
        rec.start();
      } catch {
        // start() throws if a session is somehow still running; treat it as stopped.
        listening = false;
        rec = null;
        onEnd?.();
      }
    },
    stop() {
      rec?.stop();
    },
    abort() {
      rec?.abort();
    },
  };
}

// Reads text aloud and returns a function that cancels it. Any earlier reading is cut off first, so
// answers never pile up on top of each other. Reading aloud is a courtesy: if the browser refuses, the
// answer is still on screen, so this never throws.
export function speak(text, win = globalThis) {
  if (!win.speechSynthesis || !win.SpeechSynthesisUtterance) return () => {};
  try {
    win.speechSynthesis.cancel();
    const utterance = new win.SpeechSynthesisUtterance(text);
    utterance.lang = 'en-IN';
    win.speechSynthesis.speak(utterance);
  } catch {
    return () => {};
  }
  return () => {
    try {
      win.speechSynthesis.cancel();
    } catch {
      /* nothing to cancel */
    }
  };
}
