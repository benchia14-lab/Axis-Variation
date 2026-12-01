/* ============================================================================
   THE STAGES OF A VARIATION
   ============================================================================
   The cover sheet is stage 1 of five:

     1 cover sheet          app.js — the letter itself
     2 inclusions/exclusions  pick from SCOPE_LIBRARY (scope-library.js)
     3 schedule of rates      price it from SCHEDULE_OF_RATES (schedule-of-rates.js)
     4 documentation          the approval trail, then drawings & markups and day sheets
     5 review & download      the finished PDF, previewed, then saved and filed

   Every stage after the first adds pages to the same PDF, laid out by the same
   page builder as the letter (buildPdfDocument), so every page carries the
   letterhead and the page numbers run through the whole document. Uploaded
   PDFs are bound in whole, after the pages generated before them.

   Stages 2 and 3 are saved to the variation log with the rest of the form.
   Attachments are not: they are files, and the log is a list of fields.
============================================================================ */

const Stages = (function(){

  const ORDER = ['cover', 'scope', 'rates', 'docs', 'review'];
  const VIEWS = {
    cover: document.getElementById('view-editor'),
    scope: document.getElementById('view-scope'),
    rates: document.getElementById('view-rates'),
    docs: document.getElementById('view-docs'),
    review: document.getElementById('view-review')
  };
  let stage = 'cover';

  const num = v => {
    const n = parseFloat(String(v === undefined || v === null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  };
  const money = n => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const qtyText = n => (Math.round(n * 100) / 100).toLocaleString('en-AU');
  let nextId = 1;
  const newId = () => 'i' + (nextId++);

  function el(tag, cls, html){
    const e = document.createElement(tag);
    if(cls) e.className = cls;
    if(html !== undefined) e.innerHTML = html;
    return e;
  }

  /* ------------------------------------------------------------------------
     Navigation
  ------------------------------------------------------------------------ */

  const stepButtons = Array.prototype.slice.call(document.querySelectorAll('#stepper .step'));

  function go(next){
    if(!currentState) return;
    location.hash = '#/state/' + encodeURIComponent(currentState.code) + '/' + next;
  }

  // called by the router, so the browser's back button walks the stages too
  function show(next){
    if(ORDER.indexOf(next) === -1) next = 'cover';
    if(stage === 'review' && next !== 'review') dropBuild();
    stage = next;
    showOnly(VIEWS[next]);
    const at = ORDER.indexOf(next);
    stepButtons.forEach(b => {
      const i = ORDER.indexOf(b.getAttribute('data-stage'));
      b.classList.toggle('on', i === at);
      b.classList.toggle('done', i < at);
    });
    const side = VIEWS[next].querySelector('.form-side');
    if(side) side.scrollTop = 0;
    if(next === 'cover') render();
    if(next === 'scope') renderScope();
    if(next === 'rates'){ daySheetSchedules(); renderRates(); ensureRates(); }
    if(next === 'docs') renderDocs();
    if(next === 'review') enterReview();
  }

  stepButtons.forEach(b => b.addEventListener('click', () => go(b.getAttribute('data-stage'))));
  document.querySelectorAll('[data-go]').forEach(b => {
    b.addEventListener('click', () => {
      // leaving the documentation with something listed and not attached
      if(b.closest('#view-docs') && b.getAttribute('data-go') === 'review' && !confirmListedDocs()) return;
      go(b.getAttribute('data-go'));
    });
  });

  /* ------------------------------------------------------------------------
     Preview sheets — the letter's own letterhead and footer around a body
  ------------------------------------------------------------------------ */

  function letterSheet(){ return document.querySelector('#view-editor .sheet'); }

  function fillSheet(target, bodyNodes){
    const src = letterSheet();
    target.innerHTML = '';
    target.appendChild(stripIds(src.querySelector('.letterhead').cloneNode(true)));
    const inner = el('div', 'sheet-inner');
    const body = el('div', 'letter-body');
    bodyNodes.forEach(n => body.appendChild(n));
    inner.appendChild(body);
    target.appendChild(inner);
    target.appendChild(stripIds(src.querySelector('.sheet-footer').cloneNode(true)));
  }

  function sectionTitle(text, sub){
    const wrap = el('div', 'doc-title');
    wrap.appendChild(el('div', 'doc-title-main')).textContent = text;
    const line = [effectiveRef(), els['variationdesc'].value.trim()].filter(Boolean).join(' — ');
    const subText = sub || line;
    if(subText) wrap.appendChild(el('div', 'doc-title-sub')).textContent = subText;
    return wrap;
  }

  /* ========================================================================
     STAGE 2 · INCLUSIONS & EXCLUSIONS
  ======================================================================== */

  // Where each line comes from. The qualifications are the schedule of rates'
  // own, so they stay in step with the workbook they came from. General notes
  // are either on the variation or not (`single`); every other line can be
  // included or excluded.
  const GROUPS = [
    { key: 'inclusions' },
    { key: 'exclusions' },
    { key: 'qualifications' },
    { key: 'general', single: 'gen' }
  ];
  const groupOf = key => GROUPS.find(g => g.key === key) || GROUPS[0];

  // How the list is shown: one dropdown for everything that can be included
  // or excluded, whichever list it came from, and one for the general notes.
  const LIST_GROUPS = [
    { key: 'scope', title: 'Inclusions & Exclusions', members: ['inclusions', 'exclusions', 'qualifications'] },
    { key: 'general', title: 'General', members: ['general'] }
  ];
  const listGroupOf = group => LIST_GROUPS.find(g => g.members.indexOf(group) !== -1) || LIST_GROUPS[0];

  // How it prints: under the heading its state puts it, not its origin
  const PRINT_HEADINGS = [
    { print: 'in', title: 'Inclusions' },
    { print: 'out', title: 'Exclusions' },
    { print: 'gen', title: 'General' }
  ];

  let scopeItems = [];
  let scopeFilter = 'all';
  const openGroups = {};    // collapsed unless opened

  function libraryLines(key){
    if(key === 'qualifications') return (typeof SCHEDULE_OF_RATES !== 'undefined' && SCHEDULE_OF_RATES.notes) || [];
    return (typeof SCOPE_LIBRARY !== 'undefined' && SCOPE_LIBRARY[key]) || [];
  }

  /* A line can carry blanks, written {name} -- the working hours in "After
     hours works (working hours are {hours})". Each is a box on the line, its
     value kept with the variation; what prints is the line filled in, and a
     blank left empty takes its bracket with it. */
  const BLANK = /\{(\w+)\}/g;
  const blanksIn = text => (String(text).match(BLANK) || []).map(m => m.slice(1, -1));

  function itemText(item){
    const values = item.values || {};
    return String(item.text)
      .replace(/\s*\(([^()]*)\)/g, (all, inner) =>
        blanksIn(inner).some(k => !String(values[k] || '').trim()) ? '' : all)
      .replace(BLANK, (m, k) => String(values[k] || '').trim())
      .replace(/\s{2,}/g, ' ').trim();
  }

  // the same line as it was saved before it had a blank: its wording with
  // whatever stood where the blank now is
  function matchBlanks(template, text){
    const parts = String(template).split(BLANK);
    let pattern = '';
    const names = [];
    parts.forEach((part, i) => {
      if(i % 2) { names.push(part); pattern += '(.*?)'; }
      else pattern += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    const m = new RegExp('^' + pattern + '$').exec(text);
    if(!m) return null;
    const values = {};
    names.forEach((n, i) => { values[n] = m[i + 1]; });
    return values;
  }

  // every line on offer, none of them chosen: each variation picks its own
  function defaultScope(){
    const items = [];
    GROUPS.forEach(g => {
      libraryLines(g.key).forEach(entry => {
        const text = typeof entry === 'string' ? entry : entry.text;
        const item = { id: newId(), text: text, group: g.key, state: 'off' };
        const blanks = blanksIn(text);
        if(blanks.length){
          item.values = {};
          blanks.forEach(k => { item.values[k] = (typeof entry === 'object' && entry[k]) || ''; });
        }
        items.push(item);
      });
    });
    return items;
  }
  scopeItems = defaultScope();

  // what prints, and under which heading -- an inclusion can be excluded on
  // this variation and the other way round, so the heading follows the state
  function scopePrinted(){
    return {
      in: scopeItems.filter(i => i.state === 'in'),
      out: scopeItems.filter(i => i.state === 'out'),
      gen: scopeItems.filter(i => i.state === 'gen'),
      qual: []
    };
  }

  const scopeList = document.getElementById('scope-list');
  const scopeSearch = document.getElementById('scope-search');
  const scopeCounts = document.getElementById('scope-counts');

  function setItemState(item, state){
    item.state = item.state === state ? 'off' : state;
    renderScope();
  }

  function cycleItem(item){
    const single = groupOf(item.group).single;
    if(single){ item.state = item.state === single ? 'off' : single; }
    else { item.state = { in: 'out', out: 'off', off: 'in' }[item.state] || 'in'; }
    renderScope();
  }

  function groupCounts(items){
    const n = st => items.filter(i => i.state === st).length;
    const parts = [];
    if(n('in')) parts.push(n('in') + ' included');
    if(n('out')) parts.push(n('out') + ' excluded');
    if(n('gen') + n('qual')) parts.push((n('gen') + n('qual')) + ' added');
    return (parts.length ? parts.join(' · ') + ' of ' : '') + items.length;
  }

  function renderScopeList(){
    const q = scopeSearch.value.trim().toLowerCase();
    const matches = item => {
      if(q && itemText(item).toLowerCase().indexOf(q) === -1) return false;
      if(scopeFilter === 'all') return true;
      if(scopeFilter === 'on') return item.state !== 'off';
      return item.state === scopeFilter;
    };
    const scrollAt = scopeList.closest('.form-side').scrollTop;
    scopeList.innerHTML = '';
    LIST_GROUPS.forEach(g => {
      const items = scopeItems.filter(i => g.members.indexOf(i.group) !== -1);
      const shown = items.filter(matches);
      if(!shown.length) return;
      // a search or a filter opens every group it finds something in
      const open = !!(q || scopeFilter !== 'all' || openGroups[g.key]);
      const head = el('button', 'scope-group-head' + (open ? ' open' : ''));
      head.type = 'button';
      head.innerHTML = '<span class="sor-caret">' + (open ? '▾' : '▸') + '</span>' +
        '<span class="sg-title">' + escapeHtml(g.title) + '</span>' +
        '<span class="scope-group-count">' + escapeHtml(groupCounts(items)) + '</span>';
      head.addEventListener('click', () => {
        openGroups[g.key] = !open;
        renderScopeList();
      });
      scopeList.appendChild(head);
      if(!open) return;

      shown.forEach(item => {
        const row = el('div', 'scope-item st-' + item.state);
        let text;
        if(item.values){
          // the wording, with a box where each blank goes
          text = el('div', 'si-text si-template');
          String(item.text).split(BLANK).forEach((part, i) => {
            if(i % 2 === 0){
              if(!part) return;
              const span = el('span');
              span.textContent = part;
              span.addEventListener('click', () => cycleItem(item));
              text.appendChild(span);
              return;
            }
            const box = el('input', 'si-fill');
            box.type = 'text';
            box.value = item.values[part] || '';
            box.placeholder = part;
            box.size = Math.max(10, box.value.length + 3);
            box.title = 'Change for this variation';
            box.addEventListener('input', () => {
              item.values[part] = box.value;
              box.size = Math.max(10, box.value.length + 3);
              renderScopePreview();
            });
            text.appendChild(box);
          });
        } else {
          text = el('button', 'si-text');
          text.type = 'button';
          text.textContent = item.text;
          text.addEventListener('click', () => cycleItem(item));
        }
        text.title = 'Click to change';
        row.appendChild(text);

        const actions = el('div', 'si-actions');
        const btn = (label, state, cls) => {
          const b = el('button', 'si-btn ' + cls + (item.state === state ? ' on' : ''), label);
          b.type = 'button';
          b.addEventListener('click', () => setItemState(item, state));
          actions.appendChild(b);
        };
        const single = groupOf(item.group).single;
        if(single){
          btn(item.state === single ? '✓ Added' : 'Add', single, 'si-gen');
        } else {
          btn(item.state === 'in' ? '✓ Include' : 'Include', 'in', 'si-in');
          btn(item.state === 'out' ? '✕ Exclude' : 'Exclude', 'out', 'si-out');
        }
        if(item.custom){
          const rm = el('button', 'si-remove', '&times;');
          rm.type = 'button';
          rm.title = 'Remove this line';
          rm.addEventListener('click', () => {
            scopeItems = scopeItems.filter(i => i !== item);
            renderScope();
          });
          actions.appendChild(rm);
        }
        row.appendChild(actions);
        scopeList.appendChild(row);
      });
    });
    if(!scopeList.children.length){
      scopeList.appendChild(el('div', 'scope-empty', q ? 'Nothing in the list matches “' + escapeHtml(q) + '”.' : 'Nothing here.'));
    }
    scopeList.closest('.form-side').scrollTop = scrollAt;

    const p = scopePrinted();
    scopeCounts.innerHTML = '<strong>' + p.in.length + '</strong> included · <strong>' + p.out.length +
      '</strong> excluded · <strong>' + (p.gen.length + p.qual.length) + '</strong> notes';
  }

  function scopeBlocks(){
    const p = scopePrinted();
    const blocks = [];
    PRINT_HEADINGS.forEach(g => {
      const list = p[g.print];
      if(!list.length) return;
      const items = list.map(i => {
        const d = el('div', 'scope-line');
        d.textContent = itemText(i);
        return d;
      });
      blocks.push({ heading: g.title, items: items });
    });
    return blocks;
  }

  function renderScopePreview(){
    const nodes = [sectionTitle('Inclusions & Exclusions')];
    const blocks = scopeBlocks();
    blocks.forEach(b => {
      const wrap = el('div', 'scope-block');
      wrap.appendChild(el('p', 'dwg-panel-title', escapeHtml(b.heading)));
      b.items.forEach(i => wrap.appendChild(i));
      nodes.push(wrap);
    });
    if(!blocks.length){
      nodes.push(el('p', 'scope-empty', 'Nothing is included or excluded yet — click lines on the left to add them.'));
    }
    fillSheet(document.getElementById('scope-sheet'), nodes);
  }

  function renderScope(){
    renderScopeList();
    renderScopePreview();
  }

  scopeSearch.addEventListener('input', renderScopeList);
  document.querySelectorAll('#scope-filter .chip').forEach(c => {
    c.addEventListener('click', () => {
      scopeFilter = c.getAttribute('data-filter');
      document.querySelectorAll('#scope-filter .chip').forEach(x => x.classList.toggle('on', x === c));
      renderScopeList();
    });
  });

  const scopeNew = document.getElementById('scope-new');
  document.querySelectorAll('[data-add]').forEach(b => {
    b.addEventListener('click', () => {
      const text = scopeNew.value.trim().replace(/\s+/g, ' ');
      if(!text){ scopeNew.focus(); return; }
      const state = b.getAttribute('data-add');
      const group = state === 'in' ? 'inclusions' : state === 'out' ? 'exclusions' : 'general';
      openGroups[listGroupOf(group).key] = true;
      // added at the end of its group, where it will print
      const lastOfGroup = scopeItems.map(i => i.group).lastIndexOf(group);
      scopeItems.splice(lastOfGroup + 1, 0, { id: newId(), text: text, group: group, state: state, custom: true });
      scopeNew.value = '';
      renderScope();
    });
  });

  document.getElementById('scope-reset').addEventListener('click', () => {
    if(!confirm('Start the list again? Every line is unselected and lines you added for this variation are removed.')) return;
    scopeItems = defaultScope();
    renderScope();
  });
  document.getElementById('scope-expand').addEventListener('click', () => {
    const anyClosed = LIST_GROUPS.some(g => !openGroups[g.key]);
    LIST_GROUPS.forEach(g => { openGroups[g.key] = anyClosed; });
    renderScopeList();
  });
  document.getElementById('scope-clear').addEventListener('click', () => {
    scopeItems.forEach(i => { i.state = 'off'; });
    renderScope();
  });

  /* ========================================================================
     STAGE 3 · SCHEDULE OF RATES
     ------------------------------------------------------------------------
     Measured the way the master schedule is: for each line, a quantity added
     and a quantity deducted, the difference times the rate. Only measured
     lines print. Lines that are not in the schedule go under "Additional
     items" with a rate typed for this one job.

     A variation can carry several schedules -- one per zone, level or area --
     kept as tabs. Each prints on its own pages under its own name, and with
     more than one, a summary of them all comes first. GST is charged once,
     on the total of every schedule.

     Any line can carry a comment, and its rate can be adjusted for this
     variation; the contract rate stays alongside it so the change shows.

     A line can be taken more than once ("+ again"): Tradesman Normal Time
     for each person on a day sheet, say, each with their name in the comment
     and their own hours. The copies are kept in `measured` under their own
     keys, with `of` naming the line they repeat.

     A day sheet variation gets a schedule per day sheet, made when the rates
     step opens, and opens on the labour rates: day sheets are hours per person.
  ======================================================================== */

  const MASTER_SOR = (typeof SCHEDULE_OF_RATES !== 'undefined') ? SCHEDULE_OF_RATES
    : { title: 'Schedule of Rates', sections: [], notes: [], preamble: [], gstPercent: 10 };
  // the schedule in use: the master, or the master with a project's agreed
  // rates laid over it (agreed-rates.js)
  let SOR = MASTER_SOR;
  const keyOf = (section, desc) => section + '\u0000' + desc;

  // Per schedule, what has been measured, keyed by section and description.
  // The rate and unit are copied in when a line is first touched, so a
  // variation reopened after the workbook changes keeps the rates it was
  // issued at; `r0` is the contract rate, `r` what is charged.
  function newSchedule(name){
    return {
      id: newId(),
      name: name,
      measured: {},          // key -> { section, d, u, r, r0, c, add, ded[, of, n] }; of/n on a repeated line
      percents: {},          // key -> { section, d, percent }, the prelims applied
      pct: {},               // key -> the percentage typed for a prelim, applied or not
      extras: [],            // { id, d, c, u, r, add, ded }
      notes: '',
      daySheet: ''           // on a day sheet variation, the day sheet this schedule prices
    };
  }

  // the repeats of a line on a schedule, in the order they were added
  function copiesOf(sch, k){
    return Object.keys(sch.measured).filter(x => sch.measured[x].of === k)
      .sort((a, b) => num(sch.measured[a].n) - num(sch.measured[b].n));
  }
  let copySeq = 0;
  const copyKey = (k, n) => k + '\u0001' + n;

  let book = null;           // { schedules: [...], active, gstPercent }
  let rates = null;          // the schedule on the open tab

  function defaultBook(){
    const first = newSchedule('Schedule 1');
    return { schedules: [first], active: 0, gstPercent: SOR.gstPercent === undefined ? 10 : SOR.gstPercent };
  }
  book = defaultBook();
  rates = book.schedules[0];

  const diffOf = e => num(e.add) - Math.abs(num(e.ded));
  const isMeasured = e => !!e && !!(num(e.add) || num(e.ded));

  function computeSchedule(sch){
    const sections = [];
    SOR.sections.forEach(s => {
      const lines = [];
      s.lines.forEach(l => {
        if(l.percent !== undefined) return;
        const k = keyOf(s.title, l.d);
        [k].concat(copiesOf(sch, k)).forEach(x => { if(isMeasured(sch.measured[x])) lines.push(lineCalc(sch.measured[x])); });
      });
      if(lines.length) sections.push({ title: s.title, lines: lines, total: lines.reduce((n, l) => n + l.amount, 0) });
    });
    // measured lines no longer in the schedule are kept under their old section
    Object.keys(sch.measured).forEach(k => {
      const e = sch.measured[k];
      if(!isMeasured(e) || findLine(e.section, e.d)) return;
      let sec = sections.find(s => s.title === e.section);
      if(!sec){ sec = { title: e.section, lines: [], total: 0 }; sections.push(sec); }
      const l = lineCalc(e);
      sec.lines.push(l);
      sec.total += l.amount;
    });
    const extras = sch.extras.filter(e => e.d.trim() && isMeasured(e)).map(lineCalc);
    if(extras.length) sections.push({ title: 'Additional Items', lines: extras, total: extras.reduce((n, l) => n + l.amount, 0) });

    const works = sections.reduce((n, s) => n + s.total, 0);
    // prelims: each a percentage of the measured works, never of each other
    const percents = Object.keys(sch.percents).map(k => sch.percents[k])
      .map(p => ({ d: p.d, section: p.section, percent: num(p.percent), amount: works * num(p.percent) / 100 }));
    const exGst = works + percents.reduce((n, p) => n + p.amount, 0);
    return { schedule: sch, sections: sections, works: works, percents: percents, exGst: exGst };
  }

  // every schedule, and the variation's totals across them
  function computeRates(){
    const list = book.schedules.map(computeSchedule);
    const exGst = list.reduce((n, c) => n + c.exGst, 0);
    const gst = exGst * num(book.gstPercent) / 100;
    return { list: list, exGst: exGst, gst: gst, incGst: exGst + gst };
  }

  function lineCalc(e){
    const diff = diffOf(e);
    return { d: e.d, c: (e.c || '').trim(), u: e.u, r: num(e.r), add: num(e.add), ded: Math.abs(num(e.ded)),
             diff: diff, amount: diff * num(e.r) };
  }

  function findLine(section, desc){
    const s = SOR.sections.find(x => x.title === section);
    return s ? s.lines.find(l => l.d === desc) : null;
  }

  const priced = c => c.sections.length > 0;
  function hasPricing(g){ return g.list.some(priced); }

  /* ---- the tabs -------------------------------------------------------------- */

  const sorTabs = document.getElementById('sor-tabs');
  const sorName = document.getElementById('sor-name');

  function openTab(i){
    book.active = Math.max(0, Math.min(i, book.schedules.length - 1));
    rates = book.schedules[book.active];
    renderRates();
  }

  function renderTabs(){
    const g = computeRates();
    sorTabs.innerHTML = '';
    book.schedules.forEach((sch, i) => {
      const t = el('button', 'sor-tab' + (i === book.active ? ' on' : ''));
      t.type = 'button';
      t.innerHTML = '<span class="sor-tab-name">' + escapeHtml(sch.name || 'Untitled') + '</span>' +
        '<span class="sor-tab-total">' + (g.list[i].exGst ? money(g.list[i].exGst) : '—') + '</span>';
      t.title = 'Double-click to rename';
      t.addEventListener('click', () => { if(i !== book.active) openTab(i); });
      t.addEventListener('dblclick', () => { sorName.focus(); sorName.select(); });
      sorTabs.appendChild(t);
    });
    const add = el('button', 'sor-tab sor-tab-add', '+ New schedule');
    add.type = 'button';
    add.title = 'Add a schedule for another zone or area';
    add.addEventListener('click', () => {
      book.schedules.push(newSchedule('Schedule ' + (book.schedules.length + 1)));
      openTab(book.schedules.length - 1);
      sorName.focus();
      sorName.select();
    });
    sorTabs.appendChild(add);
    sorName.value = rates.name;
    document.getElementById('sor-delete').disabled = book.schedules.length < 2;
  }

  sorName.addEventListener('input', () => {
    rates.name = sorName.value;
    const t = sorTabs.querySelector('.sor-tab.on .sor-tab-name');
    if(t) t.textContent = rates.name || 'Untitled';
    updateRates();
  });

  document.getElementById('sor-duplicate').addEventListener('click', () => {
    const copy = JSON.parse(JSON.stringify(rates));
    copy.id = newId();
    copy.name = (rates.name || 'Schedule') + ' (copy)';
    copy.daySheet = '';
    copy.extras.forEach(e => { e.id = newId(); });
    book.schedules.splice(book.active + 1, 0, copy);
    openTab(book.active + 1);
    sorName.focus();
    sorName.select();
  });

  document.getElementById('sor-delete').addEventListener('click', () => {
    if(book.schedules.length < 2) return;
    if(!confirm('Delete the schedule "' + (rates.name || 'Untitled') + '" and everything measured on it?')) return;
    book.schedules.splice(book.active, 1);
    openTab(book.active);
  });

  /* ---- the editor ---------------------------------------------------------- */

  const sorSections = document.getElementById('sor-sections');
  const sorSearch = document.getElementById('sor-search');
  const sorOnly = document.getElementById('sor-only');
  const sorService = document.getElementById('sor-service');
  const sorFold = document.getElementById('sor-fold');
  const sorHits = document.getElementById('sor-hits');
  const sorGst = document.getElementById('sor-gst');
  const sorNotes = document.getElementById('sor-notes');
  const sorSummary = document.getElementById('sor-summary');
  const sorExtras = document.getElementById('sor-extras');
  document.getElementById('sor-preamble').textContent = (SOR.preamble || []).join(' ');
  document.getElementById('sor-preamble').hidden = !(SOR.preamble || []).length;
  const openSections = {};
  // While searching or filtering, each section with a hit can still be
  // folded. Those choices last until the search changes; a new search starts
  // with the sections closed (so the service is picked from its heading),
  // unless its hits are all in one section or there are only a few.
  let foldKey = null, foldOpen = {}, servicesFor = null;
  // every word typed has to appear, in any order: "pvc 100" finds "100 PVC"
  const searchWords = q => q.split(/\s+/).filter(Boolean);
  const matches = (words, text) => words.every(w => text.indexOf(w) !== -1);
  // the services to pick from, in schedule order
  function fillServices(){
    const keep = sorService.value;
    sorService.innerHTML = '<option value="">All services</option>';
    SOR.sections.forEach(s => {
      const o = el('option');
      o.value = s.title;
      o.textContent = s.title;
      sorService.appendChild(o);
    });
    sorService.value = SOR.sections.some(s => s.title === keep) ? keep : '';
  }

  // touched: measured, commented on, or re-rated
  const touched = e => !!e && (isMeasured(e) || (e.c || '').trim() || num(e.r) !== num(e.r0));

  // a line or any of its repeats
  const anyOf = (k, test) => [k].concat(copiesOf(rates, k)).some(x => test(rates.measured[x]));

  function measuredIn(s){
    return s.lines.filter(l => {
      if(l.percent !== undefined) return !!rates.percents[keyOf(s.title, l.d)];
      return anyOf(keyOf(s.title, l.d), isMeasured);
    }).length;
  }

  // labour lines are hours per person: the comment is who
  const isLabour = s => /labou?r/i.test(s.title);

  function textInput(value, ph, cls, onInput){
    const i = el('input');
    i.type = 'text';
    i.className = 'dwg-input ' + (cls || '');
    i.value = value === undefined || value === null ? '' : value;
    i.placeholder = ph;
    i.addEventListener('input', () => onInput(i.value, i));
    return i;
  }

  const qtyInput = (value, ph, onInput) => {
    const i = textInput(value, ph, 'mono-input sor-q', onInput);
    i.inputMode = 'decimal';
    return i;
  };

  // the description, with the words searched for marked
  function markWords(span, text, words){
    if(!words.length){ span.textContent = text; return; }
    const re = new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
    text.split(re).forEach((part, i) => {
      if(i % 2) span.appendChild(el('mark', 'sor-hit')).textContent = part;
      else if(part) span.appendChild(document.createTextNode(part));
    });
  }

  function scheduleRow(s, l, words, repeat){
    const base = keyOf(s.title, l.d);
    const k = repeat || base;
    const row = el('div', 'sor-row' + (repeat ? ' sor-row-copy' : ''));
    const desc = el('div', 'sor-desc');
    markWords(desc.appendChild(el('span', 'sor-d')), l.d, words || []);

    if(l.percent !== undefined){
      // A prelim: a percentage of the measured works on this schedule, typed
      // for this variation and applied with the tick. The workbook's figure,
      // if it has one, is only where it starts.
      row.classList.add('sor-row-pct');
      desc.appendChild(el('span', 'sor-meta', '% of the measured works on this schedule' +
        (l.percent !== null ? ' · usually ' + qtyText(l.percent) + '%' : '')));
      row.appendChild(desc);
      const applied = () => rates.percents[k];
      const startAt = applied() ? applied().percent
        : rates.pct[k] !== undefined ? rates.pct[k] : (l.percent !== null ? l.percent : '');
      const pctBox = el('div', 'sor-pct');
      const pct = textInput(startAt, '0', 'mono-input sor-r', v => {
        rates.pct[k] = v;
        pct.classList.remove('field-invalid');
        if(applied()) applied().percent = num(v);
        updateRates();
      });
      pct.inputMode = 'decimal';
      pctBox.appendChild(pct);
      pctBox.appendChild(el('span', 'sor-pct-sign', '%'));
      row.appendChild(pctBox);
      const lab = el('label', 'sor-apply');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !!applied();
      cb.addEventListener('change', () => {
        if(cb.checked){
          if(!(num(pct.value) > 0)){
            // nothing to apply yet: say where the percentage goes
            cb.checked = false;
            pct.classList.add('field-invalid');
            pct.focus();
            return;
          }
          rates.percents[k] = { section: s.title, d: l.d, percent: num(pct.value) };
        } else {
          rates.pct[k] = pct.value;
          delete rates.percents[k];
        }
        row.classList.toggle('on', cb.checked);
        updateRates();
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(' Apply'));
      row.appendChild(lab);
      row.classList.toggle('on', cb.checked);
      row.appendChild(el('div', 'sor-amount')).setAttribute('data-pct', k);
      return row;
    }

    // with agreed rates in use, every line says which rate it is on
    const meta = desc.appendChild(el('span', 'sor-meta', escapeHtml(l.u) +
      (source.kind === 'master' || source.kind === 'pending' ? ''
        : l.added ? ' · <b class="sor-tag agreed">agreed · not in master</b>'
        : l.agreed ? ' · <b class="sor-tag agreed">agreed</b>' : ' · <b class="sor-tag">master rate</b>')));
    // shown only once the rate has been typed over
    const adj = meta.appendChild(el('span', 'sor-adj', ' · contract ' + money(l.r) + ' '));
    const reset = adj.appendChild(el('button', 'sor-reset', 'reset'));
    reset.type = 'button';
    reset.title = 'Back to the contract rate';
    if(repeat){
      // a repeat: the same item again, removed on its own
      const rm = meta.appendChild(el('button', 'sor-again sor-again-rm', 'remove'));
      rm.type = 'button';
      rm.title = 'Remove this line';
      rm.addEventListener('click', () => { delete rates.measured[k]; buildRatesEditor(); updateRates(); });
    } else {
      const again = meta.appendChild(el('button', 'sor-again', isLabour(s) ? '+ another person' : '+ again'));
      again.type = 'button';
      again.title = isLabour(s) ? 'The same rate again, for another person' : 'The same item again, on a line of its own';
      again.addEventListener('click', () => {
        const n = Date.now() * 100 + (copySeq++ % 100);
        const key = copyKey(base, n);
        rates.measured[key] = { section: s.title, d: l.d, u: l.u, r: l.r, r0: l.r, c: '', add: '', ded: '', of: base, n: n };
        // a filter on measured lines would hide the new, empty one
        buildRatesEditor();
        updateRates();
        const made = sorSections.querySelector('[data-key="' + CSS.escape(key) + '"]');
        const box = made && made.parentNode.querySelector('.sor-c');
        if(box) box.focus();
      });
    }
    row.appendChild(desc);
    const cur = rates.measured[k] || {};
    const entry = () => rates.measured[k] ||
      (rates.measured[k] = { section: s.title, d: l.d, u: l.u, r: l.r, r0: l.r, c: '', add: '', ded: '' });
    const sync = () => {
      const e = rates.measured[k];
      // a repeat stays until it is removed, filled in or not
      if(e && !e.of && !touched(e)) delete rates.measured[k];
      row.classList.toggle('on', isMeasured(rates.measured[k]));
      const adjusted = !!rates.measured[k] && num(rates.measured[k].r) !== num(rates.measured[k].r0);
      rateBox.classList.toggle('adjusted', adjusted);
      adj.hidden = !adjusted;
      updateRates();
    };
    const set = (field, v) => { entry()[field] = v; sync(); };

    row.appendChild(textInput(cur.c, isLabour(s) ? 'Name' : 'Comment…', 'sor-c', v => set('c', v)));

    const rateBox = el('div', 'sor-rate-box');
    const rate = textInput(cur.r !== undefined ? cur.r : l.r, String(l.r), 'mono-input sor-r', v => set('r', v));
    rate.inputMode = 'decimal';
    rate.title = 'Contract rate ' + money(l.r) + ' — type over it to adjust for this variation';
    reset.addEventListener('click', () => {
      const e = rates.measured[k];
      if(!e) return;
      e.r = e.r0;
      rate.value = e.r0;
      sync();
    });
    rateBox.appendChild(rate);
    row.appendChild(rateBox);

    row.appendChild(qtyInput(cur.add, 'Add', v => set('add', v)));
    row.appendChild(qtyInput(cur.ded, 'Ded', v => set('ded', v)));
    row.appendChild(el('div', 'sor-amount')).setAttribute('data-key', k);
    row.classList.toggle('on', isMeasured(cur.d ? cur : null));
    const adjusted = cur.d !== undefined && num(cur.r) !== num(cur.r0);
    rateBox.classList.toggle('adjusted', adjusted);
    adj.hidden = !adjusted;
    return row;
  }

  const ROW_HEAD = '<div>Description</div><div>Comment</div><div class="r">Rate</div><div>Add</div><div>Ded</div><div class="r">Total</div>';
  const PCT_HEAD = '<div>Description</div><div class="r">Percentage</div><div>Apply</div><div class="r">Total</div>';
  const isPrelims = s => s.lines.length > 0 && s.lines.every(l => l.percent !== undefined);

  function buildRatesEditor(){
    if(servicesFor !== SOR){ servicesFor = SOR; fillServices(); }
    const q = sorSearch.value.trim().toLowerCase();
    const words = searchWords(q);
    const only = sorOnly.checked;
    const service = sorService.value;
    const scrollAt = sorSections.closest('.form-side').scrollTop;
    sorSections.innerHTML = '';

    const found = SOR.sections.filter(s => !service || s.title === service).map(s => ({ s: s, lines: s.lines.filter(l => {
      if(words.length && !matches(words, (s.title + ' ' + (l.group || '') + ' ' + l.d + ' ' + (l.u || '')).toLowerCase())) return false;
      if(only){
        if(l.percent !== undefined) return !!rates.percents[keyOf(s.title, l.d)];
        return anyOf(keyOf(s.title, l.d), touched) || copiesOf(rates, keyOf(s.title, l.d)).length > 0;
      }
      return true;
    }) })).filter(f => f.lines.length);

    const filtering = !!(words.length || only || service);
    const key = [q, only, service].join('|');
    if(key !== foldKey){
      foldKey = key;
      foldOpen = {};
      // what a search or filter shows first: a measured-only view, a single
      // service or a single section is opened; a search across several
      // services is shown as their headings, to pick from
      if(filtering){
        const startOpen = only || !!service || found.length === 1 ||
          found.reduce((n, f) => n + f.lines.length, 0) <= 5;
        found.forEach(f => { foldOpen[f.s.title] = startOpen; });
      }
    }
    const hits = found.reduce((n, f) => n + f.lines.length, 0);
    sorFold.hidden = !filtering || !found.length;
    sorHits.textContent = hits + ' rate' + (hits === 1 ? '' : 's') + ' in ' +
      found.length + ' section' + (found.length === 1 ? '' : 's') + ' ·';

    found.forEach(f => {
      const s = f.s, lines = f.lines;
      const open = filtering ? !!foldOpen[s.title] : !!openSections[s.title];

      const box = el('div', 'sor-section' + (open ? ' open' : ''));
      const head = el('button', 'sor-section-head');
      head.type = 'button';
      const count = measuredIn(s);
      head.innerHTML = '<span class="sor-caret">' + (open ? '▾' : '▸') + '</span>' +
        '<span class="sor-title">' + escapeHtml(s.title) + '</span>' +
        '<span class="sor-count">' + (words.length && !only
          ? lines.length + ' of ' + s.lines.length + ' match' + (lines.length === 1 ? 'es' : '') + (count ? ' · ' + count + ' measured' : '')
          : isPrelims(s)
          ? (count ? count + ' applied' : s.lines.length + ' items')
          : (count ? count + ' measured' : s.lines.length + ' rates')) + '</span>' +
        '<span class="sor-sec-total" data-sec="' + escapeHtml(s.title) + '"></span>';
      head.addEventListener('click', () => {
        if(filtering) foldOpen[s.title] = !open;
        else openSections[s.title] = !open;
        buildRatesEditor();
        updateRates();
      });
      box.appendChild(head);

      if(open){
        if(s.note) box.appendChild(el('div', 'sor-note')).textContent = s.note;
        const grid = el('div', 'sor-grid');
        grid.appendChild(el('div', 'sor-row sor-row-head' + (isPrelims(s) ? ' sor-row-pct' : ''), isPrelims(s) ? PCT_HEAD : ROW_HEAD));
        let group = null;
        lines.forEach(l => {
          // a line's group, where it has one, heads the lines that share it
          if(l.group && l.group !== group){
            grid.appendChild(el('div', 'sor-subhead')).textContent = l.group;
            group = l.group;
          }
          grid.appendChild(scheduleRow(s, l, words));
          copiesOf(rates, keyOf(s.title, l.d)).forEach(ck => grid.appendChild(scheduleRow(s, l, words, ck)));
        });
        box.appendChild(grid);
      }
      sorSections.appendChild(box);
    });
    if(!found.length){
      sorSections.appendChild(el('div', 'scope-empty', only && !words.length
        ? 'Nothing measured' + (service ? ' under ' + escapeHtml(service) : '') + ' on this schedule yet.'
        : 'Nothing in ' + (service ? escapeHtml(service) : 'the schedule') + ' matches.'));
    }
    sorSections.closest('.form-side').scrollTop = scrollAt;
  }

  function buildExtras(){
    sorExtras.innerHTML = '';
    if(rates.extras.length){
      sorExtras.appendChild(el('div', 'sor-xrow sor-row-head',
        '<div>Description</div><div>Comment</div><div>Unit</div><div class="r">Rate</div><div>Add</div><div>Ded</div><div class="r">Total</div><div></div>'));
    }
    rates.extras.forEach(e => {
      const row = el('div', 'sor-xrow');
      const field = (key, cls, ph, decimal) => {
        const i = textInput(e[key], ph, cls, v => { e[key] = v; updateRates(); });
        if(decimal) i.inputMode = 'decimal';
        row.appendChild(i);
        return i;
      };
      field('d', '', 'Description');
      field('c', 'sor-c', 'Comment…');
      field('u', '', 'each');
      field('r', 'mono-input sor-r', '0.00', true);
      field('add', 'mono-input sor-q', 'Add', true);
      field('ded', 'mono-input sor-q', 'Ded', true);
      row.appendChild(el('div', 'sor-amount')).setAttribute('data-extra', e.id);
      const rm = el('button', 'dwg-remove', '&times;');
      rm.type = 'button';
      rm.title = 'Remove line';
      rm.addEventListener('click', () => {
        rates.extras = rates.extras.filter(x => x !== e);
        buildExtras();
        updateRates();
      });
      row.appendChild(rm);
      sorExtras.appendChild(row);
    });
  }

  document.getElementById('sor-extra-add').addEventListener('click', () => {
    rates.extras.push({ id: newId(), d: '', c: '', u: '', r: '', add: '', ded: '' });
    buildExtras();
    updateRates();
    const inputs = sorExtras.querySelectorAll('.sor-xrow:last-child input');
    if(inputs.length) inputs[0].focus();
  });

  sorSearch.addEventListener('input', () => { buildRatesEditor(); updateRates(); });
  sorOnly.addEventListener('change', () => { buildRatesEditor(); updateRates(); });
  sorService.addEventListener('change', () => { buildRatesEditor(); updateRates(); });
  const foldAll = open => {
    SOR.sections.forEach(s => { foldOpen[s.title] = open; });
    buildRatesEditor();
    updateRates();
  };
  document.getElementById('sor-open-all').addEventListener('click', () => foldAll(true));
  document.getElementById('sor-close-all').addEventListener('click', () => foldAll(false));
  sorGst.addEventListener('input', () => { book.gstPercent = sorGst.value; updateRates(); });
  sorNotes.addEventListener('input', () => { rates.notes = sorNotes.value; updateRates(); });

  // the totals of one schedule
  function scheduleRows(c){
    const rows = [['Measured works', c.works]];
    c.percents.forEach(p => rows.push([p.d + ' (' + qtyText(p.percent) + '%)', p.amount]));
    rows.push([(c.schedule.name || 'Schedule') + ' total (ex GST)', c.exGst, 'strong']);
    return rows;
  }

  // the variation's totals, across every schedule
  function grandRows(g){
    return [
      ['Total (ex GST)', g.exGst, 'strong'],
      ['GST (' + qtyText(num(book.gstPercent)) + '%)', g.gst],
      ['Total (inc GST)', g.incGst, 'grand']
    ];
  }

  const sumRowsHtml = rows => rows.map(r =>
    '<div class="sor-sum-row ' + (r[2] || '') + '"><span>' + escapeHtml(r[0]) + '</span><span>' + money(r[1]) + '</span></div>').join('');

  // the numbers only -- the inputs are left alone so the caret stays put
  function updateRates(){
    const g = computeRates();
    const c = g.list[book.active];
    sorSections.querySelectorAll('[data-key]').forEach(cell => {
      const e = rates.measured[cell.getAttribute('data-key')];
      const amount = e ? diffOf(e) * num(e.r) : 0;
      cell.textContent = amount ? money(amount) : '—';
      cell.classList.toggle('neg', amount < 0);
    });
    sorSections.querySelectorAll('[data-pct]').forEach(cell => {
      const p = rates.percents[cell.getAttribute('data-pct')];
      cell.textContent = p ? money(c.works * num(p.percent) / 100) : '—';
    });
    sorSections.querySelectorAll('[data-sec]').forEach(cell => {
      const title = cell.getAttribute('data-sec');
      const sec = c.sections.find(s => s.title === title);
      const prelims = c.percents.filter(p => p.section === title).reduce((n, p) => n + p.amount, 0);
      cell.textContent = sec ? money(sec.total) : prelims ? money(prelims) : '';
    });
    sorExtras.querySelectorAll('[data-extra]').forEach(cell => {
      const e = rates.extras.find(x => x.id === cell.getAttribute('data-extra'));
      const amount = e ? diffOf(e) * num(e.r) : 0;
      cell.textContent = amount ? money(amount) : '—';
      cell.classList.toggle('neg', amount < 0);
    });
    sorTabs.querySelectorAll('.sor-tab-total').forEach((cell, i) => {
      cell.textContent = g.list[i] && g.list[i].exGst ? money(g.list[i].exGst) : '—';
    });
    let html = sumRowsHtml(scheduleRows(c));
    if(g.list.length > 1){
      html += '<div class="sor-sum-sep">All ' + g.list.length + ' schedules</div>';
    }
    sorSummary.innerHTML = html + sumRowsHtml(grandRows(g));
    renderRatesPreview(g);
    render();   // the cover sheet carries the value
  }

  /* ---- a schedule per day sheet ---------------------------------------------
     On a day sheet variation, every day sheet on the cover sheet gets a
     schedule of its own, named after it, made when this step opens. A
     schedule whose day sheet has gone is removed if nothing is on it, and
     kept (and still named) if something is. A new schedule opens on the
     labour rates, where the hours go. */
  const emptySchedule = sch => !Object.keys(sch.measured).length && !Object.keys(sch.percents).length &&
    !sch.extras.some(e => e.d.trim()) && !(sch.notes || '').trim();

  function daySheetSchedules(){
    if(!document.body.classList.contains('vt-daysheet')) return;
    const sheets = collectDaySheets().filter(d => d.number);
    if(!sheets.length) return;
    const nameFor = d => 'Day sheet ' + d.number + (d.date ? ' · ' + dsDateText(d.date) : '');
    let made = 0;
    const kept = [];
    sheets.forEach(d => {
      const key = refKey(d.number);
      let sch = book.schedules.find(x => x.daySheet === key);
      if(!sch){ sch = newSchedule(nameFor(d)); sch.daySheet = key; made++; }
      else if(/^Day sheet /.test(sch.name)) sch.name = nameFor(d);   // the date may have been added since
      if(kept.indexOf(sch) === -1) kept.push(sch);
    });
    // the rest: schedules not for a day sheet, and those whose day sheet has
    // gone but have something on them; an empty one of either is dropped
    book.schedules.forEach(sch => {
      if(kept.indexOf(sch) !== -1) return;
      if(!emptySchedule(sch)) kept.push(sch);
    });
    book.schedules = kept;
    book.active = Math.min(book.active, kept.length - 1);
    rates = book.schedules[book.active];
    if(made){
      // open on the labour rates: day sheets are hours per person
      const labour = SOR.sections.find(isLabour);
      if(labour){
        if(servicesFor !== SOR){ servicesFor = SOR; fillServices(); }
        sorSearch.value = '';
        sorOnly.checked = false;
        sorService.value = labour.title;
      }
    }
  }

  function renderRates(){
    renderSource();
    sorGst.value = book.gstPercent;
    sorNotes.value = rates.notes || '';
    renderTabs();
    buildRatesEditor();
    buildExtras();
    updateRates();
  }

  /* ---- what prints ----------------------------------------------------------- */

  // The comment column only prints on a schedule where something was said.
  function rateHead(withComment){
    return '<thead><tr><th>Description</th>' + (withComment ? '<th>Comment</th>' : '') +
      '<th class="n">Add</th><th class="n">Ded</th><th class="n">Diff</th>' +
      '<th>Unit</th><th class="n">Rate</th><th class="n">Total</th></tr></thead>';
  }
  const hasComments = c => c.sections.some(s => s.lines.some(l => l.c));

  // One table per section, built as real nodes so the PDF can flow its rows.
  function rateTables(c){
    const withComment = hasComments(c);
    return c.sections.map(s => {
      const rows = s.lines.map(l => {
        const tr = el('tr');
        tr.innerHTML =
          '<td>' + escapeHtml(l.d) + '</td>' +
          (withComment ? '<td class="sor-cmt">' + escapeHtml(l.c) + '</td>' : '') +
          '<td class="n">' + (l.add ? qtyText(l.add) : '') + '</td>' +
          '<td class="n">' + (l.ded ? '-' + qtyText(l.ded) : '') + '</td>' +
          '<td class="n">' + qtyText(l.diff) + '</td>' +
          '<td>' + escapeHtml(l.u || '') + '</td>' +
          '<td class="n">' + money(l.r) + '</td>' +
          '<td class="n">' + money(l.amount) + '</td>';
        return tr;
      });
      const tot = el('tr', 'sor-total-row');
      tot.innerHTML = '<td colspan="' + (withComment ? 7 : 6) + '">' + escapeHtml(s.title) + ' total</td><td class="n">' + money(s.total) + '</td>';
      rows.push(tot);
      return { title: s.title, rows: rows, head: rateHead(withComment), cls: withComment ? ' with-cmt' : '' };
    });
  }

  function totalsTable(rows){
    const t = el('table', 'sor-totals');
    t.innerHTML = rows.map(r =>
      '<tr class="' + (r[2] || '') + '"><td>' + escapeHtml(r[0]) + '</td><td class="n">' + money(r[1]) + '</td></tr>').join('');
    return t;
  }

  // with one schedule its own totals run straight on into GST; with several,
  // each shows its subtotal and GST comes once, on the summary
  function scheduleTotalsNode(c, g){
    return totalsTable(g.list.length > 1 ? scheduleRows(c) : scheduleRows(c).concat(grandRows(g)));
  }

  function summaryNodes(g){
    const t = el('table', 'dwg-preview-table sor-table sor-summary-table');
    t.innerHTML = '<thead><tr><th>Schedule</th><th class="n">Total (ex GST)</th></tr></thead><tbody>' +
      g.list.filter(priced).map(c => '<tr><td>' + escapeHtml(c.schedule.name || 'Untitled') + '</td><td class="n">' + money(c.exGst) + '</td></tr>').join('') +
      '</tbody>';
    return [t, totalsTable(grandRows(g))];
  }

  // the schedule's own note, then whatever was typed for this schedule (its
  // exclusions and qualifications are chosen in stage 2 with the others)
  function notesNodes(c){
    const out = [];
    const pre = (SOR.preamble || []).join(' ');
    if(pre){ const p = el('p', 'sor-notes'); p.textContent = pre; out.push(p); }
    const text = (c.schedule.notes || '').trim();
    if(text){ const p = el('p', 'sor-notes'); p.textContent = text; out.push(p); }
    return out;
  }

  const scheduleTitle = (c, g) => (SOR.title || 'Schedule of Rates') +
    (g.list.length > 1 || (c.schedule.name && c.schedule.name !== 'Schedule 1') ? ' — ' + (c.schedule.name || 'Untitled') : '');

  function renderRatesPreview(g){
    const c = g.list[book.active];
    const nodes = [sectionTitle(scheduleTitle(c, g))];
    const tables = rateTables(c);
    tables.forEach(t => {
      const panel = el('div', 'dwg-panel');
      panel.appendChild(el('p', 'dwg-panel-title', escapeHtml(t.title)));
      const table = el('table', 'dwg-preview-table sor-table' + t.cls, t.head);
      const body = el('tbody');
      t.rows.forEach(r => body.appendChild(r));
      table.appendChild(body);
      panel.appendChild(table);
      nodes.push(panel);
    });
    if(!tables.length){
      nodes.push(el('p', 'scope-empty', 'Nothing measured on this schedule yet — enter an Add or Ded quantity against a line and it appears here.'));
    } else {
      nodes.push(scheduleTotalsNode(c, g));
      notesNodes(c).forEach(n => nodes.push(n));
    }
    if(g.list.length > 1 && hasPricing(g)){
      nodes.push(el('p', 'dwg-panel-title scope-pdf-head', 'Summary of schedules'));
      summaryNodes(g).forEach(n => nodes.push(n));
    }
    fillSheet(document.getElementById('rates-sheet'), nodes);
  }

  // the PDF: a summary first when there is more than one, then each schedule
  function appendRatesToPdf(builder){
    const g = computeRates();
    if(!hasPricing(g)) return;
    const priced_ = g.list.filter(priced);
    if(g.list.length > 1){
      builder.startSection();
      builder.place(sectionTitle((SOR.title || 'Schedule of Rates') + ' — Summary'));
      summaryNodes(g).forEach(n => builder.place(n));
    }
    priced_.forEach(c => {
      builder.startSection();
      builder.place(sectionTitle(scheduleTitle(c, g)));
      rateTables(c).forEach(t => placeTable(builder, t.title, t.head, t.rows, 'dwg-preview-table sor-table' + t.cls));
      builder.place(scheduleTotalsNode(c, g));
      notesNodes(c).forEach(n => builder.place(n));
    });
  }

  /* ---- saving with the variation ------------------------------------------- */

  function collectRates(){
    return {
      version: 2,
      gstPercent: book.gstPercent,
      source: savedSource(),
      schedules: book.schedules.map(sch => ({
        name: sch.name,
        measured: Object.keys(sch.measured).map(k => sch.measured[k]),
        percents: Object.keys(sch.percents).map(k => sch.percents[k]),
        pct: Object.assign({}, sch.pct),
        extras: sch.extras.map(e => ({ d: e.d, c: e.c, u: e.u, r: e.r, add: e.add, ded: e.ded })),
        notes: sch.notes,
        daySheet: sch.daySheet || ''
      }))
    };
  }

  function loadSchedule(saved, fallbackName){
    const sch = newSchedule(saved.name || fallbackName);
    (saved.measured || []).forEach(e => {
      // saved before rates could be adjusted: what was charged was the contract rate
      const m = Object.assign({}, e);
      if(m.r0 === undefined) m.r0 = m.r;
      if(m.c === undefined) m.c = '';
      if(m.of){
        // a repeated line: under its own key, repeating the line it was taken from
        m.of = keyOf(e.section, e.d);
        if(!m.n) m.n = Date.now() * 100 + (copySeq++ % 100);
        sch.measured[copyKey(m.of, m.n)] = m;
      } else sch.measured[keyOf(e.section, e.d)] = m;
    });
    (saved.percents || []).forEach(p => {
      const kept = Object.assign({}, p);
      // saved before there was a Prelims section: the same allowance, now
      // listed there and without its "(5%)", is the one that was applied
      const prelim = findPrelim(p.d);
      if(prelim && p.section !== 'Prelims'){ kept.section = 'Prelims'; kept.d = prelim.d; }
      sch.percents[keyOf(kept.section, kept.d)] = kept;
    });
    Object.assign(sch.pct, saved.pct || {});
    sch.extras = (saved.extras || []).map(e => Object.assign({ id: newId() }, e, { c: e.c || '' }));
    sch.notes = saved.notes || '';
    sch.daySheet = saved.daySheet || '';
    return sch;
  }

  function findPrelim(desc){
    const bare = d => String(d || '').replace(/\s*\(\s*[\d.]+\s*%\s*\)\s*$/, '').trim().toLowerCase();
    const s = SOR.sections.find(x => x.title === 'Prelims');
    return s ? s.lines.find(l => bare(l.d) === bare(desc)) : null;
  }

  function applyRates(saved){
    book = defaultBook();
    if(saved && Array.isArray(saved.schedules) && saved.schedules.length){
      book.schedules = saved.schedules.map((s, i) => loadSchedule(s, 'Schedule ' + (i + 1)));
    } else if(saved && Array.isArray(saved.measured)){
      // one schedule, as saved before there could be several
      book.schedules = [loadSchedule(saved, 'Schedule 1')];
    }
    if(saved && saved.gstPercent !== undefined) book.gstPercent = saved.gstPercent;
    rates = book.schedules[0];
    restoreSource(saved && saved.source);
  }

  /* ---- where the rates come from ---------------------------------------------
     The master schedule, unless the project has agreed rates of its own:
     named in the register's RatesFile column and fetched by the Get agreed
     rates flow, or a workbook dropped onto this stage by hand.

     Rates are copied onto a line when it is measured, so changing the
     schedule never silently reprices a variation. Choosing other rates here
     -- the button, a dropped file, back to the master -- reprices the lines
     still on their schedule rate, and leaves any typed-over rate alone. When
     rates arrive on their own (picking the project, reopening a variation),
     nothing is repriced; the banner says how many lines differ and offers to.
  ------------------------------------------------------------------------- */

  let source = { kind: 'pending' };     // 'pending' | 'master' | 'agreed' | 'upload'
  let uploaded = null;                   // the parsed workbook, for an upload
  const agreedCache = {};                // project id -> { agreed, meta }
  let loading = null;

  const fileNameOf = path => String(path || '').split(/[\\/]/).pop() || String(path || '');

  function useSchedule(agreed, meta, opts){
    if(agreed){
      const o = AgreedRates.overlay(MASTER_SOR, agreed);
      SOR = o.schedule;
      source = Object.assign({}, meta, { report: o.report });
    } else {
      SOR = MASTER_SOR;
      source = Object.assign({ kind: 'master' }, meta || {});
    }
    const repriced = opts && opts.reprice ? reprice() : 0;
    if(repriced) source.repriced = repriced;
    if(stage === 'rates') renderRates();
    render();   // the cover sheet carries the value
  }

  // measured lines still on their schedule rate, at a different rate from
  // the schedule now in use
  function stale(){
    let n = 0;
    book.schedules.forEach(sch => Object.keys(sch.measured).forEach(k => {
      const e = sch.measured[k];
      const line = findLine(e.section, e.d);
      if(line && line.r !== undefined && num(e.r) === num(e.r0) && num(e.r0) !== num(line.r)) n++;
    }));
    return n;
  }

  function reprice(){
    let n = 0;
    book.schedules.forEach(sch => Object.keys(sch.measured).forEach(k => {
      const e = sch.measured[k];
      const line = findLine(e.section, e.d);
      if(!line || line.r === undefined) return;
      if(num(e.r) === num(e.r0)){ if(num(e.r) !== num(line.r)) n++; e.r = line.r; }
      e.r0 = line.r;   // a typed-over rate stays, now beside the right contract rate
    }));
    return n;
  }

  // Two kinds of address that look right in the register but can never be
  // fetched: a path SharePoint shortened for display, and a Share link
  function badRatesFile(file){
    const f = String(file || '').trim();
    if(/(^|\/)\s*(\.\.\.|…)\s*(\/|$)/.test(f)){
      return 'the RatesFile in the register is a shortened path, with "…" where folders were left out (' + f + '). ' +
        'Put the whole path in, or copy the file\'s full address from … → Details → Path in SharePoint';
    }
    if(/sharepoint\.com\/:[a-z]:\//i.test(f) || /[?&](e|share)=/i.test(f)){
      return 'the RatesFile in the register is a Share link (' + f + '), which does not say where the file is. ' +
        'Put in the file\'s full address from … → Details → Path in SharePoint, or its path in the site';
    }
    return '';
  }

  async function loadAgreed(reprice_){
    const p = selectedProject;
    if(!p || !p.ratesFile || !Flows.has('ratesUrl')) return;
    const key = String(p.id);
    source = { kind: 'pending', loadingFor: p.project || key };
    renderSource();
    try {
      const wrong = badRatesFile(p.ratesFile);
      if(wrong) throw new Error(wrong);
      const bytes = await Flows.getAgreedRates({
        action: 'rates', state: currentState ? currentState.code : '', projectId: key,
        ratesFile: p.ratesFile, folderPath: p.folderPath || '', siteUrl: p.siteUrl || ''
      });
      const agreed = AgreedRates.readWorkbook(bytes);
      const meta = { kind: 'agreed', projectId: key, project: p.project || '', name: p.ratesName || fileNameOf(p.ratesFile),
                     path: p.ratesFile, loadedAt: new Date().toISOString() };
      agreedCache[key] = { agreed: agreed, meta: meta };
      if(!selectedProject || String(selectedProject.id) !== key) return;   // moved on meanwhile
      uploaded = null;
      useSchedule(agreed, meta, { reprice: reprice_ });
    } catch(err){
      useSchedule(null, { error: 'The agreed rates for ' + (p.project || 'this project') + ' could not be loaded — ' +
        String(err.message || 'the flow failed').replace(/\.\s*$/, '') + '. The master rates are in use.' });
    }
  }

  // the schedule this variation should be on, fetched if need be
  function ensureRates(){
    if(loading) return loading;
    if(source.kind === 'upload' || (source.kind === 'master' && source.chosen)) return Promise.resolve();
    const p = selectedProject;
    const wanted = p && p.ratesFile && Flows.has('ratesUrl') ? String(p.id) : null;
    if(!wanted){
      if(source.kind !== 'master' || source.error) useSchedule(null, source.lost ? { lost: source.lost } : null);
      return Promise.resolve();
    }
    if(source.kind === 'agreed' && source.projectId === wanted) return Promise.resolve();
    if(agreedCache[wanted]){ useSchedule(agreedCache[wanted].agreed, agreedCache[wanted].meta); return Promise.resolve(); }
    loading = loadAgreed(false).finally(() => { loading = null; });
    return loading;
  }

  async function uploadSchedule(file){
    const status = document.getElementById('sor-source-status');
    try {
      const agreed = AgreedRates.readWorkbook(new Uint8Array(await file.arrayBuffer()));
      uploaded = agreed;
      useSchedule(agreed, { kind: 'upload', name: file.name, loadedAt: new Date().toISOString() }, { reprice: true });
    } catch(err){
      status.textContent = file.name + ' could not be used — ' + (err.message || 'it could not be read') + '.';
      status.className = 'status-line err';
    }
  }

  const sourceText = document.getElementById('sor-source-text');
  function renderSource(){
    const p = selectedProject;
    const when = iso => new Date(iso).toLocaleString('en-AU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    let html;
    if(source.loadingFor){
      html = 'Loading the agreed rates for <b>' + escapeHtml(source.loadingFor) + '</b>…';
    } else if(source.kind === 'agreed'){
      html = '<b>Agreed rates</b> for ' + escapeHtml(source.project || 'this project') + ' — <code>' + escapeHtml(source.name) +
        '</code>, loaded ' + escapeHtml(when(source.loadedAt));
    } else if(source.kind === 'upload'){
      html = '<b>Uploaded schedule</b> — <code>' + escapeHtml(source.name) + '</code>, ' + escapeHtml(when(source.loadedAt));
    } else {
      html = '<b>Master schedule of rates</b>' + (source.chosen ? ', chosen for this variation'
        : p && !p.ratesFile ? ' — this project has no agreed rates' + (Flows.inDb('ratesUrl') ? ' (add them in the project\'s setup)' : ' in the register') : '');
    }
    sourceText.innerHTML = html;
    const status = document.getElementById('sor-source-status');
    const lines = [];
    if(source.error) lines.push(['err', source.error]);
    if(source.report) lines.push(['', AgreedRates.describe(source.report)]);
    if(source.repriced) lines.push(['ok', source.repriced + ' measured line' + (source.repriced === 1 ? '' : 's') + ' repriced to these rates.']);
    if(source.lost) lines.push(['err', 'The schedule uploaded for this variation (' + source.lost + ') was too large to keep in the log; its measured lines keep their rates. Drop the file again to see the rest.']);
    status.innerHTML = lines.map(l => '<div class="' + (l[0] ? 'sor-' + l[0] : '') + '">' + escapeHtml(l[1]) + '</div>').join('');
    const n = source.kind === 'pending' ? 0 : stale();
    const repriceBtn = document.getElementById('sor-reprice');
    repriceBtn.hidden = !n;
    repriceBtn.textContent = 'Reprice ' + n + ' measured line' + (n === 1 ? '' : 's') + ' to these rates';
    document.getElementById('sor-load-agreed').hidden = !(p && p.ratesFile && Flows.has('ratesUrl'));
    document.getElementById('sor-use-master').hidden = source.kind === 'master' || source.kind === 'pending';
  }

  document.getElementById('sor-load-agreed').addEventListener('click', () => {
    if(selectedProject) delete agreedCache[String(selectedProject.id)];
    uploaded = null;
    loading = loadAgreed(true).finally(() => { loading = null; });
  });
  document.getElementById('sor-use-master').addEventListener('click', () => {
    uploaded = null;
    useSchedule(null, { chosen: true }, { reprice: true });
  });
  document.getElementById('sor-reprice').addEventListener('click', () => {
    source.repriced = reprice();
    renderRates();
    render();
  });
  const uploadInput = document.getElementById('sor-upload');
  uploadInput.addEventListener('change', () => { if(uploadInput.files[0]) uploadSchedule(uploadInput.files[0]); uploadInput.value = ''; });
  const ratesSide = VIEWS.rates.querySelector('.form-side');
  ratesSide.addEventListener('dragover', e => {
    if(e.dataTransfer && [...e.dataTransfer.items].some(i => i.kind === 'file')){ e.preventDefault(); ratesSide.classList.add('sor-drop'); }
  });
  ratesSide.addEventListener('dragleave', e => { if(e.target === ratesSide) ratesSide.classList.remove('sor-drop'); });
  ratesSide.addEventListener('drop', e => {
    ratesSide.classList.remove('sor-drop');
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if(!f) return;
    e.preventDefault();
    if(!/\.(xlsx|xlsm|xls|csv)$/i.test(f.name)){
      const status = document.getElementById('sor-source-status');
      status.textContent = f.name + ' is not a spreadsheet — drop the Excel schedule of rates.';
      status.className = 'status-line err';
      return;
    }
    uploadSchedule(f);
  });

  // What the variation remembers of its rates. An upload's rates are kept
  // with it when they fit comfortably in the log's Payload column; the
  // variation file always keeps them (uploadedRates below).
  function savedSource(){
    // not settled yet (the stage has not been opened since): what it was
    if(source.kind === 'pending') return Object.assign({}, source.was || { kind: 'master' });
    const out = {};
    ['kind', 'name', 'path', 'loadedAt', 'projectId', 'project', 'chosen'].forEach(k => { if(source[k] !== undefined) out[k] = source[k]; });
    if(source.kind === 'upload' && uploaded){
      const text = JSON.stringify(uploaded);
      if(text.length < 20000) out.uploaded = uploaded; else out.uploadedTooBig = true;
    }
    return out;
  }

  function restoreSource(saved){
    uploaded = null;
    SOR = MASTER_SOR;
    source = { kind: 'pending' };
    if(!saved) return;
    source.was = Object.assign({}, saved);
    delete source.was.uploaded;
    if(saved.kind === 'upload' && saved.uploaded){
      uploaded = saved.uploaded;
      const o = AgreedRates.overlay(MASTER_SOR, uploaded);
      SOR = o.schedule;
      source = Object.assign({}, saved, { report: o.report });
      delete source.uploaded;
    } else if(saved.kind === 'upload'){
      source = { kind: 'pending', lost: saved.name || 'a spreadsheet', was: source.was };
    } else if(saved.kind === 'master' && saved.chosen){
      source = { kind: 'master', chosen: true };
    }
    // agreed rates are fetched again from the project when they are needed
  }

  function uploadedRates(){ return source.kind === 'upload' ? uploaded : null; }
  function applyUploadedRates(agreed, meta){
    if(!agreed) return;
    uploaded = agreed;
    useSchedule(agreed, Object.assign({ kind: 'upload' }, meta || {}));
  }

  /* ========================================================================
     STAGE 4 · DOCUMENTATION
  ======================================================================== */

  const BUCKETS = [
    { key: 'approvals', letter: 'A', title: 'Approval & Correspondence' },
    { key: 'drawings', letter: 'B', title: 'Drawings & Markups' },
    { key: 'daysheets', letter: 'C', title: 'Day Sheets' }
  ];
  const docs = { drawings: [], daysheets: [], approvals: [] };

  /* ---- what the cover sheet lists, to be attached here ----------------------
     Every drawing and day sheet in the cover sheet's tables is asked for on
     this page. A file belongs to one through its `ref` ('dwg:H201',
     'ds:DS014'): the number, letters and digits only, so "H-201" in the table
     and "H201 rev C.pdf" on the disk are the same drawing. */
  const refKey = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  function listedDocs(){
    const out = [], seen = new Set();
    const add = it => { if(it.key && !seen.has(it.ref)){ seen.add(it.ref); out.push(it); } };
    collectDrawings().forEach(d => {
      const key = refKey(d.number) || refKey(d.name);
      add({ ref: 'dwg:' + key, key: refKey(d.number), bucket: 'drawings', kind: 'Drawing',
            number: d.number || d.name,
            label: [d.number, d.name].filter(Boolean).join(' — ') + (d.newRev ? ' (Rev ' + d.newRev + ')' : '') });
    });
    collectDaySheets().forEach(d => {
      const key = refKey(d.number) || refKey(d.description);
      add({ ref: 'ds:' + key, key: refKey(d.number), bucket: 'daysheets', kind: 'Day sheet',
            number: d.number || d.description,
            label: 'Day sheet ' + [d.number, d.description].filter(Boolean).join(' — ') });
    });
    return out;
  }

  const filesFor = item => BUCKETS.reduce((all, b) => all.concat(docs[b.key].filter(d => d.ref === item.ref)), []);

  // put a document where it belongs: under a listed drawing or day sheet, or
  // in a section on its own. Its title follows what it is attached to, until
  // someone types their own.
  function placeDoc(d, bucket, item){
    BUCKETS.forEach(b => { const i = docs[b.key].indexOf(d); if(i !== -1) docs[b.key].splice(i, 1); });
    d.ref = item ? item.ref : '';
    d.unsorted = false;
    if(item && (d.autoCaption || !d.caption || d.caption === baseName(d.name))){ d.caption = item.label; d.autoCaption = true; }
    else if(!item && d.autoCaption){ d.caption = baseName(d.name); d.autoCaption = false; }
    docs[item ? item.bucket : bucket].push(d);
  }

  // the listed drawing or day sheet whose number is in the file's name, the
  // longest number winning ("H-201A" over "H-201")
  function matchListed(d){
    const name = refKey(baseName(d.name));
    return listedDocs().filter(it => it.key.length >= 3 && name.indexOf(it.key) !== -1)
      .sort((a, b) => b.key.length - a.key.length)[0] || null;
  }

  // a day sheet checked and added on the cover sheet: its file goes under it here
  async function attachDaySheet(file, number){
    const key = refKey(number);
    const item = listedDocs().find(it => it.bucket === 'daysheets' && it.key === key) || null;
    await addFiles('daysheets', [file], item);
  }

  function confirmListedDocs(){
    const missing = listedDocs().filter(it => !filesFor(it).length);
    if(!missing.length) return true;
    return confirm(missing.length + ' listed on the cover sheet ' + (missing.length === 1 ? 'has' : 'have') +
      ' no file attached:\n\n' + missing.map(it => '  ' + it.kind + ' ' + it.number).join('\n') +
      '\n\nGo on to the review anyway?');
  }
  const docsStatus = document.getElementById('docs-status');

  function readAs(file, how){
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error || new Error('could not read the file'));
      if(how === 'buffer') r.readAsArrayBuffer(file);
      else if(how === 'url') r.readAsDataURL(file);
      else r.readAsText(file);
    });
  }

  const baseName = name => String(name || '').replace(/\.[^.]+$/, '');

  // bucket 'auto': matched to a listed drawing or day sheet by file name, or
  // left for someone to say what it is. `item`: attach to that listed one.
  async function addFiles(bucket, files, item){
    const problems = [];
    const added = [];
    for(const file of Array.prototype.slice.call(files)){
      const name = file.name || 'Pasted image.png';
      const lower = name.toLowerCase();
      try {
        if(file.type === 'application/pdf' || /\.pdf$/.test(lower)){
          const bytes = new Uint8Array(await readAs(file, 'buffer'));
          if(typeof PDFLib === 'undefined') throw new Error('the PDF library did not load');
          const pdf = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
          added.push({ id: newId(), kind: 'pdf', name: name, caption: baseName(name), bytes: bytes,
            pageCount: pdf.getPageCount(), thumb: await pdfThumb(bytes) });
        } else if(/^image\//.test(file.type) || /\.(png|jpe?g|gif|webp|bmp)$/.test(lower)){
          const url = await readAs(file, 'url');
          added.push({ id: newId(), kind: 'image', name: name, caption: baseName(name), dataUrl: await asPngOrJpeg(url) });
        } else if(/\.msg$/.test(lower)){
          problems.push(name + ' is an Outlook .msg, which a browser cannot open. In Outlook, use File › Save As › ' +
            '"Text Only" or print the email to PDF, and add that instead.');
        } else if(/\.eml$/.test(lower) || file.type === 'message/rfc822'){
          const email = parseEml(await readAs(file, 'text'));
          added.push({ id: newId(), kind: 'email', name: name, caption: email.subject || baseName(name), email: email });
        } else if(/\.txt$/.test(lower) || file.type === 'text/plain'){
          const text = await readAs(file, 'text');
          added.push({ id: newId(), kind: 'email', name: name, caption: baseName(name), email: { body: text } });
        } else {
          problems.push(name + ' is not a PDF, image or email, so it cannot be bound into the PDF.');
        }
      } catch(err){
        console.error(err);
        problems.push(name + ' could not be read' + (err && err.message ? ' — ' + err.message : '') + '.');
      }
    }
    let unsorted = 0;
    added.forEach(d => {
      if(item){ placeDoc(d, item.bucket, item); return; }
      if(bucket !== 'auto'){ placeDoc(d, bucket, null); return; }
      const hit = matchListed(d);
      if(hit){ placeDoc(d, hit.bucket, hit); return; }
      // an email is correspondence; anything else waits for someone to say
      placeDoc(d, d.kind === 'email' ? 'approvals' : 'drawings', null);
      if(d.kind !== 'email'){ d.unsorted = true; unsorted++; }
    });
    if(unsorted) problems.unshift(unsorted + ' file' + (unsorted === 1 ? '' : 's') +
      ' could not be matched to a drawing or day sheet by name — choose what ' + (unsorted === 1 ? 'it belongs' : 'each belongs') + ' to below.');
    docsStatus.textContent = problems.join(' ');
    docsStatus.className = 'status-line' + (problems.length ? ' err' : '');
    renderDocs();
  }

  // html2canvas cannot draw every format a browser can show (webp, bmp), so
  // anything that is not already PNG or JPEG is redrawn on the way in. A photo
  // straight off a phone is 12 megapixels; a page shows it at a fraction of
  // that, so anything bigger than the page can use is scaled down here too --
  // which keeps the variation file a sensible size as well as the PDF.
  const MAX_IMAGE_EDGE = 2400;
  function asPngOrJpeg(url){
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth, h = img.naturalHeight;
        const fits = Math.max(w, h) <= MAX_IMAGE_EDGE;
        const jpeg = /^data:image\/jpe?g/i.test(url);
        if(fits && (jpeg || /^data:image\/png/i.test(url))){ resolve(url); return; }
        const k = fits ? 1 : MAX_IMAGE_EDGE / Math.max(w, h);
        const c = document.createElement('canvas');
        c.width = Math.round(w * k);
        c.height = Math.round(h * k);
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        if(jpeg){ ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
        ctx.drawImage(img, 0, 0, c.width, c.height);
        // photos stay photos; screenshots stay crisp
        resolve(jpeg ? c.toDataURL('image/jpeg', 0.85) : c.toDataURL('image/png'));
      };
      img.onerror = () => resolve(url);
      img.src = url;
    });
  }

  /* ---- reading a saved email (.eml) ------------------------------------ */

  function parseHeaders(text){
    const out = {};
    text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach(line => {
      const i = line.indexOf(':');
      if(i < 1) return;
      const key = line.slice(0, i).trim().toLowerCase();
      if(!(key in out)) out[key] = line.slice(i + 1).trim();
    });
    return out;
  }

  function decodeBytes(bytes, charset){
    try { return new TextDecoder(charset || 'utf-8').decode(bytes); }
    catch(e){ return new TextDecoder('utf-8').decode(bytes); }
  }

  function binaryToBytes(bin){
    const b = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i) & 0xff;
    return b;
  }

  function utf8Bytes(text){ return new TextEncoder().encode(text); }

  function decodeQP(text, charset){
    const soft = text.replace(/=\r?\n/g, '');
    const bytes = [];
    for(let i = 0; i < soft.length; i++){
      const ch = soft[i];
      if(ch === '=' && /^[0-9A-F]{2}$/i.test(soft.substr(i + 1, 2))){
        bytes.push(parseInt(soft.substr(i + 1, 2), 16));
        i += 2;
      } else {
        utf8Bytes(ch).forEach(b => bytes.push(b));
      }
    }
    return decodeBytes(new Uint8Array(bytes), charset);
  }

  // =?utf-8?B?...?= and =?utf-8?Q?...?= in subject and address lines
  function decodeWords(value){
    return String(value || '').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=\s*/gi, (all, charset, enc, data) => {
      try {
        if(enc.toUpperCase() === 'B') return decodeBytes(binaryToBytes(atob(data)), charset);
        return decodeQP(data.replace(/_/g, ' '), charset);
      } catch(e){ return all; }
    });
  }

  function htmlToText(html){
    const d = new DOMParser().parseFromString(html, 'text/html');
    d.querySelectorAll('style,script,head').forEach(n => n.remove());
    d.querySelectorAll('br').forEach(n => n.replaceWith('\n'));
    d.querySelectorAll('p,div,tr,li,h1,h2,h3,h4,blockquote').forEach(n => n.append('\n'));
    return (d.body ? d.body.textContent : '').replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function partText(headers, body, depth){
    const type = headers['content-type'] || 'text/plain';
    const boundary = /boundary="?([^";]+)"?/i.exec(type);
    if(/multipart\//i.test(type) && boundary && depth < 6){
      let html = null;
      const parts = body.split('--' + boundary[1]);
      for(let i = 1; i < parts.length; i++){
        let part = parts[i];
        if(part.indexOf('--') === 0) break;
        part = part.replace(/^\r?\n/, '');
        const cut = part.search(/\r?\n\r?\n/);
        if(cut === -1) continue;
        const found = partText(parseHeaders(part.slice(0, cut)), part.slice(cut).replace(/^\r?\n\r?\n/, ''), depth + 1);
        if(found && found.plain) return found;
        if(found && !html) html = found;
      }
      return html;
    }
    if(/attachment/i.test(headers['content-disposition'] || '')) return null;
    if(!/text\/(plain|html)/i.test(type)) return null;
    const charset = (/charset="?([^";]+)"?/i.exec(type) || [])[1];
    const enc = (headers['content-transfer-encoding'] || '').toLowerCase();
    let text = body;
    if(enc === 'base64') text = decodeBytes(binaryToBytes(atob(body.replace(/\s+/g, ''))), charset);
    else if(enc === 'quoted-printable') text = decodeQP(body, charset);
    return /text\/html/i.test(type) ? { plain: false, text: htmlToText(text) } : { plain: true, text: text.trim() };
  }

  function parseEml(raw){
    const cut = raw.search(/\r?\n\r?\n/);
    const headers = parseHeaders(cut === -1 ? raw : raw.slice(0, cut));
    let body = '';
    try {
      const found = partText(headers, cut === -1 ? '' : raw.slice(cut).replace(/^\r?\n\r?\n/, ''), 0);
      body = found ? found.text : '';
    } catch(e){ body = ''; }
    return {
      from: decodeWords(headers.from),
      to: decodeWords(headers.to),
      cc: decodeWords(headers.cc),
      date: headers.date || '',
      subject: decodeWords(headers.subject),
      body: body
    };
  }

  /* ---- the upload lists --------------------------------------------------- */

  // the documentation step's own zones (the project setup and import ones have handlers of their own)
  document.querySelectorAll('.drop-zone[data-bucket]').forEach(zone => {
    const bucket = zone.getAttribute('data-bucket');
    const input = zone.querySelector('input[type=file]');
    input.addEventListener('change', () => { addFiles(bucket, input.files); input.value = ''; });
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('over');
      if(e.dataTransfer && e.dataTransfer.files.length) addFiles(bucket, e.dataTransfer.files);
    });
  });

  // a screenshot pasted anywhere on this stage is approval evidence, nine
  // times out of ten -- that is what someone snips from an email or Teams
  document.addEventListener('paste', e => {
    if(stage !== 'docs' || !e.clipboardData) return;
    if(/^(INPUT|TEXTAREA)$/.test((e.target && e.target.tagName) || '')) return;
    const files = Array.prototype.slice.call(e.clipboardData.items || [])
      .filter(i => i.kind === 'file' && /^image\//.test(i.type)).map(i => i.getAsFile()).filter(Boolean);
    if(!files.length) return;
    e.preventDefault();
    const stamp = new Date().toLocaleString('en-AU');
    addFiles('approvals', files.map((f, i) => new File([f], 'Screenshot ' + stamp + (i ? ' (' + (i + 1) + ')' : '') + '.png', { type: f.type })));
  });

  function docKindLabel(d){
    if(d.kind === 'pdf') return 'PDF · ' + d.pageCount + (d.pageCount === 1 ? ' page' : ' pages');
    if(d.kind === 'image') return 'Image';
    return d.email && d.email.from ? 'Email' : 'Text';
  }

  function docThumb(d){
    const t = el('div', 'doc-thumb doc-thumb-' + d.kind);
    if(d.kind === 'image' || d.thumb){
      const img = el('img');
      img.src = d.kind === 'image' ? d.dataUrl : d.thumb;
      img.alt = '';
      t.appendChild(img);
    } else {
      t.textContent = d.kind === 'pdf' ? 'PDF' : '✉';
    }
    return t;
  }

  function renderDocList(bucket){
    const list = document.getElementById('doc-list-' + bucket);
    list.innerHTML = '';
    docs[bucket].forEach((d, i) => {
      const card = el('div', 'doc-card');
      card.dataset.i = i;
      // dragged by its picture or its edge; the title box and the list stay for typing and choosing
      card.addEventListener('mousedown', e => { card.draggable = !e.target.closest('input,select,button'); });
      const thumb = docThumb(d);
      thumb.title = 'Open to turn, reorder or take out pages';
      thumb.addEventListener('click', () => DocEditor.open(d));
      card.appendChild(thumb);
      const mid = el('div', 'doc-mid');
      const cap = el('input');
      cap.type = 'text';
      cap.value = d.caption;
      cap.placeholder = 'Title';
      cap.addEventListener('input', () => { d.caption = cap.value; renderDocsPreview(); });
      cap.addEventListener('input', () => { d.autoCaption = false; }, { once: true });
      mid.appendChild(cap);
      mid.appendChild(assignSelect(d, bucket));
      mid.appendChild(el('div', 'doc-meta')).textContent = docKindLabel(d) + ' · ' + d.name;
      card.appendChild(mid);
      const acts = el('div', 'doc-acts');
      const act = (label, title, fn, disabled) => {
        const b = el('button', 'row-btn', label);
        b.type = 'button';
        b.title = title;
        b.disabled = !!disabled;
        b.addEventListener('click', fn);
        acts.appendChild(b);
      };
      const move = by => {
        const arr = docs[bucket];
        arr.splice(i + by, 0, arr.splice(i, 1)[0]);
        renderDocs();
      };
      act('↑', 'Move up', () => move(-1), i === 0);
      act('↓', 'Move down', () => move(1), i === docs[bucket].length - 1);
      act('✎', 'Arrange: turn, reorder or take out pages', () => DocEditor.open(d));
      act('&times;', 'Remove', () => { docs[bucket].splice(i, 1); renderDocs(); });
      card.appendChild(acts);
      list.appendChild(card);
    });
  }

  // what a document belongs to: a listed drawing or day sheet, or a section
  function assignSelect(d, bucket){
    const sel = el('select', 'doc-assign' + (d.unsorted ? ' needs' : ''));
    const items = listedDocs();
    const opt = (parent, value, text) => { const o = el('option'); o.value = value; o.textContent = text; parent.appendChild(o); return o; };
    if(d.unsorted) opt(sel, '', 'Choose what this belongs to…');
    const group = (label, kind, bucketKey, other) => {
      const g = el('optgroup');
      g.label = label;
      items.filter(it => it.bucket === bucketKey).forEach(it => opt(g, 'ref:' + it.ref, it.kind + ' ' + it.label.replace(/^Day sheet /, '')));
      opt(g, 'bucket:' + bucketKey, other);
      sel.appendChild(g);
    };
    const g = el('optgroup');
    g.label = 'Approval & correspondence';
    opt(g, 'bucket:approvals', 'Approval or correspondence');
    sel.appendChild(g);
    group('Drawings & markups', 'Drawing', 'drawings', 'Another drawing or markup');
    group('Day sheets', 'Day sheet', 'daysheets', 'Another day sheet');
    const listedHere = d.ref && items.some(it => it.ref === d.ref);
    sel.value = d.unsorted ? '' : listedHere ? 'ref:' + d.ref : 'bucket:' + bucket;
    sel.title = 'What this file is';
    sel.addEventListener('change', () => {
      const v = sel.value;
      if(!v) return;
      if(v.indexOf('ref:') === 0) placeDoc(d, null, items.find(it => it.ref === v.slice(4)));
      else placeDoc(d, v.slice(7), null);
      renderDocs();
    });
    return sel;
  }

  // the cover sheet's drawings and day sheets, each with its file or a place to drop one
  function renderListed(){
    const items = listedDocs();
    const section = document.getElementById('docs-listed-section');
    const list = document.getElementById('docs-listed');
    section.hidden = !items.length;
    list.innerHTML = '';
    if(!items.length) return;
    let have = 0;
    items.forEach(it => {
      const files = filesFor(it);
      if(files.length) have++;
      const row = el('label', 'listed-row' + (files.length ? ' has' : ''));
      row.appendChild(el('span', 'listed-mark', files.length ? '✓' : ''));
      const mid = el('span', 'listed-mid');
      mid.appendChild(el('span', 'listed-kind')).textContent = it.kind;
      mid.appendChild(el('span', 'listed-label')).textContent = it.label.replace(/^Day sheet /, '');
      mid.appendChild(el('span', 'listed-files')).textContent = files.length
        ? files.map(f => f.name).join(', ') : 'No file yet — drop it here or browse';
      row.appendChild(mid);
      const input = el('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = 'application/pdf,image/*,.eml,.txt';
      input.addEventListener('change', () => { addFiles(it.bucket, input.files, it); input.value = ''; });
      row.appendChild(input);
      row.addEventListener('dragover', e => { e.preventDefault(); row.classList.add('over'); });
      row.addEventListener('dragleave', () => row.classList.remove('over'));
      row.addEventListener('drop', e => {
        e.preventDefault();
        row.classList.remove('over');
        if(e.dataTransfer && e.dataTransfer.files.length) addFiles(it.bucket, e.dataTransfer.files, it);
      });
      list.appendChild(row);
    });
    const sum = document.getElementById('docs-listed-sum');
    sum.textContent = have === items.length
      ? 'Every drawing and day sheet on the cover sheet has its file attached.'
      : have + ' of ' + items.length + ' listed on the cover sheet ' + (have === 1 ? 'has' : 'have') +
        ' a file attached. Drop each one on its line, or drop them all below and they are matched by number.';
    sum.className = 'docs-listed-sum' + (have === items.length ? ' ok' : ' warn');
  }

  function renderDocsPreview(){
    const pane = document.getElementById('docs-preview');
    pane.innerHTML = '';
    BUCKETS.forEach(b => {
      const sec = el('div', 'docs-section');
      sec.appendChild(el('p', 'dwg-panel-title', 'Attachment ' + b.letter + ' — ' + escapeHtml(b.title)));
      if(!docs[b.key].length){
        sec.appendChild(el('div', 'docs-empty', 'Nothing attached yet.'));
      } else {
        const grid = el('div', 'docs-grid');
        docs[b.key].forEach((d, i) => {
          const tile = el('div', 'docs-tile');
          if(d.kind === 'email'){
            const mail = el('div', 'docs-mail');
            const e = d.email || {};
            mail.innerHTML = (e.from ? '<div><b>From</b> ' + escapeHtml(e.from) + '</div>' : '') +
              (e.date ? '<div><b>Date</b> ' + escapeHtml(e.date) + '</div>' : '') +
              (e.subject ? '<div><b>Subject</b> ' + escapeHtml(e.subject) + '</div>' : '') +
              '<p>' + escapeHtml((e.body || '').slice(0, 400)) + '</p>';
            tile.appendChild(mail);
          } else {
            tile.appendChild(docThumb(d));
          }
          tile.firstChild.title = 'Open to arrange';
          tile.firstChild.addEventListener('click', () => DocEditor.open(d));
          tile.appendChild(el('div', 'docs-cap')).textContent = b.letter + (i + 1) + ' · ' + (d.caption || d.name);
          tile.appendChild(el('div', 'doc-meta')).textContent = docKindLabel(d);
          grid.appendChild(tile);
        });
        sec.appendChild(grid);
      }
      pane.appendChild(sec);
    });
  }

  function renderDocs(){
    renderListed();
    BUCKETS.forEach(b => renderDocList(b.key));
    renderDocsPreview();
  }

  // documents dragged into another order, or onto another section's list
  let dragDoc = null;
  BUCKETS.forEach(b => {
    const list = document.getElementById('doc-list-' + b.key);
    if(!list) return;
    list.addEventListener('dragstart', e => {
      const c = e.target.closest('.doc-card'); if(!c || e.target.closest('input,select')) return;
      dragDoc = { bucket: b.key, i: +c.dataset.i };
      c.classList.add('dragging');
      document.body.classList.add('doc-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'doc'); } catch(_){}
    });
    list.addEventListener('dragover', e => {
      if(!dragDoc) return;
      e.preventDefault();
      document.querySelectorAll('.doc-card.drop-before,.doc-list.drop-into').forEach(x => x.classList.remove('drop-before', 'drop-into'));
      const c = e.target.closest('.doc-card');
      if(c) c.classList.add('drop-before'); else list.classList.add('drop-into');
    });
    list.addEventListener('drop', e => {
      if(!dragDoc) return;
      e.preventDefault();
      const c = e.target.closest('.doc-card');
      let to = c ? +c.dataset.i : docs[b.key].length;
      const d = docs[dragDoc.bucket][dragDoc.i];
      if(dragDoc.bucket === b.key){
        docs[b.key].splice(dragDoc.i, 1);
        if(to > dragDoc.i) to--;
      } else {
        placeDoc(d, b.key, null);      // into this section, off any listed drawing or day sheet
        docs[b.key].pop();
      }
      docs[b.key].splice(to, 0, d);
      dragDoc = null;
      document.body.classList.remove('doc-dragging');
      renderDocs();
    });
  });
  document.addEventListener('dragend', () => {
    dragDoc = null;
    document.body.classList.remove('doc-dragging');
    document.querySelectorAll('.doc-card.dragging,.doc-card.drop-before,.doc-list.drop-into').forEach(x => x.classList.remove('dragging', 'drop-before', 'drop-into'));
  });

  /* ---- one document, opened to set how it shows ----------------------------
     Click a document (its picture, here or in the preview) to open it. A PDF
     shows every page: turn one or all, drag them into another order, take
     some out. An image turns. An email's subject and text can be tidied. Save
     rewrites the document itself, so the PDF and the variation file both get
     it as arranged; "Undo all changes" goes back to the file as it was added
     (while the variation is open). */
  const DocEditor = (function(){
    const modal = document.getElementById('de-modal');
    if(!modal) return { open: () => {} };
    const pagesEl = document.getElementById('de-pages');
    const caption = document.getElementById('de-caption');
    const tools = document.getElementById('de-tools');
    const emailBox = document.getElementById('de-email');
    const subject = document.getElementById('de-subject');
    const bodyText = document.getElementById('de-body');
    const status = document.getElementById('de-status');
    const say = (t, cls) => { status.textContent = t || ''; status.className = 'status-line' + (cls ? ' ' + cls : ''); };

    let doc = null;        // the document being arranged
    let src = null;        // the bytes or image its pages come from
    let pages = [];        // [{ from, rot, img, gone }]
    let token = 0;
    let dragFrom = -1;

    const rot = n => ((n % 360) + 360) % 360;

    async function pagePictures(bytes){
      const out = [];
      if(typeof pdfjsLib === 'undefined') return out;
      const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
      for(let i = 1; i <= pdf.numPages; i++){
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 220 / Math.max(page.getViewport({ scale: 1 }).width, page.getViewport({ scale: 1 }).height) });
        const c = el('canvas');
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        out.push(c.toDataURL('image/png'));
      }
      pdf.destroy();
      return out;
    }

    async function loadFrom(d, from){
      const mine = ++token;
      pages = [];
      if(d.kind === 'pdf'){
        src = from.bytes;
        pagesEl.innerHTML = '<div class="docs-empty">Reading the pages…</div>';
        let pics = [];
        try { pics = await pagePictures(src); } catch(e){ console.error(e); }
        if(mine !== token) return;
        const n = from.pageCount || pics.length;
        for(let i = 0; i < n; i++) pages.push({ from: i, rot: 0, img: pics[i] || '' });
      } else if(d.kind === 'image'){
        src = from.dataUrl;
        pages.push({ from: 0, rot: 0, img: src });
      }
      draw();
    }

    function draw(){
      pagesEl.innerHTML = '';
      const many = doc.kind === 'pdf';
      const kept = pages.filter(p => !p.gone).length;
      pages.forEach((p, i) => {
        const card = el('div', 'de-page' + (p.gone ? ' gone' : ''));
        card.draggable = many;
        card.dataset.i = i;
        const view = el('div', 'de-view');
        if(p.img){
          const img = el('img', p.rot % 180 ? 'side' : '');
          img.src = p.img; img.alt = '';
          img.style.transform = 'rotate(' + p.rot + 'deg)';
          view.appendChild(img);
        } else view.textContent = 'Page ' + (p.from + 1);
        card.appendChild(view);
        card.appendChild(el('div', 'de-num')).textContent = many
          ? (p.gone ? 'Taken out' : 'Page ' + (pages.slice(0, i + 1).filter(x => !x.gone).length)) + (p.from !== i ? ' · was ' + (p.from + 1) : '')
          : 'Image';
        const btns = el('div', 'de-btns');
        const b = (label, title, fn, off) => {
          const x = el('button', 'row-btn', label);
          x.type = 'button'; x.title = title; x.disabled = !!off;
          x.addEventListener('click', ev => { ev.stopPropagation(); fn(); draw(); });
          btns.appendChild(x);
        };
        b('⟲', 'Turn left', () => { p.rot = rot(p.rot - 90); });
        b('⟳', 'Turn right', () => { p.rot = rot(p.rot + 90); });
        if(many){
          b('◀', 'Move earlier', () => pages.splice(i - 1, 0, pages.splice(i, 1)[0]), i === 0);
          b('▶', 'Move later', () => pages.splice(i + 1, 0, pages.splice(i, 1)[0]), i === pages.length - 1);
          if(p.gone) b('↺', 'Put the page back', () => { p.gone = false; });
          else b('&times;', 'Take this page out', () => { p.gone = true; }, kept <= 1);
        }
        card.appendChild(btns);
        pagesEl.appendChild(card);
      });
    }

    // dragging pages into another order
    pagesEl.addEventListener('dragstart', e => {
      const c = e.target.closest('.de-page'); if(!c) return;
      dragFrom = +c.dataset.i; c.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'page'); } catch(_){}
    });
    pagesEl.addEventListener('dragover', e => {
      if(dragFrom < 0) return;
      e.preventDefault();
      pagesEl.querySelectorAll('.drop-before').forEach(x => x.classList.remove('drop-before'));
      const c = e.target.closest('.de-page'); if(c) c.classList.add('drop-before');
    });
    pagesEl.addEventListener('drop', e => {
      if(dragFrom < 0) return;
      e.preventDefault();
      const c = e.target.closest('.de-page');
      let to = c ? +c.dataset.i : pages.length;
      const moved = pages.splice(dragFrom, 1)[0];
      if(to > dragFrom) to--;
      pages.splice(to, 0, moved);
      dragFrom = -1;
      draw();
    });
    pagesEl.addEventListener('dragend', () => {
      dragFrom = -1;
      pagesEl.querySelectorAll('.dragging,.drop-before').forEach(x => x.classList.remove('dragging', 'drop-before'));
    });

    tools.addEventListener('click', e => {
      const all = e.target.closest('[data-all]');
      if(all){ pages.forEach(p => { p.rot = rot(p.rot + +all.dataset.all); }); draw(); }
    });
    document.getElementById('de-reverse').addEventListener('click', () => { pages.reverse(); draw(); });
    document.getElementById('de-reset').addEventListener('click', () => {
      if(!doc) return;
      const o = doc.original;
      if(doc.kind === 'email'){ const e = (o && o.email) || doc.email || {}; subject.value = e.subject || ''; bodyText.value = e.body || ''; }
      else loadFrom(doc, o || doc);
      say(o ? 'Back to the file as it was added — save to keep that.' : '');
    });

    function open(d){
      doc = d;
      say('');
      caption.value = d.caption || '';
      document.getElementById('de-kicker').textContent = docKindLabel(d) + ' · ' + d.name;
      const isMail = d.kind === 'email';
      emailBox.hidden = !isMail;
      pagesEl.hidden = isMail;
      tools.hidden = false;
      tools.querySelectorAll('[data-all],#de-reverse').forEach(x => { x.hidden = d.kind !== 'pdf'; });
      document.getElementById('de-reset').hidden = !d.original;
      document.getElementById('de-sub').textContent = d.kind === 'pdf'
        ? 'Turn, reorder or take out pages. Drag a page to move it. Nothing changes until you save.'
        : d.kind === 'image' ? 'Turn the image the right way up. Nothing changes until you save.'
        : 'Tidy the subject and text as they print. Nothing changes until you save.';
      if(isMail){ subject.value = (d.email || {}).subject || ''; bodyText.value = (d.email || {}).body || ''; }
      else loadFrom(d, d);
      modal.hidden = false;
      caption.focus();
    }

    function close(){ modal.hidden = true; token++; doc = null; pages = []; pagesEl.innerHTML = ''; }

    function turnImage(url, deg){
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const side = deg % 180 !== 0;
          const c = document.createElement('canvas');
          c.width = side ? img.naturalHeight : img.naturalWidth;
          c.height = side ? img.naturalWidth : img.naturalHeight;
          const ctx = c.getContext('2d');
          const jpeg = /^data:image\/jpe?g/i.test(url);
          if(jpeg){ ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
          ctx.translate(c.width / 2, c.height / 2);
          ctx.rotate(deg * Math.PI / 180);
          ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
          resolve(jpeg ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png'));
        };
        img.onerror = () => reject(new Error('the image could not be read'));
        img.src = url;
      });
    }

    async function save(){
      const d = doc;
      if(!d) return;
      const btn = document.getElementById('de-save');
      btn.disabled = true;
      say('Saving…');
      try {
        if(!d.original) d.original = d.kind === 'pdf' ? { bytes: d.bytes, pageCount: d.pageCount }
          : d.kind === 'image' ? { dataUrl: d.dataUrl } : { email: Object.assign({}, d.email) };
        if(d.kind === 'pdf'){
          const keep = pages.filter(p => !p.gone);
          const untouched = src === d.bytes && keep.length === d.pageCount && keep.every((p, i) => p.from === i && !p.rot);
          if(!untouched){
            const from = await PDFLib.PDFDocument.load(src, { ignoreEncryption: true });
            const out = await PDFLib.PDFDocument.create();
            const copied = await out.copyPages(from, keep.map(p => p.from));
            copied.forEach((pg, i) => {
              pg.setRotation(PDFLib.degrees(rot(pg.getRotation().angle + keep[i].rot)));
              out.addPage(pg);
            });
            d.bytes = await out.save();
            d.pageCount = keep.length;
            d.thumb = await pdfThumb(d.bytes);
          }
        } else if(d.kind === 'image'){
          if(src !== d.dataUrl || pages[0].rot) d.dataUrl = pages[0].rot ? await turnImage(src, pages[0].rot) : src;
        } else {
          d.email = Object.assign({}, d.email, { subject: subject.value, body: bodyText.value });
        }
        const cap = caption.value.trim();
        if(cap !== (d.caption || '')){ d.caption = cap; d.autoCaption = false; }
        close();
        renderDocs();
        if(typeof dropBuild === 'function') dropBuild();
      } catch(err){
        console.error(err);
        say('Could not save: ' + (err && err.message ? err.message : err), 'err');
      } finally { btn.disabled = false; }
    }

    document.getElementById('de-save').addEventListener('click', save);
    document.getElementById('de-cancel').addEventListener('click', close);
    document.getElementById('de-close').addEventListener('click', close);
    modal.addEventListener('click', e => { if(e.target === modal) close(); });
    document.addEventListener('keydown', e => { if(e.key === 'Escape' && !modal.hidden) close(); });

    return { open: open };
  })();

  /* ========================================================================
     THE PDF — the pages stages 2 to 4 add after the letter
  ======================================================================== */

  // a table whose rows flow over pages, its heading and column titles
  // repeated on each page it runs onto
  function placeTable(builder, title, theadHtml, rows, tableClass){
    let tbody = null;
    let panel = null;
    function fresh(continued){
      panel = el('div', 'dwg-panel');
      panel.appendChild(el('p', 'dwg-panel-title', escapeHtml(title + (continued ? ' (continued)' : ''))));
      const table = el('table', tableClass, theadHtml);
      tbody = el('tbody');
      table.appendChild(tbody);
      panel.appendChild(table);
      return panel;
    }
    builder.place(fresh(false));
    rows.forEach(tr => {
      tbody.appendChild(tr);
      if(!builder.overflows()) return;
      tbody.removeChild(tr);
      if(!tbody.children.length){
        // not even one row fits under the heading: take the heading over too
        panel.remove();
        builder.newPage();
        builder.place(fresh(false));
      } else {
        builder.newPage();
        builder.place(fresh(true));
      }
      tbody.appendChild(tr);
    });
  }

  // a long block of text split into page-sized paragraphs
  function placeText(builder, text, cls){
    const paras = String(text || '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    paras.forEach(p => {
      // a paragraph longer than a page would be clipped, so cut it by lines
      const lines = p.split('\n');
      let chunk = [];
      const flush = () => {
        if(!chunk.length) return;
        const node = el('p', cls);
        node.textContent = chunk.join('\n');
        builder.place(node);
        chunk = [];
      };
      lines.forEach(line => {
        chunk.push(line);
        if(chunk.join('\n').length > 1400) flush();
      });
      flush();
    });
  }

  function appendToPdf(builder){
    // ---- inclusions & exclusions
    const blocks = scopeBlocks();
    if(blocks.length){
      builder.startSection();
      builder.place(sectionTitle('Inclusions & Exclusions'));
      blocks.forEach(b => {
        // the heading travels with its first line, never alone at a page foot
        const lead = el('div');
        lead.appendChild(el('p', 'dwg-panel-title scope-pdf-head', escapeHtml(b.heading)));
        lead.appendChild(b.items[0]);
        builder.place(lead);
        b.items.slice(1).forEach(i => builder.place(i));
      });
    }

    // ---- schedule(s) of rates
    appendRatesToPdf(builder);

    // ---- attachments: an index page per bucket, then each document
    BUCKETS.forEach(b => {
      const list = docs[b.key];
      if(!list.length) return;
      builder.startSection();
      builder.place(sectionTitle('Attachment ' + b.letter + ' — ' + b.title));
      const rows = list.map((d, i) => {
        const tr = el('tr');
        tr.innerHTML = '<td class="rev">' + b.letter + (i + 1) + '</td><td>' + escapeHtml(d.caption || d.name) +
          '</td><td>' + escapeHtml(docKindLabel(d)) + '</td>';
        return tr;
      });
      placeTable(builder, 'Documents attached', '<thead><tr><th>No.</th><th>Title</th><th>Type</th></tr></thead>',
        rows, 'dwg-preview-table');

      list.forEach((d, i) => {
        const label = b.letter + (i + 1) + ' · ' + (d.caption || d.name);
        if(d.kind === 'pdf'){
          builder.external(d.pageCount, d.bytes);
          return;
        }
        builder.newPage();
        builder.place(el('p', 'attach-cap')).textContent = label;
        if(d.kind === 'image'){
          const wrap = builder.body().parentNode;
          // the page body less its top padding and the caption above
          const room = wrap.clientHeight - 26 - 40;
          const img = el('img', 'attach-img');
          img.src = d.dataUrl;
          img.style.maxHeight = room + 'px';
          const box = el('div', 'attach-img-box');
          box.appendChild(img);
          builder.place(box);
        } else {
          const e = d.email || {};
          const head = [['From', e.from], ['To', e.to], ['Cc', e.cc], ['Date', e.date], ['Subject', e.subject]].filter(r => r[1]);
          if(head.length){
            const t = el('table', 'ref-table email-head');
            t.innerHTML = head.map(r => '<tr><td class="k">' + r[0] + '</td><td class="v">' + escapeHtml(r[1]) + '</td></tr>').join('');
            builder.place(t);
          }
          placeText(builder, e.body || '', 'email-body');
        }
      });
    });
  }

  /* ========================================================================
     STAGE 5 · REVIEW
  ======================================================================== */

  const reviewPages = document.getElementById('review-pages');
  const pdfSizeLine = document.getElementById('pdf-size');
  const reviewBuilding = document.getElementById('review-building');
  const reviewList = document.getElementById('review-list');
  let built = null;      // { bytes, fileName } of what the preview shows
  let buildToken = 0;

  function dropBuild(){
    built = null;
    buildToken++;
    reviewPages.innerHTML = '';
  }

  // The finished file, drawn page by page with pdf.js. Not the browser's own
  // PDF viewer in a frame: that is switched off or blank in enough places
  // (Edge policies, phones, some sign-in setups) that the preview could not
  // be trusted to show anything.
  async function drawPdfPages(bytes, token){
    if(typeof pdfjsLib === 'undefined') throw new Error('the PDF viewer did not load');
    // pdf.js takes ownership of the buffer it is given, so hand it a copy
    const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const width = Math.max(320, Math.min(reviewPages.clientWidth - 4, 860));
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    for(let n = 1; n <= doc.numPages; n++){
      if(token !== buildToken) return;
      const page = await doc.getPage(n);
      const scale = width / page.getViewport({ scale: 1 }).width;
      const vp = page.getViewport({ scale: scale * ratio });
      const canvas = el('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = Math.floor(vp.width / ratio) + 'px';
      const wrap = el('div', 'review-page');
      wrap.appendChild(canvas);
      wrap.appendChild(el('div', 'review-page-num', 'Page ' + n + ' of ' + doc.numPages));
      reviewPages.appendChild(wrap);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }
    doc.destroy();
  }

  // the first sheet of an uploaded PDF, small, for the documentation stage
  async function pdfThumb(bytes){
    if(typeof pdfjsLib === 'undefined') return '';
    try {
      const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 320 / page.getViewport({ scale: 1 }).width });
      const canvas = el('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      doc.destroy();
      return canvas.toDataURL('image/png');
    } catch(e){ return ''; }
  }

  function missingCover(){
    return REQUIRED_FIELDS.filter(f => f.missing()).map(f => f.label);
  }

  function renderReviewList(){
    const p = scopePrinted();
    const c = computeRates();
    const drawings = docs.drawings, daysheets = docs.daysheets, approvals = docs.approvals;
    const listed = listedDocs(), unattached = listed.filter(it => !filesFor(it).length);
    const missing = missingCover();
    const ref = [effectiveRef(), els['variationdesc'].value.trim()].filter(Boolean).join(' — ');
    const items = [
      { stage: 'cover', title: 'Cover sheet', ok: !missing.length,
        text: missing.length ? 'Still needs: ' + missing.join(', ') : (ref || els['project'].value.trim() || 'Ready') },
      { stage: 'scope', title: 'Inclusions & exclusions', ok: true, warn: !(p.in.length + p.out.length),
        text: p.in.length + ' included · ' + p.out.length + ' excluded · ' + (p.gen.length + p.qual.length) + ' notes' },
      { stage: 'rates', title: 'Schedule of rates', ok: true, warn: !hasPricing(c),
        text: hasPricing(c) ? money(c.exGst) + ' ex GST · ' + money(c.incGst) + ' inc GST' +
          (c.list.length > 1 ? ' · ' + c.list.length + ' schedules' : '') : 'Nothing measured — no schedule page will print' },
      listed.length ? { stage: 'docs', title: 'Listed on the cover sheet', ok: true, warn: unattached.length > 0,
        text: unattached.length
          ? (listed.length - unattached.length) + ' of ' + listed.length + ' have a file — none for ' +
            unattached.map(it => it.number).join(', ')
          : 'Every drawing and day sheet has its file' } : null,
      { stage: 'docs', title: 'Approval & correspondence', ok: true, warn: !approvals.length,
        text: approvals.length ? approvals.length + ' attached' : 'None attached — consider adding the email or direction that approved it' },
      { stage: 'docs', title: 'Drawings & markups', ok: true, warn: !drawings.length,
        text: drawings.length ? drawings.length + ' attached' : 'None attached' },
      daysheets.length || collectDaySheets().length ? { stage: 'docs', title: 'Day sheets', ok: true, warn: !daysheets.length,
        text: daysheets.length ? daysheets.length + ' attached' : 'None attached' } : null
    ];
    reviewList.innerHTML = '';
    items.filter(Boolean).forEach(it => {
      const li = el('li', 'review-item ' + (!it.ok ? 'bad' : it.warn ? 'warn' : 'ok'));
      li.innerHTML = '<span class="ri-mark">' + (!it.ok ? '!' : it.warn ? '–' : '✓') + '</span>' +
        '<span class="ri-body"><span class="ri-title">' + escapeHtml(it.title) + '</span>' +
        '<span class="ri-text">' + escapeHtml(it.text) + '</span></span>';
      const edit = el('button', 'link-btn', 'Edit');
      edit.type = 'button';
      edit.addEventListener('click', () => go(it.stage));
      li.appendChild(edit);
      reviewList.appendChild(li);
    });
  }

  async function enterReview(){
    renderReviewList();
    render();
    dropBuild();
    const token = buildToken;
    reviewBuilding.hidden = false;
    pdfSizeLine.textContent = '';
    VIEWS.review.querySelector('.preview-side').scrollTop = 0;
    reviewBuilding.className = 'review-building';
    reviewBuilding.textContent = 'Building the preview…';
    printBtn.disabled = true;
    printStatus.textContent = '';
    fileState.textContent = '';
    try {
      await ensureRates();
      const result = await buildVariationPdf();
      if(token !== buildToken) return;   // left the stage while it was building
      built = result;
      const size = describePdfSize(result);
      pdfSizeLine.textContent = size.text;
      pdfSizeLine.className = 'status-line ' + size.cls;
      // the download is ready as soon as the file is; the pages draw after
      printBtn.disabled = false;
      reviewBuilding.textContent = 'Drawing the pages…';
      await drawPdfPages(result.bytes, token);
      if(token === buildToken) reviewBuilding.hidden = true;
    } catch(err){
      console.error(err);
      if(token !== buildToken) return;
      reviewBuilding.textContent = built
        ? 'The PDF is built and Download PDF works, but the pages could not be drawn here (' + (err.message || 'unknown error') + ').'
        : 'The preview could not be built (' + (err.message || 'unknown error') + '). Download PDF will fall back to the print dialog.';
      reviewBuilding.className = 'review-building err';
    } finally {
      if(token === buildToken) printBtn.disabled = false;
    }
  }

  document.getElementById('review-rebuild').addEventListener('click', enterReview);

  /* ========================================================================
     SAVING AND REOPENING (with the rest of the form, in the variation log)
  ======================================================================== */

  function collect(){
    return {
      scope: scopeItems.map(i => Object.assign({ text: i.text, group: i.group, state: i.state, custom: !!i.custom },
        i.values ? { values: Object.assign({}, i.values) } : {})),
      rates: collectRates(),
      valueExGst: Math.round(computeRates().exGst * 100) / 100
    };
  }

  // a variation saved before these stages existed comes back with the defaults
  function apply(saved){
    scopeItems = (saved && Array.isArray(saved.scope))
      ? saved.scope.map(i => {
          const item = { id: newId(), text: i.text, group: i.group,
            // a qualification "added" before they could be included or excluded
            // printed as an exclusion note, so that is what it becomes
            state: i.state === 'qual' ? 'out' : i.state, custom: !!i.custom };
          if(i.values) item.values = Object.assign({}, i.values);
          // saved before its line had a blank: the same line, with what it said
          if(!item.values && !item.custom){
            const now = defaultScope().find(d => d.group === item.group && d.values && matchBlanks(d.text, item.text));
            if(now){ item.values = matchBlanks(now.text, item.text); item.text = now.text; }
          }
          return item;
        })
      : defaultScope();
    // lines the library has gained since it was saved are offered, unselected
    defaultScope().forEach(d => {
      if(!scopeItems.some(i => i.group === d.group && i.text === d.text)){
        const last = scopeItems.map(i => i.group).lastIndexOf(d.group);
        scopeItems.splice(last === -1 ? scopeItems.length : last + 1, 0, d);
      }
    });
    applyRates(saved && saved.rates);
    docs.drawings = [];
    docs.daysheets = [];
    docs.approvals = [];
    if(stage === 'scope') renderScope();
    if(stage === 'rates') renderRates();
    if(stage === 'docs') renderDocs();
  }

  /* ---- attachments, for the variation file ---------------------------------
     The log cannot hold files, so they travel only in the variation file: a
     PDF as base64, an image as the data URL it already is, an email as text. */
  function collectDocs(){
    const out = [];
    BUCKETS.forEach(b => docs[b.key].forEach(d => {
      const item = { bucket: b.key, kind: d.kind, name: d.name, caption: d.caption, ref: d.ref || '', autoCaption: !!d.autoCaption };
      if(d.kind === 'pdf'){ item.pageCount = d.pageCount; item.base64 = bytesToBase64(d.bytes); }
      else if(d.kind === 'image'){ item.dataUrl = d.dataUrl; }
      else { item.email = d.email; }
      out.push(item);
    }));
    return out;
  }

  function applyDocs(list){
    docs.drawings = [];
    docs.daysheets = [];
    docs.approvals = [];
    (list || []).forEach(item => {
      const bucket = docs[item.bucket] ? item.bucket : 'drawings';
      const d = { id: newId(), kind: item.kind, name: item.name || 'Attachment', caption: item.caption || '',
                  ref: item.ref || '', autoCaption: !!item.autoCaption };
      if(item.kind === 'pdf'){
        const bin = atob(item.base64 || '');
        d.bytes = new Uint8Array(bin.length);
        for(let i = 0; i < bin.length; i++) d.bytes[i] = bin.charCodeAt(i);
        d.pageCount = item.pageCount || 1;
        d.thumb = '';
        // thumbnails are not saved; draw them again in the background
        pdfThumb(d.bytes).then(t => { d.thumb = t; if(stage === 'docs') renderDocs(); });
      } else if(item.kind === 'image'){
        d.dataUrl = item.dataUrl;
      } else {
        d.email = item.email || { body: '' };
      }
      docs[bucket].push(d);
    });
    if(stage === 'docs') renderDocs();
  }

  function valueLine(){
    const c = computeRates();
    if(!c.exGst) return '';
    return money(c.exGst) + ' ex GST (' + money(c.incGst) + ' inc GST)';
  }

  return {
    show: show,
    go: go,
    current: () => stage,
    currentBuild: () => built,
    collect: collect,
    apply: apply,
    collectDocs: collectDocs,
    attachDaySheet: attachDaySheet,
    uploadedRates: uploadedRates,
    applyUploadedRates: applyUploadedRates,
    ensureRates: ensureRates,
    applyDocs: applyDocs,
    appendToPdf: appendToPdf,
    valueLine: valueLine
  };
})();
