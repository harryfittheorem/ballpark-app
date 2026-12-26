import { ownerPage } from '@/lib/owner/scope';
import Link from "next/link";
import {
  ArrowRight,
  BadgePercent,
  ClipboardCheck,
  FileSignature,
  Gift,
  Layers,
  MessagesSquare,
  PlayCircle,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

import { StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";

const TILES: Array<{ href: string; title: string; body: string; icon: LucideIcon }> = [
  {
    href: "/admin/check-in",
    title: "Check-In",
    body: "Mark athletes as arrived for today's sessions. Real-time across all tablets.",
    icon: ClipboardCheck,
  },
  {
    href: "/admin/redemptions",
    title: "Redemptions",
    body: "Mark front-desk reward redemptions as fulfilled.",
    icon: Gift,
  },
  {
    href: "/admin/training-videos",
    title: "Training videos",
    body: "Curate the Train tab catalog.",
    icon: PlayCircle,
  },
  {
    href: "/admin/messages",
    title: "Messages",
    body: "View all coach–family messages and videos sent through the app.",
    icon: MessagesSquare,
  },
  {
    href: "/admin/waivers",
    title: "Waivers",
    body: "View liability waiver status for every family. Filter by unsigned and export to CSV.",
    icon: FileSignature,
  },
  {
    href: "/admin/settings",
    title: "Tenant settings",
    body: "Configure per-location settings such as the HitTrax Facility ID.",
    icon: Settings,
  },
  {
    href: "/admin/coaches",
    title: "Coaches",
    body: "Manage coach location assignments across facilities.",
    icon: Users,
  },
  {
    href: "/admin/promo-codes",
    title: "Promo Codes",
    body: "Create and manage discount codes for membership signups. Backed by Stripe Coupons.",
    icon: BadgePercent,
  },
  {
    href: "/admin/memberships/plans",
    title: "Membership Plans",
    body: "Add, edit, and hide the upgrade plan tiers shown to parents on the Upgrade Plan screen.",
    icon: Layers,
  },
];

function AdminPage() {
  return (
    <StaffPage>
      <StaffPageHeader eyebrow="Front desk" title="Admin" description="Welcome to the admin area." />

      <nav aria-label="Admin tools" className="st-tiles">
        {TILES.map((tile, index) => {
          const Icon = tile.icon;
          return (
            <Link key={tile.href} href={tile.href} className="st-tile" style={{ ["--i" as string]: index }}>
              <span className="st-tile-icon" aria-hidden="true">
                <Icon size={19} />
              </span>
              <h2 className="st-tile-title">
                {tile.title}
                <ArrowRight size={16} aria-hidden="true" />
              </h2>
              <p className="st-tile-body">{tile.body}</p>
            </Link>
          );
        })}
      </nav>
    </StaffPage>
  );
}

export default ownerPage(AdminPage);
