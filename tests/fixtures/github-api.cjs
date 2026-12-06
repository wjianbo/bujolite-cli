const assert = require('node:assert/strict');
function repository(initial = {}) {
  let serial = 0, head;
  const trees = new Map(), commits = new Map(), blobs = new Map(), calls = [];
  const id = () => 'synthetic-' + ++serial;
  function blob(text) { const sha = id(); blobs.set(sha, text); return sha; }
  function commit(tree, parent) {
    const treeSha = id(); trees.set(treeSha, new Map(tree));
    const sha = id(); commits.set(sha, {tree: {sha: treeSha}, parents: [parent]}); return sha;
  }
  head = commit(new Map(Object.entries(initial).map(([p,t]) => [p,blob(t)])), null);
  const api = {
    calls, hook: null,
    get head() { return head; },
    get files() { return new Map([...trees.get(commits.get(head).tree.sha)].map(([p,s]) => [p,blobs.get(s)])); },
    edit(path, text) {
      const tree = new Map(trees.get(commits.get(head).tree.sha));
      if (text === null) tree.delete(path); else tree.set(path, blob(text));
      head = commit(tree, head);
    },
    async fetcher(url, options) {
      const route = url.replace('https://api.github.com/repos/test/disposable', '');
      const body = options.body ? JSON.parse(options.body) : undefined;
      const call = {route, method:options.method, body}; calls.push(call);
      await api.hook?.('before', call);
      let result;
      if (route === '') result = {id:7, visibility:'private', default_branch:'main'};
      else if (route === '/git/ref/heads/main') result = {object:{sha:head}};
      else if (route.startsWith('/git/commits/')) result = commits.get(route.slice(13));
      else if (route.startsWith('/git/trees/')) result = {truncated:false,tree:[...trees.get(route.slice(11).split('?')[0])].map(([path,sha]) => ({path,sha,type:'blob',mode:'100644'}))};
      else if (route.startsWith('/git/blobs/')) {
        return {ok:true,text:async()=>blobs.get(route.slice(11))};
      } else if (route === '/git/trees') {
        const tree = new Map(trees.get(body.base_tree));
        for (const item of body.tree) {
          if (item.sha === null) tree.delete(item.path); else tree.set(item.path, blob(item.content));
        }
        const sha = id(); trees.set(sha, tree); result = {sha};
      } else if (route === '/git/commits') {
        const sha = id(); commits.set(sha, {tree:{sha:body.tree},parents:body.parents}); result = {sha};
      } else if (route === '/git/refs/heads/main') {
        assert.equal(body.force, false);
        if (commits.get(body.sha).parents[0] !== head) return {ok:false,status:422};
        head = body.sha; result = {};
      } else throw Error('Unexpected ' + route);
      await api.hook?.('after', call);
      return {ok:true,json:async()=>result};
    },
  };
  return api;
}
module.exports = {repository};
