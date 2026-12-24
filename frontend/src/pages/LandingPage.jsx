import { useEffect, useMemo, useRef, useState } from 'react';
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

// Fade sections in as they enter the viewport.
function useReveal(rootRef) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const nodes = root.querySelectorAll('.rv');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // The hidden-until-revealed state is applied here rather than in the stylesheet, so a
    // visitor whose JS never runs (or an IntersectionObserver that never fires) gets a fully
    // visible page instead of a blank one.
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
  const [staff, setStaff]   = useState(60);
  const [part,  setPart]    = useState(40);   // % of staff who submit at least one idea a year
  const [value, setValue]   = useState(15000); // ₹ saved by one implemented idea

  const IDEAS_PER_PARTICIPANT = 2;   // stated on screen, not hidden in the maths
  const IMPLEMENT_RATE = 0.25;

  const out = useMemo(() => {
    const contributors = staff * (part / 100);
    const ideas = contributors * IDEAS_PER_PARTICIPANT;
    const implemented = ideas * IMPLEMENT_RATE;
    return { ideas: Math.round(ideas), implemented: Math.round(implemented), saving: implemented * value };
  }, [staff, part, value]);

  return (
    <div className="calc">
      <div className="calc-in">
        <label>
          <span>People in your organisation<b>{staff}</b></span>
          <input type="range" min="10" max="500" step="5" value={staff}
            onChange={(e) => setStaff(+e.target.value)} />
        </label>
        <label>
          <span>Share who contribute at least one idea a year<b>{part}%</b></span>
          <input type="range" min="5" max="100" step="5" value={part}
            onChange={(e) => setPart(+e.target.value)} />
        </label>
        <label>
          <span>Value of one implemented idea<b>{inr(value)}</b></span>
          <input type="range" min="2000" max="200000" step="1000" value={value}
            onChange={(e) => setValue(+e.target.value)} />
        </label>
      </div>

      <div className="calc-out">
        <div className="co">
          <span className="co-n">{out.ideas}</span>
          <span className="co-l">ideas captured a year</span>
        </div>
        <div className="co">
          <span className="co-n">{out.implemented}</span>
          <span className="co-l">reach implementation</span>
        </div>
        <div className="co hero-n">
          <span className="co-n">{inr(out.saving)}</span>
          <span className="co-l">annual value, on your own numbers</span>
        </div>
        <p className="calc-note">
          Assumes {IDEAS_PER_PARTICIPANT} ideas per contributor a year, {Math.round(IMPLEMENT_RATE * 100)}%
          surviving review. Your inputs, not our claims.
        </p>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const rootRef = useRef(null);
  useReveal(rootRef);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="ifqm-lp" ref={rootRef}>
      <style>{`
        /*
         * ── The marketing page wears IFQM's brand, not the product's theme ──
         *
         * This page is the front door, and it sits next to ifqm.org.in in a
         * visitor's mind - the same organisation, reached two ways. It looked
         * like neither: it inherited the APP's palette, which is a light
         * working surface designed to be stared at for eight hours, and next to
         * the corporate site it read as an unrelated product.
         *
         * Every rule below this block already draws its colour from a token, so
         * the whole page is restyled by redefining the tokens for .ifqm-lp
         * alone. Nothing outside this component changes, and none of the 600
         * lines of layout underneath had to be touched to do it.
         *
         * ── Why it does not follow dark mode ───────────────────────────────
         *
         * The tokens are set unconditionally, so this page is navy in both
         * themes. That is deliberate: a brand does not have a light variant,
         * and the signed-in app on the other side of the Sign In button still
         * honours the visitor's preference completely. Only the front door is
         * fixed, the way the corporate site is fixed.
         */
        .ifqm-lp{
          position:relative;min-height:100vh;overflow-x:hidden;
          font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif;
          --lp-max:1120px;

          /* Ground. The gradient is what stops a large flat navy reading as a
             blank browser window on a big monitor. */
          --bg:#0b2545;
          --panel-bg:#0e2c53;
          --surface:#12325c;
          --surface-3:#1d4173;

          /* Type. Pure white for headings and a desaturated blue for body: on a
             navy this dark, white body text at 17px vibrates, and pulling it
             down to #c5d3e4 costs nothing legible and settles the page. */
          --heading:#ffffff;
          --text:#dbe5f1;
          --subtext:#c5d3e4;
          --text-muted:#9db1cb;
          --subtle:#7f95b3;

          /* Edges, at low contrast - a navy panel on a navy ground needs a
             seam, not a frame. */
          --border:rgba(255,255,255,.13);
          --border-strong:rgba(255,255,255,.26);

          /* The accent is IFQM's gold, and it is the ONLY warm thing here, so
             it takes the eye wherever it is put. Which means it is put only on
             the thing the page is asking the visitor to do. */
          --primary:#c9a961;
          --primary-light:rgba(201,169,97,.14);
          --primary-dim:rgba(201,169,97,.38);
          --primary-glow:rgba(201,169,97,.34);
          /* Dark ink on gold. Gold is a light colour: white text on it fails
             contrast badly, and it is the most-clicked element on the page. */
          --on-primary:#0b2545;

          --topbar-bg:rgba(9,31,58,.86);
          --topbar-border:rgba(255,255,255,.10);

          /* Status colours lifted for a dark ground. The originals are chosen
             against white and go muddy here. */
          --info:#6ba7e8;
          --success:#5fcf94;
          --warning:#e8b563;
          --danger:#f08a86;

          background:
            radial-gradient(1200px 620px at 72% -10%,#164079 0%,transparent 62%),
            radial-gradient(900px 540px at 8% 78%,rgba(201,169,97,.07) 0%,transparent 60%),
            linear-gradient(180deg,#0b2545 0%,#0a2140 58%,#081c37 100%);
          background-attachment:fixed;
          color:var(--text);
        }

        /* A near-invisible grain so the flat navy reads as a surface rather
           than a flat fill - the same trick a printed brand book uses on an
           ink wash. Pure CSS, no image request. */
        .ifqm-lp::before{
          content:'';position:fixed;inset:0;z-index:0;pointer-events:none;opacity:.035;
          background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
        }
        .ifqm-lp > *{position:relative;z-index:1}

        .ifqm-lp *{box-sizing:border-box}
        .ifqm-lp section{position:relative;scroll-margin-top:84px}
        .ifqm-lp .wrap{max-width:var(--lp-max);margin:0 auto;padding:0 22px}
        .ifqm-lp h1,.ifqm-lp h2,.ifqm-lp h3{color:var(--heading);letter-spacing:-.025em;margin:0}
        .ifqm-lp p{margin:0}
        .ifqm-lp a{text-decoration:none;color:inherit}

        /* ── reveal ───────────────────────────────────────────────────────── */
        .ifqm-lp .rv{transition:opacity .6s cubic-bezier(.16,.84,.44,1),transform .6s cubic-bezier(.16,.84,.44,1)}
        .ifqm-lp.reveal-on .rv{opacity:0;transform:translateY(18px)}
        .ifqm-lp.reveal-on .rv.in{opacity:1;transform:none}
        @media (prefers-reduced-motion:reduce){.ifqm-lp .rv{transition:none}}
        @media print{.ifqm-lp.reveal-on .rv{opacity:1;transform:none}}

        /* ── nav ──────────────────────────────────────────────────────────── */
        .ifqm-lp .nav{position:sticky;top:0;z-index:40;transition:background .2s,border-color .2s,backdrop-filter .2s;
          border-bottom:1px solid transparent}
        .ifqm-lp .nav.on{background:var(--topbar-bg);backdrop-filter:blur(12px);border-bottom-color:var(--topbar-border);
          box-shadow:0 1px 0 rgba(255,255,255,.05),0 16px 32px -24px rgba(0,0,0,.6)}
        /* The two "something is live" dots on this page (this badge, and the
           mock panel's own) share one gentle pulse - a status indicator that
           never moves is just a coloured dot. */
        @keyframes lp-pulse{
          0%,100%{box-shadow:0 0 0 3px rgba(95,207,148,.22),0 0 0 0 rgba(95,207,148,.4)}
          50%{box-shadow:0 0 0 3px rgba(95,207,148,.22),0 0 0 7px rgba(95,207,148,0)}
        }
        @media (prefers-reduced-motion:reduce){.ifqm-lp .hero-badge i,.ifqm-lp .mock-bar em::before{animation:none}}
        .ifqm-lp .nav-in{max-width:var(--lp-max);margin:0 auto;padding:12px 22px;display:flex;align-items:center;gap:26px}
        .ifqm-lp .logo{display:flex;align-items:center;gap:11px;color:var(--heading)}
        /*
         * The Kalpion lockup is dark green, drawn for a light ground - which this
         * page is not, so it gets a small white chip rather than going invisible
         * on navy. The image is cropped tight to its own content and fully
         * transparent around the glyphs (verified against a solid test
         * background, not assumed), so flat white here is the ONLY white in
         * play - a two-tone sheen was tried and read as a seam against the
         * image's own true-white glyphs. A full pill rather than a rounded
         * square, and a hairline gold ring tie it to the page's one accent
         * colour instead of it reading as a plain sticker dropped on the bar.
         */
        .ifqm-lp .logo-name{
          display:inline-flex;align-items:center;border-radius:999px;
          background:#ffffff;
          padding:5px 14px 5px 11px;
          /* One colour, full stop - no ring, no border, just white and a plain
             drop shadow for lift. A hairline gold ring was here and, however
             thin in the CSS, read as a second colour framing the white. */
          box-shadow:0 10px 24px -8px rgba(0,0,0,.4);
          transition:transform .18s ease,box-shadow .18s ease;
        }
        .ifqm-lp .logo-name:hover{
          transform:translateY(-1px);
          box-shadow:0 14px 30px -8px rgba(0,0,0,.46);
        }
        .ifqm-lp .logo-name img{height:30px;display:block;object-fit:contain}
        @media (max-width:640px){
          .ifqm-lp .logo-name img{height:24px}
          .ifqm-lp .logo-name{padding:4px 11px 4px 9px}
        }
        .ifqm-lp .nav-links{display:flex;gap:22px;margin-left:auto;font-size:13.5px;color:var(--text-muted);font-weight:500}
        .ifqm-lp .nav-links a:hover{color:var(--text)}
        .ifqm-lp .nav-cta{display:flex;align-items:center;gap:10px}

        /* ── buttons ──────────────────────────────────────────────────────── */
        .ifqm-lp .btn-lp{display:inline-flex;align-items:center;justify-content:center;gap:8px;
          border-radius:11px;font-weight:650;font-size:14px;cursor:pointer;border:1px solid transparent;
          padding:11px 18px;transition:filter .16s,transform .16s,box-shadow .16s,background .16s,border-color .16s;white-space:nowrap}
        .ifqm-lp .btn-lp:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
        .ifqm-lp .b-primary{background:var(--primary);color:var(--on-primary);position:relative;overflow:hidden}
        .ifqm-lp .b-primary:hover{filter:brightness(1.06);transform:translateY(-1px);box-shadow:0 12px 26px -8px var(--primary-glow)}
        /* A light sweep on hover, the one bit of showmanship on the page's one
           most-clicked element. Pure CSS: a skewed highlight sliding across on
           a transform transition, nothing looping or drawing attention when
           the button isn't being looked at. */
        .ifqm-lp .b-primary::after{content:'';position:absolute;top:0;left:-65%;width:45%;height:100%;
          background:linear-gradient(115deg,transparent,rgba(255,255,255,.5),transparent);
          transform:skewX(-18deg);transition:left .5s ease}
        .ifqm-lp .b-primary:hover::after{left:130%}
        @media (prefers-reduced-motion:reduce){.ifqm-lp .b-primary::after{display:none}}
        .ifqm-lp .b-ghost{background:var(--surface);color:var(--text);border-color:var(--border)}
        .ifqm-lp .b-ghost:hover{border-color:var(--border-strong);transform:translateY(-1px)}
        .ifqm-lp .b-sm{padding:8px 14px;font-size:13px;border-radius:10px}
        .ifqm-lp .b-lg{padding:14px 24px;font-size:15px;border-radius:12px}

        /* ── hero ─────────────────────────────────────────────────────────── */
        .ifqm-lp .hero{padding:74px 0 64px}
        .ifqm-lp .glow{position:absolute;pointer-events:none;z-index:0;filter:blur(12px)}
        .ifqm-lp .glow-a{top:-260px;left:58%;width:760px;height:900px;transform:translateX(-50%) rotate(-38deg);
          background:radial-gradient(50% 50% at 50% 50%,rgba(99,102,241,.13),transparent 78%)}
        .ifqm-lp .glow-b{top:-160px;left:20%;width:420px;height:820px;transform:translateX(-50%) rotate(-38deg);
          background:radial-gradient(50% 50% at 50% 50%,rgba(168,85,247,.10),transparent 78%)}
        .ifqm-lp .hero-grid{position:relative;z-index:1;display:grid;grid-template-columns:1.05fr .95fr;gap:52px;align-items:center}
        .ifqm-lp .hero-badge{display:inline-flex;align-items:center;gap:8px;padding:7px 14px 7px 11px;border-radius:999px;
          background:var(--primary-light);border:1px solid var(--primary-dim);color:var(--primary);
          font-size:12.5px;font-weight:700;letter-spacing:.01em}
        .ifqm-lp .hero-badge i{width:6px;height:6px;border-radius:50%;background:var(--success);flex:none;
          box-shadow:0 0 0 3px rgba(95,207,148,.22);animation:lp-pulse 2.2s ease-in-out infinite}
        .ifqm-lp h1{font-size:clamp(34px,4.6vw,53px);line-height:1.06;margin:20px 0 0;font-weight:820}
        .ifqm-lp h1 .em{background:linear-gradient(96deg,var(--primary),#a855f7);-webkit-background-clip:text;
          background-clip:text;color:transparent}
        .ifqm-lp .lede{font-size:17px;line-height:1.62;color:var(--subtext);margin-top:18px;max-width:37em}
        .ifqm-lp .hero-cta{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}
        .ifqm-lp .hero-note{margin-top:16px;font-size:12.5px;color:var(--text-muted)}
        .ifqm-lp .ticks{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
        .ifqm-lp .ticks span{display:inline-flex;align-items:center;gap:7px;font-size:12.8px;color:var(--subtext);
          background:rgba(255,255,255,.05);border:1px solid var(--border);border-radius:999px;
          padding:6px 13px 6px 10px;transition:border-color .18s,background .18s}
        .ifqm-lp .ticks span:hover{background:rgba(255,255,255,.08);border-color:var(--border-strong)}
        .ifqm-lp .ticks svg{color:var(--success)}

        /* ── hero pipeline mock ───────────────────────────────────────────── */
        .ifqm-lp .mock-wrap{position:relative}
        /* A soft two-tone glow behind the panel, so it reads as a raised object
           floating above the page rather than another flat card in a column. */
        .ifqm-lp .mock-wrap::before{content:'';position:absolute;inset:-22px;z-index:0;border-radius:30px;
          background:radial-gradient(60% 60% at 75% 15%,var(--primary-dim),transparent 72%);
          filter:blur(8px);opacity:.6}
        .ifqm-lp .mock-wrap::after{content:'';position:absolute;right:-18px;bottom:-22px;width:150px;height:150px;z-index:0;
          border-radius:50%;background:radial-gradient(circle,rgba(168,85,247,.28),transparent 72%);filter:blur(14px)}
        .ifqm-lp .mock{background:var(--surface);border:1px solid var(--border);border-radius:18px;
          box-shadow:0 26px 60px -30px rgba(12,14,20,.32);padding:16px;position:relative;z-index:1;overflow:hidden}
        /*
         * The panel header.
         *
         * It was three grey circles imitating a macOS title bar. That is a
         * decoration pretending to be a window: this is not a window, nothing
         * closes, and the pattern is on every template landing page there is.
         * A titled panel with a live indicator says the same thing - "this is
         * the product" - without the costume.
         */
        .ifqm-lp .mock-bar{display:flex;align-items:center;gap:8px;padding:0 2px 13px;
          border-bottom:1px solid var(--border);margin-bottom:13px}
        .ifqm-lp .mock-bar span{font-size:12px;color:var(--heading);font-weight:650}
        .ifqm-lp .mock-bar em{margin-left:auto;font-style:normal;display:inline-flex;align-items:center;gap:6px;
          font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--success)}
        .ifqm-lp .mock-bar em::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--success);
          box-shadow:0 0 0 3px rgba(95,207,148,.22);animation:lp-pulse 2.2s ease-in-out infinite}
        .ifqm-lp .lanes{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
        /* Equal columns with their content aligned to the top. A min-height
           alone let a lane with one card centre it against a lane with two,
           which read as a misalignment rather than as a difference in count. */
        .ifqm-lp .lane{background:var(--panel-bg);border:1px solid var(--border);border-radius:13px;padding:10px;
          min-height:186px;display:flex;flex-direction:column;align-content:flex-start}
        .ifqm-lp .lane .card-m:last-child{margin-bottom:0}
        .ifqm-lp .lane h4{font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--text-muted);
          margin:0 0 9px;font-weight:750;display:flex;align-items:center;gap:6px}
        .ifqm-lp .lane h4 i{width:6px;height:6px;border-radius:50%;display:block}
        .ifqm-lp .l1 i{background:var(--info)} .ifqm-lp .l2 i{background:var(--warning)} .ifqm-lp .l3 i{background:var(--success)}
        .ifqm-lp .card-m{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:9px 10px;
          margin-bottom:8px;box-shadow:0 2px 6px -3px rgba(12,14,20,.16)}
        .ifqm-lp .card-m b{display:block;font-size:11.5px;color:var(--heading);font-weight:650;line-height:1.35}
        .ifqm-lp .card-m u{display:block;text-decoration:none;font-size:10px;color:var(--subtle);margin-top:5px}
        .ifqm-lp .score{display:inline-flex;align-items:center;gap:5px;margin-top:7px;font-size:9.5px;font-weight:700;
          background:var(--primary-light);color:var(--primary);border-radius:999px;padding:2px 7px}
        /*
         * ── The card that used to walk the pipeline ───────────────────────
         *
         * It was translated across the three lanes on a loop to dramatise
         * "idea → review → done". It also kept its place in lane one and
         * landed ON TOP of whatever was already in the lanes it travelled to,
         * so the live page showed two headlines printed over each other in the
         * In-review column - the first thing anybody saw.
         *
         * Removed rather than repaired. Making it dodge the other cards needs
         * absolute positioning and hand-tuned offsets that break at every
         * width, and it was buying an animation nobody asked for on the one
         * screen that has to load fast and read clearly on a phone. The three
         * lanes say the same thing standing still.
         */

        /* ── generic section furniture ────────────────────────────────────── */
        .ifqm-lp .sec{padding:72px 0}
        .ifqm-lp .sec.alt{background:var(--surface);border-top:1px solid var(--border);border-bottom:1px solid var(--border)}
        /* A faint dot grid, faded at both edges, so the alternating section
           reads as a distinct surface rather than only a flat colour swap. */
        .ifqm-lp .sec.alt::before{content:'';position:absolute;inset:0;z-index:0;pointer-events:none;
          background-image:radial-gradient(rgba(255,255,255,.06) 1px,transparent 1px);background-size:24px 24px;
          -webkit-mask-image:linear-gradient(180deg,transparent,#000 12%,#000 88%,transparent);
          mask-image:linear-gradient(180deg,transparent,#000 12%,#000 88%,transparent)}
        .ifqm-lp .sec.alt .wrap{position:relative;z-index:1}
        .ifqm-lp .kicker{font-size:12px;font-weight:750;letter-spacing:.1em;text-transform:uppercase;color:var(--primary)}
        .ifqm-lp h2{font-size:clamp(25px,3vw,35px);line-height:1.16;margin-top:11px;font-weight:800}
        .ifqm-lp .sec-sub{font-size:15.5px;color:var(--text-muted);margin-top:13px;max-width:60ch;line-height:1.62}
        .ifqm-lp .head-c{text-align:center}
        .ifqm-lp .head-c .sec-sub{margin-left:auto;margin-right:auto}

        /* A thin gradient bar that wipes in on hover, shared by all three card
           kinds below - one consistent "this is interactive" tell instead of
           three different hover treatments. */
        .ifqm-lp .prob,.ifqm-lp .step,.ifqm-lp .feat{position:relative;overflow:hidden}
        .ifqm-lp .prob::before,.ifqm-lp .step::before,.ifqm-lp .feat::before{
          content:'';position:absolute;top:0;left:0;right:0;height:3px;
          background:linear-gradient(90deg,var(--primary),#a855f7);
          transform:scaleX(0);transform-origin:left;transition:transform .25s ease}
        .ifqm-lp .prob:hover::before,.ifqm-lp .step:hover::before,.ifqm-lp .feat:hover::before{transform:scaleX(1)}

        /* ── problem cards ────────────────────────────────────────────────── */
        .ifqm-lp .grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(258px,1fr));gap:18px;margin-top:38px}
        .ifqm-lp .prob{background:var(--surface);border:1px solid var(--border);border-radius:15px;padding:22px;
          transition:transform .18s,box-shadow .18s,border-color .18s}
        .ifqm-lp .prob:hover{transform:translateY(-3px);border-color:var(--border-strong);box-shadow:0 18px 38px -24px rgba(12,14,20,.4)}
        .ifqm-lp .sec.alt .prob{background:var(--panel-bg)}
        .ifqm-lp .prob .x{font-size:12px;font-weight:750;color:var(--danger);letter-spacing:.02em}
        .ifqm-lp .prob h3{font-size:16.5px;margin:9px 0 8px;font-weight:720}
        .ifqm-lp .prob p{font-size:13.8px;color:var(--text-muted);line-height:1.6}
        .ifqm-lp .prob .fix{margin-top:13px;padding-top:13px;border-top:1px dashed var(--border);
          font-size:13.3px;color:var(--subtext);display:flex;gap:8px}
        .ifqm-lp .prob .fix b{color:var(--success);font-weight:700;flex:none}

        /* ── steps ────────────────────────────────────────────────────────── */
        .ifqm-lp .steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(212px,1fr));gap:16px;margin-top:40px;counter-reset:s}
        .ifqm-lp .step{padding:22px 18px;background:var(--surface);border:1px solid var(--border);border-radius:15px;
          transition:transform .18s,box-shadow .18s,border-color .18s}
        .ifqm-lp .step:hover{transform:translateY(-3px);border-color:var(--border-strong);box-shadow:0 18px 38px -24px rgba(12,14,20,.4)}
        .ifqm-lp .sec.alt .step{background:var(--panel-bg)}
        .ifqm-lp .step .n{width:31px;height:31px;border-radius:9px;background:var(--primary-light);color:var(--primary);
          display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px}
        .ifqm-lp .step h3{font-size:15.5px;margin:13px 0 7px;font-weight:720}
        .ifqm-lp .step p{font-size:13.4px;color:var(--text-muted);line-height:1.58}

        /* ── features ─────────────────────────────────────────────────────── */
        .ifqm-lp .feats{display:grid;grid-template-columns:repeat(auto-fit,minmax(268px,1fr));gap:16px;margin-top:40px}
        .ifqm-lp .feat{background:var(--surface);border:1px solid var(--border);border-radius:15px;padding:22px;
          transition:transform .18s,box-shadow .18s,border-color .18s}
        .ifqm-lp .feat:hover{transform:translateY(-3px);border-color:var(--border-strong);box-shadow:0 18px 38px -24px rgba(12,14,20,.4)}
        .ifqm-lp .sec.alt .feat{background:var(--panel-bg)}
        .ifqm-lp .feat .ic{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;
          background:linear-gradient(135deg,var(--primary),#a855f7);color:#fff;
          box-shadow:0 8px 18px -6px var(--primary-glow)}
        .ifqm-lp .feat h3{font-size:15.5px;margin:14px 0 7px;font-weight:720}
        .ifqm-lp .feat p{font-size:13.4px;color:var(--text-muted);line-height:1.6}

        /* ── estimator ────────────────────────────────────────────────────── */
        .ifqm-lp .calc{display:grid;grid-template-columns:1fr 1fr;gap:26px;margin-top:38px;background:var(--surface);
          border:1px solid var(--border);border-radius:18px;padding:26px;box-shadow:0 22px 50px -34px rgba(12,14,20,.34)}
        .ifqm-lp .sec.alt .calc{background:var(--panel-bg)}
        .ifqm-lp .calc-in{display:flex;flex-direction:column;gap:22px;justify-content:center}
        .ifqm-lp .calc-in label{display:block}
        .ifqm-lp .calc-in span{display:flex;justify-content:space-between;align-items:baseline;gap:12px;
          font-size:13.4px;color:var(--subtext);margin-bottom:10px}
        .ifqm-lp .calc-in b{font-size:15px;font-weight:750;color:var(--heading);font-variant-numeric:tabular-nums}
        .ifqm-lp .calc-in input[type=range]{width:100%;accent-color:var(--primary);cursor:pointer}
        .ifqm-lp .calc-out{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-content:start}
        .ifqm-lp .co{background:var(--panel-bg);border:1px solid var(--border);border-radius:13px;padding:16px}
        .ifqm-lp .sec.alt .co{background:var(--surface)}
        .ifqm-lp .co-n{display:block;font-size:26px;font-weight:820;color:var(--heading);font-variant-numeric:tabular-nums;letter-spacing:-.03em}
        .ifqm-lp .co-l{display:block;font-size:12px;color:var(--text-muted);margin-top:5px;line-height:1.45}
        .ifqm-lp .hero-n{grid-column:1/-1;background:var(--primary-light);border-color:var(--primary-dim)}
        .ifqm-lp .hero-n .co-n{color:var(--primary);font-size:32px}
        .ifqm-lp .calc-note{grid-column:1/-1;font-size:11.8px;color:var(--subtle);line-height:1.55}

        /* ── security strip ───────────────────────────────────────────────── */
        .ifqm-lp .sec-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin-top:32px}
        .ifqm-lp .sl{display:flex;gap:11px;font-size:13.5px;color:var(--subtext);line-height:1.55}
        .ifqm-lp .sl svg{color:var(--primary);flex:none;margin-top:2px}
        .ifqm-lp .sl b{display:block;color:var(--heading);font-weight:700;font-size:13.8px;margin-bottom:3px}

        /* ── faq ──────────────────────────────────────────────────────────── */
        .ifqm-lp .faq{margin-top:34px;display:flex;flex-direction:column;gap:10px;max-width:790px}
        .ifqm-lp details{background:var(--surface);border:1px solid var(--border);border-radius:13px;padding:0 18px;
          transition:border-color .2s,background .2s}
        .ifqm-lp details:hover{border-color:var(--border-strong)}
        .ifqm-lp details[open]{border-color:var(--primary-dim)}
        .ifqm-lp .sec.alt details{background:var(--panel-bg)}
        .ifqm-lp summary{cursor:pointer;list-style:none;padding:16px 0;font-size:14.6px;font-weight:650;color:var(--heading);
          display:flex;justify-content:space-between;align-items:center;gap:16px}
        .ifqm-lp summary::-webkit-details-marker{display:none}
        /* A rotating + rather than a swap to − - the same glyph turning into a
           close mark reads as one continuous motion instead of a content jump. */
        .ifqm-lp summary::after{content:'+';font-size:20px;font-weight:400;color:var(--text-muted);flex:none;line-height:1;
          display:inline-block;transition:transform .25s ease,color .25s ease}
        .ifqm-lp summary:hover::after{color:var(--primary)}
        .ifqm-lp details[open] summary::after{transform:rotate(45deg);color:var(--primary)}
        .ifqm-lp details p{padding:0 0 17px;font-size:13.8px;color:var(--text-muted);line-height:1.68;max-width:70ch}

        /* ── final cta ────────────────────────────────────────────────────── */
        .ifqm-lp .cta{background:linear-gradient(135deg,var(--primary),#7c3aed);border-radius:22px;padding:52px 40px;
          text-align:center;position:relative;overflow:hidden}
        /* Two soft blobs so the band has depth rather than reading as a flat
           gradient fill - clipped by the band's own overflow:hidden, and kept
           behind the real content with an explicit z-index. Coloured from the
           page's own tokens so they stay right under the brand override below
           rather than needing their own navy-specific redeclaration. */
        .ifqm-lp .cta::before{content:'';position:absolute;top:-90px;right:-60px;width:280px;height:280px;z-index:0;
          border-radius:50%;background:radial-gradient(circle,var(--primary-dim),transparent 70%);filter:blur(10px)}
        .ifqm-lp .cta::after{content:'';position:absolute;bottom:-110px;left:-70px;width:260px;height:260px;z-index:0;
          border-radius:50%;background:radial-gradient(circle,rgba(90,140,210,.28),transparent 70%);filter:blur(10px)}
        .ifqm-lp .cta > *{position:relative;z-index:1}
        .ifqm-lp .cta h2{color:#fff;max-width:19ch;margin:0 auto}
        .ifqm-lp .cta p{color:rgba(255,255,255,.9);font-size:15.5px;margin:15px auto 0;max-width:56ch;line-height:1.6}
        .ifqm-lp .cta .row{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:28px}
        .ifqm-lp .cta .b-white{background:#fff;color:var(--primary)}
        .ifqm-lp .cta .b-white:hover{filter:brightness(.97);transform:translateY(-1px)}
        .ifqm-lp .cta .b-line{background:transparent;color:#fff;border-color:rgba(255,255,255,.5)}
        .ifqm-lp .cta .b-line:hover{background:rgba(255,255,255,.12)}
        .ifqm-lp .cta small{display:block;margin-top:18px;color:rgba(255,255,255,.78);font-size:12.5px}

        /* ── footer ───────────────────────────────────────────────────────── */
        .ifqm-lp footer{border-top:1px solid var(--border);margin-top:72px;padding:30px 0 40px}
        .ifqm-lp .foot{display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between;
          font-size:12.5px;color:var(--subtle)}
        .ifqm-lp .foot a:hover{color:var(--text)}

        /* ── responsive ───────────────────────────────────────────────────── */
        @media (max-width:900px){
          .ifqm-lp .hero-grid{grid-template-columns:1fr;gap:40px}
          .ifqm-lp .calc{grid-template-columns:1fr;padding:20px}
          .ifqm-lp .nav-links{display:none}
        }
        @media (max-width:560px){
          .ifqm-lp .hero{padding:48px 0 44px}
          .ifqm-lp .sec{padding:54px 0}
          .ifqm-lp .cta{padding:38px 22px}
          .ifqm-lp .calc-out{grid-template-columns:1fr}
          /* One button in the bar; the hero underneath already carries "Start free". */
          .ifqm-lp .nav-cta{margin-left:auto;gap:6px}
          .ifqm-lp .nav-cta .b-primary{display:none}
          /* Three pipeline lanes at 390px were three unreadable slivers. */
          .ifqm-lp .lanes{grid-template-columns:1fr;gap:8px}
          .ifqm-lp .lane{min-height:0}
          /* The hero glows are 700-1100px wide by design; they must never widen the page. */
          .ifqm-lp .hero,.ifqm-lp{overflow-x:hidden}
        }

        /* ── Brand overrides ───────────────────────────────────────────────
           These come LAST on purpose. The token block at the top of this sheet
           works from anywhere, because a custom property is resolved where it
           is used. These are ordinary declarations competing with rules of the
           same specificity further up, so the only thing that decides them is
           document order. Put them next to the tokens and they lose. */
        /*
         * Sizes.
         *
         * The headline ran to 62px at 5.4vw, which on a laptop filled four
         * lines and left the hero shouting one sentence. Oversized display type
         * is the loudest tell of a page nobody edited: it reads as a template
         * rather than as a company that has something specific to say.
         *
         * 46px is the top of the range business software actually ships at, and
         * light-on-dark still needs the compensation the previous note
         * describes - so the weight stays up rather than the size.
         */
        .ifqm-lp h1{font-size:clamp(32px,3.6vw,46px);line-height:1.14;font-weight:760;letter-spacing:-.018em;margin:0}
        .ifqm-lp .lede{font-size:17px;line-height:1.68}
        .ifqm-lp .nav-links{font-size:14.5px}
        .ifqm-lp h2{font-size:clamp(24px,2.6vw,32px);font-weight:720;letter-spacing:-.012em}

        /*
         * The headline's emphasis.
         *
         * A flat gold word, not gradient-clipped text. The gradient was two
         * golds a shade apart, so it cost a paint trick and a transparent
         * fallback to produce something indistinguishable from one colour -
         * and background-clip:text drops to invisible wherever it is not
         * supported, which is a poor trade for an effect nobody can see.
         */
        .ifqm-lp h1 .em{
          color:#d9bd82;
          /* The rule further up still sets a gradient and clips it to the
             glyphs. With an opaque colour on top that paint does nothing but
             cost a compositing pass, so it is cancelled here rather than left
             running invisibly. */
          background:none;-webkit-background-clip:border-box;background-clip:border-box;
        }

        /*
         * The two glows behind the hero, turned down.
         *
         * Big soft coloured blobs behind a headline are the other half of the
         * template look, and at .16/.20 these were doing most of the visual
         * work in the hero. Kept, because a flat navy field is dead, but taken
         * to the level where they read as depth rather than as decoration.
         */
        .ifqm-lp .glow-a{background:radial-gradient(50% 50% at 50% 50%,rgba(201,169,97,.07),transparent 72%)}
        .ifqm-lp .glow-b{background:radial-gradient(50% 50% at 50% 50%,rgba(90,140,210,.09),transparent 72%)}

        /* The secondary button was a light surface with light text - invisible
           on both counts once the surface went dark. Outlined instead. */
        .ifqm-lp .b-ghost{background:rgba(255,255,255,.06);color:var(--heading);border-color:var(--border-strong)}
        .ifqm-lp .b-ghost:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.4)}

        /* The lockup's own navy sits close to this background, so it gets a
           faint edge to stay a distinct object rather than a floating wordmark. */
        .ifqm-lp .logo img{box-shadow:0 6px 20px rgba(0,0,0,.35);
          outline:1px solid rgba(255,255,255,.10);outline-offset:-1px}

        /*
         * The closing call-to-action band.
         *
         * It was a white-on-indigo panel: an indigo-to-purple gradient, white
         * heading, and a white button with --primary text. Swapping --primary
         * to gold broke all three at once - the gradient ran gold into purple,
         * the white heading sat on gold at roughly 1.9:1, and the white button
         * had gold text on it at about the same. Contrast that low is not a
         * matter of taste; it is unreadable in daylight on a phone, which is
         * where this button gets pressed.
         *
         * So the band becomes what it should be on this palette: a deeper navy
         * panel, edged in gold, with the gold saved for the one button that
         * matters. White type stays - it was always right, just on the wrong
         * ground.
         */
        .ifqm-lp .cta{
          background:linear-gradient(135deg,#0e2c53 0%,#164079 100%);
          border:1px solid var(--primary-dim);
          box-shadow:0 24px 60px -30px rgba(0,0,0,.7);
        }
        .ifqm-lp .cta h2{color:#fff}
        .ifqm-lp .cta p{color:rgba(255,255,255,.86)}
        /* The one gold thing in the band, so it is the thing you see. */
        .ifqm-lp .cta .b-white{background:var(--primary);color:var(--on-primary)}
        .ifqm-lp .cta .b-white:hover{filter:brightness(1.07)}
        .ifqm-lp .cta .b-line{color:#fff;border-color:rgba(255,255,255,.45)}
        .ifqm-lp .cta small{color:rgba(255,255,255,.74)}
      `}</style>

      {/* NAV */}
      <nav className={`nav${scrolled ? ' on' : ''}`}>
        <div className="nav-in">
          {/* Kalpion is the sole mark in the nav now - the IFQM lockup used to sit beside
              it, linking out to ifqm.org.in, but the product's own brand is the one
              identity this page leads with. */}
          <div className="logo">
            <Link to="/" className="logo-name">
              <img src="/assets/kalpion-logo.png" alt="Kalpion" />
            </Link>
          </div>
          <div className="nav-links">
            <a href="#problem">Why</a>
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#value">Value</a>
            <a href="#faq">FAQ</a>
          </div>
          <div className="nav-cta">
            <Link to="/login" className="btn-lp b-ghost b-sm">Sign in</Link>
            <Link to="/signup" className="btn-lp b-primary b-sm">Get started</Link>
          </div>
        </div>
      </nav>

      {/* HERO */}
      <section className="hero">
        <div className="glow glow-a" aria-hidden="true" />
        <div className="glow glow-b" aria-hidden="true" />
        <div className="wrap hero-grid">
          <div className="rv in">
            <span className="hero-badge"><i aria-hidden="true" /> Built for Indian MSMEs</span>
            <h1>The best ideas in your business are already <span className="em">inside your team.</span></h1>
            <p className="lede">
              Your operators already know what wastes an hour. Kalpion gives them one place
              to say so - and gives you a scored, routed, tracked pipeline instead of a
              dusty suggestion box.
            </p>
            <div className="hero-cta">
              <Link to="/signup" className="btn-lp b-primary b-lg">Start free <IcoArrow /></Link>
              <Link to="/login" className="btn-lp b-ghost b-lg">Sign in to your workspace</Link>
            </div>
            <div className="ticks">
              <span><Ico size={15} d={<path d="m5 12 5 5L20 7" />} /> No IT team needed</span>
              <span><Ico size={15} d={<path d="m5 12 5 5L20 7" />} /> Works on any phone</span>
              <span><Ico size={15} d={<path d="m5 12 5 5L20 7" />} /> 7 Indian languages</span>
            </div>
            <p className="hero-note">Free while in preview - no card, no commitment.</p>
          </div>

          <div className="rv in mock-wrap">
            <div className="mock" aria-hidden="true">
              <div className="mock-bar"><span>Idea pipeline</span><em>Live</em></div>
              <div className="lanes">
                <div className="lane l1">
                  <h4><i />Submitted</h4>
                  <div className="card-m">
                    <b>Cut die-change time with a pre-staged trolley</b>
                    <span className="score"><IcoSpark />Score 82</span>
                    <u>Ravi · Production</u>
                  </div>
                  <div className="card-m"><b>Reuse packing cartons for internal transfers</b><u>Sunita · Stores</u></div>
                </div>
                <div className="lane l2">
                  <h4><i />In review</h4>
                  <div className="card-m"><b>Second QR scan point at dispatch</b><u>Supervisor · 2 of 3 approvals</u></div>
                </div>
                <div className="lane l3">
                  <h4><i />Implemented</h4>
                  <div className="card-m"><b>Shift-handover checklist on the floor</b><u>Saved 40 min/day</u></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PROBLEM */}
      <section className="sec alt" id="problem">
        <div className="wrap">
          <div className="head-c rv">
            <span className="kicker">Why suggestion boxes die</span>
            <h2>You didn't have an idea problem. You had a follow-up problem.</h2>
            <p className="sec-sub">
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
              <p className="fix"><b>Fixed</b> Every idea has a status the submitter can see, with the reviewer and the clock on it.</p>
            </div>
            <div className="prob rv">
              <span className="x">The pile problem</span>
              <h3>Everything lands on one desk</h3>
              <p>Fifty suggestions arrive unsorted - half duplicates, half impossible - so none get read properly.</p>
              <p className="fix"><b>Fixed</b> Ideas are scored, deduplicated on entry, and routed to whoever should actually decide.</p>
            </div>
            <div className="prob rv">
              <span className="x">The proof problem</span>
              <h3>No one can show it worked</h3>
              <p>Improvements happen, but nothing links them back to the idea - so the programme feels like goodwill, not results.</p>
              <p className="fix"><b>Fixed</b> Implementation and savings are tracked per idea, with an audit trail and exportable reports.</p>
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="sec" id="how">
        <div className="wrap">
          <div className="head-c rv">
            <span className="kicker">How it works</span>
            <h2>Four steps, and only one of them is yours</h2>
            <p className="sec-sub">
              You set the rules once; the platform runs the loop, and nobody has to chase it.
            </p>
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

      {/* FEATURES */}
      <section className="sec alt" id="features">
        <div className="wrap">
          <div className="head-c rv">
            <span className="kicker">What you get</span>
            <h2>Everything the programme needs, nothing you have to maintain</h2>
            <p className="sec-sub">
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
            <p className="sec-sub">
              Move the sliders to your own numbers - no industry averages, no borrowed case studies.
            </p>
          </div>
          <div className="rv"><Estimator /></div>
        </div>
      </section>

      {/* TRUST */}
      <section className="sec alt">
        <div className="wrap">
          <div className="rv">
            <span className="kicker">Built to be handed over</span>
            <h2>Safe enough for HR data, simple enough for a 30-person firm</h2>
            <p className="sec-sub">
              No systems administrator needed, and no trusting a vendor with your staff
              list on faith.
            </p>
          </div>
          <div className="sec-list">
            <div className="sl rv"><IcoShield /><span><b>Separate database per organisation</b>Your data is never in a shared table with another company's.</span></div>
            <div className="sl rv"><IcoUsers /><span><b>Roles that match a real org</b>Employee, reviewer, admin, super admin - people see what their job needs, nothing else.</span></div>
            <div className="sl rv"><IcoClip /><span><b>Append-only audit log</b>Every status change recorded with who and when - useful for ISO and quality audits.</span></div>
            <div className="sl rv"><IcoGlobe /><span><b>Nothing to install</b>Runs in the browser your team already has. No app store, no rollout project.</span></div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="sec" id="faq">
        <div className="wrap">
          <div className="rv">
            <span className="kicker">Straight answers</span>
            <h2>Questions we get asked first</h2>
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
              <Link to="/signup" className="btn-lp b-white b-lg">Create your workspace <IcoArrow /></Link>
              <Link to="/login" className="btn-lp b-line b-lg">I already have an account</Link>
            </div>
            <small>Free while in preview · No credit card · Export your data whenever you like</small>
          </div>
        </div>
      </section>

      <footer>
        <div className="wrap foot">
          <span>© {new Date().getFullYear()} Kalpion · a product of IFQM</span>
          <nav aria-label="Footer" style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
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
