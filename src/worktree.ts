import { ipcMain } from 'electron';
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { baseOf, creating, git, ownWorktree, removeWork, shell } from './agent';
import type { FileChange, Leftover } from './agent-types';

function owned(cwd: string, worktree: string) {
  if (!ownWorktree(cwd, worktree))
    throw new Error('Only worktrees Zephyr created can be reviewed');
}

// Where the worktree's branch left the branch it merges into.
async function forkPoint(cwd: string, worktree: string) {
  const branch = await git(worktree, 'branch', '--show-current');
  const base = await baseOf(cwd, branch);
  // HEAD alone would be the worktree's own, so the workspace's is resolved first.
  const ref = base === 'HEAD' ? await git(cwd, 'rev-parse', 'HEAD') : base;
  return git(worktree, 'merge-base', 'HEAD', ref);
}

// Without renames a file's two paths match, so the header splits in half even when the path has spaces.
function parseDiff(text: string) {
  const files: FileChange[] = [];
  let file: FileChange | undefined;
  let hunk: FileChange['hunks'][number] | undefined;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const paths = line.slice('diff --git '.length);
      file = {
        path: paths.slice(2, 2 + (paths.length - 5) / 2),
        status: 'modified',
        binary: false,
        hunks: [],
      };
      files.push(file);
      hunk = undefined;
    } else if (!file) continue;
    else if (hunk && /^[ +\-\\]/.test(line)) hunk.lines.push(line);
    else if (line.startsWith('@@')) {
      const [, oldStart, newStart] = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)!;
      hunk = { oldStart: +oldStart, newStart: +newStart, lines: [] };
      file.hunks.push(hunk);
    } else if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('Binary files')) file.binary = true;
  }
  return files;
}

export function registerWorktreeIpc() {
  ipcMain.handle('git:changes', async (_, cwd: string, worktree: string) => {
    owned(cwd, worktree);
    const base = await forkPoint(cwd, worktree);
    // A throwaway index stages everything, untracked files too, as the merge's `add -A` will, leaving the worktree's own index alone.
    const dir = await mkdtemp(path.join(os.tmpdir(), 'zephyr-index-'));
    const index = path.join(dir, 'index');
    const run = (...args: string[]) =>
      promisify(execFile)('git', ['-C', worktree, ...args], {
        env: { ...process.env, GIT_INDEX_FILE: index },
        maxBuffer: 256 * 1024 * 1024,
      });
    try {
      // Copied rather than read from HEAD so its stat cache spares `add -A` rehashing every tracked file.
      await copyFile(
        path.resolve(
          worktree,
          await git(worktree, 'rev-parse', '--git-path', 'index'),
        ),
        index,
      );
      await run('add', '-A');
      const { stdout } = await run(
        '-c',
        'core.quotePath=false',
        'diff',
        '--cached',
        '--no-renames',
        '--no-color',
        '--no-ext-diff',
        base,
      );
      return parseDiff(stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  ipcMain.handle(
    'git:discard',
    async (_, cwd: string, worktree: string, file: string) => {
      owned(cwd, worktree);
      const full = path.resolve(worktree, file);
      if (!full.startsWith(worktree + path.sep))
        throw new Error('Only files inside the worktree can be discarded');
      const base = await forkPoint(cwd, worktree);
      const tracked = await git(worktree, 'cat-file', '-e', `${base}:${file}`)
        .then(() => true)
        .catch(() => false);
      // Literal so a name like `*.ts` can't match other files.
      if (tracked)
        await git(
          worktree,
          '--literal-pathspecs',
          'checkout',
          base,
          '--',
          file,
        );
      else {
        await git(
          worktree,
          '--literal-pathspecs',
          'rm',
          '-q',
          '--cached',
          '--ignore-unmatch',
          '--',
          file,
        );
        await rm(full, { force: true });
      }
    },
  );

  ipcMain.handle(
    'git:test',
    (_, cwd: string, worktree: string, command: string) => {
      owned(cwd, worktree);
      return shell(command, worktree, 60);
    },
  );

  ipcMain.handle(
    'git:remove',
    (
      _,
      cwd: string,
      target: { worktree?: string; branch?: string },
      discard: boolean,
    ) => removeWork(cwd, target, discard),
  );

  ipcMain.handle('git:sweep', async (_, cwd: string, inUse: string[]) => {
    const repo = await git(cwd, 'rev-parse', '--git-dir').catch(() => '');
    if (!repo) return [];
    // Forgets worktrees whose folders were deleted by hand.
    await git(cwd, 'worktree', 'prune');
    const trees = new Map(
      (await git(cwd, 'worktree', 'list', '--porcelain'))
        .split('\n\n')
        .flatMap((block) => {
          const tree = /^worktree (.*)$/m.exec(block)?.[1];
          const branch = /^branch refs\/heads\/(.*)$/m.exec(block)?.[1];
          return tree && branch ? [[branch, tree] as const] : [];
        }),
    );
    const branches = (
      await git(
        cwd,
        'for-each-ref',
        '--format=%(refname:short)',
        'refs/heads/zephyr/',
      )
    )
      .split('\n')
      .filter(Boolean);
    const left: Leftover[] = [];
    for (const branch of branches) {
      const worktree = trees.get(branch);
      // Worktrees made outside Zephyr, or in use by a thread, aren't stale.
      if (
        worktree &&
        (!ownWorktree(cwd, worktree) ||
          inUse.includes(worktree) ||
          creating.has(worktree))
      )
        continue;
      await removeWork(cwd, { worktree, branch }, false).catch((err: Error) =>
        left.push({
          branch,
          worktree,
          reason: err.message.replace(/^.*has unmerged work: /, ''),
        }),
      );
    }
    return left;
  });
}
