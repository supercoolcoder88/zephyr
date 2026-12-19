import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { MessageSquare } from 'lucide-react';
import { flushSync } from 'react-dom';
import type {
  Image,
  ModelChoice,
  PermissionRequest,
  Subthread,
  ThreadItem,
} from '../../agent-types';
import { stateDot, type Thread } from '../../thread';
import Composer, { DEFAULT_MODEL } from '../composer/Composer';
import ChangesDialog from '../review/ChangesDialog';
import { read } from '../../storage';
import Item, { Diff, editTools, Questions, summarize } from './Item';
import SubthreadDialog from './SubthreadDialog';
import Button from '../ui/Button';

const quoteWidth = 24;
// Turns rendered before the rest of a long transcript.
const recentTurns = 10;
const noImages: Image[] = [];

interface Props {
  thread: Thread;
  running: boolean;
  justFinished: boolean;
  onSend(prompt: string, images: Image[], choice: ModelChoice): void;
  onCancel(): void;
  onPrompt(text: string): void;
  onIsolate(isolated: boolean): void;
  onMerge(message: string): void;
  onResolve(): void;
  onImages(update: (images: Image[]) => Image[], key: string): void;
  onAnswer(id: string, allow: boolean, answers?: Record<string, string>): void;
  composer: RefObject<HTMLTextAreaElement | null>;
}

// Memoised, so an update to one thread doesn't re-render the others kept mounted.
export default memo(function ChatThread({
  thread,
  running,
  justFinished,
  onSend,
  onCancel,
  onPrompt,
  onIsolate,
  onMerge,
  onResolve,
  onImages,
  onAnswer,
  composer,
}: Props) {
  const prompt = thread.prompt ?? '';
  const scroller = useRef<HTMLDivElement>(null);
  // Follow new output only while the user is at the bottom.
  const pinned = useRef(true);
  // Where the transcript was last scrolled to, by the user or by following.
  const scrollTop = useRef(0);
  const [viewing, setViewing] = useState<string>();
  const [reviewing, setReviewing] = useState(false);
  // Stable, so the memoised composer doesn't re-render with the transcript.
  const review = useCallback(() => setReviewing(true), []);
  const closeSubthread = useCallback(() => setViewing(undefined), []);
  const [quote, setQuote] = useState<{ text: string; rect: DOMRect }>();
  const items = thread.items ?? [];
  const viewed = thread.subthreads?.find((s) => s.id === viewing);
  const sent = [...items, ...(thread.queued ?? [])].flatMap((i) =>
    i.type === 'user' && i.text ? [i.text] : [],
  );
  // Keeps its identity until a message is sent, so agent output doesn't re-render the composer.
  const history = useMemo(() => sent, [sent.join('\0')]);
  const send = useCallback(
    (text: string, images: Image[], choice: ModelChoice) => {
      pinned.current = true;
      onSend(text, images, choice);
    },
    [onSend],
  );
  const updateImages = useCallback(
    (update: (images: Image[]) => Image[]) => onImages(update, thread.key),
    [onImages, thread.key],
  );
  const follow = useCallback(() => {
    const el = scroller.current;
    if (!el || !pinned.current) return;
    el.scrollTop = el.scrollHeight;
    scrollTop.current = el.scrollTop;
  }, []);

  // Runs each time the thread is shown and hidden, as App keeps recent ones mounted.
  useLayoutEffect(() => {
    // Output that arrived while hidden would otherwise make the restored position look scrolled up.
    follow();
    return () => {
      setQuote(undefined);
      setViewing(undefined);
      setReviewing(false);
    };
  }, []);

  // The composer grows and expands, so keep the newest message in view as the transcript shrinks.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function readSelection() {
    const sel = document.getSelection();
    const el = scroller.current;
    const text = sel?.toString().trim();
    if (!sel || !text || !el) return;
    if (!el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return;
    return { text, rect: sel.getRangeAt(0).getBoundingClientRect() };
  }

  useEffect(() => {
    const show = () => setQuote(readSelection());
    const check = () => {
      if (!readSelection()) setQuote(undefined);
    };
    document.addEventListener('mouseup', show);
    document.addEventListener('selectionchange', check);
    return () => {
      document.removeEventListener('mouseup', show);
      document.removeEventListener('selectionchange', check);
    };
  }, []);

  function quoteToChat(text: string) {
    const lines = text.split('\n').map((l) => (l ? `> ${l}` : '>'));
    const draft = prompt.trimEnd();
    const next = `${draft ? `${draft}\n\n` : ''}${lines.join('\n')}\n\n`;
    flushSync(() => onPrompt(next));
    document.getSelection()?.removeAllRanges();
    setQuote(undefined);
    const box = composer.current;
    box?.focus();
    box?.setSelectionRange(next.length, next.length);
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-line px-4">
        <h1 className="truncate text-2xs tracking-widest uppercase">
          {thread.title}
        </h1>
        {thread.context !== undefined && (
          <span className="shrink-0 text-2xs tracking-widest text-mute">
            {Math.round(thread.context)}% USED
          </span>
        )}
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setQuote(undefined);
          // A scroll just before a switch is reported once hidden, when every size is 0.
          if (!el.scrollHeight) return;
          // Streaming follows every frame, so even a small scroll up has to let go; rounding can leave over 1px at the bottom.
          const up = el.scrollTop < scrollTop.current;
          scrollTop.current = el.scrollTop;
          pinned.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < (up ? 2 : 48);
        }}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-6"
      >
        <Transcript
          items={thread.items}
          streaming={thread.streaming}
          subthreads={thread.subthreads}
          permissions={thread.permissions}
          queued={thread.queued}
          conflict={!!thread.conflict}
          running={running}
          justFinished={justFinished}
          onResolve={onResolve}
          onAnswer={onAnswer}
          onView={setViewing}
          onGrow={follow}
        />
      </div>

      {quote && !thread.merged && (
        <Button
          variant="primary"
          size="icon"
          aria-label="Copy to chat"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => quoteToChat(quote.text)}
          style={{
            top: Math.max(4, quote.rect.top - 28),
            left: Math.min(
              Math.max(4, quote.rect.right - quoteWidth),
              window.innerWidth - quoteWidth - 4,
            ),
          }}
          className="fixed z-10"
        >
          <MessageSquare
            size={14}
            strokeWidth={1.5}
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
        </Button>
      )}

      {viewed && (
        <SubthreadDialog subthread={viewed} onClose={closeSubthread} />
      )}

      {reviewing && thread.worktree && !thread.merged && (
        <ChangesDialog
          cwd={thread.cwd}
          worktree={thread.worktree}
          title={thread.commit ?? thread.title}
          running={running}
          onComment={(text) => send(text, [], read('model', DEFAULT_MODEL))}
          onMerge={onMerge}
          onClose={() => setReviewing(false)}
        />
      )}

      {thread.merged ? (
        // Its worktree is gone, so there's nowhere left to run.
        <p className="shrink-0 border-t border-line bg-panel p-4 text-2xs tracking-widest text-mute">
          [ MERGED ]
        </p>
      ) : (
        <Composer
          cwd={thread.worktree ?? thread.cwd}
          isolated={!!thread.isolated}
          locked={!thread.draft || items.length > 0}
          onIsolate={onIsolate}
          onReview={thread.worktree ? review : undefined}
          running={running}
          history={history}
          prompt={prompt}
          onPrompt={onPrompt}
          images={thread.images ?? noImages}
          onImages={updateImages}
          onSend={send}
          onCancel={onCancel}
          composer={composer}
        />
      )}
    </section>
  );
});

interface TranscriptProps {
  items?: ThreadItem[];
  streaming?: string;
  subthreads?: Subthread[];
  permissions?: PermissionRequest[];
  queued?: Thread['queued'];
  conflict: boolean;
  running: boolean;
  justFinished: boolean;
  onResolve(): void;
  onAnswer: Props['onAnswer'];
  onView(subthread: string): void;
  // Called after the transcript grows, to keep the newest output in view.
  onGrow(): void;
}

// Memoised apart from the composer, so typing doesn't re-render the transcript.
const Transcript = memo(function Transcript({
  items: loaded,
  streaming,
  subthreads = [],
  permissions = [],
  queued,
  conflict,
  running,
  justFinished,
  onResolve,
  onAnswer,
  onView,
  onGrow,
}: TranscriptProps) {
  const [expanded, setExpanded] = useState<number[]>([]);
  const [listed, setListed] = useState<number[]>([]);
  // The unfinished text sits where its finished item will go, so that item reuses its DOM.
  const items = useMemo(
    (): ThreadItem[] => [
      ...(loaded ?? []),
      ...(streaming ? [{ type: 'text' as const, text: streaming }] : []),
    ],
    [loaded, streaming],
  );
  const turns = groupTurns(items);
  // A long thread paints its newest turns first and renders the rest after.
  const [all, setAll] = useState(false);
  const shown = all ? turns : turns.slice(-recentTurns);
  const partial = shown.length < turns.length;
  useEffect(() => {
    if (partial) startTransition(() => setAll(true));
  }, [partial]);
  // A pending question is answered below the transcript, so its call isn't shown twice.
  const asking = permissions.flatMap((p) =>
    p.tool === 'AskUserQuestion' ? [p.toolUseId] : [],
  );

  useLayoutEffect(onGrow, [
    items.length,
    streaming,
    shown.length,
    permissions.length,
    queued?.length,
  ]);

  // Blank until the transcript loads, so the empty screen doesn't flash.
  if (!loaded) return null;

  return turns.length === 0 ? (
    <div className="flex h-full flex-col items-center justify-center gap-2">
      <p className="indent-[0.1em] text-5xl font-medium tracking-widest">
        READY
      </p>
      <p className="indent-[0.1em] text-2xs tracking-widest text-mute">
        NO MESSAGES YET
      </p>
    </div>
  ) : (
    <div className="mx-auto max-w-4xl space-y-6 select-text">
      {shown.map((turn, i) => {
        const t = turns.length - shown.length + i;
        const last = t === turns.length - 1;
        const collapsed = !(running && last);
        const lastTool = turn.findLastIndex((i) => i.type === 'tool');
        let afterAgent = false;
        const kept = turn.map((item, i) => {
          if (item.type !== 'tool')
            return item.type !== 'text' || i > lastTool || afterAgent;
          afterAgent = item.name === 'Agent' || item.name === 'Task';
          return (
            item.name === 'AskUserQuestion' || editTools.includes(item.name)
          );
        });
        const hidden = collapsed ? kept.filter((k) => !k).length : 0;
        const open = expanded.includes(t);
        const subs = subthreads.filter((s) =>
          turn.some((i) => i.type === 'tool' && i.id === s.id),
        );
        const listing = listed.includes(t);
        return (
          <div
            key={t}
            className={`space-y-2 [contain-intrinsic-size:auto_240px] [content-visibility:auto] ${last && justFinished ? 'flash' : ''}`}
          >
            {turn.map(
              (item, i) =>
                (!hidden || open || kept[i]) &&
                !(item.type === 'tool' && asking.includes(item.id)) && (
                  <Item
                    key={i}
                    item={item}
                    live={running && last && i === turn.length - 1}
                  />
                ),
            )}
            {(hidden > 0 || subs.length > 0) && (
              <div className="flex justify-end gap-4">
                {subs.length > 0 && (
                  <Button
                    aria-expanded={listing}
                    onClick={() => setListed(toggle(listed, t))}
                  >
                    {listing
                      ? '[ HIDE SUBTHREADS ]'
                      : `[ SUBTHREADS ${subs.length} ]`}
                  </Button>
                )}
                {hidden > 0 && (
                  <Button
                    aria-expanded={open}
                    onClick={() => setExpanded(toggle(expanded, t))}
                  >
                    {open ? '[ HIDE THINKING ]' : '[ SHOW THINKING ]'}
                  </Button>
                )}
              </div>
            )}
            {listing && (
              <ul className="border border-line">
                {subs.map((sub) => (
                  <li key={sub.id}>
                    <button
                      type="button"
                      onClick={() => onView(sub.id)}
                      className="flex w-full items-center gap-3 px-3 py-1 text-left text-sm transition-colors duration-150 ease-mech hover:bg-line"
                    >
                      <span
                        aria-label={sub.state}
                        className={`size-1.5 shrink-0 ${stateDot[sub.state]}`}
                      />
                      <span className="truncate">{sub.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {queued?.map((item) => (
        <div key={item.uuid} className="opacity-50">
          <Item item={item} live={false} />
        </div>
      ))}
      {running && !permissions.length && <Wave />}
      {conflict && !running && (
        <Button variant="primary" size="md" onClick={onResolve}>
          [ RESOLVE WITH AGENT ]
        </Button>
      )}
      {permissions.map((request) => {
        if (request.tool === 'AskUserQuestion')
          return (
            <Questions
              key={request.id}
              id={request.id}
              input={request.input}
              onAnswer={(answers) => onAnswer(request.id, !!answers, answers)}
            />
          );
        const { command } = request.input as { command?: unknown };
        const title =
          typeof command === 'string'
            ? request.title
            : (request.title ?? summarize(request.input));
        return (
          <div
            key={request.id}
            role="group"
            aria-label="Permission request"
            className="flex items-start gap-4 border border-line-strong bg-panel px-3 py-2"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-2xs tracking-widest text-mute uppercase">
                {request.tool}
              </p>
              {editTools.includes(request.tool) && (
                <Diff input={request.input} />
              )}
              {title && title !== command && (
                <p className="text-sm break-words">{title}</p>
              )}
              {typeof command === 'string' && (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {command}
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                variant="primary"
                size="md"
                onClick={() => onAnswer(request.id, true)}
              >
                [ ALLOW ]
              </Button>
              <Button
                variant="destructive"
                size="md"
                onClick={() => onAnswer(request.id, false)}
              >
                [ DENY ]
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
});

// A turn starts at each user message and runs until the next one.
function groupTurns(items: ThreadItem[]) {
  const turns: ThreadItem[][] = [];
  for (const item of items) {
    if (item.type === 'user' || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(item);
  }
  return turns;
}

const toggle = (list: number[], n: number) =>
  list.includes(n) ? list.filter((x) => x !== n) : [...list, n];

const bars = '▁▂▃▄';

function Wave() {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setFrame((f) => f + 1), 120);
    return () => clearInterval(id);
  }, []);
  return (
    <p
      role="status"
      aria-label="Working"
      className="text-right text-2xs text-cyan"
    >
      {Array.from(
        { length: 12 },
        (_, i) => bars[Math.round((Math.sin((i - frame) * 0.4) + 1) * 1.5)],
      ).join('')}
    </p>
  );
}
