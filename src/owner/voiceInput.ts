export interface SpeechResultEvent {
  results?: ArrayLike<ArrayLike<{ transcript?: string }>>;
}

interface SpeechRecognizer {
  lang: string;
  start: () => void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: (() => void) | null;
}

type SpeechCtor = new () => SpeechRecognizer;

function speechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const host = window as Window & { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

/**
 * True only when this device can actually capture speech.
 * The owner QA browser has no microphone, so it stays unavailable there
 * instead of inventing a transcript.
 */
export function voiceInputAvailable(): boolean {
  if (process.env.EXPO_PUBLIC_OWNER_V2_QA === '1') return false;
  return speechCtor() != null;
}

export const VOICE_UNAVAILABLE = 'Voice input isn’t available on this device. The microphone was not used. Type the request. Nothing was changed.';

export function startVoiceInput(onText: (text: string) => void, onError: (message: string) => void): void {
  const Ctor = speechCtor();
  if (!Ctor) {
    onError(VOICE_UNAVAILABLE);
    return;
  }
  const recognition = new Ctor();
  recognition.lang = 'en-US';
  recognition.onresult = (event) => {
    const text = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
    if (text) onText(text);
  };
  recognition.onerror = () => onError('Voice input failed. Type the request. Nothing was changed.');
  try {
    recognition.start();
  } catch {
    onError('Voice input failed. Type the request. Nothing was changed.');
  }
}
