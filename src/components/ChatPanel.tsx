import { tr, useLang } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { answerQuery, type ChatAnswer, type ChatQuery } from '../core/chat';
import { parseChatTextOffline, type ChatContext } from '../core/chatParse';
import type { ProposedPayment } from '../core/chatParse';
import { buildShopFacts, factForAnswer, fallbackAnswerText } from '../core/agentFacts';
import type { Bill, Customer, Item, Payment, Settings } from '../core/types';
import { askAgentLLM, parseChatViaProxy } from '../voice/chatClient';
import { transcribeAudio } from '../voice/voiceClient';
import PaymentConfirmPanel from './PaymentConfirmPanel';

interface Props {
  bills: Bill[];
  payments: Payment[];
  customers: Customer[];
  suppliers?: import('../core/types').Supplier[];
  purchases?: import('../core/types').Purchase[];
  supplierPayments?: import('../core/types').SupplierPayment[];
  returns?: import('../core/types').SalesReturn[];
  stockAdjustments?: import('../core/types').StockAdjustment[];
  expenses?: import('../core/types').Expense[];
  items: Item[];
  settings: Settings;
  onClose: () => void;
  onViewBills: (billNumbers: number[]) => void;
  onPaymentConfirmed: (p: { customerId: string; amountPaise: number; method: ProposedPayment['method']; date?: string }) => void;
  onTakePayment: (customerId?: string) => void;
  notify: (msg: string) => void;
}

const MAX_MS = 25_000;

interface Turn { q: string; answer?: ChatAnswer; text?: string; note?: string }

export default function ChatPanel({ bills, payments, customers, suppliers = [], purchases = [], supplierPayments = [], stockAdjustments = [], expenses = [], returns = [], items, settings, onClose, onViewBills, onPaymentConfirmed, onTakePayment, notify }: Props) {
  const { lang } = useLang();
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'recording' | 'working'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [paymentProposal, setPaymentProposal] = useState<ProposedPayment | null>(null);
  const [transcript, setTranscript] = useState('');
  const [candidates, setCandidates] = useState<Customer[]>([]);
  const [lastQuery, setLastQuery] = useState<ChatQuery | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const contextRef = useRef<ChatContext>({});

  const data = useMemo(() => ({ bills, customers, payments, items, suppliers, purchases, supplierPayments, returns, stockAdjustments, expenses }), [bills, customers, payments, items, suppliers, purchases, supplierPayments, returns, stockAdjustments, expenses]);
  const threadRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { const el = threadRef.current; if (el) el.scrollTop = el.scrollHeight; }, [turns, candidates.length, paymentProposal]);

  useEffect(() => () => {
    window.clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const cleanup = () => {
    window.clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null; recorderRef.current = null;
  };

  const remember = (q: ChatQuery) => {
    contextRef.current = { customerId: q.customerId, brand: q.brand, category: q.category, itemQuery: q.itemQuery, period: q.period };
  };

  const answerFor = (q: ChatQuery) => {
    remember(q);
    return answerQuery(q, data, settings, new Date(), lang);
  };

  /** Deterministic tools compute the facts; the LLM then writes the reply as plain assistant text.
   *  Proxy/LLM unavailable → the same facts spoken as fallback text (never a dashboard card). */
  const llmTextFor = async (question: string, det: ChatAnswer): Promise<string> => {
    try {
      const facts = { shopSummary: buildShopFacts(data, settings), specificAnswer: factForAnswer(det) };
      return await askAgentLLM(question, facts, settings.reasoningModel, lang);
    } catch {
      return fallbackAnswerText(det, lang);
    }
  };

  const runQuestion = async (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    setState('working');
    setTranscript(q);
    setText('');
    try {
      // Local agent first: it understands the shop's questions offline, from the complete data on this device.
      let parsed = parseChatTextOffline(q, customers, items, contextRef.current);
      if (!parsed.payment && !parsed.recognized) {
        try { parsed = await parseChatViaProxy(q, customers, items, settings.reasoningModel); }
        catch { /* proxy unavailable — fall through to the honest "did not understand" note below */ }
      }
      if (parsed.payment) {
        setPaymentProposal(parsed.payment);
        setCandidates(parsed.candidates);
        setTurns((t) => [...t, { q }]);
      } else if (parsed.query && (parsed.recognized || parsed.candidates.length > 0)) {
        const pq = parsed.query;
        setLastQuery(pq);
        setPaymentProposal(null);
        setCandidates(parsed.candidates);
        if (parsed.candidates.length > 0) {
          remember(pq);
          setTurns((t) => [...t, { q }]); // wait for the customer pick below — never guess between people
        } else {
          const det = answerFor(pq);
          const text = await llmTextFor(q, det);
          setTurns((t) => [...t, { q, text, answer: det }]);
        }
      } else {
        setTurns((t) => [...t, { q, note: tr(lang, "समझ नहीं पाया — फिर से बोलें या लिखें: \"आज कितने की बिक्री हुई?\"") }]);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : tr(lang, "सवाल समझने में समस्या हुई।"));
    } finally {
      setState('idle');
    }
  };

  const pickCandidate = async (c: Customer) => {
    if (!lastQuery) return;
    const q = { ...lastQuery, customerId: c.id, customerName: undefined };
    setLastQuery(q);
    setCandidates([]);
    const det = answerFor(q);
    const text = await llmTextFor(c.name, det);
    setTurns((t) => [...t, { q: c.name, text, answer: det }]);
  };

  const stopAndSend = () => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mimeTypeRef.current });
      chunksRef.current = [];
      cleanup();
      if (blob.size < 1000) { setState('idle'); notify(tr(lang, "रिकॉर्डिंग बहुत छोटी थी।")); return; }
      setState('working');
      const keyterms = Array.from(new Set(items.flatMap((i) => [i.brand, i.category]))).filter(Boolean);
      transcribeAudio(blob, settings.sttMode, keyterms)
        .then((t) => { setText(t); return runQuestion(t); })
        .catch(() => { setState('idle'); notify(tr(lang, "आवाज़ लिखने में समस्या हुई — लिखकर पूछें।")); });
    };
    rec.stop();
  };
  const mimeTypeRef = useRef('audio/webm');

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
      mimeTypeRef.current = mime || 'audio/webm';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = rec;
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      rec.start(250);
      setState('recording');
      setSeconds(0);
      const started = Date.now();
      timerRef.current = window.setInterval(() => {
        setSeconds(Math.floor((Date.now() - started) / 1000));
        if (Date.now() - started >= MAX_MS) stopAndSend();
      }, 250);
    } catch {
      notify(tr(lang, "माइक्रोफ़ोन की अनुमति नहीं मिली। लिखकर पूछें, या अनुमति देकर फिर कोशिश करें।"));
    }
  };

  const onMicClick = () => { if (state === 'recording') stopAndSend(); else if (state === 'idle') void startRecording(); };

  // The agent replies as plain assistant TEXT (LLM-written from tool facts; deterministic text offline) —
  // no dashboard card/table. Deterministic answer is kept only for its action buttons.
  const renderAnswer = (turn: Turn) => {
    const answer = turn.answer;
    const text = turn.text ?? (answer ? fallbackAnswerText(answer, lang) : '');
    return (
      <div className="agent-msg agent" aria-label={tr(lang, "जवाब")}>
        {text.split('\n').filter(Boolean).map((line, i) => <p key={i} className="agent-text-line">{line}</p>)}
        {answer && (answer.billNumbers.length > 0 || answer.customer) && (
          <div className="bill-actions">
            {answer.billNumbers.length > 0 && (
              <button type="button" className="primary" onClick={() => onViewBills(answer.billNumbers)}>{tr(lang, "बिल देखें")}</button>
            )}
            {answer.customer && (
              <button type="button" onClick={() => onTakePayment(answer.customer?.id)}>{tr(lang, "पेमेंट लें")}</button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="chat-sheet-wrap" role="dialog" aria-label={tr(lang, "दुकान से पूछें")}>
      <div className="chat-sheet card">
        <div className="voice-confirm-head">
          <h2>{tr(lang, "🤖 दुकान AI सहायक")}</h2>
          <button type="button" onClick={onClose} aria-label={tr(lang, "चैट बंद करें")}>✕</button>
        </div>
        <div className="agent-thread" ref={threadRef} aria-label={tr(lang, "AI सहायक से बातचीत")}>
          <div className="agent-msg agent">
            {tr(lang, "नमस्ते! दुकान के हिसाब से कुछ भी पूछें — नीचे लिखकर या बोलकर सवाल भेजें।")}
          </div>
          {turns.map((turn, i) => (
            <div key={i}>
              <div className="agent-msg user"><strong>{tr(lang, "पूछा:")}</strong> “{turn.q}”</div>
              {(turn.text || turn.answer) && renderAnswer(turn)}
              {turn.note && <div className="agent-msg agent">{turn.note}</div>}
            </div>
          ))}
          {transcript && state === 'recording' && <p className="voice-heard"><strong>{tr(lang, "पूछा:")}</strong> “{transcript}”</p>}
        </div>

        <div className="chat-composer voice-bar">
          <div className="voice-typed">
            <button type="button" className={state === 'recording' ? 'voice-mic recording' : 'voice-mic primary'} onClick={onMicClick} disabled={state === 'working'}
              aria-label={state === 'recording' ? tr(lang, "रोककर सवाल पूछें") : tr(lang, "बोलकर सवाल पूछें")}>
              {state === 'working' ? tr(lang, "⏳ सोच रहे हैं…") : state === 'recording' ? tr(lang, `⏹ रोकें (${seconds}s)`) : tr(lang, "🎙 बोलकर पूछें")}
            </button>
          </div>
          <form className="voice-typed" onSubmit={(e) => { e.preventDefault(); void runQuestion(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr(lang, "लिखें: \"is mahine Anchor ki bikri?\"")} aria-label={tr(lang, "लिखकर सवाल पूछें")} />
            <button type="submit" disabled={state !== 'idle' || !text.trim()}>{tr(lang, "पूछें")}</button>
          </form>
        </div>

        {candidates.length > 0 && !paymentProposal && (
          <div className="card agent-candidates" aria-label={tr(lang, "कौन सा ग्राहक")}>
            <p><strong>{tr(lang, "कौन सा ग्राहक?")}</strong> {tr(lang, "नीचे से चुनें:")}</p>
            <div className="voice-cands">
              {candidates.map((c) => (
                <button key={c.id} type="button" onClick={() => pickCandidate(c)}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</button>
              ))}
            </div>
          </div>
        )}

        {paymentProposal && (
          <PaymentConfirmPanel
            proposal={paymentProposal}
            transcript={transcript}
            customers={customers}
            onConfirm={(p) => { onPaymentConfirmed({ customerId: p.customerId, amountPaise: p.amountPaise, method: p.method, date: p.date }); setPaymentProposal(null); }}
            onClose={() => setPaymentProposal(null)}
          />
        )}
      </div>
    </div>
  );
}
