import { useEffect, useRef, useState } from 'react';
import type { AskTurnState } from './AssistantThread';

type Task = { id: string; title: string; activity: string };
type Conversation = { thread?: string; turns: AskTurnState[]; locked?: boolean; notice?: string };
export type PaletteMode = 'jump' | 'features' | 'history' | 'ask';
const endpoint = '/api/assistant';
const checkRecord = 'Could not confirm the result. Reopen the task and check the record before repeating any change.';

export function useAssistantTasks(mode: PaletteMode) {
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ tasks: Task[]; more?: boolean; temporary?: boolean; scope?: string; notice?: string }>({ tasks: [] });
  const [chat, setChat] = useState<Conversation>({ turns: [] });
  const [refresh, setRefresh] = useState(0);
  const generation = useRef(0);
  const sending = useRef(false);
  const all = mode === 'history';
  const browsing = all || mode === 'jump';
  const reload = () => setRefresh(n => n+1);
  const clear = () => {
    generation.current++;
    sending.current = false;
    setChat({ turns: [] });
  };
  useEffect(() => {
    if (!browsing) return;
    let current = true;
    setList({ tasks: [] });
    fetch(`${endpoint}?history${all ? `&all&offset=${page*20}` : ''}`, { cache: 'no-store' })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!current) return;
        setList(data.installed === false ? { tasks: [], scope: data.scope, temporary: true, notice: 'Task history is not enabled yet. This conversation is temporary.' } : data);
      }).catch(() => { if (current) setList({ tasks: [], notice: 'Could not load task history.' }); });
    return () => { current = false; };
  }, [browsing, all, page, refresh]);

  // Cookie-based auth may change in another tab without a storage event.
  useEffect(() => {
    if (!list.scope) return;
    let current = true;
    const verify = async () => {
      try {
        const response = await fetch(`${endpoint}?history`, { cache: 'no-store' });
        if (response.ok && (await response.json()).scope === list.scope) return;
      } catch { /* Hide previously loaded data if access cannot be verified. */ }
      if (current) {
        clear();
        setList({ tasks: [], notice: 'Access changed. Reopen Ask or jump.' });
        setChat({ turns: [], locked: true, notice: 'Access changed. Reopen Ask or jump.' });
      }
    };
    window.addEventListener('focus', verify);
    return () => { current = false; window.removeEventListener('focus', verify); };
  }, [list.scope]);

  const load = async (thread: string) => {
    const ticket = ++generation.current;
    sending.current = false;
    setChat({ thread, turns: [], locked: true, notice: 'Loading conversation…' });
    try {
      const res = await fetch(`${endpoint}?history&thread=${thread}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.turns || data.scope !== list.scope) throw new Error();
      if (ticket === generation.current) setChat(data);
    } catch {
      if (ticket === generation.current) setChat({ turns: [], locked: true, notice: 'Could not open this task. Return to search to refresh your access.' });
    }
  };
  // A reopened turn may still be in flight on another tab. Poll reads only.
  useEffect(() => {
    if (mode !== 'ask' || !chat.thread || !chat.locked || chat.turns.at(-1)?.status !== 'loading' || sending.current) return;
    const ticket = generation.current;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${endpoint}?history&thread=${chat.thread}`, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.turns || data.scope !== list.scope) throw new Error();
        if (ticket === generation.current) setChat(data);
      } catch {
        if (ticket === generation.current) setChat({ turns: [], locked: true, notice: checkRecord });
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [chat, mode, list.scope]);

  const send = (question: string) => {
    if (!question || !list.scope || sending.current || chat.locked) return false;
    const ticket = ++generation.current;
    sending.current = true;
    const previous = chat.turns;
    setChat({ ...chat, locked: true, turns: [...previous, { question, status: 'loading' }] });
    const temporary = list.temporary;
    const history = temporary ? previous.filter(t => t.result).slice(-24).map(t => ({ question: t.question,
      answer: [t.result?.answer, ...t.result?.needs?.map(n => n.label) ?? [], ...t.result?.actions?.map(a => `${a.title}: ${a.status}`) ?? []].join('\n') })) : undefined;
    fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      request: crypto.randomUUID(), question, thread: chat.thread, scope: list.scope, version: previous.length, history,
    }) }).then(async res => {
      const data = await res.json();
      const result = temporary ? data : data.turns?.at(-1)?.result;
      if (res.ok && result?.actions?.some((action: { tool: string; status: string }) =>
        action.status === 'succeeded' && action.tool.includes('booking'))) {
        window.dispatchEvent(new window.Event('assistant:booking-changed'));
      }
      if (ticket !== generation.current) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || res.status === 404) setList({ tasks: [] });
        setChat({ turns: [], locked: true, notice: res.status >= 500 ? checkRecord : data.error });
      } else if (temporary) setChat({ turns: [...previous, { question, status: 'done', result: data }] });
      else setChat(data);
    }).catch(() => {
      if (ticket === generation.current) setChat({ turns: previous, locked: true, notice: checkRecord });
    }).finally(() => {
      if (ticket === generation.current) sending.current = false;
      reload();
    });
    return true;
  };
  return { list, chat, load, clear, send, page, setPage, reload };
}
