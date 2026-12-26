---
layout: home

hero:
  name: Synapse
  text: A live mindmap of what your coding agent is planning, thinking, and changing
  tagline: An MCP server and web viewer for Claude Code, Claude Desktop, Cursor, OpenCode, Codex, Windsurf, and any other MCP client.
  image:
    src: /hero.svg
    alt: A Synapse mindmap drawn as a network of neurons
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: View on GitHub
      link: https://github.com/vss96/synapse

features:
  - icon: 🗺️
    title: The plan, live
    details: Tasks with planned, in progress, completed, and blocked statuses update in the viewer as the agent works through them.
  - icon: 🧠
    title: The agent's mental model
    details: Components, data flows, decisions, hypotheses, and risks, joined by labeled arrows, show how the agent understands your code.
  - icon: 📝
    title: What changed, and how
    details: Every touched file is attached to the task that touched it, with symbol-level changes such as add, fix, refactor, rename, remove, and test.
  - icon: 🔌
    title: Works with any MCP client
    details: One command, npx synapse-mindmap init, configures the clients you have installed. You can also add it to any client by hand.
  - icon: ⎇
    title: Git aware
    details: A workspace watcher and git sync attach changed files on their own, so files show up even when the agent forgets to log them.
  - icon: 💾
    title: Local and plain
    details: Each mindmap is a JSON file on your machine. There is no account and no cloud service.
---

<script setup>
import { onMounted, ref } from 'vue'
import { withBase } from 'vitepress'

const demo = ref()

// Autoplay from a script rather than the attribute, so it never starts for people who ask for less motion.
onMounted(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  demo.value.muted = true
  // A browser may refuse autoplay. The poster and the controls are still there.
  demo.value.play().catch(() => {})
})
</script>

<div style="max-width: 1152px; margin: 48px auto 0;">

<video ref="demo" :src="withBase('/demo.mp4')" :poster="withBase('/demo-poster.jpg')" width="1920" height="1080" muted playsinline loop controls preload="metadata" style="display: block; width: 100%; height: auto; border: 1px solid var(--vp-c-divider); border-radius: 8px;" aria-label="Silent demo of the Synapse viewer: an agent's plan and the code it touches drawn as neurons, answering a waiting agent on the overview board, two agents joined by a file they both changed, and the handoff of a finished session"></video>

In the demo, an agent's plan fills in live, and its mental model of the code appears as cells joined to the steps that touch them. When the agent gets stuck, its question turns coral and gets its answer right on the overview board, which also shows which agents need you and which ones changed the same file. Once the last step is done, the session's handoff lists what to settle before you merge.

</div>
