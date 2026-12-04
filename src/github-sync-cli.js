const fs = require('node:fs/promises');

async function main() {
  const root = process.argv[1];
  const repository = process.env.BUJOLITE_GITHUB_REPO || '';
  const token = process.env.BUJOLITE_GITHUB_TOKEN || '';
  const ssh = process.env.BUJOLITE_GITHUB_SSH || '';
  if (!ssh && (!repository || !token)) throw new Error('Set BUJOLITE_GITHUB_SSH, or BUJOLITE_GITHUB_REPO and BUJOLITE_GITHUB_TOKEN.');
  await fs.mkdir(root, {recursive: true});
  const metadata = ssh ? '.github-ssh-sync-state.json' : '.github-sync-state.json';
  const store = await createJournalStore(root, metadata);
  const result = ssh ? await syncOverSsh(store, ssh) : await syncJournal(store, repository, token);
  console.log('Uploaded %d, downloaded %d.', result.uploaded, result.downloaded);
  if (result.conflicts.length) {
    console.error('Both versions kept for: ' + result.conflicts.join(', '));
    process.exitCode = 2;
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
