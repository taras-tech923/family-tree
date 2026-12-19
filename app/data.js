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

  /* the same two words one under the other, so neighbours never overlap: long double surnames break at the hyphen */
  function wrap(text, max) {
    var out = [];
    String(text).replace(/([-\/])/g, '$1 ').split(/\s+/).filter(Boolean).forEach(function (w) {
      var last = out[out.length - 1];
      if (last && (last + ' ' + w).length <= max) out[out.length - 1] = last + (/[-\/]$/.test(last) ? '' : ' ') + w;
      else out.push(w.length > 14 ? w.slice(0, 13) + '…' : w);
    });
    return out;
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

  /* ---------- family links ----------
     A child belongs to a couple, so every way of adding someone has to settle which people it is linked to. */
  var BLANK = 'Невідомо';
  function byId(S, id) { return S.people.find(function (p) { return p.id === id; }); }
  function parentsOf(S, id) { return S.pc.filter(function (e) { return e[1] === id; }).map(function (e) { return e[0]; }); }
  function childrenOf(S, id) { return S.pc.filter(function (e) { return e[0] === id; }).map(function (e) { return e[1]; }); }
  function partnersOf(S, id) { return S.partners.filter(function (e) { return e[0] === id || e[1] === id; }).map(function (e) { return e[0] === id ? e[1] : e[0]; }); }
  function nameOf(S, id) { return byId(S, id).name; }
  /* a stand-in made by the app ("Невідомо"), not filled in yet: the next real parent takes its place */
  function isBlank(S, id) { var p = byId(S, id); return p.name === BLANK && !p.photo && !p.bio && !p.years; }
  function known(S, ids) { return ids.filter(function (id) { return !isBlank(S, id); }); }
  function hasRoom(S, id) { return known(S, parentsOf(S, id)).length < 2; }
  /* children of `id` with no second parent yet */
  function halfKnown(S, id) { return childrenOf(S, id).filter(function (c) { return parentsOf(S, c).length === 1; }); }

  /* What else must be asked before adding `rel` to person `sid`: {label, opts:[[value,text]], def}.
     def is '' when there is no safe guess, then the person has to choose. null: nothing to ask. */
  function choices(S, rel, sid) {
    var label = '', opts = [], def, up = /^anc(\d)$/.exec(rel), ps = parentsOf(S, sid);
    function shared(q, label2) {   // q gets a partner: are q's one-parent children theirs too?
      var kids = halfKnown(S, q);
      if (!kids.length) return;
      label = label2 + ' (' + kids.map(function (c) { return nameOf(S, c); }).join(', ') + ')';
      opts = [['1', 'так, спільні діти'], ['0', 'ні']];
      def = partnersOf(S, q).length ? '' : '1';
    }
    if (rel === 'child') {
      label = 'Другий з батьків';
      opts = partnersOf(S, sid).map(function (q) { return [String(q), nameOf(S, q)]; });
      if (!opts.length) return null;
      def = opts.length === 1 ? opts[0][0] : '';
      opts.push(['0', 'інший / невідомо']);
    } else if (rel === 'grandchild') {
      label = 'Чия дитина';
      childrenOf(S, sid).forEach(function (c) {
        partnersOf(S, c).forEach(function (q) { opts.push([c + '-' + q, nameOf(S, c) + ' і ' + nameOf(S, q)]); });
        opts.push([c + '-0', nameOf(S, c) + (partnersOf(S, c).length ? ' (другий невідомий)' : '')]);
      });
      if (childrenOf(S, sid).length === 1 && opts.length <= 2) def = opts[0][0];
    } else if (rel === 'partner') {
      shared(sid, 'Це також батько / мати');
    } else if (rel === 'parent' && ps.length === 1 && !isBlank(S, ps[0])) {
      var pts = partnersOf(S, ps[0]);
      if (pts.length) {
        label = 'Хто це';
        opts = pts.map(function (q) { return [String(q), nameOf(S, q) + ' (вже є на дереві)']; });
        opts.push(['new', 'нова людина']);
      } else if (halfKnown(S, ps[0]).length > 1) shared(ps[0], 'Спільні діти');
    } else if (rel === 'uncle') {
      label = 'Чий брат чи сестра';
      opts = ps.map(function (q) { return [String(q), withRole(q)]; });
    } else if (up) {
      /* every ancestor who could get this new parent: exactly one row below, or the end of a shorter branch */
      var k = +up[1] - 1, row = [sid];
      label = 'Чий батько / мати';
      for (var d = 0; d <= k; d++) {
        row.forEach(function (a) { if (d === k ? hasRoom(S, a) : !parentsOf(S, a).length) opts.push([String(a), withRole(a)]); });
        row = row.reduce(function (o, a) { return o.concat(parentsOf(S, a)); }, []);
      }
      if (!opts.length) return { full: true, label: label, opts: [], def: '' };
    }
    function withRole(q) { var r = q === sid ? '' : relations(S, sid)[q]; return nameOf(S, q) + (r ? ' (' + r + ')' : ''); }
    if (!opts.length) return null;
    return { label: label, opts: opts, def: def !== undefined ? def : opts.length === 1 ? opts[0][0] : '' };
  }

  /* Adds a relative to S in place. o = {name, g, rel, sid, pick (a value from choices)}; mk() makes a new id.
     Returns {id} or {err}. */
  function add(S, o, mk) {
    var sid = o.sid, sel = byId(S, sid), q = choices(S, o.rel, sid), pick = o.pick;
    if (q && q.full) return { err: 'Ці місця вже заповнені. Вибери потрібну людину на дереві й додай їй батька чи матір.' };
    if (q) {
      if (pick === undefined || pick === null) pick = q.def;
      if (!q.opts.some(function (x) { return x[0] === pick; })) return { err: 'Вибери зі списку: ' + q.label.toLowerCase() + '.' };
    }
    function put(name, g, gen) { var id = mk(); S.people.push({ id: id, name: name, g: g || '', gen: gen }); return id; }
    function link(p, c) { if (!S.pc.some(function (e) { return e[0] === p && e[1] === c; })) S.pc.push([p, c]); }
    function pair(a, b) { if (partnersOf(S, a).indexOf(b) < 0) S.partners.push([a, b]); }
    function opposite(id) { var g = id && byId(S, id).g; return g === 'm' ? 'f' : g === 'f' ? 'm' : ''; }
    function fill(id, name, g) { var p = byId(S, id); p.name = name; p.g = g || p.g; return id; }
    function addParent(c, name, g, share) {
      var ps = parentsOf(S, c), blank = ps.find(function (x) { return isBlank(S, x) && (!g || !byId(S, x).g || byId(S, x).g === g); });
      if (blank && name !== BLANK) return fill(blank, name, g || opposite(ps.find(function (x) { return x !== blank; })));
      if (ps.length >= 2) return null;
      var id = put(name, g || opposite(ps[0]), byId(S, c).gen - 1);
      if (ps.length) { (share ? halfKnown(S, ps[0]) : []).forEach(function (x) { link(id, x); }); pair(ps[0], id); }
      link(id, c);
      return id;
    }
    function addChild(p, other, name, g) {
      var id = put(name, g, byId(S, p).gen + 1);
      link(p, id); if (other) link(other, id);
      return id;
    }
    function addSibling(c, name, g) {
      if (!parentsOf(S, c).length) addParent(c, BLANK, '');
      var id = put(name, g, byId(S, c).gen);
      parentsOf(S, c).forEach(function (p) { link(p, id); });
      return id;
    }
    var id = null, up = /^anc(\d)$/.exec(o.rel), pts = partnersOf(S, sid), pr;
    if (o.rel === 'child') id = addChild(sid, q && +pick, o.name, o.g);
    else if (o.rel === 'grandchild') {
      pr = q ? pick.split('-').map(Number) : [addChild(sid, pts.length === 1 && pts[0], BLANK, ''), 0];
      id = addChild(pr[0], pr[1], o.name, o.g);
    } else if (o.rel === 'partner') {
      if (pts.length === 1 && isBlank(S, pts[0])) id = fill(pts[0], o.name, o.g || opposite(sid));
      else {
        var kids = q && pick === '1' ? halfKnown(S, sid) : [];
        id = put(o.name, o.g || opposite(sid), sel.gen); pair(sid, id);
        kids.forEach(function (c) { link(id, c); });
      }
    } else if (o.rel === 'sibling') id = addSibling(sid, o.name, o.g);
    else if (o.rel === 'uncle') id = addSibling(q ? +pick : addParent(sid, BLANK, ''), o.name, o.g);
    else if (o.rel === 'parent') {
      if (q && +pick > 1) { link(+pick, sid); id = +pick; }
      else id = addParent(sid, o.name, o.g, pick === '1');
    } else if (up) {
      var cur = +pick, k = +up[1] - 1, d = 0, row = [sid];
      while (row.indexOf(cur) < 0) { d++; row = row.reduce(function (a, x) { return a.concat(parentsOf(S, x)); }, []); }
      for (; d < k; d++) cur = addParent(cur, BLANK, '');
      var one = parentsOf(S, cur);
      id = addParent(cur, o.name, o.g, one.length === 1 && !partnersOf(S, one[0]).length);
    }
    return id ? { id: id } : { err: 'У цієї людини вже є двоє батьків.' };
  }

  /* who can be the second parent of someone already on the tree; null when the known parent has no partner */
  function secondParent(S, id) {
    var ps = parentsOf(S, id);
    if (!ps.length || ps.length > 2) return null;
    var base = ps.slice().sort(function (a, b) { return partnersOf(S, b).length - partnersOf(S, a).length; })[0];
    var other = ps.filter(function (x) { return x !== base; })[0] || 0, opts = partnersOf(S, base);
    if (!opts.length) return null;
    if (other && opts.indexOf(other) < 0) opts.push(other);
    return { base: base, other: other, opts: opts.map(function (x) { return [String(x), nameOf(S, x)]; }).concat([['0', 'не вказано']]) };
  }
  function setSecondParent(S, id, other) {
    var s = secondParent(S, id); if (!s) return;
    S.pc = S.pc.filter(function (e) { return !(e[1] === id && e[0] === s.other); });
    if (other) S.pc.push([other, id]);
  }

  /* ---------- who is who ----------
     Terms: uk.wikipedia "Спорідненість", "Свояцтво". Each word is [nominative, genitive] for a man and for a woman. */
  var W = {
    son: [['син', 'сина'], ['дочка', 'дочки']], grandson: [['онук', 'онука'], ['онука', 'онуки']],
    dad: [['батько', 'батька'], ['мати', 'матері']], granddad: [['дід', 'діда'], ['баба', 'баби']],
    bro: [['брат', 'брата'], ['сестра', 'сестри']], uncle: [['дядько', 'дядька'], ['тітка', 'тітки']],
    nephew: [['племінник', 'племінника'], ['племінниця', 'племінниці']],
    grandnephew: [['внучатий племінник', 'внучатого племінника'], ['внучата племінниця', 'внучатої племінниці']],
    spouse: [['чоловік', 'чоловіка'], ['дружина', 'дружини']]
  };
  function pra(n, w) { var p = new Array(n + 1).join('пра'); return w.map(function (x) { return x.map(function (y) { return n > 0 ? p + y.replace(/^он/, 'вн') : y; }); }); }   // онук, but правнук
  function degree(n, w) {   // двоюрідний, троюрідний…
    var a = { 2: 'дво', 3: 'тро', 4: 'чотири', 5: 'п\'яти' }[n];
    if (!a) return [['далекий родич', 'далекого родича'], ['далека родичка', 'далекої родички']];
    return [['юрідний ' + w[0][0], 'юрідного ' + w[0][1]], ['юрідна ' + w[1][0], 'юрідної ' + w[1][1]]].map(function (x) { return x.map(function (y) { return a + y; }); });
  }
  /* blood relative: u steps up from me to the common ancestor, d steps down to them */
  function bloodWord(u, d) {
    if (!u) return d === 1 ? W.son : pra(d - 2, W.grandson);
    if (!d) return u === 1 ? W.dad : pra(u - 2, W.granddad);
    if (u === d) return u === 1 ? W.bro : degree(u, W.bro);
    if (u === d + 1) return d === 1 ? W.uncle : degree(d, W.uncle);
    if (d === u + 1) return u === 1 ? W.nephew : degree(u, W.nephew);
    if (u > d) return degree(d + 1, pra(u - d - 2, W.granddad));
    return u === 1 ? pra(d - 3, W.grandnephew) : degree(u + 1, pra(d - u - 2, W.grandson));
  }
  function say(w, g, c) { return g === 'm' ? w[0][c] : g === 'f' ? w[1][c] : w[0][c] + '/' + w[1][c]; }

  /* {id: label} for everybody, as seen by person sid ('' = no connection at all) */
  function relations(S, sid) {
    var par = {}, kid = {}, prt = {}, G = {}, out = {}, ups = {};
    S.people.forEach(function (p) { par[p.id] = []; kid[p.id] = []; prt[p.id] = []; G[p.id] = p.g; });
    S.pc.forEach(function (e) { if (par[e[1]] && kid[e[0]]) { par[e[1]].push(e[0]); kid[e[0]].push(e[1]); } });
    S.partners.forEach(function (e) { if (prt[e[0]] && prt[e[1]]) { prt[e[0]].push(e[1]); prt[e[1]].push(e[0]); } });
    var blank = {}; S.people.forEach(function (p) { blank[p.id] = isBlank(S, p.id); });
    function both(id) { return par[id].filter(function (x) { return !blank[x]; }).length >= 2; }
    function up(id) {
      if (ups[id]) return ups[id];
      var m = {}, q = [[id, 0]], x;
      while ((x = q.shift())) if (m[x[0]] === undefined) { m[x[0]] = x[1]; par[x[0]].forEach(function (p) { q.push([p, x[1] + 1]); }); }
      return ups[id] = m;
    }
    function blood(a, b) {
      var A = up(a), B = up(b), best = null;
      Object.keys(A).forEach(function (k) { if (B[k] !== undefined && (!best || A[k] + B[k] < best[0] + best[1])) best = [A[k], B[k]]; });
      return best;
    }
    /* a partner's gender, worked out from the other one when it is not filled in */
    function sex(id, of) { return G[id] || (G[of] === 'm' ? 'f' : G[of] === 'f' ? 'm' : ''); }
    var near = {}, st = [sid];
    while (st.length) { var x = st.pop(); if (!near[x]) { near[x] = 1; st = st.concat(par[x], kid[x], prt[x]); } }

    function label(q) {
      var g = G[q], b, i, w;
      if (q === sid) return 'це ти';
      if (prt[sid].indexOf(q) >= 0) return say(W.spouse, sex(q, sid), 0);
      if ((b = blood(sid, q))) {
        w = say(bloodWord(b[0], b[1]), g, 0);
        if (b[0] === 1 && b[1] === 1 && both(sid) && both(q)) {
          var c = par[sid].filter(function (p) { return par[q].indexOf(p) >= 0; });
          if (c.length === 1) w += G[c[0]] === 'm' ? ' по батькові' : G[c[0]] === 'f' ? ' по матері' : ' (один з батьків спільний)';
        }
        return w;
      }
      /* step-family; with only one parent known it stays open who the second one is */
      var sp = par[sid].filter(function (p) { return prt[p].indexOf(q) >= 0; })[0];
      if (sp) return both(sid) ? say([['вітчим'], ['мачуха']], sex(q, sp), 0) : say(W.spouse, sex(q, sp), 0) + ' ' + say(W.dad, G[sp], 1);
      var ss = prt[sid].filter(function (p) { return par[q].indexOf(p) >= 0; })[0];
      if (ss) return both(q) ? say([['пасинок'], ['падчерка']], g, 0) : say(W.son, g, 0) + ' ' + say(W.spouse, sex(ss, sid), 1);
      if (par[q].some(function (p) { return par[sid].some(function (r) { return prt[r].indexOf(p) >= 0; }); })) return say([['зведений брат'], ['зведена сестра']], g, 0);
      /* married to a blood relative of mine */
      var m = null, who = 0;
      prt[q].forEach(function (p) { var z = blood(sid, p); if (z && (!m || z[0] + z[1] < m[0] + m[1])) { m = z; who = p; } });
      if (m) {
        g = sex(q, who);
        if (!m[0] && m[1] === 1) return say([['зять'], ['невістка']], g, 0);
        if (m[0] === 1 && m[1] === 1) return say([['швагро'], ['братова']], g, 0);
        if (m[0] === 2 && m[1] === 1) return say(W.uncle, g, 0);
        return say(W.spouse, g, 0) + ' ' + say(bloodWord(m[0], m[1]), G[who], 1);
      }
      /* blood relative of my husband or wife */
      for (i = 0; i < prt[sid].length; i++) {
        var s = prt[sid][i], h = sex(s, sid);
        if (!(b = blood(s, q))) continue;
        if (b[0] === 1 && !b[1] && h) return say(h === 'm' ? [['свекор'], ['свекруха']] : [['тесть'], ['теща']], g, 0);
        if (b[0] === 1 && b[1] === 1 && h) return say(h === 'm' ? [['дівер'], ['зовиця']] : [['шурин'], ['своячка']], g, 0);
        return say(bloodWord(b[0], b[1]), g, 0) + ' ' + say(W.spouse, h, 1);
      }
      /* parents of my child's husband or wife */
      if (kid[sid].some(function (c) { return prt[c].some(function (p) { return par[p].indexOf(q) >= 0; }); })) return say([['сват'], ['сваха']], g, 0);
      /* husband or wife of my partner's brother or sister */
      for (i = 0; i < prt[sid].length; i++) for (var j = 0; j < prt[q].length; j++) {
        var y = prt[q][j]; b = blood(prt[sid][i], y);
        if (!b || b[0] !== 1 || b[1] !== 1) continue;
        h = sex(prt[sid][i], sid); g = sex(q, y);
        if (h === 'f' && g === 'm') return 'свояк';
        if (h === 'm' && g === 'f') return 'ятрівка';
        return say(W.spouse, g, 0) + ' ' + (h === 'm' ? 'зовиці' : h === 'f' ? 'шурина' : say(W.bro, G[y], 1));
      }
      return near[q] ? 'через шлюб' : '';
    }
    S.people.forEach(function (p) { out[p.id] = label(p.id); });
    return out;
  }

  /* ---------- tree layout ---------- */

  /* the row of everybody, counted from the links and not from the stored `gen` (which only anchors it):
     partners share a row, parents are one row up, children one row down. If a marriage joins branches of
     different depth, the couple moves down to the deeper row and their children follow. */
  function levels(people, partners, pc) {
    var L = {}, nb = {};
    people.forEach(function (p) { nb[p.id] = []; });
    pc.forEach(function (e) { if (nb[e[0]] && nb[e[1]]) { nb[e[0]].push([e[1], 1]); nb[e[1]].push([e[0], -1]); } });
    partners.forEach(function (e) { if (nb[e[0]] && nb[e[1]]) { nb[e[0]].push([e[1], 0]); nb[e[1]].push([e[0], 0]); } });
    people.forEach(function (p) {
      if (L[p.id] !== undefined) return;
      var q = [p.id]; L[p.id] = p.gen | 0;
      while (q.length) { var x = q.shift(); nb[x].forEach(function (e) { if (L[e[0]] === undefined) { L[e[0]] = L[x] + e[1]; q.push(e[0]); } }); }
    });
    for (var i = 0, ch = true; ch && i < people.length; i++) {
      ch = false;
      pc.forEach(function (e) { if (L[e[1]] <= L[e[0]]) { L[e[1]] = L[e[0]] + 1; ch = true; } });
      partners.forEach(function (e) { if (nb[e[0]] && nb[e[1]] && L[e[0]] !== L[e[1]]) { L[e[0]] = L[e[1]] = Math.max(L[e[0]], L[e[1]]); ch = true; } });
    }
    return L;
  }

  /* where a couple's lines to the children start: the middle of the partner line. With a third marriage
     the partners are not neighbours, then it is the gap just beside the outer one. */
  function joint(A, B, GX) {
    if (A.y !== B.y || Math.abs(A.x - B.x) < GX * 1.5) return { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
    return { x: B.x + (A.x < B.x ? -GX / 2 : GX / 2), y: B.y, far: true };
  }

  /* 1) units: partners in a row stand side by side.
     2) order in the rows: several starting orders (walks through the family, each branch kept together, and
        barycentric sweeps), the best ones improved by moving units, keeping the fewest crossings.
     3) coordinates: every parent-to-child line pulls like a spring; rows are solved in turn, exactly, with
        the minimum distances kept. So parents stand over their children and nothing is pushed far aside.
     4) neighbours are swapped if that makes the lines shorter without adding crossings. */
  function arrange(people, partners, pc, GX, GY) {
    if (!people.length) return { pos: {}, bd: [0, 0, 0] };
    var L = levels(people, partners, pc), par = {}, kid = {}, prt = {}, low = Infinity, high = -Infinity;
    people.forEach(function (p) { par[p.id] = []; kid[p.id] = []; prt[p.id] = []; low = Math.min(low, L[p.id]); high = Math.max(high, L[p.id]); });
    pc.forEach(function (e) { if (par[e[1]] && kid[e[0]]) { par[e[1]].push(e[0]); kid[e[0]].push(e[1]); } });
    partners.forEach(function (e) { if (prt[e[0]] && prt[e[1]]) { prt[e[0]].push(e[1]); prt[e[1]].push(e[0]); } });

    var units = [], unitOf = {}, R = high - low + 1;
    people.forEach(function (p) {
      if (unitOf[p.id]) return;
      var comp = [], st = [p.id], seen = {}, x;
      while (st.length) { x = st.pop(); if (!seen[x]) { seen[x] = 1; comp.push(x); st = st.concat(prt[x]); } }
      if (comp.length > 2) {   // remarriage chain A-B-C: walk it from an end so partners stay neighbours
        var done = {}, chain = [], cur = comp.find(function (y) { return prt[y].length <= 1; }) || comp[0];
        while (cur !== undefined) { chain.push(cur); done[cur] = 1; cur = prt[cur].filter(function (y) { return !done[y]; }).sort(function (a, b) { return prt[b].length - prt[a].length; })[0]; }
        comp.forEach(function (y) { if (!done[y]) chain.push(y); });
        comp = chain;
      }
      var u = { m: comp, r: L[p.id] - low, i: units.length };
      comp.forEach(function (y) { unitOf[y] = u; }); units.push(u);
    });

    /* families = children with the same parents; they give the lines */
    var fams = {}, lines = [];
    people.forEach(function (p) {
      if (!par[p.id].length) return;
      var ps = par[p.id].slice(0, 2).sort(function (a, b) { return a - b; }), k = ps.join('-');
      if (!fams[k]) fams[k] = { ps: ps, kids: [] };
      fams[k].kids.push(p.id);
    });
    Object.keys(fams).forEach(function (k) { fams[k].kids.forEach(function (c) { lines.push({ ps: fams[k].ps, c: c }); }); });

    /* a state = rows of units + each unit's member order */
    var X = {};
    function slots(row) { var k = 0; row.forEach(function (u) { u.m.forEach(function (id) { X[id] = k++; }); k += 0.15; }); }
    function start(ps) { return ps.length > 1 && unitOf[ps[0]] === unitOf[ps[1]] ? joint({ x: X[ps[0]], y: 0 }, { x: X[ps[1]], y: 0 }, 1).x : ps.length > 1 ? (X[ps[0]] + X[ps[1]]) / 2 : X[ps[0]]; }
    var byGap = [];
    lines.forEach(function (l) { l.r = unitOf[l.ps[0]].r; (byGap[l.r] = byGap[l.r] || []).push(l); });
    function gap(r) {   // crossings between row r and the next
      var ls = byGap[r], n = 0; if (!ls) return 0;
      ls.forEach(function (l) { l.a = start(l.ps); l.b = X[l.c]; });
      for (var i = 0; i < ls.length; i++) for (var j = i + 1; j < ls.length; j++) if ((ls[i].a - ls[j].a) * (ls[i].b - ls[j].b) < 0) n++;
      return n;
    }
    function near(r) { return (r ? gap(r - 1) : 0) + gap(r); }
    function cross() { var n = 0; for (var r = 0; r < R; r++) n += gap(r); return n; }
    function snap(rows) { return rows.map(function (row) { return row.map(function (u) { return [u, u.m.slice()]; }); }); }
    function load(s) { return s.map(function (row) { var o = row.map(function (e) { e[0].m = e[1].slice(); return e[0]; }); slots(o); return o; }); }

    var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rnd() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
    /* walk through the family: my parents' branch to one side of me, my children below, in-laws to the other side */
    function walk() {
      var seen = {}, rows = [];
      for (var r = 0; r < R; r++) rows.push([]);
      function go(u) {
        if (seen[u.i]) return []; seen[u.i] = 1;
        if (rnd() < 0.5) u.m.reverse();
        var left = [], right = [];
        u.m.forEach(function (id, i) {
          par[id].slice(0, 1).forEach(function (p) {
            var side = u.m.length > 1 ? i < u.m.length / 2 : rnd() < 0.5, b = go(unitOf[p]);
            if (side) left = left.concat(b); else right = b.concat(right);
          });
        });
        var down = [];
        shuffle(u.m.reduce(function (o, id) { return o.concat(kid[id]); }, [])).forEach(function (c) { down = down.concat(go(unitOf[c])); });
        return left.concat([u], down, right);
      }
      shuffle(units.slice()).forEach(function (u) { go(u).forEach(function (x) { rows[x.r].push(x); }); });
      rows.forEach(slots);
      return rows;
    }
    function mean(ids) { return ids.length ? ids.reduce(function (s, y) { return s + X[y]; }, 0) / ids.length : null; }
    function sweep(rows, r, rel) {
      rows[r].forEach(function (u) {
        var m = mean(u.m.reduce(function (o, id) { return o.concat(rel[id]); }, []));
        u.key = m !== null ? m : mean(u.m);
        var a = mean(par[u.m[0]]), b = mean(par[u.m[u.m.length - 1]]);   // couple: each partner on their own parents' side
        if (a !== null && b !== null && a > b) u.m.reverse();
      });
      rows[r].sort(function (a, b) { return a.key - b.key || a.i - b.i; }); slots(rows[r]);
    }
    /* move every unit to the best place in its row and turn couples round, while that does not add crossings */
    function improve(rows, n) {
      for (var pass = 0; pass < 4 && n > 0; pass++) {
        var was = n;
        for (var r = 0; r < R; r++) if (near(r)) rows[r].slice().forEach(function (u) {
          var row = rows[r], at = row.indexOf(u), cur = near(r), best = cur, bi = at, bf = 0, step = 0;
          for (var f = 0; f < (u.m.length > 1 ? 2 : 1); f++) {
            if (f) u.m.reverse();
            row.splice(row.indexOf(u), 1);
            for (var i = 0; i <= row.length; i++) {
              row.splice(i, 0, u); slots(row); var c = near(r); row.splice(i, 1);
              if (c < best || (c === best && bi !== at && Math.abs(i - at) < step)) { best = c; bi = i; bf = f; step = Math.abs(i - at); }
              else if (c === best && best === cur && bi === at && !bf && pass % 2 && (i !== at || f) && rnd() < 0.15) { bi = i; bf = f; step = Math.abs(i - at); }
            }
            row.splice(Math.min(at, row.length), 0, u);
          }
          if (u.m.length > 1 && !bf) u.m.reverse();
          row.splice(row.indexOf(u), 1); row.splice(bi, 0, u); slots(row);
          n += best - cur;
        });
        if (n === was && pass % 2) break;
      }
      return n;
    }

    /* exact positions of one row: pool units that would overlap and give the pool its weighted mean */
    var pos = {};
    function solve(row, r) {
      var off = 0, pools = [];
      row.forEach(function (u, i) {
        var sw = 1e-6, s = sw * (pos[u.m[0]] ? pos[u.m[0]].x : 0);
        u.m.forEach(function (id, j) {
          if (par[id].length && pos[par[id][0]]) { s += at(par[id]) - j * GX; sw++; }
        });
        u.fams.forEach(function (f) {
          var o = u.m.indexOf(f.ps[0]) * GX, a = f.ps.length > 1 ? joint({ x: o, y: 0 }, { x: u.m.indexOf(f.ps[1]) * GX, y: 0 }, GX).x : o;
          f.kids.forEach(function (c) { if (pos[c]) { s += pos[c].x - a; sw++; } });
        });
        if (i) off += (row[i - 1].m.length - 1) * GX + GX * 1.15;
        u.off = off;
        var p = { s: s - off * sw, w: sw, us: [u] };
        while (pools.length && pools[pools.length - 1].s / pools[pools.length - 1].w > p.s / p.w) { var q = pools.pop(); p = { s: q.s + p.s, w: q.w + p.w, us: q.us.concat(p.us) }; }
        pools.push(p);
      });
      pools.forEach(function (p) { p.us.forEach(function (u) { var x = p.s / p.w + u.off; u.m.forEach(function (id, j) { pos[id] = { x: x + j * GX, y: r * GY }; }); }); });
    }
    function at(ps) { var a = ps.slice(0, 2).sort(function (x, y) { return x - y; }); return a.length > 1 && pos[a[1]] ? joint(pos[a[0]], pos[a[1]], GX).x : pos[a[0]].x; }
    units.forEach(function (u) { u.fams = []; });
    Object.keys(fams).forEach(function (k) { if (fams[k].ps.every(function (p) { return unitOf[p] === unitOf[fams[k].ps[0]]; })) unitOf[fams[k].ps[0]].fams.push(fams[k]); });
    function coords(rows, n) {
      var r;
      for (var it = 0; it < n; it++) {
        for (r = 0; r < R; r++) solve(rows[r], r);
        for (r = R - 2; r >= 0; r--) solve(rows[r], r);
      }
      return lines.reduce(function (s, l) { var d = (at(l.ps) - pos[l.c].x) / GX; return s + d * d; }, 0);
    }

    var tries = [], rows, n, r, i;
    rows = []; for (r = 0; r < R; r++) rows.push(units.filter(function (u) { return u.r === r; }));
    rows.forEach(slots);
    for (i = 0; i < 6; i++) {
      if (i % 2) for (r = R - 2; r >= 0; r--) sweep(rows, r, kid); else for (r = 1; r < R; r++) sweep(rows, r, par);
      tries.push([cross(), snap(rows)]);
    }
    for (i = 0; i < 300; i++) { rows = walk(); tries.push([cross(), snap(rows)]); }
    tries.sort(function (a, b) { return a[0] - b[0]; });
    var zeros = 0;   // three orders without a single crossing are enough to choose from
    tries = tries.slice(0, 12).reduce(function (o, t) {
      if (zeros < 3) { var q = load(t[1]), c = improve(q, t[0]); if (!c) zeros++; o.push([c, snap(q)]); }
      return o;
    }, []);
    n = Math.min.apply(null, tries.map(function (t) { return t[0]; }));
    var best = null;
    tries.filter(function (t) { return t[0] === n; }).slice(0, 6).forEach(function (t) {
      var q = load(t[1]); pos = {}; var c = coords(q, 12);
      if (!best || c < best.c) best = { c: c, s: t[1] };
    });
    rows = load(best.s); pos = {}; var cost = coords(rows, 12);
    for (var pass = 0, ch = true; ch && pass < 4; pass++) {
      ch = false;
      for (r = 0; r < R; r++) for (i = 0; i < rows[r].length; i++) for (var f = 0; f < 2; f++) {
        var row = rows[r], u = row[i], v = row[i + 1], keep = pos, was = near(r);
        if (f ? u.m.length < 2 : !v) continue;
        var turn = function () { if (f) u.m.reverse(); else { row[i] = row[i + 1]; row[i + 1] = row[i] === u ? v : u; } slots(row); };
        turn();
        if (near(r) <= was) {
          pos = Object.assign({}, keep); solve(row, r);
          var c2 = coords(rows, 4);
          if (c2 < cost - 0.01) { cost = c2; ch = true; continue; }
          pos = keep;
        }
        turn();
      }
    }
    coords(rows, 40);
    var a = 1e9, b = -1e9;
    rows.forEach(function (row) { row.forEach(function (u) {
      var x = Math.round(pos[u.m[0]].x);
      u.m.forEach(function (id, j) { pos[id].x = x + j * GX; a = Math.min(a, pos[id].x); b = Math.max(b, pos[id].x); });
    }); });
    return { pos: pos, bd: [a, b, (R - 1) * GY] };
  }

  /* real ids have 16 digits and tables keyed by them are about 9 times slower: count with 1, 2, 3… inside */
  function layout(people, partners, pc, GX, GY) {
    var ids = people.map(function (p) { return p.id; }).sort(num), ix = {}, pos = {};
    ids.forEach(function (id, i) { ix[id] = i + 1; });
    function short(list) { return list.filter(function (e) { return ix[e[0]] && ix[e[1]]; }).map(function (e) { return [ix[e[0]], ix[e[1]]]; }); }
    var r = arrange(people.map(function (p) { return { id: ix[p.id], gen: p.gen }; }), short(partners), short(pc), GX, GY);
    ids.forEach(function (id, i) { pos[id] = r.pos[i + 1]; });
    return { pos: pos, bd: r.bd };
  }

  /* how many times the drawn lines cross: two parent-to-child lines between the same two rows
     (a line starts at the joint of the two parents, as drawn), plus a partner line passing through someone */
  function crossings(people, partners, pc, pos, GX) {
    var par = {}, edges = [], n = 0;
    pc.forEach(function (e) { (par[e[1]] = par[e[1]] || []).push(e[0]); });
    people.forEach(function (p) {
      var ps = (par[p.id] || []).filter(function (q) { return pos[q]; }), c = pos[p.id];
      if (!ps.length || !c) return;
      ps.sort(num);
      var sx = ps.length >= 2 ? joint(pos[ps[0]], pos[ps[1]], GX || 120).x : pos[ps[0]].x;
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

  var api = { choices: choices, add: add, secondParent: secondParent, setSecondParent: setSecondParent, relations: relations, levels: levels, joint: joint, layout: layout, crossings: crossings, wrap: wrap, cellStars: cellStars, shortName: shortName, clone: clone, newId: newId, toRows: toRows, fromRows: fromRows, diff: diff, isEmpty: isEmpty, isLocalPhoto: isLocalPhoto, toBackup: toBackup, parseBackup: parseBackup };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.FamData = api;
})(this);
