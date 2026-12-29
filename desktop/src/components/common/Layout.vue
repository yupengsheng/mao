<template>
  <div class="layout">
    <TopNav />
    <ConnectionBanner />
    <OpenInClientBanner />
    <main class="layout-main">
      <router-view />
    </main>
    <TerminalPanel />
  </div>
</template>

<script setup lang="ts">
import TopNav from './TopNav.vue'
import ConnectionBanner from './ConnectionBanner.vue'
// 浏览器任务页的「在客户端中打开」提示条（方案 2026-12-26 §4.6）：自身按客户端形态 / 平台 / 路由判定是否渲染
import OpenInClientBanner from './OpenInClientBanner.vue'
import TerminalPanel from '../terminal/TerminalPanel.vue'
</script>

<style scoped>
.layout {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}

.layout-main {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: var(--aw-canvas);
}
</style>
