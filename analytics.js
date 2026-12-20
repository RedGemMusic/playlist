'use strict';
// Analytics tab (#analytics) and user profiles (#analytics/<username>), computed
// in the browser from the same data/library.json as the table (library.js loads
// it and calls renderAnalytics). Live playlist songs only; each rater's latest
// rating. Deliberately NO request or play counts: nothing here should steer what
// people request.
//
// Comparisons with "the community" use the OTHER raters' plain average for the
// song (the user's own rating left out), on songs at least 2 others have rated.

const AN = {
    // Adjustable on the page (Top OSTs / Tag rankings boxes); these are the defaults.
    ostMinSongs: 5, ostMinRatings: 25,
    tagMinSongs: 10, tagMinRatings: 30,
};
const AN_DEFAULTS = { ...AN };
const RULES = {
    songMinRaters: 4,      // Most divisive / Unanimous picks
    looMinOthers: 2,       // a song counts in a user's comparisons when this many OTHERS rated it
    userMinRatings: 50,    // community accolades
    userMinCompared: 10,
    twinMinShared: 30,     // taste twins: songs both rated
    // Profiles
    pDistMin: 10, pCompareMin: 10, pOstMinSongs: 3, pTagMinSongs: 5,
};
const TOP = 5;
const LOCKED = 'Rate more songs to unlock this!';

let A = null;                       // computed once per page load
const open = new Set();             // ranked lists showing in full
let histMode = 'songs';
const BINS = [0.1, 0.2, 0.5, 1];      // histogram bar widths offered; the first is the default
let binSize = BINS[0];

const r2 = x => x.toFixed(2);
const signed = x => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(2);
const mean = a => a.reduce((t, x) => t + x, 0) / a.length;
const userLink = name => `<a class="ulink" href="#analytics/${encodeURIComponent(name)}">${esc(name)}</a>`;
const songLabel = s => `${esc(s.title)} <span class="sub">${esc(s.game)}</span>`;
const lock = hint => `<div class="lock">${LOCKED}${hint ? `<span>${esc(hint)}</span>` : ''}</div>`;

function pearson(x, y) {
    const n = x.length, mx = mean(x), my = mean(y);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

// ------------------------------------------------------------------ compute

function computeAnalytics() {
    const songs = lists.live.filter(s => s.ratings.length);
    const users = new Map();          // userKey -> user
    for (const s of songs) {
        const n = s.ratings.length, sum = s.ratings.reduce((t, x) => t + x.r, 0);
        s.mean = sum / n;
        s.sd = Math.sqrt(s.ratings.reduce((t, x) => t + (x.r - s.mean) ** 2, 0) / n);
        for (const rt of s.ratings) {
            let u = users.get(rt.userKey);
            if (!u) users.set(rt.userKey, u = { name: rt.user, key: rt.userKey, list: [], cmp: [], by: new Map() });
            u.list.push({ s, r: rt.r });
            u.by.set(s, rt.r);
            if (n - 1 >= RULES.looMinOthers) {
                const others = (sum - rt.r) / (n - 1);
                u.cmp.push({ s, r: rt.r, others, d: rt.r - others });
            }
        }
    }
    for (const u of users.values()) {
        u.n = u.list.length;
        u.avg = mean(u.list.map(x => x.r));
        u.bias = u.cmp.length ? mean(u.cmp.map(x => x.d)) : null;
        u.hot = u.cmp.length ? mean(u.cmp.map(x => Math.abs(x.d))) : null;
        u.eligible = u.n >= RULES.userMinRatings && u.cmp.length >= RULES.userMinCompared;
    }

    // Every pair of raters with enough songs in common (profiles use all of them).
    const all = [...users.values()].sort((a, b) => a.key.localeCompare(b.key));
    const pairs = [];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        let a = all[i], b = all[j];
        if (a.by.size > b.by.size) [a, b] = [b, a];
        const x = [], y = [];
        for (const [s, r] of a.by) if (b.by.has(s)) { x.push(r); y.push(b.by.get(s)); }
        if (x.length < RULES.twinMinShared) continue;
        const r = pearson(x, y);
        if (r != null) pairs.push({ a: all[i], b: all[j], r, shared: x.length });
    }
    pairs.sort((p, q) => q.r - p.r || q.shared - p.shared);

    const el = all.filter(u => u.eligible);
    const elPairs = pairs.filter(p => p.a.eligible && p.b.eligible);
    const boards = {
        agree: [...el].sort((a, b) => a.hot - b.hot),
        hot: [...el].sort((a, b) => b.hot - a.hot),
        generous: [...el].sort((a, b) => b.bias - a.bias),
        harsh: [...el].sort((a, b) => a.bias - b.bias),
        twins: elPairs,
        opp: [...elPairs].sort((p, q) => p.r - q.r || q.shared - p.shared),
    };
    const multi = songs.filter(s => s.ratings.length >= RULES.songMinRaters);
    A = {
        songs, users, all, pairs, boards,
        divisive: [...multi].sort((a, b) => b.sd - a.sd || b.ratings.length - a.ratings.length),
        unanimous: [...multi].sort((a, b) => a.sd - b.sd || b.ratings.length - a.ratings.length || b.mean - a.mean),
    };
}

// Pooled average of every rating in each group (so songs with more ratings
// weigh more), for groups with at least minSongs rated songs and minRatings ratings.
function groupRanking(items, keysOf, minSongs, minRatings) {
    const g = new Map();
    for (const { s, rs } of items) for (const k of keysOf(s)) {
        let e = g.get(k);
        if (!e) g.set(k, e = { name: k, songs: 0, n: 0, sum: 0 });
        e.songs++; e.n += rs.length; e.sum += rs.reduce((t, r) => t + r, 0);
    }
    return [...g.values()].filter(e => e.songs >= minSongs && e.n >= minRatings)
        .map(e => ({ ...e, avg: e.sum / e.n })).sort((a, b) => b.avg - a.avg || b.n - a.n);
}
const communityItems = () => A.songs.map(s => ({ s, rs: s.ratings.map(x => x.r) }));
const tagNames = s => [...new Map(s.tags.map(t => [t.toLowerCase(), t])).values()];

// ------------------------------------------------------------------ pieces

function ranked(id, rows, row, top = TOP) {
    const full = open.has(id);
    const list = full ? rows : rows.slice(0, top);
    return `<ol class="rank">${list.map((r, i) => `<li class="${i < 3 ? 'm' + (i + 1) : ''}"><span class="no">${i + 1}</span>${row(r, i)}</li>`).join('')}</ol>` +
        (rows.length > top ? `<button type="button" class="more" data-more="${id}">${full ? `Show top ${top}` : `Show full list (${fmt(rows.length)})`}</button>` : '');
}
const item = (main, sub, value, vsub) =>
    `<span class="main">${main}${sub ? `<span class="sub">${sub}</span>` : ''}</span><span class="v">${value}${vsub ? `<span class="sub">${vsub}</span>` : ''}</span>`;

const card = (title, crit, body, cls = '') =>
    `<section class="card ${cls}"><h2>${title}</h2>${crit ? `<p class="crit">${crit}</p>` : ''}${body}</section>`;

const numIn = (key, label) =>
    `<label class="cfg">${label} <input type="number" min="1" step="1" data-cfg="${key}" value="${AN[key]}"></label>`;

// Histogram as SVG. series[0] is drawn as full-width bars; series[1] (optional)
// as narrower bars on top. Bars are [lo, lo + bin) - bottom included, top
// excluded - from the lowest whole number up to 10, then one bar for exactly 10.
const binIndex = (v, lo, bin, nb) => v >= 10 ? nb : Math.max(0, Math.min(nb - 1, Math.floor((v - lo) / bin + 1e-7)));
function histogram(series, { pct, unit }) {
    const bin = binSize;
    const vals = series.flatMap(s => s.values);
    const lo = Math.min(Math.floor(Math.min(...vals)), 5), hi = 10;
    const nb = Math.round((hi - lo) / bin);          // regular bars; index nb is the 10.0 bar
    const counts = series.map(s => {
        const c = new Array(nb + 1).fill(0);
        for (const v of s.values) c[binIndex(v, lo, bin, nb)]++;
        return pct ? c.map(x => x / s.values.length * 100) : c;
    });
    const W = 800, H = 260, L = 46, R = 10, T = 12, B = 34, pw = W - L - R, ph = H - T - B;
    const gap = 0.6;                                  // space (in bars) before the 10.0 bar
    const bw = pw / (nb + 1 + gap);
    const xOf = k => L + (k < nb ? k : nb + gap) * bw;
    const max = Math.max(...counts.flat()) || 1;
    const step = niceStep(max / 4);
    const top = Math.ceil(max / step) * step;
    const y = v => T + ph - v / top * ph;
    const lbl = x => x.toFixed(1);
    let g = '';
    for (let v = 0; v <= top + 1e-9; v += step)
        g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${pct ? Math.round(v) + '%' : fmt(v)}</text>`;
    for (let x = lo; x < hi; x++) {
        const ex = xOf(Math.round((x - lo) / bin));
        g += `<line class="tick" x1="${ex}" x2="${ex}" y1="${T + ph}" y2="${T + ph + 5}"/><text class="ax" x="${ex}" y="${H - 12}" text-anchor="middle">${x}</text>`;
    }
    g += `<text class="ax" x="${xOf(nb) + bw / 2}" y="${H - 12}" text-anchor="middle">10</text>`;
    counts.forEach((c, si) => {
        const inset = si ? bw * 0.28 : Math.min(1, bw * 0.06);
        c.forEach((v, k) => {
            if (!v) return;
            const a = lo + k * bin;
            const range = k === nb ? 'exactly 10' : `${lbl(a)} to under ${lbl(a + bin)}`;
            const tip = `${series[si].label}: ${range} · ${pct ? v.toFixed(1) + '%' : fmt(v) + ' ' + unit}`;
            g += `<rect class="${series[si].cls}" x="${xOf(k) + inset}" y="${y(v)}" width="${Math.max(1, bw - 2 * inset)}" height="${T + ph - y(v)}"><title>${esc(tip)}</title></rect>`;
        });
    });
    return `<svg class="hist" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}
const binPicker = () => `<div class="seg bins"><span class="seg-l">Bar width</span>${BINS.map(b =>
    `<button type="button" data-bin="${b}" class="${binSize === b ? 'on' : ''}">${b.toFixed(1)}</button>`).join('')}</div>`;
const BIN_NOTE = 'Each bar includes its lower bound and stops just under the next (9.8 bar = 9.8 to under 10); exactly 10 has its own bar.';
function niceStep(x) {
    const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
function stats(values) {
    const v = [...values].sort((a, b) => a - b), m = mean(v);
    const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    const sd = Math.sqrt(mean(v.map(x => (x - m) ** 2)));
    return `mean ${r2(m)} · median ${r2(med)} · std dev ${r2(sd)}`;
}

// ------------------------------------------------------------------ overview

function overviewHtml() {
    const picker = profilePicker(null);

    const songsMode = histMode === 'songs';
    const values = songsMode ? A.songs.map(s => s.rating).filter(v => v != null) : A.songs.flatMap(s => s.ratings.map(x => x.r));
    const curve = card('Rating distribution',
        songsMode ? `Every rated song's community rating (as shown on stream) · ${fmt(values.length)} songs · ${stats(values)}`
                  : `Every individual rating · ${fmt(values.length)} ratings · ${stats(values)}`,
        `<div class="segs"><div class="seg">${[['songs', 'Song ratings'], ['ratings', 'Individual ratings']].map(([k, t]) =>
            `<button type="button" data-hist="${k}" class="${histMode === k ? 'on' : ''}">${t}</button>`).join('')}</div>${binPicker()}</div>` +
        histogram([{ values, cls: 'b1', label: songsMode ? 'Songs' : 'Ratings' }], { unit: songsMode ? 'songs' : 'ratings' }) +
        `<p class="crit">${BIN_NOTE}</p>`,
        'wide');

    const osts = groupRanking(communityItems(), s => [s.game], AN.ostMinSongs, AN.ostMinRatings);
    const ostCard = card('Top OSTs',
        `Average of every rating given to the soundtrack's songs.` +
        `<span class="cfgs">${numIn('ostMinSongs', 'Min. rated songs')}${numIn('ostMinRatings', 'Min. ratings')}` +
        `${AN.ostMinSongs !== AN_DEFAULTS.ostMinSongs || AN.ostMinRatings !== AN_DEFAULTS.ostMinRatings
            ? `<button type="button" class="more" data-reset="ost">Defaults (${AN_DEFAULTS.ostMinSongs} / ${AN_DEFAULTS.ostMinRatings})</button>` : '<span class="dflt">(defaults)</span>'}</span>`,
        osts.length ? ranked('ost', osts, e => item(esc(e.name), `${fmt(e.songs)} songs rated · ${fmt(e.n)} ratings`, r2(e.avg)))
                    : '<p class="lock">No soundtrack meets these minimums.</p>');

    const tags = groupRanking(communityItems(), tagNames, AN.tagMinSongs, AN.tagMinRatings);
    const tagCard = card('Tag rankings',
        `Average of every rating given to songs with the tag.` +
        `<span class="cfgs">${numIn('tagMinSongs', 'Min. rated songs')}${numIn('tagMinRatings', 'Min. ratings')}` +
        `${AN.tagMinSongs !== AN_DEFAULTS.tagMinSongs || AN.tagMinRatings !== AN_DEFAULTS.tagMinRatings
            ? `<button type="button" class="more" data-reset="tag">Defaults (${AN_DEFAULTS.tagMinSongs} / ${AN_DEFAULTS.tagMinRatings})</button>` : '<span class="dflt">(defaults)</span>'}</span>`,
        tags.length ? ranked('tags', tags, e => item(esc(e.name), `${fmt(e.songs)} songs rated · ${fmt(e.n)} ratings`, r2(e.avg)))
                    : '<p class="lock">No tag meets these minimums.</p>');

    const spread = s => `${r2(s.mean)} avg · ${s.ratings.length} raters · ${s.ratings[s.ratings.length - 1].r.toFixed(1)}–${s.ratings[0].r.toFixed(1)}`;
    const divCard = card('Most divisive', `Songs whose raters disagree the most (largest standard deviation) · songs with ${RULES.songMinRaters}+ raters`,
        ranked('div', A.divisive, s => item(songLabel(s), spread(s), '±' + r2(s.sd))));
    const unCard = card('Unanimous picks', `Songs whose raters agree the most (smallest standard deviation) · songs with ${RULES.songMinRaters}+ raters`,
        ranked('una', A.unanimous, s => item(songLabel(s), spread(s), '±' + r2(s.sd))));

    const ustat = u => `avg rating ${r2(u.avg)} · ${fmt(u.n)} ratings`;
    const b = A.boards;
    const pairCard = (title, crit, id, rows) => card(title, `${crit} · ${RULES.twinMinShared}+ songs in common`,
        rows.length ? ranked(id, rows, p => item(`${userLink(p.a.name)} &amp; ${userLink(p.b.name)}`, `${fmt(p.shared)} songs in common`, r2(p.r)))
                    : '<p class="lock">Nobody qualifies yet.</p>');
    const acc = [
        card('🤝 Most Agreeable', 'Closest, on average, to the other raters on the same songs',
            ranked('agree', b.agree, u => item(userLink(u.name), ustat(u), '±' + r2(u.hot)))),
        card('🔥 Hottest Take', 'Furthest, on average, from the other raters on the same songs',
            ranked('hot', b.hot, u => item(userLink(u.name), ustat(u), '±' + r2(u.hot)))),
        card('💖 Most Generous', 'Rates highest compared with the other raters on the same songs',
            ranked('gen', b.generous, u => item(userLink(u.name), ustat(u), signed(u.bias)))),
        card('🧊 Harshest Critic', 'Rates lowest compared with the other raters on the same songs',
            ranked('harsh', b.harsh, u => item(userLink(u.name), ustat(u), signed(u.bias)))),
        pairCard('👯 Taste Twins', 'The pairs whose ratings agree most (correlation)', 'twins', b.twins),
        pairCard('⚔️ Opinion Opponents', 'The pairs whose ratings agree least (correlation)', 'opp', b.opp),
    ];

    return `<div class="an-head">${picker}</div>
        <div class="an-grid">${curve}${ostCard}${tagCard}${divCard}${unCard}</div>
        <h2 class="an-h">Community accolades</h2>
        <p class="crit">Raters with ${RULES.userMinRatings}+ ratings. Click a name for their profile.</p>
        <div class="an-grid">${acc.join('')}</div>
        <p class="an-note">Live playlist songs only, using each rater's latest rating. "The other raters" means the average of everyone else's ratings for that song, on songs at least ${RULES.looMinOthers} others have rated.</p>`;
}

function profilePicker(cur) {
    return `<label class="picker">${cur ? '' : 'View a profile: '}<select data-profile>` +
        `<option value="">${cur ? '← Back to analytics' : 'Choose a rater…'}</option>` +
        A.all.slice().sort((a, b) => a.name.replace(/^@/, '').toLowerCase().localeCompare(b.name.replace(/^@/, '').toLowerCase()))
            .map(u => `<option value="${esc(u.name)}"${cur === u ? ' selected' : ''}>${esc(u.name)} (${fmt(u.n)})</option>`).join('') +
        '</select></label>';
}

// ------------------------------------------------------------------ profile

function profileHtml(u) {
    const id = k => `p:${u.key}:${k}`;
    const tile = (label, value, sub) => `<div class="tile"><span class="lbl">${label}</span><span class="val">${value}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;
    const rankOf = (board, k) => { const i = board.indexOf(u); return i < 0 ? '' : `#${i + 1} of ${board.length}${k ? ' ' + k : ''}`; };
    const enough = u.cmp.length >= RULES.pCompareMin;

    const tiles = [
        tile('Ratings', fmt(u.n)),
        tile('Average rating', r2(u.avg)),
        enough ? tile('Vs. other raters', signed(u.bias), u.bias > 0.05 ? 'rates higher' : u.bias < -0.05 ? 'rates lower' : 'right on average')
               : tile('Vs. other raters', '–', LOCKED),
        enough ? tile('Average difference', '±' + r2(u.hot), u.eligible ? rankOf(A.boards.agree, 'most agreeable') : 'from the other raters')
               : tile('Average difference', '–', LOCKED),
    ];

    const held = [];
    const b = A.boards;
    const inPair = p => p && (p.a === u || p.b === u);
    if (b.agree[0] === u) held.push('🤝 Most Agreeable');
    if (b.hot[0] === u) held.push('🔥 Hottest Take');
    if (b.generous[0] === u) held.push('💖 Most Generous');
    if (b.harsh[0] === u) held.push('🧊 Harshest Critic');
    if (inPair(b.twins[0])) held.push('👯 Taste Twins');
    if (inPair(b.opp[0])) held.push('⚔️ Opinion Opponents');
    const accolades = u.eligible
        ? (held.length ? `<div class="badges">${held.map(h => `<span class="badge">${h}</span>`).join('')}</div>` : '<p class="crit">No accolades held right now.</p>')
        : lock(`Community accolades need ${RULES.userMinRatings} ratings (${fmt(u.n)} so far).`);

    const everyone = A.songs.flatMap(s => s.ratings.map(x => x.r));
    const dist = u.n >= RULES.pDistMin
        ? `<div class="legend"><span class="k b2"></span>${esc(u.name)}<span class="k b1"></span>Everyone</div>` +
          binPicker() +
          histogram([{ values: everyone, cls: 'b1', label: 'Everyone' }, { values: u.list.map(x => x.r), cls: 'b2', label: u.name }], { pct: true }) +
          `<p class="crit">${BIN_NOTE}</p>`
        : lock(`Needs ${RULES.pDistMin} ratings.`);

    const mine = u.list.map(x => ({ s: x.s, rs: [x.r] }));
    const osts = groupRanking(mine, s => [s.game], RULES.pOstMinSongs, 1);
    const tags = groupRanking(mine, tagNames, RULES.pTagMinSongs, 1);
    const favs = [...u.list].sort((a, b) => b.r - a.r || (b.s.rating ?? 0) - (a.s.rating ?? 0));
    const dis = [...u.cmp].sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    const twins = A.pairs.filter(p => p.a === u || p.b === u);
    const opps = [...twins].sort((p, q) => p.r - q.r || q.shared - p.shared);
    const other = p => p.a === u ? p.b : p.a;

    return `<div class="an-head">${profilePicker(u)}</div>
        <h2 class="p-name">${esc(u.name)}</h2>
        <div class="tiles">${tiles.join('')}</div>
        <div class="an-grid">
        ${card('Accolades held', '', accolades)}
        ${card('Rating distribution', `Share of their ratings at each score, against everyone's`, dist, 'wide')}
        ${card('Top OSTs', `Their average for each soundtrack · ${RULES.pOstMinSongs}+ songs rated`,
            osts.length ? ranked(id('ost'), osts, e => item(esc(e.name), `${fmt(e.songs)} songs rated`, r2(e.avg))) : lock(`Needs ${RULES.pOstMinSongs} rated songs from one soundtrack.`))}
        ${card('Top tags', `Their average for each tag · ${RULES.pTagMinSongs}+ songs rated`,
            tags.length ? ranked(id('tags'), tags, e => item(esc(e.name), `${fmt(e.songs)} songs rated`, r2(e.avg))) : lock(`Needs ${RULES.pTagMinSongs} rated songs with one tag.`))}
        ${card('Favorite songs', 'Their highest-rated songs',
            ranked(id('fav'), favs, x => item(songLabel(x.s), x.s.rating != null ? `community ${r2(x.s.rating)}` : '', x.r.toFixed(1)), 10))}
        ${card('Biggest disagreements', `Where their rating differs most from the other raters' average`,
            enough ? ranked(id('dis'), dis, x => item(songLabel(x.s), `others ${r2(x.others)} · them ${x.r.toFixed(1)}`, signed(x.d)), 10)
                   : lock(`Needs ${RULES.pCompareMin} ratings on songs others have rated.`))}
        ${card('Taste twins', `Raters they agree with most (correlation) · ${RULES.twinMinShared}+ songs in common`,
            twins.length ? ranked(id('twin'), twins, p => item(userLink(other(p).name), `${fmt(p.shared)} songs in common`, r2(p.r)))
                         : lock(`Needs ${RULES.twinMinShared} songs in common with another rater.`))}
        ${card('Opinion opponents', `Raters they agree with least (correlation) · ${RULES.twinMinShared}+ songs in common`,
            opps.length ? ranked(id('opp'), opps, p => item(userLink(other(p).name), `${fmt(p.shared)} songs in common`, r2(p.r)))
                        : lock(`Needs ${RULES.twinMinShared} songs in common with another rater.`))}
        </div>`;
}

// ------------------------------------------------------------------ render

let wired = false;
function renderAnalytics(arg) {
    if (!A) computeAnalytics();
    const el = $('#analytics');
    const name = decodeURIComponent(arg || '').trim().toLowerCase();
    const key = name && !name.startsWith('@') && A.users.has('@' + name) ? '@' + name : name;
    if (name) {
        const u = A.users.get(key);
        el.innerHTML = u ? profileHtml(u)
            : `<div class="an-head">${profilePicker(null)}</div><p class="lock">No ratings from “${esc(decodeURIComponent(arg))}” on the live playlist yet.</p>`;
    } else el.innerHTML = overviewHtml();
    renderAnalytics.arg = arg;
    if (!wired) { wireAnalytics(el); wired = true; }
}
const rerender = () => renderAnalytics(renderAnalytics.arg);

function wireAnalytics(el) {
    el.addEventListener('click', e => {
        const t = e.target.closest('[data-more],[data-hist],[data-bin],[data-reset]');
        if (!t) return;
        if (t.dataset.more) { open.has(t.dataset.more) ? open.delete(t.dataset.more) : open.add(t.dataset.more); }
        else if (t.dataset.hist) histMode = t.dataset.hist;
        else if (t.dataset.bin) binSize = Number(t.dataset.bin);
        else for (const k of Object.keys(AN)) if (k.startsWith(t.dataset.reset)) AN[k] = AN_DEFAULTS[k];
        rerender();
    });
    el.addEventListener('change', e => {
        if (e.target.matches('[data-profile]')) {
            location.hash = e.target.value ? 'analytics/' + encodeURIComponent(e.target.value) : 'analytics';
        }
    });
    let t = 0;
    el.addEventListener('input', e => {
        const k = e.target.dataset.cfg;
        if (!k) return;
        const v = parseInt(e.target.value, 10);
        if (!(v >= 1)) return;
        clearTimeout(t);
        t = setTimeout(() => {
            AN[k] = v;
            rerender();
            const again = el.querySelector(`[data-cfg="${k}"]`);
            if (again) { again.focus(); try { const n = again.value.length; again.setSelectionRange(n, n); } catch (err) { /* number inputs */ } }
        }, 400);
    });
}
