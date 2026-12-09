import { recordOnboardingEvent, type OnboardingEvent } from '../api/client';

/**
 * Sends one Onboarding event to the funnel (#170) as it happens, without
 * retrying. A send that fails is dropped without a word: the funnel may
 * undercount, but it never slows or interrupts the Onboarding. The phone's
 * UTC offset rides along (east positive, the opposite sign of
 * getTimezoneOffset) so the funnel query can tell the User's calendar days
 * apart.
 */
export function sendOnboardingEvent(
  accessToken: string,
  event: Omit<OnboardingEvent, 'utcOffsetMinutes'>,
): void {
  recordOnboardingEvent(accessToken, {
    ...event,
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
  }).catch(() => {});
}
