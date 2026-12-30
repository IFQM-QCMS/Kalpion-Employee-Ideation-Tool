/*
 * Rule-based idea scoring - free, instant, no outside service.
 *
 * What a good reviewer looks for, turned into checks:
 *   problem      (20)  is it specific - where, what, how often, what it costs, why it happens?
 *   solution     (20)  is there a concrete action and mechanism, does it answer THIS problem,
 *                      is there a plan? "hire more people" or "discuss it" is not a solution.
 *   feasibility  (15)  cost, effort and time - from the form's own answers when given.
 *   impact       (20)  backed by evidence: numbers, a real consequence (safety, scrap, delay),
 *                      how often it bites. A claimed "High" with nothing behind it counts little.
 *   measurability(10)  a baseline and a target someone could check afterwards.
 *   innovation   (15)  prevents the problem (mistake-proofing, interlocks, visual control) rather
 *                      than inspecting or adding people; clever low-cost reuse.
 *
 * Gates cap the total for text that is not a real idea at all: keyboard mash, the situation
 * pasted as the solution, pure buzzwords, or long text with nothing concrete in it.
 *
 * Length is never rewarded for its own sake - a clear two-line fix can score well, and a long
 * paragraph of generalities cannot.
 */

const STOP = new Set(('a an the and or but if then so of to in on at by for with from as is are was were be been '
  + 'being it its this that these those there here we our us i my me you your they them their he she his her '
  + 'will would can could should shall may might must do does did done have has had not no yes very also just '
  + 'all any some more most less such than too into out up down over under again once about after before '
  + 'when where which who whom what why how each every other own same only both few many much one two three '
  // Common Hinglish glue words, so mixed-language entries are judged on their content.
  + 'ke ka ki ko se mein me par pe hai hain tha thi the nahi nahin aur ya bhi koi kuch ek yeh ye woh wo jo '
  + 'karo kare karna lagao hota hoti hote liye wala wali').split(/\s+/));

const VAGUE = ['things', 'stuff', 'something', 'somehow', 'better', 'good', 'nice', 'improve', 'improved',
  'improvement', 'efficiency', 'efficient', 'productivity', 'performance', 'overall', 'general',
  'generally', 'various', 'etc', 'issue', 'issues', 'problem', 'problems', 'optimize', 'optimise',
  'enhance', 'process', 'system', 'everyone', 'everything', 'proper', 'properly', 'way'];

const GENERIC_PHRASES = ['improve the system', 'make it better', 'enhance efficiency', 'resolve the issue',
  'fix the problem', 'improve process', 'better performance', 'increase productivity',
  'needs improvement', 'should be improved', 'can be better', 'more efficient way', 'optimize the process',
  'optimise the process', 'improve overall', 'generally improve', 'in a good way', 'going forward',
  'take necessary action', 'necessary steps', 'look into it', 'best practices'];

const WEAK_SOLUTIONS = [/\b(hire|recruit|employ)\b.{0,25}\b(more|additional|extra)\b/, /\bmore (people|manpower|staff|workers|budget|money|funds)\b/,
  /\b(increase|give|provide|allocate)\b.{0,15}\b(budget|manpower|headcount)\b/, /\b(sit together|have a meeting|conduct a meeting|discuss (it|this|about)|think about)\b/,
  /\bmanagement should\b/, /\b(look into|take care of) (it|this|the matter)\b/, /\bbe more careful\b/, /\bcreate awareness\b/];

const ACTION_VERBS = ['fit', 'fitted', 'install', 'add', 'mount', 'attach', 'replace', 'relocate', 'move', 'shift',
  'label', 'tag', 'mark', 'colour', 'color', 'paint', 'standardise', 'standardize', 'schedule', 'check',
  'inspect', 'automate', 'digitise', 'digitize', 'scan', 'use', 'make', 'design', 'redesign', 'modify',
  'convert', 'introduce', 'provide', 'build', 'cover', 'seal', 'separate', 'segregate', 'clean', 'put',
  'place', 'keep', 'store', 'combine', 'remove', 'eliminate', 'reduce', 'switch', 'change', 'train',
  'track', 'record', 'display', 'post', 'paste', 'create', 'set', 'assign', 'rotate', 'lock', 'weld',
  'drill', 'cut', 'shorten', 'reroute', 'reuse', 'recycle', 'repair', 'adjust', 'calibrate', 'lagao',
  'karo', 'lagana', 'rakho', 'badlo', 'hatao'];

const MECHANISMS = ['guard', 'lid', 'cover', 'tray', 'bin', 'rack', 'shelf', 'jig', 'fixture', 'clamp',
  'bracket', 'shield', 'barrier', 'stopper', 'stand', 'holder', 'label', 'tag', 'board', 'shadow board',
  'marking', 'signage', 'sign', 'chart', 'layout', 'poka', 'mistake-proof', 'fail-safe', 'interlock',
  'sensor', 'switch', 'timer', 'alarm', 'alert', 'limit switch', 'pin', 'locating pin', 'stopper',
  'checklist', 'sop', 'template', 'form', 'register', 'spreadsheet', 'sheet', 'barcode', 'qr', 'rfid',
  'scanner', 'camera', 'app', 'software', 'dashboard', 'report', 'conveyor', 'chute', 'trolley', 'cart',
  'pallet', 'crate', 'kanban', 'hinge', 'valve', 'gauge', 'filter', 'drain', 'vent', 'pump', 'motor',
  'light', 'lamp', 'mirror', 'mat', 'handle', 'hook', 'magnet', 'spring', 'counter', 'meter', 'tool',
  'nozzle', 'pipe', 'hose', 'curtain', 'door', 'fan', 'cable', 'bolt', 'screw', 'plate'];

const PLACE_WORDS = ['line', 'machine', 'press', 'station', 'cell', 'bench', 'shop', 'floor', 'bay', 'store',
  'stores', 'warehouse', 'dock', 'canteen', 'office', 'section', 'department', 'plant', 'unit', 'booth',
  'furnace', 'oven', 'boiler', 'compressor', 'conveyor', 'tower', 'tank', 'panel', 'crane', 'forklift',
  'lathe', 'cnc', 'welding', 'paint', 'assembly', 'packing', 'dispatch', 'gate', 'yard', 'lab', 'toilet',
  'fixture', 'mould', 'mold', 'die', 'tool room', 'maintenance', 'quality', 'shift', 'changeover'];

const CONSEQUENCE = {
  safety: ['injury', 'injured', 'accident', 'near miss', 'near-miss', 'hurt', 'burn', 'cut his', 'cut her',
    'fall', 'slip', 'slippery', 'trip', 'fire', 'shock', 'unsafe', 'hazard', 'danger', 'pinch', 'crush'],
  quality: ['defect', 'reject', 'rejection', 'rework', 'scrap', 'wrong', 'mix-up', 'mixed', 'contaminat',
    'complaint', 'return', 'failure', 'leak', 'damage', 'dent', 'scratch', 'upside down', 'mismatch', 'audit'],
  cost: ['cost', 'waste', 'wasted', 'loss', 'lost', 'expensive', 'spend', 'bill', 'consumption', 'rs', 'rupees',
    '₹', 'lakh', 'crore', 'scrap'],
  time: ['delay', 'late', 'waiting', 'wait', 'downtime', 'idle', 'breakdown', 'stoppage', 'searching',
    'search', 'walk', 'walking', 'queue', 'behind schedule', 'minutes', 'hours', 'overtime'],
};

const PREVENTION = ['poka', 'mistake-proof', 'mistake proof', 'error-proof', 'fail-safe', 'interlock',
  'only fit', 'only fits', 'cannot', "can't", 'prevent', 'eliminat', 'root cause', 'at source', 'visual',
  'colour-cod', 'color-cod', 'colour cod', 'color cod', 'shadow board', 'kanban', 'standard work',
  'automatic', 'self-', 'no longer need', 'not needed', 'removes the need'];

const OVERREACH = ['completely eliminate', 'zero defect', 'fully automate everything', 'automate everything',
  'no human error', '100% accuracy', 'eliminate all errors', 'all errors', 'perfect system',
  'entire organisation', 'entire organization', 'company-wide overnight', 'overnight transformation',
  'solve all', 'all problems'];

const TECH_WORDS = ['ai', 'artificial intelligence', 'iot', 'machine learning', 'blockchain', 'cloud', 'real-time',
  'real time', 'big data', 'digital twin', 'industry 4.0', 'erp', 'dashboard', 'app', 'automation'];

const PLAN_WORDS = ['pilot', 'trial', 'test it', 'first', 'then', 'phase', 'week', 'weeks', 'month', 'shutdown',
  'sunday', 'in-house', 'in house', 'existing', 'spare', 'stock', 'maintenance team', 'electrical team',
  'vendor', 'supplier', 'during', 'by the', 'responsible', 'owner', 'handover', 'daily', 'start-up',
  'startup', 'each shift', 'every shift', 'step'];

const AREA_WEIGHT = {
  safety: 1.0, quality: 0.9, cost: 0.9, delivery: 0.8, productivity: 0.8, compliance: 0.8,
  environment: 0.8, energy: 0.8, customer: 0.8, morale: 0.5, 'employee engagement': 0.5, engagement: 0.5,
};

// ── text helpers ─────────────────────────────────────────────────────────────────────────────

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const lower = (s) => norm(s).toLowerCase();
export const wordsOf = (s) => lower(s).match(/[a-z\u0900-\u097f0-9₹%]+(?:[-'][a-z0-9]+)*/g) || [];
export const wordCount = (s) => wordsOf(s).length;
const content = (s) => wordsOf(s).filter((w) => !STOP.has(w) && w.length > 1);
const has = (text, list) => list.some((w) => (w.length <= 3 && /^[a-z]+$/.test(w)
  ? new RegExp(`\\b${w}\\b`).test(text) : text.includes(w)));
const count = (text, list) => list.filter((w) => (w.length <= 3 && /^[a-z]+$/.test(w)
  ? new RegExp(`\\b${w}\\b`).test(text) : text.includes(w))).length;
/** Diminishing returns: 0 -> 0, k -> ~63%, large -> 1. */
const sat = (x, k) => 1 - Math.exp(-Math.max(0, x) / k);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A word that does not look like a word: no vowel, a long consonant run, a key held down. */
function looksGibberish(w) {
  if (/^[0-9₹%]+$/.test(w) || /[\u0900-\u097f]/.test(w)) return false;
  if (w.length <= 2) return false;
  if (!/[aeiouy]/.test(w)) return true;
  if (/[^aeiouy\s]{5,}/.test(w)) return true;
  if (/(.)\1\1/.test(w)) return true;
  if (/^(asdf|qwer|zxcv|sdf|dfg|jkl|hjk|fgh)/.test(w)) return true;
  return false;
}
export function gibberishRatio(text) {
  const ws = wordsOf(text);
  if (!ws.length) return 1;
  const bad = ws.filter(looksGibberish).length;
  const repeats = ws.length - new Set(ws).size;
  return clamp((bad + Math.max(0, repeats - ws.length * 0.4)) / ws.length, 0, 1);
}

/** Numbers that measure something: 12 rejects, 3%, Rs 450, two hours, 2 near misses. */
const QTY_RE = /(?:₹|rs\.?|inr)\s*[\d,.]+|\b\d[\d,.]*\s*(?:%|percent|lakh|lac|crore|k\b|rs|rupees|hours?|hrs?|h\b|minutes?|mins?|seconds?|secs?|days?|weeks?|months?|years?|shifts?|times?|pcs|pieces?|units?|nos?\.?|kg|tons?|tonnes?|litres?|liters?|l\b|kwh|units|m\b|metres?|meters?|mm|cm|km|people|operators?|workers?|employees?|rejects?|defects?|near[- ]miss(?:es)?|complaints?|tools?|parts?|machines?|brackets?|orders?|batches?)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|fifty|hundred|dozen|half)\s+(?:hours?|minutes?|days?|weeks?|months?|shifts?|times?|people|operators?|rejects?|defects?|near[- ]miss(?:es)?|pieces?)/gi;
export function quantities(text) { return (String(text ?? '').match(QTY_RE) || []).length; }
export const isQuantified = (text) => quantities(text) > 0 || /\b\d{2,}\b/.test(String(text ?? ''));
const hasMoney = (t) => /(?:₹|rs\.?\s*\d|inr|rupees|lakh|lac\b|crore)/i.test(t);
const FREQ_RE = /\b(every|each|per|daily|weekly|monthly|a day|a week|a month|a shift|per shift|times|twice|thrice|always|often|frequently|repeatedly|regularly|whenever|overnight|every day|every time|last (week|month|year)|this (week|month|year)|roj|har)\b/i;

/** Money named in the investment answer, in rupees; null when none can be read. */
export function parseRupees(text) {
  const t = lower(text).replace(/,/g, '');
  if (!t) return null;
  if (/\b(nil|none|zero|no cost|free|nothing)\b/.test(t)) return 0;
  const m = t.match(/([\d.]+)\s*(crore|cr|lakh|lac|l\b|k\b|thousand)?/);
  if (!m) return null;
  let v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  const unit = m[2] || '';
  if (/crore|cr/.test(unit)) v *= 1e7; else if (/lakh|lac|^l$/.test(unit)) v *= 1e5;
  else if (/k|thousand/.test(unit)) v *= 1e3;
  return v;
}

function overlapRatio(a, b) {
  const A = new Set(content(a)); const B = new Set(content(b));
  if (!A.size || !B.size) return { jaccard: 0, shared: 0 };
  let shared = 0; for (const w of A) if (B.has(w)) shared++;
  return { jaccard: shared / (A.size + B.size - shared), shared, minSize: Math.min(A.size, B.size) };
}

// ── the scorer ───────────────────────────────────────────────────────────────────────────────

export function analyse(idea) {
  const title = norm(idea.title);
  const sit = norm(idea.present_situation);
  const sol = norm(idea.proposed_solution);
  const tangible = norm([idea.tangible_benefit, idea.benefits_expected].filter(Boolean).join('. '));
  const level = String(idea.impact_level ?? '').trim();
  const areas = String(idea.impact_areas ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const all = lower(`${title} ${sit} ${sol} ${tangible}`);
  const ls = lower(sit); const lo = lower(sol); const lt = lower(tangible);

  const f = {};
  f.sitWords = wordCount(sit); f.solWords = wordCount(sol);
  f.gibberish = gibberishRatio(`${sit} ${sol}`);
  const ov = overlapRatio(sit, sol);
  f.copy = ov.jaccard >= 0.75 && f.solWords >= 4;
  f.relevant = ov.shared >= 1;
  f.relevance = ov.minSize ? ov.shared / ov.minSize : 0;
  f.generic = count(all, GENERIC_PHRASES);
  const contentWords = content(`${sit} ${sol}`);
  f.vagueShare = contentWords.length ? contentWords.filter((w) => VAGUE.includes(w)).length / contentWords.length : 1;
  f.sitQty = quantities(sit); f.solQty = quantities(sol); f.benQty = quantities(tangible);
  f.money = hasMoney(`${sit} ${tangible} ${sol}`);
  f.freq = FREQ_RE.test(sit);
  f.places = count(ls, PLACE_WORDS) + (/\b(no\.?|number|#)\s*\d+|\b[a-z]{1,3}-?\d{1,4}\b|\bline \d|\bmachine \d|\bpress \d/i.test(sit) ? 1 : 0);
  f.cause = /\b(because|due to|since|as a result|caused by|leads? to|results? in|so that|which means|kyunki|isliye|wajah)\b/i.test(sit);
  f.cons = {};
  for (const [k, list] of Object.entries(CONSEQUENCE)) f.cons[k] = count(`${ls} ${lt}`, list);
  f.consTotal = Object.values(f.cons).reduce((a, b) => a + b, 0);
  const solWordsArr = wordsOf(sol);
  f.actions = ACTION_VERBS.filter((v) => solWordsArr.includes(v)).length;
  f.mechanisms = count(lo, MECHANISMS);
  f.solPlaces = count(lo, PLACE_WORDS);
  f.plan = count(lo, PLAN_WORDS);
  f.steps = /\b(first|then|next|finally|after that|step \d|\d\)|\d\.)\s/i.test(sol) || (sol.match(/[.;]\s+\S/g) || []).length >= 2;
  f.weak = WEAK_SOLUTIONS.some((re) => re.test(lo));
  f.overreach = count(all, OVERREACH);
  f.tech = count(lo, TECH_WORDS);
  f.prevention = count(lo, PREVENTION);
  f.reduceWords = /\b(reduc|cut|save|saving|from\s+\S+\s+to|by\s+\d+\s*%|lower|fewer|less|zero|eliminat|avoid|prevent)/i.test(`${lt} ${lo}`);
  f.target = /\bfrom\s+[\w₹.,]+\s+to\s+[\w₹.,]+|\bby\s+\d+\s*%|\bto (zero|under|below|less than)\b|\btarget\b/i.test(`${lt} ${lo}`);
  f.cost = idea.investment_required != null && String(idea.investment_required).trim() !== ''
    ? parseRupees(idea.investment_required) : (hasMoney(sol) ? parseRupees(sol.match(/(?:₹|rs\.?)\s*[\d,.]+\s*(?:lakh|crore|k)?/i)?.[0] || '') : null);
  f.feasField = String(idea.feasibility ?? '').trim();
  f.time = String(idea.time_required ?? '').trim();
  f.inHouse = /\b(in-house|in house|existing|spare|scrap material|our own|maintenance team|electrical team|ourselves|apne)\b/i.test(sol);
  f.areaScore = areas.map((a) => AREA_WEIGHT[a] ?? 0.6).sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
  f.level = level; f.areas = areas;
  return f;
}

export function scoreIdeaWithBreakdown(idea) {
  const f = analyse(idea);
  const real = f.solWords >= 3 && f.sitWords >= 3;

  // Problem clarity (20)
  let problem = 0;
  if (f.sitWords > 0) {
    problem = 3
      + 6 * sat(f.places + (f.sitQty > 0 ? 1 : 0), 1.5)          // where / what exactly
      + 4 * sat(f.consTotal, 1.2)                               // what it costs or risks
      + (f.sitQty > 0 ? 3 : 0)                                  // measured, not guessed
      + (f.freq ? 2 : 0) + (f.cause ? 2 : 0)
      - 8 * clamp(f.vagueShare - 0.12, 0, 0.5);
    if (f.sitWords < 6) problem = Math.min(problem, 5);
    else if (f.sitWords < 12) problem = Math.min(problem, 13);
  }

  // Solution quality (20)
  let solution = 0;
  if (f.solWords > 0) {
    solution = 2
      + 5 * sat(f.actions, 1)
      + 5 * sat(f.mechanisms, 1)
      + 2 * sat(f.solPlaces + f.solQty, 1)
      + 3 * sat(f.plan, 1.5)
      + (f.steps ? 1 : 0)
      + (f.relevant ? 2 * clamp(f.relevance * 3, 0, 1) : 0)
      - 3 * Math.min(2, f.generic);
    if (f.weak) solution = Math.min(solution, 6);
    if (f.copy) solution = Math.min(solution, 3);
    if (f.solWords < 4) solution = Math.min(solution, 4);
    else if (f.solWords < 8) solution = Math.min(solution, 14);
  }

  // Feasibility (15)
  let feasibility = 0;
  if (real) {
    feasibility = 6;
    if (f.cost !== null) feasibility += f.cost <= 10000 ? 4 : f.cost <= 100000 ? 2 : f.cost <= 500000 ? 0 : -2;
    else if (f.mechanisms > 0 && f.tech === 0) feasibility += 2; // a simple physical fix is cheap by nature
    if (f.inHouse) feasibility += 2;
    if (/\b(pilot|trial)\b/i.test(idea.proposed_solution || '')) feasibility += 2;
    if (f.time === 'lt_3m') feasibility += 1; else if (f.time === '6_12m') feasibility -= 1;
    if (f.feasField === 'High') feasibility += 2; else if (f.feasField === 'Low') feasibility -= 2;
    feasibility -= 4 * f.overreach;
    if (f.tech >= 3 && f.mechanisms < 2) feasibility -= 3; // a stack of buzzwords, no concrete thing
    if (f.weak) feasibility = Math.min(feasibility, 7);
  }

  // Business impact (20) - evidence first, the claim last.
  let impact = 0;
  if (real) {
    const evidence = (f.money ? 5 : 0) + 4 * sat(f.sitQty + f.benQty, 1)
      + 3 * sat(f.cons.safety, 0.8) + 3 * sat(f.cons.quality + f.cons.cost, 0.8) + 2 * sat(f.cons.time, 1)
      + (f.freq ? 2 : 0);
    const claimed = { High: 3, Medium: 2, Low: 1 }[f.level] ?? 2;
    const backed = evidence >= 5;
    impact = 2 + evidence + 2.5 * Math.min(2, f.areaScore) / 2 * 2 + (backed ? claimed : Math.min(claimed, 1));
  }

  // Measurability (10)
  let measurability = 0;
  if (real) {
    measurability = (f.sitQty > 0 ? 3 : 0) + (f.benQty > 0 ? 3 : f.solQty > 0 ? 1.5 : 0)
      + (f.target ? 2 : 0) + (f.reduceWords && (f.benQty > 0 || f.sitQty > 0) ? 1 : 0)
      + (f.money ? 1 : 0);
  }

  // Innovation (15)
  let innovation = 0;
  if (real) {
    innovation = 3
      + 5 * sat(f.prevention, 1)
      + (f.mechanisms > 0 ? 2 : 0)
      + (f.inHouse || (f.cost !== null && f.cost <= 10000) ? 2 : 0)
      + (f.tech > 0 && f.tech <= 2 && (f.mechanisms > 0 || f.solQty > 0) ? 2 : 0)
      + (f.steps ? 1 : 0);
    if (f.weak) innovation = Math.min(innovation, 3);
    if (f.tech >= 3 && f.mechanisms < 2) innovation = Math.min(innovation, 5);
  }

  const bd = {
    problem: Math.round(clamp(problem, 0, 20)),
    solution: Math.round(clamp(solution, 0, 20)),
    feasibility: Math.round(clamp(feasibility, 0, 15)),
    impact: Math.round(clamp(impact, 0, 20)),
    measurability: Math.round(clamp(measurability, 0, 10)),
    innovation: Math.round(clamp(innovation, 0, 15)),
  };
  let total = Object.values(bd).reduce((a, b) => a + b, 0);
  // The top of the scale is kept for the exceptional: past 80, each point counts half.
  if (total > 80) total = 80 + (total - 80) / 2;

  // Gates - not a real idea, whatever the parts add up to.
  const gates = [];
  if (f.gibberish >= 0.4) { total = Math.min(total, 8); gates.push('gibberish'); }
  if (f.copy) { total = Math.min(total, 30); gates.push('copy'); }
  if (f.generic >= 2 || (f.vagueShare >= 0.3 && f.places === 0 && f.mechanisms === 0)) {
    total = Math.min(total, 32); gates.push('generic');
  }
  const concrete = f.places + f.mechanisms + f.sitQty + f.solQty + f.consTotal;
  if (f.sitWords + f.solWords >= 60 && concrete <= 2) { total = Math.min(total, 40); gates.push('rambling'); }

  return { score: clamp(Math.round(total), 0, 100), breakdown: bd, features: f, gates };
}

/** Plain-language strengths and what would raise the score. */
export function buildReason(result) {
  const { breakdown: bd, features: f, gates } = result;
  if (gates.includes('gibberish')) return 'This does not read as a real idea yet. Describe the problem and your fix in plain words.';
  if (gates.includes('copy')) return 'The solution repeats the problem. Say what should change, and how.';
  const good = []; const tips = [];
  if (bd.problem >= 15) good.push('the problem is specific');
  else if (!f.sitQty) tips.push('say how often or how much (e.g. "12 rejects a shift", "20 minutes lost per changeover")');
  else if (!f.places) tips.push('say exactly where it happens (line, machine, station)');
  if (bd.solution >= 15) good.push('the fix is concrete');
  else if (f.weak) tips.push('suggest a change to the work itself rather than more people, budget or a meeting');
  else if (!f.mechanisms) tips.push('name the physical or practical change (a fixture, label, guard, checklist, sensor...)');
  if (bd.feasibility >= 11) good.push('it looks easy to carry out');
  else if (f.overreach) tips.push('keep the claim realistic - promise what one change can deliver');
  else if (f.cost === null && bd.feasibility < 9) tips.push('add a rough cost and who could do it');
  if (bd.impact >= 15) good.push('the benefit is backed by evidence');
  else if (f.level === 'High' && bd.impact < 12) tips.push('back the "High" impact with a number or a real consequence');
  if (bd.measurability >= 7) good.push('the result can be measured');
  else if (!f.benQty) tips.push('add the expected result as a number (from X to Y)');
  if (bd.innovation >= 10) good.push('it prevents the problem rather than checking for it');
  if (gates.includes('generic') && !tips.length) tips.push('replace general words like "improve efficiency" with what exactly will change');
  if (gates.includes('rambling')) tips.push('cut it down to the problem, the fix and the result');

  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const parts = [];
  if (good.length) parts.push(`${cap(good.join(', '))}.`);
  if (tips.length) parts.push(`To raise the score: ${tips.slice(0, 2).join('; ')}.`);
  return parts.join(' ') || 'A fair, workable idea. More detail on cost and results would strengthen it.';
}
