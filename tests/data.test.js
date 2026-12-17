/* Runs in Node (`node tests/data.test.js`, used by CI) and in a browser (tests/test.html). */
var FD = typeof module === 'object' && typeof require === 'function' ? require('../app/data.js') : window.FamData;
var results = [];
function test(name, fn) { try { fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + ': ' + e.message); } }
function eq(got, want, m) { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error((m || '') + ' expected ' + JSON.stringify(want) + ' got ' + JSON.stringify(got)); }

function tree() {
  return {
    people: [{ id: 1, name: 'Іван', g: 'm', gen: 0 }, { id: 2, name: 'Марія', g: 'f', gen: 0 }, { id: 3, name: 'Андрій', g: 'm', gen: 1, years: '1960 – ', bio: '', photo: '3-1.jpg' }],
    partners: [[2, 1]],
    pc: [[1, 3], [2, 3]]
  };
}

test('rows round-trip keeps people, links and order', function () {
  var S = tree(), r = FD.toRows(S);
  eq(r.partners, [{ a: 1, b: 2 }], 'partner pair is stored low-high');
  var back = FD.fromRows(r.people.slice().reverse(), r.partners, r.parent_child.slice().reverse());
  eq(back.people.map(function (p) { return p.id; }), [1, 2, 3]);
  eq(back.people[2].photo, '3-1.jpg');
  eq(back.pc, [[1, 3], [2, 3]]);
});

test('no changes means empty diff', function () {
  var a = FD.fromRows.apply(null, (function (r) { return [r.people, r.partners, r.parent_child]; })(FD.toRows(tree())));
  eq(FD.isEmpty(FD.diff(a, FD.clone(a))), true);
});

test('first sync of a fresh tree inserts everything', function () {
  var d = FD.diff(null, tree());
  eq(d.upsert.length, 3); eq(d.addPartners.length, 1); eq(d.addPc.length, 2); eq(d.del, []);
});

test('edit, add child and delete are detected', function () {
  var a = tree(), b = FD.clone(a);
  b.people[0].bio = 'коваль';
  b.people.push({ id: 4, name: 'Оля', g: 'f', gen: 2 }); b.pc.push([3, 4]);
  var d = FD.diff(a, b);
  eq(d.upsert.map(function (r) { return r.id; }), [4]);
  eq(d.update, [{ id: 1, fields: { bio: 'коваль' } }]);
  eq(d.addPc, [{ parent: 3, child: 4 }]);
  var c = FD.clone(b);
  c.people = c.people.filter(function (p) { return p.id !== 4; }); c.pc = c.pc.filter(function (e) { return e[1] !== 4; });
  d = FD.diff(b, c);
  eq(d.del, [4]); eq(d.delPc, [{ parent: 3, child: 4 }]); eq(d.upsert, []); eq(d.update, []);
});

test('two phones editing different fields of one person both keep their edit', function () {
  /* server and both phones start the same; mom writes a bio, I (with a stale copy) fix the years */
  var server = FD.toRows(tree()).people[2], myCopy = tree();
  var momEdit = FD.clone(myCopy); momEdit.people[2].bio = 'Вчитель';
  var mine = FD.clone(myCopy); mine.people[2].years = '1960 – 2020';
  [FD.diff(myCopy, momEdit), FD.diff(myCopy, mine)].forEach(function (d) {
    eq(d.upsert, [], 'existing person must not be sent whole');
    d.update.forEach(function (u) { Object.keys(u.fields).forEach(function (k) { server[k] = u.fields[k]; }); });
  });
  eq(server.bio, 'Вчитель'); eq(server.years, '1960 – 2020');
});

test('replaced or removed photos become orphans, pending uploads do not', function () {
  var a = tree(), b = FD.clone(a);
  b.people[2].photo = 'data:image/jpeg;base64,xx';
  eq(FD.diff(a, b).orphanPhotos, ['3-1.jpg']);
  eq(FD.diff(b, a).orphanPhotos, []);
});

test('ids from two devices do not clash and stay safe integers', function () {
  var x = FD.newId(1765300000000, 0.123), y = FD.newId(1765300000000, 0.124);
  eq(x !== y, true); eq(Number.isSafeInteger(FD.newId(4102444800000, 0.999)), true);
});

test('backup round-trip and prototype import', function () {
  var S = tree(), file = JSON.stringify(FD.toBackup(S, new Date(0)));
  var back = FD.parseBackup(file);
  eq(back.people.length, 3); eq(back.partners, [[2, 1]]); eq(back.pc, [[1, 3], [2, 3]]);
  var proto = JSON.stringify({ next: 3, demo: false, people: [{ id: 1, name: 'A', g: 'x', gen: 0, photo: 'data:image/jpeg;base64,zz' }, { id: 2, name: 'B', gen: 1 }], partners: [[1, 1]], pc: [[1, 2], [1, 2], [1, 9]] });
  var p = FD.parseBackup(proto);
  eq(p.people[0].g, ''); eq(p.partners, []); eq(p.pc, [[1, 2]]);
});

test('short name under a circle keeps the first two words', function () {
  eq(FD.shortName('Дзумедзей-Макаровська Юлія Тарасівна'), 'Дзумедзей-Макаровська Юлія');
  eq(FD.shortName('  Макаровський   Тарас Юрійович '), 'Макаровський Тарас');
  eq(FD.shortName('Іван'), 'Іван');
  eq(FD.shortName(''), '');
});

test('the same sky cell always has the same few stars', function () {
  eq(JSON.stringify(FD.cellStars(3, -7)), JSON.stringify(FD.cellStars(3, -7)));
  var total = 0, differ = false;
  for (var x = -10; x < 10; x++) for (var y = -10; y < 10; y++) {
    var s = FD.cellStars(x, y); total += s.length;
    eq(s.length >= 1 && s.length <= 5, true, x + ',' + y);
    s.forEach(function (t) { eq(t.x >= 0 && t.x < 1 && t.y >= 0 && t.y < 1 && t.r > 0 && t.a > 0 && t.a <= 1, true); });
    if (JSON.stringify(s) !== JSON.stringify(FD.cellStars(x + 1, y))) differ = true;
  }
  eq(differ, true);
  eq(total > 400 * 2 && total < 400 * 4, true, 'average about 3 a cell, got ' + total / 400);
});

test('layout keeps lines from crossing when an in-law family joins', function () {
  // 1+2 -> 5; 3+4 -> 6, 7; 5+6 -> 10; 7+8 -> 11, 12; in-laws 9+13 -> 14, 15; 10+14 married.
  // The old layout put 9+13 at the right edge and crossed 14's line with 11's and 12's.
  var P = function (id, gen) { return { id: id, name: 'P' + id, g: '', gen: gen }; };
  var people = [P(10, 2), P(5, 1), P(6, 1), P(1, 0), P(2, 0), P(3, 0), P(4, 0), P(14, 2), P(11, 2), P(12, 2), P(7, 1), P(8, 1), P(9, 1), P(13, 1), P(15, 2)];
  var partners = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 13], [10, 14]];
  var pc = [[1, 5], [2, 5], [3, 6], [4, 6], [3, 7], [4, 7], [5, 10], [6, 10], [7, 11], [8, 11], [7, 12], [8, 12], [9, 14], [13, 14], [9, 15], [13, 15]];
  var L = FD.layout(people, partners, pc, 120, 150);
  eq(FD.crossings(people, partners, pc, L.pos), 0);
  partners.forEach(function (e) { eq(Math.abs(L.pos[e[0]].x - L.pos[e[1]].x), 120, 'partners side by side ' + e); });
  people.forEach(function (a) { people.forEach(function (b) {
    if (a.id < b.id && L.pos[a.id].y === L.pos[b.id].y) eq(Math.abs(L.pos[a.id].x - L.pos[b.id].x) >= 119, true, 'no overlap ' + a.id + ',' + b.id);
  }); });
  eq(JSON.stringify(FD.layout(people, partners, pc, 120, 150)), JSON.stringify(L));
});

test('bad backup files are rejected with a message', function () {
  ['nope', '{}', JSON.stringify({ people: [{ id: 1 }, { id: 1 }], partners: [], pc: [] })].forEach(function (t) {
    var threw = false; try { FD.parseBackup(t); } catch (e) { threw = !!e.message; }
    eq(threw, true, t);
  });
});

var failed = results.filter(function (r) { return r.indexOf('FAIL') === 0; }).length;
if (typeof document !== 'undefined') {
  document.getElementById('out').textContent = results.join('\n') + '\n\n' + (failed ? failed + ' failed' : 'all passed');
} else {
  console.log(results.join('\n'));
  if (failed) { console.log(failed + ' failed'); process.exitCode = 1; } else console.log('all passed');
}
