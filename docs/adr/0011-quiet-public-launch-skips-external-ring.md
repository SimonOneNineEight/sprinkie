# A quiet public launch replaces the external TestFlight ring

The release plan of 2026-09-29 had two rings before the App Store: internal TestFlight for Simon and the PM (#16), then an external TestFlight group with a shareable link (#61). The external ring was supposed to show whether people who don't know us, with nobody there to explain the app, get through Onboarding and keep journaling for weeks. We skip it (decided 2026-12-02) and go straight to a quiet App Store release in Taiwan and the US. Quiet means no promotion, and the EU stays off, so no trader status has to be declared.

The external ring would have cleared nothing that public review won't. Beta App Review checks a subset of the App Store guidelines that App Review applies in full, and #61's own gates (privacy policy and terms, real icon, Sign in with Apple) are already closed. An unpromoted listing finds its first users slowly, so those first users give the same signal the external ring was meant to collect. #61 is closed as superseded by the launch ticket, #162.

What we give up is a trial that leaves nothing permanent behind. App Store ratings stay. Strangers' Journals are durable from their first Entry and can never be reset (ADR-0007, which holds through launch: the PM's data carries over, with no launch reset). Launching also hits ADR-0004's E2EE checkpoint early; it was held, and E2EE stays deferred. The English sign-off pass (#37) and the round-2 walk (#49) were gates on the external ring. #49's added cases are walked before submission. #37 follows the launch, because English is built, its fixes are copy and layout, and those ship over the air.

The app launches free with no in-app purchases. A paid version may come later, but only as new features on top: nothing free at 1.0 ever moves behind a paywall, because people journal on the assumption that what they have stays theirs. This commitment is internal and appears in neither the listing nor the terms.

Revisit if the launch stops being quiet (promotion, more territories, the EU), since an audience that size deserves the trial this decision skipped.
