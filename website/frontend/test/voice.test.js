import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceController, isSpeechSupported, localizeInstruction } from '../src/voice.js';

test('localizes turn, reroute, arrival, and test phrases for hi and gu', () => {
  assert.equal(localizeInstruction('hi-IN', 'test'), 'मेडीरूट वॉइस नेविगेशन चालू है।');
  assert.equal(localizeInstruction('hi-IN', 'turn', { title: 'Turn Left', street: 'Ring Road' }), 'बाएँ मुड़ें, Ring Road की ओर');
  assert.equal(localizeInstruction('gu-IN', 'reroute'), 'નવો રસ્તો તૈયાર છે.');
  assert.equal(localizeInstruction('en-IN', 'turn', { title: 'Turn Left', street: 'Ring Road' }), 'Turn Left onto Ring Road');
});

test('reports unsupported honestly when SpeechSynthesis is absent', () => {
  assert.equal(isSpeechSupported(), false);
  const voice = createVoiceController({ enabled: true, muted: false });
  assert.equal(voice.snapshot().supported, false);
  assert.equal(voice.snapshot().enabled, false);
  assert.equal(voice.snapshot().status, 'unsupported');
  assert.equal(voice.testSpeak().ok, false);
});

test('deduplicates repeated instructions and respects mute and enable flags', () => {
  const spoken = [];
  globalThis.window = {
    speechSynthesis: {
      getVoices: () => [{ name: 'Indian English', lang: 'en-IN' }],
      cancel: () => {},
      speak: (u) => {
        spoken.push(u);
        u.onstart?.();
        u.onend?.();
      },
      addEventListener: () => {}
    }
  };
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };

  try {
    const voice = createVoiceController({ enabled: true, muted: false, lang: 'en-IN' });
    assert.equal(voice.snapshot().supported, true);
    assert.equal(voice.speak('Turn left onto Ring Road', { key: 'step-1' }), true);
    assert.equal(voice.speak('Turn left onto Ring Road', { key: 'step-1' }), false);
    assert.equal(spoken.length, 1);

    voice.setMuted(true);
    assert.equal(voice.snapshot().status, 'muted');
    assert.equal(voice.speak('Turn right', { key: 'step-2' }), false);
    assert.equal(spoken.length, 1);

    voice.setMuted(false);
    voice.setLang('hi-IN');
    assert.equal(voice.snapshot().exactVoice, false);
    assert.equal(voice.speak('Turn right', { key: 'step-2' }), true);
    assert.equal(spoken[1].lang, 'en-IN');
  } finally {
    delete globalThis.window;
    delete globalThis.SpeechSynthesisUtterance;
  }
});
