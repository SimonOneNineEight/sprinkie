import { recordOnboardingEvent, type OnboardingEvent } from '../api/client';

export type OnboardingStep = Omit<OnboardingEvent, 'utcOffsetMinutes'>;

/**
 * Sends one step of the Onboarding funnel (#170), once. A send that fails
 * is dropped without a word: the funnel may undercount, but it never slows
 * or interrupts the Onboarding. The phone's UTC offset rides along (east
 * positive, the opposite sign of getTimezoneOffset) so the funnel query can
 * tell the User's calendar days apart.
 */
export function recordOnboardingStep(accessToken: string, step: OnboardingStep): void {
  recordOnboardingEvent(accessToken, {
    ...step,
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
  }).catch(() => {});
}
