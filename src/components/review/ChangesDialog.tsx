import { Fragment, useEffect, useRef, useState } from 'react';
import type { FileChange } from '../../agent-types';
import { read, write } from '../../storage';
import Button from '../ui/Button';
import useDismiss from '../ui/useDismiss';

interface Props {
  cwd: string;
  worktree: string;
  // The commit message offered until the user edits it.
  title: string;
  running: boolean;
  onComment(text: string): void;
  onMerge(message: string): void;
  onClose(): void;
}

// Kept per worktree so closing the dialog doesn't lose them.
const messages = new Map<string, string>();
const results = new Map<string, { ok: boolean; output: string }>();

const statusLetter = { added: 'A', deleted: 'D', modified: 'M' };
const lineColor = { '-': 'text-code-red', '+': 'text-code-green', ' ': '' };

// Each line with the number shown beside it: the old file's for removals, the new file's otherwise.
const numbered = (file: FileChange) =>
  file.hunks.map((h) => {
    let [old, now] = [h.oldStart, h.newStart];
    return h.lines
      .filter((l) => !l.startsWith('\\'))
      .map((text) => ({
        text,
        n: text[0] === '-' ? old++ : text[0] === '+' ? now++ : (old++, now++),
      }));
  });

const describe = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const field =
  'h-8 min-w-0 flex-1 border border-line bg-transparent px-3 text-sm outline-none placeholder:text-mute focus:border-line-strong';

export default function ChangesDialog({
  cwd,
  worktree,
  title,
  running,
  onComment,
  onMerge,
  onClose,
}: Props) {
  const [files, setFiles] = useState<FileChange[]>();
  const [error, setError] = useState<string>();
  // Rows are indices into one hunk of one file; shift-click extends within it.
  const [selection, setSelection] = useState<{
    path: string;
    hunk: number;
    from: number;
    to: number;
  }>();
  const [discarding, setDiscarding] = useState<string>();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useDismiss(dialog, true, onClose);

  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const report = (err: unknown) => setError(describe(err));
  const load = () => window.agent.changes(cwd, worktree).then(setFiles, report);

  // Reloads once the agent finishes a turn, since it may have changed files.
  useEffect(() => {
    if (!running) load();
  }, [worktree, running]);

  function discard(path: string) {
    if (discarding !== path) return setDiscarding(path);
    setDiscarding(undefined);
    setError(undefined);
    if (selection?.path === path) setSelection(undefined);
    window.agent.discardFile(cwd, worktree, path).then(load, report);
  }

  function select(path: string, hunk: number, row: number, extend: boolean) {
    const same = selection?.path === path && selection.hunk === hunk;
    setSelection(
      extend && same
        ? {
            path,
            hunk,
            from: Math.min(selection.from, row),
            to: Math.max(selection.to, row),
          }
        : { path, hunk, from: row, to: row },
    );
  }

  function sendComment(file: FileChange, comment: string) {
    const { hunk, from, to } = selection!;
    const rows = numbered(file)[hunk].slice(from, to + 1);
    const [first, last] = [rows[0].n, rows.at(-1)!.n];
    const lines = first === last ? `line ${first}` : `lines ${first}-${last}`;
    onComment(
      `Review comment on ${file.path} (${lines}):\n\n\`\`\`diff\n${rows.map((r) => r.text).join('\n')}\n\`\`\`\n\n${comment.trim()}`,
    );
    setSelection(undefined);
  }

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-void/80 p-12">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Changes"
        className="flex h-full w-full max-w-6xl flex-col border border-line-strong bg-void"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-6">
          <h2 className="text-2xs tracking-widest uppercase">Changes</h2>
          <Button ref={close} onClick={onClose}>
            [ CLOSE ]
          </Button>
        </header>
        {error && (
          <p
            role="alert"
            className="shrink-0 border-b border-line px-6 py-2 text-2xs break-words text-alert"
          >
            {error}
          </p>
        )}
        <div className="flex min-h-0 flex-1">
          {!files ? (
            !error && (
              <p className="m-auto text-2xs tracking-widest text-mute">
                LOADING
              </p>
            )
          ) : !files.length ? (
            <p className="m-auto text-2xs tracking-widest text-mute">
              NO CHANGES
            </p>
          ) : (
            <>
              <nav
                aria-label="Changed files"
                className="w-64 shrink-0 overflow-y-auto border-r border-line py-1"
              >
                {files.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    title={f.path}
                    onClick={() =>
                      list.current
                        ?.querySelector(`[data-path="${CSS.escape(f.path)}"]`)
                        ?.scrollIntoView()
                    }
                    className="flex w-full gap-3 px-3 py-1 text-left text-sm text-mute transition-colors duration-150 ease-mech hover:bg-line hover:text-ink"
                  >
                    <span className="shrink-0">{statusLetter[f.status]}</span>
                    <span className="truncate">{f.path}</span>
                  </button>
                ))}
              </nav>
              <div
                ref={list}
                className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4"
              >
                {files.map((f) => (
                  <section
                    key={f.path}
                    data-path={f.path}
                    aria-label={f.path}
                    className="border border-code-line bg-code-bg text-2xs text-code-fg [contain-intrinsic-size:auto_240px] [content-visibility:auto]"
                  >
                    <header className="flex items-center gap-2 border-b border-code-line px-3 py-1">
                      <span className="shrink-0 text-mute">
                        {statusLetter[f.status]}
                      </span>
                      <span className="min-w-0 flex-1 truncate select-text">
                        {f.path}
                      </span>
                      <Button
                        variant="destructive"
                        aria-label={
                          discarding === f.path
                            ? `Confirm discard ${f.path}`
                            : `Discard ${f.path}`
                        }
                        onMouseLeave={() => setDiscarding(undefined)}
                        onClick={() => discard(f.path)}
                      >
                        {discarding === f.path ? '[ CONFIRM ]' : '[ DISCARD ]'}
                      </Button>
                    </header>
                    {f.binary || !f.hunks.length ? (
                      <p className="px-3 py-1 text-code-punct">
                        {f.binary ? 'Binary file' : 'Mode changed'}
                      </p>
                    ) : (
                      <pre
                        aria-label="Diff"
                        className="divide-y divide-code-line overflow-x-auto"
                      >
                        {numbered(f).map((rows, h) => (
                          <div key={h} className="w-max min-w-full py-1">
                            {rows.map((r, i) => {
                              const picked =
                                selection?.path === f.path &&
                                selection.hunk === h &&
                                i >= selection.from &&
                                i <= selection.to;
                              return (
                                <Fragment key={i}>
                                  <div
                                    data-selected={picked || undefined}
                                    className={`flex data-selected:bg-line-strong ${lineColor[r.text[0] as '-']}`}
                                  >
                                    <button
                                      type="button"
                                      aria-label={`Select ${r.text[0] === '-' ? 'old ' : ''}line ${r.n}`}
                                      onClick={(e) =>
                                        select(f.path, h, i, e.shiftKey)
                                      }
                                      className="w-10 shrink-0 pr-3 text-right text-code-punct hover:text-code-fg"
                                    >
                                      {r.n}
                                    </button>
                                    <span className="pr-3 select-text">
                                      {r.text}
                                    </span>
                                  </div>
                                  {picked && i === selection.to && (
                                    <CommentForm
                                      onSend={(text) => sendComment(f, text)}
                                      onCancel={() => setSelection(undefined)}
                                    />
                                  )}
                                </Fragment>
                              );
                            })}
                          </div>
                        ))}
                      </pre>
                    )}
                  </section>
                ))}
              </div>
            </>
          )}
        </div>
        <Footer
          cwd={cwd}
          worktree={worktree}
          title={title}
          running={running}
          onError={setError}
          onMerge={onMerge}
          onClose={onClose}
        />
      </div>
    </div>
  );
}

// Holds its own text so typing re-renders the form, not the whole diff.
function CommentForm({
  onSend,
  onCancel,
}: {
  onSend(text: string): void;
  onCancel(): void;
}) {
  const [comment, setComment] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (comment.trim()) onSend(comment.trim());
      }}
      className="sticky left-0 flex w-full gap-2 border-y border-code-line bg-panel p-2 whitespace-normal"
    >
      <input
        autoFocus
        aria-label="Review comment"
        placeholder="Comment for the agent…"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        className={field}
      />
      <Button
        type="submit"
        variant="primary"
        size="md"
        disabled={!comment.trim()}
      >
        [ SEND ]
      </Button>
      <Button size="md" onClick={onCancel}>
        [ CANCEL ]
      </Button>
    </form>
  );
}

// Separate from the diff so typing a test command or commit message doesn't re-render it.
function Footer({
  cwd,
  worktree,
  title,
  running,
  onError,
  onMerge,
  onClose,
}: Pick<
  Props,
  'cwd' | 'worktree' | 'title' | 'running' | 'onMerge' | 'onClose'
> & {
  onError(message: string | undefined): void;
}) {
  const [test, setTest] = useState(
    () => read<Record<string, string>>('test', {})[cwd] ?? '',
  );
  const [result, setResult] = useState(() => results.get(worktree));
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState(() => messages.get(worktree) ?? title);

  function runTests() {
    setTesting(true);
    onError(undefined);
    window.agent
      .runTests(cwd, worktree, test)
      .then(
        (r) => {
          results.set(worktree, r);
          setResult(r);
        },
        (err) => onError(describe(err)),
      )
      .finally(() => setTesting(false));
  }

  return (
    <footer className="shrink-0 space-y-2 border-t border-line p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (test.trim() && !testing) runTests();
        }}
        className="flex items-center gap-2"
      >
        <input
          aria-label="Test command"
          placeholder="Test command"
          value={test}
          onChange={(e) => {
            setTest(e.target.value);
            const saved = read<Record<string, string>>('test', {});
            if (e.target.value) saved[cwd] = e.target.value;
            else delete saved[cwd];
            write('test', saved);
          }}
          className={field}
        />
        <Button
          type="submit"
          size="md"
          disabled={!test.trim() || testing}
          className="w-36 justify-center"
        >
          {testing ? '[ TESTING ]' : '[ RUN TESTS ]'}
        </Button>
        {result && !testing && (
          <span
            role="status"
            className={`w-12 text-2xs tracking-widest ${result.ok ? 'text-ink' : 'text-alert'}`}
          >
            {result.ok ? 'PASS' : 'FAIL'}
          </span>
        )}
      </form>
      {result && !result.ok && !testing && (
        <pre className="max-h-48 overflow-auto border border-code-line bg-code-bg px-3 py-1 text-2xs text-code-fg select-text">
          {result.output}
        </pre>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onMerge(message.trim());
          onClose();
        }}
        className="flex items-center gap-2"
      >
        <input
          aria-label="Commit message"
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            messages.set(worktree, e.target.value);
          }}
          className={field}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={running || !message.trim()}
          className="chamfer w-36 justify-center"
        >
          [ MERGE ]
        </Button>
      </form>
    </footer>
  );
}
