import { redirect } from 'next/navigation';

/** Agent Connectors is the only coach setting. */
export default function CoachSettingsPage() {
  redirect('/coach/agents');
}
