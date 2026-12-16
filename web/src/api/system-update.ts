import api from '@/api'

/**
 * 在线更新与版本回滚的类型与接口封装。
 *
 * 单独成文件而不是塞进 `api/index.ts`：那块是全局 axios 实例与错误归一化，
 * 这里只描述这一个功能的契约，store 与组件都从这里取类型。
 */

export interface IncomingCommitInfo {
  hash: string
  shortHash: string
  subject: string
  author: string
  timestampMs: number
}

export interface PanelUpdateJobState {
  id: string
  action: 'update' | 'rollback' | 'snapshot'
  pid?: number
  status: 'running' | 'succeeded' | 'failed'
  phase: string
  detail?: string
  startedAt: number
  updatedAt: number
  finishedAt?: number
  exitCode?: number | null
  error?: string
  fromCommit?: string
  targetCommit?: string
  releaseId?: string
  recentLines: string[]
}

export interface ReleaseCompatInfo {
  compatible: boolean
  outdated: boolean
  reasons: string[]
}

export interface RollbackReleaseItem {
  releaseId: string
  kind: 'backend' | 'web'
  createdAt: number
  commit: string
  shortCommit: string
  commitSubject: string
  version: string
  build: number
  pairedReleaseId: string
  sizeBytes: number
  isActive: boolean
  isPrevious: boolean
  canRollback: boolean
  canDelete: boolean
  compat: ReleaseCompatInfo
}

export interface ReleasesSummary {
  totalCount: number
  rollbackableCount: number
  incompatibleCount: number
  totalSizeBytes: number
  incompatibleSizeBytes: number
  orphanWebCount: number
  orphanSizeBytes: number
  activeBackendId: string
  activeWebId: string
  activeVersion: string
  activeBuild: number
}

/** 远端版本信息：容器/打包部署没有 git，靠读远端 version.json 比对版本号。 */
export interface RemoteVersionInfo {
  repo: string
  branch: string
  version: string
  build: number
  summary: string
  commit: string
  updatedAt: string
}

/** 宿主机更新助手：容器部署下一键更新的执行者（独立容器，挂着 docker.sock）。 */
export interface DockerUpdateAgentStatus {
  available: boolean
  startedAt: number | null
  heartbeatAt: number | null
  projectDir: string
  protocol: number
  heartbeatFile: string
  reason: string
}

/**
 * 程序更新状态（阶段视角）。
 *
 * 这是从 evolution 移植的**阶段化**契约：`phase` 回答「这次更新走到哪一步」，
 * 与下面的 `SystemUpdateStatus`（作业视角：后台任务跑没跑完）粒度不同，两套并存。
 */
export interface ProgramUpdateState {
  /** idle / current / available / manual / queued / applying / applied / failed / unavailable … */
  phase: string
  /** 阶段中文标签，后端已经翻好，前端直接显示。 */
  phaseLabel: string
  currentVersion: string | null
  latestVersion: string | null
  /** 确实有可安装的新版本。 */
  updateAvailable: boolean
  /** 阶段对应的说明文案。 */
  message: string
  updatedAt: number
  /** 官方发布页；来源不可信、需要用户按原部署方式更新时给出。 */
  releasePage: string
  canUpdate: boolean
  /**
   * 这套部署方式能不能在面板里点「安装」。
   *
   * 容器 / 打包部署没有 git，一键更新要走宿主机更新助手（`VersionUpdatePanel`
   * 的 Docker 区块）。那种部署下阶段卡片只做版本查询。
   */
  installable: boolean
}

export interface SystemUpdateStatus {
  mode: 'source' | 'docker' | 'packaged' | 'unknown'
  gitSupported: boolean
  unsupportedReason: string
  applySupported: boolean
  applyUnsupportedReason: string
  repoRoot: string
  branch: string
  detached: boolean
  commit: string
  shortCommit: string
  commitSubject: string
  startupCommit: string
  needsApply: boolean
  upstream: string
  remote: string
  remoteBranch: string
  behindCount: number
  aheadCount: number
  dirtyFiles: string[]
  incomingCommits: IncomingCommitInfo[]
  canCheck: boolean
  canPull: boolean
  canApply: boolean
  jobBusy: boolean
  lastCheckedAt: number | null
  lastCheckError: string
  lastPulledAt: number | null
  job: PanelUpdateJobState | null
  releases: RollbackReleaseItem[]
  releasesSummary: ReleasesSummary | null
  webBuildId: string
  webVersion: string

  /** 本地版本（仓库根 version.json，缺失时退到前端构建产物里的版本）。 */
  localVersion: string
  localBuild: number
  /** 远端版本；没查过时为 null。 */
  remoteVersion: RemoteVersionInfo | null
  /** 远端确实比本地新（按 build 号优先比较）。 */
  hasNewVersion: boolean
  remoteCheckedAt: number | null
  remoteCheckError: string
  /** 容器部署时给用户在宿主机执行的命令；其它模式为空串。 */
  deployCommand: string
  /** 容器部署时在宿主机启用更新助手的命令；其它模式为空串。 */
  agentEnableCommand: string
  /** 宿主机更新助手状态；非容器模式下 available 恒为 false。 */
  dockerAgent: DockerUpdateAgentStatus
  /** 前端构建产物记录的构建次数，版本号兜底用。 */
  webBuild: number

  /** 程序更新阶段机的当前阶段（阶段视角，与 job 并存）。 */
  programUpdatePhase: string
  /** 阶段中文标签。 */
  programUpdatePhaseLabel: string
  /** 官方发布通道读到的最新稳定版本号。 */
  publishedVersion: string | null
  /** 官方发布页。 */
  releasePage: string
  /** 更新源是否在受信任白名单内。 */
  trustedOrigin: boolean
  /** 更新源不可信时的原因（固定文案）。 */
  originReason: string
}

export async function fetchSystemUpdateStatus(): Promise<SystemUpdateStatus> {
  const res = await api.get('/api/system-update/status')
  return res.data?.data
}

export async function fetchSystemUpdateJob(): Promise<{ job: PanelUpdateJobState | null, log: string }> {
  const res = await api.get('/api/system-update/job')
  return res.data?.data || { job: null, log: '' }
}

/** 读取程序更新阶段状态。 */
export async function fetchProgramUpdateState(): Promise<ProgramUpdateState | null> {
  const res = await api.get('/api/program-update')
  return res.data?.update || null
}

/** 检查新版本。 */
export async function checkProgramUpdate(): Promise<ProgramUpdateState | null> {
  const res = await api.post('/api/program-update/check')
  return res.data?.update || null
}

/** 安装更新。失败时后端回 409 + 固定文案。 */
export async function installProgramUpdate(): Promise<{ update: ProgramUpdateState | null, job: PanelUpdateJobState | null }> {
  const res = await api.post('/api/program-update/install', {}, { timeout: 120000, skipErrorToast: true } as any)
  return { update: res.data?.update || null, job: res.data?.job || null }
}
