// The operational section's two editors: the production backup declaration and
// the origin/session settings.
//
// A declaration is not an apply: it records a stated policy as ``declared``,
// so its own button says "declare" and the receipt repeats the service's word.
// The origin apply writes the installation file and needs a restart; the page
// says so instead of implying the value is live. Both save in one click: the
// fields arrive filled in with what the page already knows.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { OperationalState, SectionDecision, SectionInput } from './client';
import {
  BACKUP_LOCATION_KINDS,
  backupDeclarationValues,
  changedOriginKeys,
  emptyBackupDeclaration,
  emptyOriginSettings,
  originSettingsValues,
  restartScopeKeys,
  validateBackupDeclaration,
  validateOriginSettings,
  type BackupDeclarationState,
  type BackupField,
  type OriginField,
  type OriginSettingsState,
} from './gap-forms';
import type { Translator } from './strings';

/** Closed choices: the value sent is the Spanish phrase the declaration stores. */
const SCHEDULES = ['daily', 'weekly', 'monthly'] as const;
const RETENTIONS = ['7', '30', '90', '365'] as const;

/** A host only this machine resolves: it is not the address to publish. */
function isLoopback(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

function backupMessage(field: BackupField, state: BackupDeclarationState, t: Translator): string {
  const value = field === 'location_kind' ? state.locationKind : state[field];
  if (!value.trim()) return t('ui.setup.config.error.field_required');
  if (field === 'retention' && !/[0-9]/.test(value)) return t('ui.setup.config.error.retention_number');
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return t('ui.setup.config.error.field_control');
  return t('ui.setup.config.error.field_too_long');
}

function originMessage(field: OriginField, state: OriginSettingsState, t: Translator): string {
  const value = field === 'auth_origin' ? state.origin : field === 'auth_cookie_name' ? state.cookieName : state.sessionMinutes;
  if (!value.trim()) return t('ui.setup.config.error.field_required');
  if (field === 'auth_origin') return t('ui.setup.config.error.origin');
  if (field === 'auth_cookie_name') return t('ui.setup.config.error.cookie_name');
  return t('ui.setup.config.error.session_minutes');
}

interface FormProps {
  t: Translator;
  busy: boolean;
  ownerName: string | null;
  receipt: SectionDecision | null;
  state: OperationalState | null;
  onApply: (section: 'operational', values: SectionInput) => void;
  onDeclare: (section: 'operational', values: SectionInput) => void;
}

function BackupDeclarationForm(props: FormProps) {
  const { t, busy, receipt } = props;
  const [draft, setDraft] = useState<BackupDeclarationState>(() => ({
    ...emptyBackupDeclaration(),
    schedule: t('ui.setup.config.backup.schedule_daily'),
    retention: t('ui.setup.config.backup.retention_30'),
    responsible: props.ownerName ?? '',
  }));
  const [error, setError] = useState<BackupField | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  const set = (field: keyof BackupDeclarationState, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const problem = validateBackupDeclaration(draft);
    setError(problem);
    if (problem) {
      errorRef.current?.focus();
      return;
    }
    props.onDeclare('operational', backupDeclarationValues(draft));
  }

  const id = (field: string) => `setup-backup-${field}`;
  const describedBy = error ? 'setup-backup-error' : undefined;

  return (
    <form className="setup-config__form" onSubmit={submit} noValidate data-setup-backup-form>
      <h4>{t('ui.setup.config.backup.title')}</h4>
      {error ? (
        <div className="form-alert" role="alert" tabIndex={-1} ref={errorRef} id="setup-backup-error" data-setup-gap-error="backup">
          {backupMessage(error, draft, t)}
        </div>
      ) : null}
      <div className="setup-config__row">
        <div className="field">
          <label htmlFor={id('target')}>{t('ui.setup.config.field.target')}</label>
          <div className="input-shell">
            <input
              id={id('target')}
              type="text"
              value={draft.target}
              maxLength={200}
              required
              aria-invalid={error === 'target' ? true : undefined}
              aria-describedby={describedBy}
              disabled={busy}
              onChange={(event) => set('target', event.target.value)}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor={id('location_kind')}>{t('ui.setup.config.field.location_kind')}</label>
          <div className="input-shell">
            <select
              id={id('location_kind')}
              value={draft.locationKind}
              required
              aria-invalid={error === 'location_kind' ? true : undefined}
              aria-describedby={describedBy}
              disabled={busy}
              onChange={(event) => set('locationKind', event.target.value)}
            >
              <option value="">{t('ui.setup.config.choose')}</option>
              {BACKUP_LOCATION_KINDS.map((kind) => (
                <option key={kind} value={kind}>{t(`ui.setup.config.field.backup_kind_${kind}`)}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <div className="setup-config__row">
        <div className="field">
          <label htmlFor={id('schedule')}>{t('ui.setup.config.field.schedule')}</label>
          <div className="input-shell">
            <select
              id={id('schedule')}
              value={draft.schedule}
              aria-invalid={error === 'schedule' ? true : undefined}
              aria-describedby={describedBy}
              disabled={busy}
              onChange={(event) => set('schedule', event.target.value)}
            >
              {SCHEDULES.map((key) => {
                const label = t(`ui.setup.config.backup.schedule_${key}`);
                return <option key={key} value={label}>{label}</option>;
              })}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor={id('retention')}>{t('ui.setup.config.field.retention')}</label>
          <div className="input-shell">
            <select
              id={id('retention')}
              value={draft.retention}
              aria-invalid={error === 'retention' ? true : undefined}
              aria-describedby={describedBy}
              disabled={busy}
              onChange={(event) => set('retention', event.target.value)}
            >
              {RETENTIONS.map((key) => {
                const label = t(`ui.setup.config.backup.retention_${key}`);
                return <option key={key} value={label}>{label}</option>;
              })}
            </select>
          </div>
        </div>
      </div>
      <div className="field">
        <label htmlFor={id('responsible')}>{t('ui.setup.config.field.responsible')}</label>
        <div className="input-shell">
          <input
            id={id('responsible')}
            type="text"
            value={draft.responsible}
            maxLength={120}
            required
            aria-invalid={error === 'responsible' ? true : undefined}
            aria-describedby={describedBy}
            disabled={busy}
            onChange={(event) => set('responsible', event.target.value)}
          />
        </div>
      </div>
      <div className="setup__ai-actions">
        <button className="btn btn--secondary" type="submit" data-setup-backup-declare disabled={busy}>
          {t('ui.setup.config.backup.declare')}
        </button>
      </div>
      {receipt?.operational?.backupPolicy ? (
        <p className="field__hint" data-setup-backup-receipt>
          {t('ui.setup.config.backup.receipt', {
            by: receipt.operational.backupPolicy.declaredBy ?? t('ui.setup.config.no_value'),
          })}
        </p>
      ) : null}
    </form>
  );
}

function OriginSettingsForm(props: FormProps & { titled: boolean }) {
  const { t, busy } = props;
  const [draft, setDraft] = useState<OriginSettingsState>(() => ({
    ...emptyOriginSettings(),
    origin: typeof window === 'undefined' ? '' : window.location.origin,
  }));
  const [error, setError] = useState<OriginField | null>(null);
  const [restartApplies, setRestartApplies] = useState<string[]>([]);
  const errorRef = useRef<HTMLDivElement>(null);
  // Editing starts from the address the installation already answers on, never
  // from whatever host this browser happens to be using.
  const savedOrigin = props.state?.effective.find((setting) => setting.key === 'auth_origin')?.value;
  useEffect(() => {
    if (savedOrigin) setDraft((current) => ({ ...current, origin: savedOrigin }));
  }, [savedOrigin]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const problem = validateOriginSettings(draft);
    setError(problem);
    if (problem) {
      errorRef.current?.focus();
      return;
    }
    const values = originSettingsValues(draft);
    setRestartApplies(changedOriginKeys(values, props.state));
    props.onApply('operational', values);
  }

  const set = (field: keyof OriginSettingsState, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };
  const id = (field: string) => `setup-origin-${field}`;
  const describedBy = error ? 'setup-origin-error' : undefined;
  const advancedError = error === 'auth_origin' || error === 'auth_cookie_name' || error === 'auth_session_minutes_default';
  // The address the installation already answers on is a fact, not a question.
  const currentOrigin = props.state?.effective.find((setting) => setting.key === 'auth_origin')?.value
    ?? draft.origin;
  // A loopback address is this machine, not the address the installation will
  // answer on; printing it as a public fact reads as a product about to ship
  // on localhost. The real value stays in Avanzado.
  const privateOrigin = isLoopback(currentOrigin);

  return (
    <form className="setup-config__form" onSubmit={submit} noValidate data-setup-origin-form>
      {props.titled ? <h4>{t('ui.setup.config.origin.title')}</h4> : null}
      {error && !advancedError ? (
        <div className="form-alert" role="alert" tabIndex={-1} ref={errorRef} id="setup-origin-error" data-setup-gap-error="origin">
          {originMessage(error, draft, t)}
        </div>
      ) : null}
      <dl className="setup__receipt" data-setup-origin-current-value>
        <div>
          <dt>{t('ui.setup.config.field.auth_origin')}</dt>
          <dd data-setup-origin-current>{privateOrigin ? t('ui.setup.config.origin.local') : currentOrigin}</dd>
        </div>
      </dl>
      <details className="setup-config__advanced" open={advancedError || undefined}>
        <summary>{t('ui.setup.config.advanced')}</summary>
        {advancedError && error ? (
          <div className="form-alert" role="alert" tabIndex={-1} ref={errorRef} id="setup-origin-error" data-setup-gap-error="origin">
            {originMessage(error, draft, t)}
          </div>
        ) : null}
        <div className="field">
          <label htmlFor={id('auth_origin')}>{t('ui.setup.config.field.auth_origin')}</label>
          <div className="input-shell">
            <input
              id={id('auth_origin')}
              type="text"
              value={draft.origin}
              maxLength={200}
              aria-invalid={error === 'auth_origin' ? true : undefined}
              aria-describedby={describedBy}
              disabled={busy}
              onChange={(event) => set('origin', event.target.value)}
            />
          </div>
        </div>
        <div className="setup-config__row">
          <div className="field">
            <label htmlFor={id('auth_cookie_name')}>{t('ui.setup.config.field.auth_cookie_name')}</label>
            <div className="input-shell">
              <input
                id={id('auth_cookie_name')}
                type="text"
                value={draft.cookieName}
                maxLength={120}
                aria-invalid={error === 'auth_cookie_name' ? true : undefined}
                aria-describedby={describedBy}
                disabled={busy}
                onChange={(event) => set('cookieName', event.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor={id('auth_session_minutes_default')}>{t('ui.setup.config.field.auth_session_minutes_default')}</label>
            <div className="input-shell">
              <input
                id={id('auth_session_minutes_default')}
                type="text"
                inputMode="numeric"
                value={draft.sessionMinutes}
                maxLength={6}
                aria-invalid={error === 'auth_session_minutes_default' ? true : undefined}
                aria-describedby={describedBy}
                disabled={busy}
                onChange={(event) => set('sessionMinutes', event.target.value)}
              />
            </div>
          </div>
        </div>
        <label className="setup-config__check" htmlFor={id('auth_cookie_secure')}>
          <input
            id={id('auth_cookie_secure')}
            type="checkbox"
            checked={draft.cookieSecure !== 'false'}
            disabled={busy}
            onChange={(event) => set('cookieSecure', String(event.target.checked))}
          />
          {t('ui.setup.config.field.auth_cookie_secure')}
        </label>
        <div className="setup__ai-actions">
          <button className="btn btn--secondary" type="submit" data-setup-origin-apply disabled={busy}>
            {t('ui.setup.config.apply')}
          </button>
        </div>
      </details>
      <RestartNotice t={t} state={props.state} saved={props.receipt?.status === 'applied'} changed={restartApplies} />
    </form>
  );
}

function RestartNotice({ t, state, saved, changed }: {
  t: Translator;
  state: OperationalState | null;
  saved: boolean;
  changed: string[];
}) {
  // Only a save that changed the address or the session asks for a restart;
  // saving the same values again is not news. The notice names what changed
  // instead of saying that something will apply.
  if (!saved || changed.length === 0 || restartScopeKeys(state).length === 0) return null;
  const address = changed.includes('auth_origin');
  const session = changed.some((key) => key !== 'auth_origin');
  const message = address && session
    ? t('ui.setup.config.restart.both')
    : address
      ? t('ui.setup.config.restart.origin')
      : t('ui.setup.config.restart.session');
  return (
    <p className="form-note" role="note" data-setup-restart>
      <span data-setup-restart-notice>{message}</span>
    </p>
  );
}

export interface OperationalFormsProps extends FormProps {
  /** The backup declaration only exists in production. */
  prod: boolean;
}

export function OperationalForms(props: OperationalFormsProps) {
  return (
    <div className="setup-config__forms" data-setup-operational-forms>
      {props.prod ? <BackupDeclarationForm {...props} /> : null}
      <OriginSettingsForm {...props} titled={props.prod} />
    </div>
  );
}
