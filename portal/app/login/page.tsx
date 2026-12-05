import Link from "next/link";
import { GlassPanel, GlassPublicFrame } from "@/components/glass/GlassPublicFrame";
import { LoginForm } from "./LoginForm";

const REASON_MESSAGES: Record<string, string> = {
  parent:
    "This portal is for coaches and admins. Parents please use the mobile app.",
  invalid: "Email or password is incorrect.",
  missing: "Please enter both email and password.",
  unauthenticated: "Please sign in to continue.",
  signedout: "You have been signed out.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; next?: string }>;
}) {
  const { reason, next } = await searchParams;
  const initialError = reason ? REASON_MESSAGES[reason] : undefined;

  return (
    <GlassPublicFrame
      showBrand
      hero
      footer={
        <>
          Parents — open the Clubhouse by Infinite Hitting mobile app instead.{" "}
          <Link href="/">Home</Link>
        </>
      }
    >
      <GlassPanel className="gx-panel--signin">
        <p className="gx-panel-lede">
          This portal is for coaches and admins.{" "}
          <br />
          Parents please use the mobile app.
        </p>
        <LoginForm initialError={initialError} next={next} />
      </GlassPanel>
    </GlassPublicFrame>
  );
}
