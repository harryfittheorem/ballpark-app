import { TEAM_ROLE_NAME, type TeamRole } from './scopes';

export interface TeamTokenDetails {
  label: string;
  role: TeamRole;
  locations: string[];
  accessToken: string;
  mcpUrl: string;
  expiresAt: string | null;
}

/** What a superadmin pastes to the person who will use the token. Built in the browser; never stored. */
export function setupInstructions(t: TeamTokenDetails): string {
  const expires = t.expiresAt
    ? new Date(t.expiresAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    : 'Never (works until it is revoked)';
  return [
    `Clubhouse team token: ${t.label}`,
    '',
    `Role: ${TEAM_ROLE_NAME[t.role]}`,
    `Locations: ${t.locations.join(', ')}`,
    `Expires: ${expires}`,
    '',
    'In your AI agent, add a remote MCP server (HTTP) with these details. You do not need a Clubhouse login.',
    `Server URL: ${t.mcpUrl}`,
    `Header: Authorization: Bearer ${t.accessToken}`,
    '',
    'Keep this private. Anyone holding this token has the access above. If it is lost or shared by mistake, ask HQ to revoke it and send a new one.',
  ].join('\n');
}
