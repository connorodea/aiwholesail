import type { FormEvent, KeyboardEvent, RefObject } from 'react';
import { ArrowUp, Sparkles } from 'lucide-react';
import { AGENT_DETAILS, AGENT_IDS, type InvestmentAgent, type Workspace } from '@/lib/investment-research';
import { AGENT_ICONS, agentRadioProps, FOCUS } from './utils';

type Props = {
  workspace: Workspace;
  agent: InvestmentAgent;
  onSelectAgent: (id: InvestmentAgent) => void;
  question: string;
  onQuestionChange: (value: string) => void;
  onSubmit: () => void;
  composerRef: RefObject<HTMLTextAreaElement>;
  blocked: string;
  canRun: boolean;
  subjectAddress: string;
};

export function WorkspaceComposer({
  workspace,
  agent,
  onSelectAgent,
  question,
  onQuestionChange,
  onSubmit,
  composerRef,
  blocked,
  canRun,
  subjectAddress,
}: Props) {
  const details = AGENT_DETAILS[agent];
  const canSend = canRun && Boolean(question.trim());

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (canSend) onSubmit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  }

  return (
    <div className="relative z-10 px-3 pb-3 pt-1 sm:px-6 sm:pb-5">
      <form
        onSubmit={handleFormSubmit}
        className="mx-auto w-full max-w-3xl rounded-3xl border border-cyan-500/45 bg-[#08090a]/95 p-3 shadow-[0_8px_32px_rgba(0,0,0,0.45),0_0_0_1px_rgba(0,196,200,0.10),0_10px_60px_-14px_rgba(0,196,200,0.5),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl transition-[border-color,box-shadow] duration-200 motion-reduce:transition-none focus-within:border-cyan-400 focus-within:shadow-[0_0_0_1px_rgba(0,196,200,0.24),0_12px_48px_-10px_rgba(0,196,200,0.42),inset_0_1px_0_rgba(255,255,255,0.08)] sm:p-3.5"
      >
        <label htmlFor="agent-question" className="sr-only">
          Ask the {details.name} agent
        </label>
        <div className="flex items-start gap-2.5 px-1">
          <Sparkles size={17} className="mt-2.5 shrink-0 text-cyan-400/90" aria-hidden />
          <textarea
            id="agent-question"
            ref={composerRef}
            rows={2}
            maxLength={1200}
            value={question}
            onChange={(e) => onQuestionChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={blocked || `Ask your ${details.name} agent about ${workspace.location}…`}
            disabled={Boolean(blocked)}
            className="max-h-40 min-h-[48px] min-w-0 flex-1 resize-none !border-0 !border-transparent !bg-transparent py-2 text-[15px] leading-[1.5] !text-white !shadow-none placeholder:!text-white/60 focus:!border-transparent focus:!shadow-none focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-cyan-400 disabled:cursor-not-allowed"
          />
        </div>
        <div className="mt-2 flex items-center gap-2 px-0.5">
          <div role="radiogroup" aria-label="Agent" className="flex items-center gap-1 rounded-xl bg-white/[0.04] p-0.5">
            {AGENT_IDS.map((id) => {
              const Icon = AGENT_ICONS[id];
              const selected = id === agent;
              return (
                <button
                  key={id}
                  type="button"
                  {...agentRadioProps(selected)}
                  aria-label={AGENT_DETAILS[id].name}
                  title={AGENT_DETAILS[id].name}
                  onClick={() => onSelectAgent(id)}
                  className={`grid min-h-[44px] min-w-[44px] place-items-center rounded-[10px] transition-colors ${
                    selected
                      ? 'bg-white/[0.12] text-cyan-300 ring-1 ring-inset ring-cyan-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                      : 'text-white/60 hover:bg-white/[0.06] hover:text-white'
                  } ${FOCUS}`}
                >
                  <Icon size={15} />
                </button>
              );
            })}
          </div>
          <span className="hidden truncate text-[12px] text-white/60 sm:inline">
            {blocked ? blocked : subjectAddress ? `Focus: ${subjectAddress}` : 'Uses 1 research credit · Enter to send'}
          </span>
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Run research"
            className={`ml-auto grid size-11 shrink-0 place-items-center rounded-2xl bg-cyan-500 text-black shadow-[0_2px_14px_-2px_rgba(0,196,200,0.45)] transition-colors duration-150 motion-reduce:transition-none hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/60 disabled:shadow-none sm:rounded-xl ${FOCUS}`}
          >
            <ArrowUp size={18} strokeWidth={2.2} />
          </button>
        </div>
      </form>
      <p className="mx-auto mt-2 max-w-3xl text-center text-[12px] text-white/60">
        Research is informational. Verify listings, comps, costs and legal requirements before you make an offer.
      </p>
    </div>
  );
}
