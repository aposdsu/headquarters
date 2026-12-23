/* The chapter blog (DESIGN.md › Layout › The chapter blog, built in milestone 4), announcement pop-ups and the announcement form's
   banner and pop-up sections (Components › Announcement pop-ups, Banner), and the Search results page, all decided 2026-12-08. Every name, post, date and picture is placeholder data.
   In the demo, rs:/rsm: acts change a screen's state (demo.js); blog:<command> acts go to BLOG.act below. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  // A deleted account's posts and comments stay, shown as "Former member" (Kingsley, 2026-12-17): no name, no initials, no author page.
  var FORMER = 'former';
  var nm = function (id) { return id === FORMER ? 'Former member' : U.name(D.member(id)); };
  function bav(id, size) { return id === FORMER ? '<span class="av s' + size + ' av-former" aria-hidden="true">' + I('user', size <= 24 ? 12 : 16) + '</span>' : U.av(id, size); }
  // The author's name: a link to their author page, or plain text for a former member, whose page is gone.
  function auName(id, cls, go) { return id === FORMER ? '<span class="' + cls + '">Former member</span>' : '<a href="#" class="' + cls + '" data-go="' + (go || 'blog-author:') + id + '">' + esc(nm(id)) + '</a>'; }
  var first = function (id) { return D.member(id).first; };

  // Lucide icons this file adds (ISC licence, copied from github.com/lucide-icons/lucide icons/*.svg, 2026-12-08).
  var ADD = {
    pin: '<path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />',
    heart: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />',
    'message-circle': '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" />',
    'share-2': '<circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.59" x2="15.42" y1="13.51" y2="17.49" /><line x1="15.41" x2="8.59" y1="6.51" y2="10.49" />',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" />',
    tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />',
    table: '<path d="M12 3v18" /><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M3 9h18" /><path d="M3 15h18" />'
  };
  for (var ic in ADD) if (!window.ICONS[ic]) window.ICONS[ic] = ADD[ic];
  // Chapter settings › Blog (a group of the one Settings page) and its summary line on phones.
  if (window.CH_GROUPS && !window.CH_GROUPS.some(function (g) { return g[0] === 'blog'; })) window.CH_GROUPS.splice(window.CH_GROUPS.length - 1, 0, ['blog', 'Blog', 'newspaper', 'ch-blog']); // before Google connection, which stays last
  if (window.CH_SUM) window.CH_SUM.blog = '4 categories';

  // What the demo changed (approving, sending back, unpublishing, deleting). Read only in the demo, so the canvas's frames stay as drawn.
  var DEMO = { approved: {}, sent: {}, unpub: {}, del: {}, created: [] };
  var DRAFT = {}; // the editor's typed title and text in the demo: { id, title, html }
  function dm(ctx) { return ctx && ctx.demo ? DEMO : { approved: {}, sent: {}, unpub: {}, del: {}, created: [] }; }

  // Older posts: the second batch the endless feed loads (the demo's stand-in for "the next 20").
  var OLDER = [
    { id: 'b11', title: 'Fall service fair: the numbers', by: 'pr', date: 'Dec 4, 2026', min: 3, cats: ['recap', 'service'], pub: true, reads: 44, cover: 'a', excerpt: 'Twelve partner organisations, 140 visitors and 38 sign-ups for spring projects. Here’s what worked and what we’d change.' },
    { id: 'b12', title: 'Spotlight: the alumni who still show up', by: 'hp', date: 'Nov 20, 2026', min: 4, cats: ['spotlight'], pub: true, reads: 39, cover: 'b', excerpt: 'Ben Carter graduated in 2019 and hasn’t missed a canyon cleanup since. We asked him why.' },
    { id: 'b13', title: 'Thanksgiving potluck recap', by: 'en', date: 'Nov 22, 2026', min: 2, cats: ['recap', 'fellowship'], pub: false, reads: 51, cover: null, excerpt: 'Four kinds of stuffing, one oven, and a chapter that now knows Grace makes the best pie.' },
    { id: 'b14', title: 'How credit for service hours works', by: 'df', date: 'Oct 30, 2026', min: 5, cats: ['service'], pub: false, reads: 66, cover: 'c', excerpt: 'Signing up, checking in, and what happens when an event is closed. A guide for new members, from the people who close events.' },
    { id: 'b15', title: 'Fellowship retreat sign-ups are open', by: 'am', date: 'Oct 12, 2026', min: 1, cats: ['fellowship'], pub: true, reads: 28, cover: 'd', excerpt: 'Two nights in Idyllwild in November. Here’s what it costs, what to bring and how carpools will work.' }
  ];
  // What every blog has (Kingsley, 2026-12-08): tags, views (author and publishers only), likes, an "Edited" date, the featured post.
  var EXTRA = {
    b1: { tags: ['beach', 'mission-bay', 'cleanup'], views: 212, likes: 14, edited: 'Mar 15', featured: true },
    b2: { tags: ['treasurer'], views: 188, likes: 22 }, b3: { tags: ['retreat', 'leadership'], views: 140, likes: 9 }, b4: { tags: ['food-bank'], views: 97, likes: 4 },
    b5: { tags: ['social', 'skating'], views: 161, likes: 18, edited: 'Feb 20' }, b6: { tags: ['pnm-class'], views: 230, likes: 31 }
  };
  function ex(p) { var E = window.TD ? TD.get('blog.extra', {}) : {}; return E[p.id] || EXTRA[p.id] || { tags: [], views: p.reads || 0, likes: 0 }; }
  // A test data set's own (js/testdata.js): older posts, the archive's months, each post's comments, posts with comments off, the featured
  // post, and per (the endless feed's batch: the set's posts load that many at a time).
  function older() { return window.TD ? TD.get('blog.older', OLDER) : OLDER; }
  var FORMER_POST = { id: 'bf', title: 'Three years of canyon cleanups', by: FORMER, date: 'Feb 6', full: 'Sat, Feb 6, 2027', min: 4, cats: ['service', 'recap'], pub: true, reads: 73, cover: 'c', in30: false, excerpt: 'Every second Saturday since Fall 2023, the same canyon, the same trail and a lot of the same people. What changed, and what didn’t.' };
  var FORMER_CMTS = [{ id: 'cf', by: FORMER, when: 'Mar 13', text: 'Hauled the most bags of anyone that day and still came back for round two.', replies: [{ id: 'cfr', by: 'jl', when: 'Mar 13', text: 'Missing this energy already.' }] }];
  function months() { return window.TD ? TD.get('blog.months', MONTHS) : MONTHS; }
  // How many comments a post has, replies included (the Comment button and the Comments counter show the same number).
  function cmtCount(list) { return list.reduce(function (n, c) { return n + 1 + (c.replies || []).length; }, 0); }
  function cmtsOf(p) { var C = window.TD ? TD.get('blog.comments', {}) : {}; return C[p.id] ? C[p.id].slice() : p.id === 'b1' ? COMMENTS.slice() : p.id === 'bf' ? [COMMENTS[1]] : []; }
  function featDefault() { return window.TD ? TD.get('blog.featured', 'b1') : 'b1'; }
  function perBatch() { return window.TD ? TD.get('blog.per', 0) : 0; }
  function sched() { return window.TD ? TD.get('blog.sched', SCHED) : SCHED; }
  // A scheduled post of the demo member's (Your drafts › Scheduled).
  var SCHED = [{ id: 'b10', title: 'Spring retreat packing list', by: 'ak', date: 'Mar 19', full: 'Fri, Mar 19, 2027', min: 2, cats: ['fellowship'], pub: true, reads: 0, cover: 'forest', st: 'scheduled', edited: 'Publishes Fri, Mar 19, 9:00 AM', excerpt: 'Sleeping bag, a warm layer, a water bottle and your HQ sign-up. Here’s the full list.' }];
  // Comments on the first post (members only; replies one level deep).
  var COMMENTS = [
    { id: 'c1', by: 'hp', when: '2h ago', text: 'This was the best cleanup yet. The crab deserves its own spotlight post.', replies: [{ id: 'c1r', by: 'jl', when: '1h ago', text: 'Working on it.' }] },
    { id: 'c2', by: 'nw', when: '40m ago', text: 'Thanks to everyone who drove. Count me in for the spring date.' }
  ];
  // The author's bio comes from their profile's About field.
  var BIOS = { jl: 'Historian. Takes the photos, writes the recaps, and keeps the chapter scrapbook.', hp: 'VP Fellowship. Plans the socials and the formal.', pr: 'VP Service. Finds the projects and the partners.', am: 'VP Leadership. Runs the workshops and the retreat.', en: 'Active since Spring 2024. Always on the carpool list.', df: 'President. Chairs the chapter meeting every Sunday.', ak: 'Secretary. Keeps the minutes and the calendar.' };
  // The archive by month: [key, name, count].
  var MONTHS = [['2027-03', 'March 2027', 4], ['2027-02', 'February 2027', 3], ['2026-12', 'December 2026', 1], ['2026-11', 'November 2026', 2], ['2026-10', 'October 2026', 2]];
  function monthOf(p) { var m = /^(\w{3}) \d+(?:, (\d{4}))?/.exec(p.date) || []; var y = m[2] || '2027'; return y + '-' + { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' }[m[1]]; }
  function catName(k) { var c = (D.blogCats || []).filter(function (x) { return x[0] === k; })[0]; return c ? c[1] : k; }
  function allPosts() { return DEMO.created.concat(D.blog || [], sched(), older(), [FORMER_POST]); }
  function find(id) { return allPosts().filter(function (p) { return p.id === id; })[0]; }
  function status(p, ctx) { var x = dm(ctx); if (x.del[p.id]) return 'deleted'; if (x.unpub[p.id]) return 'draft'; if (x.sent[p.id]) return 'sent'; if (x.approved[p.id]) return 'published'; return p.st || 'published'; }
  function canPublish(ctx) { return ctx.role !== 'member'; } // "Publish blog posts": the executive board, to start
  function vis(p) { return p.pub ? U.lbl('accent', 'Public') : U.lbl('', 'Members only'); }
  // A category is a link drawn as the default label (Status label's one exception): it filters the Blog by that category.
  function catLinks(p) { return (p.cats || []).map(function (k) { return '<a href="#" class="lbl bl-cat" data-act="blog:cat:' + k + '" aria-label="Show ' + esc(catName(k)) + ' posts"><span class="lt">' + esc(catName(k)) + '</span></a>'; }).join(''); }
  function cover(p, cls) { return p.cover ? '<div class="bl-cover' + (cls ? ' ' + cls : '') + '" role="img" aria-label="Cover of ' + esc(p.title) + ' (placeholder image)">' + I('image', 24) + '</div>' : ''; }

  /* ================= The Blog page ================= */
  // st: tab feed | drafts | approve ; q ; fcat (a category key) ; fauth (a member id) ; fwho members | public ; fdate 30 | term | last | custom ;
  // sort new | old | read ; overlay filter | sort ; dd (an open select in the filter) ; batch 1 | 2 (the endless feed's batches) ; more (loading the next) ;
  // empty ; loading ; failed
  var DATES = [['', 'Any time'], ['30', 'Last 30 days'], ['term', 'This term'], ['last', 'Last term'], ['custom', 'Choose dates…']];
  var WHO = [['', 'Anyone'], ['members', 'Members only'], ['public', 'Public']];
  var SORTS = [['new', 'Newest'], ['old', 'Oldest'], ['read', 'Most read']];
  var AUTHORS = ['jl', 'hp', 'am', 'pr', 'en', 'df'];
  var IN30 = { b1: 1, b2: 1, b3: 1, b4: 1, b5: 1 };
  function feedList(ctx, st) {
    var x = dm(ctx), list = x.created.concat(D.blog || []).filter(function (p) { var s = status(p, ctx); return s === 'published'; });
    if ((x.approved.b7 || st.published === 'b7') && !x.del.b7) list = [find('b7')].concat(list.filter(function (p) { return p.id !== 'b7'; }));
    if (+st.batch >= 2 || st.fmonth || st.ftag) list = list.concat(older());
    if (st.former) list.splice(1, 0, FORMER_POST); // a former member's post in the feed
    var q = String(st.q || '').trim().toLowerCase();
    list = list.filter(function (p) {
      if (st.fcat && (p.cats || []).indexOf(st.fcat) < 0) return false;
      if (st.fauth && p.by !== st.fauth) return false;
      if (st.fwho === 'public' && !p.pub) return false;
      if (st.fwho === 'members' && p.pub) return false;
      if (st.fdate === '30' && !IN30[p.id] && !p.in30) return false;
      if (st.fdate === 'last') return false;
      if (st.fmonth && monthOf(p) !== st.fmonth) return false;
      if (st.ftag && ex(p).tags.indexOf(st.ftag) < 0) return false;
      if (q && (p.title + ' ' + p.excerpt + ' ' + nm(p.by)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    if (st.sort === 'old') list = list.slice().reverse();
    if (st.sort === 'read') list = list.slice().sort(function (a, b) { return b.reads - a.reads; });
    return list;
  }
  function nFilters(st) { return (st.fcat ? 1 : 0) + (st.fauth ? 1 : 0) + (st.fwho ? 1 : 0) + (st.fdate ? 1 : 0) + (st.fmonth ? 1 : 0) + (st.ftag ? 1 : 0); }
  // A post card (The Blog page › A post card): cover on the right on tablet and desktop, on top on phones.
  function card(ctx, p, featured) {
    var by = '<div class="bl-by">' + bav(p.by, 24) + auName(p.by, 'bl-au') + '<span class="bl-when tnum">· ' + esc(p.date.replace(/, 2026$/, '')) + ' · ' + p.min + ' min read</span><span class="bl-vis">' + vis(p) + '</span></div>';
    var feat = featured ? '<span class="lbl accent">' + I('pin', 16) + '<span class="lt">Featured</span></span>' : '';
    var text = '<div class="bl-txt">' + (feat || (p.cats && p.cats.length) ? '<div class="labels bl-cats">' + feat + catLinks(p) + '</div>' : '') +
      '<h2 class="t-section bl-title"><a href="#" class="bl-link" data-go="blog-post:' + p.id + '">' + esc(p.title) + '</a></h2><p class="bl-ex">' + esc(p.excerpt) + '</p>' + by + '</div>';
    // The featured post: its cover on top at the card's full width, at every size.
    return '<article class="bl-card' + (p.cover ? ' has-cover' : '') + (featured ? ' bl-feat' : '') + '">' + (isP(ctx) || featured ? cover(p, 'top') + text : text + cover(p, 'side')) + '</article>';
  }
  function skelCard(ctx) {
    var c = '<div class="bl-cover skel-block' + (isP(ctx) ? ' top' : ' side') + '"></div>', t = '<div class="bl-txt"><span class="skel" style="width:22%"></span><span class="skel" style="width:70%;margin-top:12px"></span><span class="skel" style="width:95%;margin-top:12px"></span><span class="skel" style="width:80%;margin-top:8px"></span><span class="skel" style="width:45%;margin-top:14px"></span></div>';
    return '<div class="bl-card has-cover bl-skel" aria-hidden="true">' + (isP(ctx) ? c + t : t + c) + '</div>';
  }
  // A select in the filter panel: its choices open under it; a choice sends rsm:blog:dd=|<key>=<value>.
  function fSelect(st, key, label, opts) {
    var cur = opts.filter(function (o) { return o[0] === (st[key] || ''); })[0] || opts[0], open = st.dd === key;
    var b = '<button type="button" class="inp select selbtn' + (open ? ' focus' : '') + '" aria-haspopup="listbox" aria-expanded="' + open + '" aria-label="' + esc(label) + ', ' + esc(cur[1]) + '" data-act="rsm:blog:dd=' + (open ? '' : key) + '"><span class="v"><span class="vt">' + esc(cur[1]) + '</span></span>' + I('chevron-down', 16) + '</button>';
    var items = opts.map(function (o) { var on = o[0] === cur[0]; return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + on + '" data-act="rsm:blog:dd=|batch=1|' + key + '=' + o[0] + '"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(o[1]) + '</span></a>'; }).join('');
    var search = key === 'fauth' && open ? '<div class="bl-csearch">' + U.input({ icon: 'search', ph: 'Search authors' }) + '</div>' : ''; // Author is a combobox with search
    return '<div class="field"><div class="f-label"><span>' + esc(label) + '</span></div><span class="sel-anchor">' + b + (open ? '<div class="popover menu open-in sel-menu" role="listbox" aria-label="' + esc(label) + '">' + search + items + '</div>' : '') + '</span></div>';
  }
  function filterPanel(ctx, st, n) {
    var cats = [['', 'Any category']].concat((D.blogCats || []).map(function (c) { return [c[0], c[1]]; }));
    var auth = [['', 'Anyone']].concat(AUTHORS.map(function (a) { return [a, nm(a)]; }));
    var body = fSelect(st, 'fcat', 'Category', cats) + fSelect(st, 'fauth', 'Author', auth) + fSelect(st, 'fwho', 'Who can read it', WHO) + fSelect(st, 'fdate', 'Date', DATES) +
      (isD(ctx) || !months().length ? '' : fSelect(st, 'fmonth', 'Month', [['', 'Any month']].concat(months().map(function (m) { return [m[0], m[1]]; })))) +
      (st.fdate === 'custom' ? '<div class="bl-dates">' + U.field({ label: 'From', inp: { value: 'Mar 1, 2027', icon: 'calendar' } }) + U.field({ label: 'To', inp: { value: 'Mar 15, 2027', icon: 'calendar' } }) + '</div>' : '');
    var CLEAR = 'rsm:blog:fcat=|fauth=|fwho=|fdate=|fmonth=|ftag=|dd=|batch=1';
    if (!isP(ctx)) return '<div class="popover open-in bl-fpop" role="dialog" aria-label="Filter posts">' + body + '<div class="bl-fpop-f"><a href="#" data-act="' + CLEAR + '">Clear all</a></div></div>';
    return SCR.sheet(ctx, { title: 'Filter posts', body: body, foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: CLEAR }) + '<span style="flex:1"></span>' + U.btn('Show ' + n + ' post' + (n === 1 ? '' : 's'), { v: 'primary', size: 'lg', act: 'rsm:blog:overlay=|dd=' }) });
  }
  function sortMenu(ctx, st) {
    var cur = st.sort || 'new';
    var items = SORTS.map(function (s) { var on = s[0] === cur; return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + on + '" data-act="rsm:blog:overlay=|sort=' + s[0] + '"><span class="bl-ck">' + (on ? I('check', 16) : '') + '</span>' + s[1] + '</a>'; }).join('');
    if (isP(ctx)) return SCR.sheet(ctx, { title: 'Sort posts', body: '<div class="more-list">' + items + '</div>' });
    return '<div class="popover menu open-in bl-spop" role="menu" aria-label="Sort posts">' + items + '</div>';
  }
  function myDrafts(ctx) {
    var x = dm(ctx);
    return x.created.filter(function (p) { return p.st === 'waiting'; }).concat(sched().filter(function (p) { return !x.approved[p.id] && !x.del[p.id]; }), (D.blog || []).filter(function (p) { return p.by === D.me && !x.del[p.id] && !x.approved[p.id]; }))
      .concat(Object.keys(x.unpub).filter(function (k) { return x.unpub[k] && find(k) && find(k).by !== D.me; }).map(find));
  }
  function waiting(ctx) { var x = dm(ctx); return x.created.concat(D.blog || []).filter(function (p) { return p.st === 'waiting' && !x.approved[p.id] && !x.sent[p.id] && !x.del[p.id]; }); }
  S.blog = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'feed', pub = canPublish(ctx), drafts = myDrafts(ctx), wait = waiting(ctx);
    if (st.sentNew) drafts = [{ id: 'b0', title: 'A morning at the food bank', by: 'ak', st: 'waiting' }].concat(drafts); // the post they just submitted
    if (st.published) wait = wait.filter(function (p) { return p.id !== st.published; });
    var head = SCR.pageHead(ctx, 'Blog', { action: { text: 'New post', icon: 'plus', go: 'blog-editor' } });
    var tabs = U.tabs([{ t: 'Feed', cur: tab === 'feed', act: 'rsm:blog:tab=feed|overlay=' }, { t: 'Your drafts', n: drafts.length, cur: tab === 'drafts', act: 'rsm:blog:tab=drafts|overlay=' }].concat(pub ? [{ t: 'Waiting for approval', n: wait.length, cur: tab === 'approve', act: 'rsm:blog:tab=approve|overlay=' }] : []));
    var GAP = isD(ctx) ? '' : '<div style="height:16px"></div>'; // phones and tablets: no search row under these tabs, so the space it would give
    if (st.failed) return { nav: 'blog', body: head + tabs + GAP + U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rs:blog:failed:false' }) + '</div>' }) };
    if (tab === 'drafts') {
      var rows = drafts.map(function (p) {
        var s = status(p, ctx), lab = s === 'sent' ? U.lbl('danger', 'Sent back') : s === 'waiting' ? U.lbl('attention', 'Waiting for approval') : s === 'scheduled' ? U.lbl('', 'Scheduled') : U.lbl('', 'Draft');
        var meta = s === 'sent' || s === 'scheduled' ? p.edited : s === 'waiting' ? 'Submitted just now' : dm(ctx).unpub[p.id] ? 'Unpublished just now' : p.edited || 'Edited 2h ago';
        return U.row({ title: p.title ? esc(p.title) : '<span class="muted">Untitled post</span>', meta: esc(meta), right: lab, link: true, go: s === 'waiting' ? 'blog-post:' + p.id : 'blog-editor:' + p.id });
      }).join('');
      return { nav: 'blog', body: head + tabs + GAP + U.box({ body: rows || U.emptyRow('No drafts.') }), toast: st.toast };
    }
    if (tab === 'approve' && pub) {
      var arows = wait.map(function (p) { return U.row({ lead: U.av(p.by, 32), title: esc(p.title), meta: esc(nm(p.by) + ' · submitted Sat, Mar 13'), link: true, go: 'blog-post:' + p.id }); }).join('');
      return { nav: 'blog', body: head + tabs + GAP + U.box({ body: arows || U.emptyRow('Nothing is waiting for approval.') }), toast: st.toast };
    }
    // The Feed: search, Filter and Sort, chips, then the cards in one endless column.
    var list = feedList(ctx, st), n = nFilters(st), ph = isP(ctx), inl = !ph;
    var search = U.input({ live: true, id: 'blog-q', icon: 'search', ph: 'Search posts', aria: 'Search posts', value: st.q || '', clear: !!st.q, clearAct: 'rsm:blog:q=|batch=1' });
    var fb = '<button type="button" class="btn' + (isD(ctx) ? '' : ' lg') + '" aria-expanded="' + (st.overlay === 'filter') + '" data-act="rsm:blog:dd=|overlay=' + (st.overlay === 'filter' ? '' : 'filter') + '">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (n ? U.counter(n) : '') + '</button>';
    var sortName = (SORTS.filter(function (s) { return s[0] === (st.sort || 'new'); })[0] || SORTS[0])[1];
    var sb = ph ? U.btn('', { v: 'icon', icon: 'arrow-up-down', aria: 'Sort, ' + sortName, size: 'lg', cls: 'bl-ib', act: 'rsm:blog:overlay=sort' }) : U.btn('Sort: ' + sortName, { icon: 'arrow-up-down', size: isD(ctx) ? null : 'lg', act: 'rsm:blog:dd=|overlay=' + (st.overlay === 'sort' ? '' : 'sort') });
    var anchor = function (b, pop) { return '<span class="menu-anchor bl-anchor">' + b + pop + '</span>'; };
    var row = '<div class="searchrow bl-sr">' + search + (inl && st.overlay === 'filter' ? anchor(fb, filterPanel(ctx, st, list.length)) : fb) + (inl && st.overlay === 'sort' ? anchor(sb, sortMenu(ctx, st)) : sb) + '</div>';
    var chip = function (label, val, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + label + ' ' + esc(val) + '" data-act="' + act + '">' + label + ' <b>' + esc(val) + '</b>' + I('x', 16) + '</button>'; };
    var lbl = function (opts, k) { return (opts.filter(function (o) { return o[0] === k; })[0] || ['', k])[1]; };
    var chips = n ? '<div class="chips">' + (st.fcat ? chip('Category', catName(st.fcat), 'rsm:blog:fcat=|batch=1') : '') + (st.ftag ? chip('Tag', st.ftag, 'rsm:blog:ftag=|batch=1') : '') + (st.fmonth ? chip('Month', lbl(months(), st.fmonth), 'rsm:blog:fmonth=|batch=1') : '') + (st.fauth ? chip('Author', nm(st.fauth), 'rsm:blog:fauth=|batch=1') : '') + (st.fwho ? chip('Who can read it', lbl(WHO, st.fwho), 'rsm:blog:fwho=|batch=1') : '') + (st.fdate ? chip('Date', lbl(DATES, st.fdate), 'rsm:blog:fdate=|batch=1') : '') +
      '<a href="#" data-act="rsm:blog:fcat=|fauth=|fwho=|fdate=|fmonth=|ftag=|batch=1">Clear filters</a></div>' : '';
    var feed;
    if (st.loading) feed = skelCard(ctx) + skelCard(ctx) + skelCard(ctx);
    else if (st.empty) feed = U.box({ body: U.empty({ icon: 'newspaper', title: 'No posts yet', text: 'Recaps, spotlights and stories from the chapter show up here.', btn: U.btn('Write a post', { size: bsz(ctx), go: 'blog-editor' }) }) });
    else if (!n && !st.q && !list.length && !feedList(ctx, {}).length) feed = U.box({ body: U.empty({ icon: 'newspaper', title: 'No posts yet', text: 'Recaps, spotlights and stories from the chapter show up here.', btn: U.btn('Write a post', { size: bsz(ctx), go: 'blog-editor' }) }) }); // nothing published yet (New chapter)
    else if (!list.length && st.q) feed = U.box({ body: U.empty({ icon: 'search', title: 'No posts match “' + String(st.q) + '”.', btn: U.btn('Clear search', { size: bsz(ctx), act: 'rsm:blog:q=|batch=1' }) }) });
    else if (!list.length) feed = U.box({ body: U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx), act: 'rsm:blog:fcat=|fauth=|fwho=|fdate=|batch=1' }) }) });
    else {
      var per = perBatch(), end = per ? n || st.q || list.length <= per * (+st.batch || 1) : +st.batch >= 2 || n || st.q;
      if (per && !n && !st.q) list = list.slice(0, per * (+st.batch || 1)); // a set's long feed: per posts at a time
      // The endless list (as the notifications page's): the next batch loads near the end; three skeleton cards while it comes.
      // The featured post first, on the plain feed only (no search, no filters, Newest).
      var featId = DEMO.featured !== undefined && ctx.demo ? DEMO.featured : featDefault(), featOn = featId && !n && !st.q && (st.sort || 'new') === 'new' && list.some(function (p) { return p.id === featId; });
      if (featOn) list = [find(featId)].concat(list.filter(function (p) { return p.id !== featId; }));
      feed = list.map(function (p) { return card(ctx, p, featOn && p.id === featId); }).join('') + (st.more ? skelCard(ctx) + skelCard(ctx) + skelCard(ctx) : '') +
        (end ? '<p class="bl-end t-small muted">That’s every post.</p>' : '<div class="bl-sentinel" data-blog-more aria-hidden="true"></div>');
    }
    var live = '<span class="sr-only" aria-live="polite">' + (+st.batch >= 2 && !st.more ? 'Loaded ' + (perBatch() || 5) + ' more posts.' : '') + '</span>';
    var overlay = ph && st.overlay === 'filter' ? filterPanel(ctx, st, feedList(ctx, st).length) : ph && st.overlay === 'sort' ? sortMenu(ctx, st) : '';
    // Desktop: the archive by month in a 256px right column (phones and tablets have it as the Filter panel's Month).
    var arch = isD(ctx) && !st.empty && months().length ? '<aside class="bl-arch">' + U.box({ title: 'Archive', body: months().map(function (m) { var on = st.fmonth === m[0]; return '<a href="#" class="row row-link bl-mo' + (on ? ' cur' : '') + '" data-act="rsm:blog:fmonth=' + (on ? '' : m[0]) + '|batch=2"' + (on ? ' aria-current="true"' : '') + '><div class="row-main"><div class="row-title">' + m[1] + '</div></div>' + U.counter(m[2]) + '</a>'; }).join('') }) + '</aside>' : '';
    var feedHtml = '<div class="bl-feed" aria-busy="' + !!st.more + '">' + feed + '</div>';
    return { nav: 'blog', body: head + tabs + row + chips + (arch ? '<div class="bl-cols">' + arch + '<div class="bl-feedcol">' + feedHtml + '</div></div>' : feedHtml) + live, overlay: overlay, toast: st.toast };
  };

  /* ================= The post page ================= */
  // st.id ; st.menu (its "…" open) ; st.overlay unpub | del | sendback ; st.as author (the author's view of a waiting post) ; st.approving ; st.sbErr ; st.notfound ; st.loading
  var BODY = {
    b1: ['Thirty-one of us met at De Anza Cove at 8 AM with gloves, buckets and far too much coffee. The Mission Bay conservancy gave us a stretch of shore from the boat launch to the playground, and a scale.',
      'By noon we’d filled 26 bags: 412 pounds, mostly plastic, two shopping carts and one very confused crab. The conservancy says it’s the most anyone has collected there this year.',
      'Thank you to the six members who drove. If you want to come next time, the spring date is already on Events:', { url: 'https://missionbayconservancy.org/volunteer' },
      'Photos from the day are in shared files.']
  };
  function bodyOf(p) { return BODY[p.id] || [p.excerpt, 'The rest of this post is placeholder text. It shows in the Rich-text editor’s styles, with its links’ preview cards and its images as readers see them.', (p.by === FORMER ? 'Questions? Ask the Service chair at the next chapter meeting.' : 'Questions? Ask ' + first(p.by) + ' at the next chapter meeting.')]; }
  function confirmDlg(ctx, o) {
    var main = U.btn(o.btn, { v: o.green ? 'primary' : 'danger', size: bsz(ctx), act: o.act }), cancel = U.btn('Cancel', { size: bsz(ctx), act: o.cancel, attrs: { 'data-autofocus': '' } });
    var body = '<p>' + o.text + '</p>' + (o.extra || '');
    return isP(ctx) ? SCR.sheet(ctx, { title: o.title, body: body, foot: main + cancel, stack: true }) : SCR.dialog(ctx, { title: o.title, body: body, foot: cancel + main });
  }
  S['blog-post'] = function (ctx, st) {
    st = st || {};
    var p = find(st.id || 'b1');
    if (p && st.coff == null && window.TD && TD.get('blog.coff', {})[p.id]) st.coff = 'true'; // a test data set's post with comments off
    var back = { nav: 'blog', back: 'Blog' };
    if (!p || st.notfound || status(p, ctx) === 'deleted') return { nav: 'blog', back: 'Blog', body: '<h1 class="t-page">Post not found</h1>' + U.box({ body: U.empty({ icon: 'newspaper', title: 'This post doesn’t exist or was deleted.', btn: U.btn('Back to Blog', { size: bsz(ctx), go: 'blog' }) }) }) };
    if (st.loading) return { nav: 'blog', back: 'Blog', body: '<article class="bl-post" aria-busy="true"><div class="bl-pcover skel-block"></div><span class="skel" style="width:60%;height:20px;margin-top:20px"></span><span class="skel" style="width:35%;margin-top:16px"></span>' + [90, 95, 80, 92, 70].map(function (w) { return '<span class="skel" style="width:' + w + '%;margin-top:16px"></span>'; }).join('') + '</article>' };
    if (st.toPublic) p = Object.assign({}, p, { pub: true }); // the same post, written for the chapter website
    var s = status(p, ctx), pub = canPublish(ctx), author = st.as === 'author' || p.by === D.me, d = isD(ctx);
    var flash = '', bar = null;
    if (s === 'waiting' && pub && st.as !== 'author') {
      var approve = U.btn('Approve and publish', { v: 'primary', size: d ? 'md' : 'bar', cls: d ? '' : 'grow', loading: !!st.approving, loadingText: 'Publishing…', act: 'blog:approve:' + p.id });
      var sendBack = U.btn('Send back…', { size: d ? 'md' : 'bar', act: 'rsm:blog-post:overlay=sendback|sbErr=' });
      flash = U.flash('attention', '<b>' + esc(nm(p.by)) + '</b> submitted this for approval on Sat, Mar 13.', p.pub ? 'It’s public: anyone can read it on the chapter website once it’s published.' : 'Only members can read it.', { extra: d ? '<div class="btn-row" style="margin-top:8px">' + approve + sendBack + '</div>' : '' });
      if (!d) bar = approve + sendBack;
    } else if (s === 'waiting') flash = U.flash('info', 'Waiting for approval. You’ll get a notification when it’s published or sent back.');
    var acts = (pub || author) && s !== 'waiting' ? '<div class="bl-acts">' + U.btn('Edit', { icon: 'pencil', size: bsz(ctx), go: 'blog-editor:' + p.id }) +
      '<span class="menu-anchor bl-anchor">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for this post', size: bsz(ctx), cls: 'bl-more', act: 'rsm:blog-post:menu=' + (st.menu ? '' : 'true') }) +
      (st.menu ? '<div class="popover menu open-in bl-pmenu" role="menu" aria-label="More for this post">' +
        (pub ? '<a href="#" class="menu-item" role="menuitem" data-act="blog:feature:' + p.id + '">' + I('pin', 16) + (featured(ctx) === p.id ? 'Stop featuring' : 'Feature at the top') + '</a>' : '') +
        '<a href="#" class="menu-item" role="menuitem" data-act="rsm:blog-post:menu=|coff=' + (st.coff ? '' : 'true') + '|toast=' + (st.coff ? 'Comments are on.' : 'Comments are off.') + '">' + I('message-circle', 16) + (st.coff ? 'Turn on comments' : 'Turn off comments') + '</a><div class="menu-div"></div>' +
        (pub && p.by !== FORMER ? '<a href="#" class="menu-item" role="menuitem" data-act="rsm:blog-post:menu=|overlay=unpub">Unpublish…</a><div class="menu-div"></div>' : '') + '<a href="#" class="menu-item danger" role="menuitem" data-act="rsm:blog-post:menu=|overlay=del">' + I('trash-2', 16) + 'Delete…</a></div>' : '') + '</span></div>' : '';
    // The byline: date, read time, "Edited Mar 15", and the view count for the author and publishers only.
    var x2 = ex(p), meta = esc(p.full || p.date) + ' · ' + p.min + ' min read' + (x2.edited ? ' · Edited ' + x2.edited : '') + ((pub || author) && x2.views ? ' · ' + x2.views + ' views' : '');
    var byline = '<div class="bl-pby">' + bav(p.by, 32) + '<div class="bl-pby-t">' + auName(p.by, 'bl-pau') + '<div class="t-small muted tnum">' + meta + '</div></div>' + (isP(ctx) ? '' : '<span class="bl-vis">' + vis(p) + '</span>') + '</div>';
    var cats = '<div class="labels bl-pcats">' + catLinks(p) + (isP(ctx) ? vis(p) : '') + '</div>';
    var body = '<div class="bl-pbody">' + U.linkText(bodyOf(p)) + (p.id === 'b1' ? '<figure class="bl-fig"><div class="ann-img" style="height:' + (isP(ctx) ? 200 : 320) + 'px;margin:0" role="img" aria-label="Members holding full bags on the shore (placeholder image)">' + I('image', 24) + '<span class="t-small">Placeholder image</span></div><figcaption class="t-small muted">26 bags, 412 pounds, one confused crab. Photo by Jordan Lee.</figcaption></figure>' : '') + '</div>';
    var overlay = '';
    if (st.overlay === 'unpub') overlay = confirmDlg(ctx, { title: 'Unpublish ' + p.title + '?', text: 'It goes back to ' + esc(nm(p.by)) + '’s drafts. Members stop seeing it' + (p.pub ? ', and it leaves the chapter website.' : '.'), btn: 'Unpublish', green: true, act: 'blog:unpub:' + p.id, cancel: 'rsm:blog-post:overlay=' });
    if (st.overlay === 'del') overlay = confirmDlg(ctx, { title: 'Delete ' + p.title + '?', text: 'It’s gone for good, from HQ' + (p.pub ? ' and the chapter website' : '') + '.', btn: 'Delete post', act: 'blog:del:' + p.id, cancel: 'rsm:blog-post:overlay=' });
    if (st.overlay === 'sendback') {
      var ta = '<div class="field' + (st.sbErr ? ' has-err' : '') + '"><div class="f-label"><label for="bl-note">Note to ' + esc(first(p.by)) + '</label></div><div class="f-hint">Say what to change. ' + esc(first(p.by)) + ' sees it above the post.</div><textarea class="ta' + (st.sbErr ? ' error' : '') + '" id="bl-note" rows="4" data-autofocus></textarea>' +
        (st.sbErr ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Write a note so ' + esc(first(p.by)) + ' knows what to change.</span></div>' : '') + '</div>';
      var sb = U.btn('Send back', { v: 'primary', size: bsz(ctx), act: 'blog:sendback:' + p.id }), cc = U.btn('Cancel', { size: bsz(ctx), act: 'rsm:blog-post:overlay=|sbErr=' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Send back ' + p.title, body: ta, foot: sb + cc, stack: true }) : SCR.dialog(ctx, { title: 'Send back ' + p.title, body: ta, foot: cc + sb });
    }
    if (st.overlay === 'cdel') overlay = confirmDlg(ctx, { title: 'Delete this comment?', text: cmtHas(p, st.cmt) ? 'Its replies go with it.' : 'It’s gone for good.', btn: 'Delete comment', act: 'rsm:blog-post:overlay=|cgone=' + (st.cmt || '') + '|toast=Comment deleted.', cancel: 'rsm:blog-post:overlay=' });
    var live = s === 'published';
    var html = '<article class="bl-post">' + (flash ? '<div class="bl-pflash">' + flash + '</div>' : '') + (p.cover ? cover(p, 'bl-pcover') : '') + cats + '<h1 class="t-page bl-ptitle">' + esc(p.title) + '</h1>' + byline + acts + body +
      (live ? tagsLine(p) + actionRow(ctx, st, p) + comments(ctx, st, p, pub || author) + prevNext(ctx, p) + related(ctx, p) : '') + '</article>';
    return { nav: back.nav, back: back.back, body: html, overlay: overlay, actionBar: bar, toast: st.toast };
  };

  /* ---------- The end of a post: tags, likes, comments, share, previous and next, related (What every blog has) ---------- */
  function featured(ctx) { return ctx.demo && DEMO.featured !== undefined ? DEMO.featured : featDefault(); }
  function tagsLine(p) { var t = ex(p).tags; return t.length ? '<div class="labels bl-tags">' + t.map(function (g) { return '<a href="#" class="lbl bl-cat" data-act="blog:tag:' + g + '" aria-label="Show posts tagged ' + esc(g) + '"><span class="lt">#' + esc(g) + '</span></a>'; }).join('') + '</div>' : ''; }
  function actionRow(ctx, st, p) {
    var liked = !!st.liked, n = ex(p).likes + (liked ? 1 : 0), bs = bsz(ctx), nc = cmtCount((st.fcmt ? FORMER_CMTS : []).concat(cmtsOf(p))) + (st.posted ? 1 : 0) - (st.cgone ? 1 : 0);
    var like = '<button type="button" class="btn ' + bs + ' bl-like' + (liked ? ' on' : '') + '" aria-pressed="' + liked + '" aria-label="Like, ' + n + ' likes" data-act="rsm:blog-post:liked=' + (liked ? '' : 'true') + '">' + I('heart', 16) + '<span class="lt tnum">' + n + '</span></button>';
    // Comments off: no Comment button; the count stays, as plain muted text after the icon, so earlier comments are still counted.
    var cm = st.coff ? '<span class="bl-ccount muted" aria-label="' + nc + (nc === 1 ? ' comment' : ' comments') + '">' + I('message-circle', 16) + '<span class="tnum" aria-hidden="true">' + nc + '</span></span>'
      : U.btn(String(nc), { icon: 'message-circle', size: bs, aria: 'Comments, ' + nc + '. Write one', act: 'blog:focuscomment' });
    var share = ctx.size === 'phone' ? U.btn('Share', { icon: 'share-2', size: bs, act: 'toast:Opens your phone’s share sheet.' })
      : '<span class="menu-anchor bl-anchor">' + U.btn('Share', { icon: 'share-2', size: bs, act: 'rsm:blog-post:share=' + (st.share ? '' : 'true') }) + (st.share ? '<div class="popover menu open-in bl-smenu" role="menu" aria-label="Share"><a href="#" class="menu-item" role="menuitem" data-act="rsm:blog-post:share=|toast=Link copied.">' + I('copy', 16) + 'Copy link</a></div>' : '') + '</span>';
    return '<div class="bl-arow">' + like + cm + share + '</div>';
  }
  function cmtHas(p, id) { return cmtsOf(p).concat(FORMER_CMTS).some(function (c) { return c.id === id && (c.replies || []).length > 0; }); }
  function cmt(c, reply, canDel, st) {
    if (st.cgone === c.id) return '';
    var del = canDel || c.by === D.me ? '<span class="menu-anchor bl-anchor bl-cmore">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + nm(c.by) + '’s comment', size: 'md', act: 'rsm:blog-post:cmenu=' + (st.cmenu === c.id ? '' : c.id) }) +
      (st.cmenu === c.id ? '<div class="popover menu open-in bl-pmenu" role="menu" aria-label="More for this comment"><a href="#" class="menu-item danger" role="menuitem" data-act="rsm:blog-post:cmenu=|overlay=cdel|cmt=' + c.id + '">' + I('trash-2', 16) + 'Delete comment…</a></div>' : '') + '</span>' : '';
    return '<div class="bl-c' + (reply ? ' reply' : '') + '">' + bav(c.by, 32) + '<div class="bl-cb"><div class="bl-ch">' + auName(c.by, 'bl-cn', 'profile:') + '<span class="t-small muted"> · ' + esc(c.when) + '</span>' + del + '</div><p>' + esc(c.text) + '</p>' +
      (reply ? '' : U.btn('Reply', { v: 'invisible', size: 'sm', act: 'blog:focuscomment' })) + '</div></div>' + (c.replies || []).map(function (r) { return cmt(r, true, canDel, st); }).join('');
  }
  function comments(ctx, st, p, canDel) {
    var list = cmtsOf(p);
    if (st.fcmt) list = FORMER_CMTS.concat(list);
    if (st.posted) list.push({ id: 'cn', by: D.me, when: 'Just now', text: st.posted });
    var body = st.cfail ? U.flash('danger', 'Couldn’t load the comments.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rsm:blog-post:cfail=' }) + '</div>' })
      : (list.length ? list.map(function (c) { return cmt(c, false, canDel, st); }).join('') : '<p class="t-small muted bl-cnone">No comments yet. Be the first.</p>') +
        (st.coff ? '<p class="t-small muted bl-coff">Comments are off for this post.</p>' : '<div class="bl-cnew"><textarea class="ta" id="bl-cnew" rows="2" aria-label="Add a comment" placeholder="Add a comment"></textarea><div class="btn-row" style="margin-top:8px">' + U.btn('Comment', { v: 'primary', size: bsz(ctx), act: 'blog:comment' }) + '</div></div>');
    return '<section class="bl-cmts" aria-label="Comments"><h2 class="t-section">Comments ' + U.counter(cmtCount(list) - (st.cgone ? 1 : 0)) + '</h2>' + body + '</section>';
  }
  // Previous and Next by publishing date among what the member can read; Related: sharing a category or tag.
  function readable(ctx) { return (D.blog || []).filter(function (q) { return status(q, ctx) === 'published'; }).concat(older()); }
  function prevNext(ctx, p) {
    var l = readable(ctx), i = l.map(function (q) { return q.id; }).indexOf(p.id); if (i < 0) return '';
    var box = function (q, label, cls) { return q ? '<a href="#" class="bl-pn ' + cls + '" data-go="blog-post:' + q.id + '"><span class="t-small muted">' + label + '</span><span class="bl-pnt">' + esc(q.title) + '</span></a>' : '<span class="bl-pn none"></span>'; };
    return '<nav class="bl-pns" aria-label="More posts">' + box(l[i + 1], 'Previous post', 'prev') + box(l[i - 1], 'Next post', 'next') + '</nav>';
  }
  function related(ctx, p) {
    var tg = ex(p).tags, r = readable(ctx).filter(function (q) { return q.id !== p.id && ((q.cats || []).some(function (c) { return (p.cats || []).indexOf(c) >= 0; }) || ex(q).tags.some(function (t) { return tg.indexOf(t) >= 0; })); }).slice(0, 3);
    if (!r.length) return '';
    return U.box({ title: 'Related posts', cls: 'bl-rel', body: r.map(function (q) { return U.row({ lead: q.cover ? '<span class="bl-cthumb" aria-hidden="true">' + I('image', 16) + '</span>' : '', title: esc(q.title), meta: esc(q.date + ' · ' + q.min + ' min read'), link: true, go: 'blog-post:' + q.id }); }).join('') });
  }

  /* ================= An author's page (What every blog has › Author pages) ================= */
  S['blog-author'] = function (ctx, st) {
    st = st || {};
    var id = st.id || 'jl', mm = D.member(id);
    // An old link to a deleted member's author page: the not found state (Former members).
    if (id === FORMER || st.gone) return { nav: 'blog', back: 'Blog', body: '<h1 class="t-page">Author not found</h1>' + U.box({ body: U.empty({ icon: 'user', title: 'This author’s page is gone', text: 'Their account was deleted. Their posts stay on the Blog as Former member.', btn: U.btn('Back to Blog', { size: bsz(ctx), go: 'blog' }) }) }) };
    if (!mm) return { nav: 'blog', back: 'Blog', body: '<h1 class="t-page">Author not found</h1>' };
    var posts = readable(ctx).filter(function (p) { return p.by === id; });
    var head = '<div class="bl-ahead">' + U.av(id, 64) + '<div class="bl-aht"><h1 class="t-page">' + esc(nm(id)) + '</h1><p class="muted bl-bio">' + esc(BIOS[id] || 'A member of the chapter.') + '</p><div class="t-small muted tnum">' + posts.length + ' post' + (posts.length === 1 ? '' : 's') + ' · Member since ' + esc(mm.cls) + '</div>' +
      '<div style="margin-top:12px">' + U.btn('View profile', { size: bsz(ctx), go: 'profile:' + id }) + '</div></div></div>';
    var list = st.loading ? skelCard(ctx) + skelCard(ctx) : posts.length ? posts.map(function (p) { return card(ctx, p); }).join('') + '<p class="bl-end t-small muted">That’s every post.</p>' : U.box({ body: U.emptyRow('No posts yet.') });
    return { nav: 'blog', back: 'Blog', body: head + '<div class="bl-feed">' + list + '</div>' };
  };

  /* ================= The Search results page (Screens designed so far › Search results page, Kingsley 2026-12-08) ================= */
  // st: q ; types (comma keys) ; fdate ; fstatus ; fcal ; fby ; fcat ; sort best | new | old | az ; all (a group shown in full) ; dd ; overlay filter | sort ; loading ; failed
  function searchable(ctx) { return readable(ctx); } // only published posts: never a draft, submitted, scheduled or unpublished one
  var SR_SORT = [['best', 'Best match'], ['new', 'Newest'], ['old', 'Oldest'], ['az', 'A–Z']];
  S.search = function (ctx, st) {
    st = st || {};
    var R = 'search', q = String(st.q || ''), types = st.types ? String(st.types).split(',').filter(Boolean) : SCR.SRCH_ON.slice(), d = isD(ctx);
    var field = '<div class="sp-field">' + U.input({ live: true, id: 'sp-q', icon: 'search', ph: 'Search members, groups, events and pages', aria: 'Search', value: q, clear: !!q, clearAct: 'rsm:search:q=' }) + '</div>';
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Search</h1></div></div>' + field;
    var tAct = function (k) { var t = types.slice(), i = t.indexOf(k); if (i >= 0) t.splice(i, 1); else t.push(k); return 'rsm:search:all=|types=' + t.join(','); };
    if (!q.trim()) {
      return { nav: 'none', width: 'wide', body: head + U.box({ body: U.empty({ icon: 'search', title: 'Search members, groups, events and pages.' }) }) };
    }
    if (st.failed) return { nav: 'none', width: 'wide', body: head + U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rsm:search:failed=' }) + '</div>' }) };
    var all = SCR.srchGroups(ctx, q.toLowerCase()), counts = {}; all.forEach(function (g) { counts[g.key] = g.rows.length; });
    var groups = all.filter(function (g) { return types.indexOf(g.key) >= 0; });
    // Filters for the types that are on (a field whose types are off isn't shown).
    var on = function (k) { return types.indexOf(k) >= 0; };
    var F = [];
    if (on('events') || on('ann') || on('blog')) F.push(['fdate', 'Date', [['', 'Any time'], ['30', 'Last 30 days'], ['term', 'This term'], ['last', 'Last term']]]);
    if (on('members')) F.push(['fstatus', 'Member status', [['', 'Any'], ['Active', 'Active'], ['Potential New Member', 'Potential New Member'], ['Alum', 'Alum'], ['Associate', 'Associate']]]);
    if (on('events')) F.push(['fcal', 'Calendar', [['', 'Any calendar'], ['Service', 'Service'], ['Fellowship', 'Fellowship'], ['Chapter meetings', 'Chapter meetings']]]);
    if (on('ann') || on('blog')) F.push(['fby', 'Posted by', [['', 'Anyone']].concat(AUTHORS.map(function (a) { return [a, nm(a)]; }))]);
    if (on('blog')) F.push(['fcat', 'Blog category', [['', 'Any category']].concat((D.blogCats || []).map(function (c) { return [c[0], c[1]]; }))]);
    // The demo applies Member status and Date; the others narrow nothing in this small placeholder set.
    if (st.fstatus) groups = groups.map(function (g) { return g.key !== 'members' ? g : { key: g.key, title: g.title, rows: g.rows.filter(function (r) { return r.html.indexOf('>' + st.fstatus + '<') >= 0; }) }; });
    if (st.fdate === 'last') groups = groups.map(function (g) { return g.key === 'events' || g.key === 'ann' || g.key === 'blog' ? { key: g.key, title: g.title, rows: [] } : g; });
    groups = groups.filter(function (g) { return g.rows.length; });
    if (st.sort === 'az') groups.forEach(function (g) { g.rows = g.rows.slice().sort(function (a, b) { return U.plain(a.html).localeCompare(U.plain(b.html)); }); });
    if (st.sort === 'old') groups.forEach(function (g) { g.rows = g.rows.slice().reverse(); });
    var total = 0; groups.forEach(function (g) { total += g.rows.length; });
    var active = F.filter(function (f) { return st[f[0]]; });
    var fsel = function (f) {
      var cur = f[2].filter(function (o) { return o[0] === (st[f[0]] || ''); })[0] || f[2][0], open = st.dd === f[0];
      return '<div class="field"><div class="f-label"><span>' + f[1] + '</span></div><span class="sel-anchor"><button type="button" class="inp select selbtn' + (open ? ' focus' : '') + '" aria-expanded="' + open + '" aria-label="' + f[1] + ', ' + esc(cur[1]) + '" data-act="rsm:search:dd=' + (open ? '' : f[0]) + '"><span class="v"><span class="vt">' + esc(cur[1]) + '</span></span>' + I('chevron-down', 16) + '</button>' +
        (open ? '<div class="popover menu open-in sel-menu" role="listbox" aria-label="' + f[1] + '">' + f[2].map(function (o) { var y = o[0] === cur[0]; return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + y + '" data-act="rsm:search:dd=|' + f[0] + '=' + o[0] + '"><span class="sel-ck">' + (y ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(o[1]) + '</span></a>'; }).join('') + '</div>' : '') + '</span></div>';
    };
    var CLEAR = 'rsm:search:' + F.map(function (f) { return f[0] + '='; }).concat(['dd=']).join('|');
    var fields = F.map(fsel).join('') || '<p class="t-small muted">Turn on a type to filter it.</p>';
    var chips = active.length ? '<div class="chips">' + active.map(function (f) { var o = f[2].filter(function (x) { return x[0] === st[f[0]]; })[0]; return '<button type="button" class="chip" aria-label="Remove filter: ' + f[1] + ' ' + esc(o ? o[1] : '') + '" data-act="rsm:search:' + f[0] + '=">' + f[1] + ' <b>' + esc(o ? o[1] : '') + '</b>' + I('x', 16) + '</button>'; }).join('') + '<a href="#" data-act="' + CLEAR + '">Clear filters</a></div>' : '';
    var sortName = (SR_SORT.filter(function (s) { return s[0] === (st.sort || 'best'); })[0] || SR_SORT[0])[1];
    var sortMenuH = '<div class="popover menu open-in bl-spop" role="menu" aria-label="Sort results">' + SR_SORT.map(function (s) { var y = s[0] === (st.sort || 'best'); return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + y + '" data-act="rsm:search:overlay=|sort=' + s[0] + '"><span class="bl-ck">' + (y ? I('check', 16) : '') + '</span>' + s[1] + '</a>'; }).join('') + '</div>';
    var sb = U.btn('Sort: ' + sortName, { icon: 'arrow-up-down', size: d ? null : 'lg', act: 'rsm:search:overlay=' + (st.overlay === 'sort' ? '' : 'sort') });
    var fb = '<button type="button" class="btn lg" data-act="rsm:search:overlay=' + (st.overlay === 'filter' ? '' : 'filter') + '">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (active.length ? U.counter(active.length) : '') + '</button>';
    var tools = '<div class="sp-tools">' + (d ? '' : (st.overlay === 'filter' && ctx.size === 'tablet' ? '<span class="menu-anchor bl-anchor">' + fb + '<div class="popover open-in bl-fpop" role="dialog" aria-label="Filter results">' + fields + '<div class="bl-fpop-f"><a href="#" data-act="' + CLEAR + '">Clear all</a></div></div></span>' : fb)) +
      (st.overlay === 'sort' && !isP(ctx) ? '<span class="menu-anchor bl-anchor">' + sb + sortMenuH + '</span>' : sb) + '</div>';
    var count = '<p class="t-small muted sp-count tnum">' + (st.loading ? 'Searching…' : total + ' result' + (total === 1 ? '' : 's')) + '</p>';
    var rowH = function (r) { var act = r.act.replace(/^srch-go:/, ''); return '<a href="#" class="row row-link sp-row" data-go="' + esc(act) + '">' + r.html + (r.snip && !/class="sr-t">[^]*?<b>[^]*?<span class="sr-d"/.test(r.html) ? '<span class="sp-snip t-small muted">' + r.snip + '</span>' : '') + '</a>'; };
    var res;
    if (st.loading) res = types.slice(0, 2).map(function (k) { return U.box({ title: (SCR.SRCH_TYPES.filter(function (t) { return t[0] === k; })[0] || ['', ''])[1], body: U.skelRows(3) }); }).join('');
    else if (!groups.length) res = U.box({ body: U.empty({ icon: 'search', title: 'Nothing matches “' + q + '”.', btn: active.length ? U.btn('Clear filters', { size: bsz(ctx), act: CLEAR }) : '' }) + '<div class="sp-inc">' + SCR.srchInclude(all, types, 'rsm:search:types=' + types.join(',') + ',') + '</div>' });
    else if (types.length === 1) res = U.box({ cls: 'sp-flat', body: groups[0].rows.map(rowH).join('') + '' }) + U.showMore({ shown: groups[0].rows.length, total: groups[0].total || groups[0].rows.length, step: 20 }); // rule B of How a list loads more: never endless
    else res = groups.map(function (g) {
      var full = st.all === g.key, rows = full ? g.rows : g.rows.slice(0, 5);
      return U.box({ head: '<h2 class="t-section">' + g.title + '</h2>' + U.counter(g.rows.length), body: rows.map(rowH).join('') + (!full && g.rows.length > 5 ? '<a href="#" class="row row-link sp-more" data-act="rsm:search:all=' + g.key + '">Show all ' + g.rows.length + ' ' + g.title.toLowerCase() + '</a>' : '') });
    }).join('');
    var body = head + count + SCR.srchTypeChips(types, '', st.loading ? null : counts).replace(/data-act="([a-z]+)"/g, function (m, k) { return 'data-act="' + tAct(k) + '"'; }) + tools + chips;
    var overlay = '';
    if (isP(ctx) && st.overlay === 'filter') overlay = SCR.sheet(ctx, { title: 'Filter results', body: fields, foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: CLEAR }) + '<span style="flex:1"></span>' + U.btn('Show ' + total + ' results', { v: 'primary', size: 'lg', act: 'rsm:search:overlay=|dd=' }) });
    if (isP(ctx) && st.overlay === 'sort') overlay = SCR.sheet(ctx, { title: 'Sort results', body: '<div class="more-list">' + sortMenuH.replace(/^<div[^>]*>|<\/div>$/g, '') + '</div>' });
    if (d) body = head + count + SCR.srchTypeChips(types, '', st.loading ? null : counts).replace(/data-act="([a-z]+)"/g, function (m, k) { return 'data-act="' + tAct(k) + '"'; }) + '<div class="sp-cols"><aside class="sp-filters"><h2 class="t-section">Filter</h2>' + fields + (chips ? '<a href="#" class="sp-clear" data-act="' + CLEAR + '">Clear all</a>' : '') + '</aside><div class="sp-main">' + tools + chips + res + '</div></div>';
    else body += res;
    return { nav: 'none', width: 'wide', body: body, overlay: overlay };
  };

  /* ================= Writing a post ================= */
  // st.id ('' a new post, or the post being edited) ; st.title ; st.cats (comma keys) ; st.catOpen ; st.who members | public ; st.whoOpen ;
  // st.cover none | set ; st.overlay crop | del ; st.errs (Publish or Submit pressed with fields missing) ; st.as member (without Publish blog posts) ; st.saving ; st.savefail
  S['blog-editor'] = function (ctx, st) {
    st = st || {};
    var p = st.id ? find(st.id) : null, pub = canPublish(ctx) && st.as !== 'member', d = isD(ctx), R = 'blog-editor';
    var published = p && status(p, ctx) === 'published', sent = p && status(p, ctx) === 'sent';
    var typed = ctx.demo && DRAFT.id === (st.id || '') ? DRAFT : {}; // what the demo member typed, kept across redraws
    var title = typed.title != null ? typed.title : st.title != null ? st.title : p ? p.title : '';
    var cats = st.cats != null ? String(st.cats).split(',').filter(Boolean) : p ? p.cats.slice() : [];
    var hasCover = st.cover ? st.cover === 'set' : !!(p && p.cover);
    var errs = !!st.errs, eTitle = errs && !title, eCats = errs && !cats.length, eText = errs && !(typed.html != null ? U.plain(typed.html).trim() : p);
    var save = st.savefail ? '<span class="bl-savefail">' + I('circle-alert', 16) + 'Couldn’t save. HQ keeps trying.</span>' : st.saving ? 'Draft · Saving…' : p ? (published ? 'Published · your changes are a draft until you ' + (pub ? 'publish them' : 'they’re approved') : 'Draft · Saved a moment ago') : 'Draft';
    if (st.sched && !published) save = 'Scheduled · publishes ' + (st.schedD || 'Fri, Mar 19') + ', ' + (st.schedT || '9:00 AM');
    var hist = p ? U.btn('History', { v: 'invisible', icon: 'history', size: d ? 'sm' : 'md', act: 'blog:history', cls: 'bl-hist' }) : '';
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">' + (p ? 'Edit post' : 'New post') + '</h1><div class="ph-sub bl-saverow"><span class="bl-save" aria-live="polite">' + save + '</span>' + hist + '</div></div></div>';
    var flash = sent ? '<div class="bl-eflash">' + U.flash('attention', '<b>Diego Flores</b> sent this back on Mon, Mar 15: “' + esc(p.note) + '”', 'Make your changes and submit it again.') + '</div>' : '';
    var nErr = (eTitle ? 1 : 0) + (eCats ? 1 : 0) + (eText ? 1 : 0);
    var errFlash = nErr ? '<div class="bl-eflash">' + U.flash('danger', 'Fix ' + nErr + ' problem' + (nErr > 1 ? 's' : '') + ' before ' + (pub ? 'publishing' : 'submitting') + '.', null, { extra: '<ul class="flash-list">' + (eTitle ? '<li><a href="#bl-title-f">Title: Give the post a title.</a></li>' : '') + (eCats ? '<li><a href="#bl-cats-f">Categories: Choose at least one category.</a></li>' : '') + (eText ? '<li><a href="#bl-text-f">Post: Write the post.</a></li>' : '') + '</ul>' }) + '</div>' : '';
    var titleF = '<div class="field" id="bl-title-f"><div class="f-label"><label for="bl-title">Title</label></div><div class="inp' + (eTitle ? ' error' : '') + '"><input type="text" id="bl-title" class="bl-in" value="' + esc(title) + '" aria-label="Title"></div>' + (eTitle ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Give the post a title.</span></div>' : '') + '</div>';
    // Cover image: the one-file upload field; choosing one opens "Crop the cover" (the Profile photo's crop, with a 16:9 frame).
    var coverF = '<div class="field"><div class="f-label">Cover image<span class="opt">Optional</span></div>' + (d ? '' : '<div class="f-hint">JPG, PNG, HEIC or WebP, up to 20 MB.</div>') +
      (hasCover ? U.box({ body: '<div class="file-row"><span class="bl-cthumb" role="img" aria-label="The cover, cropped (placeholder image)">' + I('image', 16) + '</span><div class="row-main"><div class="fn">' + esc(p && p.cover ? 'cover.jpg' : 'beach-cleanup.jpg') + '</div><div class="row-meta">JPG · 16:9</div></div><div style="display:flex;gap:8px;align-items:center">' + U.btn('Replace', { size: 'sm', act: 'rsm:' + R + ':overlay=crop' }) + U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove the cover', act: 'rsm:' + R + ':cover=none' }) + '</div></div>' })
        : d ? '<div class="drop">' + I('upload', 24) + '<div class="lead">Drag an image here or <a href="#" data-act="rsm:' + R + ':overlay=crop">choose one</a></div><div class="t-small">JPG, PNG, HEIC or WebP, up to 20 MB.</div></div>' : U.btn('Choose image', { icon: 'upload', full: true, size: 'lg', act: 'rsm:' + R + ':overlay=crop' })) + '</div>' +
      (hasCover ? U.field({ label: 'Cover description', hint: 'For members who use a screen reader.', inp: { value: 'Members holding full bags on the shore at De Anza Cove' } }) : '');
    // Categories: a checkbox dropdown, one or two.
    var all = D.blogCats || [], two = cats.length >= 2;
    var catItems = all.map(function (c) {
      var on = cats.indexOf(c[0]) >= 0, next = on ? cats.filter(function (k) { return k !== c[0]; }) : cats.concat([c[0]]);
      if (!on && two) return '<label class="check-row is-disabled" aria-disabled="true"><span class="cb" role="checkbox" aria-checked="false" aria-disabled="true"></span><span><span>' + esc(c[1]) + '</span></span></label>';
      return U.check(on, c[1], null, 'rsm:' + R + ':cats=' + next.join(','));
    }).join('') + (two ? '<div class="sel-note">You can choose two.</div>' : '');
    var catBtn = '<button type="button" class="inp select selbtn' + (st.catOpen ? ' focus' : '') + (eCats ? ' error' : '') + '" aria-haspopup="listbox" aria-expanded="' + !!st.catOpen + '" aria-label="Categories, ' + esc(cats.length ? cats.map(catName).join(', ') : 'none chosen') + '" data-act="rsm:' + R + ':catOpen=' + (st.catOpen ? '' : 'true') + '"><span class="v">' + (cats.length ? '<span class="vt">' + esc(cats.map(catName).join(', ')) + '</span>' : '<span class="ph-text">Choose categories</span>') + '</span>' + I('chevron-down', 16) + '</button>';
    var catPop = st.catOpen ? (isP(ctx) ? '' : '<div class="popover open-in sel-menu bl-catpop" role="group" aria-label="Categories">' + catItems + '</div>') : '';
    var catsF = '<div class="field" id="bl-cats-f"><div class="f-label"><span>Categories</span></div><div class="f-hint">Choose one or two.</div><span class="sel-anchor"' + (d ? ' style="max-width:320px"' : '') + '>' + catBtn + catPop + '</span>' + (eCats ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose at least one category.</span></div>' : '') + '</div>';
    // Post: the Rich-text editor (its toolbar's buttons format the text; a link pasted on its own gets a preview card).
    var TOOLS = [['bold', 'Bold', 'bold'], ['italic', 'Italic', 'italic'], ['underline', 'Underline', 'underline'], '|', ['heading', 'Heading', 'heading'], ['list', 'Bulleted list', 'insertUnorderedList'], ['list-ordered', 'Numbered list', 'insertOrderedList'], '|', ['link-2', 'Link', 'link'], ['image', 'Image', 'image'], ['table', 'Table', 'table'], '|', ['remove-formatting', 'Clear formatting', 'clear']];
    var bar = '<div class="rte-bar" role="toolbar" aria-label="Formatting">' + TOOLS.map(function (t) { return t === '|' ? '<span class="rte-sep" aria-hidden="true"></span>' : '<button type="button" class="btn icon ' + (d ? 'md' : 'lg') + ' rte-btn" data-blrte="' + t[2] + '" data-act="rte:' + t[2] + '" aria-label="' + t[1] + '" title="' + t[1] + '">' + I(t[0], 16) + '</button>'; }).join('') + '</div>';
    var text = typed.html != null ? typed.html : p ? bodyOf(p).filter(function (x) { return typeof x === 'string'; }).map(function (x) { return '<p>' + esc(x) + '</p>'; }).join('') : '';
    var textF = '<div class="field" id="bl-text-f"><div class="f-label"><span>Post</span></div><div class="rte' + (eText ? ' error' : '') + '">' + bar + '<div class="rte-b bl-rte" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Post" data-ph="Tell the chapter what happened.">' + text + '</div></div>' + (eText ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Write the post.</span></div>' : '') + '</div>';
    var who = st.who || (p && p.pub ? 'public' : 'members');
    var whoF = U.descSelect({ label: 'Who can read it', id: 'bl-who', options: [['members', 'Members only', 'Only members, signed in to HQ.'], ['public', 'Public', 'Members, and anyone on the chapter website.']], cur: who, open: !!st.whoOpen, act: 'rsm:' + R + ':whoOpen=' + (st.whoOpen ? '' : 'true'), pick: 'rsm:' + R + ':whoOpen=|who=', w: d ? 320 : 0 });
    // Buttons: Publish (or Submit for approval) and Save draft. A missing field stops Publish and Submit, never Save draft.
    // Tags (free, up to 8) and the excerpt (written, or the first 30 words); for public posts, what the chapter website uses.
    var tags = (st.tagsGone ? [] : p ? ex(p).tags : []).concat(st.tagAdd ? [st.tagAdd] : []);
    var tagsF = '<div class="field"><div class="f-label"><span>Tags</span><span class="opt">Optional</span></div><div class="f-hint">Press Enter or a comma after each. Up to 8.</div><div class="inp bl-tagin">' + I('tag', 16) + tags.map(function (g) { return '<button type="button" class="chip" aria-label="Remove tag ' + esc(g) + '">' + esc(g) + I('x', 16) + '</button>'; }).join('') + '<input type="text" id="bl-tag" aria-label="Add a tag" placeholder="' + (tags.length ? '' : 'beach, mission-bay') + '"></div></div>';
    var exF = '<div class="field"><div class="f-label"><label for="bl-ex">Excerpt</label><span class="opt">Optional</span></div><div class="f-hint">Leave it empty and HQ uses the post’s first 30 words.</div><textarea class="ta" id="bl-ex" rows="2" aria-label="Excerpt"></textarea></div>';
    var slug = String(title || 'new-post').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    var about = (p && p.excerpt ? p.excerpt : 'A recap from the chapter.').slice(0, 118);
    var webF = who === 'public' ? '<fieldset class="bl-web"><legend class="t-section">For the chapter website</legend>' +
      '<div class="field"><div class="f-label"><label for="bl-slug">Address</label></div><div class="inp bl-slug"><span class="bl-pre">aposdsu.org/blog/</span><input type="text" id="bl-slug" value="' + esc(slug) + '" aria-label="Address"></div></div>' +
      '<div class="field"><div class="f-label"><label for="bl-meta">Description for search and sharing</label><span class="right t-small muted tnum">' + about.length + ' / 160</span></div><textarea class="ta" id="bl-meta" rows="2" aria-label="Description for search and sharing">' + esc(about) + '</textarea></div>' +
      '<div class="field"><div class="f-label"><span>Sharing image</span></div>' + U.box({ body: '<div class="file-row"><span class="bl-cthumb" aria-hidden="true">' + I('image', 16) + '</span><div class="row-main"><div class="fn">' + (hasCover ? 'The cover' : 'No image yet') + '</div><div class="row-meta">' + (hasCover ? 'Uses the cover until you replace it' : 'Add a cover, or replace this') + '</div></div>' + U.btn('Replace', { size: 'sm', act: 'rsm:' + R + ':overlay=crop' }) + '</div>' }) + '</div></fieldset>' : '';
    var mainText = pub ? (published ? 'Publish changes' : 'Publish') : (published ? 'Submit changes for approval' : 'Submit for approval');
    if (st.sched && !published) mainText = (pub ? 'Schedule for ' : 'Submit for ') + (isP(ctx) ? (st.schedD || 'Fri, Mar 19').replace(/^\w+, /, '') : st.schedD || 'Fri, Mar 19') + ', ' + (st.schedT || '9:00 AM');
    var mainAct = 'blog:try:' + (pub ? 'publish' : 'submit') + ':' + (st.id || 'new'); // checks the fields, then publishes or submits
    if (st.sched && !published) mainAct = 'blog:draft:sched';
    // A green split button (Scheduled publishing): Publish now or Schedule… (a date and a quarter-hour).
    var mk = function (size, cls) {
      var menu = st.postMenu ? '<div class="popover menu open-in ax-pmenu" role="menu" aria-label="More ways to publish"><a href="#" class="menu-item" role="menuitemradio" aria-checked="' + !st.sched + '" data-act="rsm:' + R + ':postMenu=|sched="><span class="bl-ck">' + (!st.sched ? I('check', 16) : '') + '</span>' + (pub ? 'Publish now' : 'Submit now') + '</a><a href="#" class="menu-item" role="menuitemradio" aria-checked="' + !!st.sched + '" data-act="rsm:' + R + ':postMenu=|overlay=sched"><span class="bl-ck">' + (st.sched ? I('check', 16) : '') + '</span>Schedule…</a></div>' : '';
      return '<span class="split' + (cls ? ' ' + cls : '') + '">' + U.btn(mainText, { v: 'primary', size: size, act: mainAct }) + (published ? '' : U.btn('', { v: 'primary', icon: 'chevron-down', size: size, aria: 'More ways to publish', cls: 'split-c', act: 'rsm:' + R + ':postMenu=' + (st.postMenu ? '' : 'true') })) + menu + '</span>';
    };
    var draft = function (size) { return U.btn('Save draft', { size: size, act: 'blog:draft:' + (st.id || 'new') }); };
    var del = p && (status(p, ctx) === 'draft' || sent) ? '<div class="bl-del">' + U.btn('Delete draft…', { v: 'danger-outline', size: bsz(ctx), act: 'rsm:' + R + ':overlay=del' }) + '</div>' : '';
    var foot = d ? '<div class="btn-row" style="margin-top:24px">' + mk('md') + draft('md') + '</div>' : '';
    var overlay = '';
    if (st.overlay === 'crop') {
      var stage = '<div class="stage bl-stage"><div class="photo">' + I('image', 32) + '</div><div class="dim"></div></div><div class="slider bl-slider">' + U.btn('', { v: 'icon', icon: 'zoom-out', aria: 'Zoom out', size: 'md' }) + '<div class="trk"><i style="width:40%"></i><span class="knob" style="left:40%" role="slider" aria-label="Zoom" aria-valuenow="40"></span></div>' + U.btn('', { v: 'icon', icon: 'zoom-in', aria: 'Zoom in', size: 'md' }) + '</div>' +
        '<p class="t-small muted" style="margin-top:12px">Drag to move the image and zoom until the frame holds what you want. Readers see what’s inside it.</p>';
      var saveC = U.btn('Save cover', { v: 'primary', size: bsz(ctx), act: 'rsm:' + R + ':overlay=|cover=set|toast=Cover saved.' }), cancelC = U.btn('Cancel', { size: bsz(ctx), act: 'rsm:' + R + ':overlay=' }), other = U.btn('Choose another image', { v: 'invisible', size: bsz(ctx), act: 'toast:Opens the image chooser.' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Crop the cover', body: stage, foot: saveC + other + cancelC, stack: true, cls: 'tall' }) : SCR.dialog(ctx, { title: 'Crop the cover', cls: 'bl-crop', body: stage, foot: '<span class="bl-other">' + other + '</span>' + cancelC + saveC });
    }
    if (st.overlay === 'sched') {
      var sbody = '<div class="ax-dt">' + U.input({ value: 'Fri, Mar 19', icon: 'calendar', cls: 'ax-date' }) + tpick(R, st, 'schedT', 'Time', '9:00 AM') + '</div><p class="f-hint" style="margin-top:8px">Publishes at the time you pick.</p>';
      var sok = U.btn('Schedule', { v: 'primary', size: bsz(ctx), act: 'rsm:' + R + ':overlay=|tp=|sched=true|schedD=Fri, Mar 19' }), scc = U.btn('Cancel', { size: bsz(ctx), act: 'rsm:' + R + ':overlay=|tp=' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Schedule the post', body: sbody, foot: sok + scc, stack: true }) : SCR.dialog(ctx, { title: 'Schedule the post', cls: 'ax-sdlg', body: sbody, foot: scc + sok });
    }
    // Revision history: every autosave is a version; Restore swaps the fields for it (the current one becomes a version too).
    if (st.overlay === 'history') {
      var VER = [['Today, 9:12 AM', 'Alex Kim', true], ['Today, 8:40 AM', 'Alex Kim'], ['Yesterday, 10:05 PM', 'Alex Kim'], ['Sat, Mar 13, 4:30 PM', 'Diego Flores']];
      var hb = '<div class="box bl-vers">' + VER.map(function (v) { return '<div class="row"><div class="row-main"><div class="row-title tnum">' + v[0] + '</div><div class="row-meta">' + v[1] + '</div></div>' + (v[2] ? U.lbl('accent', 'Current') : U.btn('Restore', { size: 'sm', act: 'blog:restore:' + v[0].replace(/^.*, /, '') })) + '</div>'; }).join('') + '</div><p class="t-small muted" style="margin-top:8px">Versions are kept for 90 days after the post is published.</p>';
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Version history', body: hb }) : SCR.dialog(ctx, { title: 'Version history', body: hb });
    }
    if (st.overlay === 'del') overlay = confirmDlg(ctx, { title: 'Delete this draft?', text: 'It’s gone for good.', btn: 'Delete draft', act: 'blog:deldraft:' + st.id, cancel: 'rsm:' + R + ':overlay=' });
    if (st.catOpen && isP(ctx)) overlay = SCR.sheet(ctx, { title: 'Categories', body: '<div class="bl-catsheet">' + catItems + '</div>', foot: U.btn('Done', { v: 'primary', size: 'lg', act: 'rsm:' + R + ':catOpen=' }), stack: true });
    return { nav: 'blog', back: 'Blog', width: 'form', body: head + flash + errFlash + '<div class="form bl-ed" data-post="' + esc(st.id || '') + '">' + titleF + coverF + catsF + tagsF + textF + exF + whoF + webF + '</div>' + foot + del, overlay: overlay,
      form: true, actionBar: mk('bar', 'grow') + (isP(ctx) && st.sched ? '' : draft('bar')), toast: st.toast };
  };

  /* ================= Chapter settings › Blog ================= */
  // st.order (category keys, dot-separated) ; st.gone (deleted keys) ; st.added ; st.menu (a row's "…" open) ; st.overlay add | rename | del ; st.cat (the one acted on) ;
  // st.err name | dup | long ; st.rebuild failed | none
  S['ch-blog'] = function (ctx, st) {
    st = st || {};
    var R = 'ch-blog', gone = String(st.gone || '').split('.').filter(Boolean);
    var base = (D.blogCats || []).map(function (c) { return c.slice(); }); if (st.added) base.push(['events', 'Events', 0]);
    var by = {}; base.forEach(function (c) { by[c[0]] = c; });
    var cats = (st.order ? String(st.order).split('.').map(function (k) { return by[k]; }).filter(Boolean) : base).filter(function (c) { return gone.indexOf(c[0]) < 0; });
    var keys = cats.map(function (c) { return c[0]; });
    var moved = function (i, dir) { var k = keys.slice(), t = k[i]; k[i] = k[i + dir]; k[i + dir] = t; return k.join('.'); };
    var rows = cats.map(function (c, i) {
      var open = st.menu === c[0];
      var items = '<a href="#" class="menu-item" role="menuitem" data-act="rsm:' + R + ':menu=|overlay=rename|cat=' + c[0] + '|err=">Rename…</a>' +
        (i > 0 ? '<a href="#" class="menu-item" role="menuitem" data-act="rsm:' + R + ':menu=|order=' + moved(i, -1) + '|toast=Moved.">Move up</a>' : '') +
        (i < cats.length - 1 ? '<a href="#" class="menu-item" role="menuitem" data-act="rsm:' + R + ':menu=|order=' + moved(i, 1) + '|toast=Moved.">Move down</a>' : '') +
        '<div class="menu-div"></div><a href="#" class="menu-item danger" role="menuitem" data-act="' + (c[2] ? 'rsm:' + R + ':menu=|overlay=del|cat=' + c[0] : 'rsm:' + R + ':menu=|gone=' + gone.concat([c[0]]).join('.') + '|toast=Deleted.') + '">Delete…</a>';
      var more = '<span class="menu-anchor bl-anchor">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + c[1], size: bsz(ctx), act: 'rsm:' + R + ':menu=' + (open ? '' : c[0]) }) + (open ? '<div class="popover menu open-in bl-rmenu" role="menu" aria-label="More for ' + esc(c[1]) + '">' + items + '</div>' : '') + '</span>';
      return U.row({ title: esc(c[1]), meta: c[2] ? c[2] + ' posts' : 'No posts', right: more, cls: 'bl-crow' + (open ? ' is-open' : '') });
    }).join('');
    var add = U.btn('Add category', { size: 'sm', icon: 'plus', act: 'rsm:' + R + ':overlay=add|err=' });
    var catBox = U.box({ cls: st.menu ? 'bl-open' : '', head: '<h2 class="t-section">Categories</h2>' + U.counter(cats.length), aside: isP(ctx) ? '' : add, body: rows || U.emptyRow('No categories yet.') }) +
      (isP(ctx) ? '<div style="margin-top:12px">' + U.btn('Add category', { size: 'lg', icon: 'plus', full: true, act: 'rsm:' + R + ':overlay=add|err=' }) + '</div>' : '');
    var addr = function (label, url, aria) { return '<div class="row bl-addr"><div class="row-main"><div class="row-title">' + label + '</div><div class="row-meta mono bl-url">' + url + '</div></div>' + U.btn('', { v: 'icon', icon: 'copy', aria: aria, size: bsz(ctx), act: 'toast:Copied.' }) + '</div>'; };
    var reb = st.rebuild === 'failed' ? '<div class="bl-reb attn">' + I('circle-alert', 16) + '<span>The last rebuild didn’t finish. HQ tries again in a few minutes.</span></div>' : st.rebuild === 'none' ? '<div class="bl-reb t-small muted">No public posts yet, so both are empty.</div>' : '<div class="bl-reb t-small muted">Last rebuilt Mar 15, 9:41 AM</div>';
    var site = U.box({ title: 'For the chapter website', body: '<p class="t-small muted bl-site-lead">The chapter website reads public posts from these two addresses. Members-only posts and drafts are never in them.</p>' +
      addr('RSS feed', 'https://app.aposdsu.org/blog/feed.xml', 'Copy RSS feed address') + addr('JSON list of public posts', 'https://app.aposdsu.org/blog/posts.json', 'Copy JSON list address') + reb });
    var overlay = '';
    var cur = by[st.cat] || cats[0];
    if (st.overlay === 'add' || st.overlay === 'rename') {
      var adding = st.overlay === 'add', err = { name: 'Give the category a name.', dup: 'There’s already a category called Recap.', long: 'Keep it to 24 characters or fewer.' }[st.err];
      var f = U.field({ label: 'Name', inp: { value: adding ? (st.err === 'dup' ? 'Recap' : st.err ? '' : 'Events') : cur[1], state: err ? 'error' : 'focus' }, err: err || null });
      var go = U.btn(adding ? 'Add category' : 'Save', { v: 'primary', size: bsz(ctx), act: adding ? 'rsm:' + R + ':overlay=|added=true|toast=Added.' : 'rsm:' + R + ':overlay=|toast=Renamed.' }), cc = U.btn('Cancel', { size: bsz(ctx), act: 'rsm:' + R + ':overlay=' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: adding ? 'Add category' : 'Rename category', body: f, foot: go + cc, stack: true }) : SCR.dialog(ctx, { title: adding ? 'Add category' : 'Rename category', body: f, foot: cc + go });
    }
    if (st.overlay === 'del') overlay = confirmDlg(ctx, { title: 'Delete ' + cur[1] + '?', text: cur[2] + ' posts use it. They keep their other category, if they have one.', btn: 'Delete category', act: 'rsm:' + R + ':overlay=|gone=' + gone.concat([cur[0]]).join('.') + '|toast=Deleted.', cancel: 'rsm:' + R + ':overlay=' });
    var lead = '<p class="set-lead ad-lead">Categories help members find posts, here and on the chapter website.</p>';
    var body = lead + catBox + '<div class="set-gap"></div>' + site;
    if (isP(ctx)) return { nav: 'chapter', back: 'Settings', width: 'form', body: '<h1 class="t-page set-h1">Blog</h1>' + body, overlay: overlay, toast: st.toast };
    return { nav: 'chapter', body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + SCR.setSub(ctx, 'blog', window.CH_GROUPS) + '<div class="set-main"><h2 class="t-section set-h2">Blog</h2>' + body + '</div></div>', overlay: overlay, toast: st.toast };
  };

  /* ================= Announcement pop-ups (Components › Announcement pop-ups, Kingsley 2026-12-08) ================= */
  // Modelled on Steam's news window: every pop-up this member hasn't seen, latest first, in one window. i: the one showing.
  function mustList(ctx) { return SCR.annAll(ctx, null, true).filter(function (a) { return a.popup && !a.popEnded; }); } // an expired pop-up never shows
  function mustRead(ctx, i) {
    var list = mustList(ctx); i = Math.max(0, Math.min(list.length - 1, +i || 0)); var a = list[i]; if (!a) return '';
    var ph = isP(ctx), bs = bsz(ctx);
    var img = a.img ? '<div class="ann-img mr-img" style="height:' + Math.min(320, a.img.h) + 'px" role="img" aria-label="' + esc(a.img.alt) + ' (placeholder image)">' + I('image', 24) + '<span class="t-small">Placeholder image</span></div>' : '';
    var body = '<h2 class="t-page mr-title" tabindex="-1" data-autofocus>' + esc(a.popup) + '</h2><div class="mr-who">' + U.av(a.who, 24) + '<span class="mr-wt"><span class="mr-name">' + esc(nm(a.who)) + '</span><span class="t-small muted"> · ' + esc(a.when.replace(/, \d+:\d+ [AP]M$/, '') + ' · ' + a.aud) + '</span></span>' + (a.exec ? U.lbl('', 'Exec board') : '') + '</div><p class="mr-text">' + esc(a.text) + '</p>' + img;
    var pager = list.length > 1 ? '<div class="mr-pg">' + U.btn('Previous', { v: 'invisible', icon: 'chevron-left', size: bs, act: 'pop-page:' + (i - 1), disabled: i === 0 }) + '<span class="t-small muted tnum">' + (i + 1) + ' of ' + list.length + '</span>' + U.btn('Next', { v: 'invisible', iconRight: 'chevron-right', size: bs, act: 'pop-page:' + (i + 1), disabled: i === list.length - 1 }) + '</div>' : '';
    var close = U.btn('Close', { size: bs, full: ph, act: 'pop-close' });
    var anim = i === 0 ? ' open-in' : ''; // paging replaces the content without opening again
    var inner = '<div class="dlg-h">' + I('megaphone', 16) + '<h2 class="t-section">News from the chapter</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', size: ph ? 'lg' : 'md', act: 'pop-close' }) + '</div><div class="dlg-b mr-b">' + body + '</div><div class="dlg-f mr-f">' + pager + close + '</div>';
    // Close, the x and Escape close it (not the backdrop, so a stray click never marks pop-ups seen); closing marks every pop-up in it as seen.
    return '<div class="backdrop" data-act="pop-stay"></div>' + (ph ? '<div class="sheet mr-dlg' + anim + '" role="dialog" aria-modal="true" aria-label="News from the chapter">' + inner + '</div>'
      : '<div class="dialog mr-dlg' + anim + '" role="dialog" aria-modal="true" aria-label="News from the chapter">' + inner + '</div>');
  }
  S.mustReadHome = function (ctx, st) { var r = S.home(ctx, {}); r.overlay = mustRead(ctx, (st || {}).i || 0); return r; };
  S.popupsHome = S.mustReadHome;

  /* ================= The announcement form's extras (Announcements › The form, Kingsley 2026-12-08) ================= */
  // A quarter-hours Time picker (Components › Time picker › Quarter-hours only): a select-like button and its list, no typing.
  function quarters() { var out = []; for (var m = 0; m < 24 * 60; m += 15) { var h = Math.floor(m / 60), mm = m % 60; out.push(((h + 11) % 12 + 1) + ':' + (mm < 10 ? '0' : '') + mm + ' ' + (h < 12 ? 'AM' : 'PM')); } return out; }
  var QUARTERS = quarters();
  function tpick(R, st, key, label, def) {
    var v = st[key] || def, open = st.tp === key;
    var b = '<button type="button" class="inp select selbtn tp-q" aria-haspopup="listbox" aria-expanded="' + open + '" aria-label="' + esc(label) + ', ' + esc(v) + '" data-act="rsm:' + R + ':tp=' + (open ? '' : key) + '"><span class="v"><span class="vt tnum">' + esc(v) + '</span></span>' + I('chevron-down', 16) + '</button>';
    var list = open ? '<div class="popover menu open-in sel-menu tp-list" role="listbox" aria-label="' + esc(label) + '">' + QUARTERS.slice(28, 92).map(function (t) { var on = t === v; return '<a href="#" class="menu-item sel-opt tnum' + (on ? ' tp-on' : '') + '" role="option" aria-selected="' + on + '" data-act="rsm:' + R + ':tp=|' + key + '=' + t + '">' + t + '</a>'; }).join('') + '</div>' : '';
    return '<span class="sel-anchor tp-a">' + b + list + '</span>';
  }
  // err: the field's error (the date left empty), shown under it.
  function when(R, st, key, label, date, time, err) {
    return '<div class="field ax-when' + (err ? ' has-err" id="ax-' + key.toLowerCase() : '') + '"><div class="f-label"><span>' + label + '</span></div><div class="ax-dt">' + U.input({ value: err ? '' : st[key + 'D'] || date, ph: err ? 'Choose a date' : '', icon: 'calendar', cls: 'ax-date', state: err ? 'error' : null }) + tpick(R, st, key + 'T', label + ' time', time) + '</div>' +
      (err ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>' + esc(err) + '</span></div>' : '') + '</div>';
  }
  // An announcement's first line: its first sentence or line, whichever ends sooner, cut at a word to 120 characters.
  function firstLine(t) {
    var l = String(t).split('\n')[0], x = /^.*?[.!?](?=\s|$)/.exec(l); l = x ? x[0] : l;
    return l.length <= 120 ? l : l.slice(0, 119).replace(/\s+\S*$/, '') + '…';
  }
  // What each tone does, under the segments: Urgent reaches phones whatever members chose, so it says so before it's posted.
  var TONE_LINE = { urgent: 'Also goes to every phone with HQ installed, whatever members chose. Use it when it can’t wait.', warning: 'For a change members need to know about.', notice: 'For news that’s good to know.' };
  function annSections(ctx, st) {
    var R = 'announcement-form', full = st.txt || 'Spring formal tickets are on sale until Fri, Mar 26. What I owe says how to pay for yours.', first = firstLine(full), tone = st.bnTone || 'warning';
    var TONES = [['urgent', 'Urgent', 'danger'], ['warning', 'Warning', 'attention'], ['notice', 'Notice', 'info']];
    var row = function (key, title, on) {
      return '<button type="button" class="ax-row" aria-expanded="' + on + '" data-act="rsm:' + R + ':' + key + '=' + (on ? '' : 'true') + '|tp=">' + I(on ? 'chevron-down' : 'chevron-right', 16) + '<span class="ax-rt"><span class="ax-t">' + title + '</span>' + (on ? '' : '<span class="t-small muted">Off</span>') + '</span></button>';
    };
    // The banner: text (up to 120), tone, Show from and Until, and its live preview.
    var bn = '';
    if (st.bn) {
      // st.errs (every error at once, the QA page's Edge case): a banner text over 120 characters and no Until date.
      var bt = st.bnText != null ? st.bnText : st.errs ? 'Sunday’s chapter meeting moves to Room 220 in the student union, same time 6:00 PM, and dinner is provided once it ends tonight.' : first, bOver = bt.length > 120;
      var segs = '<div class="segs ax-tones" role="radiogroup" aria-label="Tone">' + TONES.map(function (t) { var on = t[0] === tone; return '<button type="button" role="radio" aria-checked="' + on + '" class="seg ax-tone t-' + t[2] + (on ? ' sel' : '') + '" data-act="rsm:' + R + ':bnTone=' + t[0] + '"><span class="lt">' + t[1] + '</span></button>'; }).join('') + '</div>';
      var prev = '<div class="ax-prev"><div class="ax-ph">What members see</div><div class="ax-page">' + U.banner({ urgent: 'danger', warning: 'attention', notice: 'info' }[tone], '<b>' + esc(nm(st.by || D.me)) + ':</b> ' + esc(bt) + ' <a href="#" data-act="toast:The preview’s link does nothing.">Read it</a>', { icon: 'megaphone', dismiss: true, dismissAct: 'toast:The preview’s x does nothing.' }) + '<div class="ax-ghost" aria-hidden="true"><span class="skel" style="width:30%"></span><span class="skel" style="width:70%"></span></div></div></div>';
      bn = '<div class="ax-body">' + '<div class="field' + (bOver ? ' has-err' : '') + '"><div class="f-label"><span>Banner text</span><span class="right t-small muted tnum">' + bt.length + ' / 120</span></div><div class="inp' + (bOver ? ' error' : '') + '"><input type="text" id="ax-bntext"' + (bOver ? '' : ' maxlength="120"') + ' value="' + esc(bt) + '" aria-label="Banner text"></div>' +
          (bOver ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Keep the banner text to 120 characters or fewer.</span></div>' : '') + '</div>' +
        '<div class="field"><div class="f-label"><span>Tone</span></div>' + segs + '<div class="t-small muted" style="margin-top:4px">' + TONE_LINE[tone] + '</div></div>' +
        '<div class="ax-pair">' + when(R, st, 'bnFrom', 'Show from', 'Today', '4:15 PM') + when(R, st, 'bnUntil', 'Until', 'Fri, Mar 19', '5:00 PM', st.errs ? 'Choose when the banner ends.' : null) + '</div>' + prev + '</div>';
    }
    // The pop-up: title, text, Show from and Until, and a small rendition of its window.
    var pp = '';
    if (st.pop) {
      var ptitle = st.popTitle != null ? st.popTitle : st.errs ? '' : 'Spring formal tickets are on sale';
      var mini = '<div class="ax-prev"><div class="ax-ph">What members see</div><div class="ax-stage"><div class="ax-mini" aria-hidden="true"><div class="ax-mh">' + I('megaphone', 16) + '<span>News from the chapter</span>' + I('x', 16) + '</div><div class="ax-mb"><div class="ax-mt">' + esc(ptitle) + '</div><div class="t-small muted">' + esc(nm(st.by || D.me)) + ' · Today</div><p>' + esc(full) + '</p></div><div class="ax-mf"><span class="btn sm">Close</span></div></div></div></div>';
      pp = '<div class="ax-body">' + '<div class="field' + (st.errs && !ptitle ? ' has-err' : '') + '"><div class="f-label"><span>Title</span></div><div class="inp' + (st.errs && !ptitle ? ' error' : '') + '"><input type="text" id="ax-poptitle" value="' + esc(ptitle) + '" aria-label="Title"></div>' +
          (st.errs && !ptitle ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Give the pop-up a title.</span></div>' : '') + '</div>' +
        '<div class="field"><div class="f-label"><span>Text</span></div><textarea class="ta" rows="3" aria-label="Pop-up text">' + esc(full) + '</textarea></div>' +
        '<div class="ax-pair">' + when(R, st, 'popFrom', 'Show from', 'Today', '4:15 PM') + when(R, st, 'popUntil', 'Until', 'Fri, Mar 19', '5:00 PM') + '</div>' + mini + '</div>';
    }
    return '<div class="ax-sec' + (st.bn ? ' open' : '') + '">' + row('bn', 'Show a banner', !!st.bn) + bn + '</div><div class="ax-sec' + (st.pop ? ' open' : '') + '">' + row('pop', 'Show a pop-up when members open HQ', !!st.pop) + pp + '</div>';
  }
  // Posting: a green split button, "Post" and a chevron with Post now and Schedule…; Schedule… asks for a date and a quarter-hour.
  function annPost(ctx, st) {
    var R = 'announcement-form', d = isD(ctx), sch = st.sched ? st.schedD || 'Fri, Mar 19' : '', at = st.schedT || '9:00 AM';
    var posted = 'rsm:ann-manage:posted=true|tab=posted|postedPrio=' + (st.prio || 'standard') + '|postedAud=' + (st.aud || 'all') + (st.aud === 'types' ? '|postedTypes=' + (st.types == null ? 'act' : st.types) : st.aud === 'other' ? '|postedEx=' + (st.ex || '') : '') + '|postedBn=' + (st.bn ? st.bnTone || 'warning' : '') + '|postedPop=' + (st.pop ? 'true' : '') + '|toast=Posted.';
    var go = sch ? 'rsm:ann-manage:tab=scheduled|toast=Scheduled for ' + sch + ', ' + at + '.' : posted;
    var split = function (size, cls) {
      var label = sch ? 'Schedule for ' + (isP(ctx) ? sch.replace(/^\w+, /, '') : sch) + ', ' + at : 'Post'; // phones leave out the weekday, so the button fits 320px
      var menu = st.postMenu ? '<div class="popover menu open-in ax-pmenu" role="menu" aria-label="More ways to post"><a href="#" class="menu-item" role="menuitemradio" aria-checked="' + !sch + '" data-act="rsm:' + R + ':postMenu=|sched="><span class="bl-ck">' + (!sch ? I('check', 16) : '') + '</span>Post now</a><a href="#" class="menu-item" role="menuitemradio" aria-checked="' + !!sch + '" data-act="rsm:' + R + ':postMenu=|overlay=sched"><span class="bl-ck">' + (sch ? I('check', 16) : '') + '</span>Schedule…</a></div>' : '';
      return '<span class="split' + (cls ? ' ' + cls : '') + '">' + U.btn(label, { v: 'primary', size: size, act: go }) + U.btn('', { v: 'primary', icon: 'chevron-down', size: size, aria: 'More ways to post', cls: 'split-c', act: 'rsm:' + R + ':postMenu=' + (st.postMenu ? '' : 'true') }) + menu + '</span>';
    };
    var overlay = '';
    if (st.overlay === 'sched') {
      var body = '<div class="ax-dt">' + U.input({ value: 'Fri, Mar 19', icon: 'calendar', cls: 'ax-date' }) + tpick(R, st, 'schedT', 'Time', '9:00 AM') + '</div><p class="f-hint" style="margin-top:8px">Posts at the time you pick.</p>';
      var ok = U.btn('Schedule', { v: 'primary', size: bsz(ctx), act: 'rsm:' + R + ':overlay=|tp=|sched=true|schedD=Fri, Mar 19' }), cc = U.btn('Cancel', { size: bsz(ctx), act: 'rsm:' + R + ':overlay=|tp=' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Schedule the announcement', body: body, foot: ok + cc, stack: true }) : SCR.dialog(ctx, { title: 'Schedule the announcement', cls: 'ax-sdlg', body: body, foot: cc + ok });
    }
    return { desk: d ? split('md') : '', bar: split('bar', 'grow'), overlay: overlay };
  }
  window.ANN_X = { sections: annSections, post: annPost };

  /* ================= The demo's acts: blog:<command>[:<value>] ================= */
  var moreTimer = null;
  function act(St, v, api) {
    var p = v.split(':'), k = p[0], x = p.slice(1).join(':'), rs = function (r) { return St.rs[r] = St.rs[r] || {}; };
    switch (k) {
      case 'cat': { var b = rs('blog'); b.fcat = x; b.tab = 'feed'; b.batch = 1; b.overlay = ''; b.dd = ''; if (St.route !== 'blog') { api.go('blog'); return true; } api.render(); var sc = document.querySelector('#device .main-scroll'); if (sc) sc.scrollTop = 0; return true; }
      case 'q': { var bq = rs('blog'); bq.q = x; bq.batch = 1; break; }
      case 'annq': rs('announcements').q = x; break; // Search announcements
      case 'annmq': rs('ann-manage').q = x; break; // and on Manage announcements
      case 'spq': rs('search').q = x; rs('search').all = ''; break; // the Search results page's field
      case 'axbn': rs('announcement-form').bnText = x; break; // the banner text: its live preview and counter follow
      case 'axpop': rs('announcement-form').popTitle = x; break;
      case 'tag': { var bt = rs('blog'); bt.ftag = x; bt.tab = 'feed'; bt.overlay = ''; api.go('blog'); return true; }
      case 'feature': { var pf = rs('blog-post'); pf.menu = ''; var on = (DEMO.featured !== undefined ? DEMO.featured : featDefault()) === x; DEMO.featured = on ? '' : x; api.toast(on ? 'Stopped featuring it.' : 'Featured at the top of the Blog.'); break; }
      case 'focuscomment': { var f = document.querySelector('#device #bl-cnew'); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } else { var cs = document.querySelector('#device .bl-cmts'); if (cs) { cs.setAttribute('tabindex', '-1'); cs.scrollIntoView({ block: 'start' }); cs.focus(); } } return true; } // comments off: goes to the comments and their "Comments are off" line
      case 'comment': { var c = document.querySelector('#device #bl-cnew'); if (!c || !c.value.trim()) { if (c) c.focus(); return true; } rs('blog-post').posted = c.value.trim(); break; }
      case 'history': rs('blog-editor').overlay = 'history'; break;
      case 'restore': rs('blog-editor').overlay = ''; api.toast('Restored the version from ' + x + '.'); break;
      case 'more': { var bm = rs('blog'), per = perBatch(), nb = (+bm.batch || 1) + 1; if (bm.more || (per ? (nb - 1) * per >= feedList({ demo: true }, {}).length : +bm.batch >= 2)) return true; bm.more = true; api.render(); clearTimeout(moreTimer); moreTimer = setTimeout(function () { var b2 = rs('blog'); b2.more = false; b2.batch = per ? nb : 2; if (St.route === 'blog') api.render(); }, 900); return true; }
      case 'approve': { var bp = rs('blog-post'); bp.approving = true; api.render(); setTimeout(function () { bp.approving = false; DEMO.approved[x] = true; api.toast('Published. ' + nm(find(x).by) + ' and members were notified.'); api.render(); }, 700); return true; }
      case 'sendback': {
        var note = document.querySelector('#device #bl-note'), bs = rs('blog-post');
        if (!note || !note.value.trim()) { bs.sbErr = true; break; }
        bs.overlay = ''; bs.sbErr = false; DEMO.sent[x] = true; rs('blog').tab = 'approve'; api.toast('Sent back to ' + nm(find(x).by) + '.'); api.go('blog'); return true;
      }
      case 'unpub': rs('blog-post').overlay = ''; DEMO.unpub[x] = true; api.toast('Unpublished. It’s in ' + nm(find(x).by) + '’s drafts.'); rs('blog').tab = 'feed'; api.go('blog'); return true;
      case 'del': rs('blog-post').overlay = ''; DEMO.del[x] = true; api.toast('Deleted.'); rs('blog').tab = 'feed'; api.go('blog'); return true;
      case 'deldraft': rs('blog-editor').overlay = ''; DEMO.del[x] = true; api.toast('Draft deleted.'); rs('blog').tab = 'drafts'; api.go('blog'); return true;
      // Publish or Submit: a missing title, category or text shows the form's errors; otherwise it goes ahead.
      case 'try': {
        var tp = x.split(':'), how = tp[0], pid = tp[1], ed = rs('blog-editor'), post = pid !== 'new' ? find(pid) : null;
        var tt = DRAFT.id === (ed.id || '') && DRAFT.title != null ? DRAFT.title : ed.title != null ? ed.title : post ? post.title : '';
        var cs = ed.cats != null ? String(ed.cats).split(',').filter(Boolean) : post ? post.cats : [];
        var tx = DRAFT.id === (ed.id || '') && DRAFT.html != null ? U.plain(DRAFT.html).trim() : post ? 'x' : '';
        if (!tt.trim() || !cs.length || !tx) { ed.errs = true; ed.catOpen = ''; break; }
        ed.errs = false; DRAFT = {};
        if (pid === 'new') { // the demo's new post, published or waiting
          var np = { id: 'bn' + (DEMO.created.length + 1), title: tt, by: D.me, date: 'Mar 15', full: 'Mon, Mar 15, 2027', min: Math.max(1, Math.ceil(tx.split(/\s+/).length / 230)), cats: cs, pub: ed.who === 'public', reads: 0, cover: ed.cover === 'set' ? 'a' : null, st: how === 'publish' ? 'published' : 'waiting', excerpt: tx.slice(0, 180) };
          DEMO.created.unshift(np); St.rs['blog-editor'] = {};
          if (how === 'publish') { api.toast('Published. Members were notified.'); api.go('blog-post:' + np.id); return true; }
          rs('blog').tab = 'drafts'; api.toast('Sent for approval.'); api.go('blog'); return true;
        }
        return act(St, how + ':' + pid, api);
      }
      case 'draft': DRAFT = {}; rs('blog').tab = 'drafts'; api.toast(x === 'sched' ? 'Scheduled. It’s in your drafts until then.' : 'Saved to your drafts.'); api.go('blog'); return true;
      case 'submit': if (x !== 'new') DEMO.sent[x] = false; rs('blog').tab = 'drafts'; api.toast('Sent for approval.'); api.go('blog'); return true;
      case 'publish': { var id = x === 'new' ? 'b1' : x; DEMO.unpub[id] = false; DEMO.sent[id] = false; DEMO.approved[id] = true; api.toast('Published. Members were notified.'); api.go('blog-post:' + id); return true; }
      default: return false;
    }
    api.render();
    return true;
  }
  /* After each render: the feed's sentinel loads the next batch when it comes near the screen (the demo's endless scroll);
     typing in Search posts filters 300ms after the last key; typing in the editor shows "Saving…", then "Saved a moment ago". */
  var cbRef = null, qTimer = null, saveTimer = null, io = null;
  function init(device, cb) {
    cbRef = cb;
    if (io) { io.disconnect(); io = null; }
    var s = device.querySelector('[data-blog-more]'), root = device.querySelector('.main-scroll');
    var on = device.querySelector('.tp-list .tp-on'); if (on) on.parentNode.scrollTop = Math.max(0, on.offsetTop - 80); // the time list opens at the chosen time
    if (s && root && window.IntersectionObserver) { io = new IntersectionObserver(function (en) { if (en.some(function (e) { return e.isIntersecting; })) { io.disconnect(); io = null; cbRef('blog:more'); } }, { root: root, rootMargin: '0px 0px 300px 0px' }); io.observe(s); }
  }
  document.addEventListener('input', function (e) {
    var t = e.target; if (!t || !t.closest || !t.closest('#device')) return;
    var QS = { 'blog-q': 'q', 'ann-q': 'annq', 'annm-q': 'annmq', 'sp-q': 'spq', 'ax-bntext': 'axbn', 'ax-poptitle': 'axpop' };
    if (QS[t.id]) { clearTimeout(qTimer); var val = t.value, k = QS[t.id]; qTimer = setTimeout(function () { if (cbRef) cbRef('blog:' + k + ':' + val); }, 300); return; }
    if (t.closest('.bl-ed')) {
      // Keep what was typed (the title and the post), so opening a list or a dialog doesn't lose it.
      var edId = t.closest('.bl-ed').getAttribute('data-post') || '';
      if (DRAFT.id !== edId) DRAFT = { id: edId };
      if (t.id === 'bl-title') DRAFT.title = t.value;
      if (t.classList.contains('bl-rte')) DRAFT.html = t.innerHTML;
      var line = document.querySelector('#device .bl-save'); if (!line) return;
      line.textContent = 'Draft · Saving…'; clearTimeout(saveTimer);
      saveTimer = setTimeout(function () { var l2 = document.querySelector('#device .bl-save'); if (l2) l2.textContent = 'Draft · Saved a moment ago'; }, 2000);
    }
  });
  // Tags: Enter or a comma turns what was typed into a chip.
  document.addEventListener('keydown', function (e) {
    var t = e.target; if (!t || t.id !== 'bl-tag' || (e.key !== 'Enter' && e.key !== ',')) return;
    e.preventDefault(); var v = t.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 24); if (v && cbRef) cbRef('rsm:blog-editor:tagAdd=' + v);
  });
  // The editor's toolbar (the Rich-text editor's commands), kept apart from the event form's so neither changes the other's text.
  document.addEventListener('mousedown', function (e) {
    var b = e.target.closest && e.target.closest('[data-blrte]'); if (!b) return;
    e.preventDefault();
    var c = b.getAttribute('data-blrte'), ed = b.closest('.rte').querySelector('.rte-b'); ed.focus();
    if (c === 'heading') document.execCommand('formatBlock', false, 'h3');
    else if (c === 'link') document.execCommand('createLink', false, 'https://example.org');
    else if (c === 'image') document.execCommand('insertHTML', false, '<figure class="rte-img" contenteditable="false"><span>Image (placeholder)</span><figcaption>Caption (with its image description as alt text)</figcaption></figure><p><br></p>');
    else if (c === 'table') document.execCommand('insertHTML', false, '<table class="rte-tbl"><tr><th>What</th><th>Who</th></tr><tr><td>&nbsp;</td><td>&nbsp;</td></tr></table><p><br></p>');
    else if (c === 'clear') { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'p'); }
    else document.execCommand(c);
  });

  window.BLOG = { act: act, init: init, mustRead: mustRead, searchable: searchable, mustCount: function (ctx) { return mustList(ctx || { role: 'officer' }).length; } };
})();
