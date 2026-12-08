// Node filesystem adapter for the mobile journal contract. Called under the CLI lock.
async function createJournalStore(root, metadata = '.github-sync-state.json') {
  // Embedded builds already have these predicates; standalone tests load the engine.
  const engine = typeof isDay === 'function' ? {isDay, isFuture, isCollection, nestedPath, normalize} : require('./github-sync');
  const {isDay: day, isFuture: future, isCollection: collection, nestedPath: nested, normalize: normalized} = engine;
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const physical = name => {
    if (collection(name)) return path.join(root, name);
    if (!day(name) && !future(name)) throw new Error('Invalid journal filename: ' + name);
    return path.join(root, nested(name));
  };
  async function readFile(file) {
    try { return await fs.readFile(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function writeFile(file, text) {
    await fs.mkdir(path.dirname(file), {recursive: true});
    const temporary = await fs.mkdtemp(path.join(path.dirname(file), '.sync-'));
    try {
      const pending = path.join(temporary, 'pending');
      await fs.writeFile(pending, text, {mode: 0o600});
      await fs.rename(pending, file);
    } finally { await fs.rm(temporary, {recursive: true, force: true}); }
  }
  await fs.mkdir(root, {recursive: true});
  // A hard link publishes the complete original without overwriting a destination.
  for (const name of await fs.readdir(root)) {
    if (!day(name)) continue;
    const source = path.join(root, name), target = physical(name);
    await fs.mkdir(path.dirname(target), {recursive: true});
    try { await fs.link(source, target); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!(await fs.readFile(source)).equals(await fs.readFile(target)))
      throw new Error('Conflicting legacy journal: ' + name);
    await fs.unlink(source);
  }
  async function entries(directory) {
    try { return await fs.readdir(directory, {withFileTypes: true}); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  return {
    async list() {
      const names = [];
      for (const year of await entries(root)) if (year.isDirectory() && /^\d{4}$/.test(year.name)) {
        const yearEntries = await entries(path.join(root, year.name));
        if (yearEntries.some(file => file.isFile() && file.name === 'future.txt')) names.push(year.name + '-future.txt');
        for (const month of yearEntries) if (month.isDirectory() && /^\d{2}$/.test(month.name)) {
          for (const file of await entries(path.join(root, year.name, month.name))) {
            if (!file.isFile()) continue;
            if (file.name === 'monthly.txt') names.push(year.name + '-' + month.name + '.txt');
            else if (/^\d{2}\.txt$/.test(file.name)) names.push(year.name + '-' + month.name + '-' + file.name);
          }
        }
      }
      for (const file of await entries(path.join(root, 'collections'))) {
        if (!file.isFile()) continue;
        const name = 'collections/' + file.name.replace(/\.(deleted|renamed)$/, '');
        if (collection(name)) names.push(name);
      }
      return [...new Set(names)];
    },
    read: name => readFile(physical(name)),
    write: (name, text) => writeFile(physical(name), text),
    remove: name => fs.rm(physical(name), {force: true}),
    renameTarget: name => readFile(physical(name) + '.renamed'),
    async deletion(name) {
      const text = await readFile(physical(name) + '.deleted');
      return text === null ? null : normalized(text);
    },
    async clearDeletion(name) {
      await fs.rm(physical(name) + '.renamed', {force: true});
      await fs.rm(physical(name) + '.deleted', {force: true});
    },
    async readState() {
      // Transport identities differ. A root must not silently establish a second
      // history that can upload another repository's files or deletion intent.
      const alternate = metadata === '.github-sync-state.json'
        ? '.github-ssh-sync-state.json' : '.github-sync-state.json';
      if (await readFile(path.join(root, alternate)) !== null)
        throw new Error('This journal is paired with another sync transport. Use a fresh BUJOLITE_DIR.');
      const text = await readFile(path.join(root, metadata));
      return text === null ? null : JSON.parse(text);
    },
    writeState: state => writeFile(path.join(root, metadata), JSON.stringify(state)),
  };
}
module.exports.createJournalStore = createJournalStore;
