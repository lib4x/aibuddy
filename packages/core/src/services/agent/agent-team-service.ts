import type { AgentTeam, AgentTeamDetail, AgentTeamMember, AgentTeamMemberDetail } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import type { AgentRepository } from "../../repositories/agent-repository";
import type { AgentTeamRepository } from "../../repositories/agent-team-repository";

export interface AgentTeamService {
  /** Catalogue for `viewerId`: system teams + the viewer's own personal ones. */
  list(viewerId: string): Promise<AgentTeam[]>;
  /** Fetch by id or slug with members resolved to catalogue agents; throws
   *  NOT_FOUND on miss. */
  get(idOrSlug: string): Promise<AgentTeamDetail>;
  /** Create a team. Admins create system teams (owner null, shared); everyone
   *  else creates a personal one owned by `userId`. */
  create(
    userId: string,
    isAdmin: boolean,
    data: {
      slug: string;
      name: string;
      description?: string;
      avatar?: string;
      category?: string;
      highlights?: string[];
      examplePrompts?: string[];
      leadAgentSlug?: string;
      members?: AgentTeamMember[];
    },
  ): Promise<AgentTeam>;
  /** Update a team. Non-admins may only edit their own; system teams are admin-only. */
  update(
    userId: string,
    isAdmin: boolean,
    idOrSlug: string,
    data: {
      name?: string;
      description?: string | null;
      avatar?: string | null;
      category?: string | null;
      highlights?: string[] | null;
      examplePrompts?: string[] | null;
      leadAgentSlug?: string | null;
      members?: AgentTeamMember[] | null;
      isActive?: boolean;
    },
  ): Promise<AgentTeam>;
  /** Delete a team. Non-admins may only delete their own; built-ins are never deletable. */
  remove(userId: string, isAdmin: boolean, idOrSlug: string): Promise<void>;
}

export function createAgentTeamService(repo: AgentTeamRepository, agents: AgentRepository): AgentTeamService {
  async function getDetail(idOrSlug: string): Promise<AgentTeamDetail> {
    const team = await repo.get(idOrSlug);
    if (!team) throw AppError.notFound("Agent team not found");

    // Resolve each slot's slug against the Agent catalogue so the detail view
    // can render real avatars/names. A missing slug degrades to `agent: null`.
    const members: AgentTeamMemberDetail[] = await Promise.all(
      team.members.map(async (m) => ({
        agentSlug: m.agentSlug,
        roleLabel: m.roleLabel,
        agent: await agents.findBySlug(m.agentSlug),
        isLead: team.leadAgentSlug !== null && team.leadAgentSlug === m.agentSlug,
      })),
    );

    const { members: _members, ...summary } = team;
    return { ...summary, members };
  }

  // Manageable when the caller owns it or is an admin (system teams have owner
  // null, so only admins pass). Throws NOT_FOUND on miss.
  async function assertManageable(idOrSlug: string, userId: string, isAdmin: boolean): Promise<AgentTeamDetail> {
    const current = await getDetail(idOrSlug);
    if (!isAdmin && current.ownerId !== userId) {
      throw AppError.forbidden("You can only modify teams you own");
    }
    return current;
  }

  return {
    async list(viewerId: string): Promise<AgentTeam[]> {
      return repo.list(viewerId);
    },

    get: getDetail,

    async create(userId, isAdmin, data): Promise<AgentTeam> {
      const existing = await repo.findBySlug(data.slug);
      if (existing) throw AppError.conflict(`Team with slug "${data.slug}" already exists`);

      const ownerId = isAdmin ? null : userId;
      return repo.create({
        slug: data.slug,
        name: data.name,
        description: data.description ?? null,
        avatar: data.avatar ?? null,
        category: data.category ?? null,
        highlights: data.highlights ?? null,
        examplePrompts: data.examplePrompts ?? null,
        leadAgentSlug: data.leadAgentSlug ?? null,
        members: data.members ?? null,
        ownerId,
      });
    },

    async update(userId, isAdmin, idOrSlug, data): Promise<AgentTeam> {
      const current = await assertManageable(idOrSlug, userId, isAdmin);
      return repo.update(current.id, data);
    },

    async remove(userId, isAdmin, idOrSlug): Promise<void> {
      const current = await assertManageable(idOrSlug, userId, isAdmin);
      if (current.isBuiltin) throw AppError.forbidden("Cannot delete built-in teams");
      await repo.remove(current.id);
    },
  };
}
