import { tr, useLang } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { Item, Settings } from '../core/types';
import { bumpVoiceUsage, parseTranscript, transcribeAudio } from '../voice/voiceClient';
import type { VoiceParseResult } from '../voice/types';

interface Props {
  items: Item[];
  settings: Settings;
  onParsed: (r: VoiceParseResult) => void;
  notify: (msg: string) => void;
}

type State = 'idle' | 'recording' | 'working';

const MAX_MS = 25_000; // Sarvam REST STT caps at 30s

export default function VoiceBar({ items, settings, onParsed, notify }: Props) {
  const { lang } = useLang();
  const [state, setState] = useState<State>('idle');
  const [typed, setTyped] = useState('');
  const [heard, setHeard] = useState('');
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => () => {
    window.clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const cleanup = () => {
    window.clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
  };

  const runParse = async (transcript: string) => {
    setState('working');
    setHeard(transcript);
    try {
      const result = await parseTranscript(transcript, items, settings.reasoningModel);
      bumpVoiceUsage();
      if (result.lines.length === 0) notify(tr(lang, "उससे कोई सामान नहीं मिला। फिर से बोलें या सामान का नाम लिखें।"));
      else onParsed(result);
    } catch (e) {
      notify(e instanceof Error ? e.message : tr(lang, "आवाज़ समझने में समस्या हुई।"));
    } finally {
      setState('idle');
    }
  };

  const stopAndSend = () => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    rec.onstop = () => {
      const mime = rec.mimeType || 'audio/webm';
      const blob = new Blob(chunksRef.current, { type: mime });
      chunksRef.current = [];
      cleanup();
      if (blob.size < 1000) { setState('idle'); notify(tr(lang, "रिकॉर्डिंग बहुत छोटी थी।")); return; }
      setState('working');
      const keyterms = Array.from(new Set(items.flatMap((i) => [i.brand, i.category]))).filter(Boolean);
      transcribeAudio(blob, settings.sttMode, keyterms)
        .then((text) => runParse(text))
        .catch((e: unknown) => { setState('idle'); notify(e instanceof Error ? e.message : tr(lang, "आवाज़ लिखने में समस्या हुई।")); });
    };
    rec.stop();
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      // Plain container types only — never request `;codecs=opus`: Sarvam rejects
      // MIME types with parameters (see normalizeAudioMimeType in voiceClient).
      const mime = ['audio/webm', 'audio/mp4', 'audio/ogg']
        .find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = rec;
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      rec.start(250);
      setState('recording');
      setSeconds(0);
      const started = Date.now();
      timerRef.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        setSeconds(s);
        if (Date.now() - started >= MAX_MS) stopAndSend();
      }, 250);
    } catch {
      notify(tr(lang, "माइक्रोफ़ोन की अनुमति नहीं मिली। माइक की अनुमति दें, या नीचे लिखकर भेजें।"));
    }
  };

  const onMicClick = () => { if (state === 'recording') stopAndSend(); else if (state === 'idle') void startRecording(); };

  return (
    <div className="voice-bar" aria-label={tr(lang, "आवाज़ से बिलिंग")}>
      <button
        type="button"
        className={state === 'recording' ? 'voice-mic recording' : 'voice-mic primary'}
        onClick={onMicClick}
        disabled={state === 'working'}
        aria-label={state === 'recording' ? tr(lang, "रोककर सामान खोजें") : tr(lang, "बोलकर सामान जोड़ें")}
      >
        {state === 'working' ? tr(lang, "⏳ सुन रहे हैं…") : state === 'recording' ? tr(lang, `⏹ रोकें (${seconds}s)`) : tr(lang, "🎙 बोलकर सामान जोड़ें")}
      </button>
      <form
        className="voice-typed"
        onSubmit={(e) => { e.preventDefault(); if (typed.trim()) void runParse(typed.trim()); }}
      >
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={tr(lang, "…या लिखें / बोलें: \"Anchor ka switch do, tube light chaar\"")}
          aria-label={tr(lang, "बोला गया वाक्य लिखें")}
        />
        <button type="submit" disabled={state !== 'idle' || !typed.trim()}>{tr(lang, "सामान खोजें")}</button>
      </form>
      {state === 'recording' && <p className="voice-hint">{tr(lang, "● रिकॉर्ड हो रहा है… सामान के नाम और मात्रा बोलें, फिर रोकें दबाएँ। ज़्यादा से ज़्यादा 25 सेकंड।")}</p>}
      {heard && state !== 'recording' && <p className="voice-heard"><strong>{tr(lang, "सुना:")}</strong> “{heard}”</p>}
    </div>
  );
}
