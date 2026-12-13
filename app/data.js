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

  var api = { cellStars: cellStars, shortName: shortName, clone: clone, newId: newId, toRows: toRows, fromRows: fromRows, diff: diff, isEmpty: isEmpty, isLocalPhoto: isLocalPhoto, toBackup: toBackup, parseBackup: parseBackup };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.FamData = api;
})(this);
