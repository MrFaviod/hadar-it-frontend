// Configuration, verification and finish panels of the first-start wizard.
//
// The wizard asks only what the system cannot know. The verified AI model, the
// current appearance, this page's own address and the owner's name arrive
// already filled in, so the common path is one click per card. Notifications
// and monitoring are optional and folded away. A postponement and an accepted
// risk are never shown as a pass: the production backup is the one item that
// can be accepted as a risk, and it is shown as exactly that.

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type {
  Checklist,
  ChecklistItem,
  CompletionCode,
  ConfigurationDiagnosticCode,
  SectionDecision,
  SectionDetail,
  SectionId,
  SectionInput,
  SetupReport,
} from './client';
import { SECTION_ROUTES, chipFor, choicesFor, listedItems, type SectionChip } from './section-status';
import { OperationalForms } from './gap-panels';
import { organizationNameError } from './gap-forms';
import { modelLabel, type Translator } from './strings';
import '../../assets/css/setup.css';

const CHIP_LABEL: Record<SectionChip, string> = {
  pending: 'ui.setup.config.chip.pending',
  passed: 'ui.setup.config.chip.applied',
  postponed: 'ui.setup.config.chip.postponed',
  risk: 'ui.setup.config.chip.risk',
  declared: 'ui.setup.config.chip.declared',
};

const CHECK_LABEL: Record<string, string> = {
  passed: 'ui.setup.verify.status.passed',
  failed: 'ui.setup.verify.status.failed',
  pending: 'ui.setup.verify.status.pending',
  postponed: 'ui.setup.verify.status.postponed',
  risk: 'ui.setup.verify.status.risk',
  declared: 'ui.setup.verify.status.declared',
  applied: 'ui.setup.config.chip.applied',
  unavailable: 'ui.setup.verify.status.unavailable',
  not_required: 'ui.setup.verify.status.not_required',
};

/** Why the organization name the operator typed cannot be sent. */
const ORG_ERROR: Record<string, string> = {
  control: 'ui.setup.config.error.field_control',
  too_long: 'ui.setup.config.error.field_too_long',
  charset: 'ui.setup.config.error.field_charset',
};

/** Checklist ids the contract defines; anything else is shown as data. */
const KNOWN_ITEMS = new Set([
  'setup_enabled', 'claim_completed', 'ai_explicit', 'database_ready', 'migrated',
  'owner_present', 'origin_valid', 'session_valid', 'worker_ready', 'storage_ready',
  'appearance_decided', 'backup_policy_declared', 'smtp', 'monitoring',
  'external_search', 'external_engines', 'integrations',
]);

const CONFIG_ERROR: Record<ConfigurationDiagnosticCode, string> = {
  confirm_required: 'ui.setup.config.error.confirm_required',
  state_refused: 'ui.setup.config.error.state_refused',
  invalid_request: 'ui.setup.config.error.invalid_request',
  permission_denied: 'ui.setup.config.error.permission_denied',
  verification_blocked: 'ui.setup.config.error.verification_blocked',
  session_expired: 'ui.setup.config.error.session_expired',
  unavailable: 'ui.setup.config.error.unavailable',
  network: 'ui.setup.config.error.network',
  timeout: 'ui.setup.config.error.timeout',
  'invalid-response': 'ui.setup.config.error.invalid_response',
};

/** The AI step talks to an OpenAI-compatible endpoint, so that is the provider. */
const AGENT_PROVIDER = 'openai';
const CHECK_TYPES = ['icmp', 'http', 'tcp', 'dns'] as const;
const PRESET_NAMES = new Set(['generic', 'blue', 'forest']);

export function configurationMessage(code: ConfigurationDiagnosticCode, t: Translator): string {
  return t(CONFIG_ERROR[code]);
}

export function checklistLabel(id: string, t: Translator): string {
  return KNOWN_ITEMS.has(id) ? t(`ui.setup.verify.item.${id}`) : id;
}

function checkLabel(status: string, t: Translator): string {
  const key = CHECK_LABEL[status];
  return key ? t(key) : status;
}

/** An optional item nobody configured is "optional", not a pending chore. */
function itemChip(item: ChecklistItem, t: Translator): string {
  if (item.status === 'pending' && !item.required) return t('ui.setup.verify.status.optional');
  return checkLabel(item.status, t);
}

function sectionChipLabel(section: SectionDetail, chip: SectionChip, t: Translator): string {
  if (chip === 'pending' && !section.required) return t('ui.setup.config.chip.optional');
  return t(CHIP_LABEL[chip]);
}

function presetName(id: string, t: Translator): string {
  return PRESET_NAMES.has(id) ? t(`ui.setup.config.preset.${id}`) : id;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export interface ConfigurationPanelProps {
  t: Translator;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  sections: SectionDetail[];
  mode: string | null;
  loading: boolean;
  error: ConfigurationDiagnosticCode | null;
  busy: SectionId | null;
  receipts: Partial<Record<SectionId, SectionDecision>>;
  blocked: ChecklistItem[] | null;
  riskItem: ChecklistItem | null;
  aiDeferred: boolean;
  /** The model the AI step verified; it is what the agent section applies. */
  verifiedModel: string | null;
  /** The owner who just created the account, used to prefill responsibility. */
  ownerName: string | null;
  verifying: boolean;
  verifyError: ConfigurationDiagnosticCode | null;
  onApply: (section: SectionId, values: SectionInput) => void;
  /** The operational declaration: action ``declare``, never an apply. */
  onDeclare: (section: SectionId, values: SectionInput) => void;
  onPostpone: (section: SectionId) => void;
  onAcceptRisk: (section: SectionId, item: string, reason: string) => void;
  onVerify: () => void;
  onReload: () => void;
}

export function ConfigurationPanel(props: ConfigurationPanelProps) {
  const { t, sections, blocked, error, verifyError } = props;
  const errorRef = useRef<HTMLDivElement>(null);
  const blockedRef = useRef<HTMLDivElement>(null);
  const verifyErrorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (blocked) blockedRef.current?.focus();
  }, [blocked]);

  useEffect(() => {
    if (verifyError) verifyErrorRef.current?.focus();
  }, [verifyError]);

  const byId = (id: SectionId) => sections.find((entry) => entry.section === id) ?? null;
  const agent = byId('agent');
  const appearance = byId('appearance');
  const operational = byId('operational');
  const optional = (['notifications', 'monitoring'] as const)
    .map((id) => byId(id))
    .filter((entry): entry is SectionDetail => entry !== null);

  const chipOf = (section: SectionDetail) => chipFor(section, { aiDeferred: props.aiDeferred });

  // The AI step already verification-tested this model; entering Configuration
  // records that decision once instead of asking for the same click again.
  const verifiedModel = props.verifiedModel ?? (agent ? textOf(agent.current?.model) || null : null);
  const autoApplied = useRef<string | null>(null);
  useEffect(() => {
    if (!agent || props.loading || props.aiDeferred || !verifiedModel) return;
    if (chipFor(agent, { aiDeferred: false }) !== 'pending') return;
    if (autoApplied.current === verifiedModel) return;
    autoApplied.current = verifiedModel;
    props.onApply('agent', { provider: AGENT_PROVIDER, model: verifiedModel });
  }, [agent, props.loading, props.aiDeferred, verifiedModel]);

  // The appearance the installation already serves is a fact too: entering
  // Configuration records that decision once, so the card never says
  // "pending" over values that are already the service's own.
  const autoAppliedAppearance = useRef(false);
  const appearancePreset = appearance ? textOf(appearance.current?.preset) || choicesFor(appearance)[0] || '' : '';
  const appearanceName = appearance ? textOf(appearance.current?.organizationName) : '';
  useEffect(() => {
    if (!appearance || props.loading || !appearancePreset || autoAppliedAppearance.current) return;
    if (chipFor(appearance, { aiDeferred: false }) !== 'pending') return;
    autoAppliedAppearance.current = true;
    const values: SectionInput = { preset: appearancePreset };
    if (appearanceName.trim()) values.organizationName = appearanceName.trim();
    props.onApply('appearance', values);
  }, [appearance, props.loading, appearancePreset, appearanceName]);

  return (
    <section className="setup__ai" aria-labelledby="setup-config-title" data-setup-panel="configure">
      <h2 className="sr-only" id="setup-config-title" tabIndex={-1} ref={props.headingRef}>{t('ui.setup.config.title')}</h2>

      <div className="setup__messages" aria-live="polite" aria-atomic="true">
        {props.loading ? <p className="field__hint" role="status" data-setup-config="loading">{t('ui.setup.config.loading')}</p> : null}
        {error ? (
          <div className="form-alert" role="alert" tabIndex={-1} ref={errorRef} data-setup-config-error={error}>
            <span>{configurationMessage(error, t)}</span>
            <button className="btn btn--secondary" type="button" onClick={props.onReload}>
              {t('ui.setup.config.reload')}
            </button>
          </div>
        ) : null}
        {verifyError ? (
          <div className="form-alert" role="alert" tabIndex={-1} ref={verifyErrorRef} data-setup-config="verify-error">
            {configurationMessage(verifyError, t)}
          </div>
        ) : null}
        {blocked ? (
          <div className="form-alert" role="alert" tabIndex={-1} ref={blockedRef} data-setup-config="blocked">
            <div>
              <p>{t('ui.setup.config.blocked_title')}</p>
              {blocked.length > 0 ? (
                <ul className="setup-config__blocked">
                  {blocked.map((item) => (
                    <li key={item.id}>
                      <span>{checklistLabel(item.id, t)}</span>{' '}
                      <span className="setup-step__badge" data-setup-chip={item.status}>{checkLabel(item.status, t)}</span>
                    </li>
                  ))}
                </ul>
              ) : <p>{t('ui.setup.config.blocked_unknown')}</p>}
            </div>
          </div>
        ) : null}
      </div>

      {agent ? (
        <AgentCard
          t={t}
          section={agent}
          chip={chipOf(agent)}
          deferred={props.aiDeferred}
          model={props.verifiedModel}
          busy={props.busy === 'agent'}
          onApply={props.onApply}
        />
      ) : null}

      {appearance ? (
        <AppearanceCard
          t={t}
          section={appearance}
          chip={chipOf(appearance)}
          busy={props.busy === 'appearance'}
          onApply={props.onApply}
        />
      ) : null}

      {operational ? (
        <OperationalCard
          t={t}
          section={operational}
          chip={chipOf(operational)}
          mode={props.mode}
          ownerName={props.ownerName}
          receipt={props.receipts.operational ?? null}
          riskItem={props.riskItem}
          busy={props.busy === 'operational'}
          onApply={props.onApply}
          onDeclare={props.onDeclare}
          onAcceptRisk={props.onAcceptRisk}
        />
      ) : null}

      {optional.map((section) => (
        <OptionalCard
          key={section.section}
          t={t}
          section={section}
          chip={chipOf(section)}
          busy={props.busy === section.section}
          onApply={props.onApply}
          onPostpone={props.onPostpone}
        />
      ))}

      <div className="setup__ai-actions">
        <button
          className="btn btn--primary"
          type="button"
          id="setup-verify-submit"
          onClick={props.onVerify}
          disabled={props.verifying || props.loading}
        >
          {props.verifying ? t('ui.setup.config.verifying') : t('ui.setup.config.verify')}
        </button>
      </div>
    </section>
  );
}

function Chip({ t, section, chip }: { t: Translator; section: SectionDetail; chip: SectionChip }) {
  return (
    <span
      className="setup-step__badge"
      role="status"
      data-setup-chip={chip}
      data-setup-config-chip={chip}
    >
      {sectionChipLabel(section, chip, t)}
    </span>
  );
}

interface CardProps {
  t: Translator;
  section: SectionDetail;
  chip: SectionChip;
  busy: boolean;
}

function Card({ t, section, chip, busy, children, hideChip = false }: CardProps & { children?: ReactNode; hideChip?: boolean }) {
  return (
    <article className="setup-config" data-setup-section={section.section} data-setup-section-status={chip} aria-busy={busy}>
      <div className="setup-config__head">
        <h3>{t(`ui.setup.config.section.${section.section}`)}</h3>
        {hideChip ? null : <Chip t={t} section={section} chip={chip} />}
      </div>
      {children}
    </article>
  );
}

function AgentCard(props: CardProps & {
  deferred: boolean;
  model: string | null;
  onApply: (section: SectionId, values: SectionInput) => void;
}) {
  const { t, section, chip, busy } = props;
  const stored = textOf(section.current?.model);
  const known = props.model ?? (stored || null);
  const saved = chip === 'passed';

  if (props.deferred) {
    // The chip already says the provider waits; the old sentence repeated it.
    return <Card {...props} />;
  }

  return (
    <Card {...props}>
      {known ? (
        <dl className="setup__receipt" data-setup-config-value="agent">
          <div>
            <dt>{t('ui.setup.config.field.model')}</dt>
            <dd data-setup-agent-model>{modelLabel(known)}</dd>
          </div>
        </dl>
      ) : (
        <p className="field__hint" data-setup-agent="missing">{t('ui.setup.config.agent.missing')}</p>
      )}
      {saved || !known ? null : (
        <div className="setup__ai-actions">
          <button
            className="btn btn--secondary"
            type="button"
            data-setup-config-apply="agent"
            disabled={busy}
            onClick={() => props.onApply('agent', { provider: AGENT_PROVIDER, model: known })}
          >
            {t('ui.setup.config.apply')}
          </button>
        </div>
      )}
    </Card>
  );
}

function AppearanceCard(props: CardProps & {
  onApply: (section: SectionId, values: SectionInput) => void;
}) {
  const { t, section, chip, busy } = props;
  const choices = choicesFor(section);
  const currentPreset = textOf(section.current?.preset) || choices[0] || '';
  const currentName = textOf(section.current?.organizationName);
  const [preset, setPreset] = useState(currentPreset);
  const [name, setName] = useState(currentName);

  // The service stays the authority: a refreshed read-back replaces the draft.
  useEffect(() => {
    setPreset(currentPreset);
    setName(currentName);
  }, [currentPreset, currentName]);

  const orgError = organizationNameError(name);
  const dirty = preset !== currentPreset || name.trim() !== currentName.trim();
  const saved = chip === 'passed';
  const values: SectionInput = { preset };
  if (name.trim()) values.organizationName = name.trim();
  const errorId = 'setup-config-form-error-appearance';

  return (
    <Card {...props} hideChip={dirty}>
      <div className="setup-config__row" data-setup-config-form="appearance">
        <div className="field">
          <label htmlFor="setup-config-input-appearance">{t('ui.setup.config.field.preset')}</label>
          <div className="input-shell">
            <select
              id="setup-config-input-appearance"
              value={preset}
              disabled={busy || choices.length === 0}
              onChange={(event) => setPreset(event.target.value)}
            >
              {choices.map((option) => <option key={option} value={option}>{presetName(option, t)}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="setup-config-input-appearance-name">{t('ui.setup.config.field.organizationName')}</label>
          <div className="input-shell">
            <input
              id="setup-config-input-appearance-name"
              type="text"
              value={name}
              maxLength={120}
              placeholder={t('ui.setup.config.field.organizationName_hint')}
              aria-invalid={orgError ? true : undefined}
              aria-describedby={orgError ? errorId : undefined}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </div>
      </div>
      {orgError ? (
        <div className="form-alert" role="alert" id={errorId} data-setup-config-form-error="appearance">
          {t(ORG_ERROR[orgError] ?? 'ui.setup.config.error.field_charset')}
        </div>
      ) : null}
      {saved && !dirty ? null : (
        <div className="setup__ai-actions">
          <button
            className="btn btn--secondary"
            type="button"
            data-setup-config-apply="appearance"
            disabled={busy || orgError !== null || !preset}
            onClick={() => props.onApply('appearance', values)}
          >
            {t('ui.setup.config.apply')}
          </button>
        </div>
      )}
    </Card>
  );
}

function OptionalCard(props: CardProps & {
  onApply: (section: SectionId, values: SectionInput) => void;
  onPostpone: (section: SectionId) => void;
}) {
  const { t, section, chip, busy } = props;
  const isNotifications = section.section === 'notifications';
  const [name, setName] = useState(() => t('ui.setup.config.notifications.name_default'));
  const [checkType, setCheckType] = useState<string>(CHECK_TYPES[0]);
  const [enabled, setEnabled] = useState(true);
  const saved = chip === 'passed';
  const detailsRef = useRef<HTMLDetailsElement>(null);

  const postpone = () => {
    // A deferred section folds away so the card matches its "later" badge.
    if (detailsRef.current) detailsRef.current.open = false;
    props.onPostpone(section.section);
  };

  const apply = () => props.onApply(
    section.section,
    isNotifications
      ? { kind: 'internal', name: name.trim(), enabled: true }
      : { checkType, enabled },
  );

  return (
    <details ref={detailsRef} className="setup-config setup-config--optional" data-setup-section={section.section} data-setup-section-status={chip}>
      <summary className="setup-config__summary">
        <h3>{t(`ui.setup.config.section.${section.section}`)}</h3>
        <Chip t={t} section={section} chip={chip} />
      </summary>
      <div className="setup-config__body">
        {isNotifications ? (
          <div className="field">
            <label htmlFor="setup-config-input-notifications">{t('ui.setup.config.field.name')}</label>
            <div className="input-shell">
              <input
                id="setup-config-input-notifications"
                type="text"
                value={name}
                maxLength={120}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="setup-config-input-monitoring">{t('ui.setup.config.field.checkType')}</label>
              <div className="input-shell">
                <select
                  id="setup-config-input-monitoring"
                  value={checkType}
                  disabled={busy}
                  onChange={(event) => setCheckType(event.target.value)}
                >
                  {CHECK_TYPES.map((type) => <option key={type} value={type}>{t(`ui.setup.config.check.${type}`)}</option>)}
                </select>
              </div>
            </div>
            <label className="setup-config__check" htmlFor="setup-config-input-monitoring-enabled">
              <input
                id="setup-config-input-monitoring-enabled"
                type="checkbox"
                checked={enabled}
                disabled={busy}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              {t('ui.setup.config.field.enabled')}
            </label>
          </>
        )}
        <div className="setup__ai-actions">
          {saved ? null : (
            <button
              className="btn btn--secondary"
              type="button"
              data-setup-config-apply={section.section}
              disabled={busy || (isNotifications && !name.trim())}
              onClick={apply}
            >
              {t('ui.setup.config.apply')}
            </button>
          )}
          {chip === 'postponed' || saved ? null : (
            <button
              className="btn btn--secondary"
              type="button"
              data-setup-config-postpone={section.section}
              disabled={busy}
              onClick={postpone}
            >
              {t('ui.setup.config.postpone')}
            </button>
          )}
        </div>
      </div>
    </details>
  );
}

function OperationalCard(props: CardProps & {
  mode: string | null;
  ownerName: string | null;
  receipt: SectionDecision | null;
  riskItem: ChecklistItem | null;
  onApply: (section: SectionId, values: SectionInput) => void;
  onDeclare: (section: SectionId, values: SectionInput) => void;
  onAcceptRisk: (section: SectionId, item: string, reason: string) => void;
}) {
  const { t, section, chip, busy, receipt } = props;
  const [riskReason, setRiskReason] = useState('');
  const [riskConfirmed, setRiskConfirmed] = useState(false);
  const showRisk = props.riskItem !== null && props.mode === 'prod';
  // The service answers ``applied`` for an origin write and keeps the section
  // itself pending until the production backup is declared; the card says so.
  const shownChip: SectionChip = chip === 'pending' && receipt?.status === 'applied' ? 'passed' : chip;

  return (
    <Card {...props} chip={shownChip} hideChip={shownChip === 'pending'}>
      <OperationalForms
        t={t}
        busy={busy}
        prod={props.mode === 'prod'}
        ownerName={props.ownerName}
        receipt={receipt}
        state={receipt?.operational ?? section.operational ?? null}
        onApply={props.onApply}
        onDeclare={props.onDeclare}
      />

      {showRisk && props.riskItem ? (
        <div className="form-note" data-setup-config-risk={section.section}>
          <div>
            <h4>{t('ui.setup.config.risk_title')}</h4>
            <p className="field__hint">{t('ui.setup.config.risk_lead')}</p>
            <p className="field__hint" data-setup-config-risk-evidence={props.riskItem.id}>{props.riskItem.evidence}</p>
            <div className="field">
              <label htmlFor={`setup-config-risk-reason-${section.section}`}>{t('ui.setup.config.risk_reason')}</label>
              <div className="input-shell">
                <input
                  id={`setup-config-risk-reason-${section.section}`}
                  type="text"
                  value={riskReason}
                  maxLength={200}
                  disabled={busy}
                  onChange={(event) => setRiskReason(event.target.value)}
                />
              </div>
            </div>
            <label className="setup-config__check" htmlFor={`setup-config-risk-confirm-${section.section}`}>
              <input
                id={`setup-config-risk-confirm-${section.section}`}
                type="checkbox"
                checked={riskConfirmed}
                disabled={busy}
                onChange={(event) => setRiskConfirmed(event.target.checked)}
              />
              {t('ui.setup.config.risk_confirm')}
            </label>
            <div className="setup__ai-actions">
              <button
                className="btn btn--secondary"
                type="button"
                data-setup-config-risk-accept={section.section}
                disabled={!riskConfirmed || busy}
                onClick={() => {
                  setRiskConfirmed(false);
                  props.onAcceptRisk(section.section, props.riskItem!.id, riskReason);
                }}
              >
                {t('ui.setup.config.risk_accept')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export interface VerifyPanelProps {
  t: Translator;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  checklist: Checklist | null;
  state: string;
  verifying: boolean;
  appUsable: boolean;
  onVerify: () => void;
  onBack: () => void;
}

export function VerifyPanel(props: VerifyPanelProps) {
  const { t, checklist } = props;
  const failed = checklist === null || checklist.items.some((item) => item.status === 'failed');
  return (
    <section className="setup__ai" aria-labelledby="setup-verify-title" data-setup-panel="verify" data-setup-state={props.state}>
      <h2 id="setup-verify-title" tabIndex={-1} ref={props.headingRef}>{t('ui.setup.verify.title')}</h2>
      {checklist ? (
        <>
          <ol className="setup-verify" data-setup-verify="checklist">
            {listedItems(checklist.items).map((item) => (
              <li key={item.id} className="setup-verify__item" data-setup-verify-item={item.id} data-setup-verify-status={item.status}>
                <div className="setup-verify__head">
                  <h3>{checklistLabel(item.id, t)}</h3>
                  <span className="setup-step__badge" role="status" data-setup-chip={item.status}>{checkLabel(item.status, t)}</span>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="form-note" data-setup-verify="unknown">{t('ui.setup.verify.unknown')}</p>
      )}
      <div className="setup__ai-actions">
        {failed ? (
          <button className="btn btn--secondary" type="button" id="setup-verify-again" onClick={props.onVerify} disabled={props.verifying}>
            {props.verifying ? t('ui.setup.config.verifying') : t('ui.setup.verify.again')}
          </button>
        ) : null}
        {!props.appUsable ? (
          <button className="btn btn--secondary" type="button" id="setup-verify-back" onClick={props.onBack}>
            {t('ui.setup.verify.back')}
          </button>
        ) : null}
      </div>
      {props.appUsable ? <a className="setup-config__link" href={SECTION_ROUTES.operational}>{t('ui.setup.config.open_settings')}</a> : null}
    </section>
  );
}

export interface FinishPanelProps {
  t: Translator;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  errorRef?: RefObject<HTMLParagraphElement | null>;
  report: SetupReport | null;
  loading: boolean;
  error: CompletionCode | null;
  completing: boolean;
  completeError: CompletionCode | null;
  onDownload: () => void;
  onRetry: () => void;
  onBack: () => void;
  onConfirm: () => void;
}

/** One closed sentence per completion refusal; unknown codes are availability. */
function completionMessage(code: CompletionCode, t: Translator): string {
  switch (code) {
    case 'completion_blocked': return t('ui.setup.finish.error.completion_blocked');
    case 'session_expired': return t('ui.setup.finish.error.session_expired');
    case 'state_refused': return t('ui.setup.finish.error.state_refused');
    case 'network': return t('ui.setup.finish.error.network');
    case 'timeout': return t('ui.setup.finish.error.timeout');
    case 'invalid-response': return t('ui.setup.finish.error.invalid_response');
    case 'setup_complete': return t('ui.setup.complete.title');
    default: return t('ui.setup.finish.error.unavailable');
  }
}

/** A raw engine id never reaches the page. */
function engineText(engine: string | boolean | null | undefined, t: Translator): string {
  if (typeof engine !== 'string') return '';
  if (engine === 'postgresql') return t('ui.setup.storage.engine_postgres');
  if (engine === 'sqlite') return t('ui.setup.storage.engine_sqlite');
  return engine;
}

function shown(value: string | boolean | null | undefined): string {
  if (typeof value === 'boolean') return value ? '✓' : '—';
  return value && String(value).trim() ? String(value) : '—';
}

/** The decisions the installation ends with, said as outcomes, not service ids. */
export function SetupSummary({ t, report }: { t: Translator; report: SetupReport }) {
  return (
    <dl className="setup__receipt" data-setup-summary>
      <div>
        <dt>{t('ui.setup.finish.owner')}</dt>
        <dd data-setup-summary-field="owner">{shown(report.owner.username)}</dd>
      </div>
      <div>
        <dt>{t('ui.setup.finish.storage_engine')}</dt>
        <dd data-setup-summary-field="storage">{shown(engineText(report.storage.engine, t))}</dd>
      </div>
      <div>
        <dt>{t('ui.setup.finish.ai_provider')}</dt>
        <dd data-setup-summary-field="ai">{report.ai.provider
          ? t('ui.setup.finish.ai_connected')
          : report.ai.pending ? t('ui.setup.finish.ai_deferred') : t('ui.setup.finish.ai_postponed')}</dd>
      </div>
    </dl>
  );
}

/**
 * The last screen: the sanitized preview the service will export, an explicit
 * JSON download, and one confirmation. Nothing here reads a field the client's
 * allowlist did not keep, so an echoing service cannot put a credential on the
 * page.
 */
export function FinishPanel(props: FinishPanelProps) {
  const { t, report } = props;
  return (
    <section className="setup__ai" aria-labelledby="setup-finish-title" data-setup-finish data-setup-state={report?.state ?? ''}>
      <h2 id="setup-finish-title" tabIndex={-1} ref={props.headingRef}>{t('ui.setup.finish.title')}</h2>
      <div className="setup__messages" aria-live="polite" aria-atomic="true" data-setup-finish-status>
        {props.loading ? <p className="form-note" role="status">{t('ui.setup.finish.report_loading')}</p> : null}
        {props.error ? (
          <p className="form-alert" role="alert" tabIndex={-1} ref={props.errorRef}>{completionMessage(props.error, t)}</p>
        ) : null}
        {props.completeError ? (
          <p className="form-alert" role="alert" tabIndex={-1} ref={props.errorRef} data-setup-finish-error>{completionMessage(props.completeError, t)}</p>
        ) : null}
      </div>
      {report ? (
        <section aria-labelledby="setup-finish-report-title" data-setup-finish-report>
          <h3 className="sr-only" id="setup-finish-report-title">{t('ui.setup.finish.report_title')}</h3>
          <SetupSummary t={t} report={report} />
        </section>
      ) : null}
      <div className="setup__ai-actions">
        <button className="btn btn--secondary" type="button" id="setup-finish-back" onClick={props.onBack}>
          {t('ui.setup.finish.back')}
        </button>
        <button className="btn btn--secondary" type="button" id="setup-finish-download" onClick={props.onDownload} disabled={!report}>
          {t('ui.setup.finish.download')}
        </button>
        {props.error ? (
          <button className="btn btn--secondary" type="button" id="setup-finish-report-retry" onClick={props.onRetry} disabled={props.loading}>
            {props.loading ? t('ui.setup.finish.report_loading') : t('ui.setup.finish.report_retry')}
          </button>
        ) : null}
        <button
          className="btn btn--primary"
          type="button"
          id="setup-finish-confirm"
          onClick={props.onConfirm}
          disabled={props.completing || report === null}
        >
          {props.completing ? t('ui.setup.finish.confirming') : t('ui.setup.finish.confirm')}
        </button>
      </div>
    </section>
  );
}
