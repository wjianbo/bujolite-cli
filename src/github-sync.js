// Shared with the Expo client. I/O is supplied by each app.
const isDay = name => /^\d{4}-\d{2}-\d{2}\.txt$/.test(name);
const normalize = text => text.replace(/\r\n/g, '\n').replace(/\n?$/, '\n').replace(/^\n$/, '');

async function syncJournal(store, repository, token, fetcher = fetch) {
  repository = repository.trim();
  token = token.trim();
  if (!/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repository) || /\/\.{1,2}$/.test(repository) || !token) {
    throw new Error('Enter a GitHub owner/repository and access token.');
  }
  async function request(path = '', method = 'GET', body, raw = false) {
    const response = await fetcher('https://api.github.com/repos/' + repository + path, {
      method,
      headers: {
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });
    if (!response.ok) {
      if (response.status === 409 || response.status === 422) {
        throw new Error('GitHub rejected the update. Check that the data repository is initialized and retry sync.');
      }
      throw new Error('GitHub returned HTTP ' + response.status + '. Check the repository and token permissions.');
    }
    return raw ? response.text() : response.json();
  }

  return syncWithRepository(store, request);
}

async function syncWithRepository(store, request) {
  const repo = await request();
  if (repo.visibility !== 'private') throw new Error('Choose a private GitHub data repository.');
  const branch = encodeURIComponent(repo.default_branch);
  const ref = await request('/git/ref/heads/' + branch);
  const parent = ref.object.sha;
  const commit = await request('/git/commits/' + parent);
  const tree = await request('/git/trees/' + commit.tree.sha + '?recursive=1');
  if (tree.truncated) throw new Error('The GitHub data repository is too large to sync safely.');

  const remote = new Map();
  for (const item of tree.tree) {
    if (!item.path.startsWith('journal/')) continue;
    const name = item.path.slice('journal/'.length);
    if (!isDay(name)) continue;
    if (item.type !== 'blob' || !['100644', '100755'].includes(item.mode)) {
      throw new Error('Unsupported remote journal file: ' + name);
    }
    remote.set(name, item.sha);
  }
  const old = await store.readState();
  const key = repo.id + ':' + repo.default_branch;
  if (old && old.key !== key) throw new Error('This journal is already paired with another repository or branch.');
  const baseline = old?.days ?? {};
  const days = {...baseline};
  const files = new Set([...(await store.list()).filter(isDay), ...remote.keys(), ...Object.keys(baseline).filter(isDay)]);
  const uploads = [];
  const downloads = [];
  const conflicts = [];

  for (const name of [...files].sort()) {
    const stored = await store.read(name);
    const local = stored === null ? null : normalize(stored);
    const sha = remote.get(name);
    const base = baseline[name];
    const upstream = sha === undefined ? null : sha === base?.sha ? base.text :
      normalize(await request('/git/blobs/' + sha, 'GET', undefined, true));

    if (local === upstream) {
      if (sha !== undefined) days[name] = {sha, text: upstream};
      continue;
    }
    // Missing files are never interpreted as requests to delete journal history.
    if (upstream !== null && (local === null || local === base?.text)) {
      downloads.push({name, stored, text: upstream, sha});
      continue;
    }
    if (local !== null && (!base && upstream === null || upstream !== null && upstream === base?.text)) {
      uploads.push({name, text: local});
      continue;
    }
    // Independent additions at the end of a previously synced day can be combined.
    if (base && local !== null && upstream !== null &&
        local.startsWith(base.text) && upstream.startsWith(base.text)) {
      const extra = local.slice(base.text.length);
      const remoteExtra = upstream.slice(base.text.length);
      const alreadyIncluded = remoteExtra === extra || remoteExtra.endsWith('\n' + extra);
      const text = alreadyIncluded ? upstream : upstream + extra;
      if (text !== upstream) uploads.push({name, text});
      downloads.push({name, stored, text, sha: text === upstream ? sha : null});
      continue;
    }
    conflicts.push(name);
  }

  if (uploads.length) {
    const nextTree = await request('/git/trees', 'POST', {
      base_tree: commit.tree.sha,
      tree: uploads.map(({name, text}) => ({
        path: 'journal/' + name, type: 'blob', mode: '100644', content: text,
      })),
    });
    const next = await request('/git/commits', 'POST', {
      message: 'Sync BujoLite journal', tree: nextTree.sha, parents: [parent],
    });
    await request('/git/refs/heads/' + branch, 'PATCH', {sha: next.sha, force: false});
    for (const {name, text} of uploads) days[name] = {sha: null, text};
  }

  for (const {name, stored, text, sha} of downloads) {
    if (await store.read(name) !== stored) {
      delete days[name];
      conflicts.push(name);
      continue;
    }
    await store.write(name, text);
    days[name] = {sha, text};
  }
  await store.writeState({key, days});
  return {uploaded: uploads.length, downloaded: downloads.length, conflicts};
}

module.exports = {syncJournal, syncWithRepository};
