const {execFileSync} = require('node:child_process');
const {tmpdir} = require('node:os');

async function syncOverSsh(store, remote) {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const merge = typeof syncWithRepository === 'function' ? syncWithRepository : require('./github-sync').syncWithRepository;
  const match = /^git@github\.com:([a-z\d-]+\/[a-z\d_.-]+)\.git$/i.exec(remote);
  if (!match || /\/\.{1,2}$/.test(match[1])) {
    throw new Error('Use git@github.com:owner/private-journal.git for SSH sync.');
  }
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'bujolite-git-'));
  function git(...args) {
    return execFileSync('git', args, {
      env: {...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: (process.env.GIT_SSH_COMMAND || 'ssh') + ' -oBatchMode=yes'},
      cwd: directory, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  try {
    git('clone', '--quiet', '--depth=1', '--no-checkout', '--', remote, '.');
    const branch = git('symbolic-ref', '--short', 'HEAD').trim();
    let parent = git('rev-parse', 'HEAD').trim();
    git('read-tree', parent);

    // Adapt the Git object operations used by the shared journal merge.
    return await merge(store, async (endpoint = '', method = 'GET', body) => {
      if (!endpoint) {
        // SSH does not expose repository visibility. The user configures a private repo.
        return {id: 'ssh:' + match[1].toLowerCase(), default_branch: branch, visibility: 'private'};
      }
      if (method === 'GET' && endpoint.startsWith('/git/ref/')) {
        // Revalidate against the actual remote, including after our own push.
        // The clone's HEAD is only a snapshot and cannot detect a later edit.
        const ref = git('ls-remote', 'origin', 'refs/heads/' + branch).trim().split(/\s+/)[0];
        if (!/^[a-f0-9]{40}$/.test(ref)) throw new Error('Remote branch changed. Sync again.');
        return {object: {sha: ref}};
      }
      if (method === 'GET' && endpoint.startsWith('/git/commits/')) {
        const requested = endpoint.slice('/git/commits/'.length);
        if (requested !== parent) {
          if (!/^[a-f0-9]{40}$/.test(requested)) throw new Error('Remote changed. Sync again.');
          git('fetch', '--quiet', '--depth=1', 'origin', requested);
          parent = requested;
          git('read-tree', parent);
        }
        return {tree: {sha: parent}};
      }
      if (method === 'GET' && endpoint.startsWith('/git/trees/')) {
        return {tree: git('ls-tree', '-rz', parent).split('\0').filter(Boolean).map(entry => {
          const tab = entry.indexOf('\t');
          const [mode, type, sha] = entry.slice(0, tab).split(' ');
          return {mode, type, sha, path: entry.slice(tab + 1)};
        })};
      }
      if (endpoint.startsWith('/git/blobs/')) return git('cat-file', 'blob', endpoint.split('/').pop());
      if (endpoint === '/git/trees') {
        for (const item of body.tree) {
          if (item.sha === null) {
            git('update-index', '--force-remove', '--', item.path);
            continue;
          }
          const pending = path.join(directory, 'journal-entry');
          await fs.writeFile(pending, item.content);
          const sha = git('hash-object', '-w', '--', pending).trim();
          git('update-index', '--add', '--cacheinfo', item.mode, sha, item.path);
        }
        return {sha: git('write-tree').trim()};
      }
      if (endpoint === '/git/commits') {
        return {sha: git('commit-tree', body.tree, '-p', parent, '-m', body.message).trim()};
      }
      if (method === 'PATCH' && endpoint.startsWith('/git/refs/')) {
        try {
          git('push', '--quiet', 'origin', body.sha + ':refs/heads/' + branch);
        } catch {
          // Do not leak remote URLs or server output. The shared engine will
          // verify actual remote HEAD movement before considering a retry.
          const error = new Error('Git push rejected at update-ref.');
          error.diagnostic = {stage:'update-ref', category:'ssh-rejected'};
          throw error;
        }
        return;
      }
      throw new Error('Unsupported Git operation.');
    });
  } catch (error) {
    if (error.stderr) throw new Error(error.stderr.trim());
    throw error;
  } finally {
    await fs.rm(directory, {recursive: true, force: true});
  }
}

module.exports.syncOverSsh = syncOverSsh;
