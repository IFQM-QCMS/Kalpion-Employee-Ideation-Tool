import { Link } from 'react-router-dom';

/*
 * Privacy Policy and Terms of Use.
 *
 * The public site had neither, and a product that stores employees' names, phone numbers and
 * workplace suggestions needs both before it is sold (Digital Personal Data Protection Act,
 * 2023). The text below is a plain-language starting point written from what the product
 * actually does. It is NOT legal advice and must be reviewed and approved by IFQM's legal
 * counsel before go-to-market - the banner at the top says so on the page itself until the
 * REVIEWED flag is set.
 */
const REVIEWED = false;
const LAST_UPDATED = '22-12-2026';

const PRIVACY = [
  ['Who we are', [
    'Kalpion is an employee-ideas platform operated by IFQM. Each customer organisation ("your organisation") decides who may use its Kalpion workspace and is responsible for the information its people enter.',
  ]],
  ['What we collect', [
    'Account details your organisation provides or you enter: name, employee ID, email address, mobile number, department, role and reporting line.',
    'The ideas, comments, votes, ratings, attachments and decisions you and your colleagues add.',
    'Sign-in records: date and time, the browser\'s time zone and basic device information, kept for security.',
  ]],
  ['How we use it', [
    'To run the service for your organisation: signing you in, routing ideas for review, notifying the right people, awarding points and producing reports your organisation asks for.',
    'To keep the service secure and to give support when your organisation asks for it.',
    'We do not sell personal data and we do not use idea content for advertising.',
  ]],
  ['Who can see it', [
    'People in your own organisation, according to their role. Each organisation\'s data is kept in its own separate database.',
    'IFQM staff see account counts and billing information to support and bill your organisation. They do not read idea content unless your organisation asks for help with it.',
    'Service providers we rely on to send email and SMS messages and to host the service, only as needed to deliver those messages and run the service.',
  ]],
  ['How long we keep it', [
    'For as long as your organisation uses Kalpion, and afterwards only as long as your organisation\'s agreement with IFQM or the law requires.',
  ]],
  ['Your rights', [
    'You may ask to see, correct or erase your personal data, and to withdraw consent where processing relies on it. Most requests are handled by your organisation\'s Kalpion administrator; you can also contact IFQM using the details below.',
  ]],
  ['Contact', [
    'Grievance officer and contact details: [to be completed by IFQM].',
  ]],
];

const TERMS = [
  ['The service', [
    'Kalpion is provided by IFQM to organisations under a subscription. These terms apply to everyone who signs in to a Kalpion workspace.',
  ]],
  ['Your account', [
    'Keep your password private. You are responsible for what is done with your account. Tell your administrator at once if you think someone else has used it.',
  ]],
  ['Acceptable use', [
    'Use Kalpion for genuine workplace improvement ideas and related discussion. Do not upload anything unlawful, confidential to a third party, abusive, or containing malware, and do not try to access data you have not been given access to.',
  ]],
  ['Ideas and content', [
    'Ownership of ideas and content entered in a workspace is governed by your organisation\'s own policies and its agreement with IFQM. IFQM claims no ownership of it.',
  ]],
  ['Availability', [
    'We work to keep the service available and secure but cannot promise it will be uninterrupted. Planned maintenance is announced in advance where possible.',
  ]],
  ['Changes', [
    'We may update these terms. The date at the top of this page shows when they last changed.',
  ]],
  ['Contact', [
    'Questions about these terms: [to be completed by IFQM].',
  ]],
];

export default function LegalPage({ kind }) {
  const isPrivacy = kind === 'privacy';
  const title = isPrivacy ? 'Privacy Policy' : 'Terms of Use';
  const sections = isPrivacy ? PRIVACY : TERMS;
  return (
    <div className="legal-page">
      <div className="legal-wrap">
        <Link to="/" className="legal-back">← Kalpion</Link>
        <h1>{title}</h1>
        <p className="legal-updated">Last updated {LAST_UPDATED}</p>
        {!REVIEWED && (
          <div className="alert alert-warning" role="note">
            Draft for IFQM legal review - not yet final.
          </div>
        )}
        {sections.map(([heading, paras]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            {paras.map((p) => <p key={p}>{p}</p>)}
          </section>
        ))}
        <p className="legal-foot">
          {isPrivacy ? <Link to="/terms">Terms of Use</Link> : <Link to="/privacy">Privacy Policy</Link>}
        </p>
      </div>
    </div>
  );
}
