const REPEAT_COOLDOWN_MS = 15_000;

const DEFAULT_LANGS = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'hi-IN', label: 'Hindi (India)' },
  { code: 'gu-IN', label: 'Gujarati (India)' }
];

const PHRASES = {
  hi: {
    test: 'मेडीरूट वॉइस नेविगेशन चालू है।',
    reroute: 'नया रास्ता तैयार है।',
    arrived: (name) => `आप पहुंच गए हैं: ${name}`,
    onto: 'की ओर',
    turns: {
      'Turn Left': 'बाएँ मुड़ें',
      'Turn Right': 'दाएँ मुड़ें',
      'Keep Straight': 'सीधे चलें',
      'Make a U-turn': 'यू-टर्न लें',
      'Continue': 'आगे बढ़ें'
    }
  },
  gu: {
    test: 'મેડીરૂટ વોઇસ નેવિગેશન ચાલુ છે.',
    reroute: 'નવો રસ્તો તૈયાર છે.',
    arrived: (name) => `તમે પહોંચી ગયા છો: ${name}`,
    onto: 'તરફ',
    turns: {
      'Turn Left': 'ડાબે વળો',
      'Turn Right': 'જમણે વળો',
      'Keep Straight': 'સીધા જાઓ',
      'Make a U-turn': 'યુ-ટર્ન લો',
      'Continue': 'આગળ વધો'
    }
  }
};

export function localizeInstruction(lang, kind, data = {}) {
  const base = (lang || 'en-IN').split('-')[0].toLowerCase();
  const dict = PHRASES[base];
  if (!dict) {
    if (kind === 'test') return 'MediRoute voice navigation is active.';
    if (kind === 'reroute') return 'Route recalculated.';
    if (kind === 'arrived') return `Arrived at ${data.name ?? 'hospital'}`;
    if (kind === 'turn') return `${data.title ?? 'Continue'}${data.street ? ` onto ${data.street}` : ''}`;
    return '';
  }
  if (kind === 'test') return dict.test;
  if (kind === 'reroute') return dict.reroute;
  if (kind === 'arrived') return dict.arrived(data.name ?? '');
  if (kind === 'turn') {
    const turnText = dict.turns[data.title] ?? data.title ?? '';
    return data.street ? `${turnText}, ${data.street} ${dict.onto}` : turnText;
  }
  return '';
}

export function isSpeechSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function createVoiceController({
  enabled = false,
  muted = false,
  lang = 'en-IN',
  onChange = () => {}
} = {}) {
  const supported = isSpeechSupported();
  let lastKey = '';
  let lastAt = 0;
  let speakTimer = null;

  const state = {
    supported,
    enabled: supported ? Boolean(enabled) : false,
    muted: Boolean(muted),
    lang: lang || 'en-IN',
    status: !supported ? 'unsupported' : !enabled ? 'off' : muted ? 'muted' : 'ready',
    lastError: '',
    voices: [],
    exactVoice: true
  };

  function refreshVoices() {
    if (!state.supported) return [];
    try {
      state.voices = window.speechSynthesis.getVoices() || [];
    } catch {
      state.voices = [];
    }
    return state.voices;
  }

  function findVoiceFor(targetLang) {
    const voices = state.voices.length ? state.voices : refreshVoices();
    if (!voices.length) return { voice: null, exact: true };
    const exact =
      voices.find((v) => v.lang?.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang?.toLowerCase().startsWith(targetLang.split('-')[0].toLowerCase()));
    if (exact) return { voice: exact, exact: true };
    const fallback = voices.find((v) => v.default) || voices[0] || null;
    return { voice: fallback, exact: false };
  }

  function syncStatus(next) {
    state.exactVoice = findVoiceFor(state.lang).exact;
    if (!state.supported) state.status = 'unsupported';
    else if (!state.enabled) state.status = 'off';
    else if (state.muted) state.status = 'muted';
    else if (next) state.status = next;
    else if (state.status === 'off' || state.status === 'muted') state.status = 'ready';
    onChange(snapshot());
  }

  if (state.supported) {
    refreshVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      refreshVoices();
      state.exactVoice = findVoiceFor(state.lang).exact;
      onChange(snapshot());
    });
  }

  function snapshot() {
    return {
      supported: state.supported,
      enabled: state.enabled,
      muted: state.muted,
      lang: state.lang,
      status: state.status,
      lastError: state.lastError,
      voiceCount: state.voices.length,
      exactVoice: state.exactVoice
    };
  }

  function getLanguages() {
    const voices = state.voices.length ? state.voices : refreshVoices();
    const byCode = new Map(DEFAULT_LANGS.map((l) => [l.code, { ...l, available: false }]));
    for (const v of voices) {
      if (!v.lang) continue;
      const existing = byCode.get(v.lang);
      if (existing) {
        existing.available = true;
      } else {
        byCode.set(v.lang, {
          code: v.lang,
          label: `${v.name} (${v.lang})`,
          available: true
        });
      }
    }
    return Array.from(byCode.values());
  }

  function stop() {
    clearTimeout(speakTimer);
    if (!state.supported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancel errors on restricted WebViews.
    }
    if (state.status === 'speaking') syncStatus('ready');
  }

  function speak(message, { key, force = false } = {}) {
    if (!state.supported || !state.enabled || state.muted || !message) return false;
    const dedupeKey = key ?? message;
    const now = Date.now();
    if (!force && dedupeKey === lastKey && now - lastAt < REPEAT_COOLDOWN_MS) {
      return false;
    }
    lastKey = dedupeKey;
    lastAt = now;
    state.lastError = '';

    const runSpeak = () => {
      try {
        const synth = window.speechSynthesis;
        if (synth.paused) synth.resume();
        const utterance = new SpeechSynthesisUtterance(message);
        const { voice, exact } = findVoiceFor(state.lang);
        state.exactVoice = exact;
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang || state.lang;
        } else {
          utterance.lang = state.lang;
        }
        utterance.volume = 1;
        utterance.rate = 1.0;
        utterance.pitch = 1.0;

        // Keep reference so Chromium GC doesn't collect utterance mid-speech.
        globalThis.__mrUtterance = utterance;
        utterance.onstart = () => syncStatus('speaking');
        utterance.onend = () => {
          globalThis.__mrUtterance = null;
          syncStatus('ready');
        };
        utterance.onerror = (event) => {
          globalThis.__mrUtterance = null;
          if (event?.error === 'interrupted' || event?.error === 'canceled') {
            syncStatus('ready');
            return;
          }
          state.lastError = event?.error ? `Speech error: ${event.error}` : 'Speech synthesis failed.';
          syncStatus('error');
        };

        synth.speak(utterance);
      } catch (error) {
        state.lastError = error?.message || 'Speech synthesis unavailable.';
        syncStatus('error');
      }
    };

    try {
      clearTimeout(speakTimer);
      const synth = window.speechSynthesis;
      // Chromium drops utterances when cancel() and speak() run in the exact same tick.
      if (synth.speaking || synth.pending) {
        synth.cancel();
        speakTimer = setTimeout(runSpeak, 50);
      } else {
        runSpeak();
      }
      return true;
    } catch (error) {
      state.lastError = error?.message || 'Speech synthesis unavailable.';
      syncStatus('error');
      return false;
    }
  }

  function setEnabled(next) {
    if (!state.supported) {
      state.enabled = false;
      syncStatus('unsupported');
      return snapshot();
    }
    state.enabled = Boolean(next);
    if (!state.enabled) stop();
    else {
      lastKey = '';
      state.lastError = '';
      syncStatus('ready');
    }
    return snapshot();
  }

  function setMuted(next) {
    state.muted = Boolean(next);
    if (state.muted) stop();
    syncStatus('ready');
    return snapshot();
  }

  function setLang(nextLang) {
    if (nextLang) state.lang = nextLang;
    lastKey = '';
    state.exactVoice = findVoiceFor(state.lang).exact;
    onChange(snapshot());
    return snapshot();
  }

  function resetDedup() {
    lastKey = '';
    lastAt = 0;
  }

  function testSpeak() {
    if (!state.supported) return { ok: false, reason: 'Web Speech Synthesis is not supported on this device.' };
    if (!state.enabled) return { ok: false, reason: 'Turn on Voice Navigation first.' };
    if (state.muted) return { ok: false, reason: 'Unmute voice output to test.' };
    const textToSpeak = state.exactVoice
      ? localizeInstruction(state.lang, 'test')
      : localizeInstruction('en-IN', 'test');
    const started = speak(textToSpeak, { key: `test:${Date.now()}`, force: true });
    const note = state.exactVoice
      ? `Speaking test instruction (${state.lang}).`
      : `Speaking with fallback voice (${state.lang} voice not installed on this device).`;
    return started
      ? { ok: true, reason: note }
      : { ok: false, reason: state.lastError || 'Could not start speech synthesis.' };
  }

  function speakInstruction(kind, data, options) {
    const useLang = state.exactVoice ? state.lang : 'en-IN';
    return speak(localizeInstruction(useLang, kind, data), options);
  }

  return {
    snapshot,
    getLanguages,
    speak,
    speakInstruction,
    stop,
    setEnabled,
    setMuted,
    setLang,
    resetDedup,
    testSpeak
  };
}
