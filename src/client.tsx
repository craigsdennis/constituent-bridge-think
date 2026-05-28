import { useAgent } from "agents/react";
import { useAgentChat } from "@cloudflare/ai-chat/react";
import React, { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { UIMessage } from "ai";
import type { BridgeThreadState, ComplaintInput, DemoEmailInput } from "./shared";
import "./styles.css";

type ThreadSummary = {
  id: string;
  title: string;
  source: "paste" | "email";
  preview: string;
  createdAt: string;
  status: BridgeThreadState["status"];
};

type DemoConfig = {
  mepName: string;
  mepNativeLanguage: string;
  demoInboxAddress: string;
};

type DemoUser = {
  id: string;
  name: string;
  country: string;
  nativeLanguage: string;
  role: string;
};

const EMPTY_STATE: BridgeThreadState = {
  source: "paste",
  status: "empty",
  subject: "New constituent message",
  constituentEmail: "",
  originalText: "",
  receivedAt: null,
  updatedAt: null,
  mepName: "MEP",
  mepNativeLanguage: "Polish",
  analysis: null
};

function emptyStateFor(user: DemoUser): BridgeThreadState {
  return {
    ...EMPTY_STATE,
    mepName: user.name,
    mepNativeLanguage: user.nativeLanguage
  };
}

const DEMO_USERS: DemoUser[] = [
  { id: "bob-example", name: "Bob Example", country: "United States", nativeLanguage: "English", role: "Observer" },
  { id: "anna-kowalska", name: "Anna Kowalska", country: "Poland", nativeLanguage: "Polish", role: "MEP" },
  { id: "marie-dubois", name: "Marie Dubois", country: "France", nativeLanguage: "French", role: "MEP" },
  { id: "joao-pereira", name: "Joao Pereira", country: "Portugal", nativeLanguage: "Portuguese", role: "MEP" },
  { id: "sofia-garcia", name: "Sofia Garcia", country: "Spain", nativeLanguage: "Spanish", role: "MEP" },
  { id: "luca-rossi", name: "Luca Rossi", country: "Italy", nativeLanguage: "Italian", role: "MEP" },
  { id: "greta-muller", name: "Greta Muller", country: "Germany", nativeLanguage: "German", role: "MEP" }
];

const DEFAULT_USER = DEMO_USERS[1];

const EXAMPLES = [
  {
    label: "French rail complaint",
    subject: "Correspondance ferroviaire manquee",
    from: "camille.martin@example.fr",
    body:
      "Madame la Deputee, je vous ecris car les retards frequents des trains regionaux compliquent mon trajet quotidien vers Strasbourg. Lorsque les correspondances sont manquees, je perds parfois deux heures et mon employeur ne comprend pas. Pouvez-vous demander une meilleure coordination entre les services nationaux et les fonds europeens consacres aux transports?"
  },
  {
    label: "Portuguese fisheries note",
    subject: "Apoio aos pescadores locais",
    from: "joao.silva@example.pt",
    body:
      "Senhora Deputada, a minha familia vive da pesca artesanal ha tres geracoes. As novas regras ambientais sao importantes, mas pequenos barcos como o nosso precisam de mais tempo e apoio financeiro para adaptar o equipamento. Pode defender uma transicao justa para comunidades costeiras?"
  },
  {
    label: "Spanish housing concern",
    subject: "Alquileres para jovenes",
    from: "lucia.garcia@example.es",
    body:
      "Estimada eurodiputada, muchos jovenes de mi ciudad no pueden independizarse por el aumento de los alquileres. Los programas europeos parecen lejanos y dificiles de entender. Le pido que impulse medidas claras para vivienda asequible y que explique como podemos acceder a ayudas existentes."
  }
];

function getOrCreateDemoRunId() {
  const stored = localStorage.getItem("constituent-bridge:run");
  if (stored) return stored;

  const created = crypto.randomUUID();
  localStorage.setItem("constituent-bridge:run", created);
  return created;
}

function defaultThreadIdFor(user: DemoUser, runId: string) {
  return `${runId}-${user.id}-inbox`;
}

function threadsStorageKey(userId: string, runId: string) {
  return `constituent-bridge:threads:${runId}:${userId}`;
}

function readStoredThreads(userId: string, runId: string) {
  try {
    const raw = localStorage.getItem(threadsStorageKey(userId, runId));
    return raw ? (JSON.parse(raw) as ThreadSummary[]) : [];
  } catch {
    return [];
  }
}

function getText(message: UIMessage) {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

function shortDate(value: string | null) {
  if (!value) return "Now";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", month: "short", day: "numeric" }).format(
    new Date(value)
  );
}

function createThreadSummary(id: string, input: ComplaintInput): ThreadSummary {
  return {
    id,
    title: input.subject || "Constituent complaint",
    source: input.source,
    preview: input.text.slice(0, 140),
    createdAt: new Date().toISOString(),
    status: "processing"
  };
}

function makeComplaintInput(user: DemoUser, input: Omit<ComplaintInput, "mepName" | "mepNativeLanguage">): ComplaintInput {
  return {
    ...input,
    mepName: user.name,
    mepNativeLanguage: user.nativeLanguage
  };
}

function App() {
  const [demoRunId, setDemoRunId] = useState(getOrCreateDemoRunId);
  const [currentUser, setCurrentUser] = useState<DemoUser>(() => {
    const storedId = localStorage.getItem("constituent-bridge:user");
    return DEMO_USERS.find((user) => user.id === storedId) ?? DEFAULT_USER;
  });
  const [threads, setThreads] = useState<ThreadSummary[]>(() => readStoredThreads(currentUser.id, demoRunId));
  const [selectedThreadId, setSelectedThreadId] = useState(() => threads[0]?.id ?? defaultThreadIdFor(currentUser, demoRunId));
  const [threadState, setThreadState] = useState<BridgeThreadState>(() => emptyStateFor(currentUser));
  const [connectionStatus, setConnectionStatus] = useState("connecting");
  const [config, setConfig] = useState<DemoConfig>({
    mepName: "Anna Kowalska",
    mepNativeLanguage: "Polish",
    demoInboxAddress: "constituents@example.com"
  });

  useEffect(() => {
    localStorage.setItem(threadsStorageKey(currentUser.id, demoRunId), JSON.stringify(threads));
  }, [currentUser.id, demoRunId, threads]);

  useEffect(() => {
    setConnectionStatus("connecting");
    setThreadState(emptyStateFor(currentUser));
  }, [currentUser, selectedThreadId]);

  useEffect(() => {
    fetch("/api/config")
      .then((response): Promise<DemoConfig | null> => (response.ok ? response.json() : Promise.resolve(null)))
      .then((nextConfig: DemoConfig | null) => {
        if (nextConfig) setConfig(nextConfig);
      })
      .catch(() => undefined);
  }, []);

  const agent = useAgent({
    agent: "ConstituentBridgeAgent",
    name: selectedThreadId,
    onOpen: () => setConnectionStatus("connected"),
    onClose: () => setConnectionStatus("disconnected"),
    onStateUpdate: (nextState: BridgeThreadState) => {
      setThreadState(nextState);
      setThreads((current) =>
        current.map((thread) =>
          thread.id === selectedThreadId
            ? {
                ...thread,
                title: nextState.subject || thread.title,
                source: nextState.source,
                preview: nextState.analysis?.summary || nextState.originalText.slice(0, 140) || thread.preview,
                status: nextState.status
              }
            : thread
        )
      );
    }
  });

  const { messages, sendMessage, clearHistory, stop, status, error, clearError } = useAgentChat({ agent });
  const isStreaming = status === "streaming" || status === "submitted";
  const isProcessingCase = threadState.status === "processing" || isStreaming;
  const messageListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = messageListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, isStreaming]);

  const selectedThread = useMemo(
    () => threads.find((thread) => thread.id === selectedThreadId),
    [selectedThreadId, threads]
  );

  function switchUser(userId: string) {
    const nextUser = DEMO_USERS.find((user) => user.id === userId);
    if (!nextUser) return;

    const nextThreads = readStoredThreads(nextUser.id, demoRunId);
    localStorage.setItem("constituent-bridge:user", nextUser.id);
    setCurrentUser(nextUser);
    setThreads(nextThreads);
    setSelectedThreadId(nextThreads[0]?.id ?? defaultThreadIdFor(nextUser, demoRunId));
  }

  function resetDemo() {
    if (!window.confirm("Reset all demo inboxes and start a fresh run?")) return;

    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith("constituent-bridge:threads:")) {
        localStorage.removeItem(key);
      }
    }

    const nextRunId = crypto.randomUUID();
    localStorage.setItem("constituent-bridge:run", nextRunId);
    setDemoRunId(nextRunId);
    setThreads([]);
    setSelectedThreadId(defaultThreadIdFor(currentUser, nextRunId));
    setThreadState(emptyStateFor(currentUser));
    clearError();
  }

  function upsertThread(thread: ThreadSummary) {
    setThreads((current) => [thread, ...current.filter((item) => item.id !== thread.id)]);
    setSelectedThreadId(thread.id);
  }

  async function ingestThread(id: string, input: ComplaintInput) {
    const response = await fetch("/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadId: id, input })
    });

    if (!response.ok) {
      throw new Error(`Ingest failed: ${response.status}`);
    }
  }

  function handlePasteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = String(form.get("text") || "").trim();
    if (!text) return;

    const input = makeComplaintInput(currentUser, {
      source: "paste",
      subject: String(form.get("subject") || "Constituent complaint"),
      constituentEmail: String(form.get("email") || ""),
      text
    });
    const id = `${demoRunId}-${currentUser.id}-thread-${crypto.randomUUID()}`;
    upsertThread(createThreadSummary(id, input));
    ingestThread(id, input).catch((reason) => {
      console.error("Failed to ingest complaint", reason);
    });
    event.currentTarget.reset();
  }

  async function handleDemoEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload: DemoEmailInput = {
      from: String(form.get("from") || ""),
      to: String(form.get("to") || config.demoInboxAddress),
      threadId: `${demoRunId}-${currentUser.id}-email-${crypto.randomUUID()}`,
      mepName: currentUser.name,
      mepNativeLanguage: currentUser.nativeLanguage,
      subject: String(form.get("subject") || "Constituent email"),
      body: String(form.get("body") || "")
    };
    if (!payload.from || !payload.subject || !payload.body) return;

    const response = await fetch("/api/demo-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Demo email failed: ${response.status}`);
    }

    const data = (await response.json()) as { threadId: string };
    upsertThread({
      id: data.threadId,
      title: payload.subject,
      source: "email",
      preview: payload.body.slice(0, 140),
      createdAt: new Date().toISOString(),
      status: "processing"
    });
    event.currentTarget.reset();
  }

  function handleChatSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("chat") as HTMLInputElement;
    const text = input.value.trim();
    if (!text) return;
    sendMessage({ text });
    input.value = "";
  }

  function loadExample(index: number) {
    const example = EXAMPLES[index];
    const input = makeComplaintInput(currentUser, {
      source: "paste",
      subject: example.subject,
      constituentEmail: example.from,
      text: example.body
    });
    const id = `${demoRunId}-${currentUser.id}-thread-${crypto.randomUUID()}`;
    upsertThread(createThreadSummary(id, input));
    ingestThread(id, input).catch((reason) => {
      console.error("Failed to ingest complaint", reason);
    });
  }

  return (
    <main className="shell">
      <section className="hero">
        <div>
          <p className="eyebrow">EU Parliament demo</p>
          <h1>Constituent Bridge</h1>
          <p className="dek">A multilingual smart inbox for MEP offices. Paste a citizen complaint or simulate inbound email; Kimi 2.6 detects language, translates, summarizes, and drafts a reply.</p>
        </div>
        <div className="mep-card">
          <label className="user-switcher">
            Logged in as
            <select value={currentUser.id} onChange={(event) => switchUser(event.currentTarget.value)}>
              {DEMO_USERS.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} · {user.country}
                </option>
              ))}
            </select>
          </label>
          <strong>{currentUser.name}</strong>
          <small>{currentUser.role} · {currentUser.country}</small>
          <small>Native language: {currentUser.nativeLanguage}</small>
          <small>Inbound: {config.demoInboxAddress}</small>
          <button className="reset-demo" type="button" onClick={resetDemo}>Reset demo inboxes</button>
        </div>
      </section>

      <section className="workspace">
        <aside className="thread-rail">
          <div className="rail-header">
            <span>{currentUser.name.split(" ")[0]}'s inbox</span>
            <button type="button" onClick={() => loadExample(0)}>Quick demo</button>
          </div>
          <div className="thread-list">
            {threads.length === 0 ? (
              <p className="empty">Create a complaint to start a thread.</p>
            ) : (
              threads.map((thread) => (
                <button
                  key={thread.id}
                  className={thread.id === selectedThreadId ? "thread active" : "thread"}
                  type="button"
                  onClick={() => setSelectedThreadId(thread.id)}
                >
                  <span className={`source ${thread.source}`}>{thread.source}</span>
                  <strong>{thread.title}</strong>
                  <small>{thread.preview || "Waiting for analysis"}</small>
                  <em>{thread.status === "processing" ? "working" : thread.status}</em>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className="analysis-panel">
          <details className="intake-tools">
            <summary>
              <span>New complaint and demo tools</span>
              <small>Paste, sample complaints, and onEmail simulation</small>
            </summary>

            <form className="composer" onSubmit={handlePasteSubmit}>
              <div className="form-row">
                <label>
                  Subject
                  <input name="subject" placeholder="Air quality near school" />
                </label>
                <label>
                  Constituent email
                  <input name="email" placeholder="citizen@example.eu" type="email" />
                </label>
              </div>
              <label>
                Paste complaint
                <textarea name="text" placeholder="Paste a message in French, Portuguese, Spanish, Polish, German, Irish, Maltese..." rows={7} />
              </label>
              <button className="primary" type="submit">Create paste thread</button>
            </form>

            <div className="tabs">
              {EXAMPLES.map((example, index) => (
                <button key={example.label} type="button" onClick={() => loadExample(index)}>
                  {example.label}
                </button>
              ))}
            </div>

            <form className="email-composer" onSubmit={handleDemoEmailSubmit}>
              <h2>Simulate onEmail</h2>
              <div className="form-row">
                <input name="from" placeholder="sender@example.eu" type="email" />
                <input name="to" placeholder={config.demoInboxAddress} type="email" />
              </div>
              <input name="subject" placeholder="Email subject" />
              <textarea name="body" placeholder="Email body to route through the Worker's email handler" rows={4} />
              <button type="submit">Route as inbound email</button>
            </form>
          </details>

          <div className="case-header">
            <div>
              <span className="eyebrow">Selected thread</span>
              <h2>{threadState.subject || selectedThread?.title || "No active complaint"}</h2>
              <p>{threadState.constituentEmail || "No sender yet"}</p>
            </div>
            <div className={`status ${threadState.status}`}>{connectionStatus} · {isProcessingCase ? "working" : threadState.status}</div>
          </div>

          <div className="analysis-grid">
            <article className={!threadState.analysis ? "working-card" : undefined}>
              <span>Detected language</span>
              <strong>{threadState.analysis?.detectedLanguage || "Waiting"}</strong>
            </article>
            <article className={!threadState.analysis ? "working-card" : undefined}>
              <span>Urgency</span>
              <strong>{threadState.analysis?.urgency || "-"}</strong>
            </article>
            <article className={`wide ${!threadState.analysis ? "working-card" : ""}`}>
              <span>Summary for MEP</span>
              <p>{threadState.analysis?.summary || "The agent will summarize the constituent request here."}</p>
            </article>
            <article className={`wide ${threadState.originalText && !threadState.analysis?.translatedText ? "working-card" : ""}`}>
              <span>Translation into {threadState.mepNativeLanguage || currentUser.nativeLanguage}</span>
              <p>{threadState.analysis?.translatedText || (threadState.originalText ? "Translation pending..." : "No complaint loaded yet.")}</p>
            </article>
            <article className="wide original">
              <span>Original constituent message</span>
              <p>{threadState.originalText || "No complaint loaded yet."}</p>
            </article>
            <article className={`wide reply ${threadState.originalText && !threadState.analysis?.draftReply ? "working-card" : ""}`}>
              <span>Draft reply in constituent language</span>
              <p>{threadState.analysis?.draftReply || "The drafted reply will appear after analysis."}</p>
            </article>
            <article className={`wide reply mep-reply ${threadState.originalText && !threadState.analysis?.draftReplyMepLanguage ? "working-card" : ""}`}>
              <span>Draft reply in {threadState.mepNativeLanguage || currentUser.nativeLanguage}</span>
              <p>{threadState.analysis?.draftReplyMepLanguage || "The MEP-language draft will appear after analysis."}</p>
            </article>
          </div>

          <div className="chat-card">
            <div className="chat-toolbar">
              <strong>Free-form staff chat</strong>
              <div>
                {isStreaming ? <button type="button" onClick={stop}>Stop</button> : null}
                <button type="button" onClick={clearHistory}>Clear</button>
              </div>
            </div>
            {error ? <button className="error" type="button" onClick={clearError}>{String(error)}</button> : null}
            <div className="messages" ref={messageListRef}>
              {messages.map((message) => (
                <div className={`message ${message.role}`} key={message.id}>
                  <span>{message.role}</span>
                  <p>{getText(message) || "Working..."}</p>
                </div>
              ))}
            </div>
            <form className="chat-form" onSubmit={handleChatSubmit}>
              <input name="chat" placeholder="Ask for a warmer tone, shorter reply, policy angle, or next steps..." />
              <button type="submit" disabled={isStreaming}>Send</button>
            </form>
          </div>
        </section>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <React.Suspense fallback={<main className="shell"><div className="loading">Opening Constituent Bridge...</div></main>}>
      <App />
    </React.Suspense>
  </React.StrictMode>
);
