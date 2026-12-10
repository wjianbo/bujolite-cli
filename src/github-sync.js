// Shared with the Expo client. I/O is supplied by each app.
const isDay = name => /^\d{4}-\d{2}(?:-\d{2})?\.txt$/.test(name);
const isCollection = name => /^collections\/[a-zA-Z0-9][a-zA-Z0-9 _-]{0,79}\.txt$/.test(name);
const isFuture = name => /^\d{4}-future\.txt$/.test(name);
const isFile = name => isDay(name) || isFuture(name) || isCollection(name);
const nestedPath = name => {if(isFuture(name))return name.slice(0,4)+'/future.txt';const m=/^(\d{4})-(\d{2})(?:-(\d{2}))?\.txt$/.exec(name);return m[1]+'/'+m[2]+'/'+(m[3]||'monthly')+'.txt';};
const normalize = text => text.replace(/\r\n/g, '\n').replace(/\n?$/, '\n').replace(/^\n$/, '');

function overlapsOverview(name, extra, upstream) {
  if (!/^\d{4}-\d{2}\.txt$/.test(name)) return false;
  const slots = text => [...text.matchAll(/^(0[1-9]|[12]\d|3[01]) /gm)].map(match => match[1]);
  const occupied = new Set(slots(upstream));
  return slots(extra).some(slot => occupied.has(slot));
}

// This reserved flat path makes older mobile and CLI engines reject the tree
// before any upload or download. The archive and existing sync schema stay put.
const futureFence = 'journal/0000-00.txt';
const futureFormat = 'bujolite-yearly-v1';
const SYNC_REVISION = 'head-retry-v2';
const MAX_SYNC_ATTEMPTS = 5;
// Equal jitter: keep a useful minimum wait while spreading competing clients.
const retryDelay = (attempt, random = Math.random) => {
  const ceiling = Math.min(4000, 500 * 2 ** (attempt - 1));
  return Math.floor(ceiling / 2 + random() * ceiling / 2);
};

async function syncJournal(store, repository, token, fetcher = fetch, resolution = null) {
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
        // Expo native fetch uses URLSession's default cache configuration.
        // Mutable metadata/refs must be revalidated, even inside one sync call.
        ...(method === 'GET' && (!path || path.startsWith('/git/ref/')) ? {
          'Cache-Control': 'no-cache, no-store, max-age=0', Pragma: 'no-cache',
        } : {}),
      },
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });
    if (!response.ok) {
      // Never retain response messages/errors: GitHub may echo user input.
      const stage = !path ? 'repository' : path.startsWith('/git/ref/') ? 'read-head' :
        path.startsWith('/git/refs/') ? 'update-ref' : path === '/git/trees' ? 'create-tree' :
        path === '/git/commits' ? 'create-commit' : path.startsWith('/git/commits/') ? 'read-commit' :
        path.startsWith('/git/trees/') ? 'read-tree' : 'read-blob';
      const status = response.status;
      const requestId = response.headers?.get?.('x-github-request-id');
      const diagnostic = {stage, status, category: status === 409 ? 'conflict' : status === 422 ? 'validation' : 'http',
        ...(/^[A-Fa-f0-9:]{1,100}$/.test(requestId ?? '') ? {requestId} : {})};
      const error = new Error('GitHub rejected request: HTTP ' + status + ' at ' + stage +
        (status === 409 ? ' (conflict).' : status === 422 ? ' (validation failed).' : '. Check repository/token permissions.'));
      error.diagnostic = diagnostic;
      throw error;
    }
    return raw ? response.text() : response.json();
  }

  return syncWithRepository(store, request, resolution);
}

// Each retry rebuilds the entire plan from the latest remote tree and the
// unchanged local snapshot. Never replay a stale commit or conflict resolution.
async function syncWithRepository(store, request, resolution = null) {
  const result = await syncPass(store, request, resolution);
  if (!result.futurePending || result.conflicts.length) return result;
  // First reconcile legacy and monthly snapshots using the regular conflict
  // rules. Import only once both sides agree on the inputs.
  const imported = await syncPass(store, request, null);
  return {
    ...imported,
    uploaded: result.uploaded + imported.uploaded,
    downloaded: result.downloaded + imported.downloaded,
    ...((result.diagnostics || imported.diagnostics) && {
      diagnostics: [...(result.diagnostics || []), ...(imported.diagnostics || [])],
    }),
  };
}

async function syncPass(store, request, resolution) {
  const diagnostics = [];
  let retryGuard;
  const accepted = new Map();
  for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt++) {
    try {
      const result = await syncAttempt(store, request, resolution, retryGuard, accepted);
      result.uploaded = accepted.size;
      if (diagnostics.length) result.diagnostics = diagnostics;
      return result;
    } catch (error) {
      const retry = error.retrySync === true && attempt < MAX_SYNC_ATTEMPTS;
      const delayMs = retry ? retryDelay(attempt) : 0;
      if (error.diagnostic) {
        const diagnostic = {...error.diagnostic, engine:SYNC_REVISION, attempt, retry, delayMs};
        diagnostics.push(diagnostic);
        console.warn('BujoLite sync diagnostic: ' + JSON.stringify(diagnostic));
      }
      if (!error.retrySync || attempt === MAX_SYNC_ATTEMPTS) {
        if (diagnostics.length) {
          error.diagnostics = diagnostics;
          if (error.retrySync) error.message += ' Concurrent updates persisted after ' + MAX_SYNC_ATTEMPTS + ' attempts. Retry sync.';
        }
        if (error.diagnostic) error.message += ' [' + SYNC_REVISION + '; attempt=' + attempt + ']';
        throw error;
      }
      retryGuard = error.assertSnapshots;
      await new Promise(resolve => setTimeout(resolve, delayMs));
      try { await retryGuard(); }
      catch (localError) { localError.diagnostics = diagnostics; throw localError; }
    }
  }
}

async function syncAttempt(store, request, resolution, retryGuard, accepted) {
  const repo = await request();
  if (repo.visibility !== 'private') throw new Error('Choose a private GitHub data repository.');
  const branch = encodeURIComponent(repo.default_branch);
  const ref = await request('/git/ref/heads/' + branch);
  const parent = ref.object.sha;
  const commit = await request('/git/commits/' + parent);
  const tree = await request('/git/trees/' + commit.tree.sha + '?recursive=1');
  if (tree.truncated) throw new Error('The GitHub data repository is too large to sync safely.');

  const remote = new Map();
  let fenceSha;
  for (const item of tree.tree) {
    if(isCollection(item.path)){
      if(item.type!=='blob'||!['100644','100755'].includes(item.mode))throw new Error('Unsupported collection file: '+item.path);
      remote.set(item.path,item.sha);continue;
    }
    if (!item.path.startsWith('journal/')) continue;
    if (item.path === futureFence) {
      if (item.type !== 'blob' || item.mode !== '100644') throw new Error('Invalid Yearly Log migration record.');
      fenceSha = item.sha;
      continue;
    }
    const path = item.path.slice('journal/'.length);
    const match=/^(\d{4})\/(\d{2})\/(monthly|\d{2})\.txt$/.exec(path);
    const future=/^(\d{4})\/future\.txt$/.exec(path);
    const name=future?future[1]+'-future.txt':match?match[1]+'-'+match[2]+(match[3]==='monthly'?'':'-'+match[3])+'.txt':path;
    if((isDay(name)&&!match)||(isFuture(name)&&!future))throw new Error('Remote journal uses legacy paths; migrate repository before syncing.');
    if (!isDay(name) && !isFuture(name)) continue;
    if (item.type !== 'blob' || !['100644', '100755'].includes(item.mode)) {
      throw new Error('Unsupported remote journal file: ' + name);
    }
    remote.set(name, item.sha);
  }
  const old = await store.readState();
  const key = repo.id + ':' + repo.default_branch;
  if (old && old.key !== key) throw new Error('This journal is already paired with another repository or branch.');
  const baseline = old?.days ?? {};
  // Persist pairing before any upload/download, including a lost first-sync response.
  if (!old) await store.writeState({key, days: baseline});
  const days = {...baseline};
  let archives;
  if (fenceSha) {
    const record = fenceSha === baseline[futureFence]?.sha ? baseline[futureFence].text :
      await request('/git/blobs/' + fenceSha, 'GET', undefined, true);
    const manifest = JSON.parse(record);
    const actual = [...remote].filter(([name]) => isFuture(name));
    if (manifest?.format !== futureFormat || !manifest.archives ||
        Object.keys(manifest.archives).length !== actual.length ||
        actual.some(([name, sha]) => manifest.archives[name] !== sha)) {
      throw new Error('Yearly Log archive changed. Restore the migration record and its original archive before syncing.');
    }
    archives = manifest.archives;
    days[futureFence] = {sha: fenceSha, text: record};
  } else if (baseline[futureFence]) {
    throw new Error('Yearly Log migration record is missing. Restore it before syncing.');
  }
  const files = new Set([...(await store.list()).filter(isFile), ...remote.keys(), ...Object.keys(baseline).filter(isFile)]);
  const futureFiles = [...files].filter(isFuture).sort();
  if (!archives) {
    for (const name of futureFiles) {
      for (let month = 1; month <= 12; month++) {
        files.add(name.slice(0, 4) + '-' + String(month).padStart(2, '0') + '.txt');
      }
    }
  }
  const uploads = [];
  const downloads = [];
  const conflicts = [];
  const details = [];
  let resolved = false;
  const snapshots = new Map();
  const renameTargets = new Map();
  // Chain validation and commit revalidation must use the same captured bytes.
  // Include valid referenced names even if they appeared after directory listing.
  for (const name of files) {
    const stored = await store.read(name);
    const deletion = store.deletion ? await store.deletion(name) : null;
    const target = store.renameTarget ? await store.renameTarget(name) : null;
    snapshots.set(name, {stored, deletion, target});
    if (target !== null) {
      renameTargets.set(name, target);
      if (isCollection(target)) files.add(target);
    }
  }
  if (retryGuard) await retryGuard();
  const renameDestinations = new Set(renameTargets.values());
  const blockedRenames = new Set();
  const deletedRenameChains = [];
  for (const [name, firstTarget] of renameTargets) {
    const chain = new Set([name]);
    let target = firstTarget;
    // Follow absent intermediate names only when their tombstone proves another
    // explicit rename. A missing target alone must never authorize source removal.
    while (isCollection(target) && !chain.has(target) &&
        snapshots.get(target).stored === null && renameTargets.has(target) &&
        snapshots.get(target).deletion !== null) {
      chain.add(target);
      target = renameTargets.get(target);
    }
    let deletedCycle = false;
    if (isCollection(target) && chain.has(target) && store.deletion) {
      deletedCycle = true;
      for (const name of chain) {
        if (snapshots.get(name).stored !== null || snapshots.get(name).deletion === null) deletedCycle = false;
      }
    }
    const valid = isCollection(target) && (!chain.has(target) || deletedCycle);
    const missing = valid && snapshots.get(target).stored === null;
    const deleted = missing && snapshots.get(target).deletion !== null;
    const collision = remote.has(name) && [...chain, target].some(n => n !== name && remote.has(n));
    if (valid && deleted && !collision) deletedRenameChains.push([...chain, target]);
    // A terminal explicit deletion cancels the rename dependency, not conflict
    // checks: each name still compares its tombstone and synced baseline below.
    if (!valid || (missing && !deleted) || collision) {
      for (const n of chain) blockedRenames.add(n);
      blockedRenames.add(target);
    }
  }
  async function assertLocalSnapshots() {
    for (const [name, snapshot] of snapshots) {
      if (await store.read(name) !== snapshot.stored ||
          (store.deletion && await store.deletion(name) !== snapshot.deletion) ||
          (store.renameTarget && await store.renameTarget(name) !== snapshot.target)) {
        throw new Error('Local file changed. Sync again.');
      }
    }
  }

  const futureContent = new Map();
  for (const name of [...files].sort()) {
    const {stored, deletion} = snapshots.get(name);
    // A confirmed upload is this call's new merge base, even though pending
    // downloads have not been applied locally. Keep raw snapshots for all I/O
    // guards; projected content must never mask an actual local edit.
    const receipt = accepted.get(name);
    const local = receipt ? receipt.text : stored === null ? null : normalize(stored);
    const sha = remote.get(name);
    const base = receipt ? (receipt.text === null ? undefined : {sha:null, text:receipt.text}) : baseline[name];
    const upstream = sha === undefined ? null : sha === base?.sha ? base.text :
      normalize(await request('/git/blobs/' + sha, 'GET', undefined, true));

    if (isFuture(name)) {
      if (archives && (resolution?.name === name ||
          (local !== null && local !== upstream && (upstream === null || local !== base?.text)))) {
        throw new Error('Local legacy Future Log has unimported changes. Keep a backup and reconcile them with the archived Future Log before syncing.');
      }
      if (upstream !== null) futureContent.set(name, upstream);
    }
    const conflict = () => {
      conflicts.push(name);
      details.push({name,local:receipt ? (stored === null ? null : normalize(stored)) : local,remote:upstream,remoteSha:sha??null,base:base?.text??null});
    };
    if (blockedRenames.has(name)) {
      // Keeping the source explicitly cancels the pending rename. Resolve the
      // destination separately afterwards; never confirm a blind source delete.
      if (!(renameTargets.has(name) && resolution?.name === name && resolution.text !== null)) {
        if (resolution?.name === name) throw new Error('Rename target is unsafe. Keep the source file before resolving the target.');
        conflict();
        continue;
      }
    }
    if(resolution && resolution.name===name){
      if(local!==resolution.local || upstream!==resolution.remote || (sha??null)!==resolution.remoteSha)throw new Error('Conflict changed. Sync again before resolving.');
      const text=resolution.text === null ? null : normalize(resolution.text);
      if (text === null && (!isCollection(name) || !store.remove)) throw new Error('Only collections support explicit deletion.');
      if(await store.read(name)!==stored)throw new Error('Local file changed. Sync again.');
      if(text!==upstream)uploads.push({name,text});
      if(text!==local)downloads.push({name,stored,text,sha:text===upstream?sha:null});
      resolved=true;
      continue;
    }
    // Do not recreate a confirmed upload deleted by a later remote commit.
    // Retain local bytes/intent and expose a real conflict instead.
    if (receipt && local !== null && upstream === null) { conflict(); continue; }
    if (local === upstream) {
      if (receipt && stored !== local) downloads.push({name,stored,text:local,sha:sha??null});
      if (sha !== undefined) days[name] = {sha, text: upstream};
      else if (isCollection(name)) delete days[name];
      continue;
    }
    // Explicit collection deletion, or a remote deletion of an unchanged synced collection.
    if (isCollection(name) && store.remove && local === null && upstream !== null && deletion !== null && base && base.text === upstream) {
      uploads.push({name,text:null});
      continue;
    }
    if (isCollection(name) && store.remove && upstream === null && base && local === base.text && deletion === null && !renameDestinations.has(name)) {
      downloads.push({name,stored,text:null,sha:null});
      continue;
    }
    if (isCollection(name) && local === null && upstream !== null && deletion !== null) {
      conflicts.push(name);
      details.push({name,local,remote:upstream,remoteSha:sha??null,base:base?.text??null});
      continue;
    }
    // A live file with deletion or rename intent is an explicit creation/recreation.
    if (isCollection(name) && local !== null && (deletion !== null || renameDestinations.has(name)) && upstream === null) {
      uploads.push({name, text: local});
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
      const alreadyIncluded = remoteExtra.startsWith(extra) || remoteExtra.includes('\n' + extra);
      if (!alreadyIncluded && overlapsOverview(name, extra, upstream)) {
        conflict();
        continue;
      }
      const text = alreadyIncluded ? upstream : upstream + extra;
      if (text !== upstream) uploads.push({name, text});
      downloads.push({name, stored, text, sha: text === upstream ? sha : null});
      continue;
    }
    conflicts.push(name);
    details.push({name,local,remote:upstream,remoteSha:sha??null,base:base?.text??null});
  }
  if(resolution&&!resolved)throw new Error('Conflict no longer exists. Sync again.');

  let futurePending = !archives && futureFiles.length > 0;
  let fenceText;
  if (futurePending && !conflicts.length && !uploads.length && !downloads.length) {
    // Publish the canonical entries and the old-client fence in one
    // non-forced commit. A lost response/restart observes the fence and
    // follows ordinary snapshot-guarded downloads without reimporting.
    for (const [name, text] of futureContent) {
      const additions = new Map();
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const match = /^(0[1-9]|1[0-2]) ([^\r]+)$/.exec(line);
        if (!match) throw new Error('Invalid legacy Future Log row in ' + name + '. Correct the archive before importing.');
        const month = name.slice(0, 4) + '-' + match[1] + '.txt';
        additions.set(month, (additions.get(month) ?? '') + '-- ' + match[2] + '\n');
      }
      for (const [month, appended] of additions) {
        const stored = snapshots.get(month).stored;
        const sha = remote.get(month);
        const current = sha === undefined ? '' : await request('/git/blobs/' + sha, 'GET', undefined, true);
        const text = current + (current && !current.endsWith('\n') ? '\n' : '') + appended;
        uploads.push({name: month, text});
        downloads.push({name: month, stored, text, sha: null});
      }
    }
    const archiveShas = Object.fromEntries(futureFiles.filter(name => remote.has(name)).map(name => [name, remote.get(name)]));
    if (Object.keys(archiveShas).length) fenceText = JSON.stringify({format: futureFormat, archives: archiveShas}) + '\n';
    futurePending = false;
  }

  let expectedHead = parent;
  if (uploads.length || fenceText) {
    await assertLocalSnapshots();
    const nextTree = await request('/git/trees', 'POST', {
      base_tree: commit.tree.sha,
      tree: [
        ...uploads.map(({name, text}) => ({
          path: isCollection(name) ? name : 'journal/' + nestedPath(name), type: 'blob', mode: '100644', ...(text === null ? {sha:null} : {content:text}),
        })),
        ...(fenceText ? [{path: futureFence, type: 'blob', mode: '100644', content: fenceText}] : []),
      ],
    });
    const next = await request('/git/commits', 'POST', {
      message: fenceText ? 'Import BujoLite Future Log into monthly logs' : 'Sync BujoLite journal', tree: nextTree.sha, parents: [parent],
    });
    await assertLocalSnapshots();
    try {
      await request('/git/refs/heads/' + branch, 'PATCH', {sha: next.sha, force: false});
    } catch (error) {
      // Only ref rejection + proven HEAD movement is recoverable. An empty
      // repository, invalid tree, denied write or ambiguous network failure is not.
      if ([409, 422].includes(error.diagnostic?.status) || error.diagnostic?.category === 'ssh-rejected') {
        const latest = await request('/git/ref/heads/' + branch);
        error.diagnostic.headChanged = latest.object.sha !== parent;
        if (latest.object.sha !== parent && !resolution) {
          await assertLocalSnapshots();
          error.retrySync = true;
          error.assertSnapshots = assertLocalSnapshots;
        }
      }
      throw error;
    }
    expectedHead = next.sha;
    if (fenceText) days[futureFence] = {sha: null, text: fenceText};
    for (const {name,text} of uploads) accepted.set(name, {text: text === null ? null : normalize(text)});
    for (const {name, text} of uploads) { if(text===null) delete days[name]; else days[name] = {sha: null, text: normalize(text)}; }
  }

  // Downloads (including removals) must still describe the current remote head.
  // A remote edit immediately after our own upload must also stop removals.
  if (downloads.length) {
    const latest = await request('/git/ref/heads/' + branch);
    if (latest.object.sha !== expectedHead) {
      const error = new Error('Remote changed at verify-head. Sync again.');
      error.diagnostic = {stage:'verify-head', category:'head-changed', headChanged:true};
      // No local download/removal has happened. Confirmed uploads are retained
      // as in-memory merge bases, so re-planning cannot replay their additions.
      if (!resolution) {
        await assertLocalSnapshots();
        error.retrySync = true;
        error.assertSnapshots = assertLocalSnapshots;
      }
      throw error;
    }
  }
  for (const {name, stored, text, sha} of downloads) {
    if (await store.read(name) !== stored) {
      if (!isCollection(name)) delete days[name];
      conflicts.push(name);
      details.push({name,local:await store.read(name),remote:text,remoteSha:sha??null,base:baseline[name]?.text??null});
      continue;
    }
    if(text===null) { await store.remove(name); delete days[name]; }
    else { await store.write(name, text); days[name] = {sha, text: normalize(text)}; }
  }
  await store.writeState({key, days});
  // Keep the path to a deleted terminal intact while a source edit conflict is
  // unresolved, including after restart. Otherwise retry would see an unsafe
  // missing intermediate and could no longer confirm the original deletion.
  const retainedIntent = new Set();
  for (const chain of deletedRenameChains) {
    if (resolution?.name === chain[0] && resolution.text !== null) continue;
    if (chain.some(name => conflicts.includes(name))) for (const name of chain) retainedIntent.add(name);
  }
  if(store.clearDeletion) for(const name of files) if(isCollection(name) && !retainedIntent.has(name) && !conflicts.includes(name) && (await store.read(name)!==null || !remote.has(name) || uploads.some(u=>u.name===name&&u.text===null))) await store.clearDeletion(name);
  return {uploaded: uploads.length, downloaded: downloads.length, conflicts, details, ...(futurePending ? {futurePending} : {})};
}

module.exports = {syncJournal, syncWithRepository, retryDelay, isDay, isFuture, isCollection, nestedPath, normalize};
