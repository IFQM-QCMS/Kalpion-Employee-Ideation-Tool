import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { ideasApi, challengesApi, uploadApi, usersApi, categoriesApi, errorMessage } from '../services/api';
import { translateStatus, translateImpact, translateArea } from '../utils/helpers';
import InfoDot from '../components/InfoDot';
import { loadOrgSettings, numSetting } from '../utils/orgSettings';

// What uploadService accepts. Kept in step with ALLOWED_EXT there; the server remains the
// authority, this only saves the author from finding out after the fact.
const ALLOWED_UPLOAD_EXT = ['pdf','png','jpg','jpeg','gif','xlsx','xls','csv','docx','doc'];
// The file picker offers exactly the same list, so nothing the server accepts is hidden and
// nothing it refuses is offered.
const ACCEPT = ALLOWED_UPLOAD_EXT.map((e) => '.' + e).join(',');
const TITLE_MAX = 255;
const SITUATION_MIN = 20;
// The API refuses any text field longer than this.
const TEXT_MAX = 10000;
// Which wizard field each attachment section belongs to.
const SECTION_LABEL_KEYS = {
  situation: 'form.attach_situation', solution: 'form.attach_solution',
  support: 'form.attach_support', benefits: 'form.attach_benefits',
};

const IMPACT_LEVELS = ['Low','Medium','High','Critical'];
const FEASIBILITY_LEVELS = ['Low','Medium','High'];

// MOM §14.5 - feasibility is colour-coded, because "Low" in plain text next to nine other
// plain-text fields is not something a reviewer scanning a list notices.
const FEASIBILITY_TONE = {
  Low:    { bg:'var(--danger-light)',  fg:'var(--danger)'  },
  Medium: { bg:'var(--warning-light)', fg:'var(--warning)' },
  High:   { bg:'var(--success-light)', fg:'var(--success)' },
};

// MOM §14.5 - Time Required, three fixed bands. Keys match the backend enum.
const TIME_REQUIRED = [
  ['lt_3m', 'form.time_lt3'],
  ['3_6m',  'form.time_3_6'],
  ['6_12m', 'form.time_6_12'],
];

// MOM §14.6 - solution category tags.
const SOLUTION_TAGS = [
  ['process_improvement', 'form.tag_process'],
  ['quality',            'form.tag_quality'],
  ['cost',               'form.tag_cost'],
  ['delivery',           'form.tag_delivery'],
];

// Categories are per-organisation rows now, not a constant compiled into this bundle.
// Shown only until the organisation's own list loads, so it matches the seed in
// backend/schema/tenant_schema.sql.
const FALLBACK_CATEGORIES = [
  'Safety', 'Quality', 'Productivity', 'Delivery', 'Cost Reduction',
  'Waste Reduction', 'Innovation', 'Simplification', 'Sustenance', 'Infrastructure',
];

/*
 * Required-field marker. The asterisk used to be a plain character in the label text, the
 * same weight and colour as the label itself, so it read as punctuation rather than an
 * instruction - people reached the validation error before they noticed which fields were
 * mandatory.
 */
const Req = () => (
  <span aria-hidden="true" style={{ color:'var(--danger)',fontWeight:800,marginLeft:2 }}>*</span>
);

export default function SubmitPage() {
  const { user, refreshUser } = useAuth();
  const { t }         = useLang();
  const { showToast } = useToast();
  const navigate      = useNavigate();
  const [params]      = useSearchParams();

  const [step,    setStep]    = useState(1);
  const [draftId, setDraftId] = useState(null);
  // An idea an approver sent back for changes: the form opens on it, and the reviewer's
  // request stays in view while the author works.
  const [returned, setReturned] = useState(null);

  // Step 1 fields
  const [title,     setTitle]     = useState('');
  const [situation, setSituation] = useState('');
  const [dupWarning, setDupWarning] = useState([]);

  // Step 2 fields
  const [solution,    setSolution]    = useState('');
  const [tangible,    setTangible]    = useState('');
  const [intangible,  setIntangible]  = useState('');
  const [impactAreas, setImpactAreas] = useState([]);
  const [impactLevel, setImpactLevel] = useState('Medium');
  const [categories,  setCategories]  = useState(FALLBACK_CATEGORIES);

  // Step 3 business case
  const [investment,   setInvestment]   = useState('');
  const [feasibility,  setFeasibility]  = useState('');
  const [timeRequired, setTimeRequired] = useState('');
  const [solutionTags, setSolutionTags] = useState([]);
  const [implDuration, setImplDuration] = useState('');
  const [benefits,     setBenefits]     = useState('');
  const [support,      setSupport]      = useState('');

  // Step 4 files
  const [fileSit, setFileSit] = useState(null);
  const [fileSol, setFileSol] = useState(null);
  // Attached under the Support Required field on the business-case step.
  const [fileSup, setFileSup] = useState(null);
  // Attached under the Benefits Expected field on the business-case step.
  const [fileBen, setFileBen] = useState(null);

  // Step 5 co-suggesters - a dynamic list; add as many colleagues as needed.
  const [coSuggesters, setCoSuggesters] = useState([]); // [{ id, label }]
  const [coQuery, setCoQuery] = useState('');
  const [coResults, setCoResults] = useState([]);

  // Step 6 options Anyone may mark their own idea as worth a patent check.
  const [patentable, setPatentable] = useState(false);
  // Expected implementation date (business-case step). Sent as YYYY-MM-DD or not at all.
  const [expectedDate, setExpectedDate] = useState('');
  // Files already stored against this draft - loaded when a draft is reopened and refreshed
  // after every save, so reopening a draft never looks like the attachments were lost.
  const [existingAtt, setExistingAtt] = useState([]);

  // The attachment ceiling belongs to the organisation, so the note under the file box has
  // to come from their settings rather than from a fixed string.
  const [maxFileMb, setMaxFileMb] = useState(10);
  // Each organisation may opt into the Business Case and Co-Suggesters steps for itself -
  // both off by default, so the wizard runs four steps until an admin switches either one on.
  const [bcEnabled, setBcEnabled] = useState(false);
  const [coEnabled, setCoEnabled] = useState(false);
  // Challenges can be switched off for the whole organisation; the API then refuses a link.
  const [chEnabled, setChEnabled] = useState(true);
  useEffect(() => {
    let cancelled = false;
    loadOrgSettings().then((cfg) => {
      if (cancelled) return;
      setMaxFileMb(numSetting(cfg, 'max_file_mb', 10));
      setBcEnabled(cfg.business_case_enabled === '1');
      setCoEnabled(cfg.co_suggesters_enabled === '1');
      setChEnabled(cfg.challenges_enabled !== '0');
    });
    return () => { cancelled = true; };
  }, []);

  // The wizard's own steps, in order - shrinking when this organisation has switched one off.
  // Situation and Solution never move: they are always the first two.
  const steps = [
    'situation', 'solution',
    ...(bcEnabled ? ['business_case'] : []),
    'attachments',
    ...(coEnabled ? ['co_suggesters'] : []),
    'review',
  ];
  // A step disabled mid-wizard (the settings load resolving late, or an admin switching it off
  // in another tab) must not strand the wizard on a page position that no longer exists.
  useEffect(() => { setStep((s) => Math.min(s, steps.length)); /* eslint-disable-next-line */ }, [steps.length]);

  // Refuse an oversized file here, where the person can still pick another one, rather than
  // letting them finish the form and fail on upload.
  function pickFile(setter) {
    return (e) => {
      const f = e.target.files?.[0] || null;
      if (f && f.size > maxFileMb * 1024 * 1024) {
        showToast(t('form.attach_too_big', {
          name: f.name, size: (f.size / 1048576).toFixed(1), mb: maxFileMb,
        }), 'danger');
        e.target.value = '';
        setter(null);
        return;
      }
      /*
       * The same courtesy for the type as for the size. The server refuses a disallowed type
       * anyway, but that happened after the idea had been submitted and the answer was thrown
       * away, so the author was congratulated on a submission whose attachment had silently
       * not attached - discoverable only by reopening the idea and finding "No attachments".
       */
      if (f) {
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        if (!ALLOWED_UPLOAD_EXT.includes(ext)) {
          showToast(t('form.attach_bad_type', {
            name: f.name, types: ALLOWED_UPLOAD_EXT.join(', '),
          }), 'danger');
          e.target.value = '';
          setter(null);
          return;
        }
      }
      setter(f);
    };
  }
  const [challengeId,  setChallengeId]  = useState('');
  const [challenges,   setChallenges]   = useState([]);

  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  // A second click while the first request is still in flight must not create a second idea.
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const dupTimerRef = useRef(null);
  const searchTimers = useRef({});

  useEffect(() => { loadChallenges(); loadCategories(); }, []);

  // /submit?edit=<id> opens an existing draft of the signed-in person - the way back in for an
  // idea that was sent back for improvement.
  useEffect(() => {
    const editId = Number(params.get('edit')) || 0;
    if (!editId) return;
    let cancelled = false;
    ideasApi.get(editId).then((res) => {
      if (cancelled || !res.data?.success) return;
      const i = res.data.idea;
      if (!i || Number(i.submitter_id) !== Number(user?.id) || i.status !== 'Draft') {
        showToast(t('idea.edit_not_draft'), 'danger');
        return;
      }
      setDraftId(i.id);
      setTitle(i.title || '');
      setSituation(i.present_situation || '');
      setSolution(i.proposed_solution || '');
      setTangible(i.tangible_benefit || '');
      setIntangible(i.intangible_benefit || '');
      setImpactAreas(String(i.impact_areas || '').split(',').map((x) => x.trim()).filter(Boolean));
      setImpactLevel(i.impact_level || 'Medium');
      setInvestment(i.investment_required ?? '');
      setFeasibility(i.feasibility || '');
      setTimeRequired(i.time_required || '');
      setSolutionTags(String(i.solution_tags || '').split(',').map((x) => x.trim()).filter(Boolean));
      setImplDuration(i.implementation_duration || '');
      setBenefits(i.benefits_expected || '');
      setSupport(i.support_required || '');
      setCoSuggesters((i.co_suggesters || []).map((c) => ({ id: c.id, label: c.name || c.label || `#${c.id}` })));
      setPatentable(!!Number(i.patentable_flag));
      setExpectedDate(i.expected_implementation_date ? String(i.expected_implementation_date).slice(0, 10) : '');
      setExistingAtt(Array.isArray(i.attachments) ? i.attachments : []);
      setChallengeId(i.challenge_id ? String(i.challenge_id) : '');
      setReturned(i.returned_at ? {
        by: i.returned_by_name || '', stage: i.returned_stage_label || i.returned_stage || '',
        reason: i.return_reason || '',
      } : null);
    }).catch((e) => showToast(errorMessage(e, t('msg.server_error')), 'danger'));
    return () => { cancelled = true; };
  }, [params]);

  async function loadChallenges() {
    try {
      const res = await challengesApi.list();
      if (res.data.success) {
        // A challenge whose deadline has passed is closed, whatever its status column says.
        const today = new Date().toISOString().slice(0, 10);
        const open = (res.data.challenges || []).filter(c => c.status === 'active'
          && (!c.deadline || String(c.deadline).slice(0, 10) >= today));
        setChallenges(open);
        // Arrived from a challenge's "Submit an idea" button: that challenge is pre-selected.
        const wanted = params.get('challenge');
        if (wanted && open.some(c => String(c.id) === wanted)) setChallengeId(wanted);
      }
    } catch {}
  }

  // An organisation that has deleted every category cannot happen (the API refuses the last
  // delete), but an empty response still falls back rather than rendering a step with no
  // choices on it.
  async function loadCategories() {
    try {
      const res = await categoriesApi.list();
      const names = (res.data.categories || []).map(c => c.name).filter(Boolean);
      if (names.length) setCategories(names);
    } catch {}
  }

  async function checkDuplicate(titleVal) {
    clearTimeout(dupTimerRef.current);
    if (titleVal.length < 8) { setDupWarning([]); return; }
    dupTimerRef.current = setTimeout(async () => {
      try {
        const res = await ideasApi.checkDuplicate({ title: titleVal });
        setDupWarning(res.data.duplicates || []);
      } catch {}
    }, 600);
  }

  function searchCoSuggesters(query) {
    clearTimeout(searchTimers.current.co);
    if (query.length < 2) { setCoResults([]); return; }
    searchTimers.current.co = setTimeout(async () => {
      try {
        const res = await usersApi.list({ q: query });
        // Hide the submitter and anyone already added.
        const chosen = new Set(coSuggesters.map(c => c.id));
        setCoResults((res.data.users || []).filter(u => u.id !== user?.id && !chosen.has(u.id)));
      } catch {}
    }, 300);
  }

  function addCoSuggester(u) {
    setCoSuggesters(prev => prev.some(c => c.id === u.id) ? prev : [...prev, { id: u.id, label: `${u.name} (${u.employee_id})` }]);
    setCoQuery(''); setCoResults([]);
  }
  function removeCoSuggester(id) {
    setCoSuggesters(prev => prev.filter(c => c.id !== id));
  }

  function toggleImpact(area) {
    setImpactAreas(prev => prev.includes(area) ? prev.filter(a=>a!==area) : [...prev, area]);
  }

  function validateStep() {
    if (step === 1) {
      if (!title.trim()) { setError(t('form.err_title')); return false; }
      if (title.trim().length > TITLE_MAX) { setError(t('form.err_title_long', { max: TITLE_MAX })); return false; }
      if (situation.trim().length < SITUATION_MIN) {
        setError(t('form.err_situation_min', { min: SITUATION_MIN, n: situation.trim().length })); return false;
      }
    }
    if (step === 2 && !solution.trim()) {
      setError(t('msg.fill_solution')); return false;
    }
    setError('');
    return true;
  }

  function goStep(n) {
    if (n > step && !validateStep()) return;
    setStep(n);
    setError('');
  }

  function buildPayload() {
    return {
      title,
      present_situation:  situation,
      proposed_solution:  solution,
      impact_areas:       impactAreas.join(','),
      impact_level:       impactLevel,
      tangible_benefit:   tangible,
      intangible_benefit: intangible,
      // Business case - all optional; blanks are stored as NULL server-side.
      investment_required:          investment,
      feasibility:                  feasibility,
      implementation_duration:      implDuration,
      expected_implementation_date: expectedDate || '',
      time_required:                timeRequired,
      solution_tags:                solutionTags,
      benefits_expected:            benefits,
      support_required:             support,
      // Full co-suggester list (backend also mirrors the first two into the legacy columns for
      // older read paths).
      co_suggester_ids:   coSuggesters.map(c => c.id),
      // §14.8: always identified. Existing anonymous ideas are untouched.
      is_anonymous:       0,
      patentable_flag:    patentable,
      challenge_id:       (chEnabled && challengeId) || null,
    };
  }

  async function refreshAttachments(ideaId) {
    try {
      const res = await ideasApi.get(ideaId);
      if (res.data?.success) setExistingAtt(res.data.idea?.attachments || []);
    } catch { /* the list is a courtesy; the files themselves are stored */ }
  }

  /** Upload the picked files and clear them from the form once stored, so they are not sent twice. */
  async function uploadAndClear(ideaId) {
    const failed = await uploadFiles(ideaId);
    if (!failed.length) { setFileSit(null); setFileSol(null); setFileSup(null); setFileBen(null); }
    return failed;
  }

  async function handleSaveDraft() {
    if (busyRef.current) return;
    if (!title.trim()) { setError(t('form.err_title')); setStep(1); return; }
    busyRef.current = true; setSavingDraft(true); setError('');
    const body = { ...buildPayload(), id: draftId };
    try {
      const res = await ideasApi.saveDraft(body);
      if (res.data.success) {
        const id = res.data.idea_id;
        setDraftId(id);
        // Attachments used to be uploaded only on Submit, so a draft saved with files lost them.
        const failed = await uploadAndClear(id);
        if (failed.length) showToast(t('form.attach_failed', { names: failed.join(', ') }), 'warning');
        await refreshAttachments(id);
        showToast(`${t('msg.draft_prefix')} ${res.data.idea_code}`, 'success');
      } else {
        showToast(res.data.error || t('msg.draft_failed'), 'danger');
      }
    } catch (e) { showToast(errorMessage(e, t('msg.draft_failed')), 'danger'); }
    busyRef.current = false; setSavingDraft(false);
  }

  async function handleSubmit() {
    if (busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setError('');
    const body = { ...buildPayload(), id: draftId };
    let submitted = false;
    try {
      const res = await ideasApi.submit(body);
      if (res.data.success) {
        const failedUploads = await uploadFiles(res.data.idea_id);
        if (failedUploads.length) {
          showToast(t('form.attach_failed', { names: failedUploads.join(', ') }), 'warning');
        }
        const msg = t('msg.idea_ok', { code: res.data.idea_code });
        const pts = res.data.points_added > 0 ? ' · ' + t('msg.pts_earned', { n: res.data.points_added }) : '';
        showToast(msg + pts, 'success');
        // The chip beside the name has to agree with the points just announced.
        if (res.data.points_added > 0) refreshUser?.();
        submitted = true;
      } else {
        setError(res.data.error || t('msg.submit_failed'));
      }
    } catch (e) { setError(errorMessage(e, t('msg.server_error'))); }

    busyRef.current = false;
    if (submitted) {
      resetForm();
      navigate('/my-ideas');
      return;
    }
    setSubmitting(false);
  }

  async function removeExisting(att) {
    if (busyRef.current) return;
    try {
      await uploadApi.delete(att.id);
      setExistingAtt((prev) => prev.filter((x) => x.id !== att.id));
      showToast(t('form.attach_removed', { name: att.filename }), 'success');
    } catch (e) { showToast(errorMessage(e, t('msg.server_error')), 'danger'); }
  }

  /** Returns the names of any files that did not make it, so the caller can say so. */
  async function uploadFiles(ideaId) {
    const uploads = [];
    if (fileSit) uploads.push({ file: fileSit, section: 'situation' });
    if (fileSol) uploads.push({ file: fileSol, section: 'solution' });
    if (fileSup) uploads.push({ file: fileSup, section: 'support' });
    if (fileBen) uploads.push({ file: fileBen, section: 'benefits' });
    const failed = [];
    for (const { file, section } of uploads) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('idea_id', ideaId);
      fd.append('section', section);
      // A swallowed failure here is how an attachment could vanish between a successful
      // submission and the idea's own Attachments tab.
      try { await uploadApi.upload(fd); } catch { failed.push(file.name); }
    }
    return failed;
  }

  function resetForm() {
    setTitle(''); setSituation(''); setSolution(''); setTangible(''); setIntangible('');
    setImpactAreas([]); setImpactLevel('Medium'); setFileSit(null); setFileSol(null); setFileSup(null); setFileBen(null);
    setInvestment(''); setFeasibility(''); setImplDuration('');
    setBenefits(''); setSupport('');
    setCoSuggesters([]); setCoQuery(''); setCoResults([]);
    // `setAnonymous(false)` used to be here, and the setter no longer exists - anonymity was
    // removed from this form under MOM §14.8 and the state went with it, but this line did
    // not.
    setPatentable(false); setChallengeId(''); setExpectedDate(''); setExistingAtt([]); setReturned(null);
    setDraftId(null); setStep(1); setError(''); setDupWarning([]);
  }

  // The business case is a step of its own, straight after the solution - the questions it
  // asks (what will this cost, how long, what support) only make sense once the solution has
  // been described. Labelled by key, not position, since an organisation may have switched
  // either optional step off.
  const STEP_LABEL_KEYS = {
    situation: 'wizard.step1', solution: 'wizard.step2', business_case: 'wizard.business',
    attachments: 'wizard.step3', co_suggesters: 'wizard.step4', review: 'wizard.step5',
  };
  const stepLabels = steps.map((k) => t(STEP_LABEL_KEYS[k]));

  const current = steps[step - 1];
  const titleLen = title.length;
  const sitLen = situation.trim().length;
  const pendingFiles = [fileSit && ['situation', fileSit], fileSol && ['solution', fileSol],
    fileSup && ['support', fileSup], fileBen && ['benefits', fileBen]].filter(Boolean);
  const busy = submitting || savingDraft;
  const todayIso = new Date().toISOString().slice(0, 10);

  /** Stored files for one section, each removable while the idea is still a draft. */
  const StoredFiles = ({ section }) => {
    const list = existingAtt.filter((a) => (a.section || 'situation') === section);
    if (!list.length) return null;
    return (
      <ul className="wz-files" aria-label={t('form.attach_saved')}>
        {list.map((a) => (
          <li key={a.id}>
            <span className="wz-file-ico" aria-hidden="true">📎</span>
            <span className="wz-file-name">{a.filename}</span>
            <span className="wz-file-tag">{t('form.attach_saved')}</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
              onClick={() => removeExisting(a)} aria-label={t('btn.remove') + ' ' + a.filename}>✕</button>
          </li>
        ))}
      </ul>
    );
  };
  const PickedFile = ({ file, onClear }) => file ? (
    <ul className="wz-files">
      <li>
        <span className="wz-file-ico" aria-hidden="true">⬆</span>
        <span className="wz-file-name">{file.name}</span>
        <span className="wz-file-tag wz-file-tag-new">{t('form.attach_pending')}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}
          aria-label={t('btn.remove') + ' ' + file.name}>✕</button>
      </li>
    </ul>
  ) : null;

  /** One labelled row of the review summary; blank answers are left out. */
  const Row = ({ label, children }) => (
    <div className="wz-review-row">
      <div className="wz-review-label">{label}</div>
      <div className="wz-review-value">{children}</div>
    </div>
  );

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-h1">{draftId ? t('form.edit_heading') : t('form.new_heading')}</h1>
          <p className="page-sub">{t('form.page_sub')}</p>
        </div>
        {draftId && <span className="badge badge-draft">{t('status.draft')}</span>}
      </header>

      {/* The reviewer's request, kept in view while the author revises. */}
      {returned && (
        <div className="alert alert-warning" id="returned-banner" style={{ marginBottom: 14 }}>
          <div style={{ fontWeight: 700 }}>
            {t('idea.returned_banner', { name: returned.by || '-', stage: returned.stage || '-' })}
          </div>
          {returned.reason && (
            <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
              <strong>{t('idea.returned_reason')}:</strong> {returned.reason}
            </div>
          )}
          <div style={{ marginTop: 4, fontSize: 12.5 }}>{t('idea.returned_hint', { name: returned.by || t('table.actor') })}</div>
        </div>
      )}

      {/* Step bar - a finished step can be reopened directly; a later one only through Next,
          so validation always runs. */}
      <ol className="wizard-steps" aria-label={t('form.steps_label')}>
        {stepLabels.map((label, i) => {
          const n = i + 1;
          const state = step === n ? 'active' : step > n ? 'done' : '';
          return (
            <li key={label} className={'w-step ' + state} aria-current={step === n ? 'step' : undefined}>
              <button type="button" className="w-step-btn" disabled={n > step || busy}
                onClick={() => goStep(n)}>
                <span className="w-step-circle">{step > n ? '✓' : n}</span>
                <span className="w-step-label">{label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="card wz-card">
        <div className="wz-card-head">
          <div className="wz-step-count">{t('form.step_of', { n: step, total: steps.length })}</div>
          <h2 className="wz-step-title">{stepLabels[step - 1]}</h2>
        </div>

        {error && <div className="alert alert-danger" role="alert" style={{ marginBottom:16 }}>{error}</div>}

        {/* Step 1: Situation */}
        {step === 1 && (
          <div className="wz-pane">
            <div className="form-group">
              <label htmlFor="wz-title">{t('form.title')}<Req /></label>
              <input id="wz-title" className="form-control" value={title} maxLength={TITLE_MAX}
                onChange={e => { setTitle(e.target.value); checkDuplicate(e.target.value); }}
                placeholder={t('form.title_ph')} aria-describedby="wz-title-count" />
              <div id="wz-title-count" className={'wz-count' + (titleLen > TITLE_MAX - 20 ? ' warn' : '')}>
                {titleLen}/{TITLE_MAX}
              </div>
              {dupWarning.length > 0 && (
                <div id="duplicate-warning" className="alert alert-warning" style={{ marginTop:6 }}>
                  ⚠ {t('form.dup_warning')}
                  <ul style={{ margin:'4px 0 0 16px' }}>
                    {dupWarning.map(x => (
                      <li key={x.id}><strong>{x.idea_code}</strong>: {x.title} <span style={{ color:'var(--text-muted)' }}>({translateStatus(x.status, t)})</span></li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="wz-situation">{t('form.situation')}<Req /> <span className="wz-hint-inline">{t('form.min_chars')}</span></label>
              <textarea id="wz-situation" className="form-control" rows="6" maxLength={TEXT_MAX} value={situation}
                onChange={e => setSituation(e.target.value)}
                placeholder={t('form.situation_ph')} aria-describedby="wz-sit-count" />
              <div id="wz-sit-count" className={'wz-count' + (sitLen >= SITUATION_MIN ? ' ok' : '')}>
                {sitLen >= SITUATION_MIN ? '✓ ' : ''}{t('form.chars_count', { n: sitLen, min: SITUATION_MIN })}
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Solution & Impact */}
        {step === 2 && (
          <div className="wz-pane">
            <div className="form-group">
              <label htmlFor="wz-solution">{t('form.solution')}<Req /></label>
              <textarea id="wz-solution" className="form-control" rows="6" maxLength={TEXT_MAX} value={solution}
                onChange={e => setSolution(e.target.value)}
                placeholder={t('form.solution_ph')} />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>{t('form.tangible')}<InfoDot term="tangible_benefit" /></label>
                <textarea className="form-control" rows="3" maxLength={TEXT_MAX} value={tangible}
                  onChange={e => setTangible(e.target.value)}
                  placeholder={t('form.tangible_ph')} />
              </div>
              <div className="form-group">
                <label>{t('form.intangible')}<InfoDot term="intangible_benefit" /></label>
                <textarea className="form-control" rows="3" maxLength={TEXT_MAX} value={intangible}
                  onChange={e => setIntangible(e.target.value)}
                  placeholder={t('form.intangible_ph')} />
              </div>
            </div>
            <div className="form-group">
              <label id="wz-cat-label">{t('form.impact_areas')}</label>
              <div className="impact-grid" role="group" aria-labelledby="wz-cat-label" style={{ marginTop:4 }}>
                {categories.map(a => (
                  <button type="button" key={a} className={`impact-chip${impactAreas.includes(a)?' selected':''}`}
                    aria-pressed={impactAreas.includes(a)} data-val={a} onClick={() => toggleImpact(a)}>
                    {translateArea(a, t)}
                  </button>
                ))}
              </div>
              <div className="hint" style={{ marginTop:6 }}>{t('form.impact_areas_hint')}</div>
            </div>
            <div className="form-group">
              <label htmlFor="wz-impact">{t('form.impact_level')}<InfoDot term="impact_level" /></label>
              <select id="wz-impact" className="form-control" value={impactLevel} onChange={e => setImpactLevel(e.target.value)}>
                {IMPACT_LEVELS.map(l => <option key={l} value={l}>{translateImpact(l, t)}</option>)}
              </select>
            </div>
          </div>
        )}

        {/* Business Case - only when this organisation still asks for it */}
        {current === 'business_case' && (
          <div className="wz-pane">
            <div style={{ marginBottom:16,fontSize:12.5,color:'var(--subtle)' }}>{t('form.bc_hint')}</div>

            <div className="form-row">
              <div className="form-group">
                <label>{t('form.investment')} <span className="wz-hint-inline">(₹ INR)</span></label>
                <div className="input-affix">
                  <span className="input-affix-label">₹</span>
                  <input className="form-control" value={investment} maxLength={255} inputMode="decimal"
                    onChange={e => setInvestment(e.target.value)}
                    placeholder={t('form.investment_ph')} />
                </div>
                <div className="hint" style={{ marginTop:4 }}>{t('form.amount_inr')}</div>
              </div>
              <div className="form-group">
                <label>{t('form.feasibility')}<InfoDot term="feasibility" /></label>
                <div style={{ display:'flex',gap:8,flexWrap:'wrap' }}>
                  {FEASIBILITY_LEVELS.map(l => {
                    const on = feasibility === l;
                    const tone = FEASIBILITY_TONE[l];
                    return (
                      <button key={l} type="button"
                        onClick={() => setFeasibility(on ? '' : l)}
                        aria-pressed={on}
                        style={{ flex:'1 1 0',minWidth:78,padding:'9px 10px',borderRadius:10,cursor:'pointer',
                          fontSize:13,fontWeight:on?750:600,
                          background:on?tone.bg:'var(--surface)',
                          color:on?tone.fg:'var(--text-muted)',
                          border:`1.5px solid ${on?tone.fg:'var(--border)'}` }}>
                        {translateImpact(l, t)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="wz-time">{t('form.time_required')}<InfoDot term="time_required" /></label>
                <select id="wz-time" className="form-control" value={timeRequired}
                  onChange={e => setTimeRequired(e.target.value)}>
                  <option value="">{t('form.time_none')}</option>
                  {TIME_REQUIRED.map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="wz-date">{t('form.expected_date')}</label>
                <input id="wz-date" type="date" className="form-control" value={expectedDate} min={todayIso}
                  onChange={e => setExpectedDate(e.target.value)} />
              </div>
            </div>

            <div className="form-group">
              <label>{t('form.solution_tags')}<InfoDot term="solution_tags" /></label>
              <div style={{ display:'flex',gap:8,flexWrap:'wrap',marginTop:4 }}>
                {SOLUTION_TAGS.map(([v, k]) => {
                  const on = solutionTags.includes(v);
                  return (
                    <button key={v} type="button"
                      className={`impact-chip${on ? ' selected' : ''}`}
                      onClick={() => setSolutionTags(prev => on ? prev.filter(x=>x!==v) : [...prev, v])}
                      aria-pressed={on}>
                      {t(k)}
                    </button>
                  );
                })}
              </div>
              <div className="hint" style={{ marginTop:6 }}>{t('form.solution_tags_hint')}</div>
            </div>

            <div className="form-group">
              <label>{t('form.impl_time')}</label>
              <input className="form-control" value={implDuration} maxLength={120}
                onChange={e => setImplDuration(e.target.value)}
                placeholder={t('form.impl_duration_ph')} aria-label={t('form.impl_duration')} />
            </div>

            <div className="form-group">
              <label>{t('form.benefits')}</label>
              <textarea className="form-control" rows="3" maxLength={TEXT_MAX} value={benefits}
                onChange={e => setBenefits(e.target.value)}
                placeholder={t('form.benefits_ph')} />
              <label style={{ marginTop:10,display:'block' }}>{t('form.attach_benefits')}</label>
              <input type="file" className="form-control" accept={ACCEPT}
                onChange={pickFile(setFileBen)} />
              <PickedFile file={fileBen} onClear={() => setFileBen(null)} />
              <StoredFiles section="benefits" />
            </div>
            <div className="form-group">
              <label>{t('form.support')}</label>
              <textarea className="form-control" rows="3" maxLength={TEXT_MAX} value={support}
                onChange={e => setSupport(e.target.value)}
                placeholder={t('form.support_ph')} />
              <label style={{ marginTop:10,display:'block' }}>{t('form.attach_support')}</label>
              <input type="file" className="form-control" accept={ACCEPT}
                onChange={pickFile(setFileSup)} />
              <PickedFile file={fileSup} onClear={() => setFileSup(null)} />
              <StoredFiles section="support" />
              <div className="hint" style={{ marginTop:4 }}>{t('form.attach_note', { mb: maxFileMb })}</div>
            </div>
          </div>
        )}

        {/* Attachments */}
        {current === 'attachments' && (
          <div className="wz-pane">
            <div className="form-group">
              <label>{t('form.attach_situation')}</label>
              <input type="file" className="form-control" accept={ACCEPT}
                onChange={pickFile(setFileSit)} />
              <PickedFile file={fileSit} onClear={() => setFileSit(null)} />
              <StoredFiles section="situation" />
            </div>
            <div className="form-group">
              <label>{t('form.attach_solution')}</label>
              <input type="file" className="form-control" accept={ACCEPT}
                onChange={pickFile(setFileSol)} />
              <PickedFile file={fileSol} onClear={() => setFileSol(null)} />
              <StoredFiles section="solution" />
            </div>
            <div className="hint">{t('form.attach_note', { mb: maxFileMb })} · {ALLOWED_UPLOAD_EXT.join(', ').toUpperCase()}</div>
          </div>
        )}

        {/* Co-Suggesters - only when this organisation still asks for it */}
        {current === 'co_suggesters' && (
          <div className="wz-pane">
            <div className="form-group">
              <label>{t('form.co_suggesters')}<InfoDot term="co_suggesters" /></label>
              <div className="pos-rel">
                <input className="form-control" value={coQuery}
                  onChange={e => { setCoQuery(e.target.value); searchCoSuggesters(e.target.value); }}
                  placeholder={t('form.co_search_ph')} />
                {coResults.length > 0 && (
                  <div className="user-search-results" style={{ display:'block' }} role="listbox">
                    {coResults.map(u => (
                      <button type="button" key={u.id} className="uitem" role="option" aria-selected="false"
                        style={{ display:'block',width:'100%',textAlign:'left',border:'none',background:'none',font:'inherit' }}
                        onClick={() => addCoSuggester(u)}>
                        {u.name} · {u.employee_id} · {u.department||'-'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="hint" style={{ marginTop:4 }}>{t('form.co_hint')}</div>
            </div>

            {coSuggesters.length > 0 && (
              <div style={{ display:'flex',flexWrap:'wrap',gap:8,marginTop:6 }}>
                {coSuggesters.map(c => (
                  <span key={c.id} className="chip" style={{ display:'inline-flex',alignItems:'center',gap:6 }}>
                    {c.label}
                    <button type="button" onClick={() => removeCoSuggester(c.id)}
                      aria-label={t('btn.remove')}
                      style={{ border:'none',background:'none',cursor:'pointer',color:'var(--danger)',fontSize:14,lineHeight:1,padding:0 }}>✕</button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Review & Submit */}
        {current === 'review' && (
          <div className="wz-pane">
            <p style={{ margin:'0 0 16px',fontSize:13,color:'var(--text-muted)' }}>{t('form.review_heading')}</p>

            <section className="wz-review-section">
              <div className="wz-review-head">
                <h3>{t('wizard.step1')}</h3>
                <button type="button" className="link" onClick={() => goStep(1)}>{t('btn.edit')}</button>
              </div>
              <Row label={t('preview.title_label')}><strong>{title}</strong></Row>
              <Row label={t('preview.situation')}><span style={{ whiteSpace:'pre-wrap' }}>{situation}</span></Row>
            </section>

            <section className="wz-review-section">
              <div className="wz-review-head">
                <h3>{t('wizard.step2')}</h3>
                <button type="button" className="link" onClick={() => goStep(2)}>{t('btn.edit')}</button>
              </div>
              <Row label={t('preview.solution')}><span style={{ whiteSpace:'pre-wrap' }}>{solution}</span></Row>
              {tangible && <Row label={t('form.tangible')}>{tangible}</Row>}
              {intangible && <Row label={t('form.intangible')}>{intangible}</Row>}
              <Row label={t('preview.impact_areas')}>
                {impactAreas.length
                  ? impactAreas.map(a => <span key={a} className="tag">{translateArea(a, t)}</span>)
                  : <span style={{ color:'var(--subtle)' }}>{t('preview.none_selected')}</span>}
              </Row>
              <Row label={t('preview.impact_level')}>{translateImpact(impactLevel, t)}</Row>
            </section>

            {bcEnabled && (() => {
              const rows = [[t('form.investment'), investment ? `₹ ${investment}` : ''],
                [t('form.feasibility'), feasibility ? translateImpact(feasibility, t) : ''],
                [t('form.time_required'), timeRequired ? t(TIME_REQUIRED.find(([v]) => v === timeRequired)?.[1] || '') : ''],
                [t('form.expected_date'), expectedDate ? expectedDate.split('-').reverse().join('-') : ''],
                [t('form.solution_tags'), solutionTags.map(v => t(SOLUTION_TAGS.find(([k]) => k === v)?.[1] || v)).join(', ')],
                [t('form.impl_time'), implDuration],
                [t('form.benefits'), benefits],
                [t('form.support'), support],
              ].filter(([, v]) => v);
              return (
                <section className="wz-review-section">
                  <div className="wz-review-head">
                    <h3>{t('wizard.business')}</h3>
                    <button type="button" className="link" onClick={() => goStep(steps.indexOf('business_case') + 1)}>{t('btn.edit')}</button>
                  </div>
                  {rows.length
                    ? rows.map(([label, v]) => <Row key={label} label={label}>{v}</Row>)
                    : <div className="hint">{t('form.bc_empty')}</div>}
                </section>
              );
            })()}

            <section className="wz-review-section">
              <div className="wz-review-head">
                <h3>{t('wizard.step3')}</h3>
                <button type="button" className="link" onClick={() => goStep(steps.indexOf('attachments') + 1)}>{t('btn.edit')}</button>
              </div>
              {existingAtt.length === 0 && pendingFiles.length === 0
                ? <div className="hint">{t('detail.no_attachments')}</div>
                : (
                  <ul className="wz-files">
                    {existingAtt.map(a => (
                      <li key={'s' + a.id}>
                        <span className="wz-file-ico" aria-hidden="true">📎</span>
                        <span className="wz-file-name">{a.filename}</span>
                        <span className="wz-file-tag">{t(SECTION_LABEL_KEYS[a.section] || 'form.attach_situation')}</span>
                      </li>
                    ))}
                    {pendingFiles.map(([sec, f]) => (
                      <li key={'p' + sec}>
                        <span className="wz-file-ico" aria-hidden="true">⬆</span>
                        <span className="wz-file-name">{f.name}</span>
                        <span className="wz-file-tag wz-file-tag-new">{t('form.attach_pending')}</span>
                      </li>
                    ))}
                  </ul>
                )}
            </section>

            {coSuggesters.length > 0 && (
              <section className="wz-review-section">
                <div className="wz-review-head"><h3>{t('preview.co_suggesters')}</h3></div>
                <div>{coSuggesters.map(c => <span key={c.id} className="tag">{c.label}</span>)}</div>
              </section>
            )}

            {chEnabled && challenges.length > 0 && (
              <div className="form-group" style={{ marginTop:16, maxWidth:480 }}>
                <label htmlFor="idea-challenge">{t('form.challenge')}</label>
                <select className="form-control" id="idea-challenge" value={challengeId} onChange={e => setChallengeId(e.target.value)}>
                  <option value="">{t('form.no_challenge')}</option>
                  {challenges.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </div>
            )}

            <div className="form-group" style={{ marginTop:4 }}>
              <label style={{ display:'flex',alignItems:'flex-start',gap:9,cursor:'pointer',fontWeight:500 }}>
                <input type="checkbox" id="idea-patentable" checked={patentable}
                  style={{ marginTop:2,width:16,height:16,flexShrink:0 }}
                  onChange={e => setPatentable(e.target.checked)} />
                <span>
                  {t('form.patentable')}
                  <InfoDot term="patentable" />
                  <span style={{ display:'block',fontSize:12,color:'var(--text-muted)',fontWeight:400 }}>
                    {t('form.patentable_hint')}
                  </span>
                </span>
              </label>
            </div>
          </div>
        )}

        {/* One footer for every step: Back on the left, Save draft + the forward action on the right. */}
        <div className="wizard-footer wz-footer">
          <button type="button" className="btn btn-outline" style={{ visibility: step > 1 ? 'visible' : 'hidden' }}
            disabled={busy} onClick={() => goStep(step - 1)}>
            ← {t('btn.back')}
          </button>
          <div style={{ display:'flex',gap:10,flexWrap:'wrap',justifyContent:'flex-end' }}>
            <button type="button" className="btn btn-ghost" disabled={busy || !title.trim()} onClick={handleSaveDraft}>
              {savingDraft ? t('msg.loading') : t('form.save_draft')}
            </button>
            {step < steps.length
              ? (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => goStep(step + 1)}>
                  {step === steps.length - 1 ? t('btn.review') : t('btn.next')} →
                </button>
              ) : (
                <button type="button" className="btn btn-success" id="wizard-submit" disabled={busy} onClick={handleSubmit}>
                  {submitting ? t('msg.loading') : t('form.submit_idea')}
                </button>
              )}
          </div>
        </div>
      </div>
    </>
  );
}
