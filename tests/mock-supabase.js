/* Dev only: an in-memory stand-in for Supabase so the app can be clicked through without a project.
   Use: temporarily make app/config.js load this instead of the real config. Never deploy it. */
(function () {
  var db = { people: [], partners: [], parent_child: [] }, files = {}, cb = null;
  var session = { user: { id: 'u1', email: 'test@example.com' } };
  window.__mockdb = db; window.__mockfiles = files;
  function res(data) { return Promise.resolve({ data: data, error: null }); }
  function keyOf(t, r) { return t === 'people' ? r.id : t === 'partners' ? r.a + '-' + r.b : r.parent + '-' + r.child; }
  function from(t) {
    return {
      select: function () { return res(JSON.parse(JSON.stringify(db[t]))); },
      upsert: function (rows, o) {
        rows.forEach(function (r) {
          var i = db[t].findIndex(function (x) { return keyOf(t, x) === keyOf(t, r); });
          if (i < 0) db[t].push(Object.assign({}, r)); else if (!(o && o.ignoreDuplicates)) db[t][i] = Object.assign({}, r);
        });
        return res(null);
      },
      update: function (f) {
        return { eq: function (c, v) { db[t].forEach(function (x) { if (x[c] === v) Object.assign(x, f); }); return res(null); } };
      },
      delete: function () {
        return {
          match: function (m) { db[t] = db[t].filter(function (x) { return !Object.keys(m).every(function (k) { return x[k] === m[k]; }); }); return res(null); },
          in: function (c, v) {
            db[t] = db[t].filter(function (x) { return v.indexOf(x[c]) < 0; });
            if (t === 'people') ['partners', 'parent_child'].forEach(function (lt) {
              db[lt] = db[lt].filter(function (x) { return !Object.keys(x).some(function (k) { return v.indexOf(x[k]) >= 0; }); });
            });
            return res(null);
          }
        };
      }
    };
  }
  window.supabase = {
    createClient: function () {
      return {
        from: from,
        auth: {
          onAuthStateChange: function (f) { cb = f; setTimeout(function () { f('INITIAL_SESSION', session); }, 50); },
          signOut: function () { session = null; setTimeout(function () { cb('SIGNED_OUT', null); }, 0); return res(null); },
          signInWithOtp: function () { return res({}); },
          verifyOtp: function () { session = { user: { id: 'u1', email: 'test@example.com' } }; setTimeout(function () { cb('SIGNED_IN', session); }, 0); return res({}); }
        },
        storage: {
          from: function () {
            return {
              upload: function (p, b) { files[p] = b; return res({ path: p }); },
              remove: function (ps) { ps.forEach(function (p) { delete files[p]; }); return res(null); },
              createSignedUrl: function (p) { return res({ signedUrl: URL.createObjectURL(files[p]) }); }
            };
          }
        }
      };
    }
  };
  window.FAMTREE_CONFIG = { url: 'https://mock.invalid', key: 'mock' };
})();
