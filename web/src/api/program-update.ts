import api from '@/api'

/**
 * 程序更新的类型与接口封装。
 *
 * 单独成文件而不是塞进 `api/index.ts`：那块是全局 axios 实例与错误归一化，
 * 这里只描述这一个功能的契约，store 与组件都从这里取类型。
 *
 * 本地原有的作业视角接口（待更新提交、作业日志、历史版本、回滚）
 * 已随旧更新功能整体退役，现在只有程序更新这一套对外接口。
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
   * 容器 / 打包部署没有 git，一键更新要走宿主机更新助手；没有助手时只做版本查询。
   */
  installable: boolean
  /**
   * 更新源是否在受信任白名单内。
   *
   * 只有后端**明确**返回 `false` 才算不可信；字段缺失（旧后端）按可信处理，
   * 避免因为后端版本落后就把更新按钮全禁掉。
   */
  trustedOrigin: boolean
  /** 更新源不可信时的原因（固定文案）。 */
  originReason: string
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
export async function installProgramUpdate(): Promise<{ update: ProgramUpdateState | null }> {
  const res = await api.post('/api/program-update/install', {}, { timeout: 120000, skipErrorToast: true } as any)
  return { update: res.data?.update || null }
}
