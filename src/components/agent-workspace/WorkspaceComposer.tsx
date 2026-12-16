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
    <div className="pointer-events-auto w-full">
      <form
        onSubmit={handleFormSubmit}
        className="lg-capsule lg-rim mx-auto w-full max-w-3xl rounded-[28px] p-3 sm:p-3.5"
      >
        <label htmlFor="agent-question" className="sr-only">
          Ask the {details.name} agent
        </label>
        <div className="flex items-start gap-2.5 px-1.5">
          <Sparkles size={17} className="mt-2.5 shrink-0 text-cyan-300" aria-hidden />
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
            className="max-h-40 min-h-[48px] min-w-0 flex-1 resize-none rounded-lg !border-0 !border-transparent !bg-transparent py-2 text-[15px] leading-[1.5] !text-white !shadow-none placeholder:!text-white/70 focus:!border-transparent focus:!shadow-none focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-cyan-300 disabled:cursor-not-allowed"
          />
        </div>
        <div className="mt-2 flex items-center gap-2.5 px-1">
          <div role="radiogroup" aria-label="Agent" className="lg-mini-track hidden items-center gap-1 rounded-full p-0.5 sm:flex">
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
                  className={`grid min-h-[44px] min-w-[44px] place-items-center rounded-full transition-colors ${
                    selected
                      ? 'lg-inset text-cyan-300'
                      : 'text-white/80 hover:bg-white/[0.08] hover:text-white'
                  } ${FOCUS}`}
                >
                  <Icon size={15} />
                </button>
              );
            })}
          </div>
          <span className="min-w-0 flex-1 truncate pl-1 text-[12px] text-white/75 sm:pl-0">
            {blocked ? blocked : subjectAddress ? `Focus: ${subjectAddress}` : 'Uses 1 research credit · Enter to send'}
          </span>
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Run research"
            className={`ml-auto grid size-11 shrink-0 place-items-center rounded-full bg-cyan-500 text-black shadow-[0_4px_18px_-2px_rgba(0,196,200,0.55),inset_0_1px_0_rgba(255,255,255,0.45)] transition-colors duration-150 motion-reduce:transition-none hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-white/[0.12] disabled:text-white/70 disabled:shadow-none ${FOCUS}`}
          >
            <ArrowUp size={18} strokeWidth={2.2} />
          </button>
        </div>
      </form>
      <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-white/75 sm:text-[12px]">
        Research is informational. Verify listings, comps, costs and legal requirements before you make an offer.
      </p>
    </div>
  );
}
