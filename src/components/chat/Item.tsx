import { memo, useEffect, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import type { Hunk, ThreadItem } from '../../agent-types';
import Button from '../ui/Button';

interface Question {
  question: string;
  header: string;
  options: { label: string; description: string }[];
  multiSelect?: boolean;
}

const index = (n: number) => (
  <span className="text-2xs leading-5 text-mute group-data-answer:text-warn">
    {String(n + 1).padStart(2, '0')}
  </span>
);

// Unsent picks by request id, so switching threads doesn't drop them.
const drafts = new Map<string, { picked: string[][]; other: string[] }>();

// Selectable while onAnswer is given; answering with nothing skips the questions.
export function Questions({
  id,
  input,
  live = false,
  onAnswer,
}: {
  id?: string;
  input: unknown;
  live?: boolean;
  onAnswer?(answers?: Record<string, string>): void;
}) {
  const { questions, answers } = input as {
    questions: Question[];
    answers?: Record<string, string>;
  };
  const draft = id ? drafts.get(id) : undefined;
  const [picked, setPicked] = useState<string[][]>(
    () => draft?.picked ?? questions.map(() => []),
  );
  const [other, setOther] = useState(
    () => draft?.other ?? questions.map(() => ''),
  );
  useEffect(() => {
    if (id) drafts.set(id, { picked, other });
  }, [id, picked, other]);
  const reply = (i: number) =>
    [...picked[i], other[i].trim()].filter(Boolean).join(', ');
  const ready = questions.every((_, i) => reply(i));
  const submit = () =>
    onAnswer?.(
      Object.fromEntries(questions.map((q, i) => [q.question, reply(i)])),
    );
  const Row = onAnswer ? 'label' : 'div';
  const row =
    'group relative flex gap-3 px-2 py-1 has-checked:bg-paper has-checked:text-void has-focus-visible:outline has-focus-visible:outline-cyan has-[input]:cursor-pointer has-[input]:hover:bg-line has-checked:hover:bg-ink';
  return (
    <div
      role="group"
      aria-label="Questions"
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !onAnswer || !ready) return;
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        submit();
      }}
      className={`divide-y divide-line border bg-panel text-sm transition-colors duration-200 ease-mech ${
        live ? 'border-cyan' : onAnswer ? 'border-line-strong' : 'border-line'
      }`}
    >
      {questions.map((q, i) => {
        // Answered options are matched back to labels; anything left was typed in.
        const given = answers?.[q.question]?.split(', ') ?? [];
        const typed = given
          .filter((g) => !q.options.some((o) => o.label === g))
          .join(', ');
        return (
          <fieldset key={i} className="space-y-2 px-3 py-2">
            <legend className="contents text-2xs tracking-widest text-mute uppercase">
              {q.header}
            </legend>
            <p className="break-words">{q.question}</p>
            <ol className="-mx-2 space-y-1">
              {q.options.map((o, j) => (
                <li key={j}>
                  <Row
                    data-answer={given.includes(o.label) || undefined}
                    className={row}
                  >
                    {onAnswer && (
                      <input
                        type={q.multiSelect ? 'checkbox' : 'radio'}
                        name={`q${i}`}
                        className="sr-only"
                        checked={picked[i].includes(o.label)}
                        onChange={(e) => {
                          setPicked(
                            picked.with(
                              i,
                              !q.multiSelect
                                ? [o.label]
                                : e.target.checked
                                  ? [...picked[i], o.label]
                                  : picked[i].filter((l) => l !== o.label),
                            ),
                          );
                          if (!q.multiSelect) setOther(other.with(i, ''));
                        }}
                      />
                    )}
                    {index(j)}
                    <span className="min-w-0 break-words group-data-answer:text-warn">
                      {o.label}
                      <span className="block text-2xs text-mute">
                        {o.description}
                      </span>
                    </span>
                  </Row>
                </li>
              ))}
              {onAnswer ? (
                <li>
                  <label
                    className={`${row} has-[input:not(:placeholder-shown)]:bg-paper has-[input:not(:placeholder-shown)]:text-void`}
                  >
                    {index(q.options.length)}
                    <input
                      type="text"
                      aria-label="Other"
                      placeholder="Other…"
                      value={other[i]}
                      onChange={(e) => {
                        setOther(other.with(i, e.target.value));
                        if (!q.multiSelect && e.target.value)
                          setPicked(picked.with(i, []));
                      }}
                      className="min-w-0 flex-1 bg-transparent placeholder:text-mute focus-visible:outline-none"
                    />
                  </label>
                </li>
              ) : (
                typed && (
                  <li data-answer className="group flex gap-3 px-2 py-1">
                    {index(q.options.length)}
                    <span className="min-w-0 break-words text-warn">
                      {typed}
                    </span>
                  </li>
                )
              )}
            </ol>
          </fieldset>
        );
      })}
      {onAnswer && (
        <div className="flex justify-end gap-2 px-3 py-2">
          <Button variant="destructive" size="md" onClick={() => onAnswer()}>
            [ SKIP ]
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={!ready}
            onClick={submit}
          >
            [ SUBMIT ]
          </Button>
        </div>
      )}
    </div>
  );
}

export function summarize(input: unknown) {
  const fields = input as Record<string, unknown> | null;
  const summary = [
    'command',
    'file_path',
    'pattern',
    'description',
    'url',
    'query',
  ]
    .map((k) => fields?.[k])
    .find((v): v is string => typeof v === 'string');
  return summary?.split('\n')[0] ?? JSON.stringify(input);
}

// Lines shared at the edges of an edit are context; the rest are removed then added.
function hunk(before: string, after: string, start = 0): Hunk {
  const a = before ? before.replace(/\n$/, '').split('\n') : [];
  const b = after.replace(/\n$/, '').split('\n');
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a.at(-1 - e) === b.at(-1 - e))
    e++;
  return {
    oldStart: start,
    newStart: start,
    lines: [
      ...a.slice(0, s).map((l) => ` ${l}`),
      ...a.slice(s, a.length - e).map((l) => `-${l}`),
      ...b.slice(s, b.length - e).map((l) => `+${l}`),
      ...a.slice(a.length - e).map((l) => ` ${l}`),
    ],
  };
}

const lineColor = { '-': 'text-code-red', '+': 'text-code-green', ' ': '' };

export const editTools = ['Edit', 'MultiEdit', 'Write'];

// Lines a diff draws until the rest are asked for, as thousands of them slow the whole view.
export const diffCap = 40;

// Line numbers come from the tool's patch; without one only a new file's are known.
export function Diff({
  input,
  patch,
  title,
}: {
  input: unknown;
  patch?: Hunk[];
  title?: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const { old_string, new_string, edits, content } = (input ?? {}) as {
    old_string?: string;
    new_string?: string;
    edits?: { old_string: string; new_string: string }[];
    content?: string;
  };
  const hunks = (
    patch ??
    (typeof content === 'string'
      ? [hunk('', content, 1)]
      : typeof new_string === 'string'
        ? [hunk(old_string ?? '', new_string)]
        : (edits?.map((e) => hunk(e.old_string, e.new_string)) ?? []))
  ).map((h) => ({ ...h, lines: h.lines.filter((l) => !l.startsWith('\\')) }));
  if (!hunks.length) return null;
  const total = hunks.reduce((sum, h) => sum + h.lines.length, 0);
  let room = all ? total : diffCap;
  return (
    <div className="border border-code-line bg-code-bg text-2xs text-code-fg">
      {title}
      <pre
        aria-label="Diff"
        className="max-h-96 divide-y divide-code-line overflow-auto"
      >
        {hunks.map((h, i) => {
          const lines = h.lines.slice(0, room);
          room -= lines.length;
          if (!lines.length) return null;
          let [old, now] = [h.oldStart, h.newStart];
          return (
            <div key={i} className="w-max min-w-full py-1">
              {lines.map((l, j) => {
                const n =
                  l[0] === '-' ? old++ : l[0] === '+' ? now++ : (old++, now++);
                return (
                  <div key={j} className={`flex ${lineColor[l[0] as '-']}`}>
                    <span className="w-10 shrink-0 pr-3 text-right text-code-punct">
                      {h.newStart ? n : ''}
                    </span>
                    <span className="pr-3">{l}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </pre>
      {!all && total > diffCap && (
        <div className="border-t border-code-line px-3 py-1">
          <Button onClick={() => setAll(true)}>
            [ SHOW ALL {total} LINES ]
          </Button>
        </div>
      )}
    </div>
  );
}

// Shared, as building it registers every language's grammar.
const highlight = rehypeHighlight();

// Items never change, so reopening a thread reuses its parsed messages.
const parsed = new WeakMap<ThreadItem, ReactNode>();

function markdown(item: Extract<ThreadItem, { type: 'text' }>) {
  let node = parsed.get(item);
  if (!node) {
    // Called rather than rendered, so the parsed result is what's cached.
    node = Markdown({
      children: item.text,
      remarkPlugins: [remarkGfm, remarkBreaks],
      rehypePlugins: [() => highlight],
      components: {
        a: (props) => <a {...props} target="_blank" />,
        img: ({ src, alt }) =>
          typeof src === 'string' && src ? (
            <a href={src} target="_blank">
              {alt || src}
            </a>
          ) : (
            alt
          ),
        table: (props) => (
          <div className="overflow-x-auto">
            <table {...props} />
          </div>
        ),
      },
    });
    parsed.set(item, node);
  }
  return node;
}

export default memo(function Item({
  item,
  live,
}: {
  item: ThreadItem;
  live: boolean;
}) {
  switch (item.type) {
    case 'user':
      return (
        <div className="flex gap-3 border border-line bg-panel px-3 py-2 text-sm">
          <span className="text-mute">&gt;</span>
          <div className="min-w-0 space-y-2">
            {item.images && (
              <div className="flex flex-wrap gap-2">
                {item.images.map((img, i) => (
                  <img
                    key={i}
                    src={`data:${img.mediaType};base64,${img.data}`}
                    alt=""
                    className="max-h-48 border border-line"
                  />
                ))}
              </div>
            )}
            {item.text && (
              <p className="break-words whitespace-pre-wrap">{item.text}</p>
            )}
          </div>
        </div>
      );
    case 'text':
      return (
        <div
          className={`markdown border-l pl-3 text-sm break-words transition-colors duration-200 ease-mech ${
            live ? 'border-cyan' : 'border-line'
          }`}
        >
          {markdown(item)}
        </div>
      );
    case 'tool':
      if (item.name === 'AskUserQuestion')
        return <Questions input={item.input} live={live} />;
      if (editTools.includes(item.name))
        return (
          <div className="pl-3">
            <Diff
              input={item.input}
              patch={item.patch}
              title={
                <p className="flex gap-2 border-b border-code-line px-3 py-1">
                  <span
                    className={`shrink-0 ${live ? 'text-cyan' : 'text-mute'}`}
                  >
                    {item.name.toLowerCase()}
                  </span>
                  <span className="min-w-0 truncate">
                    {summarize(item.input)}
                  </span>
                </p>
              }
            />
          </div>
        );
      return (
        <p className="flex gap-2 border-l border-transparent pl-3 text-2xs text-mute">
          <span className={`shrink-0 ${live ? 'text-cyan' : ''}`}>
            {item.name.toLowerCase()}
          </span>
          <span className="min-w-0 truncate">{summarize(item.input)}</span>
        </p>
      );
    case 'done':
      return (
        !item.ok && (
          <p className="border-l border-transparent pl-3 text-2xs tracking-widest text-alert">
            FAILED · {item.result}
          </p>
        )
      );
    case 'error':
      return (
        <p className="border-l border-transparent pl-3 text-2xs tracking-widest break-words text-alert">
          {item.message}
        </p>
      );
  }
});
