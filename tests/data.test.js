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

/* ---------- a big realistic family, added the way a person does it in the app ----------
   [who, relation, new name, gender, text of the answer to the extra question] */
var STEPS = [
  [null, "first", "Тарас Коваленко", "m"],
  ["Тарас Коваленко", "parent", "Олена Коваленко", "f"],
  ["Тарас Коваленко", "parent", "Юрій Коваленко", "m"],
  ["Тарас Коваленко", "sibling", "Андрій Коваленко", "m"],
  ["Тарас Коваленко", "sibling", "Софія Ткачук", "f"],
  ["Тарас Коваленко", "anc2", "Іван Коваленко", "m", "Юрій"],
  ["Тарас Коваленко", "anc2", "Марія Коваленко", "f", "Юрій"],
  ["Тарас Коваленко", "anc2", "Петро Шевчук", "m", "Олена"],
  ["Тарас Коваленко", "anc2", "Ганна Шевчук", "f", "Олена"],
  ["Тарас Коваленко", "uncle", "Микола Коваленко", "m", "Юрій"],
  ["Тарас Коваленко", "uncle", "Оксана Мельник", "f", "Олена"],
  ["Микола Коваленко", "partner", "Людмила Коваленко", "f"],
  ["Микола Коваленко", "child", "Богдан Коваленко", "m"],
  ["Микола Коваленко", "child", "Ірина Коваленко", "f"],
  ["Оксана Мельник", "partner", "Сергій Мельник", "m"],
  ["Оксана Мельник", "child", "Дмитро Мельник", "m"],
  ["Оксана Мельник", "child", "Катерина Мельник", "f"],
  ["Тарас Коваленко", "uncle", "Степан Шевчук", "m", "Олена"],
  ["Степан Шевчук", "partner", "Надія Шевчук", "f"],
  ["Степан Шевчук", "child", "Роман Шевчук", "m"],
  ["Іван Коваленко", "parent", "Григорій Коваленко", "m"],
  ["Іван Коваленко", "parent", "Параска Коваленко", "f"],
  ["Ганна Шевчук", "parent", "Василь Бондар", "m"],
  ["Ганна Шевчук", "parent", "Євдокія Бондар", "f"],
  ["Ганна Шевчук", "sibling", "Федір Бондар", "m"],
  ["Федір Бондар", "partner", "Зінаїда Бондар", "f"],
  ["Федір Бондар", "child", "Віктор Бондар", "m"],
  ["Віктор Бондар", "partner", "Алла Бондар", "f"],
  ["Віктор Бондар", "child", "Назар Бондар", "m"],
  ["Тарас Коваленко", "partner", "Юлія Коваленко", "f"],
  ["Юлія Коваленко", "parent", "Олег Дзумедзей-Макаровський", "m"],
  ["Юлія Коваленко", "parent", "Тетяна Дзумедзей-Макаровська", "f"],
  ["Юлія Коваленко", "sibling", "Марко Дзумедзей-Макаровський", "m"],
  ["Тарас Коваленко", "child", "Соломія Бойко", "f"],
  ["Тарас Коваленко", "child", "Матвій Коваленко", "m"],
  ["Юрій Коваленко", "partner", "Світлана Гончар", "f"],
  ["Юрій Коваленко", "child", "Артем Коваленко", "m", "Світлана"],
  ["Світлана Гончар", "child", "Вероніка Гончар", "f", "невідомо"],
  ["Вероніка Гончар", "parent", "Павло Гончар", "m", "нова людина"],
  ["Софія Ткачук", "partner", "Максим Ткачук", "m"],
  ["Софія Ткачук", "child", "Злата Ткачук", "f"],
  ["Софія Ткачук", "child", "Остап Ткачук", "m"],
  ["Андрій Коваленко", "partner", "Наталія Коваленко", "f"],
  ["Андрій Коваленко", "child", "Давид Коваленко", "m"],
  ["Андрій Коваленко", "partner", "Інна Коваленко", "f"],
  ["Андрій Коваленко", "child", "Мілана Коваленко", "f", "Інна"],
  ["Катерина Мельник", "child", "Єва Мельник", "f"],
  ["Микола Коваленко", "sibling", "Лідія Коваленко", "f"],
  ["Богдан Коваленко", "partner", "Аліна Коваленко", "f"],
  ["Богдан Коваленко", "child", "Тимофій Коваленко", "m"],
  ["Дмитро Мельник", "partner", "Олеся Мельник", "f"],
  ["Дмитро Мельник", "child", "Ярина Мельник", "f"],
  ["Максим Ткачук", "parent", "Анатолій Ткачук", "m"],
  ["Максим Ткачук", "parent", "Раїса Ткачук", "f"],
  ["Марко Дзумедзей-Макаровський", "partner", "Діана Макаровська", "f"],
  ["Марко Дзумедзей-Макаровський", "child", "Лев Макаровський", "m"],
  ["Тарас Коваленко", "grandchild", "Устим Бойко", "m", "Соломія"],
  ["Соломія Бойко", "partner", "Ілля Бойко", "m"],
  ["Тарас Коваленко", "anc4", "Данило Коваленко", "m", "Григорій"],
  ["Петро Шевчук", "sibling", "Явдоха Шевчук", "f"]
];
// line crossings of the previous layout (famtree-v8) on the first N people of this family
var OLD_CROSS = { 10: 0, 20: 0, 30: 0, 40: 3, 50: 5, 60: 12 };
function build(steps) {
  var S = { people: [], partners: [], pc: [] }, n = 0, mk = function () { return ++n; };
  var id = function (name) { var p = S.people.find(function (x) { return x.name === name; }); if (!p) throw new Error('немає: ' + name); return p.id; };
  steps.forEach(function (s, i) {
    if (s[1] === 'first') { S.people.push({ id: mk(), name: s[2], g: s[3], gen: 0 }); return; }
    var sid = id(s[0]), q = FD.choices(S, s[1], sid), pick = null;
    if (s[4]) pick = q.opts.filter(function (o) { return o[1].indexOf(s[4]) >= 0; })[0][0];
    var r = FD.add(S, { name: s[2], g: s[3], rel: s[1], sid: sid, pick: pick }, mk);
    if (r.err) throw new Error((i + 1) + ' ' + s[2] + ': ' + r.err);
  });
  return { S: S, id: id };
}
function parents(T, name) { return T.S.pc.filter(function (e) { return e[1] === T.id(name); }).map(function (e) { return T.S.people.find(function (p) { return p.id === e[0]; }).name; }).sort(); }
function checkTree(S, what) {
  var GX = 120, GY = 170, L = FD.layout(S.people, S.partners, S.pc, GX, GY), rows = {};
  S.partners.forEach(function (e) { eq(L.pos[e[0]].y, L.pos[e[1]].y, what + ': partners on one row ' + e); });
  S.pc.forEach(function (e) { eq(L.pos[e[1]].y > L.pos[e[0]].y, true, what + ': child below parent ' + e); });
  S.people.forEach(function (p) { var y = L.pos[p.id].y; (rows[y] = rows[y] || []).push(L.pos[p.id].x); });
  Object.keys(rows).forEach(function (y) { rows[y].sort(function (a, b) { return a - b; }).forEach(function (x, i, r) { if (i) eq(x - r[i - 1] >= GX, true, what + ': circles apart on row ' + y); }); });
  return { rows: Object.keys(rows).length, cross: FD.crossings(S.people, S.partners, S.pc, L.pos, GX), pos: L.pos, width: L.bd[1] - L.bd[0] };
}

test('big family: every child has both known parents, also after 2 marriages', function () {
  var T = build(STEPS);
  eq(T.S.people.length, STEPS.length + 1, 'one stand-in parent for Петро and his sister');
  var both = { 'Андрій Коваленко': ['Олена Коваленко', 'Юрій Коваленко'], 'Софія Ткачук': ['Олена Коваленко', 'Юрій Коваленко'],
    'Богдан Коваленко': ['Людмила Коваленко', 'Микола Коваленко'], 'Роман Шевчук': ['Надія Шевчук', 'Степан Шевчук'], 'Федір Бондар': ['Василь Бондар', 'Євдокія Бондар'],
    'Марко Дзумедзей-Макаровський': ['Олег Дзумедзей-Макаровський', 'Тетяна Дзумедзей-Макаровська'],
    'Артем Коваленко': ['Світлана Гончар', 'Юрій Коваленко'], 'Вероніка Гончар': ['Павло Гончар', 'Світлана Гончар'], 'Давид Коваленко': ['Андрій Коваленко', 'Наталія Коваленко'],
    'Мілана Коваленко': ['Андрій Коваленко', 'Інна Коваленко'], 'Устим Бойко': ['Ілля Бойко', 'Соломія Бойко'], 'Єва Мельник': ['Катерина Мельник'] };
  Object.keys(both).forEach(function (n) { eq(parents(T, n), both[n].sort(), n); });
});

test('big family: rows grow up and down, nothing overlaps, few crossings', function () {
  for (var n = 10; n <= STEPS.length; n += 10) {
    var r = checkTree(build(STEPS.slice(0, n)).S, n + ' people');
    // crossings of the previous layout (v8) on the same families; it must never get worse
    eq(r.cross <= OLD_CROSS[n], true, n + ' people: ' + r.cross + ' crossings, before ' + OLD_CROSS[n]);
  }
  eq(r.rows, 7);
  var T = build(STEPS), top = Math.min.apply(null, T.S.people.map(function (p) { return r.pos[p.id].y; }));
  eq(r.pos[T.id('Данило Коваленко')].y, top, 'the oldest ancestor is on the top row');
  // the stored gen may be wrong (an old or edited backup): rows come from the links
  var bad = FD.clone(T.S); bad.people.forEach(function (p, i) { p.gen = i % 3; });
  eq(checkTree(bad, 'wrong gen').rows, 7);
});

test('a marriage between rows of different depth is levelled', function () {
  // 1 -> 2 -> 3 -> 4 and 5 -> 6; 4 marries 6, who sits two rows higher; their child is 7
  var S = { people: [1, 2, 3, 4, 5, 6, 7].map(function (i) { return { id: i, name: 'P' + i, g: '', gen: 0 }; }), partners: [[4, 6], [1, 6]], pc: [[1, 2], [2, 3], [3, 4], [5, 6], [4, 7], [6, 7]] };
  S.partners = [[4, 6]]; checkTree(S, 'plain');
  S.pc.push([1, 5]); checkTree(S, 'cousins of different generations');
});

test('who is who: labels and gender, seen from different people', function () {
  var T = build(STEPS), see = function (from, want) {
    var R = FD.relations(T.S, T.id(from));
    Object.keys(want).forEach(function (n) { eq(R[T.id(n)], want[n], from + ' -> ' + n); });
  };
  see('Тарас Коваленко', { 'Тарас Коваленко': 'це ти', 'Олена Коваленко': 'мати', 'Юрій Коваленко': 'батько', 'Андрій Коваленко': 'брат', 'Софія Ткачук': 'сестра',
    'Іван Коваленко': 'дід', 'Ганна Шевчук': 'баба', 'Григорій Коваленко': 'прадід', 'Євдокія Бондар': 'прабаба', 'Данило Коваленко': 'прапрадід',
    'Микола Коваленко': 'дядько', 'Оксана Мельник': 'тітка', 'Людмила Коваленко': 'тітка', 'Сергій Мельник': 'дядько', 'Богдан Коваленко': 'двоюрідний брат', 'Катерина Мельник': 'двоюрідна сестра',
    'Єва Мельник': 'двоюрідна племінниця', 'Аліна Коваленко': 'дружина двоюрідного брата', 'Федір Бондар': 'двоюрідний дід', 'Явдоха Шевчук': 'двоюрідна баба', 'Зінаїда Бондар': 'дружина двоюрідного діда', 'Віктор Бондар': 'двоюрідний дядько', 'Назар Бондар': 'троюрідний брат',
    'Юлія Коваленко': 'дружина', 'Олег Дзумедзей-Макаровський': 'тесть', 'Тетяна Дзумедзей-Макаровська': 'теща', 'Марко Дзумедзей-Макаровський': 'шурин', 'Діана Макаровська': 'дружина шурина', 'Лев Макаровський': 'племінник дружини',
    'Соломія Бойко': 'дочка', 'Матвій Коваленко': 'син', 'Ілля Бойко': 'зять', 'Устим Бойко': 'онук', 'Світлана Гончар': 'мачуха', 'Артем Коваленко': 'брат по батькові', 'Вероніка Гончар': 'зведена сестра',
    'Максим Ткачук': 'швагро', 'Злата Ткачук': 'племінниця', 'Інна Коваленко': 'братова', 'Давид Коваленко': 'племінник' });
  see('Юлія Коваленко', { 'Тарас Коваленко': 'чоловік', 'Юрій Коваленко': 'свекор', 'Олена Коваленко': 'свекруха', 'Андрій Коваленко': 'дівер', 'Софія Ткачук': 'зовиця', 'Інна Коваленко': 'ятрівка', 'Максим Ткачук': 'чоловік зовиці', 'Іван Коваленко': 'дід чоловіка', 'Діана Макаровська': 'братова', 'Ілля Бойко': 'зять' });
  see('Юрій Коваленко', { 'Юлія Коваленко': 'невістка', 'Максим Ткачук': 'зять', 'Анатолій Ткачук': 'сват', 'Тетяна Дзумедзей-Макаровська': 'сваха', 'Вероніка Гончар': 'падчерка', 'Устим Бойко': 'правнук', 'Злата Ткачук': 'онука' });
  see('Вероніка Гончар', { 'Юрій Коваленко': 'вітчим', 'Артем Коваленко': 'брат по матері', 'Софія Ткачук': 'зведена сестра' });
  see('Микола Коваленко', { 'Соломія Бойко': 'внучата племінниця', 'Устим Бойко': 'правнучатий племінник' });
  see('Марко Дзумедзей-Макаровський', { 'Тарас Коваленко': 'швагро', 'Юрій Коваленко': 'через шлюб' });
  // no label may be empty, and a label of the wrong gender may not appear for anybody
  var male = /(^|\s)(син|онук|правнук|батько|дід|прадід|прапрадід|брат|дядько|племінник|чоловік|зять|швагро|свекор|тесть|дівер|шурин|свояк|сват|вітчим|пасинок)(\s|$)/;
  var female = /(^|\s)(дочка|онука|правнучка|мати|баба|прабаба|прапрабаба|сестра|тітка|племінниця|дружина|невістка|братова|свекруха|теща|зовиця|своячка|ятрівка|сваха|мачуха|падчерка)(\s|$)/;
  T.S.people.forEach(function (me) {
    var R = FD.relations(T.S, me.id);
    T.S.people.forEach(function (p) {
      var first = R[p.id].replace(/^\S+(ий|а) (?=брат|сестра|дядько|тітка|дід|баба|племінни|пра)/, '').split(' ')[0];
      eq(!!R[p.id], true, me.name + ' -> ' + p.name);
      if (p.g === 'm') eq(female.test(first), false, me.name + ' -> ' + p.name + ': ' + R[p.id]);
      if (p.g === 'f') eq(male.test(first), false, me.name + ' -> ' + p.name + ': ' + R[p.id]);
    });
  });
});

test('second parent: asked, filled in and corrected', function () {
  var T = build([[null, 'first', 'Мама', 'f'], ['Мама', 'child', 'Донька', 'f'], ['Мама', 'child', 'Син', 'm']]), S = T.S, n = 50, mk = function () { return ++n; };
  // the father is added through one child only: the other child gets him too
  FD.add(S, { name: 'Тато', g: 'm', rel: 'parent', sid: T.id('Донька'), pick: null }, mk);
  eq(parents(T, 'Син'), ['Мама', 'Тато']);
  // a second husband must not become the father of the first one's children
  eq(FD.choices(S, 'partner', T.id('Мама')), null);
  FD.add(S, { name: 'Другий', g: '', rel: 'partner', sid: T.id('Мама') }, mk);
  eq(S.people.find(function (p) { return p.name === 'Другий'; }).g, 'm', 'gender from the wife');
  eq(parents(T, 'Син'), ['Мама', 'Тато']);
  // two husbands: no guess, the app asks
  eq(FD.choices(S, 'child', T.id('Мама')).def, '');
  eq(!!FD.add(S, { name: 'Х', g: 'm', rel: 'child', sid: T.id('Мама'), pick: '' }, mk).err, true);
  eq(S.people.some(function (p) { return p.name === 'Х'; }), false);
  // an old record with one parent only: one choice repairs it, another one takes it back
  S.pc = S.pc.filter(function (e) { return !(e[0] === T.id('Тато') && e[1] === T.id('Донька')); });
  eq(FD.secondParent(S, T.id('Донька')).other, 0);
  FD.setSecondParent(S, T.id('Донька'), T.id('Тато')); eq(parents(T, 'Донька'), ['Мама', 'Тато']);
  FD.setSecondParent(S, T.id('Донька'), T.id('Другий')); eq(parents(T, 'Донька'), ['Другий', 'Мама']);
  FD.setSecondParent(S, T.id('Донька'), 0); eq(parents(T, 'Донька'), ['Мама']);
  // with one husband a wrong choice can be taken back as well
  eq(FD.secondParent(build([[null, 'first', 'М', 'f'], ['М', 'partner', 'Ч', 'm'], ['М', 'child', 'Д', 'f']]).S, 3).opts.length, 2);
  // adding "батько" when the mother has husbands offers them instead of making a double
  var q = FD.choices(S, 'parent', T.id('Донька')), was = S.people.length;
  FD.add(S, { name: 'Тато', g: 'm', rel: 'parent', sid: T.id('Донька'), pick: q.opts[0][0] }, mk);
  eq(S.people.length, was); eq(parents(T, 'Донька'), ['Мама', 'Тато']);
});

test('a stand-in parent is replaced by the real one, not doubled', function () {
  var T = build([[null, 'first', 'Я', 'm'], ['Я', 'sibling', 'Брат', 'm']]), S = T.S, n = 50, mk = function () { return ++n; };
  eq(parents(T, 'Брат'), ['Невідомо']);
  FD.add(S, { name: 'Мама', g: 'f', rel: 'parent', sid: T.id('Я') }, mk);
  FD.add(S, { name: 'Тато', g: 'm', rel: 'parent', sid: T.id('Брат'), pick: '1' }, mk);
  eq(parents(T, 'Я'), ['Мама', 'Тато']); eq(parents(T, 'Брат'), ['Мама', 'Тато']);
  eq(!!FD.add(S, { name: 'Третій', g: 'm', rel: 'parent', sid: T.id('Я') }, mk).err, true);
  eq(S.people.length, 4);
});

test('names and roles under a circle break into short lines', function () {
  eq(FD.wrap('Дзумедзей-Макаровська Юлія', 13), ['Дзумедзей-', 'Макаровська', 'Юлія']);
  eq(FD.wrap('двоюрідна сестра', 16), ['двоюрідна сестра']);
  eq(FD.wrap('дружина двоюрідного брата', 16), ['дружина', 'двоюрідного', 'брата']);
  eq(FD.wrap('син/дочка', 16), ['син/дочка']);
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
