/**
 * Tap to Pay on iPhone / Android needs Stripe Terminal in a native binary
 * plus Apple's entitlement. This app does not have that setup, so a tap
 * must never be reported as paid.
 */
export interface TapToPayStatus {
  available: boolean;
  /** What is missing. Empty only when a real reader can take a tap. */
  missing: string[];
}

export function tapToPayStatus(): TapToPayStatus {
  return {
    available: false,
    missing: [
      'Stripe Terminal is not in this app. @stripe/stripe-terminal-react-native is not installed, and @stripe/stripe-react-native cannot take a tap.',
      'This is not an EAS iOS or Android binary, and Apple’s Tap to Pay on iPhone entitlement is not approved. Nothing is submitted to the App Store.',
      'No Terminal location or reader is connected. A test-mode tap is not simulated, so the sale cannot be marked paid.',
    ],
  };
}
