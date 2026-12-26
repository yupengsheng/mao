import { validateAgentAvatarUrl } from './agent-avatar.js';
import { BusinessException } from '../common/business-exception.js';
import { ErrorCode } from '../common/error-code.js';
import type { AgentExperienceService } from './agent-experience.service.js';
import type { AgentSuggestedQuestionService } from './agent-suggested-question.service.js';
import type {
  Agent,
  AgentExperience,
  AgentRepository,
  AgentSuggestedQuestion,
  ExperienceInput,
  SuggestedQuestionInput,
} from './types.js';
import {
  normalizeVisibleRoleIds,
  type AgentRoleVisibilityService,
} from './agent-role-visibility.service.js';

/** Agent 默认模型校验所需的最小模型查询能力 */
export interface AgentModelLookup {
  findById(id: number): Promise<{ id?: number; status?: number | null } | null>;
}

export class AgentService {
  constructor(
    private readonly agentRepo: AgentRepository,
    private readonly experienceService: AgentExperienceService,
    private readonly suggestedQuestionService: AgentSuggestedQuestionService,
    private readonly modelLookup?: AgentModelLookup,
    /** 团队共享目录条目级联删除（Agent 逻辑删除时同步清条目；表无外键，服务层级联）。 */
    private readonly sharedEntryCleanup?: { deleteByAgentId(agentId: number): Promise<void> },
    /** 删除 Agent 时摘掉限定到该 Agent 的角色技能授权。agent_id = 0 的行不删。 */
    private readonly skillGrantCleaner?: { deleteByAgentId(agentId: number): Promise<void> },
    /** 客户端可见角色：写入/清理 agent_role_visibility，列表按角色过滤。 */
    private readonly roleVisibility?: AgentRoleVisibilityService,
  ) {}

  async listAgents(
    userId: number,
    keyword?: string | null,
    includeDisabled = false,
    clientVisibleOnly = false,
    /** true=仅返回未配置 git_allowed_domains 的 Agent（管理后台筛选）。 */
    missingGitAllowedDomains = false,
  ): Promise<Agent[]> {
    const agents = await this.agentRepo.selectList(keyword, includeDisabled, clientVisibleOnly, missingGitAllowedDomains);
    if (clientVisibleOnly && this.roleVisibility != null) {
      return this.roleVisibility.filterAgentsForClient(userId, agents);
    }
    return agents;
  }

  listAgentsPage(
    _userId: number,
    keyword: string | null | undefined,
    includeDisabled: boolean,
    clientVisibleOnly: boolean,
    pageNum?: number,
    pageSize?: number,
    enabled?: boolean,
    missingGitAllowedDomains = false,
    defaultModelId?: number,
  ): Promise<{ records: Agent[]; total: number }> {
    const page = Math.max(1, pageNum ?? 1);
    const size = Math.min(200, Math.max(1, pageSize ?? 20));
    return this.agentRepo.selectPage(
      page, size, keyword, includeDisabled, clientVisibleOnly, enabled, missingGitAllowedDomains, defaultModelId,
    );
  }

  async getAgent(id: number): Promise<Agent> {
    const agent = await this.agentRepo.findById(id);
    if (!agent) {
      throw new BusinessException(ErrorCode.AGENT_NOT_FOUND);
    }
    return agent;
  }

  getDefaultAgent(): Promise<Agent | null> {
    return this.agentRepo.findDefault();
  }

  async requireDefaultAgent(): Promise<Agent> {
    const agent = await this.getDefaultAgent();
    if (!agent) {
      throw new BusinessException(ErrorCode.AGENT_NOT_FOUND, '未配置默认 Agent，请先在管理后台设置');
    }
    return agent;
  }

  async createAgent(
    userId: number,
    name: string,
    description: string | null | undefined,
    systemPrompt: string,
    skillNames: string[] | null | undefined,
    mcpServerIds: number[] | null | undefined,
    httpToolIds: number[] | null | undefined,
    experiences: ExperienceInput[] | null | undefined,
    suggestedQuestions: SuggestedQuestionInput[] | null | undefined,
    isDefault: number | null | undefined,
    defaultModelId: number | null | undefined,
    avatarUrl?: string | null,
    clientVisible?: boolean | null,
    experienceLibraryEnabled?: boolean | null,
    gitAllowedDomains?: string[] | null,
    /** 问题上报按 Agent 开关（2026-11-27）：false=关闭；缺省开启。追加在参数表末尾。 */
    reportIssueEnabled?: boolean | null,
    visibleRoleIds?: unknown,
  ): Promise<Agent> {
    validateAgentAvatarUrl(avatarUrl);
    const clientVisibleFlag = clientVisible === false ? 0 : 1;
    if (isDefault != null && isDefault === 1 && clientVisibleFlag === 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '默认 Agent 必须客户端可见，请先更改默认 Agent 或开启客户端可见');
    }
    const nextVisibleRoleIds = await this.resolveVisibleRoleIdsForWrite(visibleRoleIds, true);
    this.assertDefaultVisibleRoles(isDefault != null && isDefault === 1 ? 1 : 0, nextVisibleRoleIds ?? []);
    // 先校验默认模型再清旧默认旗标：clearDefaultFlag 是独立 UPDATE（自动提交），
    // 若顺序颠倒，校验失败时旧默认旗标已被清掉而新 Agent 尚未 insert → 全库零默认
    // Agent，后续所有会话创建被 requireDefaultAgent() 阻断，且表象与本次失败无关。
    await this.requireEnabledModel(defaultModelId);
    if (isDefault != null && isDefault === 1) {
      await this.agentRepo.clearDefaultFlag();
    }
    const agent: Agent = {
      name,
      description,
      avatarUrl: avatarUrl ?? null,
      systemPrompt,
      creatorId: userId,
      defaultModelId: defaultModelId ?? null,
      isDefault: isDefault != null ? isDefault : 0,
      enabled: 1,
      clientVisible: clientVisibleFlag,
      experienceLibraryEnabled: experienceLibraryEnabled === false ? 0 : 1,
      reportIssueEnabled: reportIssueEnabled === false ? 0 : 1,
    };
    if (skillNames != null && skillNames.length > 0) {
      agent.skillNames = JSON.stringify(skillNames);
    }
    if (mcpServerIds != null && mcpServerIds.length > 0) {
      agent.mcpServerIds = JSON.stringify(mcpServerIds);
    }
    if (httpToolIds != null && httpToolIds.length > 0) {
      agent.httpToolIds = JSON.stringify(httpToolIds);
    }
    if (gitAllowedDomains != null) {
      // '[]'（显式禁止）必须保留，不做「空数组 → null」折叠
      agent.gitAllowedDomains = JSON.stringify(gitAllowedDomains);
    }
    await this.agentRepo.insert(agent, async (tx, id) => {
      if (this.roleVisibility != null && nextVisibleRoleIds != null) {
        await this.roleVisibility.replaceVisibleRoles(id, nextVisibleRoleIds, tx);
      }
    });

    if (experiences != null) {
      await this.experienceService.syncExperiences(agent.id!, experiences);
    }
    if (suggestedQuestions != null) {
      await this.suggestedQuestionService.syncSuggestedQuestions(agent.id!, suggestedQuestions);
    }

    return agent;
  }

  async updateAgent(
    operatorId: number,
    id: number,
    name: string | null | undefined,
    description: string | null | undefined,
    systemPrompt: string | null | undefined,
    skillNames: string[] | null | undefined,
    mcpServerIds: number[] | null | undefined,
    httpToolIds: number[] | null | undefined,
    experiences: ExperienceInput[] | null | undefined,
    suggestedQuestions: SuggestedQuestionInput[] | null | undefined,
    isDefault: number | null | undefined,
    defaultModelId: number | null | undefined,
    avatarUrl?: string | null,
    clientVisible?: boolean | null,
    experienceLibraryEnabled?: boolean | null,
    gitAllowedDomains?: string[] | null,
    /** 问题上报按 Agent 开关（2026-11-27）：undefined/null=不修改；false=关闭；true=开启。 */
    reportIssueEnabled?: boolean | null,
    visibleRoleIds?: unknown,
  ): Promise<Agent> {
    validateAgentAvatarUrl(avatarUrl);
    const agent = await this.getAgent(id);
    const nextClientVisible = clientVisible == null
      ? (agent.clientVisible ?? 1)
      : (clientVisible ? 1 : 0);
    // 默认 Agent 必须客户端可见：同一次请求同时改两个字段时，用合并后的最终状态判断
    const nextIsDefault = isDefault == null ? (agent.isDefault ?? 0) : isDefault;
    if (nextIsDefault === 1 && nextClientVisible === 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '默认 Agent 必须客户端可见，请先更改默认 Agent 或开启客户端可见');
    }
    const nextVisibleRoleIds = await this.resolveVisibleRoleIdsForWrite(visibleRoleIds, false);
    const effectiveRoleIds = nextVisibleRoleIds
      ?? (this.roleVisibility != null ? await this.roleVisibility.listVisibleRoleIds(id) : []);
    this.assertDefaultVisibleRoles(nextIsDefault, effectiveRoleIds, nextVisibleRoleIds != null);
    if (avatarUrl !== undefined) agent.avatarUrl = avatarUrl;
    if (name != null) agent.name = name;
    if (description != null) agent.description = description;
    if (systemPrompt != null) agent.systemPrompt = systemPrompt;
    if (skillNames != null) {
      agent.skillNames = skillNames.length === 0 ? null : JSON.stringify(skillNames);
    }
    if (mcpServerIds != null) {
      agent.mcpServerIds = mcpServerIds.length === 0 ? null : JSON.stringify(mcpServerIds);
    }
    if (httpToolIds != null) {
      agent.httpToolIds = httpToolIds.length === 0 ? null : JSON.stringify(httpToolIds);
    }
    if (defaultModelId !== undefined) {
      await this.requireEnabledModel(defaultModelId);
      agent.defaultModelId = defaultModelId;
    }
    if (clientVisible != null) {
      agent.clientVisible = nextClientVisible;
    }
    if (experienceLibraryEnabled != null) {
      agent.experienceLibraryEnabled = experienceLibraryEnabled ? 1 : 0;
    }
    if (gitAllowedDomains !== undefined) {
      // 四态：undefined=不修改；null=清空；[]=显式禁止；非空=白名单。
      agent.gitAllowedDomains = gitAllowedDomains == null ? null : JSON.stringify(gitAllowedDomains);
    }
    if (reportIssueEnabled != null) {
      agent.reportIssueEnabled = reportIssueEnabled ? 1 : 0;
    }
    if (isDefault != null) {
      if (isDefault === 1) {
        if (agent.enabled === 0) {
          throw new BusinessException(ErrorCode.PARAM_INVALID, '已停用的 Agent 不能设为默认，请先启用');
        }
        await this.agentRepo.clearDefaultFlag();
      }
      agent.isDefault = isDefault;
    }
    await this.agentRepo.updateById(agent, operatorId, systemPrompt != null, async (tx) => {
      if (this.roleVisibility != null && nextVisibleRoleIds != null) {
        await this.roleVisibility.replaceVisibleRoles(id, nextVisibleRoleIds, tx);
      }
    });

    await this.experienceService.syncExperiences(id, experiences);
    await this.suggestedQuestionService.syncSuggestedQuestions(id, suggestedQuestions);
    return agent;
  }

  async listPromptVersions(id: number) {
    await this.getAgent(id);
    return this.agentRepo.listPromptVersions(id);
  }

  async listPromptVersionsPaged(id: number, pageNum: number, pageSize: number) {
    await this.getAgent(id);
    return this.agentRepo.listPromptVersionsPaged(id, pageNum, pageSize);
  }

  async rollbackPrompt(id: number, version: number, operatorId: number): Promise<Agent> {
    if (!Number.isSafeInteger(version) || version <= 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '版本号必须为正整数');
    }
    return this.agentRepo.rollbackPrompt(id, version, operatorId);
  }

  async setEnabled(id: number, enabled: boolean): Promise<Agent> {
    const agent = await this.getAgent(id);
    const next = enabled ? 1 : 0;
    if (next === 0 && agent.isDefault === 1) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '不能停用默认 Agent，请先指定其他默认 Agent');
    }
    if ((agent.enabled ?? 1) !== next) {
      await this.agentRepo.updateEnabled(id, next);
      agent.enabled = next;
    }
    return agent;
  }

  /** 团队经验库开关（技术方案 2026-10-24）：只改标记位，挂载/注入在各自装配点按位判定。 */
  async setExperienceLibraryEnabled(id: number, enabled: boolean): Promise<Agent> {
    const agent = await this.getAgent(id);
    const next = enabled ? 1 : 0;
    if ((agent.experienceLibraryEnabled ?? 1) !== next) {
      await this.agentRepo.updateExperienceLibraryEnabled(id, next);
      agent.experienceLibraryEnabled = next;
    }
    return agent;
  }

  async deleteAgent(id: number): Promise<void> {
    const agent = await this.getAgent(id);
    if (agent.isDefault != null && agent.isDefault === 1) {
      throw new BusinessException(ErrorCode.AGENT_IS_DEFAULT);
    }
    await this.experienceService.deleteByAgentId(id);
    await this.suggestedQuestionService.deleteByAgentId(id);
    await this.sharedEntryCleanup?.deleteByAgentId(id);
    await this.skillGrantCleaner?.deleteByAgentId(id);
    await this.roleVisibility?.deleteByAgentId(id);
    await this.agentRepo.deleteById(id);
  }

  private async resolveVisibleRoleIdsForWrite(
    input: unknown,
    creating: boolean,
  ): Promise<number[] | undefined> {
    const normalized = normalizeVisibleRoleIds(input, { required: creating });
    if (normalized == null) return undefined;
    if (this.roleVisibility != null) {
      await this.roleVisibility.assertRolesExist(normalized);
    } else if (normalized.length > 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '角色不存在或已删除');
    }
    return normalized;
  }

  private assertDefaultVisibleRoles(
    isDefault: number,
    roleIds: readonly number[],
    replacingRoles = true,
  ): void {
    if (isDefault !== 1 || roleIds.length === 0) return;
    if (replacingRoles) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '默认 Agent 必须对全员可见');
    }
    throw new BusinessException(ErrorCode.PARAM_INVALID, '限制可见的 Agent 不能设为默认，请先清空可见角色');
  }

  /** 默认模型必须存在且启用；null/undefined 表示未配置，直接跳过 */
  private async requireEnabledModel(defaultModelId: number | null | undefined): Promise<void> {
    if (defaultModelId == null) return;
    if (this.modelLookup == null) return;
    const model = await this.modelLookup.findById(defaultModelId);
    if (model == null || model.status !== 1) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '默认模型不存在或未启用');
    }
  }

  async removeSkillNameFromAll(skillName: string): Promise<number> {
    return this.agentRepo.removeSkillName(skillName);
  }

  getAgentExperiences(agentId: number): Promise<AgentExperience[]> {
    return this.experienceService.listByAgentId(agentId);
  }

  getAgentSuggestedQuestions(agentId: number): Promise<AgentSuggestedQuestion[]> {
    return this.suggestedQuestionService.listByAgentId(agentId);
  }
}
