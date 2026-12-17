<script setup lang="ts">
import ProgramUpdateCard from '@/components/settings/ProgramUpdateCard.vue'

/**
 * 版本更新。
 *
 * 本地原有的「版本与更新」功能（作业视角：当前运行版本、待更新提交、作业进度与日志、
 * 历史版本与回滚、Docker 宿主机更新助手）已整体移除。页面现在只剩 evolution 的
 * **阶段视角**卡片：一眼看清「现在到哪一步、有没有新版本、能不能更新」。
 *
 * 面板构建号监控（新版就绪后提示刷新）不在这里 —— 那是全局能力，由
 * `stores/app-update` + `PanelStatusBanner` 负责，与本页无关。
 */
</script>

<template>
  <div class="space-y-4">
    <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
      版本更新
    </h3>
    <p class="text-xs text-gray-500 -mt-2 dark:text-gray-400">
      查看当前版本，获取并安装可用更新。账号和设置会保留。
    </p>

    <ProgramUpdateCard :can-update="true" />
  </div>
</template>
