import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface UseSpeechNotesOptions {
  /** Called with finalized dictated text to append into notes. */
  onTranscript: (finalText: string) => void;
  /** Unique key (e.g. resourceId) so active dictation/speech stops automatically when switching notes. */
  contextKey: string;
}

export function useSpeechNotes({ onTranscript, contextKey }: UseSpeechNotesOptions) {
  const sttSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [speechPaused, setSpeechPaused] = useState(false);
  const [speechRate, setSpeechRate] = useState(1);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const speechGenRef = useRef(0);
  const lastSpokenTextRef = useRef('');
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const speechRateRef = useRef(speechRate);
  speechRateRef.current = speechRate;

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore already stopped
      }
    }
    setListening(false);
    setInterimText('');
  }, []);

  const stopSpeaking = useCallback(() => {
    speechGenRef.current += 1;
    lastSpokenTextRef.current = '';
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setSpeaking(false);
    setSpeechPaused(false);
  }, []);

  const startUtterance = useCallback((cleaned: string, rate: number) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const gen = ++speechGenRef.current;
    lastSpokenTextRef.current = cleaned;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.rate = rate;
    utterance.onend = () => {
      if (speechGenRef.current !== gen) return;
      setSpeaking(false);
      setSpeechPaused(false);
    };
    utterance.onerror = () => {
      if (speechGenRef.current !== gen) return;
      setSpeaking(false);
      setSpeechPaused(false);
    };
    setSpeaking(true);
    setSpeechPaused(false);
    synth.speak(utterance);
  }, []);

  // Stop voice session whenever user switches resources or unmounts
  useEffect(() => {
    stopListening();
    stopSpeaking();
    setVoiceError(null);
    return () => {
      stopListening();
      stopSpeaking();
    };
  }, [contextKey, stopListening, stopSpeaking]);

  const toggleListening = useCallback(() => {
    setVoiceError(null);
    if (listening || recognitionRef.current) {
      stopListening();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError('Speech-to-text is not supported in this browser.');
      return;
    }

    // Pause TTS if reading aloud before starting microphone
    stopSpeaking();

    try {
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-US';

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalChunk += text;
          } else {
            interimChunk += text;
          }
        }
        setInterimText(interimChunk.trim());
        const cleaned = finalChunk.trim();
        if (cleaned) {
          onTranscriptRef.current(cleaned);
        }
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceError('Microphone permission was blocked. Allow microphone access to dictate.');
        } else if (event.error === 'no-speech') {
          setVoiceError('No speech detected. Try speaking closer to your microphone.');
        } else if (event.error !== 'aborted') {
          setVoiceError(`Voice dictation stopped (${event.error}).`);
        }
        stopListening();
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setListening(false);
        setInterimText('');
      };

      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      setVoiceError('Could not start microphone dictation.');
      stopListening();
    }
  }, [listening, stopListening, stopSpeaking]);

  const speakText = useCallback(
    (text: string) => {
      setVoiceError(null);
      if (!ttsSupported) {
        setVoiceError('Text-to-speech is not supported in this browser.');
        return;
      }
      const cleaned = text.trim();
      if (!cleaned) {
        setVoiceError('Write or dictate some notes first to listen.');
        return;
      }

      stopListening();

      try {
        const synth = window.speechSynthesis;
        if (speaking && speechPaused) {
          if (cleaned === lastSpokenTextRef.current) {
            synth.resume();
            setSpeechPaused(false);
            return;
          }
          startUtterance(cleaned, speechRate);
          return;
        }
        if (speaking && !speechPaused) {
          synth.pause();
          setSpeechPaused(true);
          return;
        }

        startUtterance(cleaned, speechRate);
      } catch {
        setVoiceError('Could not play audio read-aloud.');
        setSpeaking(false);
        setSpeechPaused(false);
      }
    },
    [ttsSupported, speaking, speechPaused, speechRate, stopListening, startUtterance]
  );

  const cycleRate = useCallback(() => {
    const rates = [0.85, 1, 1.25, 1.5];
    const idx = rates.indexOf(speechRateRef.current);
    const nextRate = rates[(idx + 1) % rates.length];
    speechRateRef.current = nextRate;
    setSpeechRate(nextRate);
    if (ttsSupported && speakingRef.current && lastSpokenTextRef.current) {
      try {
        startUtterance(lastSpokenTextRef.current, nextRate);
      } catch {
        setVoiceError('Could not update read-aloud speed.');
        setSpeaking(false);
        setSpeechPaused(false);
      }
    }
  }, [ttsSupported, startUtterance]);

  return {
    sttSupported,
    ttsSupported,
    listening,
    interimText,
    speaking,
    speechPaused,
    speechRate,
    voiceError,
    toggleListening,
    stopListening,
    speakText,
    stopSpeaking,
    cycleRate,
    clearVoiceError: () => setVoiceError(null),
  };
}
