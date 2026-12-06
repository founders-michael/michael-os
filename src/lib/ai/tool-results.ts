/**
 * Model-facing shapes for tool results whose source rows carry more than
 * Michael needs. Pure, so what reaches the engine and the model is tested.
 *
 * A tool result goes to services/intelligence and then to the model provider,
 * so it never carries an email address, a user id or an image (CLAUDE.md §10.3):
 * each shape below is an allowlist, not a filter.
 */

/** One organization member as `listOrganizationMembers` returns it. */
export type MemberRow = {
  id?: string;
  name: string | null;
  email?: string | null;
  image?: string | null;
  role: string;
  status: string;
  joinedAt: string;
};

/** The directory Michael may read: who is in the organization and their role. Never how to reach them. */
export function membersForModel(members: readonly MemberRow[], limit = 100) {
  return members.slice(0, limit).map(({ name, role, status, joinedAt }) => ({ name, role, status, joinedAt }));
}
