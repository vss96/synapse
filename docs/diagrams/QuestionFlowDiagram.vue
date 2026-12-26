<template>
  <figure class="diagram-frame diag-qflow">
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 860 412"
      role="img"
      aria-labelledby="qflow-title qflow-desc"
      class="diagram-svg"
    >
      <title id="qflow-title">Two-Way Question and Answer Lifecycle</title>
      <desc id="qflow-desc">
        Sequence diagram showing wait_for_answer moving from the coding agent to the MCP server, writing a
        question file, streaming an open state to the viewer over SSE, sending the user's answer via POST
        /api/answer, returning the answer to the agent, and transitioning through open, sent, delivered, or
        missed states.
      </desc>
      <defs>
        <marker id="qflow-arrow-blue" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="qf-ah-blue" />
        </marker>
        <marker id="qflow-arrow-green" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="qf-ah-green" />
        </marker>
        <marker id="qflow-arrow-purple" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="qf-ah-purple" />
        </marker>
        <marker id="qflow-arrow-slate" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" class="qf-ah-slate" />
        </marker>
      </defs>

      <!-- Participant headers -->
      <rect x="28" y="16" width="160" height="48" rx="9" class="qf-head qf-head-neutral" />
      <text x="108" y="38" text-anchor="middle" class="qf-htitle">Coding Agent</text>
      <text x="108" y="54" text-anchor="middle" class="qf-hsub">MCP client</text>

      <rect x="242" y="16" width="166" height="48" rx="9" class="qf-head qf-head-blue" />
      <text x="325" y="38" text-anchor="middle" class="qf-htitle qf-htitle-blue">MCP Server</text>
      <text x="325" y="54" text-anchor="middle" class="qf-hmono">src/questions.ts</text>

      <rect x="462" y="16" width="166" height="48" rx="9" class="qf-head qf-head-amber" />
      <text x="545" y="38" text-anchor="middle" class="qf-hmono qf-htitle-amber">&lt;id&gt;.questions</text>
      <text x="545" y="54" text-anchor="middle" class="qf-hsub">in SYNAPSE_DATA_DIR</text>

      <rect x="676" y="16" width="164" height="48" rx="9" class="qf-head qf-head-purple" />
      <text x="758" y="38" text-anchor="middle" class="qf-htitle qf-htitle-purple">Viewer + Browser</text>
      <text x="758" y="54" text-anchor="middle" class="qf-hmono">viewer.ts · answer box</text>

      <!-- Vertical lifelines -->
      <line x1="108" y1="64" x2="108" y2="332" class="qf-lifeline" />
      <line x1="325" y1="64" x2="325" y2="332" class="qf-lifeline" />
      <line x1="545" y1="64" x2="545" y2="332" class="qf-lifeline" />
      <line x1="758" y1="64" x2="758" y2="332" class="qf-lifeline" />

      <!-- Step 1: Agent -> MCP -->
      <line x1="108" y1="98" x2="321" y2="98" class="qf-msg qf-msg-blue" marker-end="url(#qflow-arrow-blue)" />
      <circle cx="116" cy="83" r="8.5" class="qf-badge-blue" />
      <text x="116" y="86.5" text-anchor="middle" class="qf-badge-num">1</text>
      <text x="131" y="87" text-anchor="start" class="qf-msg-mono">wait_for_answer(nodeId, text)</text>

      <!-- Step 2: MCP -> .questions -->
      <line x1="325" y1="142" x2="541" y2="142" class="qf-msg qf-msg-blue" marker-end="url(#qflow-arrow-blue)" />
      <circle cx="333" cy="127" r="8.5" class="qf-badge-blue" />
      <text x="333" y="130.5" text-anchor="middle" class="qf-badge-num">2</text>
      <text x="348" y="131" text-anchor="start" class="qf-msg-mono">write { id: q_…, pid, call, until }</text>
      <rect x="307" y="150" width="256" height="32" rx="5" class="qf-note-bg" />
      <text x="435" y="163" text-anchor="middle" class="qf-note">block task under lock · poll every 300 ms</text>
      <text x="435" y="177" text-anchor="middle" class="qf-note">50 s wait (25 m Claude Code) · 20 s progress</text>

      <!-- Step 3: .questions -> Viewer -->
      <line x1="545" y1="208" x2="754" y2="208" class="qf-msg qf-msg-green" marker-end="url(#qflow-arrow-green)" />
      <circle cx="556" cy="193" r="8.5" class="qf-badge-green" />
      <text x="556" y="196.5" text-anchor="middle" class="qf-badge-num">3</text>
      <text x="571" y="197" text-anchor="start" class="qf-msg-text">fs.watch + 1 s liveness check</text>
      <rect x="555" y="216" width="194" height="19" rx="4" class="qf-note-bg" />
      <text x="652" y="229" text-anchor="middle" class="qf-note-mono">SSE questions · state: "open"</text>

      <!-- Step 4: Viewer -> .questions -->
      <line x1="758" y1="258" x2="549" y2="258" class="qf-msg qf-msg-purple" marker-end="url(#qflow-arrow-purple)" />
      <circle cx="745" cy="243" r="8.5" class="qf-badge-purple" />
      <text x="745" y="246.5" text-anchor="middle" class="qf-badge-num">4</text>
      <text x="730" y="247" text-anchor="end" class="qf-msg-mono">POST /api/answer</text>
      <rect x="555" y="265" width="194" height="19" rx="4" class="qf-note-bg" />
      <text x="652" y="278" text-anchor="middle" class="qf-note-mono">store answer · state: "sent"</text>

      <!-- Step 5: .questions -> MCP -> Agent, plus SSE delivered -->
      <line x1="545" y1="308" x2="329" y2="308" class="qf-msg qf-msg-blue" marker-end="url(#qflow-arrow-blue)" />
      <circle cx="530" cy="293" r="8.5" class="qf-badge-blue" />
      <text x="530" y="296.5" text-anchor="middle" class="qf-badge-num">5</text>
      <text x="515" y="297" text-anchor="end" class="qf-msg-mono">collect · deliveredAt</text>

      <line x1="325" y1="308" x2="112" y2="308" class="qf-msg qf-msg-blue" marker-end="url(#qflow-arrow-blue)" />
      <text x="218" y="297" text-anchor="middle" class="qf-msg-text">return answer</text>
      <rect x="132" y="314" width="172" height="17" rx="4" class="qf-note-bg" />
      <text x="218" y="326" text-anchor="middle" class="qf-note-mono">task status → in_progress</text>

      <line x1="545" y1="308" x2="754" y2="308" class="qf-msg qf-msg-green qf-msg-dashed" marker-end="url(#qflow-arrow-green)" />
      <text x="652" y="299" text-anchor="middle" class="qf-note-mono">SSE state: "delivered"</text>

      <!-- Bottom state strip -->
      <rect x="28" y="346" width="812" height="52" rx="9" class="qf-state-bar" />
      <text x="46" y="376" class="qf-bar-label">States</text>

      <rect x="104" y="357" width="74" height="30" rx="15" class="qf-pill qf-pill-open" />
      <text x="141" y="376" text-anchor="middle" class="qf-pill-text qf-pill-text-open">open</text>

      <line x1="184" y1="372" x2="212" y2="372" class="qf-msg qf-msg-slate" marker-end="url(#qflow-arrow-slate)" />

      <rect x="218" y="357" width="74" height="30" rx="15" class="qf-pill qf-pill-sent" />
      <text x="255" y="376" text-anchor="middle" class="qf-pill-text qf-pill-text-sent">sent</text>

      <line x1="298" y1="372" x2="326" y2="372" class="qf-msg qf-msg-slate" marker-end="url(#qflow-arrow-slate)" />

      <rect x="332" y="357" width="102" height="30" rx="15" class="qf-pill qf-pill-delivered" />
      <text x="383" y="376" text-anchor="middle" class="qf-pill-text qf-pill-text-delivered">delivered</text>

      <line x1="452" y1="358" x2="452" y2="386" class="qf-bar-sep" />

      <rect x="470" y="357" width="86" height="30" rx="15" class="qf-pill qf-pill-missed" />
      <text x="513" y="376" text-anchor="middle" class="qf-pill-text qf-pill-text-missed">missed</text>
      <text x="570" y="368" class="qf-note-left">until expires after 20 s grace window,</text>
      <text x="570" y="382" class="qf-note-left">or the waiting server pid exits</text>
    </svg>
    <figcaption class="diagram-caption">
      Questions live outside the mindmap document so renewing a wait never bumps a quiet session's
      <code>updatedAt</code> timestamp.
    </figcaption>
  </figure>
</template>

<style>
.diag-qflow {
  margin: 20px 0 24px;
  padding: 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);

  --qf-neutral-fill: #ffffff;
  --qf-neutral-stroke: #cbd5e1;
  --qf-blue-fill: #eff6ff;
  --qf-blue-stroke: #60a5fa;
  --qf-blue-text: #1d4ed8;
  --qf-amber-fill: #fffbeb;
  --qf-amber-stroke: #f59e0b;
  --qf-amber-text: #b45309;
  --qf-purple-fill: #f5f3ff;
  --qf-purple-stroke: #a78bfa;
  --qf-purple-text: #6d28d9;
  --qf-green-fill: #ecfdf5;
  --qf-green-stroke: #34d399;
  --qf-green-text: #047857;
  --qf-missed-fill: #fef2f2;
  --qf-missed-stroke: #f87171;
  --qf-missed-text: #b91c1c;
  --qf-title: #0f172a;
  --qf-sub: #475569;
  --qf-mono: #1e293b;
  --qf-lifeline: #cbd5e1;
  --qf-note-bg: #f8fafc;
  --qf-note-stroke: #e2e8f0;
  --qf-bar-fill: #ffffff;
  --qf-bar-stroke: #cbd5e1;
  --qf-bar-label: #475569;
  --qf-line-blue: #2563eb;
  --qf-line-green: #059669;
  --qf-line-purple: #7c3aed;
  --qf-line-slate: #64748b;
}

.dark .diag-qflow {
  --qf-neutral-fill: #1e293b;
  --qf-neutral-stroke: #475569;
  --qf-blue-fill: #172554;
  --qf-blue-stroke: #3b82f6;
  --qf-blue-text: #93c5fd;
  --qf-amber-fill: #2c1e0a;
  --qf-amber-stroke: #d97706;
  --qf-amber-text: #fcd34d;
  --qf-purple-fill: #231844;
  --qf-purple-stroke: #8b5cf6;
  --qf-purple-text: #c4b5fd;
  --qf-green-fill: #052e23;
  --qf-green-stroke: #10b981;
  --qf-green-text: #6ee7b7;
  --qf-missed-fill: #3f1518;
  --qf-missed-stroke: #ef4444;
  --qf-missed-text: #fca5a5;
  --qf-title: #f1f5f9;
  --qf-sub: #cbd5e1;
  --qf-mono: #e2e8f0;
  --qf-lifeline: #475569;
  --qf-note-bg: #1b1b1f;
  --qf-note-stroke: #3f3f46;
  --qf-bar-fill: #1b1b1f;
  --qf-bar-stroke: #3f3f46;
  --qf-bar-label: #94a3b8;
  --qf-line-blue: #60a5fa;
  --qf-line-green: #34d399;
  --qf-line-purple: #a78bfa;
  --qf-line-slate: #94a3b8;
}

.diag-qflow .diagram-svg { display: block; width: 100%; height: auto; }
.diag-qflow .diagram-caption { margin-top: 10px; font-size: 13px; line-height: 1.5; color: var(--vp-c-text-2); text-align: center; }

.diag-qflow .qf-head { stroke-width: 1.5; }
.diag-qflow .qf-head-neutral { fill: var(--qf-neutral-fill); stroke: var(--qf-neutral-stroke); }
.diag-qflow .qf-head-blue { fill: var(--qf-blue-fill); stroke: var(--qf-blue-stroke); }
.diag-qflow .qf-head-amber { fill: var(--qf-amber-fill); stroke: var(--qf-amber-stroke); }
.diag-qflow .qf-head-purple { fill: var(--qf-purple-fill); stroke: var(--qf-purple-stroke); }
.diag-qflow .qf-htitle { font-family: var(--vp-font-family-base); font-size: 13.5px; font-weight: 650; fill: var(--qf-title); }
.diag-qflow .qf-htitle-blue { fill: var(--qf-blue-text); }
.diag-qflow .qf-htitle-amber { fill: var(--qf-amber-text); font-weight: 650; font-size: 12.5px; }
.diag-qflow .qf-htitle-purple { fill: var(--qf-purple-text); }
.diag-qflow .qf-hsub { font-family: var(--vp-font-family-base); font-size: 11px; fill: var(--qf-sub); }
.diag-qflow .qf-hmono { font-family: var(--vp-font-family-mono); font-size: 11px; fill: var(--qf-sub); }
.diag-qflow .qf-lifeline { stroke: var(--qf-lifeline); stroke-width: 1.4; stroke-dasharray: 4 4; }
.diag-qflow .qf-msg { fill: none; stroke-width: 1.7; }
.diag-qflow .qf-msg-dashed { stroke-dasharray: 5 4; }
.diag-qflow .qf-msg-blue { stroke: var(--qf-line-blue); }
.diag-qflow .qf-msg-green { stroke: var(--qf-line-green); }
.diag-qflow .qf-msg-purple { stroke: var(--qf-line-purple); }
.diag-qflow .qf-msg-slate { stroke: var(--qf-line-slate); stroke-width: 1.4; }
.diag-qflow .qf-ah-blue { fill: var(--qf-line-blue); }
.diag-qflow .qf-ah-green { fill: var(--qf-line-green); }
.diag-qflow .qf-ah-purple { fill: var(--qf-line-purple); }
.diag-qflow .qf-ah-slate { fill: var(--qf-line-slate); }
.diag-qflow .qf-badge-blue { fill: #2563eb; }
.diag-qflow .qf-badge-green { fill: #059669; }
.diag-qflow .qf-badge-purple { fill: #7c3aed; }
.diag-qflow .qf-badge-num { font-family: var(--vp-font-family-base); font-size: 10.5px; font-weight: 700; fill: #ffffff; }
.diag-qflow .qf-msg-mono { font-family: var(--vp-font-family-mono); font-size: 10.5px; fill: var(--qf-mono); }
.diag-qflow .qf-msg-text { font-family: var(--vp-font-family-base); font-size: 11px; fill: var(--qf-mono); }
.diag-qflow .qf-note-bg { fill: var(--qf-note-bg); stroke: var(--qf-note-stroke); stroke-width: 0.9; }
.diag-qflow .qf-note,
.diag-qflow .qf-note-left { font-family: var(--vp-font-family-base); font-size: 10.5px; fill: var(--qf-sub); }
.diag-qflow .qf-note-mono { font-family: var(--vp-font-family-mono); font-size: 10px; fill: var(--qf-sub); }
.diag-qflow .qf-state-bar { fill: var(--qf-bar-fill); stroke: var(--qf-bar-stroke); stroke-width: 1.2; }
.diag-qflow .qf-bar-label { font-family: var(--vp-font-family-base); font-size: 11.5px; font-weight: 650; fill: var(--qf-bar-label); text-transform: uppercase; letter-spacing: 0.04em; }
.diag-qflow .qf-bar-sep { stroke: var(--qf-bar-stroke); stroke-width: 1.2; }
.diag-qflow .qf-pill { stroke-width: 1.3; }
.diag-qflow .qf-pill-open { fill: var(--qf-blue-fill); stroke: var(--qf-blue-stroke); }
.diag-qflow .qf-pill-sent { fill: var(--qf-purple-fill); stroke: var(--qf-purple-stroke); }
.diag-qflow .qf-pill-delivered { fill: var(--qf-green-fill); stroke: var(--qf-green-stroke); }
.diag-qflow .qf-pill-missed { fill: var(--qf-missed-fill); stroke: var(--qf-missed-stroke); }
.diag-qflow .qf-pill-text { font-family: var(--vp-font-family-mono); font-size: 11.5px; font-weight: 600; }
.diag-qflow .qf-pill-text-open { fill: var(--qf-blue-text); }
.diag-qflow .qf-pill-text-sent { fill: var(--qf-purple-text); }
.diag-qflow .qf-pill-text-delivered { fill: var(--qf-green-text); }
.diag-qflow .qf-pill-text-missed { fill: var(--qf-missed-text); }
</style>
