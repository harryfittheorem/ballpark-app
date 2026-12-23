import {readAnswer} from '@/lib/assistant/answerStream';
import { useEffect, useRef, useState } from 'react';
import { messageText, parseUserMessage, userMessage, type UserMessage } from '@/lib/assistant/userMessages';
import type { AskTurnState, ConfirmationCard } from './AssistantThread';

type Task = { id: string; title: string; activity: string };
interface Page { thread?: string; scope?: string; turns?: AskTurnState[]; locked?: boolean; viewer?: string }
interface Conversation {
  thread?: string; turns: AskTurnState[];
  /** A turn is still being worked on. */
  locked?: boolean;
  loading?: boolean;
  /** Access changed: earlier turns stay readable, but the next message starts a new conversation. */
  ended?: boolean;
  notice?: UserMessage;
}
export type PaletteMode = 'jump' | 'features' | 'history' | 'ask';
const endpoint = '/api/assistant';
const unsure = userMessage('network_lost', { changed: 'unknown', changedText: "I couldn't check whether your message arrived.", nextStep: 'Send it again when you are back online. The same message never runs twice.' });
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const answered = (page: Page) => page.turns?.at(-1)?.result?.actions;
function announce(actions?: { tool: string; status: string }[]) {
  if (actions?.some(action => action.status === 'succeeded' && action.tool.includes('booking'))) window.dispatchEvent(new window.Event('assistant:booking-changed'));
}

export function useAssistantTasks(mode: PaletteMode) {
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ tasks: Task[]; more?: boolean; temporary?: boolean; scope?: string; viewer?: string; notice?: string }>({ tasks: [] });
  const [chat, setChat] = useState<Conversation>({ turns: [] });
  const [refresh, setRefresh] = useState(0);
  const [deciding, setDeciding] = useState<string[]>([]);
  /** Checked before React re-renders, so two quick taps send one request. */
  const settling = useRef(new Set<string>());
  const generation = useRef(0);
  const sending = useRef(false);
  /** Reused when the same text is sent again after a lost connection, so it cannot run twice. */
  const attempt = useRef<{ id: string; question: string; version: number; thread?: string } | null>(null);
  const misses = useRef(0);
  const all = mode === 'history';
  const browsing = all || mode === 'jump';
  const reload = () => setRefresh(n => n+1);
  const clear = () => {
    generation.current++;
    sending.current = false;
    attempt.current = null;
    setChat({ turns: [] });
  };
  useEffect(() => {
    if (!browsing) return;
    let current = true;
    setList(previous => ({ tasks: [], viewer: previous.viewer }));
    fetch(`${endpoint}?history${all ? `&all&offset=${page*20}` : ''}`, { cache: 'no-store' })
      .then(async res => {
        const data = await res.json();
        if (!current) return;
        if (!res.ok) { setList({ tasks: [], notice: messageText(parseUserMessage(data.message) ?? userMessage('unexpected')) }); return; }
        setList(data.installed === false ? { tasks: [], scope: data.scope, viewer: data.viewer, temporary: true, notice: 'Recent conversations are not turned on yet. This one is temporary.' } : data);
      }).catch(() => { if (current) setList({ tasks: [], notice: "I couldn't load your recent conversations." }); });
    return () => { current = false; };
  }, [browsing, all, page, refresh]);

  // Cookie-based auth may change in another tab without a storage event.
  useEffect(() => {
    if (!list.scope) return;
    let current = true;
    const verify = async () => {
      let response: Response, data;
      try { response = await fetch(`${endpoint}?history`, { cache: 'no-store' }); data = await response.json(); }
      catch { return; } // Offline: nothing to conclude, and nothing is lost.
      if (!current || (response.ok && data.scope === list.scope)) return;
      if (response.ok && data.viewer !== list.viewer) {
        // Someone else signed in on this browser. Their screen must not show the last person's chat.
        clear();
        setList(data);
        return;
      }
      if (response.ok) setList(data);
      const notice = response.ok ? userMessage('access_changed') : parseUserMessage(data.message);
      if (notice && (notice.code === 'signed_out' || notice.code === 'access_changed')) {
        setChat(previous => ({ ...previous, notice, ended: notice.code === 'access_changed' && previous.turns.length > 0 }));
      }
    };
    window.addEventListener('focus', verify);
    return () => { current = false; window.removeEventListener('focus', verify); };
  }, [list.scope, list.viewer]);

  const load = async (thread: string) => {
    const ticket = ++generation.current;
    sending.current = false;
    setChat({ thread, turns: [], locked: true, loading: true });
    let notice = userMessage('network_lost');
    try {
      const res = await fetch(`${endpoint}?history&thread=${thread}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.turns && data.scope === list.scope) { if (ticket === generation.current) setChat(data); return; }
      notice = parseUserMessage(data.message) ?? userMessage(res.ok ? 'access_changed' : 'task_unavailable');
    } catch { /* keep the connection notice */ }
    if (ticket === generation.current) setChat({ turns: [], notice });
  };

  // A turn may still be running here or on another tab. Poll reads only, and keep what is on screen.
  useEffect(() => {
    if (mode !== 'ask' || !chat.thread || !chat.locked || chat.turns.at(-1)?.status !== 'loading' || sending.current) return;
    const ticket = generation.current;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${endpoint}?history&thread=${chat.thread}`, { cache: 'no-store' });
        const data = await res.json();
        if (ticket !== generation.current) return;
        if (res.ok && data.turns) { misses.current = 0; if (!data.locked) announce(answered(data)); setChat(data); return; }
        const notice = parseUserMessage(data.message) ?? userMessage('unexpected');
        const final = res.status === 401 || res.status === 403 || res.status === 404;
        setChat(previous => ({ ...previous, notice, locked: !final, ended: res.status === 403 || res.status === 404 }));
      } catch {
        if (ticket !== generation.current) return;
        misses.current += 1;
        setChat(previous => ({ ...previous, ...(misses.current >= 3 ? { notice: userMessage('network_lost', { nextStep: "I'll keep checking.", changed: 'unknown', changedText: 'Your request may still be running.' }) } : {}) }));
      }
    }, Math.min(3000 * (misses.current + 1), 15_000));
    return () => clearTimeout(timer);
  }, [chat, mode]);

  /** The saved conversation holding this request, `false` if it never arrived, null if that cannot be checked. */
  const received = async (id: string): Promise<Page | false | null> => {
    for (let tries = 0; tries < 3; tries += 1) {
      try {
        const res = await fetch(`${endpoint}?history&request=${id}`, { cache: 'no-store' });
        const data = await res.json();
        if (res.ok) return data.received === false ? false : data;
      } catch { /* still offline */ }
      await wait(1500 * (tries + 1));
    }
    return null;
  };

  /** True once the server has the message. False = not accepted; the caller keeps the typed text. */
  const send = async (question: string, accepted: () => void): Promise<boolean> => {
    if (!question || !list.scope || sending.current || chat.locked) return false;
    const ticket = ++generation.current;
    sending.current = true;
    const base: Conversation = chat.ended ? { turns: [] } : chat;
    const previous = base.turns;
    const last = attempt.current;
    const again = last?.question === question && last.thread === base.thread && last.version === previous.length;
    const id = again ? last.id : crypto.randomUUID();
    attempt.current = { id, question, version: previous.length, thread: base.thread };
    setChat({ ...base, notice: undefined, ended: false, locked: true, turns: [...previous, { question, status: 'loading' }] });
    const temporary = list.temporary;
    const history = temporary ? previous.filter(t => t.result).slice(-24).map(t => ({ question: t.question,
      answer: [t.result?.answer, ...t.result?.needs?.map(n => n.label) ?? [], ...t.result?.actions?.map(a => `${a.title}: ${a.status}`) ?? []].join('\n') })) : undefined;
    let done = false;
    const accept = () => { if (!done) { done = true; accepted(); } };
    // The answer can take minutes; clear the box as soon as the message is safely stored.
    const check = temporary ? undefined : setTimeout(async () => { const saved = await received(id); if (saved && ticket === generation.current && sending.current) accept(); }, 2000);
    const keep = (notice: UserMessage, ended = false) => { if (ticket === generation.current) setChat({ ...base, locked: false, turns: previous, notice, ended }); };
    const show = (data: Page) => {
      attempt.current = null;
      if (!data.locked) announce(answered(data));
      if (ticket === generation.current) { accept(); setChat({ ...data, turns: data.turns ?? [] }); }
    };
    const recover = async (notice: UserMessage) => {
      const saved = temporary ? null : await received(id);
      if (saved) show(saved); else keep(saved === false ? notice : unsure);
    };
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept:'application/x-ndjson' }, body: JSON.stringify({
        request: id, question, thread: base.thread, scope: list.scope, version: previous.length, history,
      }) });
      const res = await readAnswer(response, frame => {
        if (ticket !== generation.current) return;
        if ('accepted' in frame) { clearTimeout(check); accept(); return; }
        const progress = 'tool' in frame ? `Working on: ${frame.tool}` : frame.answer;
        setChat(current => ({...current,turns:[...previous,{question,status:'loading',progress}]}));
      });
      const data = await res.json();
      if (res.ok && temporary) { announce(data.actions); accept(); if (ticket === generation.current) setChat({ turns: [...previous, { question, status: 'done', result: data }] }); }
      else if (res.ok) show(data);
      else if (res.status === 409 && data.chat) {
        attempt.current = null;
        if (ticket === generation.current) setChat({ ...data.chat, notice: parseUserMessage(data.message) });
        if (data.repeated) accept();
      } else {
        const notice = parseUserMessage(data.message) ?? userMessage('unexpected');
        if (res.status >= 500 && notice.code !== 'assistant_down') await recover(notice);
        else {
          if (res.status !== 401 && res.status < 500) attempt.current = null;
          keep(notice, res.status === 403 || res.status === 404);
          // Fetch the current scope so the next message can start a new conversation.
          if (res.status === 403) await fetch(`${endpoint}?history`, { cache: 'no-store' }).then(async r => { if (r.ok) setList(await r.json()); }).catch(() => {});
        }
      }
    } catch {
      await recover(userMessage('network_lost'));
    } finally {
      clearTimeout(check);
      if (ticket === generation.current) { sending.current = false; setChat(current => ({ ...current })); }
      reload();
    }
    // Left the conversation on purpose: nothing to put back.
    return done || ticket !== generation.current;
  };

  const updateCard = (id: string, change: (card: ConfirmationCard) => ConfirmationCard[]) => setChat(current => ({
    ...current, turns: current.turns.map(turn => turn.result?.confirmations?.some(card => card.id === id)
      ? { ...turn, result: { ...turn.result, confirmations: turn.result.confirmations.flatMap(card => card.id === id ? change(card) : [card]) } } : turn),
  }));
  const decide = async (id: string, decision: 'confirm' | 'decline') => {
    if (settling.current.has(id)) return;
    settling.current.add(id);
    setDeciding(current => [...current, id]);
    try {
      const res = await fetch(`${endpoint}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmationId: id, decision }) });
      const data = await res.json();
      if (res.ok) {
        updateCard(id, () => [data.card, ...(data.replacement ? [data.replacement] : [])]);
        if (data.state === 'ran') window.dispatchEvent(new window.Event('assistant:booking-changed'));
      } else updateCard(id, card => [{ ...card, message: parseUserMessage(data.message) ?? userMessage('unexpected') }]);
    } catch {
      updateCard(id, card => [{ ...card, message: userMessage('network_lost', { changed: 'unknown', changedText: "I couldn't check whether it went through.", nextStep: 'Tap the button again to check. It never runs twice.' }) }]);
    } finally {
      settling.current.delete(id);
      setDeciding(current => current.filter(item => item !== id));
    }
  };
  return { list, chat, load, clear, send, page, setPage, reload, decide, deciding };
}
