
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

export const VOICE_UNAVAILABLE = 'Voice input isn’t available on this device. The microphone was not used. Type the request. Nothing was changed.';
export const VOICE_LISTENING = 'Listening… Speak the request, then pause.';
export const VOICE_NATIVE_FALLBACK = 'Voice input could not transcribe on this phone. Type the request. Nothing was changed.';

let nativeRecording: { stopAndUnloadAsync: () => Promise<unknown>; getURI: () => string | null } | null = null;

function speechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const host = window as Window & { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

function qaPreview(): boolean {
  return process.env.EXPO_PUBLIC_OWNER_V2_QA === '1';
}

/**
 * True when this device can capture speech.
 * QA browser preview still reports unavailable so screenshots do not invent a transcript,
 * except when the Ask bar asks for the listening state.
 */
export function voiceInputAvailable(): boolean {
  if (qaPreview()) return false;
  if (speechCtor()) return true;
  return isNativePhone();
}

function isNativePhone(): boolean {
  return typeof navigator !== 'undefined' && (navigator as { product?: string }).product === 'ReactNative';
}

export function startVoiceInput(onText: (text: string) => void, onError: (message: string) => void, onListening?: () => void): void {
  if (qaPreview()) {
    onListening?.();
    onError(VOICE_UNAVAILABLE);
    return;
  }
  const Ctor = speechCtor();
  if (Ctor) {
    onListening?.();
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
    return;
  }
  if (isNativePhone()) {
    void startNativeVoice(onText, onError, onListening);
    return;
  }
  onError(VOICE_UNAVAILABLE);
}

async function startNativeVoice(
  onText: (text: string) => void,
  onError: (message: string) => void,
  onListening?: () => void,
): Promise<void> {
  try {
    const { Audio } = await import('expo-av');
    const permission = await Audio.requestPermissionsAsync();
    if (!permission.granted) {
      onError('Microphone permission is off. Type the request. Nothing was changed.');
      return;
    }
    await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
    const recording = new Audio.Recording();
    await recording.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
    nativeRecording = recording;
    onListening?.();
    await recording.startAsync();
    setTimeout(() => {
      void finishNativeVoice(onText, onError);
    }, 4000);
  } catch {
    onError(VOICE_NATIVE_FALLBACK);
  }
}

async function finishNativeVoice(onText: (text: string) => void, onError: (message: string) => void): Promise<void> {
  const recording = nativeRecording;
  nativeRecording = null;
  if (!recording) return;
  try {
    await recording.stopAndUnloadAsync();
    const uri = recording.getURI();
    if (!uri) {
      onError(VOICE_NATIVE_FALLBACK);
      return;
    }
    const response = await fetch(uri);
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    const audio = typeof btoa === 'function' ? btoa(binary) : '';
    if (!audio) {
      onError(VOICE_NATIVE_FALLBACK);
      return;
    }
    const { portalSend } = await import('./moneyLive');
    const result = await portalSend('POST', '/api/owner/voice-transcribe', { audio, mime: 'audio/m4a' });
    const text = typeof result.json?.text === 'string' ? result.json.text.trim() : '';
    if (!result.ok || !text) {
      onError(typeof result.json?.error === 'string' ? result.json.error : VOICE_NATIVE_FALLBACK);
      return;
    }
    onText(text);
  } catch {
    onError(VOICE_NATIVE_FALLBACK);
  }
}
