import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { CodexBridge, CodexDrawingContext, CodexOperation, CodexProposal, CodexState } from '../codex/types';

interface CodexPanelProps {
  bridge?: CodexBridge;
  documentId: string;
  revision: number;
  elements: readonly unknown[];
  proposal: CodexProposal | null;
  onProposalChange: (proposal: CodexProposal | null) => void;
  getDrawingContext: () => CodexDrawingContext;
  open?: boolean;
  canAccept: boolean;
  onFitPreview?: () => void;
  onAccept: (proposal: CodexProposal) => boolean;
  onDismiss: () => void;
}

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
}

const disconnected: CodexState = { status: 'disconnected', models: [] };
const effortNames: Record<string, string> = {
  minimal: 'Minimal', low: 'Light', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra',
};

function description(operation: CodexOperation): string {
  if (operation.type === 'add') {
    const element = operation.element;
    const name = element.label || element.text;
    return name ? `Add ${element.kind} “${name.slice(0, 72)}”` : `Add ${element.kind}`;
  }
  const id = operation.id.length > 16 ? `${operation.id.slice(0, 12)}…` : operation.id;
  if (operation.type === 'update') {
    if (operation.changes.text !== undefined) return `Edit text to “${operation.changes.text.slice(0, 72)}”`;
    return `Update element ${id}`;
  }
  return `Remove element ${id}`;
}

function messageFrom(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+': Error: /, '');
}

export function CodexPanel({
  bridge, documentId, revision, elements, proposal, onProposalChange, getDrawingContext, open = true,
  canAccept, onFitPreview, onAccept, onDismiss,
}: CodexPanelProps) {
  const [connection, setConnection] = useState<CodexState>(disconnected);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [modelChoice, setModelChoice] = useState('');
  const [effortChoice, setEffortChoice] = useState('');
  const [speedChoice, setSpeedChoice] = useState('default');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const current = useRef<{ documentId: string; assistant: number } | null>(null);
  const nextMessage = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const review = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open || !closeButton.current) return;
    const trigger = document.activeElement;
    const panel = closeButton.current.closest('aside');
    closeButton.current.focus();
    return () => {
      const focused = document.activeElement;
      if (trigger instanceof HTMLElement && (focused === document.body || panel?.contains(focused))) {
        trigger.focus();
      }
    };
  }, [open]);

  useEffect(() => bridge?.subscribe(event => {
    if (event.type === 'state') {
      setConnection(event.state);
      if (event.state.status === 'disconnected') {
        setBusy(false);
        onProposalChange(null);
      }
    } else {
      const assistant = current.current?.assistant;
      if (assistant !== undefined) {
        setMessages(previous => previous.map(message => message.id === assistant
          ? { ...message, text: message.text + event.text }
          : message));
      }
    }
  }), [bridge, onProposalChange]);

  useEffect(() => {
    if (current.current?.documentId !== documentId && current.current) {
      current.current = null;
      void bridge?.stop().catch(() => {});
    }
    setMessages([]);
    onProposalChange(null);
    setDraft('');
    setNotice('');
    setBusy(false);
  }, [documentId, bridge, onProposalChange]);

  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, proposal, open]);

  const model = connection.models.find(item => item.id === modelChoice) ??
    connection.models.find(item => item.isDefault) ?? connection.models[0];
  const effort = model?.efforts.includes(effortChoice) ? effortChoice
    : model?.efforts.includes('low') ? 'low' : model?.defaultEffort;
  const serviceTier = model?.tiers.some(tier => tier.id === speedChoice) ? speedChoice : 'default';
  const ready = connection.status === 'connected';
  const available = ready && !busy && !proposal;
  const stale = proposal && (proposal.documentId !== documentId || proposal.revision !== revision);

  useEffect(() => {
    if (!open || !ready) return;
    const focused = document.activeElement;
    if (focused === document.body || (focused?.matches(':disabled') && closeButton.current?.closest('aside')?.contains(focused))) {
      (proposal ? review : composer).current?.focus();
    }
  }, [open, ready, proposal]);

  async function connect() {
    if (!bridge) return;
    setNotice('');
    setConnecting(true);
    try {
      setConnection(await bridge.connect());
    } catch (error) {
      setNotice(messageFrom(error));
    } finally {
      setConnecting(false);
    }
  }

  async function disconnect() {
    try {
      await bridge?.disconnect();
      setConnection(disconnected);
      onProposalChange(null);
    } catch (error) {
      setNotice(messageFrom(error));
    }
  }

  async function stop() {
    try {
      await bridge?.stop();
    } catch (error) {
      setNotice(messageFrom(error));
    }
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const prompt = draft.trim();
    if (!bridge || !available || !prompt || current.current) return;
    const user = ++nextMessage.current;
    const assistant = ++nextMessage.current;
    current.current = { documentId, assistant };
    setBusy(true);
    setNotice('');
    setDraft('');
    setMessages(previous => [
      ...previous.slice(-48),
      { id: user, role: 'user', text: prompt },
      { id: assistant, role: 'assistant', text: '' },
    ]);
    try {
      const response = await bridge.send({
        ...getDrawingContext(),
        prompt, documentId, revision, elements, model: model?.id, effort, serviceTier,
      });
      if (current.current?.assistant !== assistant) return;
      setMessages(previous => previous.map(message => message.id === assistant
        ? { ...message, text: response.text || message.text }
        : message));
      onProposalChange(response.proposal);
    } catch (error) {
      if (current.current?.assistant === assistant) setNotice(messageFrom(error));
    } finally {
      if (current.current?.assistant === assistant) {
        current.current = null;
        setBusy(false);
      }
    }
  }

  function accept() {
    if (!proposal || stale || !canAccept) return;
    try {
      if (!onAccept(proposal)) {
        setNotice('The drawing changed. Discard this proposal and ask Codex for another.');
        return;
      }
      onProposalChange(null);
      setNotice('Changes applied. You can undo the proposal in one step.');
    } catch (error) {
      setNotice(messageFrom(error));
    }
  }

  function onPromptKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  }

  if (!open) return null;
  return (
    <aside className="codex-panel" aria-label="Codex" onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        onDismiss();
      }
    }}>
      <div className="codex-panel-heading">
        <h2>Codex</h2>
        <button ref={closeButton} type="button" className="codex-close" aria-label="Close Codex" title="Close Codex" onClick={onDismiss}>×</button>
      </div>

      {!ready ? (
        <div className="codex-connect">
          {!bridge ? <p>Codex is available in the desktop app.</p> : (
            <>
              <p>{connection.status === 'signing-in'
                ? 'Complete sign-in in your browser.'
                : 'Connect to ask Codex to edit your drawing.'}</p>
              {connection.status === 'signing-in' ? (
                <button type="button" onClick={() => void disconnect()}>Cancel sign-in</button>
              ) : (
                <button
                  type="button"
                  className="codex-primary"
                  disabled={connecting || connection.status === 'connecting'}
                  onClick={() => void connect()}
                >
                  {connecting || connection.status === 'connecting' ? 'Connecting…' : 'Connect'}
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="codex-settings">
            {model && (
              <label>Model
                <select
                  value={model.id}
                  onChange={event => { setModelChoice(event.target.value); setEffortChoice(''); setSpeedChoice('default'); }}
                  disabled={busy}
                >
                  {connection.models.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                </select>
              </label>
            )}
            {!!model?.efforts.length && (
              <label>Reasoning
                <select value={effort ?? ''} onChange={event => setEffortChoice(event.target.value)} disabled={busy}>
                  {model.efforts.map(value => <option key={value} value={value}>{effortNames[value] ?? value}</option>)}
                </select>
              </label>
            )}
            {!!model?.tiers.length && (
              <label>Speed
                <select value={serviceTier} onChange={event => setSpeedChoice(event.target.value)} disabled={busy}>
                  <option value="default">Standard</option>
                  {model.tiers.map(tier => <option key={tier.id} value={tier.id}>{tier.name}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="codex-disconnect" onClick={() => void disconnect()}>Disconnect</button>
          </div>

          <div className="codex-conversation" ref={log} role="log" aria-label="Codex conversation" aria-live="polite" aria-busy={busy}>
            {!messages.length && <p className="codex-empty">Describe the diagram or edit you want.</p>}
            {messages.filter(message => message.text).map(message => (
              <div className={`codex-message codex-${message.role}`} key={message.id}>
                <span className="codex-message-author">{message.role === 'user' ? 'You' : 'Codex'}</span>
                <p>{message.text}</p>
              </div>
            ))}
            {busy && <p className="codex-working">Codex is responding…</p>}
            {proposal && (
              <section ref={review} tabIndex={-1} className="codex-proposal" aria-label="Drawing proposal">
                <h3>{stale ? 'Proposed changes' : 'Canvas preview'}</h3>
                <p>{proposal.summary}</p>
                <ul>{proposal.operations.map((operation, index) => <li key={index}>{description(operation)}</li>)}</ul>
                {stale && <p className="codex-warning">The drawing has changed. Discard this proposal and ask again.</p>}
                <div className="codex-proposal-actions">
                  {onFitPreview && <button type="button" onClick={onFitPreview}>Zoom to preview</button>}
                  <button type="button" onClick={() => { onProposalChange(null); setNotice('Proposal discarded.'); }}>Discard</button>
                  <button type="button" className="codex-primary" disabled={!!stale || !canAccept} onClick={accept}>Accept</button>
                </div>
              </section>
            )}
          </div>

          <form className="codex-composer" onSubmit={event => void send(event)}>
            <textarea
              ref={composer}
              aria-label="Message Codex" placeholder="Ask Codex…" rows={3} maxLength={16_000}
              value={draft} disabled={!!proposal} onChange={event => setDraft(event.target.value)} onKeyDown={onPromptKey}
            />
            <div>
              {busy
                ? <button type="button" onClick={() => void stop()}>Stop</button>
                : <button type="submit" className="codex-primary" disabled={!available || !draft.trim()}>Send</button>}
            </div>
          </form>
        </>
      )}

      {(notice || connection.message) && (
        <p className="codex-notice" role="status">{notice || connection.message}</p>
      )}
    </aside>
  );
}
