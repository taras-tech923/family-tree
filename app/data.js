/* Pure data logic for the family tree: no DOM, no network. Tested by tests/data.test.js.
   In-app shape S = {people:[{id,name,g,gen,years,bio,photo}], partners:[[a,b]], pc:[[parent,child]]}
   DB rows      = people(id,name,gender,gen,years,bio,photo_path), partners(a,b), parent_child(parent,child) */
(function (root) {
  'use strict';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ids are made on the device so two phones can add people offline without clashing:
     milliseconds * 1000 + random 0..999, still far below 2^53 */
  function newId(now, rnd) { return Math.floor(now) * 1000 + Math.floor(rnd * 1000); }

  function num(a, b) { return a - b; }

  function personRow(p) {
    return { id: p.id, name: p.name, gender: p.g || '', gen: p.gen | 0, years: p.years || '', bio: p.bio || '', photo_path: p.photo || '' };
  }

  function toRows(S) {
    return {
      people: S.people.map(personRow),
      partners: S.partners.map(function (e) { return { a: Math.min(e[0], e[1]), b: Math.max(e[0], e[1]) }; }),
      parent_child: S.pc.map(function (e) { return { parent: e[0], child: e[1] }; })
    };
  }

  /* rows come back from the server in any order; the layout draws people in insertion order,
     and ids grow with time, so sorting by id restores it */
  function fromRows(people, partners, pc) {
    return {
      people: (people || []).map(function (r) {
        return { id: Number(r.id), name: r.name, g: r.gender || '', gen: r.gen | 0, years: r.years || '', bio: r.bio || '', photo: r.photo_path || '' };
      }).sort(function (x, y) { return x.id - y.id; }),
      partners: (partners || []).map(function (r) { return [Number(r.a), Number(r.b)]; })
        .sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; }),
      pc: (pc || []).map(function (r) { return [Number(r.parent), Number(r.child)]; })
        .sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; })
    };
  }

  function isLocalPhoto(s) { return typeof s === 'string' && s.indexOf('data:') === 0; }

  /* What must be sent to the server to turn snapshot `a` (last synced) into `b` (current). */
  function diff(a, b) {
    a = a || { people: [], partners: [], pc: [] };
    var A = toRows(a), B = toRows(b);
    var out = { upsert: [], update: [], del: [], addPartners: [], delPartners: [], addPc: [], delPc: [], orphanPhotos: [] };
    var am = {}, bm = {};
    A.people.forEach(function (r) { am[r.id] = r; });
    B.people.forEach(function (r) { bm[r.id] = r; });
    /* new people are inserted whole; existing ones send only the fields this device changed,
       so another device's edit to a different field is not overwritten with a stale value */
    B.people.forEach(function (r) {
      var o = am[r.id];
      if (!o) { out.upsert.push(r); return; }
      var f = {}, n = 0;
      Object.keys(r).forEach(function (k) { if (r[k] !== o[k]) { f[k] = r[k]; n++; } });
      if (n) out.update.push({ id: r.id, fields: f });
    });
    A.people.forEach(function (r) { if (!bm[r.id]) out.del.push(r.id); });
    out.del.sort(num);

    function links(xs, ys, kf, add, del) {
      var xk = {}, yk = {};
      xs.forEach(function (r) { xk[kf(r)] = r; });
      ys.forEach(function (r) { yk[kf(r)] = r; });
      Object.keys(yk).forEach(function (k) { if (!xk[k]) add.push(yk[k]); });
      Object.keys(xk).forEach(function (k) { if (!yk[k]) del.push(xk[k]); });
    }
    links(A.partners, B.partners, function (r) { return r.a + '-' + r.b; }, out.addPartners, out.delPartners);
    links(A.parent_child, B.parent_child, function (r) { return r.parent + '-' + r.child; }, out.addPc, out.delPc);

    var used = {};
    B.people.forEach(function (r) { if (r.photo_path) used[r.photo_path] = 1; });
    A.people.forEach(function (r) {
      var p = r.photo_path;
      if (p && !used[p] && !isLocalPhoto(p) && out.orphanPhotos.indexOf(p) < 0) out.orphanPhotos.push(p);
    });
    return out;
  }

  function isEmpty(d) {
    return !(d.upsert.length || d.update.length || d.del.length || d.addPartners.length || d.delPartners.length || d.addPc.length || d.delPc.length);
  }

  function toBackup(S, date) {
    var c = clone(S);
    return { app: 'famtree', version: 1, exported: date.toISOString(), people: c.people, partners: c.partners, pc: c.pc };
  }

  /* Accepts our backup file and the old prototype's localStorage JSON (same shape, photos as data: URLs). */
  function parseBackup(text) {
    var j;
    try { j = JSON.parse(text); } catch (e) { throw new Error('Це не файл копії (не JSON).'); }
    if (!j || !Array.isArray(j.people) || !Array.isArray(j.partners) || !Array.isArray(j.pc)) throw new Error('У файлі немає даних дерева.');
    var ids = {}, people = [];
    j.people.forEach(function (p) {
      var id = Number(p && p.id);
      if (!isFinite(id) || id <= 0 || Math.floor(id) !== id || id > 9007199254740991 || ids[id]) throw new Error('Пошкоджений запис людини у файлі.');
      ids[id] = 1;
      people.push({
        id: id,
        name: String(p.name || 'Невідомо').slice(0, 200),
        g: p.g === 'm' || p.g === 'f' ? p.g : '',
        gen: Math.round(Number(p.gen)) || 0,
        years: String(p.years || ''),
        bio: String(p.bio || ''),
        photo: typeof p.photo === 'string' ? p.photo : ''
      });
    });
    function pairs(list, unordered) {
      var seen = {}, out = [];
      list.forEach(function (e) {
        if (!Array.isArray(e)) return;
        var x = Number(e[0]), y = Number(e[1]);
        if (!ids[x] || !ids[y] || x === y) return;
        var k = unordered && x > y ? y + '-' + x : x + '-' + y;
        if (seen[k]) return;
        seen[k] = 1; out.push([x, y]);
      });
      return out;
    }
    return { people: people, partners: pairs(j.partners, true), pc: pairs(j.pc, false) };
  }

  /* label under a circle: the first two words ("Прізвище Ім'я" or "Ім'я Прізвище"); the full name stays in the panel and card */
  function shortName(name) {
    return String(name || '').trim().split(/\s+/).slice(0, 2).join(' ');
  }

  /* background sky: the stars of one grid cell come from a hash of the cell's coordinates,
     so the same place always shows the same stars and nothing has to be stored.
     1-5 stars a cell (3 on average); x,y are 0..1 inside the cell; a few are big and bright. */
  function hash(x, y, i) {
    var n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(i, 1274126177)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function cellStars(cx, cy) {
    var out = [], k = 1 + Math.floor(hash(cx, cy, 0) * 5);
    for (var i = 1; i <= k; i++) {
      var b = hash(cx, cy, i * 7 + 6) < 0.08;
      out.push({
        x: hash(cx, cy, i * 7), y: hash(cx, cy, i * 7 + 1),
        r: b ? 1.4 + hash(cx, cy, i * 7 + 2) * 0.8 : 0.4 + hash(cx, cy, i * 7 + 2) * 0.8,
        a: b ? 0.85 : 0.25 + hash(cx, cy, i * 7 + 3) * 0.4,
        sp: 0.4 + hash(cx, cy, i * 7 + 4) * 1.4, ph: hash(cx, cy, i * 7 + 5) * 6.283
      });
    }
    return out;
  }

  /* tree layout: one row per generation. Partners in a row form a "unit" and stand side by side.
     1) order: barycentric sweeps (each unit moves to the average place of its parents, then of its children),
        keeping the order with the fewest line crossings; inside a couple, the partner whose parents stand
        further left goes left, so families joined by marriage meet at the couple instead of crossing.
     2) coordinates: children centred under their parents, then parents over their children, then children again. */
  function layout(people, partners, pc, GX, GY) {
    var par = {}, kid = {}, prt = {}, gen = {};
    people.forEach(function (p) { par[p.id] = []; kid[p.id] = []; prt[p.id] = []; gen[p.id] = p.gen; });
    pc.forEach(function (e) { if (par[e[1]] && kid[e[0]]) { par[e[1]].push(e[0]); kid[e[0]].push(e[1]); } });
    partners.forEach(function (e) { if (prt[e[0]] && prt[e[1]]) { prt[e[0]].push(e[1]); prt[e[1]].push(e[0]); } });
    var gens = Array.from(new Set(people.map(function (p) { return p.gen; }))).sort(function (a, b) { return a - b; });
    var rows = gens.map(function (g) {
      var seen = {}, units = [];
      people.forEach(function (p) {
        if (p.gen !== g || seen[p.id]) return;
        var comp = [], st = [p.id];
        while (st.length) {
          var x = st.pop();
          if (seen[x]) continue;
          seen[x] = 1; comp.push(x);
          prt[x].forEach(function (y) { if (gen[y] === g && !seen[y]) st.push(y); });
        }
        if (comp.length > 2) {   // remarriage chain A-B-C: walk it from an end so partners stay neighbours
          var inC = function (y) { return comp.indexOf(y) >= 0; }, done = {}, chain = [];
          var cur = comp.find(function (y) { return prt[y].filter(inC).length <= 1; }) || comp[0];
          while (cur !== undefined) {
            chain.push(cur); done[cur] = 1;
            cur = prt[cur].filter(function (y) { return inC(y) && !done[y]; })[0];
          }
          comp.forEach(function (y) { if (!done[y]) chain.push(y); });
          comp = chain;
        }
        units.push(comp);
      });
      return units;
    });
    var X = {};
    function place(units) {   // provisional x: slot index
      var k = 0;
      units.forEach(function (u) { u.forEach(function (id) { X[id] = k; k += 1; }); k += 0.15; });
    }
    function mean(ids) {
      var xs = ids.filter(function (y) { return X[y] !== undefined; }).map(function (y) { return X[y]; });
      return xs.length ? xs.reduce(function (a, b) { return a + b; }) / xs.length : null;
    }
    function sweep(r, rel) {
      var units = rows[r];
      units.forEach(function (u) {
        var all = [];
        u.forEach(function (id) { all = all.concat(rel[id]); });
        var m = mean(all);
        // no parents in the tree (an in-law family): to the right edge on the way down, as before
        u.key = m !== null ? m : rel === par ? 1e9 : mean(u);
        var a = mean(par[u[0]]), b = mean(par[u[u.length - 1]]);   // couple: own parents' side
        if (a !== null && b !== null && a > b) u.reverse();
      });
      units.sort(function (a, b) { return a.key - b.key; });
      place(units);
    }
    function all() { var p = {}; people.forEach(function (q) { p[q.id] = { x: X[q.id], y: gens.indexOf(q.gen) }; }); return p; }
    function snap() { return rows.map(function (u) { return u.map(function (x) { return x.slice(); }); }); }
    rows.forEach(place);
    for (var r = 1; r < rows.length; r++) sweep(r, par);
    var best = snap(), bestN = crossings(people, partners, pc, all());
    for (var it = 0; it < 8 && bestN > 0; it++) {
      if (it % 2) for (r = 1; r < rows.length; r++) sweep(r, par);
      else for (r = rows.length - 2; r >= 0; r--) sweep(r, kid);
      var n = crossings(people, partners, pc, all());
      if (n < bestN) { bestN = n; best = snap(); }
    }
    /* then try swapping neighbouring units; equal-cost swaps are allowed so a pair of moves can get
       past a tie (e.g. an in-law family that has to pass another family), the best order seen is kept */
    rows = best; rows.forEach(place);
    var curN = bestN;
    for (var pass = 0; pass < 6 && bestN > 0; pass++) {
      for (r = 0; r < rows.length; r++) for (var i = 0; i + 1 < rows[r].length; i++) {
        var row = rows[r], t = row[i];
        row[i] = row[i + 1]; row[i + 1] = t; place(row);
        n = crossings(people, partners, pc, all());
        if (n <= curN) { curN = n; if (n < bestN) { bestN = n; best = snap(); } }
        else { row[i + 1] = row[i]; row[i] = t; place(row); }
      }
    }
    rows = best;
    var pos = {};
    function coord(r, rel) {
      var cursor = null;
      rows[r].forEach(function (u) {
        var xs = [];
        u.forEach(function (id) { rel[id].forEach(function (q) { if (pos[q]) xs.push(pos[q].x); }); });
        var w = (u.length - 1) * GX, want = xs.length ? xs.reduce(function (a, b) { return a + b; }) / xs.length
          : pos[u[0]] ? (pos[u[0]].x + pos[u[u.length - 1]].x) / 2 : null;
        var left = want === null ? (cursor === null ? 0 : cursor) : want - w / 2;
        if (cursor !== null) left = Math.max(left, cursor);
        u.forEach(function (id, i) { pos[id] = { x: left + i * GX, y: r * GY }; });
        cursor = left + w + GX * 1.15;
      });
    }
    for (r = 0; r < rows.length; r++) coord(r, par);
    for (r = rows.length - 2; r >= 0; r--) coord(r, kid);
    for (r = 1; r < rows.length; r++) coord(r, par);
    var ids = Object.keys(pos);
    if (!ids.length) return { pos: pos, bd: [0, 0, 0] };
    var a = 1e9, b = -1e9, m = 0;
    ids.forEach(function (id) { a = Math.min(a, pos[id].x); b = Math.max(b, pos[id].x); m = Math.max(m, pos[id].y); });
    return { pos: pos, bd: [a, b, m] };
  }

  /* how many times the drawn lines cross: two parent-to-child lines between the same two rows
     (a line starts in the middle of the two parents, as drawn), plus a partner line passing through someone */
  function crossings(people, partners, pc, pos) {
    var par = {}, edges = [], n = 0;
    pc.forEach(function (e) { (par[e[1]] = par[e[1]] || []).push(e[0]); });
    people.forEach(function (p) {
      var ps = (par[p.id] || []).filter(function (q) { return pos[q]; }), c = pos[p.id];
      if (!ps.length || !c) return;
      var sx = ps.length >= 2 ? (pos[ps[0]].x + pos[ps[1]].x) / 2 : pos[ps[0]].x;
      edges.push([sx, pos[ps[0]].y, c.x, c.y]);
    });
    for (var i = 0; i < edges.length; i++) for (var j = i + 1; j < edges.length; j++) {
      var e = edges[i], f = edges[j];
      if (e[1] === f[1] && e[3] === f[3] && (e[0] - f[0]) * (e[2] - f[2]) < 0) n++;
    }
    partners.forEach(function (e) {
      var A = pos[e[0]], B = pos[e[1]];
      if (!A || !B || A.y !== B.y) return;
      var lo = Math.min(A.x, B.x), hi = Math.max(A.x, B.x);
      people.forEach(function (p) { var P = pos[p.id]; if (P && P.y === A.y && P.x > lo && P.x < hi) n++; });
    });
    return n;
  }

  var api = { layout: layout, crossings: crossings, cellStars: cellStars, shortName: shortName, clone: clone, newId: newId, toRows: toRows, fromRows: fromRows, diff: diff, isEmpty: isEmpty, isLocalPhoto: isLocalPhoto, toBackup: toBackup, parseBackup: parseBackup };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.FamData = api;
})(this);
