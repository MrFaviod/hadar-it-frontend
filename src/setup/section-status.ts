// What a configuration section's chip says, and whether verification may move
// on. Pure data rules, kept out of the component so the wizard's honesty is
// testable without a DOM: the service's own statuses are the only words shown,
// a postponement and an accepted risk are never a pass, and a deferred AI step
// reads as postponed even if a later read-back claims otherwise.

import type {
  Checklist,
  ChecklistItem,
  SectionData,
  SectionDetail,
  SectionId,
  SectionSummary,
} from './client';

/**
 * The service's stored statuses: ``passed`` is the only green one. ``declared``
 * is a stated policy the service records as itself — never a pass, never a
 * risk.
 */
export type SectionChip = 'pending' | 'passed' | 'postponed' | 'risk' | 'declared';

// The stored statuses, mirrored from ``client.ts`` (``SECTION_STATUSES``) so
// this module keeps no runtime import: the tests load it without a bundler.
const STORED_STATUSES: readonly SectionChip[] = ['pending', 'passed', 'postponed', 'risk', 'declared'];

function storedStatus(value: string): SectionChip | null {
  return (STORED_STATUSES as readonly string[]).includes(value) ? value as SectionChip : null;
}


/** The settings route that owns each section, in the installed app. */
export const SECTION_ROUTES: Record<SectionId, string> = {
  agent: '#/configuracion/ia',
  appearance: '#/configuracion/apariencia',
  notifications: '#/configuracion/notificaciones',
  monitoring: '#/configuracion/supervision',
  operational: '#/configuracion/sistema',
};

export function chipFor(section: SectionSummary, options: { aiDeferred: boolean }): SectionChip {
  // The wizard cannot verify a provider it did not configure. A deferred AI
  // step reads as a postponement here even when a resumed read-back says
  // ``passed``; the contract keeps it visible and non-blocking.
  if (section.section === 'agent' && options.aiDeferred) return 'postponed';
  return section.status;
}

/**
 * Closed option ids a section offers. The service publishes the appearance
 * presets in the live value; no other section offers a list.
 */
export function choicesFor(section: { section: SectionId; current: SectionData | null }): string[] {
  if (section.section !== 'appearance') return [];
  const ids = section.current?.builtinIds;
  return Array.isArray(ids) ? ids.filter((entry): entry is string => typeof entry === 'string') : [];
}

/**
 * The checklist rows a person has to read. A row that is not required in this
 * mode, or that this release does not offer, asks for nothing and is left out.
 */
export function listedItems(items: ChecklistItem[]): ChecklistItem[] {
  return items.filter((item) => item.status !== 'not_required' && item.status !== 'unavailable');
}

export interface VerifyOutcome {
  passed: number;
  failed: ChecklistItem[];
  missing: ChecklistItem[];
  postponed: ChecklistItem[];
  risk: ChecklistItem[];
  /** A stated policy the service recorded as ``declared``; not a pass. */
  declared: ChecklistItem[];
  /** Required items the service flags as blocking: verification waits. */
  blocked: ChecklistItem[];
}

export function verifyOutcome(checklist: Checklist): VerifyOutcome {
  const passed = checklist.items.filter((item) => item.status === 'passed').length;
  const failed = checklist.items.filter((item) => item.status === 'failed');
  const missing = checklist.items.filter(
    (item) => item.required && item.status === 'pending' && !item.acceptedRisk,
  );
  const postponed = checklist.items.filter((item) => item.status === 'postponed');
  const risk = checklist.items.filter((item) => item.status === 'risk');
  const declared = checklist.items.filter((item) => item.status === 'declared');
  // ``blocking`` is the service's verdict, not a re-derivation here: a
  // required item that is not satisfied blocks, an accepted risk does not.
  const blocked = checklist.items.filter((item) => item.blocking);
  return { passed, failed, missing, postponed, risk, declared, blocked };
}

/**
 * A section after an apply was answered. The read-back, when it arrived, is
 * the only current value the page may show; a read-back that failed clears the
 * live value rather than leaving the pre-apply one on screen. The decision's
 * own status is written only when the service stored a section status —
 * ``applied`` is the origin/session call's word, never a stored status.
 */
export function appliedSection(
  entry: SectionDetail,
  decision: { status: string; required: boolean; postponable: boolean },
  refreshed: SectionDetail | null,
): SectionDetail {
  const base: SectionDetail = refreshed ?? {
    ...entry,
    current: null,
    proposed: null,
    currentUnavailable: true,
  };
  return {
    ...base,
    status: storedStatus(decision.status) ?? base.status,
    required: decision.required,
    postponable: decision.postponable,
  };
}
