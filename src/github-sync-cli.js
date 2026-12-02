const fs = require('node:fs/promises');
const path = require('node:path');

async function main() {
  const root = process.argv[1];
  const repository = process.env.BUJOLITE_GITHUB_REPO || '';
  const token = process.env.BUJOLITE_GITHUB_TOKEN || '';
  const ssh = process.env.BUJOLITE_GITHUB_SSH || '';
  if (!ssh && (!repository || !token)) throw new Error('Set BUJOLITE_GITHUB_SSH, or BUJOLITE_GITHUB_REPO and BUJOLITE_GITHUB_TOKEN.');
  await fs.mkdir(root, {recursive: true});
  const metadata = ssh ? '.github-ssh-sync-state.json' : '.github-sync-state.json';
  async function read(name) {
    try {
      return await fs.readFile(path.join(root, name), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  async function write(name, text) {
    const temporary = await fs.mkdtemp(path.join(root, '.sync-'));
    try {
      const pending = path.join(temporary, name);
      await fs.writeFile(pending, text, {mode: 0o600});
      await fs.rename(pending, path.join(root, name));
    } finally {
      await fs.rm(temporary, {recursive: true, force: true});
    }
  }
  const store = {
    list: () => fs.readdir(root),
    read, write,
    async readState() {
      const text = await read(metadata);
      return text === null ? null : JSON.parse(text);
    },
    writeState: state => write(metadata, JSON.stringify(state)),
  };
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
