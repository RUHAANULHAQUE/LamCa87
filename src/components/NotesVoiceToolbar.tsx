import React from 'react';
import { Mic, MicOff, Pause, Square, Volume2, X } from 'lucide-react';
import { useSpeechNotes } from '../hooks/useSpeechNotes';

interface NotesVoiceToolbarProps {
  notesText: string;
  contextKey: string;
  onAppendTranscript: (transcript: string) => void;
  compact?: boolean;
}

export const NotesVoiceToolbar: React.FC<NotesVoiceToolbarProps> = ({
  notesText,
  contextKey,
  onAppendTranscript,
  compact = false,
}) => {
  const voice = useSpeechNotes({
    onTranscript: onAppendTranscript,
    contextKey,
  });

  return (
    <div className="space-y-1.5" data-testid="notes-voice-toolbar">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Speech-to-Text Dictation */}
        <button
          type="button"
          data-testid="notes-stt-btn"
          onClick={voice.toggleListening}
          aria-pressed={voice.listening}
          title={
            !voice.sttSupported
              ? 'Speech-to-text is not supported in this browser'
              : voice.listening
                ? 'Stop voice dictation'
                : 'Dictate notes with your microphone'
          }
          className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-bold rounded-md border transition-colors ${
            voice.listening
              ? 'bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] border-[var(--border-ink)]'
              : 'bg-[var(--bg-surface-soft)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
          }`}
        >
          {voice.listening ? (
            <>
              <MicOff className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
              <span>{compact ? 'Stop' : 'Listening…'}</span>
            </>
          ) : (
            <>
              <Mic className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
              <span>Dictate</span>
            </>
          )}
        </button>

        {/* Text-to-Speech Read Aloud */}
        <button
          type="button"
          data-testid="notes-tts-btn"
          onClick={() => voice.speakText(notesText)}
          disabled={!notesText.trim() && !voice.speaking}
          title={
            !voice.ttsSupported
              ? 'Text-to-speech is not supported in this browser'
              : voice.speaking
                ? voice.speechPaused
                  ? 'Resume reading aloud'
                  : 'Pause reading aloud'
                : 'Read notebook notes aloud'
          }
          className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-bold rounded-md border transition-colors disabled:opacity-40 ${
            voice.speaking
              ? 'bg-[var(--accent-blue-soft)] text-[var(--accent-blue)] border-[var(--border-ink)]'
              : 'bg-[var(--bg-surface-soft)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
          }`}
        >
          {voice.speaking && !voice.speechPaused ? (
            <>
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Volume2 className="w-3.5 h-3.5 text-[var(--accent-sage)]" aria-hidden="true" />
              <span>{voice.speechPaused ? 'Resume' : 'Listen'}</span>
            </>
          )}
        </button>

        {voice.speaking && (
          <button
            type="button"
            data-testid="notes-tts-stop-btn"
            onClick={voice.stopSpeaking}
            aria-label="Stop reading aloud"
            title="Stop reading aloud"
            className="inline-flex items-center justify-center h-7 w-7 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] hover:border-[var(--border-ink)] text-[var(--accent-coral)]"
          >
            <Square className="w-3 h-3 fill-current" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          data-testid="notes-tts-rate-btn"
          onClick={voice.cycleRate}
          title="Change read-aloud speed"
          className="h-7 px-1.5 text-xs font-bold tabular-nums rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] hover:border-[var(--border-ink)] text-[var(--ink-secondary)]"
        >
          {voice.speechRate}×
        </button>
      </div>

      {voice.listening && voice.interimText && (
        <div className="px-2.5 py-1 rounded-md bg-[var(--accent-amber-soft)] border border-[var(--border-subtle)] text-xs text-[var(--ink-primary)] italic">
          Hearing: “{voice.interimText}”
        </div>
      )}

      {voice.voiceError && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-md bg-[var(--accent-coral-soft)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--accent-coral)]"
        >
          <span>{voice.voiceError}</span>
          <button
            type="button"
            onClick={voice.clearVoiceError}
            aria-label="Dismiss voice notice"
            className="p-0.5 hover:opacity-75"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
};
