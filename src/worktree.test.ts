// @vitest-environment node
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const handlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      handlers.set(channel, handler),
  },
}));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({}));

const invoke = (channel: string, ...args: unknown[]) =>
  handlers.get(channel)!({ sender: {} }, ...args);

beforeAll(async () => {
  (await import('./agent')).registerAgentIpc();
  (await import('./worktree')).registerWorktreeIpc();
});

let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const commit = (dir: string, message: string) => {
  git('-C', dir, 'add', '-A');
  git('-C', dir, 'commit', '-q', '-m', message);
};

beforeEach(async () => {
  repo = await mkdtemp(path.join(tmpdir(), 'zephyr-review-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  await writeFile(path.join(repo, 'a.txt'), 'one\ntwo\nthree\n');
  await writeFile(path.join(repo, 'gone.txt'), 'bye\n');
  await writeFile(path.join(repo, '*.txt'), 'star\n');
  commit(repo, 'init');
});

const worktree = async (name: string) =>
  (await invoke('git:worktree', repo, name)) as { path: string };

it("lists a worktree's committed, uncommitted and untracked changes against where it forked", async () => {
  const { path: tree } = await worktree('w1');
  await writeFile(path.join(tree, 'a.txt'), 'one\n2\nthree\n');
  commit(tree, 'agent commit');
  git('-C', tree, 'rm', '-q', 'gone.txt');
  await mkdir(path.join(tree, 'new dir'));
  await writeFile(path.join(tree, 'new dir', 'b c.txt'), 'fresh\n');
  // Work landing on main after the fork isn't the worktree's.
  await writeFile(path.join(repo, 'main.txt'), 'main\n');
  commit(repo, 'main moved');

  expect(await invoke('git:changes', repo, tree)).toEqual([
    {
      path: 'a.txt',
      status: 'modified',
      binary: false,
      hunks: [
        { oldStart: 1, newStart: 1, lines: [' one', '-two', '+2', ' three'] },
      ],
    },
    {
      path: 'gone.txt',
      status: 'deleted',
      binary: false,
      hunks: [{ oldStart: 1, newStart: 0, lines: ['-bye'] }],
    },
    {
      path: 'new dir/b c.txt',
      status: 'added',
      binary: false,
      hunks: [{ oldStart: 0, newStart: 1, lines: ['+fresh'] }],
    },
  ]);
  // Reading changes leaves the worktree's own index alone.
  expect(git('-C', tree, 'status', '--porcelain')).toBe(
    'D  gone.txt\n?? "new dir/"',
  );
  await expect(
    invoke('git:changes', repo, path.join(tmpdir(), 'elsewhere')),
  ).rejects.toThrow('Only worktrees Zephyr created can be reviewed');
});

it('discards one file back to where the worktree forked, deleting it if it was added', async () => {
  const { path: tree } = await worktree('w2');
  await writeFile(path.join(tree, 'a.txt'), 'changed\n');
  commit(tree, 'agent commit');
  await writeFile(path.join(tree, 'gone.txt'), 'edited\n');
  await writeFile(path.join(tree, '*.txt'), 'edited\n');
  await writeFile(path.join(tree, 'added.txt'), 'new\n');
  git('-C', tree, 'add', 'added.txt');
  await writeFile(path.join(tree, 'untracked.txt'), 'new\n');

  for (const file of ['a.txt', '*.txt', 'added.txt', 'untracked.txt'])
    await invoke('git:discard', repo, tree, file);

  expect(await readFile(path.join(tree, 'a.txt'), 'utf8')).toBe(
    'one\ntwo\nthree\n',
  );
  expect(await readFile(path.join(tree, '*.txt'), 'utf8')).toBe('star\n');
  expect(await readFile(path.join(tree, 'gone.txt'), 'utf8')).toBe('edited\n');
  expect(existsSync(path.join(tree, 'added.txt'))).toBe(false);
  expect(existsSync(path.join(tree, 'untracked.txt'))).toBe(false);
  expect(
    ((await invoke('git:changes', repo, tree)) as { path: string }[]).map(
      (f) => f.path,
    ),
  ).toEqual(['gone.txt']);
  await expect(
    invoke('git:discard', repo, tree, '../../../a.txt'),
  ).rejects.toThrow('Only files inside the worktree can be discarded');
});

it("runs the test command in the worktree, keeping the end of a failure's output", async () => {
  const { path: tree } = await worktree('w3');
  expect(await invoke('git:test', repo, tree, 'test -f a.txt')).toEqual({
    ok: true,
    output: '',
  });
  expect(
    await invoke('git:test', repo, tree, 'seq 100; echo broke >&2; exit 1'),
  ).toEqual({
    ok: false,
    output: [
      ...Array.from({ length: 59 }, (_, i) => String(i + 42)),
      'broke',
    ].join('\n'),
  });
});

it('sweeps worktrees and branches no thread uses that hold no work, listing the rest', async () => {
  const { path: used } = await worktree('used');
  const { path: idle } = await worktree('idle');
  const { path: dirty } = await worktree('dirty');
  await writeFile(path.join(dirty, 'wip.txt'), 'x');
  const { path: ahead } = await worktree('ahead');
  await writeFile(path.join(ahead, 'a.txt'), 'x\n');
  commit(ahead, 'work');
  // A branch kept by an older Zephyr after deleting its thread.
  git('branch', 'zephyr/kept');
  git('worktree', 'remove', ahead);

  expect(await invoke('git:sweep', repo, [used])).toEqual([
    {
      branch: 'zephyr/ahead',
      reason: '1 commit not merged',
    },
    {
      branch: 'zephyr/dirty',
      worktree: dirty,
      reason: 'uncommitted changes',
    },
  ]);
  expect(existsSync(used)).toBe(true);
  expect(existsSync(idle)).toBe(false);
  expect(
    git('branch', '--list', 'zephyr/*')
      .split('\n')
      .map((b) => b.trim()),
  ).toEqual(['zephyr/ahead', '+ zephyr/dirty', '+ zephyr/used']);

  await invoke(
    'git:remove',
    repo,
    { worktree: dirty, branch: 'zephyr/dirty' },
    true,
  );
  await invoke('git:remove', repo, { branch: 'zephyr/ahead' }, true);
  expect(existsSync(dirty)).toBe(false);
  expect(git('branch', '--list', 'zephyr/*')).toBe('+ zephyr/used');
  expect(await invoke('git:sweep', tmpdir(), [])).toEqual([]);
});
