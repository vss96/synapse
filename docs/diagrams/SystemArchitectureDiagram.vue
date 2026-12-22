<template>
  <figure class="diagram-frame diag-sys-arch">
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 860 400"
      role="img"
      aria-labelledby="sys-arch-title sys-arch-desc"
      class="diagram-svg"
    >
      <title id="sys-arch-title">Synapse System Architecture</title>
      <desc id="sys-arch-desc">
        The coding agent talks to the Synapse MCP server over stdio. The MCP server watches your git workspace
        and writes mindmaps, locks, claims, and question files into SYNAPSE_DATA_DIR. The local viewer server
        watches SYNAPSE_DATA_DIR, pushes updates over SSE to the browser UI, and writes back git sync,
        archive, and answer actions.
      </desc>
      <defs>
        <marker id="sys-arch-arrow-slate" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="sa-ah-slate" />
        </marker>
        <marker id="sys-arch-arrow-blue" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="sa-ah-blue" />
        </marker>
        <marker id="sys-arch-arrow-green" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="sa-ah-green" />
        </marker>
        <marker id="sys-arch-arrow-purple" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="sa-ah-purple" />
        </marker>
      </defs>

      <!-- Subtle halo around shared data directory -->
      <rect x="272" y="140" width="332" height="122" rx="14" class="sa-data-halo" />

      <!-- Row 1: Coding Agent -->
      <rect x="20" y="26" width="180" height="86" rx="10" class="sa-card sa-card-neutral" />
      <text x="110" y="54" text-anchor="middle" class="sa-title">Coding Agent</text>
      <text x="110" y="75" text-anchor="middle" class="sa-sub">Claude Code, Cursor,</text>
      <text x="110" y="92" text-anchor="middle" class="sa-sub">Codex, OpenCode, …</text>

      <!-- Row 1: Synapse MCP Server -->
      <rect x="280" y="26" width="316" height="86" rx="10" class="sa-card sa-card-blue" />
      <text x="438" y="54" text-anchor="middle" class="sa-title sa-title-blue">Synapse MCP Server</text>
      <text x="438" y="74" text-anchor="middle" class="sa-mono">synapse-mindmap mcp</text>
      <text x="438" y="93" text-anchor="middle" class="sa-sub">tool handlers · watcher · question waiter</text>

      <!-- Row 2: SYNAPSE_DATA_DIR (shared-state spine) -->
      <rect x="280" y="148" width="316" height="106" rx="10" class="sa-card sa-card-amber" />
      <text x="438" y="174" text-anchor="middle" class="sa-mono sa-title-amber">SYNAPSE_DATA_DIR</text>
      <text x="438" y="192" text-anchor="middle" class="sa-sub">~/.synapse/data — only shared state (no database)</text>

      <!-- File chips inside SYNAPSE_DATA_DIR -->
      <rect x="294" y="207" width="72" height="30" rx="6" class="sa-chip" />
      <text x="330" y="226" text-anchor="middle" class="sa-chip-text">&lt;id&gt;.json</text>

      <rect x="373" y="207" width="70" height="30" rx="6" class="sa-chip" />
      <text x="408" y="226" text-anchor="middle" class="sa-chip-text">.json.lock</text>

      <rect x="450" y="207" width="76" height="30" rx="6" class="sa-chip sa-chip-accent" />
      <text x="488" y="226" text-anchor="middle" class="sa-chip-text sa-chip-text-accent">.questions</text>

      <rect x="533" y="207" width="50" height="30" rx="6" class="sa-chip" />
      <text x="558" y="226" text-anchor="middle" class="sa-chip-text">.claim</text>

      <!-- Row 3: Browser UI -->
      <rect x="20" y="288" width="180" height="86" rx="10" class="sa-card sa-card-purple" />
      <text x="110" y="316" text-anchor="middle" class="sa-title sa-title-purple">Browser UI</text>
      <text x="110" y="337" text-anchor="middle" class="sa-sub">Live SVG map, overview,</text>
      <text x="110" y="354" text-anchor="middle" class="sa-sub">inspector &amp; Send box</text>

      <!-- Row 3: Viewer Server -->
      <rect x="280" y="288" width="316" height="86" rx="10" class="sa-card sa-card-green" />
      <text x="438" y="316" text-anchor="middle" class="sa-title sa-title-green">Viewer Server</text>
      <text x="438" y="336" text-anchor="middle" class="sa-mono">synapse-mindmap viewer</text>
      <text x="438" y="355" text-anchor="middle" class="sa-sub">HTTP + SSE on 127.0.0.1:4040</text>

      <!-- Right column: Your Workspace -->
      <rect x="684" y="26" width="156" height="348" rx="10" class="sa-card sa-card-neutral" />
      <text x="762" y="160" text-anchor="middle" class="sa-title">Your</text>
      <text x="762" y="179" text-anchor="middle" class="sa-title">Workspace</text>
      <text x="762" y="205" text-anchor="middle" class="sa-sub">Git repository</text>
      <text x="762" y="222" text-anchor="middle" class="sa-sub">&amp; worktrees</text>
      <rect x="704" y="246" width="116" height="24" rx="5" class="sa-chip" />
      <text x="762" y="262" text-anchor="middle" class="sa-chip-text">.gitignore / HEAD</text>

      <!-- Connectors (zero crossings, strictly horizontal / vertical) -->
      <line x1="204" y1="69" x2="276" y2="69" class="sa-line sa-line-blue" marker-start="url(#sys-arch-arrow-blue)" marker-end="url(#sys-arch-arrow-blue)" />
      <text x="240" y="56" text-anchor="middle" class="sa-edge-label">stdio (MCP)</text>

      <line x1="406" y1="114" x2="406" y2="146" class="sa-line sa-line-blue" marker-start="url(#sys-arch-arrow-blue)" marker-end="url(#sys-arch-arrow-blue)" />
      <text x="418" y="134" text-anchor="start" class="sa-edge-label">atomic writes &amp; Q&amp;A poll</text>

      <line x1="364" y1="256" x2="364" y2="285" class="sa-line sa-line-green" marker-end="url(#sys-arch-arrow-green)" />
      <text x="352" y="275" text-anchor="end" class="sa-edge-label">fs.watch</text>

      <line x1="468" y1="285" x2="468" y2="256" class="sa-line sa-line-purple" marker-end="url(#sys-arch-arrow-purple)" />
      <text x="480" y="275" text-anchor="start" class="sa-edge-label">sync · archive · answer</text>

      <line x1="598" y1="69" x2="680" y2="69" class="sa-line sa-line-slate" marker-start="url(#sys-arch-arrow-slate)" marker-end="url(#sys-arch-arrow-slate)" />
      <text x="639" y="56" text-anchor="middle" class="sa-edge-label">fs.watch</text>
      <text x="639" y="86" text-anchor="middle" class="sa-edge-label">+ git</text>

      <line x1="598" y1="331" x2="680" y2="331" class="sa-line sa-line-slate sa-line-dashed" marker-start="url(#sys-arch-arrow-slate)" marker-end="url(#sys-arch-arrow-slate)" />
      <text x="639" y="318" text-anchor="middle" class="sa-edge-label">Sync Git</text>
      <text x="639" y="348" text-anchor="middle" class="sa-edge-label">+ checkout</text>

      <line x1="276" y1="316" x2="204" y2="316" class="sa-line sa-line-green" marker-end="url(#sys-arch-arrow-green)" />
      <text x="240" y="306" text-anchor="middle" class="sa-edge-label">SSE /events</text>

      <line x1="204" y1="348" x2="276" y2="348" class="sa-line sa-line-purple" marker-end="url(#sys-arch-arrow-purple)" />
      <text x="240" y="365" text-anchor="middle" class="sa-edge-label">HTTP /api/*</text>
    </svg>
    <figcaption class="diagram-caption">
      The MCP server and viewer are separate processes sharing only <code>SYNAPSE_DATA_DIR</code> — including
      <code>.questions</code> files for two-way user answers.
    </figcaption>
  </figure>
</template>

<style>
.diag-sys-arch {
  margin: 20px 0 24px;
  padding: 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);

  --sa-halo: rgba(217, 119, 6, 0.06);
  --sa-neutral-fill: #ffffff;
  --sa-neutral-stroke: #cbd5e1;
  --sa-blue-fill: #eff6ff;
  --sa-blue-stroke: #60a5fa;
  --sa-blue-text: #1d4ed8;
  --sa-amber-fill: #fffbeb;
  --sa-amber-stroke: #f59e0b;
  --sa-amber-text: #b45309;
  --sa-green-fill: #ecfdf5;
  --sa-green-stroke: #34d399;
  --sa-green-text: #047857;
  --sa-purple-fill: #f5f3ff;
  --sa-purple-stroke: #a78bfa;
  --sa-purple-text: #6d28d9;
  --sa-chip-fill: #ffffff;
  --sa-chip-stroke: #e2e8f0;
  --sa-chip-accent-fill: #f5f3ff;
  --sa-chip-accent-stroke: #c4b5fd;
  --sa-chip-accent-text: #6d28d9;
  --sa-title: #0f172a;
  --sa-sub: #475569;
  --sa-mono: #334155;
  --sa-edge: #475569;
  --sa-line-slate: #64748b;
  --sa-line-blue: #2563eb;
  --sa-line-green: #059669;
  --sa-line-purple: #7c3aed;
}

.dark .diag-sys-arch {
  --sa-halo: rgba(245, 158, 11, 0.08);
  --sa-neutral-fill: #1e293b;
  --sa-neutral-stroke: #475569;
  --sa-blue-fill: #172554;
  --sa-blue-stroke: #3b82f6;
  --sa-blue-text: #93c5fd;
  --sa-amber-fill: #2c1e0a;
  --sa-amber-stroke: #d97706;
  --sa-amber-text: #fcd34d;
  --sa-green-fill: #052e23;
  --sa-green-stroke: #10b981;
  --sa-green-text: #6ee7b7;
  --sa-purple-fill: #231844;
  --sa-purple-stroke: #8b5cf6;
  --sa-purple-text: #c4b5fd;
  --sa-chip-fill: #1b1b1f;
  --sa-chip-stroke: #3f3f46;
  --sa-chip-accent-fill: #2e1f5e;
  --sa-chip-accent-stroke: #7c3aed;
  --sa-chip-accent-text: #ddd6fe;
  --sa-title: #f1f5f9;
  --sa-sub: #cbd5e1;
  --sa-mono: #e2e8f0;
  --sa-edge: #cbd5e1;
  --sa-line-slate: #94a3b8;
  --sa-line-blue: #60a5fa;
  --sa-line-green: #34d399;
  --sa-line-purple: #a78bfa;
}

.diag-sys-arch .diagram-svg { display: block; width: 100%; height: auto; }
.diag-sys-arch .diagram-caption { margin-top: 10px; font-size: 13px; line-height: 1.5; color: var(--vp-c-text-2); text-align: center; }

.diag-sys-arch .sa-data-halo { fill: var(--sa-halo); }
.diag-sys-arch .sa-card { stroke-width: 1.5; }
.diag-sys-arch .sa-card-neutral { fill: var(--sa-neutral-fill); stroke: var(--sa-neutral-stroke); }
.diag-sys-arch .sa-card-blue { fill: var(--sa-blue-fill); stroke: var(--sa-blue-stroke); }
.diag-sys-arch .sa-card-amber { fill: var(--sa-amber-fill); stroke: var(--sa-amber-stroke); }
.diag-sys-arch .sa-card-green { fill: var(--sa-green-fill); stroke: var(--sa-green-stroke); }
.diag-sys-arch .sa-card-purple { fill: var(--sa-purple-fill); stroke: var(--sa-purple-stroke); }
.diag-sys-arch .sa-chip { fill: var(--sa-chip-fill); stroke: var(--sa-chip-stroke); stroke-width: 1; }
.diag-sys-arch .sa-chip-accent { fill: var(--sa-chip-accent-fill); stroke: var(--sa-chip-accent-stroke); }
.diag-sys-arch .sa-title { font-family: var(--vp-font-family-base); font-size: 14px; font-weight: 650; fill: var(--sa-title); }
.diag-sys-arch .sa-title-blue { fill: var(--sa-blue-text); }
.diag-sys-arch .sa-title-amber { fill: var(--sa-amber-text); font-size: 13.5px; font-weight: 650; }
.diag-sys-arch .sa-title-green { fill: var(--sa-green-text); }
.diag-sys-arch .sa-title-purple { fill: var(--sa-purple-text); }
.diag-sys-arch .sa-sub { font-family: var(--vp-font-family-base); font-size: 11.5px; fill: var(--sa-sub); }
.diag-sys-arch .sa-mono { font-family: var(--vp-font-family-mono); font-size: 11.5px; fill: var(--sa-mono); }
.diag-sys-arch .sa-chip-text { font-family: var(--vp-font-family-mono); font-size: 10.5px; fill: var(--sa-mono); }
.diag-sys-arch .sa-chip-text-accent { fill: var(--sa-chip-accent-text); font-weight: 600; }
.diag-sys-arch .sa-edge-label { font-family: var(--vp-font-family-mono); font-size: 10.5px; fill: var(--sa-edge); }
.diag-sys-arch .sa-line { stroke-width: 1.6; fill: none; }
.diag-sys-arch .sa-line-dashed { stroke-dasharray: 5 4; }
.diag-sys-arch .sa-line-slate { stroke: var(--sa-line-slate); }
.diag-sys-arch .sa-line-blue { stroke: var(--sa-line-blue); }
.diag-sys-arch .sa-line-green { stroke: var(--sa-line-green); }
.diag-sys-arch .sa-line-purple { stroke: var(--sa-line-purple); }
.diag-sys-arch .sa-ah-slate { fill: var(--sa-line-slate); }
.diag-sys-arch .sa-ah-blue { fill: var(--sa-line-blue); }
.diag-sys-arch .sa-ah-green { fill: var(--sa-line-green); }
.diag-sys-arch .sa-ah-purple { fill: var(--sa-line-purple); }
</style>
