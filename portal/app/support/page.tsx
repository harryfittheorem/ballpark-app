import type { Metadata } from "next";
import { GlassPublicFrame } from "@/components/glass/GlassPublicFrame";
import { PublicThemeScope } from "@/components/glass/PublicThemeScope";

export const metadata: Metadata = {
  title: "Support — Clubhouse",
  description: "Get help with the Clubhouse app.",
};

export default function SupportPage() {
  return (
    <PublicThemeScope>
    <GlassPublicFrame variant="doc">
      <div className="gx-panel gx-doc text-cream/80">
        <h1 className="mb-4 text-3xl font-bold tracking-tight text-gold">
          Support
        </h1>
        <p className="mb-8 text-lg text-text-light">
          Need help with the Clubhouse app? We&apos;re here for you.
        </p>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gold">
            Contact us
          </h2>
          <p className="text-cream/80 leading-relaxed">
            For account questions, technical issues, data requests, or general
            inquiries, email us at:
          </p>
          <a
            href="mailto:support@fittheorem.com"
            className="mt-3 inline-block text-gold underline text-lg font-medium"
          >
            support@fittheorem.com
          </a>
          <p className="mt-4 text-cream/80 leading-relaxed">
            We typically respond within one business day.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gold">
            Facility support
          </h2>
          <p className="text-cream/80 leading-relaxed">
            For questions about your bookings, memberships, or in-person
            sessions, contact your facility directly. Your facility&apos;s
            contact information is available at the front desk.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gold">
            Common topics
          </h2>
          <ul className="list-disc pl-5 space-y-2 text-cream/80 leading-relaxed">
            <li>
              <strong>Account deletion</strong> — email{" "}
              <a
                href="mailto:privacy@fittheorem.com"
                className="text-gold underline"
              >
                privacy@fittheorem.com
              </a>{" "}
              to request deletion of your account and all associated data.
            </li>
            <li>
              <strong>Password reset</strong> — use the &quot;Forgot
              password&quot; link on the sign-in screen.
            </li>
            <li>
              <strong>Billing and payments</strong> — contact your facility
              directly for membership billing questions.
            </li>
            <li>
              <strong>HitTrax connection issues</strong> — email support with
              your athlete&apos;s name and HitTrax username and we&apos;ll
              investigate.
            </li>
            <li>
              <strong>Privacy questions</strong> — see our{" "}
              <a href="/privacy" className="text-gold underline">
                Privacy Policy
              </a>{" "}
              or email{" "}
              <a
                href="mailto:privacy@fittheorem.com"
                className="text-gold underline"
              >
                privacy@fittheorem.com
              </a>
              .
            </li>
          </ul>
        </section>

        <div className="mt-10 border-t pt-6 text-sm text-text-light">
          <p>
            Clubhouse is operated by Fit Theorem &middot;{" "}
            <a href="/privacy" className="text-gold underline">
              Privacy Policy
            </a>
          </p>
        </div>
      </div>
    </GlassPublicFrame>
    </PublicThemeScope>
  );
}
