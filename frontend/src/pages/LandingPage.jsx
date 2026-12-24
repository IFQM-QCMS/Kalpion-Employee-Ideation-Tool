import { useEffect, useMemo, useRef, useState } from 'react';
import { KalpionMark } from '../components/Brand';
import { Link } from 'react-router-dom';

// Public marketing page - the first thing an unauthenticated visitor sees at "/".

// Icons (inline so the page ships no icon dependency)
const Ico = ({ d, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const IcoBulb   = () => <Ico d={<><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></>} />;
const IcoRoute  = () => <Ico d={<><circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M9 19h5a4 4 0 0 0 0-8H10a4 4 0 0 1 0-8h5"/></>} />;
const IcoTrophy = () => <Ico d={<><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></>} />;
const IcoChart  = () => <Ico d={<><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></>} />;
const IcoGlobe  = () => <Ico d={<><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z"/></>} />;
const IcoShield = () => <Ico d={<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></>} />;
const IcoSpark  = () => <Ico d={<><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/></>} />;
const IcoUsers  = () => <Ico d={<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></>} />;
const IcoClip   = () => <Ico d={<><path d="M15 2H9a1 1 0 0 0-1 1v2h8V3a1 1 0 0 0-1-1z"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2"/><path d="m9 14 2 2 4-4"/></>} />;
const IcoArrow  = () => <Ico d={<><path d="M5 12h14M13 6l6 6-6 6"/></>} size={18} />;
const IcoCheck  = ({ size = 15 }) => <Ico size={size} d={<path d="m5 12 5 5L20 7" />} />;


function Logo({ size = 34 }) {
  return (
    <span className="brand">
      <KalpionMark size={size} title="" />
      <span className="brand-word">kalpion</span>
    </span>
  );
}

// Fade sections in as they enter the viewport.
function useReveal(rootRef) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const nodes = root.querySelectorAll('.rv');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Hidden-until-revealed is applied here, not in the stylesheet, so a visitor whose JS
    // never runs still gets a fully visible page.
    root.classList.add('reveal-on');
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    nodes.forEach((n) => io.observe(n));
    return () => { io.disconnect(); root.classList.remove('reveal-on'); };
  }, [rootRef]);
}

const inr = (n) => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n));

// Savings estimator.
function Estimator() {
  const [staff, setStaff] = useState(60);
  const [part, setPart] = useState(40);      // % of staff who submit at least one idea a year
  const [value, setValue] = useState(15000); // ₹ saved by one implemented idea

  const IDEAS_PER_PARTICIPANT = 2;   // stated on screen, not hidden in the maths
  const IMPLEMENT_RATE = 0.25;

  const out = useMemo(() => {
    const contributors = staff * (part / 100);
    const ideas = contributors * IDEAS_PER_PARTICIPANT;
    const implemented = ideas * IMPLEMENT_RATE;
    return { ideas: Math.round(ideas), implemented: Math.round(implemented), saving: implemented * value };
  }, [staff, part, value]);

  const pct = (v, min, max) => ({ '--p': `${((v - min) / (max - min)) * 100}%` });

  return (
    <div className="calc">
      <div className="calc-in">
        <label>
          <span>People in your organisation<b>{staff}</b></span>
          <input type="range" min="10" max="500" step="5" value={staff} style={pct(staff, 10, 500)}
            onChange={(e) => setStaff(+e.target.value)} />
        </label>
        <label>
          <span>Share who contribute at least one idea a year<b>{part}%</b></span>
          <input type="range" min="5" max="100" step="5" value={part} style={pct(part, 5, 100)}
            onChange={(e) => setPart(+e.target.value)} />
        </label>
        <label>
          <span>Value of one implemented idea<b>{inr(value)}</b></span>
          <input type="range" min="2000" max="200000" step="1000" value={value} style={pct(value, 2000, 200000)}
            onChange={(e) => setValue(+e.target.value)} />
        </label>
        <p className="calc-note">
          Assumes {IDEAS_PER_PARTICIPANT} ideas per contributor a year, {Math.round(IMPLEMENT_RATE * 100)}%
          surviving review. Your inputs, not our claims.
        </p>
      </div>

      <div className="calc-out" aria-live="polite">
        <span className="co-k">Estimated annual value</span>
        <span className="co-big">{inr(out.saving)}</span>
        <div className="co-row">
          <div><b>{out.ideas}</b><span>ideas captured a year</span></div>
          <div><b>{out.implemented}</b><span>reach implementation</span></div>
        </div>
      </div>
    </div>
  );
}

// A number that counts up once when it scrolls into view (static under reduced motion).
function CountUp({ to, suffix = '', prefix = '' }) {
  const ref = useRef(null);
  const [n, setN] = useState(to);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    setN(0);
    let raf;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const tick = (t) => {
        const k = Math.min(1, (t - t0) / 1100);
        setN(Math.round(to * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to]);
  return <b ref={ref}>{prefix}{n}{suffix}</b>;
}

// The same idea, in each of the seven languages the product ships in.
const LANGS = [
  ['English', 'Idea'], ['हिन्दी', 'विचार'], ['मराठी', 'कल्पना'], ['ಕನ್ನಡ', 'ಆಲೋಚನೆ'],
  ['తెలుగు', 'ఆలోచన'], ['தமிழ்', 'யோசனை'], ['മലയാളം', 'ആശയം'],
];

const SCORE = [
  ['Problem', 18, 20], ['Solution', 17, 20], ['Feasibility', 13, 15],
  ['Impact', 16, 20], ['Measurability', 7, 10], ['Innovation', 11, 15],
];

// One loop, seen from three seats. Tabs follow the WAI-ARIA pattern (arrow keys move).
function Views() {
  const tabs = [
    { id: 'emp', label: 'Employee', sub: 'Submit in a minute' },
    { id: 'rev', label: 'Reviewer', sub: 'Decide with context' },
    { id: 'lead', label: 'Leadership', sub: 'See what it is worth' },
  ];
  const [cur, setCur] = useState('emp');
  const refs = useRef({});
  const onKey = (e, i) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = tabs[(i + d + tabs.length) % tabs.length].id;
    setCur(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="views">
      <div className="vtabs" role="tablist" aria-label="Kalpion for each role">
        {tabs.map((t, i) => (
          <button key={t.id} ref={(el) => { refs.current[t.id] = el; }} role="tab" id={`tab-${t.id}`}
            aria-selected={cur === t.id} aria-controls={`panel-${t.id}`} tabIndex={cur === t.id ? 0 : -1}
            className={cur === t.id ? 'on' : ''} onClick={() => setCur(t.id)} onKeyDown={(e) => onKey(e, i)}>
            <span>{t.label}</span><small>{t.sub}</small>
          </button>
        ))}
      </div>

      {cur === 'emp' && (
        <div className="vpanel" role="tabpanel" id="panel-emp" aria-labelledby="tab-emp">
          <div className="vcopy">
            <h3>A proposal, not a complaint - from the phone in their pocket</h3>
            <ul>
              <li><IcoCheck /> Four short steps: situation, solution, benefit, photos</li>
              <li><IcoCheck /> In their own language - all seven, switchable any time</li>
              <li><IcoCheck /> Save a draft on the line, finish it on the break</li>
              <li><IcoCheck /> They see who has it, and when it is due back</li>
            </ul>
            <div className="ptrack" aria-label="Points for one idea">
              <div><b>+10</b><span>Submitted</span></div>
              <div><b>+25</b><span>Approved</span></div>
              <div><b>+65</b><span>Implemented</span></div>
              <em>100 points for one idea that ships</em>
            </div>
          </div>
          <div className="vart" aria-hidden="true">
            <div className="phone">
              <div className="ph-notch" />
              <div className="ph-top"><KalpionMark size={18} title="" /><span>नया विचार</span><i>हिन्दी</i></div>
              <div className="ph-steps"><i className="d" /><i className="d" /><i className="a" /><i /></div>
              <div className="ph-k">चरण 3 / 4 · लाभ</div>
              <div className="ph-f"><label>शीर्षक</label><div>डाई बदलने से पहले ट्रॉली तैयार रखें</div></div>
              <div className="ph-f"><label>अनुमानित बचत</label><div>हर बदलाव पर 25 मिनट</div></div>
              <div className="ph-f"><label>प्रभाव</label>
                <div className="ph-chips"><span>कम</span><span className="on">मध्यम</span><span>उच्च</span></div></div>
              <div className="ph-photo"><span /><span /><em>+ फ़ोटो</em></div>
              <div className="ph-btns"><span>ड्राफ़्ट</span><b>आगे →</b></div>
            </div>
          </div>
        </div>
      )}

      {cur === 'rev' && (
        <div className="vpanel" role="tabpanel" id="panel-rev" aria-labelledby="tab-rev">
          <div className="vcopy">
            <h3>Every idea arrives scored, checked and on the right desk</h3>
            <ul>
              <li><IcoCheck /> A 0-100 score across six dimensions, with the reasons</li>
              <li><IcoCheck /> Similar past ideas flagged before anyone wastes a meeting</li>
              <li><IcoCheck /> Routed up your hierarchy or to a committee, on your rules</li>
              <li><IcoCheck /> Overdue reviews escalate to the reviewer's manager</li>
            </ul>
          </div>
          <div className="vart" aria-hidden="true">
            <div className="rcard">
              <div className="rc-h">
                <div><small>IDA-2026-041 · Production</small><b>Cut die-change time with a pre-staged trolley</b></div>
                <span className="rc-due">Due in 3 days</span>
              </div>
              <div className="rc-body">
                <div className="ring" style={{ '--v': 82 }}><b>82</b><span>/100</span></div>
                <div className="dims">
                  {SCORE.map(([k, v, m]) => (
                    <div key={k}><span>{k}</span><i><em style={{ width: `${(v / m) * 100}%` }} /></i><b>{v}/{m}</b></div>
                  ))}
                </div>
              </div>
              <div className="rc-dup"><IcoShield /> No similar ideas in the last 12 months</div>
              <div className="rc-act"><span className="ok">Approve</span><span>Send back</span><span>Reject</span></div>
            </div>
          </div>
        </div>
      )}

      {cur === 'lead' && (
        <div className="vpanel" role="tabpanel" id="panel-lead" aria-labelledby="tab-lead">
          <div className="vcopy">
            <h3>Participation and value you can put in front of the board</h3>
            <ul>
              <li><IcoCheck /> Pipeline, approval rate and time-to-decision, live</li>
              <li><IcoCheck /> Savings recorded per implemented idea, not guessed</li>
              <li><IcoCheck /> Department leaderboards that make the quiet teams visible</li>
              <li><IcoCheck /> Excel and PDF exports, plus an append-only audit trail</li>
            </ul>
          </div>
          <div className="vart" aria-hidden="true">
            <div className="lcard">
              <div className="lc-k">
                <div><span>Participation</span><b>64%</b><em>▲ 12 pts</em></div>
                <div><span>Avg. decision</span><b>4.2 d</b><em>▼ 1.8 d</em></div>
                <div><span>Savings tracked</span><b>₹18.4L</b><em>this year</em></div>
              </div>
              <div className="lc-t">Ideas implemented, by department</div>
              <div className="lc-bars">
                {[['Production', 92], ['Quality', 74], ['Stores', 51], ['Maintenance', 44], ['Dispatch', 30]].map(([d, v]) => (
                  <div key={d}><span>{d}</span><i><em style={{ width: `${v}%` }} /></i><b>{Math.round(v / 4)}</b></div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const SECTIONS = ['problem', 'how', 'features', 'value', 'faq'];

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState('');
  const rootRef = useRef(null);
  useReveal(rootRef);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Highlight the nav link for the section in the middle of the screen.
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setActive(e.target.id); });
    }, { rootMargin: '-45% 0px -50% 0px' });
    SECTIONS.forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);

  return (
    <div className="klp" ref={rootRef}>
      <style>{`
        /*
         * Kalpion landing page - light theme in Kalpion's own colours: the deep green of
         * the stem and the orange of the leaf. The page is always light (it does not follow
         * the app's dark mode); the signed-in app still honours the visitor's preference.
         *
         * Contrast: body #3D4A44 on white is 9.6:1, muted #5B6862 is 5.9:1, orange text
         * uses #B35C00 (4.8:1). Orange is only ever a fill behind dark ink, never white text.
         */
        .klp{
          --ink:#0D1F17; --text:#3D4A44; --muted:#5B6862; --faint:#8A968F;
          --green:#0A5A3C; --green-deep:#063A27; --green-tint:#EAF4EE; --green-line:#CFE3D7;
          --orange:#EE8A0B; --orange-ink:#B35C00; --orange-tint:#FFF3E3;
          --line:#E5E9E6; --line-strong:#D3DAD5; --tint:#F7F9F7; --white:#fff;
          --blue:#2563EB; --amber:#D97706; --ok:#16A34A;
          --r:16px; --max:1160px;
          --shadow-sm:0 1px 2px rgba(13,31,23,.06),0 1px 1px rgba(13,31,23,.04);
          --shadow:0 1px 2px rgba(13,31,23,.05),0 12px 32px -12px rgba(13,31,23,.16);
          --shadow-lg:0 2px 4px rgba(13,31,23,.04),0 30px 70px -24px rgba(13,31,23,.28);
          position:relative;min-height:100vh;overflow-x:hidden;background:var(--white);color:var(--text);
          font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif;
          -webkit-font-smoothing:antialiased;
        }
        .klp *{box-sizing:border-box}
        .klp section{position:relative;scroll-margin-top:80px}
        .klp .wrap{max-width:var(--max);margin:0 auto;padding:0 24px}
        .klp h1,.klp h2,.klp h3,.klp h4{color:var(--ink);margin:0;letter-spacing:-.02em}
        .klp p{margin:0}
        .klp a{text-decoration:none;color:inherit}
        .klp :focus-visible{outline:2px solid var(--green);outline-offset:3px;border-radius:6px}

        /* reveal */
        .klp .rv{transition:opacity .6s cubic-bezier(.16,.84,.44,1),transform .6s cubic-bezier(.16,.84,.44,1)}
        .klp.reveal-on .rv{opacity:0;transform:translateY(16px)}
        .klp.reveal-on .rv.in{opacity:1;transform:none}
        @media (prefers-reduced-motion:reduce){.klp .rv{transition:none}}
        @media print{.klp.reveal-on .rv{opacity:1;transform:none}}

        /* brand */
        .klp .brand{display:inline-flex;align-items:center;gap:9px}
        .klp .brand svg{display:block;flex:none}
        .klp .brand-word{font-family:'Sora','Inter',sans-serif;font-weight:700;font-size:25px;letter-spacing:-.035em;
          color:var(--green-deep);line-height:1}

        /* nav */
        .klp .nav{position:sticky;top:0;z-index:50;background:rgba(255,255,255,.82);backdrop-filter:saturate(1.6) blur(14px);
          -webkit-backdrop-filter:saturate(1.6) blur(14px);border-bottom:1px solid transparent;transition:border-color .2s,box-shadow .2s}
        .klp .nav.on{border-bottom-color:var(--line);box-shadow:0 8px 24px -20px rgba(13,31,23,.35)}
        .klp .nav-in{max-width:var(--max);margin:0 auto;padding:14px 24px;display:flex;align-items:center;gap:28px}
        .klp .nav-links{display:flex;gap:4px;margin-left:auto}
        .klp .nav-links a{font-size:14.5px;font-weight:550;color:var(--muted);padding:8px 12px;border-radius:9px;transition:color .15s,background .15s}
        .klp .nav-links a:hover{color:var(--ink);background:var(--tint)}
        .klp .nav-cta{display:flex;align-items:center;gap:8px}

        /* buttons */
        .klp .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap;cursor:pointer;
          border-radius:12px;font-weight:650;font-size:14.5px;padding:11px 18px;border:1px solid transparent;
          transition:background .15s,border-color .15s,transform .15s,box-shadow .15s,color .15s}
        .klp .btn-primary{background:var(--green);color:#fff;box-shadow:0 1px 0 rgba(255,255,255,.18) inset,0 6px 16px -6px rgba(10,90,60,.55)}
        .klp .btn-primary:hover{background:var(--green-deep);transform:translateY(-1px);box-shadow:0 10px 22px -8px rgba(10,90,60,.6)}
        .klp .btn-primary svg{transition:transform .2s}
        .klp .btn-primary:hover svg{transform:translateX(3px)}
        .klp .btn-outline{background:#fff;color:var(--ink);border-color:var(--line-strong);box-shadow:var(--shadow-sm)}
        .klp .btn-outline:hover{border-color:var(--ink);transform:translateY(-1px)}
        .klp .btn-text{color:var(--ink);background:transparent}
        .klp .btn-text:hover{background:var(--tint)}
        .klp .btn-sm{padding:9px 15px;font-size:14px;border-radius:10px}
        .klp .btn-lg{padding:15px 24px;font-size:15.5px;border-radius:13px}

        /* hero */
        .klp .hero{padding:72px 0 88px;overflow:hidden}
        .klp .hero-bg{position:absolute;inset:0;z-index:0;pointer-events:none;
          background:
            radial-gradient(560px 360px at 92% 4%,rgba(238,138,11,.07),transparent 70%)}
        .klp .hero-bg::after{content:'';position:absolute;inset:0;
          background-image:radial-gradient(rgba(13,31,23,.07) 1px,transparent 1px);background-size:22px 22px;
          -webkit-mask-image:radial-gradient(ellipse 70% 60% at 50% 30%,#000 30%,transparent 75%);
          mask-image:radial-gradient(ellipse 70% 60% at 50% 30%,#000 30%,transparent 75%)}
        .klp .hero-grid{position:relative;z-index:1;display:grid;grid-template-columns:1.08fr .92fr;gap:52px;align-items:center}
        .klp .badge{display:inline-flex;align-items:center;gap:8px;padding:6px 13px 6px 7px;border-radius:999px;
          background:#fff;border:1px solid var(--line);box-shadow:var(--shadow-sm);font-size:13px;font-weight:600;color:var(--ink)}
        .klp .badge i{font-style:normal;font-size:11px;font-weight:700;color:var(--orange-ink);background:var(--orange-tint);
          padding:3px 8px;border-radius:999px;letter-spacing:.02em}
        .klp h1{font-size:clamp(36px,3.9vw,54px);line-height:1.06;font-weight:800;letter-spacing:-.035em;margin-top:22px}
        .klp h1 .hl{position:relative;color:var(--green);white-space:nowrap}
        .klp h1 .hl svg{position:absolute;left:0;bottom:-.16em;width:100%;height:.32em;overflow:visible}
        .klp .lede{font-size:18px;line-height:1.65;color:var(--text);margin-top:22px;max-width:34em}
        .klp .hero-cta{display:flex;flex-wrap:wrap;gap:12px;margin-top:32px}
        .klp .ticks{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:28px}
        .klp .ticks span{display:inline-flex;align-items:center;gap:7px;font-size:14px;color:var(--muted);font-weight:500}
        .klp .ticks svg{color:#fff;background:var(--green);border-radius:50%;padding:3px;width:18px;height:18px}
        .klp .hero-note{margin-top:14px;font-size:13px;color:var(--faint)}

        /* hero product preview */
        .klp .shot{position:relative;margin-bottom:26px}
        @media (min-width:1180px){.klp .shot{margin-right:-56px}}
        .klp .shot-frame{position:relative;z-index:1;background:#fff;border:1px solid var(--line);border-radius:20px;
          box-shadow:var(--shadow-lg);overflow:hidden}
        .klp .shot-top{display:flex;align-items:center;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line);background:var(--tint)}
        .klp .shot-top b{font-size:13px;color:var(--ink);font-weight:650}
        .klp .shot-top .live{margin-left:4px;display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;
          letter-spacing:.06em;text-transform:uppercase;color:var(--ok)}
        .klp .shot-top .live::before{content:'';width:7px;height:7px;border-radius:50%;background:var(--ok);animation:klp-pulse 2.2s ease-in-out infinite}
        @keyframes klp-pulse{0%,100%{box-shadow:0 0 0 0 rgba(22,163,74,.45)}60%{box-shadow:0 0 0 6px rgba(22,163,74,0)}}
        .klp .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:14px 16px 4px}
        .klp .kpi{border:1px solid var(--line);border-radius:12px;padding:10px 12px}
        .klp .kpi span{display:block;font-size:10.5px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.05em}
        .klp .kpi b{display:block;font-size:20px;color:var(--ink);font-weight:800;margin-top:3px;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
        .klp .kpi em{font-style:normal;font-size:11px;font-weight:650;color:var(--ok)}
        .klp .lanes{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:12px 16px 16px}
        .klp .lane{background:var(--tint);border:1px solid var(--line);border-radius:13px;padding:10px;min-height:190px}
        .klp .lane h4{display:flex;align-items:center;gap:7px;font-size:10.5px;font-weight:750;text-transform:uppercase;
          letter-spacing:.07em;color:var(--muted);margin:2px 2px 10px}
        .klp .lane h4 i{width:7px;height:7px;border-radius:50%}
        .klp .lane h4 small{margin-left:auto;font-size:10.5px;color:var(--faint);font-weight:650}
        .klp .l1 h4 i{background:var(--blue)} .klp .l2 h4 i{background:var(--amber)} .klp .l3 h4 i{background:var(--ok)}
        .klp .card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:8px;box-shadow:var(--shadow-sm)}
        .klp .card:last-child{margin-bottom:0}
        .klp .card b{display:block;font-size:12px;line-height:1.35;color:var(--ink);font-weight:650}
        .klp .card u{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:6px;text-decoration:none;font-size:10.5px;color:var(--muted);margin-top:7px}
        .klp .av{width:18px;height:18px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
          font-size:8.5px;font-weight:700;color:#fff;flex:none}
        .klp .pill{white-space:nowrap;display:inline-flex;align-items:center;gap:4px;margin-top:7px;font-size:10px;font-weight:700;border-radius:999px;padding:2px 8px}
        .klp .pill svg{width:11px;height:11px}
        .klp .pill.score{background:var(--orange-tint);color:var(--orange-ink)}
        .klp .pill.ok{background:var(--green-tint);color:var(--green)}
        .klp .bar{height:5px;border-radius:999px;background:var(--line);margin-top:8px;overflow:hidden}
        .klp .bar i{display:block;height:100%;width:66%;background:var(--amber);border-radius:inherit}
        .klp .float{position:absolute;z-index:2;background:#fff;border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);
          padding:11px 14px;display:flex;align-items:center;gap:11px;animation:klp-bob 6s ease-in-out infinite}
        .klp .float .fi{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:none}
        .klp .float b{display:block;font-size:13px;color:var(--ink);font-weight:700}
        .klp .float span{display:block;font-size:11.5px;color:var(--muted);margin-top:1px}
        .klp .f1{left:-36px;bottom:-26px}
        .klp .f1 .fi{background:var(--green-tint);color:var(--green)}
        .klp .f2{right:-26px;top:-24px;animation-delay:-3s}
        .klp .f2 .fi{background:var(--orange-tint);color:var(--orange-ink)}
        @keyframes klp-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
        @media (prefers-reduced-motion:reduce){.klp .float,.klp .shot-top .live::before{animation:none}}

        /* facts strip */
        .klp .facts{border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--tint)}
        .klp .facts-in{display:grid;grid-template-columns:repeat(4,1fr)}
        .klp .fact{padding:26px 24px;display:flex;gap:14px;align-items:center}
        .klp .fact + .fact{border-left:1px solid var(--line)}
        .klp .fact b{display:block;font-size:26px;font-weight:800;color:var(--ink);letter-spacing:-.03em;line-height:1}
        .klp .fact span{display:block;font-size:13px;color:var(--muted);margin-top:5px;line-height:1.35}

        /* sections */
        .klp .sec{padding:96px 0}
        .klp .sec.tint{background:var(--tint);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
        .klp .kicker{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:700;letter-spacing:.1em;
          text-transform:uppercase;color:var(--orange-ink)}
        .klp .kicker::before{content:'';width:18px;height:2px;border-radius:2px;background:var(--orange)}
        .klp h2{font-size:clamp(28px,3vw,40px);line-height:1.14;font-weight:780;letter-spacing:-.03em;margin-top:14px}
        .klp .sub{font-size:17px;color:var(--muted);margin-top:16px;max-width:60ch;line-height:1.65}
        .klp .head-c{text-align:center}
        .klp .head-c .sub{margin-left:auto;margin-right:auto}
        .klp .head-c h2{max-width:24ch;margin-left:auto;margin-right:auto}

        /* problems */
        .klp .grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:52px}
        .klp .prob{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:26px;box-shadow:var(--shadow-sm);
          display:flex;flex-direction:column;transition:transform .2s,box-shadow .2s,border-color .2s}
        .klp .prob:hover{transform:translateY(-3px);box-shadow:var(--shadow);border-color:var(--line-strong)}
        .klp .prob .x{align-self:flex-start;font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;
          color:#B42318;background:#FEF3F2;border-radius:999px;padding:4px 10px}
        .klp .prob h3{font-size:19px;margin:16px 0 8px;font-weight:720}
        .klp .prob p{font-size:15px;color:var(--muted);line-height:1.62}
        .klp .prob .fix{margin-top:auto;padding-top:18px}
        .klp .prob .fix div{display:flex;gap:10px;padding:14px;border-radius:12px;background:var(--green-tint);
          border:1px solid var(--green-line);font-size:14.2px;color:var(--ink);line-height:1.55}
        .klp .prob .fix svg{flex:none;color:#fff;background:var(--green);border-radius:50%;padding:3px;width:20px;height:20px;margin-top:1px}

        /* steps */
        .klp .steps{display:grid;grid-template-columns:repeat(4,1fr);gap:20px;margin-top:56px;position:relative}
        .klp .steps::before{content:'';position:absolute;left:12%;right:12%;top:27px;height:2px;
          background:repeating-linear-gradient(90deg,var(--line-strong) 0 8px,transparent 8px 14px)}
        .klp .step{position:relative;text-align:center;padding:0 6px}
        .klp .step .n{position:relative;width:56px;height:56px;margin:0 auto;border-radius:16px;background:#fff;
          border:1px solid var(--line);box-shadow:var(--shadow);display:flex;align-items:center;justify-content:center;
          font-size:20px;font-weight:800;color:var(--green)}
        .klp .step:last-child .n{background:var(--green);color:#fff;border-color:var(--green)}
        .klp .step h3{font-size:18px;margin:20px 0 8px;font-weight:720}
        .klp .step p{font-size:14.8px;color:var(--muted);line-height:1.62}

        /* features */
        .klp .feats{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:52px}
        .klp .feat{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:26px;
          transition:transform .2s,box-shadow .2s,border-color .2s}
        .klp .feat:hover{transform:translateY(-3px);box-shadow:var(--shadow);border-color:var(--green-line)}
        .klp .feat .ic{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;
          background:var(--green-tint);color:var(--green);border:1px solid var(--green-line);transition:background .2s,color .2s}
        .klp .feat:hover .ic{background:var(--green);color:#fff}
        .klp .feat h3{font-size:17px;margin:18px 0 8px;font-weight:700}
        .klp .feat p{font-size:14.8px;color:var(--muted);line-height:1.62}

        /* estimator */
        .klp .calc{display:grid;grid-template-columns:1.1fr .9fr;margin-top:52px;background:#fff;border:1px solid var(--line);
          border-radius:22px;box-shadow:var(--shadow-lg);overflow:hidden}
        .klp .calc-in{padding:36px;display:flex;flex-direction:column;gap:28px}
        .klp .calc-in label{display:block}
        .klp .calc-in label > span{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:15px;
          color:var(--text);margin-bottom:12px;font-weight:550}
        .klp .calc-in b{font-size:17px;font-weight:800;color:var(--ink);font-variant-numeric:tabular-nums}
        .klp input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:8px;border-radius:999px;cursor:pointer;
          background:linear-gradient(90deg,var(--green) 0 var(--p,50%),var(--line) var(--p,50%) 100%)}
        .klp input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;border-radius:50%;background:#fff;
          border:3px solid var(--green);box-shadow:0 2px 6px rgba(13,31,23,.25);cursor:grab}
        .klp input[type=range]::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:3px solid var(--green);
          box-shadow:0 2px 6px rgba(13,31,23,.25);cursor:grab}
        .klp .calc-note{font-size:13px;color:var(--faint);line-height:1.55}
        .klp .calc-out{background:linear-gradient(150deg,var(--green-deep),var(--green));color:#fff;padding:36px;
          display:flex;flex-direction:column;justify-content:center;position:relative;overflow:hidden}
        .klp .calc-out::after{content:'';position:absolute;right:-70px;top:-70px;width:230px;height:230px;border-radius:50%;
          background:radial-gradient(circle,rgba(238,138,11,.35),transparent 70%)}
        .klp .co-k{font-size:13px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.75)}
        .klp .co-big{display:block;font-size:clamp(38px,4.2vw,52px);font-weight:800;letter-spacing:-.035em;margin-top:8px;
          font-variant-numeric:tabular-nums;color:#fff}
        .klp .co-row{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:26px;position:relative;z-index:1}
        .klp .co-row div{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16);border-radius:14px;padding:14px}
        .klp .co-row b{display:block;font-size:26px;font-weight:800;font-variant-numeric:tabular-nums}
        .klp .co-row span{display:block;font-size:13px;color:rgba(255,255,255,.8);margin-top:3px}

        /* trust */
        .klp .trust{display:grid;grid-template-columns:.9fr 1.1fr;gap:56px;align-items:start}
        .klp .tl{display:grid;grid-template-columns:1fr 1fr;gap:16px}
        .klp .tl div{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:20px;box-shadow:var(--shadow-sm)}
        .klp .tl svg{color:var(--green)}
        .klp .tl b{display:block;color:var(--ink);font-weight:700;font-size:15.5px;margin:12px 0 5px}
        .klp .tl span{display:block;font-size:14.2px;color:var(--muted);line-height:1.55}

        /* faq */
        .klp .faq-grid{display:grid;grid-template-columns:.8fr 1.2fr;gap:56px;align-items:start}
        .klp .faq{display:flex;flex-direction:column;gap:10px}
        .klp details{background:#fff;border:1px solid var(--line);border-radius:14px;padding:0 20px;transition:border-color .2s,box-shadow .2s}
        .klp details:hover{border-color:var(--line-strong)}
        .klp details[open]{border-color:var(--green-line);box-shadow:var(--shadow)}
        .klp summary{cursor:pointer;list-style:none;padding:18px 0;font-size:16px;font-weight:650;color:var(--ink);
          display:flex;justify-content:space-between;align-items:center;gap:16px}
        .klp summary::-webkit-details-marker{display:none}
        .klp summary::after{content:'+';flex:none;width:28px;height:28px;border-radius:50%;background:var(--tint);display:flex;
          align-items:center;justify-content:center;font-size:18px;font-weight:500;color:var(--muted);transition:transform .25s,background .25s,color .25s}
        .klp details[open] summary::after{transform:rotate(45deg);background:var(--green);color:#fff}
        .klp details p{padding:0 0 18px;font-size:15px;color:var(--muted);line-height:1.7;max-width:68ch}

        /* final cta */
        .klp .cta{position:relative;overflow:hidden;border-radius:28px;padding:64px 48px;text-align:center;
          background:linear-gradient(140deg,var(--green-deep) 0%,#0B4D34 55%,var(--green) 100%);box-shadow:var(--shadow-lg)}
        .klp .cta::before{content:'';position:absolute;inset:0;
          background-image:radial-gradient(rgba(255,255,255,.08) 1px,transparent 1px);background-size:20px 20px;
          -webkit-mask-image:radial-gradient(ellipse at center,#000,transparent 75%);mask-image:radial-gradient(ellipse at center,#000,transparent 75%)}
        .klp .cta::after{content:'';position:absolute;right:-90px;top:-90px;width:320px;height:320px;border-radius:50%;
          background:radial-gradient(circle,rgba(238,138,11,.4),transparent 70%)}
        .klp .cta > *{position:relative;z-index:1}
        .klp .cta h2{color:#fff;max-width:20ch;margin:0 auto}
        .klp .cta p{color:rgba(255,255,255,.85);font-size:17px;margin:16px auto 0;max-width:54ch;line-height:1.6}
        .klp .cta .row{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:32px}
        .klp .btn-orange{background:var(--orange);color:#1E1300;box-shadow:0 10px 24px -10px rgba(238,138,11,.8)}
        .klp .btn-orange:hover{background:#F59A24;transform:translateY(-1px)}
        .klp .btn-orange svg{transition:transform .2s}
        .klp .btn-orange:hover svg{transform:translateX(3px)}
        .klp .btn-glass{background:rgba(255,255,255,.08);color:#fff;border-color:rgba(255,255,255,.35)}
        .klp .btn-glass:hover{background:rgba(255,255,255,.16)}
        .klp .cta small{display:block;margin-top:20px;color:rgba(255,255,255,.72);font-size:13px}

        /* footer */
        .klp footer{border-top:1px solid var(--line);margin-top:96px;padding:40px 0 44px;background:var(--tint)}
        .klp .foot{display:flex;flex-wrap:wrap;gap:24px;align-items:center;justify-content:space-between}
        .klp .foot-l{display:flex;flex-direction:column;gap:10px}
        .klp .foot-l .brand-word{font-size:21px}
        .klp .foot small{font-size:13px;color:var(--muted)}
        .klp .foot nav{display:flex;gap:22px;flex-wrap:wrap;font-size:14px;color:var(--muted)}
        .klp .foot nav a:hover{color:var(--ink)}

        /* nav: current section */
        .klp .nav-links a.cur{color:var(--green);background:var(--green-tint)}
        .klp h2{text-wrap:balance}

        /* languages strip */
        .klp .langs{padding:30px 0;overflow:hidden;border-bottom:1px solid var(--line)}
        .klp .langs p{text-align:center;font-size:13px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--faint)}
        .klp .marq{display:flex;margin-top:16px;-webkit-mask-image:linear-gradient(90deg,transparent,#000 12%,#000 88%,transparent);
          mask-image:linear-gradient(90deg,transparent,#000 12%,#000 88%,transparent)}
        .klp .marq-in{display:flex;gap:14px;flex:none;padding-right:14px;animation:klp-marq 38s linear infinite}
        .klp .marq:hover .marq-in{animation-play-state:paused}
        .klp .lw{display:inline-flex;align-items:baseline;gap:10px;padding:10px 18px;border:1px solid var(--line);border-radius:999px;
          background:#fff;white-space:nowrap}
        .klp .lw b{font-size:20px;font-weight:700;color:var(--green-deep)}
        .klp .lw span{font-size:12.5px;color:var(--faint);font-weight:550}
        @keyframes klp-marq{to{transform:translateX(-100%)}}
        @media (prefers-reduced-motion:reduce){.klp .marq-in{animation:none}.klp .marq{flex-wrap:wrap;justify-content:center}.klp .marq-in[aria-hidden]{display:none}}

        /* three views */
        .klp .views{margin-top:48px}
        .klp .vtabs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:6px;background:var(--tint);
          border:1px solid var(--line);border-radius:18px;max-width:760px;margin:0 auto}
        .klp .vtabs button{all:unset;cursor:pointer;text-align:center;padding:12px 10px;border-radius:13px;transition:background .2s,box-shadow .2s}
        .klp .vtabs button span{display:block;font-size:15.5px;font-weight:700;color:var(--muted)}
        .klp .vtabs button small{display:block;font-size:12.5px;color:var(--faint);margin-top:2px}
        .klp .vtabs button:hover span{color:var(--ink)}
        .klp .vtabs button.on{background:#fff;box-shadow:var(--shadow)}
        .klp .vtabs button.on span{color:var(--green)}
        .klp .vtabs button:focus-visible{outline:2px solid var(--green);outline-offset:2px}
        .klp .vpanel{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center;margin-top:40px;
          animation:klp-in .45s cubic-bezier(.16,.84,.44,1)}
        @keyframes klp-in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
        @media (prefers-reduced-motion:reduce){.klp .vpanel{animation:none}}
        .klp .vcopy h3{font-size:clamp(22px,2.2vw,28px);line-height:1.2;font-weight:760;letter-spacing:-.02em}
        .klp .vcopy ul{list-style:none;padding:0;margin:22px 0 0;display:flex;flex-direction:column;gap:13px}
        .klp .vcopy li{display:flex;gap:11px;font-size:15.5px;color:var(--text);line-height:1.5}
        .klp .vcopy li svg{flex:none;color:#fff;background:var(--green);border-radius:50%;padding:3px;width:20px;height:20px;margin-top:1px}
        .klp .ptrack{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:26px;position:relative}
        .klp .ptrack div{background:var(--orange-tint);border:1px solid #F8D9AE;border-radius:12px;padding:12px;text-align:center}
        .klp .ptrack div:last-of-type{background:var(--orange);border-color:var(--orange)}
        .klp .ptrack b{display:block;font-size:20px;font-weight:800;color:var(--orange-ink)}
        .klp .ptrack div:last-of-type b,.klp .ptrack div:last-of-type span{color:#1E1300}
        .klp .ptrack span{display:block;font-size:12px;color:var(--muted);font-weight:600;margin-top:2px}
        .klp .ptrack em{grid-column:1/-1;font-style:normal;font-size:13px;color:var(--muted);text-align:center;margin-top:4px}
        .klp .vart{display:flex;justify-content:center;position:relative}
        .klp .vart::before{content:'';position:absolute;inset:8% 6%;border-radius:40px;z-index:0;
          background:radial-gradient(closest-side,rgba(10,90,60,.10),transparent),radial-gradient(closest-side at 80% 20%,rgba(238,138,11,.12),transparent)}
        .klp .vart > *{position:relative;z-index:1}

        /* phone */
        .klp .phone{width:290px;border-radius:40px;background:#fff;border:10px solid #10231A;box-shadow:var(--shadow-lg);padding:30px 16px 18px;position:relative}
        .klp .ph-notch{position:absolute;top:8px;left:50%;transform:translateX(-50%);width:84px;height:20px;border-radius:999px;background:#10231A}
        .klp .ph-top{display:flex;align-items:center;gap:8px;font-weight:750;color:var(--ink);font-size:16px}
        .klp .ph-top i{margin-left:auto;font-style:normal;font-size:11px;font-weight:650;color:var(--green);background:var(--green-tint);padding:3px 8px;border-radius:999px}
        .klp .ph-steps{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-top:14px}
        .klp .ph-steps i{height:5px;border-radius:5px;background:var(--line)}
        .klp .ph-steps i.d{background:var(--green)}
        .klp .ph-steps i.a{background:var(--orange)}
        .klp .ph-k{font-size:11.5px;color:var(--muted);margin-top:8px;font-weight:600}
        .klp .ph-f{margin-top:12px}
        .klp .ph-f label{display:block;font-size:11.5px;color:var(--muted);font-weight:650;margin-bottom:5px}
        .klp .ph-f > div{border:1px solid var(--line-strong);border-radius:10px;padding:9px 11px;font-size:13px;color:var(--ink);line-height:1.4}
        .klp .ph-f .ph-chips{border:0;padding:0;display:flex;gap:6px}
        .klp .ph-chips span{flex:1;text-align:center;border:1px solid var(--line-strong);border-radius:9px;padding:7px 0;font-size:12.5px;color:var(--muted)}
        .klp .ph-chips span.on{background:var(--green-tint);border-color:var(--green);color:var(--green);font-weight:700}
        .klp .ph-photo{display:flex;gap:8px;margin-top:12px}
        .klp .ph-photo span{width:56px;height:56px;border-radius:10px;background:linear-gradient(135deg,#C9D6CE,#E9EFEB)}
        .klp .ph-photo span + span{background:linear-gradient(135deg,#F3D8B3,#FBEBD6)}
        .klp .ph-photo em{flex:1;display:flex;align-items:center;justify-content:center;border:1.5px dashed var(--line-strong);border-radius:10px;font-style:normal;font-size:12px;color:var(--muted)}
        .klp .ph-btns{display:flex;gap:8px;margin-top:16px}
        .klp .ph-btns span,.klp .ph-btns b{flex:1;text-align:center;padding:11px 0;border-radius:11px;font-size:13.5px}
        .klp .ph-btns span{border:1px solid var(--line-strong);color:var(--ink);font-weight:600}
        .klp .ph-btns b{background:var(--green);color:#fff;font-weight:700}

        /* reviewer card */
        .klp .rcard{width:100%;max-width:470px;background:#fff;border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-lg);padding:22px}
        .klp .rc-h{display:flex;gap:14px;align-items:flex-start}
        .klp .rc-h small{display:block;font-size:11.5px;color:var(--faint);font-weight:600}
        .klp .rc-h b{display:block;font-size:16.5px;color:var(--ink);font-weight:720;line-height:1.3;margin-top:4px}
        .klp .rc-due{margin-left:auto;flex:none;font-size:11.5px;font-weight:700;color:#92400E;background:#FEF3C7;border-radius:999px;padding:4px 10px}
        .klp .rc-body{display:flex;gap:22px;align-items:center;margin-top:20px;padding-top:18px;border-top:1px solid var(--line)}
        .klp .ring{--v:82;flex:none;width:104px;height:104px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;
          background:radial-gradient(closest-side,#fff 76%,transparent 77% 100%),conic-gradient(var(--green) calc(var(--v)*1%),var(--line) 0)}
        .klp .ring b{font-size:30px;font-weight:800;color:var(--ink);line-height:1;letter-spacing:-.03em}
        .klp .ring span{font-size:11px;color:var(--faint);font-weight:600}
        .klp .dims{flex:1;display:flex;flex-direction:column;gap:8px}
        .klp .dims div{display:grid;grid-template-columns:92px 1fr 38px;align-items:center;gap:8px;font-size:12px}
        .klp .dims span{color:var(--muted);font-weight:550}
        .klp .dims i,.klp .lc-bars i{height:7px;border-radius:999px;background:var(--line);overflow:hidden}
        .klp .dims em,.klp .lc-bars em{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--green),#18875C)}
        .klp .dims b{text-align:right;color:var(--ink);font-weight:700;font-variant-numeric:tabular-nums}
        .klp .rc-dup{display:flex;align-items:center;gap:8px;margin-top:18px;padding:10px 12px;border-radius:11px;background:var(--green-tint);
          color:var(--green);font-size:13px;font-weight:600}
        .klp .rc-dup svg{width:17px;height:17px}
        .klp .rc-act{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:8px;margin-top:14px}
        .klp .rc-act span{text-align:center;padding:10px 0;border-radius:11px;border:1px solid var(--line-strong);font-size:13.5px;font-weight:650;color:var(--ink)}
        .klp .rc-act span.ok{background:var(--green);border-color:var(--green);color:#fff}

        /* leadership card */
        .klp .lcard{width:100%;max-width:480px;background:#fff;border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-lg);padding:22px}
        .klp .lc-k{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
        .klp .lc-k div{border:1px solid var(--line);border-radius:13px;padding:12px}
        .klp .lc-k span{display:block;font-size:11px;color:var(--muted);font-weight:650;text-transform:uppercase;letter-spacing:.04em}
        .klp .lc-k b{display:block;font-size:22px;font-weight:800;color:var(--ink);margin-top:4px;letter-spacing:-.02em}
        .klp .lc-k em{font-style:normal;font-size:11.5px;font-weight:650;color:var(--ok)}
        .klp .lc-k div:last-child{background:var(--green-deep);border-color:var(--green-deep)}
        .klp .lc-k div:last-child span,.klp .lc-k div:last-child em{color:rgba(255,255,255,.75)}
        .klp .lc-k div:last-child b{color:#fff}
        .klp .lc-t{font-size:13px;font-weight:700;color:var(--ink);margin:20px 0 12px}
        .klp .lc-bars{display:flex;flex-direction:column;gap:11px}
        .klp .lc-bars div{display:grid;grid-template-columns:92px 1fr 28px;align-items:center;gap:10px;font-size:12.5px}
        .klp .lc-bars span{color:var(--muted);font-weight:550}
        .klp .lc-bars i{height:10px}
        .klp .lc-bars div:first-child em{background:linear-gradient(90deg,var(--orange),#F5A53A)}
        .klp .lc-bars b{text-align:right;color:var(--ink);font-weight:700}

        /* responsive */
        @media (max-width:1020px){
          .klp .vpanel{grid-template-columns:1fr;gap:36px}
          .klp .hero-grid{grid-template-columns:1fr;gap:56px}
          .klp .shot{max-width:640px;margin:0 auto;width:100%}
          .klp .f1{left:-10px}.klp .f2{right:-8px}
          .klp .grid3,.klp .feats{grid-template-columns:repeat(2,1fr)}
          .klp .steps{grid-template-columns:repeat(2,1fr);row-gap:40px}
          .klp .steps::before{display:none}
          .klp .trust,.klp .faq-grid{grid-template-columns:1fr;gap:36px}
          .klp .facts-in{grid-template-columns:repeat(2,1fr)}
          .klp .fact:nth-child(3){border-left:0}
          .klp .fact:nth-child(n+3){border-top:1px solid var(--line)}
        }
        @media (max-width:860px){
          .klp .nav-links{display:none}
          .klp .nav-cta{margin-left:auto}
          .klp .calc{grid-template-columns:1fr}
        }
        @media (max-width:600px){
          .klp .wrap,.klp .nav-in{padding-left:18px;padding-right:18px}
          .klp .brand-word{font-size:22px}
          .klp .nav-cta .btn-primary{display:none}
          .klp .hero{padding:44px 0 64px}
          .klp .lede{font-size:16.5px}
          .klp .hero-cta .btn{width:100%}
          .klp h1 .hl{white-space:normal}
          .klp .sec{padding:68px 0}
          .klp .grid3,.klp .feats,.klp .steps,.klp .tl{grid-template-columns:1fr}
          .klp .kpis{grid-template-columns:repeat(3,1fr);gap:6px;padding:10px 10px 2px}
          .klp .kpi{padding:8px}.klp .kpi b{font-size:16px}
          .klp .lanes{grid-template-columns:1fr;gap:8px;padding:10px}
          .klp .lane{min-height:0}
          .klp .vtabs button small{display:none}
          .klp .vtabs button span{font-size:14px}
          .klp .rc-body{flex-direction:column;align-items:stretch}
          .klp .ring{margin:0 auto}
          .klp .lc-k b{font-size:18px}
          .klp .phone{width:270px}
          .klp .float{display:none}
          .klp .fact{padding:18px 14px}
          .klp .fact b{font-size:22px}
          .klp .calc-in,.klp .calc-out{padding:24px}
          .klp .cta{padding:44px 22px;border-radius:22px}
          .klp .cta .btn{width:100%}
        }
      `}</style>

      {/* NAV */}
      <nav className={`nav${scrolled ? ' on' : ''}`} aria-label="Main">
        <div className="nav-in">
          <Link to="/" aria-label="Kalpion home"><Logo /></Link>
          <div className="nav-links">
            {[['problem', 'Why'], ['how', 'How it works'], ['features', 'Features'], ['value', 'Value'], ['faq', 'FAQ']].map(([id, label]) => (
              <a key={id} href={'#' + id} className={active === id ? 'cur' : ''} aria-current={active === id ? 'true' : undefined}>{label}</a>
            ))}
          </div>
          <div className="nav-cta">
            <Link to="/login" className="btn btn-text btn-sm">Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-sm">Get started</Link>
          </div>
        </div>
      </nav>

      <main>
        {/* HERO */}
        <section className="hero">
          <div className="hero-bg" aria-hidden="true" />
          <div className="wrap hero-grid">
            <div className="rv in">
              <span className="badge"><i>PREVIEW</i> Built for Indian MSMEs</span>
              <h1>
                The best ideas in your business are already{' '}
                <span className="hl">inside your team.
                  <svg viewBox="0 0 300 18" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M3 13C70 4 160 2 297 8" stroke="#EE8A0B" strokeWidth="6" strokeLinecap="round" fill="none" />
                  </svg>
                </span>
              </h1>
              <p className="lede">
                Your operators already know what wastes an hour. Kalpion gives them one place
                to say so - and gives you a scored, routed, tracked pipeline instead of a
                dusty suggestion box.
              </p>
              <div className="hero-cta">
                <Link to="/signup" className="btn btn-primary btn-lg">Start free <IcoArrow /></Link>
                <Link to="/login" className="btn btn-outline btn-lg">Sign in to your workspace</Link>
              </div>
              <div className="ticks">
                <span><IcoCheck /> No IT team needed</span>
                <span><IcoCheck /> Works on any phone</span>
                <span><IcoCheck /> 7 Indian languages</span>
              </div>
              <p className="hero-note">Free while in preview - no card, no commitment.</p>
            </div>

            <div className="rv in shot" aria-hidden="true">
              <div className="float f2">
                <div className="fi"><IcoTrophy /></div>
                <div><b>+65 points</b><span>Idea implemented</span></div>
              </div>
              <div className="shot-frame">
                <div className="shot-top"><b>Idea pipeline</b><span className="live">Live</span></div>
                <div className="kpis">
                  <div className="kpi"><span>Submitted</span><b>48</b><em>this month</em></div>
                  <div className="kpi"><span>Approved</span><b>62%</b><em>of decided</em></div>
                  <div className="kpi"><span>Implemented</span><b>11</b><em>with owners</em></div>
                </div>
                <div className="lanes">
                  <div className="lane l1">
                    <h4><i />Submitted<small>2</small></h4>
                    <div className="card">
                      <b>Cut die-change time with a pre-staged trolley</b>
                      <span className="pill score"><IcoSpark />Score 82</span>
                      <u><span className="av" style={{ background: '#2563EB' }}>R</span>Ravi · Production</u>
                    </div>
                    <div className="card">
                      <b>Reuse packing cartons for internal transfers</b>
                      <u><span className="av" style={{ background: '#9333EA' }}>S</span>Sunita · Stores</u>
                    </div>
                  </div>
                  <div className="lane l2">
                    <h4><i />In review<small>1</small></h4>
                    <div className="card">
                      <b>Second QR scan point at dispatch</b>
                      <div className="bar"><i /></div>
                      <u>2 of 3 approvals</u>
                    </div>
                  </div>
                  <div className="lane l3">
                    <h4><i />Implemented<small>1</small></h4>
                    <div className="card">
                      <b>Shift-handover checklist on the floor</b>
                      <span className="pill ok"><IcoCheck size={11} />Saved 40 min/day</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="float f1">
                <div className="fi"><IcoRoute /></div>
                <div><b>Routed to Team Lead</b><span>Review due in 3 days</span></div>
              </div>
            </div>
          </div>
        </section>

        {/* FACTS */}
        <div className="facts">
          <div className="wrap facts-in">
            <div className="fact"><CountUp to={7} /><span>Indian languages,<br />on any phone</span></div>
            <div className="fact"><CountUp to={100} prefix="0-" /><span>quality score on<br />every idea</span></div>
            <div className="fact"><b>1 day</b><span>typical setup,<br />nothing to install</span></div>
            <div className="fact"><b>Own DB</b><span>separate database<br />per organisation</span></div>
          </div>
        </div>

        {/* LANGUAGES */}
        <div className="langs">
          <p>One word, seven languages - your whole floor, in its own words</p>
          <div className="marq">
            {[0, 1].map((k) => (
              <div className="marq-in" key={k} aria-hidden={k === 1 ? 'true' : undefined}>
                {LANGS.map(([lang, word]) => <span className="lw" key={lang}><b>{word}</b><span>{lang}</span></span>)}
              </div>
            ))}
          </div>
        </div>

        {/* PROBLEM */}
        <section className="sec" id="problem">
          <div className="wrap">
            <div className="head-c rv">
              <span className="kicker">Why suggestion boxes die</span>
              <h2>You didn't have an idea problem. You had a follow-up problem.</h2>
              <p className="sub">
                A box on the wall, a WhatsApp group, a form nobody filled twice - most
                MSMEs have tried this. They fail for three reasons, and none of them is
                motivation.
              </p>
            </div>
            <div className="grid3">
              <div className="prob rv">
                <span className="x">The silence problem</span>
                <h3>Nobody hears back</h3>
                <p>An idea goes in, nothing visible happens, and after two of those your best people stop bothering.</p>
                <div className="fix"><div><IcoCheck /> Every idea has a status the submitter can see, with the reviewer and the clock on it.</div></div>
              </div>
              <div className="prob rv">
                <span className="x">The pile problem</span>
                <h3>Everything lands on one desk</h3>
                <p>Fifty suggestions arrive unsorted - half duplicates, half impossible - so none get read properly.</p>
                <div className="fix"><div><IcoCheck /> Ideas are scored, deduplicated on entry, and routed to whoever should actually decide.</div></div>
              </div>
              <div className="prob rv">
                <span className="x">The proof problem</span>
                <h3>No one can show it worked</h3>
                <p>Improvements happen, but nothing links them back to the idea - so the programme feels like goodwill, not results.</p>
                <div className="fix"><div><IcoCheck /> Implementation and savings are tracked per idea, with an audit trail and exportable reports.</div></div>
              </div>
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section className="sec tint" id="how">
          <div className="wrap">
            <div className="head-c rv">
              <span className="kicker">How it works</span>
              <h2>Four steps, and only one of them is yours</h2>
              <p className="sub">You set the rules once; the platform runs the loop, and nobody has to chase it.</p>
            </div>
            <div className="steps">
              <div className="step rv"><div className="n">1</div><h3>Your team submits</h3>
                <p>A guided wizard turns a rough thought into a real proposal - situation, fix, business case, photos. Their own language, their own phone.</p></div>
              <div className="step rv"><div className="n">2</div><h3>The platform scores</h3>
                <p>Each idea gets a 0-100 quality score and a duplicate check, so the good ones surface instead of drowning.</p></div>
              <div className="step rv"><div className="n">3</div><h3>The right person reviews</h3>
                <p>Ideas escalate up your hierarchy or to a review committee, on your own threshold. Overdue reviews are flagged, not forgotten.</p></div>
              <div className="step rv"><div className="n">4</div><h3>Results come back</h3>
                <p>Approved ideas get owners and tracking; contributors get points and a leaderboard spot. Everyone sees the loop close.</p></div>
            </div>
          </div>
        </section>

        {/* THREE VIEWS */}
        <section className="sec" id="views">
          <div className="wrap">
            <div className="head-c rv">
              <span className="kicker">One loop, three seats</span>
              <h2>Built for the person with the idea, and everyone after them</h2>
              <p className="sub">The operator, the reviewer and the plant head each get a screen made for their job - and they all look at the same idea.</p>
            </div>
            <div className="rv"><Views /></div>
          </div>
        </section>

        {/* FEATURES */}
        <section className="sec tint" id="features">
          <div className="wrap">
            <div className="head-c rv">
              <span className="kicker">What you get</span>
              <h2>Everything the programme needs, nothing you have to maintain</h2>
              <p className="sub">
                One workspace for your organisation - your logo, categories, approval
                rules, and data, in its own database.
              </p>
            </div>
            <div className="feats">
              <div className="feat rv"><div className="ic"><IcoBulb /></div><h3>Guided idea capture</h3>
                <p>Attachments, co-suggesters and live duplicate detection, so proposals arrive complete the first time.</p></div>
              <div className="feat rv"><div className="ic"><IcoSpark /></div><h3>Automatic quality scoring</h3>
                <p>Every idea rated 0-100 across six dimensions, out of the box; plug in OpenAI or Gemini for more.</p></div>
              <div className="feat rv"><div className="ic"><IcoRoute /></div><h3>Approval workflow you configure</h3>
                <p>Hierarchy escalation or a review committee, your own stages and thresholds, SLA timers on every pending decision.</p></div>
              <div className="feat rv"><div className="ic"><IcoTrophy /></div><h3>Points, leaderboards, challenges</h3>
                <p>10 points to submit, 25 when approved, 65 when implemented - plus themed challenges for a specific problem.</p></div>
              <div className="feat rv"><div className="ic"><IcoGlobe /></div><h3>Seven Indian languages</h3>
                <p>English, हिन्दी, मराठी, ಕನ್ನಡ, తెలుగు, தமிழ் and മലയാളം - your floor and your office rarely share one.</p></div>
              <div className="feat rv"><div className="ic"><IcoChart /></div><h3>Analytics and ROI tracking</h3>
                <p>Participation, pipeline health and implementation value, with an audit log that exports to Excel or PDF.</p></div>
              <div className="feat rv"><div className="ic"><IcoUsers /></div><h3>Onboard the whole team at once</h3>
                <p>Bulk-import staff from a spreadsheet; they sign in with the email or phone they already use.</p></div>
              <div className="feat rv"><div className="ic"><IcoClip /></div><h3>Push approved ideas onward</h3>
                <p>An integration API hands approved ideas to your quality or CAPA system as a tracked action item.</p></div>
              <div className="feat rv"><div className="ic"><IcoShield /></div><h3>Your data, isolated</h3>
                <p>Its own database, branding and admin per organisation. Platform staff see counts, never idea content.</p></div>
            </div>
          </div>
        </section>

        {/* VALUE / ESTIMATOR */}
        <section className="sec" id="value">
          <div className="wrap">
            <div className="head-c rv">
              <span className="kicker">The business case</span>
              <h2>What is one unheard idea a month costing you?</h2>
              <p className="sub">Move the sliders to your own numbers - no industry averages, no borrowed case studies.</p>
            </div>
            <div className="rv"><Estimator /></div>
          </div>
        </section>

        {/* TRUST */}
        <section className="sec tint">
          <div className="wrap trust">
            <div className="rv">
              <span className="kicker">Built to be handed over</span>
              <h2>Safe enough for HR data, simple enough for a 30-person firm</h2>
              <p className="sub">
                No systems administrator needed, and no trusting a vendor with your staff
                list on faith.
              </p>
            </div>
            <div className="tl">
              <div className="rv"><IcoShield /><b>Separate database per organisation</b><span>Your data is never in a shared table with another company's.</span></div>
              <div className="rv"><IcoUsers /><b>Roles that match a real org</b><span>Employee, reviewer, admin, super admin - people see what their job needs, nothing else.</span></div>
              <div className="rv"><IcoClip /><b>Append-only audit log</b><span>Every status change recorded with who and when - useful for ISO and quality audits.</span></div>
              <div className="rv"><IcoGlobe /><b>Nothing to install</b><span>Runs in the browser your team already has. No app store, no rollout project.</span></div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="sec" id="faq">
          <div className="wrap faq-grid">
            <div className="rv">
              <span className="kicker">Straight answers</span>
              <h2>Questions we get asked first</h2>
              <p className="sub">Something else on your mind? Start a free workspace and raise it from inside the app - we reply within one working day.</p>
            </div>
            <div className="faq">
              <details className="rv"><summary>How long does setup take?</summary>
                <p>A working day, typically: create your organisation, import staff from a spreadsheet, pick categories and an approval rule, and you're live. Nothing to install.</p></details>
              <details className="rv"><summary>Will people on the shop floor actually use it?</summary>
                <p>Seven Indian languages, a phone-first submission flow, and a visible status on every idea. Points, leaderboards and time-boxed challenges help the first month stick.</p></details>
              <details className="rv"><summary>What does it cost?</summary>
                <p>A 14-day free trial, full product, no card. After that, a plan sized to your business and priced per organisation, not per seat - so inviting the whole floor doesn't change the bill.</p></details>
              <details className="rv"><summary>What happens when the trial ends?</summary>
                <p>We tell you before it does. Access pauses without a plan, but nothing is deleted - everything resumes the moment payment is arranged, and you can export your data any time, paused or not.</p></details>
              <details className="rv"><summary>How quickly do you reply to support?</summary>
                <p>Within one working day for any ticket, four hours for anything urgent - Monday to Friday, 9am-6pm IST. Raised from inside the app, so we already know which organisation is asking.</p></details>
              <details className="rv"><summary>Who can see our ideas?</summary>
                <p>Only your own people, by role. Each organisation has its own database and admin. IFQM staff see counts for support and billing - never idea content.</p></details>
              <details className="rv"><summary>Do we need an IT person to run it?</summary>
                <p>No. Users, categories, approval stages, branding and exports are all screens in the app. Bulk import takes a spreadsheet.</p></details>
              <details className="rv"><summary>Can we get our data out?</summary>
                <p>Yes - Excel and PDF exports, plus an integration API to push approved ideas into a quality or CAPA system you already run.</p></details>
            </div>
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="sec">
          <div className="wrap">
            <div className="cta rv">
              <h2>Start listening to your team this week</h2>
              <p>
                Set up your organisation, invite ten people, and see what comes back in
                a fortnight. Worst case, you've lost an afternoon.
              </p>
              <div className="row">
                <Link to="/signup" className="btn btn-orange btn-lg">Create your workspace <IcoArrow /></Link>
                <Link to="/login" className="btn btn-glass btn-lg">I already have an account</Link>
              </div>
              <small>Free while in preview · No credit card · Export your data whenever you like</small>
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap foot">
          <div className="foot-l">
            <Logo size={28} />
            <small>© {new Date().getFullYear()} Kalpion · a product of IFQM</small>
          </div>
          <nav aria-label="Footer">
            <Link to="/login">Sign in</Link>
            <Link to="/signup">Get started</Link>
            <a href="#faq">FAQ</a>
            <Link to="/privacy">Privacy Policy</Link>
            <Link to="/terms">Terms of Use</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
