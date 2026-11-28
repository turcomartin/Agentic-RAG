import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Icon, type IconName } from "./icons";
import { AgentAvatar } from "./logo";
import type { Tone } from "~/data/library";

/* ---------- shared bits ---------- */

export function UserMessage({ files, children }: { files?: { name: string; tone: Tone }[]; children: React.ReactNode }) {
  return (
    <div className="msg-user">
      {files && files.length > 0 && (
        <div className="msg-user-files">
          {files.map((f) => (
            <span key={f.name} className={`chip mono tone-${f.tone}`}>
              {f.name}
            </span>
          ))}
        </div>
      )}
      <div className="bubble">{children}</div>
    </div>
  );
}

export function AgentTurn({ scanning, live, children }: { scanning?: boolean; live?: boolean; children: React.ReactNode }) {
  return (
    <div className="msg-agent">
      <AgentAvatar scanning={scanning} />
      <div className="msg-agent-body" aria-live={live ? "polite" : undefined}>
        {children}
      </div>
    </div>
  );
}

function StepTile({ icon, tone }: { icon: IconName; tone: Tone }) {
  return (
    <span aria-hidden="true" className={`tile tile-xs tone-${tone}`}>
      <Icon name={icon} size={14} />
    </span>
  );
}

const Q3 = "Research/Q3 Market Study";
const view = (path: string, lines?: string) => `/files/view?path=${encodeURIComponent(path)}${lines ? `&lines=${lines}` : ""}`;

function Cite({ tone, href, children }: { tone: Tone; href: string; children: React.ReactNode }) {
  return (
    <Link to={href} className={`cite tone-${tone}`}>
      {children}
    </Link>
  );
}

function Suggestions({ items, onPick }: { items: string[]; onPick?: (s: string) => void }) {
  return (
    <div className="suggestions">
      {items.map((s) => (
        <button key={s} type="button" className="suggestion" onClick={() => onPick?.(s)}>
          {s}
        </button>
      ))}
    </div>
  );
}

/* ---------- live agent simulation ---------- */

const LIVE_STEPS: { text: string; target: string; icon: IconName; tone: Tone; file?: string }[] = [
  { text: "Searched files for", target: "“onboarding”", icon: "search", tone: "gray" },
  { text: "Opened folder", target: "Interviews", icon: "folder", tone: "gray" },
  { text: "Reading transcript", target: "interview-01.md", icon: "doc", tone: "blue", file: "Research/Q3 Market Study/Interviews/interview-01.md" },
  { text: "Reading transcript", target: "interview-03.md", icon: "doc", tone: "blue", file: "Research/Q3 Market Study/Interviews/interview-03.md" },
];
const STATUS = [
  "Thinking",
  "Picking tools",
  "Picking tools",
  "Reading files",
  "Reading files",
  "Writing answer",
  "Found 2 quotes in 2 interviews",
];
export const SIM_DONE = STATUS.length - 1;

/** Steps through a scripted agent run, one tick every 1.5s. */
export function useAgentSimulation(enabled: boolean) {
  const [step, setStep] = useState(enabled ? 0 : SIM_DONE);
  useEffect(() => {
    if (!enabled || step >= SIM_DONE) return;
    const t = setTimeout(() => setStep((s) => Math.min(s + 1, SIM_DONE)), 1500);
    return () => clearTimeout(t);
  }, [enabled, step]);

  const activeIdx = step >= 1 && step <= LIVE_STEPS.length ? step - 1 : -1;
  return {
    step,
    running: step < SIM_DONE,
    readingFile: activeIdx >= 0 ? (LIVE_STEPS[activeIdx].file ?? null) : null,
    /** The agent opens the Interviews folder on its own at step 2. */
    agentOpenedFolders: step >= 2 ? ["Research/Q3 Market Study/Interviews"] : [],
    stop: () => setStep(SIM_DONE),
    replay: () => setStep(0),
  };
}

/* ---------- conversation: churn findings ---------- */

export function ChurnTranscript({
  step,
  running,
  onReplay,
  onSuggest,
}: {
  step: number;
  running: boolean;
  onReplay: () => void;
  onSuggest: (s: string) => void;
}) {
  const activeIdx = step >= 1 && step <= LIVE_STEPS.length ? step - 1 : -1;
  const shown = LIVE_STEPS.slice(0, Math.min(step, LIVE_STEPS.length));

  return (
    <>
      <UserMessage
        files={[
          { name: "q3-market-report.md", tone: "blue" },
          { name: "survey-responses.csv", tone: "green" },
        ]}
      >
        Compare what the Q3 report says about churn with what customers wrote in the survey. Then
        save a short summary next to the report.
      </UserMessage>

      <AgentTurn>
        <details open className="steps card">
          <summary>Worked through 4 steps in your files</summary>
          <ol className="step-list">
            <li>
              <StepTile icon="folder" tone="gray" />
              <span>
                Opened folder{" "}
                <Link to={`/files?path=${encodeURIComponent(Q3)}`} className="mono small">
                  Research/Q3 Market Study
                </Link>
              </span>
            </li>
            <li>
              <StepTile icon="doc" tone="blue" />
              <span>
                Read <span className="mono small">q3-market-report.md</span> — sections 3 and 5
              </span>
            </li>
            <li>
              <StepTile icon="table" tone="green" />
              <span>
                Grouped <span className="mono small">survey-responses.csv</span> by{" "}
                <span className="mono small">reason_for_leaving</span>
              </span>
            </li>
            <li>
              <StepTile icon="plus" tone="orange" />
              <span>
                Created <span className="mono small">churn-summary.md</span>
              </span>
            </li>
          </ol>
        </details>

        <div className="prose">
          <p>The report and the survey agree on the main driver but differ on the second one:</p>
          <ul>
            <li>
              <strong>Pricing</strong> is the top reason in both. The report frames it as competitor
              discounting <Cite tone="blue" href={view(`${Q3}/q3-market-report.md`, "8")}>q3-market-report.md:8</Cite>; customers describe it as paying for
              features they don't use <Cite tone="green" href={view(`${Q3}/survey-responses.csv`)}>survey</Cite>.
            </li>
            <li>
              <strong>Onboarding</strong> comes up often in survey comments but isn't mentioned in the
              report at all.
            </li>
          </ul>
          <p>I saved a summary next to the report, with quotes linked to the rows they came from.</p>
        </div>

        <Link to={`/files?path=${encodeURIComponent(Q3)}`} className="file-result card">
          <span aria-hidden="true" className="tile tile-lg tone-blue">
            <Icon name="file" size={20} />
          </span>
          <span className="file-result-text">
            <span className="mono">churn-summary.md</span>
            <span className="small muted">Research / Q3 Market Study</span>
          </span>
          <span className="pill pill-green">Saved</span>
        </Link>

        <Suggestions
          items={["Pull quotes from interviews", "Turn this into a slide outline", "Re-run churn-model.py"]}
          onPick={onSuggest}
        />
      </AgentTurn>

      <UserMessage>Pull quotes from the interviews about onboarding.</UserMessage>

      <AgentTurn scanning={running} live>
        <div className="status-line">
          <span className={running ? "status shimmer" : "status"}>{STATUS[step]}</span>
          {running ? (
            <span aria-hidden="true" className="dots">
              <span className="dot" />
              <span className="dot" />
              <span className="dot" />
            </span>
          ) : (
            <button type="button" className="chip-btn" onClick={onReplay}>
              Replay
            </button>
          )}
        </div>
        {shown.length > 0 && (
          <ol className="step-list card live-steps">
            {shown.map((s, i) => {
              const active = i === activeIdx;
              return (
                <li key={i} className="rise">
                  <StepTile icon={s.icon} tone={s.tone} />
                  <span className={active ? "step-active" : "muted"}>
                    {s.text} <span className="mono small">{s.target}</span>
                  </span>
                  {active ? (
                    <svg className="spin step-state" role="img" aria-label="In progress" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-strong)" strokeWidth="2.6" strokeLinecap="round">
                      <path d="M12 3a9 9 0 1 1-9 9" />
                    </svg>
                  ) : (
                    <svg className="step-state" role="img" aria-label="Done" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12l5 5 9-10" />
                    </svg>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {!running && (
          <div className="prose rise">
            <p>Two interviews talk about onboarding directly:</p>
            <blockquote>
              “The setup checklist didn’t match what I saw in the app.”{" "}
              <Cite tone="orange" href={view(`${Q3}/Interviews/interview-01.md`, "10")}>interview-01 · 03:12</Cite>
            </blockquote>
            <blockquote>
              “It took our team a few weeks before anyone used it daily.”{" "}
              <Cite tone="orange" href={view(`${Q3}/Interviews/interview-03.md`, "11")}>interview-03 · 11:40</Cite>
            </blockquote>
          </div>
        )}
      </AgentTurn>
    </>
  );
}

/* ---------- conversation: survey comparison table ---------- */

const TOTAL_A = 412;
const TOTAL_B = 468;
const REASONS = [
  { reason: "Pricing", a: 118, b: 141 },
  { reason: "Onboarding", a: 41, b: 77 },
  { reason: "Missing integrations", a: 66, b: 58 },
  { reason: "Support", a: 52, b: 49 },
  { reason: "Performance", a: 30, b: 18 },
];

function toCsv(share: boolean) {
  const fmt = (n: number, t: number) => (share ? ((n / t) * 100).toFixed(1) + "%" : String(n));
  const lines = ["reason,survey-q2,survey-q3"];
  for (const r of REASONS) lines.push(`${r.reason},${fmt(r.a, TOTAL_A)},${fmt(r.b, TOTAL_B)}`);
  return lines.join("\n");
}

export function CompareTranscript({ onSuggest }: { onSuggest: (s: string) => void }) {
  const [mode, setMode] = useState<"count" | "share">("count");
  const [copied, setCopied] = useState(false);
  const share = mode === "share";
  const fmt = (n: number, t: number) => (share ? ((n / t) * 100).toFixed(1) + "%" : String(n));

  async function copy() {
    try {
      await navigator.clipboard.writeText(toCsv(share));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be blocked; nothing else to do.
    }
  }

  return (
    <>
      <UserMessage
        files={[
          { name: "survey-q2.csv", tone: "blue" },
          { name: "survey-q3.csv", tone: "green" },
        ]}
      >
        Compare these two surveys. Did the reasons for leaving change between Q2 and Q3?
      </UserMessage>

      <AgentTurn>
        <details className="steps card">
          <summary>
            Read 2 tables · matched on <span className="mono">reason_for_leaving</span>
          </summary>
          <p className="steps-note">
            Both files share the same columns. Free-text answers were grouped into five reasons.
          </p>
        </details>

        <p className="prose-p">
          Yes. <strong>Onboarding</strong> grew the most from Q2 to Q3, and{" "}
          <strong>performance</strong> complaints fell the most. Pricing is still the top reason in
          both.
        </p>

        <figure className="compare card">
          <div className="compare-head">
            <figcaption>Reasons for leaving</figcaption>
            <div role="group" aria-label="Show values as" className="segmented segmented-sm">
              <button type="button" aria-pressed={!share} className="seg-btn" onClick={() => setMode("count")}>
                Responses
              </button>
              <button type="button" aria-pressed={share} className="seg-btn" onClick={() => setMode("share")}>
                Share
              </button>
            </div>
            <button type="button" aria-label={copied ? "Copied" : "Copy table"} title={copied ? "Copied" : "Copy table"} className="ghost-icon-btn" onClick={copy}>
              <Icon name={copied ? "check" : "copy"} size={16} />
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Reason</th>
                  <th scope="col" className="num">
                    <span className="chip mono tone-blue">survey-q2</span>
                  </th>
                  <th scope="col" className="num">
                    <span className="chip mono tone-green">survey-q3</span>
                  </th>
                  <th scope="col" className="num">
                    Change
                  </th>
                </tr>
              </thead>
              <tbody>
                {REASONS.map((d) => {
                  const diff = share ? (d.b / TOTAL_B - d.a / TOTAL_A) * 100 : d.b - d.a;
                  const up = diff > 0;
                  const mag = share ? Math.abs(diff).toFixed(1) + " pts" : String(Math.abs(diff));
                  return (
                    <tr key={d.reason} className={d.reason === "Onboarding" ? "row-highlight" : undefined}>
                      <th scope="row">{d.reason}</th>
                      <td className="num">{fmt(d.a, TOTAL_A)}</td>
                      <td className="num">{fmt(d.b, TOTAL_B)}</td>
                      <td className="num">
                        <span className={`delta pill ${up ? "pill-orange" : "pill-green"}`}>
                          <Icon name={up ? "arrowUp" : "arrowDown"} size={12} strokeWidth={3} />
                          {(up ? "+" : "−") + mag}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">All responses</th>
                  <td className="num">{TOTAL_A}</td>
                  <td className="num">{TOTAL_B}</td>
                  <td className="num muted">+{TOTAL_B - TOTAL_A}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="compare-foot">
            <span>Orange = more people left for this reason · green = fewer</span>
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(toCsv(share))}`}
              download="survey-q2-vs-q3.csv"
            >
              Save as survey-q2-vs-q3.csv
            </a>
          </div>
        </figure>

        <p className="prose-p">
          The onboarding jump lines up with the new setup flow released in Q3. Want me to pull the Q3
          comments that mention it?
        </p>

        <Suggestions items={["Show onboarding comments", "Break down by plan", "Chart this"]} onPick={onSuggest} />
      </AgentTurn>
    </>
  );
}

/* ---------- empty conversation ---------- */

export function EmptyTranscript({ onSuggest }: { onSuggest: (s: string) => void }) {
  return (
    <div className="empty-chat">
      <h2 className="display">What do you want to find?</h2>
      <p className="muted">
        Ask about anything in your library. Pick files on the left to narrow the search, or let the
        agent browse on its own.
      </p>
      <Suggestions
        items={["Summarise the Q3 brief", "What changed between survey Q2 and Q3?", "Find every mention of pricing"]}
        onPick={onSuggest}
      />
    </div>
  );
}
