<template>
  <figure class="diagram-frame diag-varch">
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 920 330"
      role="img"
      aria-labelledby="varch-title varch-desc"
      class="diagram-svg"
    >
      <title id="varch-title">Browser Viewer Rendering Pipeline</title>
      <desc id="varch-desc">
        Left-to-right diagram of the framework-free viewer bundle (viewer/app.ts to dist/web/app.js).
        Inputs from SSE /events, HTTP /api/*, and localStorage update state.ts and answer.ts, which feed
        pure unit-tested modules such as neuron-layout.ts, neuron-shape.ts, layout.ts, map-motion.ts, overlaps.ts, and
        agent-lanes.ts, driving the SVG canvas, camera transitions, minimap, and sidebar panels.
      </desc>
      <defs>
        <marker id="varch-arrow-slate" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="va-ah-slate" />
        </marker>
        <marker id="varch-arrow-blue" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="va-ah-blue" />
        </marker>
        <marker id="varch-arrow-green" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="va-ah-green" />
        </marker>
      </defs>

      <!-- Column headers -->
      <text x="103" y="26" text-anchor="middle" class="va-col-label">Inputs</text>
      <text x="299" y="26" text-anchor="middle" class="va-col-label">State</text>
      <text x="532" y="26" text-anchor="middle" class="va-col-label">Pure Logic (no DOM)</text>
      <text x="795" y="26" text-anchor="middle" class="va-col-label">Views &amp; Motion</text>

      <!-- Col 1: Inputs -->
      <rect x="20" y="46" width="166" height="68" rx="9" class="va-card va-card-green" />
      <text x="103" y="72" text-anchor="middle" class="va-mono va-title-green">SSE /events</text>
      <text x="103" y="90" text-anchor="middle" class="va-sub">mindmap_updated</text>
      <text x="103" y="105" text-anchor="middle" class="va-sub">questions · deleted</text>

      <rect x="20" y="130" width="166" height="68" rx="9" class="va-card va-card-purple" />
      <text x="103" y="156" text-anchor="middle" class="va-mono va-title-purple">HTTP /api/*</text>
      <text x="103" y="174" text-anchor="middle" class="va-sub">load · sync-git</text>
      <text x="103" y="189" text-anchor="middle" class="va-sub">archive · answer</text>

      <rect x="20" y="214" width="166" height="76" rx="9" class="va-card va-card-neutral" />
      <text x="103" y="240" text-anchor="middle" class="va-mono va-title-neutral">localStorage</text>
      <text x="103" y="259" text-anchor="middle" class="va-sub">pins · collapsed</text>
      <text x="103" y="275" text-anchor="middle" class="va-sub">seen · viewed marks</text>

      <!-- Col 2: Central State -->
      <rect x="224" y="64" width="150" height="208" rx="10" class="va-card va-card-blue" />
      <text x="299" y="92" text-anchor="middle" class="va-title va-title-blue">app.ts store</text>

      <rect x="238" y="108" width="122" height="54" rx="7" class="va-chip" />
      <text x="299" y="131" text-anchor="middle" class="va-chip-mono">state.ts</text>
      <text x="299" y="148" text-anchor="middle" class="va-chip-sub">doc · sessions · filters</text>

      <rect x="238" y="174" width="122" height="54" rx="7" class="va-chip" />
      <text x="299" y="197" text-anchor="middle" class="va-chip-mono">answer.ts</text>
      <text x="299" y="214" text-anchor="middle" class="va-chip-sub">states · drafts · sent</text>

      <text x="299" y="254" text-anchor="middle" class="va-mono va-foot-blue">calls render()</text>

      <!-- Col 3: Pure Logic (unit-tested without DOM) -->
      <rect x="412" y="42" width="240" height="252" rx="10" class="va-group-pure" />
      <text x="532" y="64" text-anchor="middle" class="va-group-title">Unit-tested in bun:test</text>

      <rect x="426" y="76" width="212" height="29" rx="6" class="va-chip" />
      <text x="532" y="95" text-anchor="middle" class="va-chip-mono">neuron-layout.ts · layout.ts</text>

      <rect x="426" y="112" width="212" height="29" rx="6" class="va-chip va-chip-highlight" />
      <text x="532" y="131" text-anchor="middle" class="va-chip-mono va-chip-mono-hi">neuron-shape.ts · map-motion.ts</text>

      <rect x="426" y="148" width="212" height="29" rx="6" class="va-chip" />
      <text x="532" y="167" text-anchor="middle" class="va-chip-mono">overlaps.ts · agent-lanes.ts</text>

      <rect x="426" y="184" width="212" height="29" rx="6" class="va-chip" />
      <text x="532" y="203" text-anchor="middle" class="va-chip-mono">timeline.ts · now-next.ts</text>

      <rect x="426" y="220" width="212" height="29" rx="6" class="va-chip" />
      <text x="532" y="239" text-anchor="middle" class="va-chip-mono">camera.ts · minimap-geometry.ts</text>

      <rect x="426" y="256" width="212" height="29" rx="6" class="va-chip" />
      <text x="532" y="275" text-anchor="middle" class="va-chip-mono">search.ts · seen.ts · viewed.ts</text>

      <!-- Col 4: Views & Motion -->
      <rect x="690" y="46" width="210" height="114" rx="10" class="va-card va-card-blue" />
      <text x="795" y="72" text-anchor="middle" class="va-title va-title-blue">Canvas</text>
      <rect x="704" y="84" width="182" height="28" rx="6" class="va-chip" />
      <text x="795" y="102" text-anchor="middle" class="va-chip-mono">svg-render · neuron-render</text>
      <rect x="704" y="120" width="182" height="28" rx="6" class="va-chip" />
      <text x="795" y="138" text-anchor="middle" class="va-chip-mono">canvas.ts · minimap.ts</text>

      <rect x="690" y="176" width="210" height="114" rx="10" class="va-card va-card-neutral" />
      <text x="795" y="202" text-anchor="middle" class="va-title va-title-neutral">Panels</text>
      <rect x="704" y="214" width="182" height="28" rx="6" class="va-chip" />
      <text x="795" y="232" text-anchor="middle" class="va-chip-mono">sessions.ts · overview.ts</text>
      <rect x="704" y="250" width="182" height="28" rx="6" class="va-chip" />
      <text x="795" y="268" text-anchor="middle" class="va-chip-mono">sidebar.ts · peek.ts · dom.ts</text>

      <!-- Connectors: Col 1 -> Col 2 -->
      <path d="M 186 80 L 204 80 L 204 128 L 220 128" class="va-line va-line-green" marker-end="url(#varch-arrow-green)" />
      <line x1="186" y1="164" x2="220" y2="164" class="va-line va-line-slate" marker-end="url(#varch-arrow-slate)" />
      <path d="M 186 252 L 204 252 L 204 204 L 220 204" class="va-line va-line-slate" marker-end="url(#varch-arrow-slate)" />

      <!-- Connectors: Col 2 -> Col 3 -->
      <line x1="374" y1="168" x2="408" y2="168" class="va-line va-line-blue" marker-end="url(#varch-arrow-blue)" />

      <!-- Connectors: Col 3 -> Col 4 -->
      <path d="M 652 140 L 670 140 L 670 103 L 686 103" class="va-line va-line-blue" marker-end="url(#varch-arrow-blue)" />
      <path d="M 652 198 L 670 198 L 670 233 L 686 233" class="va-line va-line-slate" marker-end="url(#varch-arrow-slate)" />

      <!-- Footer note -->
      <text x="460" y="317" text-anchor="middle" class="va-footer-note">
        Bundled with esbuild (viewer/app.ts → dist/web/app.js) · Zero runtime framework dependencies
      </text>
    </svg>
    <figcaption class="diagram-caption">
      Layout, routing, animation deltas, overlap checks, and timeline math stay pure and unit-tested outside
      the DOM; <code>dom.ts</code> uses <code>data-keep</code> so live re-renders preserve focused inputs and
      scroll positions.
    </figcaption>
  </figure>
</template>

<style>
.diag-varch {
  margin: 20px 0 24px;
  padding: 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);

  --va-col-label: #64748b;
  --va-neutral-fill: #ffffff;
  --va-neutral-stroke: #cbd5e1;
  --va-neutral-text: #0f172a;
  --va-blue-fill: #eff6ff;
  --va-blue-stroke: #60a5fa;
  --va-blue-text: #1d4ed8;
  --va-green-fill: #ecfdf5;
  --va-green-stroke: #34d399;
  --va-green-text: #047857;
  --va-purple-fill: #f5f3ff;
  --va-purple-stroke: #a78bfa;
  --va-purple-text: #6d28d9;
  --va-group-fill: #f8fafc;
  --va-group-stroke: #94a3b8;
  --va-group-title: #475569;
  --va-chip-fill: #ffffff;
  --va-chip-stroke: #e2e8f0;
  --va-chip-hi-fill: #eff6ff;
  --va-chip-hi-stroke: #93c5fd;
  --va-chip-hi-text: #1d4ed8;
  --va-chip-mono: #1e293b;
  --va-chip-sub: #64748b;
  --va-sub: #475569;
  --va-footer: #64748b;
  --va-line-slate: #64748b;
  --va-line-blue: #2563eb;
  --va-line-green: #059669;
}

.dark .diag-varch {
  --va-col-label: #94a3b8;
  --va-neutral-fill: #1e293b;
  --va-neutral-stroke: #475569;
  --va-neutral-text: #f1f5f9;
  --va-blue-fill: #172554;
  --va-blue-stroke: #3b82f6;
  --va-blue-text: #93c5fd;
  --va-green-fill: #052e23;
  --va-green-stroke: #10b981;
  --va-green-text: #6ee7b7;
  --va-purple-fill: #231844;
  --va-purple-stroke: #8b5cf6;
  --va-purple-text: #c4b5fd;
  --va-group-fill: #18181b;
  --va-group-stroke: #52525b;
  --va-group-title: #a1a1aa;
  --va-chip-fill: #1b1b1f;
  --va-chip-stroke: #3f3f46;
  --va-chip-hi-fill: #1e3a8a;
  --va-chip-hi-stroke: #3b82f6;
  --va-chip-hi-text: #bfdbfe;
  --va-chip-mono: #e2e8f0;
  --va-chip-sub: #94a3b8;
  --va-sub: #cbd5e1;
  --va-footer: #94a3b8;
  --va-line-slate: #94a3b8;
  --va-line-blue: #60a5fa;
  --va-line-green: #34d399;
}

.diag-varch .diagram-svg { display: block; width: 100%; height: auto; }
.diag-varch .diagram-caption { margin-top: 10px; font-size: 13px; line-height: 1.5; color: var(--vp-c-text-2); text-align: center; }

.diag-varch .va-col-label { font-family: var(--vp-font-family-base); font-size: 11px; font-weight: 700; fill: var(--va-col-label); text-transform: uppercase; letter-spacing: 0.05em; }
.diag-varch .va-card { stroke-width: 1.5; }
.diag-varch .va-card-neutral { fill: var(--va-neutral-fill); stroke: var(--va-neutral-stroke); }
.diag-varch .va-card-blue { fill: var(--va-blue-fill); stroke: var(--va-blue-stroke); }
.diag-varch .va-card-green { fill: var(--va-green-fill); stroke: var(--va-green-stroke); }
.diag-varch .va-card-purple { fill: var(--va-purple-fill); stroke: var(--va-purple-stroke); }
.diag-varch .va-group-pure { fill: var(--va-group-fill); stroke: var(--va-group-stroke); stroke-width: 1.4; stroke-dasharray: 5 4; }
.diag-varch .va-group-title { font-family: var(--vp-font-family-base); font-size: 11px; font-weight: 600; fill: var(--va-group-title); }
.diag-varch .va-chip { fill: var(--va-chip-fill); stroke: var(--va-chip-stroke); stroke-width: 1; }
.diag-varch .va-chip-highlight { fill: var(--va-chip-hi-fill); stroke: var(--va-chip-hi-stroke); }
.diag-varch .va-title { font-family: var(--vp-font-family-base); font-size: 13.5px; font-weight: 650; }
.diag-varch .va-title-blue { fill: var(--va-blue-text); }
.diag-varch .va-title-green { fill: var(--va-green-text); font-weight: 650; font-size: 12.5px; }
.diag-varch .va-title-purple { fill: var(--va-purple-text); font-weight: 650; font-size: 12.5px; }
.diag-varch .va-title-neutral { fill: var(--va-neutral-text); font-weight: 650; }
.diag-varch .va-mono { font-family: var(--vp-font-family-mono); font-size: 12px; }
.diag-varch .va-sub { font-family: var(--vp-font-family-base); font-size: 11px; fill: var(--va-sub); }
.diag-varch .va-chip-mono { font-family: var(--vp-font-family-mono); font-size: 10px; fill: var(--va-chip-mono); }
.diag-varch .va-chip-mono-hi { fill: var(--va-chip-hi-text); font-weight: 600; }
.diag-varch .va-chip-sub { font-family: var(--vp-font-family-base); font-size: 9.5px; fill: var(--va-chip-sub); }
.diag-varch .va-foot-blue { font-size: 11px; fill: var(--va-blue-text); font-weight: 600; }
.diag-varch .va-footer-note { font-family: var(--vp-font-family-base); font-size: 11px; fill: var(--va-footer); }
.diag-varch .va-line { fill: none; stroke-width: 1.6; }
.diag-varch .va-line-slate { stroke: var(--va-line-slate); }
.diag-varch .va-line-blue { stroke: var(--va-line-blue); }
.diag-varch .va-line-green { stroke: var(--va-line-green); }
.diag-varch .va-ah-slate { fill: var(--va-line-slate); }
.diag-varch .va-ah-blue { fill: var(--va-line-blue); }
.diag-varch .va-ah-green { fill: var(--va-line-green); }
</style>
